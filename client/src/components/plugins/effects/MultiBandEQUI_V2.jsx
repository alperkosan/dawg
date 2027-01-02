import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EQCalculations } from '@/lib/audio/EQCalculations';
import { keySources } from '@/lib/audio/mixerRoutes';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { useMixerStore } from '@/store/useMixerStore';
import { cutPeak, cutQ, placeOf, slopeOf } from '../../../../public/worklets/eq-bands.js';
import { columns, findPeaks, pitchText } from './eqScreen';
import { D, Dial, Faceplate, Group, Pick, Readout, Screen, Segments, Stack, Switch, U, clamp, fromPos, toDb, toPos, useNodeMessages, usePlugin, useSignal } from '../kit';

const TYPES = [
  { value: 'highpass', label: 'Low cut' },
  { value: 'lowshelf', label: 'Low shelf' },
  { value: 'peaking', label: 'Bell' },
  { value: 'highshelf', label: 'High shelf' },
  { value: 'lowpass', label: 'High cut' },
  { value: 'notch', label: 'Notch' },
];
const SLOPES = [12, 24, 48].map((value) => ({ value, label: `${value} dB/oct` }));
const PLACES = [
  { value: 'stereo', label: 'Stereo' },
  { value: 'mid', label: 'Mid only' },
  { value: 'side', label: 'Side only' },
];
const MODES = [
  { value: 'off', label: 'Off' },
  { value: 'down', label: 'Turn down', title: 'Turns this band down while its range is loud' },
  { value: 'up', label: 'Turn up', title: 'Turns this band up while its range is loud' },
];
const DYNAMICS = { dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 };
const MAX_BANDS = 20;
const Q = { min: 0.1, max: 18 };
const FFT = 8192;
const TOP = -10; // spectrum scale in dBFS, as D.spectrum draws it
const BOTTOM = -100;

const hasGain = (band) => ['peaking', 'lowshelf', 'highshelf'].includes(band.type);
const isCut = (band) => ['highpass', 'lowpass'].includes(band.type);
const defaultQ = (type) => (type === 'peaking' || type === 'notch' ? 1 : 0.71);

/** Vertical scale: small moves around 0 dB get more room, and +-24 dB still fits. */
const EDGE = Math.asinh(27 / 8);
const dbToY = (db) => 0.5 - Math.asinh(db / 8) / EDGE / 2;
const yToDb = (y) => Math.sinh((0.5 - y) * 2 * EDGE) * 8;

/**
 * Decibels at each frequency for the whole EQ, dry signal included. `reduction` is dB taken off per band id
 * (negative when a band is lifted). `part`: what the middle ('mid') or the sides ('side') of the sound get.
 */
export function response(bands, points, sampleRate, wet, reduction = {}, part = 'mid') {
  const other = part === 'mid' ? 'side' : 'mid';
  const filters = bands
    .filter((b) => b.active && placeOf(b) !== other && (!hasGain(b) || Math.abs(b.gain) >= 0.005 || reduction[b.id]))
    .flatMap((b) => EQCalculations.bandSections(b, sampleRate, b.dynamicEnabled ? reduction[b.id] : 0));
  return points.map(({ c1, s1, c2, s2 }) => {
    let re = 1;
    let im = 0;
    for (const { b0, b1, b2, a1, a2 } of filters) {
      const nr = b0 + b1 * c1 + b2 * c2;
      const ni = -b1 * s1 - b2 * s2;
      const dr = 1 + a1 * c1 + a2 * c2;
      const di = -a1 * s1 - a2 * s2;
      const m = dr * dr + di * di;
      const hr = (nr * dr + ni * di) / m;
      const hi = (ni * dr - nr * di) / m;
      [re, im] = [re * hr - im * hi, re * hi + im * hr];
    }
    return toDb(Math.hypot(1 - wet + wet * re, wet * im));
  });
}

/** An analyser on a node while the window is open. read() gives its bins in dB, or null. */
function useTap(node) {
  const tap = useRef(null);
  useEffect(() => {
    const context = node?.context;
    if (!context?.createAnalyser || typeof node.connect !== 'function') return undefined;
    const analyser = context.createAnalyser();
    analyser.fftSize = FFT;
    analyser.smoothingTimeConstant = 0.82;
    try { node.connect(analyser); } catch { return undefined; }
    tap.current = { analyser, bins: new Float32Array(analyser.frequencyBinCount) };
    return () => {
      tap.current = null;
      try { node.disconnect(analyser); } catch { /* the node is gone already */ }
    };
  }, [node]);
  return useMemo(() => ({
    read() {
      const t = tap.current;
      if (!t) return null;
      t.analyser.getFloatFrequencyData(t.bins);
      return t.bins;
    },
    binHz: () => (tap.current ? tap.current.analyser.context.sampleRate / FFT : 0),
  }), []);
}

const buttonStyle = { height: 28, padding: '0 11px', borderRadius: 5, background: 'var(--soft)', fontWeight: 600, whiteSpace: 'nowrap' };

export default function MultiBandEQUI(props) {
  const p = usePlugin(props);
  const { v, set, effectNode, effect } = p;
  const signal = useSignal(p, { fftSize: FFT, smoothing: 0.82 });
  const bands = useMemo(() => (v.bands || []).map((b) => ({ ...DYNAMICS, ...b })), [v.bands]);
  const latest = useRef(bands);
  latest.current = bands;

  const [selectedId, select] = useState(null);
  const band = bands.find((b) => b.id === selectedId) || bands.find(hasGain) || bands[0];
  const change = useCallback((id, values) => {
    latest.current = latest.current.map((b) => (b.id === id ? { ...b, ...values } : b));
    set('bands', latest.current);
  }, [set]);
  const add = useCallback((frequency = 1000, gain = 0) => {
    if (latest.current.length >= MAX_BANDS) return;
    const id = `band-${Date.now()}`;
    latest.current = [...latest.current, { ...DYNAMICS, id, type: 'peaking', frequency, gain: clamp(gain, -24, 24), q: 1, active: true }];
    set('bands', latest.current);
    select(id);
  }, [set]);
  const remove = useCallback((id) => {
    const i = latest.current.findIndex((b) => b.id === id);
    if (i < 0) return;
    latest.current = latest.current.filter((b) => b.id !== id);
    set('bands', latest.current);
    select((latest.current[i] || latest.current[i - 1])?.id ?? null);
  }, [set]);

  useEffect(() => {
    effectNode?.port?.postMessage({ type: 'updateBands', bands: v.bands || [] });
  }, [effectNode, v.bands]);

  const meter = useRef({ reduction: {}, level: {}, key: undefined });
  useNodeMessages(effectNode, (m) => { if (m.type === 'dynamics') meter.current = m; });

  // Other channels: one to compare with on the screen, one a band can listen to
  const tracks = useMixerStore((s) => s.mixerTracks);
  const others = useMemo(() => tracks.filter((t) => t.id !== p.trackId && t.type !== 'master').map((t) => ({ value: t.id, label: t.name })), [tracks, p.trackId]);
  const [compareId, setCompare] = useState('');
  const compareName = others.find((o) => o.value === compareId)?.label;
  const [compareNode, setCompareNode] = useState(null);
  useEffect(() => {
    setCompareNode(compareId ? AudioEngineGlobal.get()?.mixerInserts?.get(compareId)?.output || null : null);
  }, [compareId, tracks]);
  const before = useTap(effectNode?.inputNode || null);
  const compare = useTap(compareNode);

  // "Hear band": only the selected band's range goes out while it is held. Never stored, ends with the window.
  const [held, setHeld] = useState(false);
  const bandRef = useRef(band);
  bandRef.current = band;
  const hear = useCallback((on) => {
    setHeld(on);
    effectNode?.port?.postMessage({ type: 'listen', band: on ? bandRef.current?.id ?? null : null });
  }, [effectNode]);
  useEffect(() => {
    if (held) effectNode?.port?.postMessage({ type: 'listen', band: band?.id ?? null });
  }, [held, band?.id, effectNode]);
  useEffect(() => () => effectNode?.port?.postMessage({ type: 'listen', band: null }), [effectNode]);

  // What the kit's Screen has no props for: click to select, double-click to add, delete with the keyboard,
  // the place under the mouse
  const inside = useRef(null);
  const actions = useRef({});
  actions.current = { remove: () => band && remove(band.id), undo: p.undo, redo: p.redo, hear };
  const pointer = useRef(null);
  useEffect(() => {
    const screen = inside.current.parentElement;
    const plate = screen.closest('.fp');
    const pick = (e) => {
      const handle = e.target.closest('.fp-handle');
      if (!handle) return;
      if (e.type === 'pointerdown') {
        document.activeElement?.blur(); // a value being typed belongs to the band that was selected
        handle.focus({ preventScroll: true });
      }
      select(latest.current[[...screen.querySelectorAll('.fp-handle')].indexOf(handle)]?.id);
    };
    const doubleClick = (e) => {
      if (e.target.closest('.fp-handle')) return;
      const r = screen.getBoundingClientRect();
      add(D.xFreq(e.clientX - r.left, r.width), yToDb((e.clientY - r.top) / r.height));
    };
    const move = (e) => {
      const r = screen.getBoundingClientRect();
      pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const leave = () => { pointer.current = null; };
    // The arrangement takes Delete and undo before any window sees them, so claim them for keys pressed in here.
    // Space and Enter on "Hear band" hold it, and must not start the song.
    const hearKey = (e) => (e.key === ' ' || e.key === 'Enter') && e.target.closest?.('[data-hear]');
    const onKeyDown = (e) => {
      if (!plate.contains(e.target) || /INPUT|SELECT/.test(e.target.tagName)) return false;
      const undo = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z';
      if (hearKey(e)) { if (!e.repeat) actions.current.hear(true); }
      else if (undo) actions.current[e.shiftKey ? 'redo' : 'undo']();
      else if (e.key === 'Delete' || e.key === 'Backspace') { actions.current.remove(); plate.focus({ preventScroll: true }); }
      else return false;
      e.preventDefault();
      e.stopPropagation();
      return true;
    };
    const onKeyUp = (e) => {
      if (!plate.contains(e.target) || !hearKey(e)) return false;
      actions.current.hear(false);
      e.preventDefault();
      return true;
    };
    const context = `EQ_${effect.id}`;
    ShortcutManager.registerContext(context, SHORTCUT_PRIORITY.SYSTEM, { onKeyDown, onKeyUp });
    screen.addEventListener('pointerdown', pick, true);
    screen.addEventListener('focusin', pick);
    screen.addEventListener('dblclick', doubleClick);
    screen.addEventListener('pointermove', move);
    screen.addEventListener('pointerleave', leave);
    plate.addEventListener('keydown', onKeyDown);
    plate.addEventListener('keyup', onKeyUp);
    return () => {
      ShortcutManager.unregisterContext(context);
      screen.removeEventListener('pointerdown', pick, true);
      screen.removeEventListener('focusin', pick);
      screen.removeEventListener('dblclick', doubleClick);
      screen.removeEventListener('pointermove', move);
      screen.removeEventListener('pointerleave', leave);
      plate.removeEventListener('keydown', onKeyDown);
      plate.removeEventListener('keyup', onKeyUp);
    };
  }, [add, effect.id]);
  useEffect(() => {
    inside.current.parentElement.querySelectorAll('.fp-handle').forEach((el, i) => {
      el.style.background = bands[i]?.id === band?.id ? 'var(--bone)' : '';
      el.style.opacity = bands[i]?.active ? '' : 0.45;
    });
  });

  const dynamic = Boolean(band && hasGain(band) && band.dynamicEnabled);
  const keyless = () => Boolean(dynamic && band.key === 'side' && (!v.scSourceId || meter.current.key === false));

  const cache = useRef({});
  const view = useRef({ last: 0, peaksAt: 0, labels: [], n: 0 });
  const draw = (ctx, w, h, now) => {
    const s = view.current;
    const dt = clamp((now - (s.last || now)) / 1000, 0, 0.1);
    s.last = now;
    const n = Math.floor(w / 2) + 1;
    if (s.n !== n) Object.assign(s, { n, out: new Float32Array(n), in: new Float32Array(n), other: new Float32Array(n), hold: new Float32Array(n).fill(-200), clash: new Float32Array(n) });
    const sy = (db) => clamp(D.dbY(db, h, TOP, BOTTOM), 0, h);
    const line = (values, style, width, dash) => {
      ctx.save();
      if (dash) ctx.setLineDash(dash);
      D.curve(ctx, w, (x) => sy(values[Math.min(n - 1, Math.round(x / 2))]), style, width);
      ctx.restore();
    };

    // After the EQ (filled), before it (thin), the peaks it held, and another channel to compare with
    const bins = signal.freq();
    D.spectrum(ctx, w, h, bins, signal.binHz, { fill: D.tone(0.2) });
    D.freqGrid(ctx, w, h);
    const y = (db) => clamp(dbToY(db), -0.1, 1.1) * h;
    for (const db of [24, 12, 6, 0, -6, -12, -24]) {
      D.line(ctx, 0, y(db), w, y(db), D.tone(db ? 0.09 : 0.28));
      D.text(ctx, db > 0 ? `+${db}` : String(db), 8, y(db) + (db === 24 ? 13 : -4), { alpha: 0.4 });
    }
    const legend = [];
    if (bins) {
      columns(bins, signal.binHz, w, s.out);
      for (let i = 0; i < n; i++) s.hold[i] = Math.max(s.out[i], s.hold[i] - 9 * dt); // falls 9 dB a second
      line(s.hold, D.tone(0.42), 1);
    }
    const inBins = before.read();
    if (inBins) {
      columns(inBins, before.binHz(), w, s.in);
      line(s.in, D.tone(0.3), 1);
      legend.push(['Before EQ', D.tone(0.45), null]);
    }
    const otherBins = compareNode && compare.read();
    if (otherBins && bins) {
      columns(otherBins, compare.binHz(), w, s.other);
      // Where both are loud at the same moment: each within 24 dB of its own loudest part
      let topOut = -200, topOther = -200;
      for (let i = 0; i < n; i++) { topOut = Math.max(topOut, s.out[i]); topOther = Math.max(topOther, s.other[i]); }
      ctx.fillStyle = D.tone(0.2);
      for (let i = 0; i < n; i++) {
        const both = s.out[i] > Math.max(-78, topOut - 24) && s.other[i] > Math.max(-78, topOther - 24);
        s.clash[i] = both ? 1 : Math.max(0, s.clash[i] - 1.6 * dt);
        if (s.clash[i] > 0.02) {
          const top = sy(Math.min(s.out[i], s.other[i]));
          ctx.globalAlpha = s.clash[i];
          ctx.fillRect(i * 2 - 1, top, 2, h - top);
        }
      }
      ctx.globalAlpha = 1;
      line(s.other, D.tone(0.62), 1.25, [4, 3]);
      legend.push([compareName || 'Other channel', D.tone(0.62), [4, 3]]);
    }

    const rate = effectNode?.context?.sampleRate ?? AudioEngineGlobal.get()?.audioContext?.sampleRate ?? signal.binHz * FFT;
    const sides = bands.some((b) => b.active && placeOf(b) === 'side');
    let c = cache.current;
    if (c.w !== w || c.rate !== rate || c.bands !== bands || c.wet !== v.wet || c.band !== band) {
      const points = c.w === w && c.rate === rate ? c.points : Array.from({ length: Math.ceil(w / 2) + 1 }, (_, i) => {
        const a = (2 * Math.PI * Math.min(D.xFreq(i * 2, w), rate / 2)) / rate;
        return { c1: Math.cos(a), s1: Math.sin(a), c2: Math.cos(2 * a), s2: Math.sin(2 * a) };
      });
      c = {
        w, rate, bands, band, wet: v.wet, points,
        curve: response(bands, points, rate, v.wet),
        side: sides ? response(bands, points, rate, v.wet, {}, 'side') : null,
        own: band?.active ? response([{ ...band, place: 'stereo' }], points, rate, 1) : null,
      };
      cache.current = c;
    }
    const area = (from, to, fill) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      from.forEach((db, i) => ctx.lineTo(i * 2, y(db)));
      for (let i = to.length - 1; i >= 0; i--) ctx.lineTo(i * 2, y(to[i]));
      ctx.fill();
    };

    const moved = meter.current.reduction || {};
    if (c.own) area(c.own, c.own.map(() => 0), D.tone(0.16));
    if (bands.some((b) => b.active && b.dynamicEnabled && Math.abs(moved[b.id] || 0) > 0.1)) {
      area(c.curve, response(bands, c.points, rate, v.wet, moved), D.HIT);
      if (c.side) area(c.side, response(bands, c.points, rate, v.wet, moved, 'side'), D.HIT);
    }
    if (c.side) {
      D.curve(ctx, w, (x) => y(c.side[Math.round(x / 2)]), D.tone(0.55), 1.5);
      legend.push(['Side', D.tone(0.55), null], ['Mid', D.tone(), null]);
    }
    D.curve(ctx, w, (x) => y(c.curve[Math.round(x / 2)]), D.tone(), 3);
    if (!bands.length) D.text(ctx, 'Double-click to add a band', w / 2, h / 2 - 14, { align: 'center', size: 14, alpha: 0.8 });

    // Legend, top left beside the dB scale
    let lx = 44;
    for (const [name, style, dash] of legend) {
      ctx.save();
      if (dash) ctx.setLineDash(dash);
      D.line(ctx, lx, 12, lx + 14, 12, style, 1.5);
      ctx.restore();
      D.text(ctx, name, lx + 19, 16, { size: 12, alpha: 0.6 });
      lx += 19 + ctx.measureText(name).width + 16;
    }

    // The detector of the selected dynamic band against its threshold, at the right edge
    const gauge = dynamic && band.active;
    if (gauge) {
      const x = w - 24, top = Math.min(100, h * 0.45), bottom = h - 30; // below the readout
      const gy = (db) => top + (clamp(-db, 0, 60) / 60) * (bottom - top);
      const heard = meter.current.level?.[band.id];
      ctx.fillStyle = D.tone(0.1);
      ctx.fillRect(x, top, 8, bottom - top);
      if (keyless()) {
        D.text(ctx, 'No key:', x + 8, top - 24, { align: 'right', size: 12, alpha: 0.8 });
        D.text(ctx, 'band holds', x + 8, top - 9, { align: 'right', size: 12, alpha: 0.8 });
      } else if (Number.isFinite(heard)) {
        const ly = gy(heard), ty = gy(band.threshold);
        ctx.fillStyle = D.tone(0.45);
        ctx.fillRect(x, Math.max(ly, ty), 8, bottom - Math.max(ly, ty));
        if (ly < ty) { ctx.fillStyle = D.tone(0.95); ctx.fillRect(x, ly, 8, ty - ly); }
        D.text(ctx, heard > -119 ? `${Math.round(heard)} dB` : '-inf', x + 8, top - 9, { align: 'right', size: 12, alpha: 0.8 });
      }
      const ty = gy(band.threshold);
      D.line(ctx, x - 6, ty, x + 12, ty, D.tone(), 2);
      D.text(ctx, 'Threshold', x - 9, ty + 4, { align: 'right', size: 12, alpha: 0.7 });
    }

    // The strongest peaks carry frequency and note. Held for half a second so that they neither flicker nor jump
    if (bins && now - s.peaksAt > 120) {
      s.peaksAt = now;
      s.sums = s.sums?.length === bins.length + 1 ? s.sums : new Float64Array(bins.length + 1);
      const found = findPeaks(bins, signal.binHz, 5, s.sums);
      for (const l of s.labels) {
        const m = found.find((q) => !q.used && Math.abs(Math.log2(q.f / l.f)) < 0.06);
        if (!m) continue;
        m.used = true;
        l.seen = now;
        l.db = m.db;
        if (now - l.changed > 500 && pitchText(m.f) !== l.text) Object.assign(l, { f: m.f, text: pitchText(m.f), changed: now });
      }
      s.labels = s.labels.filter((l) => now - l.seen < 500);
      for (const q of found) {
        if (q.used || s.labels.length >= 5) continue;
        const x = D.freqX(q.f, w);
        if (s.labels.some((l) => Math.abs(D.freqX(l.f, w) - x) < 104)) continue;
        s.labels.push({ f: q.f, db: q.db, text: pitchText(q.f), seen: now, changed: now });
      }
    }
    for (const l of s.labels) {
      const px = D.freqX(l.f, w), py = sy(l.db);
      const x = clamp(px, 52, w - (gauge ? 110 : 52));
      const ty = Math.max(40, py - 9);
      ctx.fillStyle = D.tone(0.85);
      ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
      // The screen behind the words, so that a curve passing under them does not cross them out
      ctx.font = '500 12px "Archivo Variable", system-ui, sans-serif';
      const half = ctx.measureText(l.text).width / 2 + 3;
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = D.SCREEN;
      ctx.fillRect(x - half, ty - 11, half * 2, 15);
      ctx.globalAlpha = 1;
      D.text(ctx, l.text, x, ty, { align: 'center', size: 12, alpha: 0.85 });
    }

    // Under the mouse: frequency, note and level
    const at = pointer.current;
    if (at && at.x >= 0 && at.x <= w) {
      const hz = D.xFreq(at.x, w);
      D.line(ctx, at.x, 0, at.x, h, D.tone(0.22));
      const level = bins ? s.out[Math.min(n - 1, Math.round(at.x / 2))] : null;
      const text = `${pitchText(hz)}${level !== null && level > BOTTOM ? `   ${Math.round(level)} dB` : ''}`;
      const right = at.x > w - 190;
      D.text(ctx, text, at.x + (right ? -8 : 8), clamp(at.y - 10, 30, h - 24), { align: right ? 'right' : 'left', size: 12, alpha: 0.9 });
    }
  };

  const handles = bands.map((b) => ({
    id: b.id,
    label: `${TYPES.find((t) => t.value === b.type)?.label}${placeOf(b) === 'stereo' ? '' : placeOf(b) === 'mid' ? ' · Mid' : ' · Side'}`,
    text: `${U.hz.show(b.frequency)}  ${hasGain(b) ? U.db.show(b.gain) : `Q ${U.num.show(b.q)}`}${slopeOf(b) === 12 ? '' : `  ${slopeOf(b)} dB/oct`}`,
    axis: b.type === 'notch' ? 'x' : undefined,
    x: toPos(b.frequency, D.FMIN, D.FMAX, 'log'),
    // A cut passes its own frequency at a level set by Q, so its handle moves Q and stays on the curve
    y: dbToY(hasGain(b) ? b.gain : isCut(b) ? toDb(cutPeak(b.q, slopeOf(b))) : 0),
    onDrag: ({ x, y }) => change(b.id, {
      frequency: fromPos(x, D.FMIN, D.FMAX, 'log'),
      ...(hasGain(b) && { gain: clamp(yToDb(y), -24, 24) }),
      ...(isCut(b) && { q: clamp(cutQ(10 ** (yToDb(y) / 20), slopeOf(b)), Q.min, Q.max) }),
    }),
    onReset: () => change(b.id, hasGain(b) ? { gain: 0 } : { q: defaultQ(b.type) }),
    onWheel: (dir, e) => {
      const now = latest.current.find((x) => x.id === b.id);
      select(b.id);
      change(b.id, { q: clamp(now.q * Math.exp(dir * Math.min(0.12, Math.abs(e.deltaY) * 0.003)), Q.min, Q.max) });
    },
  }));

  const bind = (key, defaultValue) => ({ value: band?.[key], defaultValue, disabled: !band, onChange: (x) => change(band.id, { [key]: x }), automate: band && p.place(`bands.${band.id}.${key}`) });
  const mode = dynamic ? (band.dynamicMode === 'up' ? 'up' : 'down') : 'off';

  // One key channel per EQ (scSourceId); each dynamic band chooses whether it listens to it
  const keyed = dynamic && band.key === 'side';
  const keyOptions = useMemo(() => {
    const list = [{ value: '', label: 'This channel' }, ...keySources(tracks, p.trackId, v.scSourceId).map((t) => ({ value: t.id, label: t.name }))];
    if (keyed && !others.some((o) => o.value === v.scSourceId)) list.push({ value: v.scSourceId || '-', label: 'No channel' });
    return list;
  }, [others, tracks, p.trackId, keyed, v.scSourceId]);
  const listenTo = (id) => {
    if (id === '-' || !band) return;
    latest.current = latest.current.map((b) => (b.id === band.id ? { ...b, key: id ? 'side' : 'self' } : b));
    const stillKeyed = latest.current.some((b) => b.key === 'side');
    set({ bands: latest.current, scSourceId: id || (stillKeyed ? v.scSourceId || '' : '') });
  };

  const end = (
    <Group end>
      <Dial label="Output" min={0} max={2} unit={U.gainDb} {...p.bind('output')} />
      <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
    </Group>
  );

  const tools = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto' }}>
      <label className="fp-label" htmlFor={`eq-compare-${effect.id}`}>Compare with</label>
      <div className="fp-pick">
        <select id={`eq-compare-${effect.id}`} value={compareId} onChange={(e) => setCompare(e.target.value)}>
          <option value="">None</option>
          {others.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </div>
      <button
        type="button" data-hear style={{ ...buttonStyle, ...(held && { background: 'var(--ink)', color: 'var(--plate)' }) }}
        aria-pressed={held} disabled={!band} title="Hold to hear only what this band works on"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          hear(true);
        }}
        onPointerUp={() => hear(false)} onPointerCancel={() => hear(false)} onLostPointerCapture={() => held && hear(false)}
        onBlur={() => held && hear(false)}
      >
        Hear band
      </button>
    </div>
  );

  return (
    <Faceplate
      plugin={p}
      tools={tools}
      screen={(
        <Screen label="Equaliser curve over the output spectrum, with the strongest peaks named" draw={draw} handles={handles}>
          <span ref={inside} hidden />
          {dynamic && band.active && (
            <Readout hot label={mode === 'up' ? 'lifting now' : 'ducking now'} read={() => {
              const moved = meter.current.reduction?.[band.id] || 0;
              if (Math.abs(moved) < 0.05) return '0.0';
              return moved > 0 ? `-${moved.toFixed(1)}` : `+${(-moved).toFixed(1)}`;
            }} />
          )}
        </Screen>
      )}
      pages={[
        {
          id: 'band', label: 'Band',
          content: (
            <React.Fragment key={band?.id}>
              <Group>
                <Dial size="l" label="Frequency" min={20} max={20000} curve="log" unit={U.hz} {...bind('frequency', 1000)} />
                {band && isCut(band)
                  ? <Pick label="Slope" options={SLOPES} {...bind('slope')} value={slopeOf(band)} />
                  : <Dial size="l" label="Gain" min={-24} max={24} unit={U.db} {...bind('gain', 0)} disabled={!band || !hasGain(band)} />}
                <Dial label="Q" min={Q.min} max={Q.max} curve="log" unit={U.num} {...bind('q', defaultQ(band?.type))} />
              </Group>
              <Stack>
                <Pick label="Type" options={TYPES} {...bind('type')} />
                <Pick label="Works on" options={PLACES} {...bind('place')} value={placeOf(band)} />
              </Stack>
              <Stack>
                <Switch label="Band on" on={true} off={false} {...bind('active')} />
                <button type="button" style={buttonStyle} disabled={bands.length >= MAX_BANDS} title="Or double-click the screen" onClick={() => add()}>Add band</button>
                <button type="button" style={buttonStyle} disabled={!band} title="Or press Delete" onClick={() => remove(band.id)}>Remove</button>
              </Stack>
              {end}
            </React.Fragment>
          ),
        },
        {
          id: 'dynamics', label: 'Dynamics', on: dynamic,
          content: (
            <React.Fragment key={band?.id}>
              <Stack>
                <Segments label="When loud" options={MODES} value={mode} disabled={!band || !hasGain(band)}
                  onChange={(m) => change(band.id, m === 'off' ? { dynamicEnabled: false } : { dynamicEnabled: true, dynamicMode: m })} />
                <Pick label="Listens to" options={keyOptions} value={keyed ? v.scSourceId || '-' : ''} onChange={listenTo} disabled={!dynamic} />
              </Stack>
              <Group>
                <Dial size="l" label="Threshold" min={-60} max={0} unit={U.db} {...bind('threshold', -12)} disabled={!dynamic} />
                <Dial size="l" label="Ratio" min={1} max={20} curve="log" unit={U.ratio} {...bind('ratio', 2)} disabled={!dynamic} />
              </Group>
              <Group>
                <Dial label="Attack" min={0.1} max={100} curve="log" unit={U.ms} {...bind('attack', 10)} disabled={!dynamic} />
                <Dial label="Release" min={1} max={500} curve="log" unit={U.ms} {...bind('release', 100)} disabled={!dynamic} />
                <Dial label="Range" min={0} max={24} unit={U.db} {...bind('range', 24)} disabled={!dynamic} />
              </Group>
            </React.Fragment>
          ),
        },
      ]}
    />
  );
}
