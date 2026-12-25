import React from 'react';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, U, clamp, toDb, usePlugin, useSignal } from '../kit';
import { useLfoPhase } from './lfoPhase';
import { bassPole, phaserDry } from '../../../../public/worklets/motion.js';

const BOTTOM = -24; // dB
const [LOW, SPAN] = [200, 1800]; // Hz, the processor's sweep
const NOTCHES = [1, 2, 3, 4, 5, 6].map((n) => ({ value: n * 2, label: String(n) }));

// The processor adds the stored value to a fixed quarter cycle, so 90 means fully opposite
const OPPOSITE = { show: (v) => `${(v + 90).toFixed(0)}°`, read: (t) => U.deg.read(t) - 90 };

const sweepHz = (phase, depth) => LOW + SPAN * depth * (Math.sin(phase * 2 * Math.PI) + 1) / 2;

// Add the unmoved one-pole bass as a complex response, including its phase.
function gainDb(x, y, w, blend, rate) {
  if (!blend) return toDb(Math.hypot(x, y));
  const a = bassPole(rate);
  const re = 1 - (1 - a) * Math.cos(w);
  const im = (1 - a) * Math.sin(w);
  const k = a / (re * re + im * im);
  return toDb(Math.hypot(x + k * (re * (1 - x) - im * y), y - k * (im * (1 - x) + re * y)));
}

function response(hz, tuned, { stages, feedback, wet, blend }, sampleRate, peak = false) {
  const w = (2 * Math.PI * hz) / sampleRate;
  const g = wet * (1 + feedback);
  const dry = blend ? phaserDry(g, feedback) : 1 - wet;
  const copies = blend ? dry * g : wet;
  if (peak) return gainDb(dry + copies / (1 - feedback), 0, w, blend, sampleRate);

  const turn = -2 * Math.floor(stages) * Math.atan(Math.tan(w / 2) / Math.tan((Math.PI * tuned) / sampleRate));
  const re = 1 - feedback * Math.cos(turn - w);
  const im = -feedback * Math.sin(turn - w);
  const k = copies / (re * re + im * im);
  const x = dry + k * (Math.cos(turn) * re + Math.sin(turn) * im);
  const y = k * (Math.sin(turn) * re - Math.cos(turn) * im);
  return gainDb(x, y, w, blend, sampleRate);
}

export default function VortexPhaserUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const TOP = v.blend ? 18 : 29; // leave room to drag to 95% feedback
  const signal = useSignal(p, { fftSize: 4096 });
  const phaseAt = useLfoPhase(p.effectNode, v.rate);
  const sampleRate = p.effectNode?.context?.sampleRate || 48000;
  const together = v.stereoPhase === -90;

  const draw = (ctx, w, h, now) => {
    const phase = phaseAt(now);
    const zero = D.dbY(0, h, TOP, BOTTOM);
    const at = (tuned) => (x) => clamp(D.dbY(response(D.xFreq(x, w), tuned, v, sampleRate), h, TOP, BOTTOM), -4, h + 4);

    D.spectrum(ctx, w, h, signal.freq(), signal.binHz, { fill: D.tone(0.13) });
    D.freqGrid(ctx, w, h);

    const sides = [sweepHz(phase, v.depth), sweepHz(phase + 0.25 + v.stereoPhase / 360, v.depth)];
    (together ? [0] : [1, 0]).forEach((side) => {
      const y = at(sides[side]);
      // Below the 0 dB line: taken out of the sound right now
      ctx.fillStyle = D.hit(side ? 0.42 : 1);
      ctx.beginPath();
      ctx.moveTo(0, zero);
      for (let x = 0; x <= w; x += 2) ctx.lineTo(x, Math.max(zero, y(x)));
      ctx.lineTo(w, zero);
      ctx.fill();
      D.curve(ctx, w, y, D.tone(side ? 0.45 : 1), side ? 1.5 : 3);
    });
    D.line(ctx, 0, zero, w, zero, D.tone(0.35));
    D.text(ctx, '0 dB', 8, zero + 16, { alpha: 0.55 });
    if (!together) D.text(ctx, 'Thin: right', 8, h - 7, { alpha: 0.7 });
  };

  // The handle sits at the top of the sweep, at the height of the peaks
  const top = LOW + SPAN * v.depth;
  const peak = (hz, feedback) => response(hz, hz, { ...v, feedback }, sampleRate, true);
  const handles = [{
    id: 'sweep', label: 'Depth and feedback', text: `${U.pct.show(v.depth)}, ${U.pct.show(v.feedback)}`,
    x: D.freqX(top, 1), y: clamp(D.dbY(peak(top, v.feedback), 1, TOP, BOTTOM), 0.04, 1),
    onDrag: ({ x, y }) => {
      const hz = clamp(D.xFreq(x, 1), LOW, LOW + SPAN);
      const db = TOP - y * (TOP - BOTTOM);
      let lo = 0, hi = 0.95;
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        if (peak(hz, mid) < db) lo = mid;
        else hi = mid;
      }
      p.set({ depth: (hz - LOW) / SPAN, ...(v.wet > 0.02 && { feedback: Math.round(hi * 10000) / 10000 }) });
    },
    onReset: () => p.set({ depth: p.defaults.depth, feedback: p.defaults.feedback }),
  }];

  return (
    <Faceplate
      plugin={p}
      screen={<Screen label="Notches sweeping through the frequency range, left and right" draw={draw} handles={handles} />}
    >
      <Group>
        <Dial size="l" label="Rate" min={0.01} max={10} curve="log" unit={U.hz} {...p.bind('rate')} />
        <Dial size="l" label="Depth" min={0} max={1} unit={U.pct} {...p.bind('depth')} />
      </Group>
      <Stack><Segments label="Notches" options={NOTCHES} {...p.bind('stages')} value={Math.floor(v.stages / 2) * 2} /></Stack>
      <Group>
        <Dial label="Feedback" min={0} max={0.95} unit={U.pct} {...p.bind('feedback')} />
        <Dial label="Stereo" min={-90} max={90} bipolar={false} unit={OPPOSITE} {...p.bind('stereoPhase')} />
      </Group>
      <Group end>
        <Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} />
      </Group>
    </Faceplate>
  );
}
