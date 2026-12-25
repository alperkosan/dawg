import React, { useMemo, useRef } from 'react';
import { D, Dial, Faceplate, Group, Readout, Screen, U, clamp, fromPos, toDb, toPos, usePlugin, useSignal } from '../kit';

const LO = 20;
const HI = 500;
const BARS = 30;
const TOP = -18;
const BOTTOM = -66;
const FOOT = 26; // px kept for the frequency scale
const BASE = 0.8; // 0 dB of the shelf curve, as a share of the screen height
const SPAN = 0.62; // share of the height that shows the full 9 dB
const HUMP = 36; // Hz, where the handle rides on the curve
const WINDOW_DB = 13.5; // a sine of amplitude 1 reads this much lower in the analyser
const subDb = { show: (v) => `+${U.db.show(v * 9)}`, read: (t) => U.db.read(t) / 9 };

/** Magnitude of the processor's 70 Hz low shelf: returns hz -> linear gain. */
function lowShelf(gainDb, sr) {
  const A = 10 ** (gainDb / 40);
  const w = (2 * Math.PI * 70) / sr;
  const cos = Math.cos(w);
  const k = Math.SQRT2 * Math.sqrt(A) * Math.sin(w);
  const b = [A * (A + 1 - (A - 1) * cos + k), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - k)];
  const a = [A + 1 + (A - 1) * cos + k, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - k];
  const size = (c, x) => Math.hypot(c[0] + c[1] * Math.cos(x) + c[2] * Math.cos(2 * x), c[1] * Math.sin(x) + c[2] * Math.sin(2 * x));
  return (hz) => { const x = (2 * Math.PI * hz) / sr; return size(b, x) / size(a, x); };
}
const low = (hz) => 1 / (1 + (hz / 180) ** 2);
const harmonicPass = (hz) => ((hz / 160) ** 2 / (1 + (hz / 160) ** 2)) / Math.hypot(1, hz / 3500);

/** Harmonic k of fn(sine): signed sine part for k = 1, magnitude above. */
function partial(fn, k) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < 64; i++) {
    const y = fn(Math.sin((2 * Math.PI * i) / 64)) / 32;
    re += y * Math.cos((2 * Math.PI * k * i) / 64);
    im += y * Math.sin((2 * Math.PI * k * i) / 64);
  }
  return k === 1 ? im : Math.hypot(re, im);
}

/** How much the punch stage is adding right now, measured on the last 40 ms of the low band. */
function punchNow(wave, sr) {
  const c = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / sr);
  const [aLow, aFast, aSlow, attack, fall] = [c(180), c(60), c(9), c(150), c(12)];
  const release = Math.exp(-1 / (0.08 * sr));
  let peak = 0; let hold = 0; let hit = 0;
  let l0 = 0; let l1 = 0; let fast = 0; let slow = 0; let added = 0; let total = 1e-6;
  const from = wave.length - Math.round(sr * 0.04);
  for (let i = 0; i < wave.length; i++) {
    l0 += aLow * (wave[i] - l0);
    l1 += aLow * (l0 - l1);
    const level = Math.abs(l1);
    if (level >= peak) { peak = level; hold = 0.012 * sr; }
    else if (hold > 0) hold--;
    else peak *= release;
    fast += aFast * (peak - fast);
    slow += aSlow * (level - slow);
    const target = clamp((fast / Math.max(0.0001, slow) - 1.25) / 0.45, 0, 1);
    hit += (target > hit ? attack : fall) * (target - hit);
    if (i < from) continue;
    total += level;
    added += level * hit;
  }
  return added / total;
}

export default function BassEnhancer808UI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const signal = useSignal(p, { fftSize: 8192, smoothing: 0.6 });
  const meter = useRef({ added: 0 });
  const sr = p.effectNode?.context?.sampleRate || 48000;
  const sub = useMemo(() => lowShelf(v.subBoost * 9, sr), [v.subBoost, sr]);

  const draw = (ctx, w, h) => {
    const floor = h - FOOT;
    const y = (db) => clamp((TOP - db) / (TOP - BOTTOM), 0, 1) * (floor - 10) + 10;
    const curveY = (hz) => h * (BASE - (toDb(sub(hz)) / 9) * SPAN);
    const at = (x) => fromPos(x, LO, HI, 'log');

    const bins = signal.freq();
    const wave = signal.wave();
    if (bins && wave) {
      const hz = signal.binHz;
      let f0 = 50;
      let peak = -200;
      for (let i = Math.ceil(25 / hz); i * hz < 150; i++) if (bins[i] > peak) { peak = bins[i]; f0 = i * hz; }

      // Undo the plugin on the loudest low note, then run that note through its stages again
      const trim = 1 / (1 + v.subBoost * 0.35 + v.saturation * 0.15);
      const dry = 10 ** ((peak + WINDOW_DB) / 20) / (1 - v.wet + v.wet * sub(f0) * (1 + low(f0) * (trim - 1)));
      const bass = Math.max(1e-5, dry * sub(f0) * low(f0));
      const warmDrive = 1 + v.saturation * (1 + v.saturation * 4);
      const warm = (s) => ((Math.tanh(bass * s * warmDrive) / warmDrive - bass * s) + Math.tanh(bass * s * warmDrive) * 0.15) * v.saturation;
      // Magnitudes of T2 through T5 for a sustained note.
      const edge = [0, 0, 0.12, 0.27, 0.12, 0.27 * 0.55];
      const punch = punchNow(wave, sr) * v.punch * 0.7;
      const body = trim * (1 + punch + partial(warm, 1) / bass) - 1;
      const gain = (f) => 1 - v.wet + v.wet * sub(f) * Math.max(0.05, 1 + low(f) * body);
      const extra = [2, 3, 4, 5, 6, 7, 8, 9].map((k) => ({
        hz: k * f0,
        size: v.wet * trim * (partial(warm, k) + (edge[k] || 0) * bass * v.texture * harmonicPass(k * f0)) * 10 ** (-WINDOW_DB / 20),
      }));

      const slot = w / BARS;
      for (let i = 0; i < BARS; i++) {
        const [from, to] = [at(i / BARS), at((i + 1) / BARS)];
        const mid = Math.sqrt(from * to);
        const k = mid / hz;
        let out = bins[Math.floor(k)] + (bins[Math.ceil(k)] - bins[Math.floor(k)]) * (k % 1);
        for (let j = Math.ceil(from / hz); j <= to / hz; j++) out = Math.max(out, bins[j]);
        if (!(out > BOTTOM)) continue;
        const size = 10 ** (out / 20);
        const wide = Math.max(hz * 1.6, (to - from) / 2);
        const harmonic = extra.reduce((s, e) => s + e.size * Math.exp(-(((mid - e.hz) / wide) ** 2)), 0);
        const before = toDb(Math.sqrt(Math.max(0, size * size - harmonic * harmonic)) / gain(mid));
        const top = y(out);
        const split = clamp(y(before), top, floor);
        ctx.fillStyle = D.tone(0.78);
        ctx.fillRect(i * slot + 1.5, split, slot - 3, floor - split);
        ctx.fillStyle = D.HIT;
        ctx.fillRect(i * slot + 1.5, top, slot - 3, split - top);
      }
      const now = peak > BOTTOM ? Math.max(0, toDb(gain(f0))) : 0;
      meter.current.added += (now - meter.current.added) * 0.25;
    }

    // The sub shelf, cut out of the bars so it stays readable
    D.curve(ctx, w, (x) => curveY(at(x / w)), '#110F0D', 9);
    D.curve(ctx, w, (x) => curveY(at(x / w)), D.tone(), 3);

    for (const f of [30, 50, 100, 200, 400]) {
      const x = toPos(f, LO, HI, 'log') * w;
      D.text(ctx, `${f}${f === 400 ? ' Hz' : ''}`, x, h - 8, { align: 'center', size: 12, alpha: 0.6 });
    }
  };

  const reach = toDb(lowShelf(9, sr)(HUMP)) / 9;
  const handles = [{
    id: 'sub', label: 'Sub', text: subDb.show(v.subBoost), axis: 'y',
    x: toPos(HUMP, LO, HI, 'log'), y: BASE - (toDb(sub(HUMP)) / 9) * SPAN,
    onDrag: ({ y }) => p.set('subBoost', clamp((BASE - y) / (SPAN * reach), 0, 1)),
    onReset: () => p.set('subBoost', p.defaults.subBoost),
    onWheel: (dir) => p.set('subBoost', clamp(v.subBoost + dir * 0.02, 0, 1)),
  }];

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen label="Low end from 20 to 500 Hz, with what the plugin adds" draw={draw} handles={handles}>
          <Readout hot label="added to the low note" read={() => `+${meter.current.added.toFixed(1)}`} />
        </Screen>
      )}
    >
      <Group>
        <Dial size="l" label="Sub" min={0} max={1} unit={subDb} {...p.bind('subBoost')} />
        <Dial size="l" label="Punch" min={0} max={1} unit={U.pct} {...p.bind('punch')} />
      </Group>
      <Group>
        <Dial label="Warmth" min={0} max={1} unit={U.pct} {...p.bind('saturation')} />
        <Dial label="Harmonics" min={0} max={1} unit={U.pct} {...p.bind('texture')} />
        <Dial label="Space" min={0} max={1} unit={U.pct} {...p.bind('taste')} />
      </Group>
      <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>
    </Faceplate>
  );
}
