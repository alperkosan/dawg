import React from 'react';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, U, clamp, fromPos, toPos, usePlugin } from '../kit';
import { useLfoPhase } from './lfoPhase';

const SECONDS = 4; // how much of the past the screen shows
const EDGE = 26; // gap between "now" and the right edge
const REACH = 0.4; // largest swing, as a share of the screen height
const RATE = [0.1, 10];
const VOICES = [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }));

/** Same as the processor: the LFO shape, and the largest swing in ms the delay leaves room for. */
const lfo = (cycles) => {
  const t = cycles - Math.floor(cycles);
  const tri = t < 0.25 ? 4 * t : t < 0.75 ? 2 - 4 * t : 4 * t - 4;
  return Math.sin(t * 2 * Math.PI) * 0.7 + tri * 0.3;
};
const room = (delayTime) => Math.min(15, Math.max(0, delayTime - 0.5));

/** Swing in ms <-> share of the screen height. Square root, so small swings stay readable. */
const msToShare = (ms) => Math.sqrt(ms / 15) * REACH;
const shareToMs = (share) => 15 * (clamp(share, 0, REACH) / REACH) ** 2;

export default function StardustChorusUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const phaseAt = useLfoPhase(p.effectNode, v.rate);
  const voices = clamp(Math.floor(v.voices), 1, 5);
  const swing = v.depth * room(v.delayTime);

  // Steepest part of the LFO bends the pitch most
  const cents = 1200 * Math.log2(1 + (swing / 1000) * v.rate * (0.7 * 2 * Math.PI + 0.3 * 4));

  const draw = (ctx, w, h, now) => {
    const phase = phaseAt(now);
    const mid = h / 2;
    const end = w - EDGE;
    const perPixel = SECONDS / end;
    const amp = msToShare(swing) * h;
    const lead = 0.25 * v.stereoWidth; // the right channel runs ahead of the left

    for (let s = 1; s < SECONDS; s++) {
      const x = end - s / perPixel;
      D.line(ctx, x, 0, x, h, D.tone(0.09));
      D.text(ctx, `${s} s ago`, x + 5, h - 9, { alpha: 0.4 });
    }

    D.text(ctx, `Detune ±${cents.toFixed(cents < 10 ? 1 : 0)} cents`, 14, h - 9, { alpha: 0.9, size: 13, weight: 600 });

    const y = (voice, x, ahead) => mid - lfo(phase - (end - x) * perPixel * v.rate + voice / voices + ahead) * amp;
    const strength = 0.25 + 0.75 * Math.min(1, v.wet * 1.6);
    for (let i = 0; i < voices; i++) {
      // The band between left and right is the stereo spread of this voice
      ctx.fillStyle = D.tone(0.13 * strength);
      ctx.beginPath();
      for (let x = 0; x <= end; x += 2) ctx.lineTo(x, y(i, x, 0));
      for (let x = end; x >= 0; x -= 2) ctx.lineTo(x, y(i, x, lead));
      ctx.fill();
      D.curve(ctx, end, (x) => y(i, x, lead / 2), D.tone(0.85 * strength), 2);
    }

    // The dry sound never moves
    D.line(ctx, 0, mid, w, mid, D.tone(0.12 + 0.88 * Math.min(1, (1 - v.wet) * 1.4)), 5);

    // Where each voice is now
    ctx.fillStyle = D.HIT;
    for (let i = 0; i < voices; i++) {
      ctx.beginPath();
      ctx.arc(end, y(i, end, lead / 2), 7, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const rateX = 0.06 + toPos(v.rate, ...RATE, 'log') * 0.78;
  const handles = [{
    id: 'swing', label: 'Rate and depth', text: `${U.hz.show(v.rate)}, ${U.pct.show(v.depth)}`,
    x: rateX, y: 0.5 - msToShare(swing),
    onDrag: ({ x, y }) => p.set({
      rate: fromPos((x - 0.06) / 0.78, ...RATE, 'log'),
      depth: clamp(shareToMs(0.5 - y) / Math.max(0.1, room(v.delayTime)), 0, 1),
    }),
    onReset: () => p.set({ rate: p.defaults.rate, depth: p.defaults.depth }),
  }];

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="Each chorus voice drifting around the dry sound" draw={draw} handles={handles} />}
    >
      <Group>
        <Dial size="l" label="Rate" min={RATE[0]} max={RATE[1]} curve="log" unit={U.hz} {...p.bind('rate')} />
        <Dial size="l" label="Depth" min={0} max={1} unit={U.pct} {...p.bind('depth')} />
      </Group>
      <Stack><Segments label="Voices" options={VOICES} {...p.bind('voices')} value={voices} /></Stack>
      <Group>
        <Dial label="Delay" min={1} max={20} unit={U.ms} {...p.bind('delayTime')} />
        <Dial label="Spread" min={0} max={1} unit={U.pct} {...p.bind('stereoWidth')} />
      </Group>
      <Group end>
        <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
      </Group>
    </Faceplate>
  );
}
