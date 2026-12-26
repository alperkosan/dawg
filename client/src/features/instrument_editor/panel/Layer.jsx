import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { InstrumentIcon } from '@/components/icons/InstrumentIcons';
import { D, Group, Screen, clamp } from '@/components/plugins/kit';
import { BACK_GROUPS, BACKS, RECORDINGS, backId, backOf, fitsWith, recordingById, recordingOf } from '@/config/layers';
import { backLevel, EARLIEST, LATEST } from '@/lib/audio/instruments/layer/fit';
import { FRAME, LIFE } from '@/lib/audio/instruments/layer/measure';
import { useLocale } from '@/store/useLocaleStore';
import { envelopeAt } from './recording';

export function AddBack({ onOpen }) {
  const { t } = useLocale();
  return <Group end><button type="button" className="inst-add" onClick={onOpen}><Plus size={15} />{t('layer.add')}</button></Group>;
}

/** What stands in front and behind, as it is shown: { name, kind, color }. A file of the user's own goes by the channel. */
const frontOf = (v, instrument) => recordingById(recordingOf(v)) || { name: instrument.name, color: instrument.color };
const pendingName = ({ front, back }) => [recordingById(front)?.name, backOf(back)?.name].filter(Boolean).join(' + ');

/* The life of one note, from left to right; the strike gets as much room as what follows */
const EARLY = 0.08;
const EDGE = { left: 18, right: 16, top: 58, bottom: 30 };
const place = (t) => Math.log(1 + t / EARLY) / Math.log(1 + LIFE / EARLY);
const timeAt = (x) => EARLY * ((1 + LIFE / EARLY) ** x - 1);
const MARKS = [0, 0.1, 0.25, 0.5, 1, 2, 4];
const TAG = 130; // px a name takes on the picture
const EQUAL = Math.SQRT1_2; // where the two meet, each carries half the power

export function LayerScreen({ layer, instrument }) {
  const { t, locale } = useLocale();
  const { alone, drawn, pending, failed } = layer;
  const { measured, back, v } = drawn || {};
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
      front: front.map((x, f) => x * envelopeAt(v, f * FRAME + 0.002)),
      behind: front.map((_, f) => behind(f) * gain),
      alone: front,
    };
  }, [measured, back, v?.envelopeEnabled, v?.attack, v?.decay, v?.sustain]); // eslint-disable-line react-hooks/exhaustive-deps

  const X = (seconds, w) => EDGE.left + place(seconds) * (w - EDGE.left - EDGE.right);
  // Closer to how loud it seems than the bare level
  const Y = (level, h) => h - EDGE.bottom - Math.sqrt(Math.min(1.1, level / curves.top)) * (h - EDGE.top - EDGE.bottom);

  const sampled = (curve, x, w) => {
    const f = Math.min(curve.length - 1, timeAt((x - EDGE.left) / (w - EDGE.left - EDGE.right)) / FRAME);
    const next = curve[Math.min(curve.length - 1, Math.floor(f) + 1)];
    return curve[Math.floor(f)] + (next - curve[Math.floor(f)]) * (f % 1);
  };
  const names = drawn && { front: frontOf(v, instrument), back: backOf(backId(back)) };

  const draw = (ctx, w, h) => {
    const floor = h - EDGE.bottom;
    for (const mark of MARKS) {
      D.line(ctx, Math.round(X(mark, w)) + 0.5, EDGE.top, Math.round(X(mark, w)) + 0.5, floor);
      const text = mark === 0 ? t('layer.strike') : `${mark.toLocaleString(locale)}${mark === LIFE ? ` ${t('layer.seconds')}` : ''}`;
      D.text(ctx, text, mark === LIFE ? w - 6 : X(mark, w), h - 11, { size: 12, alpha: 0.62, align: mark === 0 ? 'left' : mark === LIFE ? 'right' : 'center' });
    }
    D.line(ctx, EDGE.left, floor, w - EDGE.right, floor, D.tone(0.3));
    if (!curves) return;
    const at = (curve, x) => sampled(curve, x, w);
    const trace = (curve) => {
      ctx.beginPath();
      for (let x = EDGE.left; x <= w - EDGE.right; x += 2) ctx.lineTo(x, Y(at(curve, x), h));
    };
    const front = alone ? curves.alone : curves.front;
    if (!alone) {
      trace(curves.behind);
      ctx.lineTo(w - EDGE.right, floor);
      ctx.lineTo(EDGE.left, floor);
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = names.back.color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    trace(front);
    ctx.strokeStyle = D.tone(1);
    ctx.lineWidth = 2.5;
    ctx.stroke();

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
  // Each name stands on its own shape: the front above the start of its curve, the back inside its area
  const front = curves && (alone ? curves.alone : curves.front);
  const heights = (curve, from, to) => Array.from({ length: 9 }, (_, i) => Y(sampled(curve, from + ((to - from) * i) / 8, w), h));
  const tags = [];
  if (curves) {
    const left = X(0.045, w);
    tags.push({ ...names.front, id: 'front', left, top: Math.max(EDGE.top - 27, Math.min(...heights(front, left, left + TAG)) - 30) });
    if (!alone && back.amount > 0) {
      const top = h - EDGE.bottom - 32;
      const places = [1.4, 2, 0.7, 0.35].map((t) => clamp(X(t, w), EDGE.left + TAG / 2, w - EDGE.right - TAG / 2));
      const free = places.find((x) => Math.max(...heights(curves.behind, x - TAG / 2, x + TAG / 2)) < top - 4 && !heights(front, x - TAG / 2, x + TAG / 2).some((y) => y > top - 4 && y < top + 28));
      const x = free ?? places[0];
      tags.push({ ...names.back, id: 'back', left: x, top: free === undefined ? Math.min(...heights(curves.behind, x - TAG / 2, x + TAG / 2)) - 28 : top });
    }
  }
  const note = failed ? t('layer.failed') : pending ? t('layer.preparing', { name: pendingName(pending) }) : !drawn ? t('layer.fitting') : moved || alone ? '' : t('layer.hint');
  return (
    <Screen label="One note from its strike to its end: the recording, and the sound behind it" draw={draw} handles={handles}>
      <p className="inst-layer__note" ref={box}>{note}</p>
      {tags.map(({ id, name, kind, color, left, top }) => (
        <span key={id} className="inst-layer__tag" data-side={id} style={{ left, top }}><InstrumentIcon kind={kind} of={instrument} color={color} size={20} />{name}</span>
      ))}
    </Screen>
  );
}

/** Rows and columns come from what is on screen, so the arrow keys go where the eye goes. */
function neighbour(options, from, key) {
  const i = options.indexOf(from);
  if (key === 'Home') return options[0];
  if (key === 'End') return options.at(-1);
  if (key === 'ArrowLeft' || key === 'ArrowRight') return options[i + (key === 'ArrowRight' ? 1 : -1)];
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return undefined;
  const here = from.getBoundingClientRect();
  const down = key === 'ArrowDown' ? 1 : -1;
  const distance = (el) => {
    const { left, top } = el.getBoundingClientRect();
    const rows = (top - here.top) * down;
    return rows < 4 ? Infinity : rows * 1000 + Math.abs(left - here.left);
  };
  const best = options.reduce((a, b) => (distance(b) < distance(a) ? b : a), from);
  return best === from ? undefined : best;
}

/**
 * All sounds for one side, as a list to walk through: one click, or one arrow key, and the sound is there and heard.
 * groups: [{ id, label, sounds: [{ id, name, kind, color }] }]
 */
function Shelf({ label, groups, value, asked, playing, onChoose, focus }) {
  const list = useRef(null);
  const sounds = groups.flatMap((group) => group.sounds);
  const at = [asked, value].find((x) => sounds.some((sound) => sound.id === x)) ?? sounds[0]?.id;
  const current = () => list.current.querySelector('[tabindex="0"]');
  useEffect(() => { current()?.scrollIntoView({ block: 'nearest' }); }, [at]);
  useEffect(() => { if (focus) current()?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="inst-shelf" role="listbox" aria-label={label} ref={list} onKeyDown={(e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !/^(Arrow|Home$|End$)/.test(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const next = neighbour([...list.current.querySelectorAll('[role=option]')], e.target, e.key);
      if (!next) return;
      next.focus();
      onChoose(next.dataset.sound);
    }}>
      {groups.map((group) => (
        <div key={group.id} className="inst-shelf__group" role="group" aria-label={group.label}>
          {group.label && <h4 aria-hidden="true">{group.label}</h4>}
          <div>
            {group.sounds.map((sound) => (
              <button key={sound.id} type="button" role="option" data-sound={sound.id} tabIndex={sound.id === at ? 0 : -1} aria-selected={sound.id === value}
                aria-busy={sound.id === asked || undefined} data-playing={(playing && !asked && sound.id === value) || undefined} title={sound.name} onClick={() => onChoose(sound.id)}>
                <InstrumentIcon kind={sound.kind} color={sound.color} size={24} /><span>{sound.name}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Side({ id, label, sound, selected, onSelect, children }) {
  const { t } = useLocale();
  return (
    <div className="inst-side" data-selected={selected || undefined}>
      <button type="button" role="tab" id={`layer-${id}`} aria-selected={selected} aria-controls="layer-shelf" onClick={onSelect}>
        {sound ? <InstrumentIcon kind={sound.kind} of={sound} color={sound.color} size={32} /> : <i><Plus size={18} /></i>}
        <span><small>{label}</small>{sound?.name || t('layer.none')}</span>
      </button>
      {children}
    </div>
  );
}

export function LayerDeck({ p, layer, instrument, side, onSide, focus, onRemove }) {
  const { t } = useLocale();
  const { alone, listenToFront, front, behind, pending, playing } = layer;
  const latest = useRef(listenToFront);
  latest.current = listenToFront;
  useEffect(() => () => latest.current(false), []);
  const pressed = (e) => e.key === ' ' || e.key === 'Enter';
  const press = (on) => on !== alone && listenToFront(on);

  const recording = frontOf(p.v, instrument);
  const back = backOf(behind);
  // The same recording twice is no layer. What suits the front comes first, and is not said again further down
  const groups = useMemo(() => {
    if (side === 'front') return [{ id: 'front', sounds: RECORDINGS.filter(({ id }) => behind !== `rec:${id}`) }];
    const other = ({ id }) => id !== `rec:${front}`;
    const fits = fitsWith(front).map(backOf).filter(Boolean).filter(other);
    return BACK_GROUPS.map((id) => ({ id, label: t(`layer.group.${id}`), sounds: id === 'fits' ? fits : BACKS.filter((x) => x.group === id && other(x) && !fits.includes(x)) })).filter(({ sounds }) => sounds.length);
  }, [side, front, behind, t]);
  const status = layer.failed ? t('layer.failed') : pending ? t('layer.preparing', { name: pendingName(pending) }) : `${t('layer.front')}: ${recording.name}${back ? `, ${t('layer.behind')}: ${back.name}` : ''}`;

  return (
    <div className="inst-layer">
      <div className="inst-sides">
        <div role="tablist" aria-orientation="vertical" aria-label={t('layer.page')} onKeyDown={(e) => {
          if (!/^Arrow(Up|Down)$/.test(e.key) || e.target.getAttribute('role') !== 'tab') return;
          e.preventDefault();
          e.stopPropagation();
          const next = side === 'front' ? 'back' : 'front';
          onSide(next);
          e.currentTarget.querySelector(`#layer-${next}`).focus();
        }}>
          <Side id="front" label={t('layer.front')} sound={recording} selected={side === 'front'} onSelect={() => onSide('front')} />
          <Side id="back" label={t('layer.behind')} sound={back} selected={side === 'back'} onSelect={() => onSide('back')}>
            {back && <button type="button" className="fp-icon" title={t('layer.remove')} onClick={(e) => { e.currentTarget.previousSibling.focus(); onRemove(); layer.remove(); }}><X size={16} /></button>}
          </Side>
        </div>
        {back && (
          <button type="button" className="inst-layer__front" aria-pressed={alone} title={t('layer.frontOnlyHint')}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); press(true); }} onPointerUp={() => press(false)} onPointerCancel={() => press(false)} onBlur={() => press(false)}
            onKeyDown={(e) => { if (pressed(e)) { e.preventDefault(); if (!e.repeat) press(true); } }} onKeyUp={(e) => pressed(e) && press(false)}>
            {t('layer.frontOnly')}
          </button>
        )}
      </div>
      <div id="layer-shelf" className="inst-layer__shelf" role="tabpanel" aria-labelledby={`layer-${side}`}>
        <Shelf key={side} label={t(side === 'front' ? 'layer.front' : 'layer.behind')} groups={groups} value={side === 'front' ? front : behind} asked={pending?.[side]} playing={playing}
          focus={focus} onChoose={(id) => layer.choose({ [side]: id })} />
      </div>
      <p className="inst-layer__status" role="status">{status}</p>
    </div>
  );
}
