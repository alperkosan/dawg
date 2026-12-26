import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { D, Group, Pick, Screen, clamp } from '@/components/plugins/kit';
import { presetLabel } from '@/config/instrumentNames';
import { backLevel, EARLIEST, LATEST } from '@/lib/audio/instruments/layer/fit';
import { FRAME, LIFE } from '@/lib/audio/instruments/layer/measure';
import { useLocale } from '@/store/useLocaleStore';
import { envelopeAt } from './recording';
import { BACKS } from './useLayer';

export function AddBack({ layer }) {
  const { t } = useLocale();
  return (
    <Group end>
      <button type="button" className="inst-add" disabled={layer.state === 'fitting'} onClick={layer.add}><Plus size={15} />{t(layer.state === 'fitting' ? 'layer.fitting' : 'layer.add')}</button>
      {layer.state === 'failed' && <p role="alert">{t('layer.failed')}</p>}
    </Group>
  );
}

/* The life of one note, from left to right; the strike gets as much room as what follows */
const EARLY = 0.08;
const EDGE = { left: 18, right: 16, top: 58, bottom: 30 };
const place = (t) => Math.log(1 + t / EARLY) / Math.log(1 + LIFE / EARLY);
const timeAt = (x) => EARLY * ((1 + LIFE / EARLY) ** x - 1);
const MARKS = [0, 0.1, 0.25, 0.5, 1, 2, 4];
const EQUAL = Math.SQRT1_2; // where the two meet, each carries half the power

export function LayerScreen({ p, layer }) {
  const { t, locale } = useLocale();
  const { measured, state, alone } = layer;
  const { back } = p.v;
  const [size, setSize] = useState({ w: 900, h: 330 });
  const box = useRef(null);
  const [moved, setMoved] = useState(() => localStorage.getItem('dawg_layer_moved') === '1');

  useEffect(() => {
    const screen = box.current.closest('.fp-screen');
    const observer = new ResizeObserver(([{ contentRect: { width: w, height: h } }]) => setSize({ w, h }));
    observer.observe(screen);
    return () => observer.disconnect();
  }, []);

  const curves = useMemo(() => {
    if (!measured) return null;
    const { front } = measured.pair;
    const { attack, level } = back.fit;
    const behind = backLevel(measured.pair, attack);
    const gain = back.amount > 0 ? 10 ** (level / 20) : 0;
    return {
      top: Math.max(...front),
      front: front.map((x, f) => x * envelopeAt(p.v, f * FRAME + 0.002)),
      behind: front.map((_, f) => behind(f) * gain),
      alone: front,
    };
  }, [measured, back, p.v.envelopeEnabled, p.v.attack, p.v.decay, p.v.sustain]); // eslint-disable-line react-hooks/exhaustive-deps

  const X = (seconds, w) => EDGE.left + place(seconds) * (w - EDGE.left - EDGE.right);
  // Closer to how loud it seems than the bare level
  const Y = (level, h) => h - EDGE.bottom - Math.sqrt(Math.min(1.1, level / curves.top)) * (h - EDGE.top - EDGE.bottom);

  const draw = (ctx, w, h) => {
    const floor = h - EDGE.bottom;
    for (const mark of MARKS) {
      D.line(ctx, Math.round(X(mark, w)) + 0.5, EDGE.top, Math.round(X(mark, w)) + 0.5, floor);
      const text = mark === 0 ? t('layer.strike') : `${mark.toLocaleString(locale)}${mark === LIFE ? ` ${t('layer.seconds')}` : ''}`;
      D.text(ctx, text, mark === LIFE ? w - 6 : X(mark, w), h - 11, { size: 12, alpha: 0.62, align: mark === 0 ? 'left' : mark === LIFE ? 'right' : 'center' });
    }
    D.line(ctx, EDGE.left, floor, w - EDGE.right, floor, D.tone(0.3));
    if (!curves) return;
    const at = (curve, x) => {
      const f = Math.min(curve.length - 1, timeAt((x - EDGE.left) / (w - EDGE.left - EDGE.right)) / FRAME);
      const next = curve[Math.min(curve.length - 1, Math.floor(f) + 1)];
      return curve[Math.floor(f)] + (next - curve[Math.floor(f)]) * (f % 1);
    };
    const trace = (curve) => {
      ctx.beginPath();
      for (let x = EDGE.left; x <= w - EDGE.right; x += 2) ctx.lineTo(x, Y(at(curve, x), h));
    };
    const front = alone ? curves.alone : curves.front;
    if (!alone) {
      trace(curves.behind);
      ctx.lineTo(w - EDGE.right, floor);
      ctx.lineTo(EDGE.left, floor);
      ctx.fillStyle = D.tone(0.24);
      ctx.fill();
      if (back.amount > 0) {
        const y = Y(at(curves.behind, X(1.4, w)), h);
        D.text(ctx, t('layer.behind'), X(1.4, w), floor - y > 34 ? floor - 14 : y - 10, { size: 14, weight: 650, alpha: 1, align: 'center' });
      }
    }
    trace(front);
    ctx.strokeStyle = D.tone(1);
    ctx.lineWidth = 2.5;
    ctx.stroke();
    D.text(ctx, t('layer.front'), X(0.045, w), Math.max(EDGE.top - 8, Y(at(front, X(0.045, w)), h) - 12), { size: 14, weight: 650, alpha: 1 });

    // Where in its life every sounding note is now
    const drawn = [];
    for (const age of layer.sounding()) {
      const x = X(Math.max(0, age), w);
      if (age > LIFE || drawn.some((other) => Math.abs(other - x) < 9)) continue;
      drawn.push(x);
      ctx.fillStyle = D.HIT;
      ctx.beginPath();
      ctx.arc(x, Y(Math.max(at(front, x), alone ? 0 : at(curves.behind, x)), h), 5, 0, 7);
      ctx.fill();
    }
  };

  const { w, h } = size;
  const now = curves && curves.behind[Math.round(back.at / FRAME)];
  const handles = curves && !alone ? [{
    id: 'meet',
    label: back.amount > 0 ? t('layer.handle') : t('layer.off'),
    text: back.amount > 0 ? `${back.at.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('layer.seconds')}, ${locale === 'tr' ? `%${Math.round(back.amount * 100)}` : `${Math.round(back.amount * 100)}%`}` : '',
    x: X(back.at, w) / w,
    y: Y(now, h) / h,
    onDrag: ({ x, y }) => {
      const at = clamp(timeAt((x * w - EDGE.left) / (w - EDGE.left - EDGE.right)), EARLIEST, LATEST);
      const height = Math.max(0, (h - EDGE.bottom - y * h) / (h - EDGE.top - EDGE.bottom));
      const level = height ** 2 * curves.top;
      layer.move(at, height < 0.02 ? 0 : level / (curves.alone[Math.round(at / FRAME)] * EQUAL));
      if (!moved) {
        localStorage.setItem('dawg_layer_moved', '1');
        setMoved(true);
      }
    },
    onReset: () => back.start && layer.move(back.start.at, back.start.amount),
  }] : [];
  const note = state === 'fitting' || !measured ? t(state === 'failed' ? 'layer.failed' : 'layer.fitting') : moved || alone ? '' : t('layer.hint');
  return (
    <Screen label="One note from its strike to its end: the recording, and the sound behind it" draw={draw} handles={handles}>
      <p className="inst-layer__note" ref={box} aria-live="polite">{note}</p>
    </Screen>
  );
}

export function LayerDeck({ p, layer }) {
  const { t } = useLocale();
  const { alone, listenToFront } = layer;
  const latest = useRef(listenToFront);
  latest.current = listenToFront;
  useEffect(() => () => latest.current(false), []);
  const pressed = (e) => e.key === ' ' || e.key === 'Enter';
  const press = (on) => on !== alone && listenToFront(on);
  const options = BACKS.map((x) => ({ ...x, group: x.group || t('layer.suggested') }));
  return (
    <div className="inst-layer">
      <Group label={t('layer.behind')}>
        <button type="button" className="fp-icon" title={t('layer.prev')} onClick={() => layer.step(-1)}><ChevronLeft size={18} /></button>
        <Pick value={p.v.back.presetName} options={options.some((x) => x.value === p.v.back.presetName) ? options : [{ value: p.v.back.presetName, label: presetLabel(p.v.back.presetName) }, ...options]} onChange={layer.choose} />
        <button type="button" className="fp-icon" title={t('layer.next')} onClick={() => layer.step(1)}><ChevronRight size={18} /></button>
      </Group>
      <button type="button" className="inst-layer__front" aria-pressed={alone} title={t('layer.frontOnlyHint')}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); press(true); }} onPointerUp={() => press(false)} onPointerCancel={() => press(false)} onBlur={() => press(false)}
        onKeyDown={(e) => { if (pressed(e)) { e.preventDefault(); if (!e.repeat) press(true); } }} onKeyUp={(e) => pressed(e) && press(false)}>
        {t('layer.frontOnly')}
      </button>
      <button type="button" className="inst-add inst-layer__remove" onClick={layer.remove}><X size={15} />{t('layer.remove')}</button>
    </div>
  );
}
