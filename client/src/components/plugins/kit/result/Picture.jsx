import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import { clamp } from '../units';
import { locationOf, grid } from './capture';

const scale = h => (h - 58) / 34;
const yAt = (db, top, h) => 30 + (top + 2 - db) * scale(h);
const db = x => 20 * Math.log10(Math.max(1e-7, x));
const limit = { drop: 20, lift: 8 };

function maximum(values, start, end) {
  let max = 0;
  for (let i = Math.floor(start); i < end; i++) {
    max = Math.max(max, values[(i + values.length) % values.length]);
  }
  return db(max);
}

export function Picture({ result, mini, envelope = result?.envelope, line }) {
  const canvas = useRef(null);
  const { t } = useLocale();
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!result || !envelope) return;
    const { a, goal, clock } = result;
    const draw = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      const c = el.getContext('2d');
      c.scale(dpr, dpr);
      const bottom = mini ? h : h - 28;
      if (!mini) {
        c.font = '600 12px "Archivo Variable", sans-serif';
        let last = -100;
        for (const { x, beat } of grid(clock, a.duration)) {
          const left = Math.round(x * w), n = beat % clock.bar;
          c.fillStyle = n ? '#f2efea10' : '#f2efea28';
          c.fillRect(left, 0, 1, bottom + 6);
          const label = n ? String(n + 1) : t('pressure.bar', { n: beat / clock.bar + 1 });
          const width = c.measureText(label).width;
          if (last < left && left + width + 6 <= w) {
            c.fillStyle = n ? '#b4b1ad' : '#dfdcd7';
            c.fillText(label, left + 6, h - 9);
            last = left + width + 12;
          }
        }
      }
      const step = mini ? 3 : 4, count = Math.floor(w / step);
      const focus = a.hits[goal.drop > 0.2 ? goal.hit : goal.after];
      const start = mini ? focus.t - 0.06 : 0;
      const index = i => (start + (mini ? 0.56 : a.duration) * i / count) * a.envelope.length / a.duration;
      const y = d => clamp(mini ? 2 + (a.topDb + 1 - d) * (h - 2) / 31 : yAt(d, a.topDb, h), 0, bottom);
      for (let i = 0; i < count; i++) {
        const x = i * step, lo = index(i), hi = index(i + 1);
        const from = y(maximum(a.envelope, lo, hi)), to = y(maximum(envelope, lo, hi));
        c.fillStyle = '#bfbbb6';
        c.fillRect(x, Math.max(from, to), step - 1, bottom - Math.max(from, to));
        if (to > from + 0.7) {
          c.fillStyle = '#e5492e';
          c.fillRect(x, from, step - 1, to - from);
        } else if (from > to + 0.7) {
          c.fillStyle = '#f2efea';
          for (let j = from - 2; j > to; j -= 4) c.fillRect(x, j, step - 1, 2);
        }
      }
      if (!mini && line != null) {
        c.fillStyle = '#f2efea';
        c.fillRect(0, y(line), w, 2);
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    draw();
    return () => observer.disconnect();
  }, [result, envelope, line, mini, t]);
  return <canvas ref={canvas} aria-hidden={mini} aria-label={mini ? undefined : t('pressure.picture')} />;
}

function Handle({ id, label, value, hint, x, y, left, adjust }) {
  const ref = useRef(null);
  const { locale } = useLocale();
  const sign = id === 'drop' ? -1 : 1;
  const text = (sign * value).toLocaleString(locale, { signDisplay: 'exceptZero', minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' dB';
  useEffect(() => {
    const el = ref.current;
    function wheel(e) {
      e.preventDefault();
      e.stopPropagation();
      adjust(id, e.deltaY > 0 ? 'ArrowDown' : 'ArrowUp', e.shiftKey);
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [id, adjust]);
  return (
    <button type="button" ref={ref} className="pull-handle" data-id={id} data-left={left || undefined}
      role="slider" aria-label={label} aria-orientation="vertical" aria-valuemin={Math.min(sign < 0 ? -20 : 0, Math.floor(sign * value))}
      aria-valuemax={Math.max(sign < 0 ? 0 : 8, Math.ceil(sign * value))} aria-valuenow={+(sign * value).toFixed(2)} aria-valuetext={text}
      style={{ left: `clamp(26px, ${100 * x}%, 100% - 26px)`, top: y }}
      onKeyDown={e => {
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        adjust(id, e.key, e.shiftKey);
      }}>
      {sign < 0 ? <ArrowDown size={22} /> : <ArrowUp size={16} />}
      <span>{hint || text}</span>
    </button>
  );
}

export function Handles({ result, send, fitted }) {
  const { t } = useLocale();
  const ref = useRef(null), drag = useRef(), draft = useRef(), timer = useRef();
  const [height, resize] = useState(230);
  const [moving, move] = useState();
  const { goal, kind, a, peaks } = result;
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.height));
    observer.observe(ref.current);
    return () => { observer.disconnect(); clearTimeout(timer.current); };
  }, []);
  const current = moving || goal;
  const hit = a.hits[current.hit], after = a.hits[current.after];
  const bass = hit.kind === 'bass';
  const label = (key, v) => t('pressure.' + key, { hit: t('pressure.' + v.kind), where: locationOf(result, v.index, t) });
  const drop = moving ? current.drop : result.drop;
  // A sustained sound has little room to fill: the handle stops where the sound stops.
  const full = moving && goal.lift > 0 && goal.lift <= current.lift && result.lift < goal.lift - 1;
  const lift = moving && !full ? current.lift : result.lift;
  let top = hit.k;
  for (let k = top; k < Math.min(a.envelope.length, hit.k + 0.12 * a.envelope.length / a.duration); k++) {
    if (a.envelope[k] > a.envelope[top] * 1.01) top = k;
  }
  const x = top / a.envelope.length;
  let tailX = ((after.t + current.time) % a.duration) / a.duration;
  if (Math.abs(tailX - x) < 0.065) tailX = x > 0.86 ? x - 0.085 : x + 0.085;
  const y = clamp(yAt(hit.peakDb - drop, a.topDb, height), 23, height - 48);
  const tailY = clamp(Math.min(height - 45, yAt(result.before, a.topDb, height)) - Math.max(0, lift) * scale(height), 20, height - 45);
  const close = Math.abs(y - tailY) < 40 && Math.abs(tailX - x) < 0.45;
  // Side by side at one height, each label points away from the other handle.
  const side = (at, other) => close && at > 0.12 && at < 0.88 ? at < other : at > 0.55;
  function end(cancel = false) {
    clearTimeout(timer.current);
    if (draft.current) send(cancel ? 'cancel' : 'keep', draft.current, kind);
    drag.current = draft.current = null;
    move(null);
  }
  function preview(next) {
    draft.current = next;
    move(next);
    send('preview', next, kind);
  }
  function select(id, v, time) {
    return id === 'drop' ? { ...current, hit: v.index, drop: Math.max(0, v.peakDb - peaks[v.index]) }
      : { ...current, after: v.index, time: time ?? Math.min(0.2, v.gap * 0.65) };
  }
  function adjust(id, key, fine) {
    const next = { ...current };
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const index = a.main.findIndex(v => v === (id === 'drop' ? hit : after));
      preview(select(id, a.main[(index + (key === 'ArrowLeft' ? -1 : 1) + a.main.length) % a.main.length]));
    } else {
      const delta = (key === 'ArrowUp' ? 1 : -1) * (id === 'drop' ? -1 : 1);
      next[id] = key === 'Home' ? 0 : key === 'End' ? limit[id] : clamp(current[id] + delta * (fine ? 0.1 : 0.5), 0, limit[id]);
      preview(next);
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => end(), 120);
  }
  function start(e) {
    if (e.button || drag.current) return;
    if (draft.current) end();
    const box = ref.current.getBoundingClientRect();
    let id = e.target.closest('.pull-handle')?.dataset.id;
    let initial = { ...goal, drop: clamp(drop, 0, 20), lift: goal.lift > 0 ? clamp(lift, 0, 8) : 0 };
    if (!id) {
      const time = (e.clientX - box.left) / box.width * a.duration;
      const v = a.hits.findLast(q => q.t <= time + 0.015) || a.hits[0];
      id = time - v.t < 0.1 ? 'drop' : 'lift';
      initial = select(id, v, clamp(time - v.t, 0.1, Math.max(0.1, v.gap - 0.05)));
    }
    e.preventDefault();
    ref.current.setPointerCapture(e.pointerId);
    ref.current.querySelector('[data-id=' + id + ']').focus({ preventScroll: true });
    drag.current = { id, initial, start: e.clientY, pointer: e.pointerId };
  }
  function slide(e) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const { id, initial } = d;
    const dy = e.clientY - d.start;
    if (!draft.current && Math.abs(dy) < 2) return;
    let value = initial[id] + dy * (id === 'drop' ? 1 : -1) / scale(height);
    if (id === 'drop' && !e.shiftKey) {
      const input = a.hits[initial.hit].peakDb;
      const peer = a.main.find(v => input - v.peakDb > 0.7 && Math.abs(input - value - v.peakDb) < 0.5);
      if (peer) value = input - peer.peakDb;
    }
    preview({ ...initial, [id]: clamp(value, 0, limit[id]) });
  }
  return (
    <div ref={ref} className="fp-screen pull-picture" onPointerDown={start} onPointerMove={slide}
      onPointerUp={e => drag.current?.pointer === e.pointerId && end()} onPointerCancel={() => end(true)}
      onLostPointerCapture={() => drag.current && end(true)}>
      <Picture result={result} line={moving && drag.current?.id === 'drop' ? hit.peakDb - drop : null} />
      <div className="pull-key"><i />{t('pressure.cut')}<i />{t('pressure.fill')}</div>
      <Handle id="drop" label={label('peak', hit)} value={drop} adjust={adjust} x={x} y={y} left={side(x, tailX)}
        hint={!moving && !close && fitted && t(bass ? 'pressure.fittedBass' : 'pressure.fitted')} />
      <Handle id="lift" label={label('tail', after)} value={lift} adjust={adjust} x={tailX} y={tailY} left={side(tailX, x)}
        hint={goal.lift > 0 && result.lift < 0.5 && (full || !moving) ? t('pressure.full') : !moving && !close && lift < 0.25 && t(bass ? 'pressure.liftBass' : after.kind === 'snare' ? 'pressure.liftDrums' : 'pressure.lift')} />
    </div>
  );
}
