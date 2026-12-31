/**
 * Pedalboard, seen from above. The pedals stand in the order of the cable, and every cable has the shape of the sound it carries:
 * smooth into the overdrive, torn out of it. A pedal is carried by its body, switched with its footswitch and put back on the shelf
 * when it is not needed.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRenderer } from '@/services/CanvasRenderManager';
import { KINDS, added, moved, orderOf, placesOf } from '@/lib/audio/effects/pedalboard/pedals';
import { useLocale } from '@/store/useLocaleStore';
import { Faceplate, Screen, U, clamp, useNodeMessages, usePlugin } from '../kit';
import { Knob, Pedal, Small } from './Pedal';
import { cable, still } from './cable';
import './pedalboard.css';

const REACH = 6; // px before a press on a pedal carries it
const GAP = 22;
const JACKS = { amp: [0.1, 0.9] }; // where the cables go in and out, as a share of the width
const jacks = (kind) => JACKS[kind] || [0.24, 0.76];

export default function PedalboardUI(props) {
  const p = usePlugin(props);
  const { t } = useLocale();
  const { v, effectNode } = p;
  const order = orderOf(v);
  const cables = useRef({}), boxes = useRef({}), places = useRef([]), loud = useRef(0.05);
  const floor = useRef(null);
  const shown = useRef({}); // where the cables of a pedal are drawn
  const [drag, setDrag] = useState(null); // { kind, by, to }
  const fresh = useRef(null);

  useNodeMessages(effectNode, (m) => { if (m.type === 'cables') cables.current = m.cables; });
  useEffect(() => {
    effectNode?.port?.postMessage({ type: 'watch', on: true });
    return () => effectNode?.port?.postMessage({ type: 'watch', on: false });
  }, [effectNode]);

  const line = order.join();
  const measure = () => { places.current = order.map((kind) => [kind, boxes.current[kind]?.offsetLeft ?? 0, boxes.current[kind]?.offsetWidth ?? 0]); };
  useLayoutEffect(() => {
    measure();
    if (fresh.current) boxes.current[fresh.current]?.scrollIntoView?.({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    fresh.current = null;
  }, [line]); // eslint-disable-line react-hooks/exhaustive-deps

  // The lamps show what the pedals do: a gate that closes, a tremolo that swings, a wah that follows the strike
  useRenderer(() => {
    for (const [kind] of places.current) {
      const { light = 1, peak = 0 } = cables.current[kind] || {}, { style } = boxes.current[kind] || {};
      style?.setProperty('--light', light.toFixed(2));
      if (kind === 'wah' && cables.current.wah) style?.setProperty('--live', light.toFixed(2));
      style?.setProperty('--push', Math.min(1, peak * 1.5).toFixed(2));
    }
  }, 5, 33, []);

  const draw = (ctx, w, h) => {
    const all = cables.current, first = all.input;
    let from = 0;
    if (first) from = still(first.wave);
    const top = Math.max(0.02, first?.peak || 0, ...order.map((kind) => all[kind]?.peak || 0));
    loud.current += (top - loud.current) * (top > loud.current ? 0.5 : 0.04);
    const live = first?.peak > 1e-4, foot = h - 8;
    const at = order.map((kind, i) => { // a pedal that is carried takes its cables along
      const [, left, width] = places.current[i] || [kind, 0, 0], goal = left + shiftOf(kind, i), was = shown.current[kind];
      const x = drag?.kind === kind || was === undefined ? goal : was + (goal - was) * 0.35;
      shown.current[kind] = x;
      return jacks(kind).map((share) => x + share * width);
    });
    const run = (data, x1, x2, ends) => cable(ctx, { x1, x2, foot, ends, data: live ? data?.wave : null, from, scale: 1 / loud.current, hot: data?.peak > 1 });
    run(first, -12, at[0]?.[0] ?? w + 12, [false, at.length > 0]);
    order.forEach((kind, i) => run(all[kind], at[i][1], at[i + 1]?.[0] ?? w + 12, [true, i + 1 < order.length]));
  };

  const grab = (kind) => (e) => {
    if (e.button !== 0) return;
    measure();
    const el = boxes.current[kind], x0 = e.clientX, pointer = e.pointerId, list = places.current, own = list.find(([k]) => k === kind), scroll0 = floor.current.scrollLeft;
    let state = null, x = x0, frame = 0;
    const place = () => {
      const by = x - x0 + floor.current.scrollLeft - scroll0;
      if (!state && Math.abs(by) < REACH) return;
      const middle = own[1] + own[2] / 2 + by;
      const to = list.filter(([k, left, width]) => k !== kind && left + width / 2 < middle).length;
      if (!state) el.setPointerCapture(pointer);
      state = { kind, by, to };
      setDrag(state);
    };
    const roll = () => { // near an edge the floor moves along
      const r = floor.current.getBoundingClientRect(), near = x > r.right - 40 ? 1 : x < r.left + 40 ? -1 : 0;
      if (state && near) { floor.current.scrollLeft += near * 9; place(); }
      frame = requestAnimationFrame(roll);
    };
    const move = (ev) => { x = ev.clientX; place(); };
    const end = (ev) => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setDrag(null);
      if (!state || ev.type === 'pointercancel') return;
      const next = moved(order, kind, state.to);
      if (next.join() !== line) p.set(placesOf(next));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    frame = requestAnimationFrame(roll);
  };

  /** Where a pedal moves to while another one is carried past it */
  const shiftOf = (kind, i) => {
    if (!drag) return 0;
    if (drag.kind === kind) return drag.by;
    const was = order.indexOf(drag.kind), room = (boxes.current[drag.kind]?.offsetWidth ?? 0) + GAP, at = i > was ? i - 1 : i;
    const now = at >= drag.to ? at + 1 : at;
    return (now - i) * room;
  };

  const inBox = KINDS.filter((kind) => !order.includes(kind));
  return (
    <Faceplate plugin={p} screen={
      <div className="pb-floor" ref={floor}>
        <div className="pb-run" style={{ gap: GAP }}>
          <Screen label={t('pedal.picture')} draw={draw} />
          {order.map((kind, i) => (
            <Pedal
              key={kind} p={p} kind={kind} place={`${i + 1}/${order.length}`} shift={shiftOf(kind, i)} held={drag?.kind === kind}
              box={(el) => { boxes.current[kind] = el; }} onGrab={grab(kind)} onRemove={() => p.set(placesOf(order.filter((k) => k !== kind)))}
              onKeyMove={(by) => { fresh.current = kind; p.set(placesOf(moved(order, kind, clamp(i + by, 0, order.length - 1)))); }}
            />
          ))}
          {!order.length && <p className="pb-empty">{t('pedal.empty')}</p>}
        </div>
      </div>
    }>
      <div className="pb-shelf">
        {inBox.map((kind) => <Small key={kind} kind={kind} onClick={() => { fresh.current = kind; p.set({ ...placesOf(added(order, kind)), [`${kind}On`]: 1 }); }} />)}
      </div>
      <div className="pb-levels">
        <Knob label="Input" min={-24} max={24} unit={U.db} bound={p.bind('input')} />
        <Knob label="Output" min={-24} max={24} unit={U.db} bound={p.bind('output')} />
      </div>
    </Faceplate>
  );
}
