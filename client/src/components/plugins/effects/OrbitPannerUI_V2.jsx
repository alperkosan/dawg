import React, { useRef, useState } from 'react';
import { D, Dial, Faceplate, Group, Screen, Stack, Switch, U, clamp, useSignal } from '../kit';
import { useSongPlugin } from './songSync';
import { useLfoPhase } from './lfoPhase';

const SIDE = 0.34; // share of the screen used by the one-turn graph
const RING = 0.39; // radius of the circle, as a share of the screen height
const GRIP = 0.455; // the handle sits just outside it, clear of the moving sound
const TRAIL = 40; // points, one per 1/60 s

// Slow to fast: stored index, name, length in beats
const NOTES = [
  [5, '1/1', 4], [4, '1/2', 2], [7, '1/4 dot', 1.5], [3, '1/4', 1], [6, '1/8 dot', 0.75], [9, '1/4 trip', 2 / 3],
  [2, '1/8', 0.5], [8, '1/8 trip', 1 / 3], [1, '1/16', 0.25], [0, '1/32', 0.125],
];
const noteAt = (id) => Math.max(0, NOTES.findIndex(([x]) => x === Math.floor(id)));
const NOTE = {
  show: (i) => NOTES[Math.round(i)][1],
  read: (t) => {
    const name = t.trim().toLowerCase();
    const i = NOTES.findIndex(([, label]) => label === name);
    return i < 0 ? NaN : i;
  },
};
const SHAPE = {
  show: (s) => (s <= 0.35 ? 'Sine' : s < 0.62 ? 'Rounded' : s <= 0.68 ? 'Triangle' : s < 0.95 ? 'Steep' : 'Square'),
  read: (t) => ({ sin: 0, rou: 0.5, tri: 0.66, ste: 0.83, squ: 1 }[t.trim().toLowerCase().slice(0, 3)] ?? NaN),
};

/** The processor's LFO, -1 left to 1 right. */
const lfo = (cycles, shape) => {
  const t = cycles - Math.floor(cycles);
  const sine = Math.sin(t * 2 * Math.PI);
  const triangle = (2 / Math.PI) * Math.asin(sine);
  if (shape <= 0.33) return sine;
  const mix = (shape - (shape <= 0.66 ? 0.33 : 0.66)) * 3;
  return shape <= 0.66 ? sine * (1 - mix) + triangle * mix : triangle * (1 - mix) + (t < 0.5 ? 1 : -1) * mix;
};

/** Heard direction in radians, 0 = ahead, quarter turn = at a speaker, further = out of phase. Mix pulls it ahead. */
const direction = (pan, wet) => {
  const a = ((pan + 1) * Math.PI) / 4;
  return 2 * (Math.atan2(1 - wet + wet * Math.sin(a), 1 - wet + wet * Math.cos(a)) - Math.PI / 4);
};

export default function OrbitPannerUI(props) {
  const p = useSongPlugin(props, (s) => s.tempoSync > 0.5);
  const { v } = p;
  const synced = v.tempoSync > 0.5;
  const note = noteAt(v.noteDivision);
  const rate = synced ? v.bpm / 60 / NOTES[note][2] : v.rate;
  const signal = useSignal(p);
  const phaseAt = useLfoPhase(p.effectNode, rate);
  const level = useRef(0);

  const extent = v.depth * v.stereoWidth;
  const [size, setSize] = useState({ w: 800, h: 300 }); // the handle needs it to stay on the circle

  const draw = (ctx, w, h, now) => {
    if (w !== size.w || h !== size.h) setSize({ w, h });
    const phase = phaseAt(now);
    const split = Math.round(w * (1 - SIDE));
    const cx = split / 2;
    const cy = h / 2;
    const r = h * RING;
    const angle = (cycles) => direction(lfo(cycles, v.shape) * extent, v.wet);
    const place = (a, radius = r) => [cx + Math.sin(a) * radius, cy - Math.cos(a) * radius];

    // The circle around the listener, and the part of it this setting uses
    ctx.strokeStyle = D.tone(0.14);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    const far = direction(extent, v.wet);
    ctx.strokeStyle = D.tone(0.3);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2 - far, -Math.PI / 2 + far);
    ctx.stroke();
    D.line(ctx, ...place(far), ...place(far, h * GRIP), D.BONE, 2);
    D.text(ctx, 'Left', cx - r - 16, cy + 5, { align: 'right', alpha: 0.9, size: 15, weight: 700 });
    D.text(ctx, 'Right', cx + r + 16, cy + 5, { alpha: 0.9, size: 15, weight: 700 });
    if (far > Math.PI / 2 + 0.01) D.text(ctx, 'Out of phase', cx, cy + r * 0.62, { align: 'center', alpha: 0.6, size: 12 });

    // Listener from above, facing up
    ctx.fillStyle = D.BONE;
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.moveTo(cx - 6, cy - 10);
    ctx.lineTo(cx, cy - 20);
    ctx.lineTo(cx + 6, cy - 10);
    ctx.fill();
    ctx.fillRect(cx - 17, cy - 5, 34, 10);

    // Trail: equal steps in time, so wide gaps mean fast movement
    for (let i = TRAIL; i > 0; i--) {
      const [x, y] = place(angle(phase - (i / 60) * rate));
      const fade = 1 - i / (TRAIL + 1);
      ctx.fillStyle = D.tone(0.75 * fade * fade);
      ctx.beginPath();
      ctx.arc(x, y, 3 + 6 * fade, 0, Math.PI * 2);
      ctx.fill();
    }

    level.current += (Math.min(1, signal.peak()) - level.current) * 0.4;
    const [x, y] = place(angle(phase));
    ctx.fillStyle = D.HIT;
    ctx.beginPath();
    ctx.arc(x, y, 9 + 8 * level.current, 0, Math.PI * 2);
    ctx.fill();

    // One full turn, top to bottom
    const side = w - split;
    const middle = split + side / 2;
    const reach = side / 2 - 26;
    const top = 34;
    const tall = h - top - 18;
    ctx.fillStyle = D.SCREEN_SIDE;
    ctx.fillRect(split, 0, side, h);
    D.line(ctx, middle, top, middle, top + tall, D.tone(0.14));
    D.text(ctx, 'L', middle - reach, 22, { align: 'center', alpha: 0.6, size: 12 });
    D.text(ctx, 'R', middle + reach, 22, { align: 'center', alpha: 0.6, size: 12 });
    const across = (cycles) => middle + (angle(cycles) / Math.max(Math.PI / 2, far)) * reach;
    ctx.strokeStyle = D.BONE;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i <= tall; i++) ctx.lineTo(across(Math.min(0.99999, i / tall)), top + i);
    ctx.stroke();
    ctx.fillStyle = D.HIT;
    ctx.beginPath();
    ctx.arc(across(phase), top + phase * tall, 6, 0, Math.PI * 2);
    ctx.fill();
  };

  // Drag the right-hand end of the path around the circle
  const cx = (1 - SIDE) / 2;
  const radius = (size.h * GRIP) / size.w;
  const end = direction(extent, v.wet);
  const handles = [{
    id: 'depth', label: 'Depth', text: U.pct.show(v.depth),
    x: cx + Math.sin(end) * radius, y: 0.5 - Math.cos(end) * GRIP,
    onDrag: ({ x, y }) => {
      const wanted = Math.atan2((x - cx) / radius, (0.5 - y) / GRIP);
      const target = wanted < -Math.PI / 2 ? Math.PI : Math.max(0, wanted);
      let best = 0;
      for (let d = 0.005; d <= 1.0001; d += 0.005) {
        if (Math.abs(direction(d * v.stereoWidth, v.wet) - target) < Math.abs(direction(best * v.stereoWidth, v.wet) - target)) best = d;
      }
      p.set('depth', clamp(best, 0, 1));
    },
    onReset: () => p.set('depth', p.defaults.depth),
  }];

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="The sound moving around the listener, seen from above" draw={draw} handles={handles} />}
    >
      <Group>
        {synced ? (
          <Dial size="l" label="Rate" min={0} max={NOTES.length - 1} step={1} unit={NOTE}
            value={note} defaultValue={noteAt(p.defaults.noteDivision)} onChange={(i) => p.set('noteDivision', NOTES[i][0])} />
        ) : (
          <Dial size="l" label="Rate" min={0.01} max={20} curve="log" unit={U.hz} {...p.bind('rate')} />
        )}
        <Dial size="l" label="Depth" min={0} max={1} unit={U.pct} {...p.bind('depth')} />
      </Group>
      <Stack>
        <Switch label="Sync to tempo" value={synced ? 1 : 0} onChange={(on) => p.set('tempoSync', on)} />
      </Stack>
      <Group>
        <Dial label="Shape" min={0.33} max={1} unit={SHAPE} {...p.bind('shape')} />
        <Dial label="Width" min={0} max={2} bipolar={false} unit={U.x} {...p.bind('stereoWidth')} />
      </Group>
      <Group end>
        <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
      </Group>
    </Faceplate>
  );
}
