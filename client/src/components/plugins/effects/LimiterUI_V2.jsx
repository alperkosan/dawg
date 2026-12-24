import React, { useRef } from 'react';
import { D, Dial, Faceplate, Group, Pick, Screen, Stack, Switch, U, clamp, toDb, useNodeMessages, usePlugin } from '../kit';
import { Figure, SplitScreen } from './LoudnessParts';
import { showCut, showLufs, useShortTerm } from './loudness';

const TOP = 9;
const FLOOR = -27;
const BRICK = 6;               // px per column, one of them the joint
const COLUMN = 1024;           // samples per column, as the processor sends them

/** A style changes how fast the limiter lets go; the release value on the plate is the resulting time. */
const STYLES = [
  { value: 0, label: 'Clean', release: 1 },
  { value: 1, label: 'Punchy', release: 0.7 },
  { value: 2, label: 'Loud', release: 0.4 },
  { value: 3, label: 'Smooth', release: 1.3 },
  { value: 4, label: 'Vintage', release: 1.8 },
];
const kneeWidth = { show: (v) => U.db.show(v * 6), read: (t) => U.db.read(t) / 6 };

export default function LimiterUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const loudness = useShortTerm();
  const m = useRef({ queue: [], wall: [], due: 0, last: 0, cut: 0, peak: -100 });

  useNodeMessages(p.effectNode, ({ type, data }) => {
    if (type !== 'metering') return;
    const s = m.current;
    loudness.add(data.lufs);
    s.cut = Math.max(-data.grPeak, s.cut * 0.9);
    s.peak = Math.max(data.outPeakDb, s.peak - 0.1);
    for (let i = 0; i < data.columns.length; i += 2) s.queue.push([toDb(data.columns[i]), toDb(data.columns[i + 1])]);
  });

  const scale = (STYLES[v.mode] || STYLES[0]).release;
  const releaseTime = { show: (x) => U.ms.show(x * scale), read: (t) => U.ms.read(t) / scale };
  const rate = (p.effectNode?.context?.sampleRate || 48000) / COLUMN;

  const draw = (ctx, w, h, now) => {
    const s = m.current;
    const y = (db) => clamp(D.dbY(db, h, TOP, FLOOR), 0, h);
    const wall = y(v.ceiling);

    // Lay bricks at the speed of the sound, a few behind so the wall moves evenly
    s.due += Math.min(0.25, (now - s.last) / 1000) * rate;
    s.last = now;
    if (s.queue.length > 14) s.due += s.queue.length - 14;
    while (s.due >= 1) {
      s.due -= 1;
      if (s.queue.length) s.wall.push(s.queue.shift());
    }
    s.due = Math.min(s.due, 1);
    const fit = Math.ceil(w / BRICK);
    if (s.wall.length > fit) s.wall.splice(0, s.wall.length - fit);

    let heard = false;
    s.wall.forEach(([before, after], i) => {
      if (before < FLOOR) return;
      heard = true;
      const x = w - (s.wall.length - i) * BRICK;
      const out = Math.max(wall, y(after));
      ctx.fillStyle = D.tone(0.78);
      ctx.fillRect(x, out, BRICK - 1, h - out);
      if (before - after < 0.1) return;
      ctx.fillStyle = D.HIT;
      ctx.fillRect(x, y(before), BRICK - 1, out - y(before));
    });

    // In silence: how the level comes back under the ceiling after one hit
    if (!heard) {
      const perMs = (rate * BRICK) / 1000;
      const from = w * 0.3;
      D.line(ctx, from, wall, from, y(v.ceiling - 9), D.tone(0.4), 2);
      ctx.save();
      ctx.translate(from, 0);
      D.curve(ctx, w - from, (x) => y(v.ceiling - 9 * Math.exp(-x / perMs / (v.release * scale))), D.tone(0.4), 2);
      ctx.restore();
    }
    ctx.fillStyle = D.BONE;
    ctx.fillRect(0, wall - 2.5, w, 5);
  };

  const handles = [{
    id: 'ceiling', label: 'Ceiling', text: U.db.show(v.ceiling), shape: 'line', axis: 'y', x: 0, y: (TOP - v.ceiling) / (TOP - FLOOR),
    onDrag: ({ y }) => p.set('ceiling', clamp(TOP - y * (TOP - FLOOR), -10, 0)),
    onReset: () => p.set('ceiling', p.defaults.ceiling),
    onWheel: (dir) => p.set('ceiling', clamp(v.ceiling + dir * 0.1, -10, 0)),
  }];

  const truePeak = v.truePeak && v.oversample >= 2;

  return (
    <Faceplate
      plugin={p}
      screen={(
        <SplitScreen width={176} figures={(
          <>
            <Figure size={52} label="LUFS, last 3 seconds" read={() => showLufs(loudness.value())} />
            <Figure size={52} hot label="dB reduction" read={() => showCut(m.current.cut)} />
            <Figure size={24} label="dB output peak" read={() => (m.current.peak > -60 ? U.num.show(m.current.peak).slice(0, -1) : '–')} />
          </>
        )}>
          <Screen label="Level under the ceiling, with the peaks that were taken off" draw={draw} handles={handles} />
        </SplitScreen>
      )}
    >
      <Group>
        <Dial size="l" label="Gain" min={0} max={18} unit={U.db} {...p.bind('gain')} />
        <Dial size="l" label="Ceiling" min={-10} max={0} unit={U.db} {...p.bind('ceiling')} />
        <Dial size="l" label="Release" min={10} max={1000} curve="log" unit={releaseTime} {...p.bind('release')} />
      </Group>
      <Group>
        <Dial label="Attack" min={0.01} max={10} curve="log" unit={{ ...U.ms, show: (x) => `${x.toFixed(x < 1 ? 2 : 1)} ms` }} {...p.bind('attack')} />
        <Dial label="Lookahead" min={0} max={10} unit={U.ms} {...p.bind('lookahead')} />
        <Dial label="Knee" min={0} max={1} unit={kneeWidth} {...p.bind('knee')} />
        <Dial label="Stereo link" min={0} max={100} unit={U.pct100} {...p.bind('stereoLink')} />
      </Group>
      <Group end>
        <Stack>
          <Pick label="Style" options={STYLES} {...p.bind('mode')} />
          <Switch label="True peak" title="Also catch peaks between samples" value={truePeak ? 1 : 0}
            onChange={(on) => p.set(on ? { truePeak: 1, oversample: Math.max(4, v.oversample) } : { truePeak: 0 })} />
          <Switch label="Lift to 0 dB" title="Turn the result up by as much as the ceiling was lowered" {...p.bind('autoGain')} />
        </Stack>
      </Group>
    </Faceplate>
  );
}
