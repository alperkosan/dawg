import React, { useEffect, useRef } from 'react';
import { D, Dial, Faceplate, Group, Pick, Screen, Stack, Switch, U, clamp, toDb, useNodeMessages, usePlugin } from '../kit';
import { Figure, SplitScreen } from './LoudnessParts';
import { showCut } from './loudness';

const FULL = 1.7;              // amplitude at the edge of the screen
const VIEW = 1200;             // samples across the screen (25 ms)

const SHAPES = [
  { value: 0, label: 'Hard' }, { value: 1, label: 'Soft' }, { value: 2, label: 'Tube' },
  { value: 3, label: 'Diode' }, { value: 4, label: 'Fold' }, { value: 5, label: 'Crush' },
];
const CRUSH = 5;
const bits = { show: (v) => `${Math.floor(4 + v * 0.12)} bit`, read: (t) => (U.int.read(t) - 4) / 0.12 + 0.01 };
const lin = (db) => 10 ** (db / 20);

/** The processor's shape(), used only to explain the setting while nothing is playing. */
function shape(x, { mode, hardness, harmonics }, c) {
  const a = Math.abs(x);
  const h = hardness / 100;
  const bend = (t, top, f) => (a > t ? t + (top - t) * f((a - t) / (top - t)) : a);
  const half = x > 0 ? c : c * 0.8;
  const step = 2 / 2 ** Math.floor(4 + h * 12);
  const fold = (a - c) % (2 * c);
  let y = [
    () => Math.min(a, c),
    () => bend(c * 0.85 * h, c, Math.tanh),
    () => bend(half * 0.85 * h, half, Math.tanh),
    () => bend(c * 0.5 * h, c, (z) => 1 - Math.exp(-z)),
    () => (a > c ? Math.abs(c - fold) : a),
    () => Math.min(c, Math.round(a / step) * step),
  ][mode]();
  if (a > y) y -= (harmonics / 200) * c * (a - y) / (a - y + c);
  return Math.sign(x) * y;
}

export default function ClipperUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const m = useRef({ before: null, after: null, start: 0, held: 0, at: -1e9, cut: 0, share: 0 });
  const ceiling = lin(v.ceiling);
  const playing = () => performance.now() - m.current.at < 400;

  // The processor sends its waveform only while a window is open
  useEffect(() => {
    const port = p.effectNode?.port;
    port?.postMessage({ type: 'scope', value: true });
    return () => port?.postMessage({ type: 'scope', value: false });
  }, [p.effectNode]);

  useNodeMessages(p.effectNode, ({ type, before, after }) => {
    if (type !== 'scope') return;
    const s = m.current;
    let [top, out, clipped, loudest] = [0, 0, 0, 0];
    for (let i = 0; i < before.length; i++) {
      if (Math.abs(before[i]) > top) { top = Math.abs(before[i]); loudest = i; }
      out = Math.max(out, Math.abs(after[i]));
      if (Math.abs(before[i]) - Math.abs(after[i]) > 0.01) clipped++;
    }
    if (top > 0.001) s.at = performance.now();
    s.held *= 0.82;
    if (top > 0.001 && top >= s.held) {
      // Keep the loudest moment in view for a beat, starting where the wave rises through zero
      let start = clamp(loudest - 300, 0, before.length - VIEW);
      while (start > 0 && !(before[start - 1] < 0 && before[start] >= 0)) start--;
      Object.assign(s, { before, after, start, held: top });
    }
    s.cut = Math.max(top > 0.001 ? toDb(top) - toDb(out) : 0, s.cut * 0.92);
    s.share += (clipped / before.length - s.share) * 0.15;
  });

  const draw = (ctx, w, h) => {
    const s = m.current;
    const mid = h / 2;
    const y = (x) => mid - (x / FULL) * mid;
    const live = s.before && playing();
    let read;
    if (live) {
      read = (wave, x) => {
        const at = s.start + (x / w) * (VIEW - 1);
        const i = Math.floor(at);
        return wave[i] + (wave[i + 1] - wave[i]) * (at - i);
      };
    } else {
      const drive = lin(v.preGain);
      read = (wave, x) => { const sine = drive * Math.sin((x / w) * Math.PI * 4); return wave === 'after' ? shape(sine, v, ceiling) : sine; };
    }
    const before = live ? s.before : 'before';
    const after = live ? s.after : 'after';

    // What was cut
    ctx.beginPath();
    for (let x = 0; x <= w; x += 1) ctx.lineTo(x, y(read(before, x)));
    for (let x = Math.floor(w); x >= 0; x -= 1) ctx.lineTo(x, y(read(after, x)));
    ctx.fillStyle = live ? D.HIT : D.tone(0.16);
    ctx.fill();
    // What is left
    ctx.beginPath();
    ctx.moveTo(0, mid);
    for (let x = 0; x <= w; x += 1) ctx.lineTo(x, y(read(after, x)));
    ctx.lineTo(w, mid);
    ctx.fillStyle = D.tone(live ? 0.78 : 0.36);
    ctx.fill();
    D.line(ctx, 0, mid, w, mid, D.tone(0.3));
    D.line(ctx, 0, y(-ceiling), w, y(-ceiling), D.tone(), 2);
  };

  const setCeiling = (amp) => p.set('ceiling', clamp(toDb(amp), -10, 3));
  const handles = [{
    id: 'ceiling', label: 'Ceiling', text: U.db.show(v.ceiling), shape: 'line', axis: 'y', x: 0, y: 0.5 - ceiling / FULL / 2,
    onDrag: ({ y }) => setCeiling((0.5 - y) * 2 * FULL),
    onReset: () => p.set('ceiling', p.defaults.ceiling),
    onWheel: (dir) => p.set('ceiling', clamp(v.ceiling + dir * 0.1, -10, 3)),
  }];

  // The lower line moves the ceiling too; anywhere else the wave itself is pulled taller
  const grab = (e) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const { top, height } = el.getBoundingClientRect();
    const lower = Math.abs((e.clientY - top) / height - (0.5 + ceiling / FULL / 2)) * height < 8;
    const from = { y: e.clientY, drive: v.preGain, ceiling };
    const move = (ev) => {
      const by = (ev.clientY - from.y) / height;
      if (lower) setCeiling(from.ceiling + by * 2 * FULL);
      else p.set('preGain', clamp(from.drive - by * 24 * (ev.shiftKey ? 0.15 : 1), -12, 12));
    };
    const stop = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
    };
    el.setPointerCapture(e.pointerId);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };

  // Every shape opens at a setting where it can be heard
  const setShape = (mode) => {
    const soft = mode >= 1 && mode <= 3;
    const reset = (mode === CRUSH) !== (v.mode === CRUSH) || (soft && v.hardness > 90);
    p.set(reset ? { mode, hardness: mode === CRUSH ? 25 : soft ? 50 : 100 } : { mode });
  };

  return (
    <Faceplate
      plugin={p}
      screen={(
        <SplitScreen width={132} figures={(
          <>
            <Figure size={40} hot label="dB cut off" read={() => showCut(playing() ? m.current.cut : 0)} />
            <Figure size={28} label="of the wave clipped" read={() => `${playing() ? Math.round(m.current.share * 100) : 0}%`} />
          </>
        )}>
          <Screen label="The waveform between two ceiling lines, with the parts that are cut off" draw={draw} handles={handles}
            onPointerDown={grab} style={{ cursor: 'ns-resize' }} />
        </SplitScreen>
      )}
    >
      <Group>
        <Dial size="l" label="Drive" min={-12} max={12} unit={U.db} {...p.bind('preGain')} />
        <Dial size="l" label="Ceiling" min={-10} max={3} unit={U.db} {...p.bind('ceiling')} />
      </Group>
      <Stack>
        <Pick label="Shape" options={SHAPES} value={v.mode} onChange={setShape} />
        <Switch label="Oversampling" title="Keeps clipped highs from turning harsh" value={v.oversample >= 2 ? 1 : 0}
          onChange={(on) => p.set('oversample', on ? 2 : 1)} />
      </Stack>
      <Group>
        {v.mode === CRUSH
          ? <Dial label="Bits" min={0} max={99.9} unit={bits} {...p.bind('hardness')} />
          : <Dial label="Hardness" min={0} max={100} unit={U.pct100} disabled={v.mode === 0 || v.mode === 4} {...p.bind('hardness')} />}
        <Dial label="Harmonics" min={0} max={100} unit={U.pct100} {...p.bind('harmonics')} />
      </Group>
      <Group end>
        <Dial label="Output" min={-12} max={12} unit={U.db} {...p.bind('postGain')} />
        <Dial label="Mix" min={0} max={100} unit={U.pct100} {...p.bind('mix')} />
      </Group>
    </Faceplate>
  );
}
