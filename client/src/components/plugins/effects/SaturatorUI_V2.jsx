import React, { useMemo, useRef } from 'react';
import { D, Dial, Faceplate, Group, Screen, Segments, Stack, Switch, U, clamp, toDb, usePlugin, useSignal } from '../kit';
import { ScreenPad } from './ScreenPad';

// The worklet lives in public and is loaded separately.
const DRIVE_DB = [0, 5.6, 10.2, 14.8, 18.3, 20.7, 23.2];
const MAKEUP_DB = [
  [7.8, 2.3, -1.5, -4.4, -6.3, -7.6, -8.9],
  [7.9, 2.9, -0.2, -2.7, -4.7, -6.2, -8.1],
  [11.7, 6, 1.2, -2.8, -5.3, -7, -8.6],
  [7.8, 2.4, -1.5, -4.7, -6.9, -8.4, -9.9],
  [7.9, 3, -0.4, -3.2, -5.2, -6.6, -8],
];

function fixedGain(type, drive) {
  const row = MAKEUP_DB[type];
  const db = 20 * Math.log10(Math.max(0.001, drive));
  let gain = row[0] - db;
  if (db > 0) {
    let i = 1;
    while (i < row.length - 1 && db > DRIVE_DB[i]) i++;
    const t = Math.min(1, (db - DRIVE_DB[i - 1]) / (DRIVE_DB[i] - DRIVE_DB[i - 1]));
    gain = row[i - 1] + t * (row[i] - row[i - 1]);
  }
  return 0.7 * 10 ** (gain / 20);
}

const MAX_DRIVE = 1.5;
const LEVEL = 0.3; // the drawn note comes in around -10 dBFS
const N = 256;
const HARMONICS = [2, 3, 4, 5, 6, 7, 8];
const SIDE = 0.24;

const CURVES = [
  { value: 0, label: 'Soft' },
  { value: 1, label: 'Medium' },
  { value: 2, label: 'Hard' },
  { value: 3, label: 'Tube' },
  { value: 4, label: 'Tape' },
];

const driveDb = { show: (v) => U.db.show(toDb(1 + v * 9)), read: (t) => (10 ** (U.db.read(t) / 20) - 1) / 9 };
const cutUnit = (off, isOff) => ({ show: (v) => (isOff(v) ? 'Off' : U.hz.show(v)), read: (t) => (/off/i.test(t) ? off : U.hz.read(t)) });
const lowCut = cutUnit(20, (v) => v <= 20);
const highCut = cutUnit(20000, (v) => v >= 19000);
const biasUnit = { show: (v) => U.signedPct100.show((v - 0.5) * 200), read: (t) => 0.5 + U.pct100.read(t) / 200 };

/** The curves of saturator-processor.js, for a positive input. */
const CURVE = [
  (a) => (a < 0.7 ? a : 0.7 + (a - 0.7) * 0.1),
  (a) => (a < 0.5 ? a : 0.5 + (a - 0.5) * 0.3),
  (a) => Math.min(0.95, a * 0.8),
  (a) => (a <= 0.33 ? a : 0.33 + 0.62 * Math.tanh((a - 0.33) / 0.62)),
  (a) => (a <= 0.3 ? a : 0.3 + 0.65 * (1 - Math.exp(-(a - 0.3) / 0.65))),
];

/**
 * One period of a clean sine through the processor's chain, scaled to a peak of 1,
 * and the level of each harmonic it gained in dB below the note.
 */
function shape(v, drive, mix, band) {
  const curve = CURVE[Math.floor(v.driveCurve)] || CURVE[3];
  const passes = band ? 1 : 2;
  const tape = Math.floor(v.driveCurve) === 4;
  const out = new Float32Array(N);
  const shapeSample = (dry) => {
    let x = band ? dry : dry * 1.15;
    if (tape) x = x * v.tapeSpeed + (v.tapeBias - 0.5) * 0.1;
    x *= drive * (1 + v.headroom / 12);
    const sign = Math.sign(x);
    for (let k = 0; k < passes; k++) x = sign * curve(Math.abs(x));
    x /= 2;
    const a = Math.abs(x);
    x += drive * (x * a * 0.104 + x * x * x * a * 0.003 + a * a * a * 0.005);
    return x;
  };
  const bias = shapeSample(0);
  let power = 0;
  for (let i = 0; i < N; i++) {
    out[i] = shapeSample(LEVEL * Math.sin((2 * Math.PI * i) / N)) - bias;
    power += out[i] * out[i];
  }
  let gain = 0.7;
  if (v.autoGain > 0.5) {
    gain = v.makeup < 0.5 ? LEVEL * Math.sqrt(N / 2 / (power || 1))
      : fixedGain(Math.floor(v.driveCurve), drive * (1 + v.headroom / 12)) * (band ? 1.15 : 1);
  }
  for (let i = 0; i < N; i++) out[i] = LEVEL * Math.sin((2 * Math.PI * i) / N) * (1 - mix) + out[i] * gain * mix;
  const part = (k) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < N; i++) {
      re += out[i] * Math.cos((2 * Math.PI * k * i) / N);
      im += out[i] * Math.sin((2 * Math.PI * k * i) / N);
    }
    return (Math.hypot(re, im) * 2) / N;
  };
  const f1 = part(1) || 1;
  const dc = out.reduce((s, x) => s + x, 0) / N;
  const peak = out.reduce((m, x) => Math.max(m, Math.abs(x - dc)), 1e-6);
  return { wave: out.map((x) => (x - dc) / peak), harmonics: HARMONICS.map((k) => toDb(part(k) / f1)) };
}

function drawWave(ctx, x0, w, h, wave, heat, cycles, weight) {
  const amp = h * 0.4;
  const steps = Math.ceil(w / 2);
  const index = (i) => ((i / steps) * cycles * N) % N;
  const driven = (i) => {
    const k = Math.floor(index(i));
    return h / 2 - (wave[k] + (wave[(k + 1) % N] - wave[k]) * (index(i) - k)) * amp;
  };
  const clean = (i) => h / 2 - Math.sin((index(i) / N) * 2 * Math.PI) * amp;
  const trace = (fn, start) => { for (let i = 0; i <= steps; i++) ctx[i || !start ? 'lineTo' : 'moveTo'](x0 + (i / steps) * w, fn(i)); };

  ctx.fillStyle = D.hit(0.3 + 0.7 * heat);
  ctx.beginPath();
  trace(driven, true);
  for (let i = steps; i >= 0; i--) ctx.lineTo(x0 + (i / steps) * w, clean(i));
  ctx.fill();

  ctx.lineJoin = 'round';
  ctx.strokeStyle = D.tone(0.45);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  trace(clean, true);
  ctx.stroke();
  ctx.strokeStyle = D.tone();
  ctx.lineWidth = weight;
  ctx.beginPath();
  trace(driven, true);
  ctx.stroke();
}

export default function SaturatorUI(props) {
  const p = usePlugin(props);
  const { v } = p;
  const signal = useSignal(p);
  const heat = useRef([0, 0, 0]);
  const split = v.multiband >= 0.5;
  const tape = Math.floor(v.driveCurve) === 4;

  const shapes = useMemo(() => {
    const drive = 1 + v.distortion * 9;
    if (!split) return [shape(v, drive, v.wet, false)];
    return ['low', 'mid', 'high'].map((b) => shape(v, Math.max(0.001, drive * v[`${b}Drive`]), v.wet * v[`${b}Mix`], true));
  }, [v, split]);

  const draw = (ctx, w, h) => {
    const glide = (i, level) => {
      const target = clamp(level, 0, 1);
      heat.current[i] += (target - heat.current[i]) * (target > heat.current[i] ? 0.6 : 0.12);
      return heat.current[i];
    };

    if (split) {
      const bins = signal.freq();
      const edges = [20, v.lowMidCrossover, v.midHighCrossover, 20000];
      const [lo, hi] = [U.hz.show(v.lowMidCrossover), U.hz.show(v.midHighCrossover)];
      const ranges = [`below ${lo}`, `${lo} to ${hi}`, `above ${hi}`];
      ['Low', 'Mid', 'High'].forEach((name, i) => {
        const x = (w / 3) * i;
        let top = -140;
        if (bins) for (let k = Math.max(1, Math.round(edges[i] / signal.binHz)); k < Math.min(bins.length, edges[i + 1] / signal.binHz); k++) top = Math.max(top, bins[k]);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, 0, w / 3, h);
        ctx.clip();
        drawWave(ctx, x, w / 3, h, shapes[i].wave, glide(i, (top + 80) / 55), 1, 6);
        ctx.restore();
        if (i) D.line(ctx, x, 0, x, h, D.tone(0.25));
        D.text(ctx, name, x + 14, h - 27, { size: 13, weight: 600, alpha: 0.9 });
        D.text(ctx, ranges[i], x + 14, h - 11, { size: 12 });
      });
      return;
    }

    const live = glide(0, signal.peak() * 2.2);
    const main = Math.round(w * (1 - SIDE));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, main, h);
    ctx.clip();
    D.line(ctx, 0, h / 2, main, h / 2);
    drawWave(ctx, 0, main, h, shapes[0].wave, live, 1.5, 7);
    ctx.restore();

    // Harmonics added, relative to the note itself
    ctx.fillStyle = D.SCREEN_SIDE;
    ctx.fillRect(main, 0, w - main, h);
    D.text(ctx, 'Harmonics', main + 14, 24, { size: 12, alpha: 0.65 });
    const step = (w - main - 28) / HARMONICS.length;
    const floor = h - 30;
    HARMONICS.forEach((k, i) => {
      const x = main + 14 + i * step;
      const tall = clamp((shapes[0].harmonics[i] + 60) / 60, 0, 1) * (floor - 40);
      ctx.fillStyle = D.tone(0.18);
      ctx.fillRect(x, floor, step - 5, 2);
      ctx.fillStyle = D.hit(0.3 + 0.7 * live);
      ctx.fillRect(x, floor - tall, step - 5, tall);
      D.text(ctx, String(k), x + (step - 5) / 2, h - 11, { align: 'center', size: 12 });
    });
  };

  const setDrive = (x) => p.set('distortion', clamp(x, 0, MAX_DRIVE));

  return (
    <Faceplate
      plugin={p}
      screen={(
        <Screen label="A clean wave bent by the drive, with the harmonics it adds" draw={draw}>
          <ScreenPad
            label="Drive" text={driveDb.show(v.distortion)} y={v.distortion / MAX_DRIVE}
            tag={split ? { left: 58.3, top: 72 } : { left: (1 - SIDE) * 50, top: 82 }}
            onMove={({ y }) => setDrive(y * MAX_DRIVE)}
            onNudge={(dx, dy) => setDrive(v.distortion + (dx + dy) * 0.015)}
            onReset={() => p.set('distortion', p.defaults.distortion)}
          />
        </Screen>
      )}
      pages={[
        {
          id: 'main', label: 'Saturate',
          content: (
            <>
              <Group>
                <Dial size="l" label="Drive" min={0} max={MAX_DRIVE} unit={driveDb} {...p.bind('distortion')} />
                <Dial size="l" label="Tone" min={-12} max={12} unit={U.db} {...p.bind('tone')} />
              </Group>
              <Stack>
                <Segments label="Type" options={CURVES} {...p.bind('driveCurve')} />
                <Switch label="Match level" title="Turns the output down as you add drive" {...p.bind('autoGain')} />
              </Stack>
              <Group end><Dial label="Mix" min={0} max={1} unit={U.pct} {...p.bind('wet')} /></Group>
            </>
          ),
        },
        {
          id: 'input', label: 'Input', on: v.lowCutFreq > 20 || v.highCutFreq < 19000 || v.headroom !== 0,
          content: (
            <Group>
              <Dial label="Gain" min={-6} max={6} unit={U.db} value={clamp(toDb(1 + v.headroom / 12), -6, 6)} defaultValue={0}
                onChange={(db) => p.set('headroom', clamp(12 * (10 ** (db / 20) - 1), -12, 12))} />
              <Dial label="Low cut" min={20} max={500} curve="log" unit={lowCut} {...p.bind('lowCutFreq')} />
              <Dial label="High cut" min={2000} max={20000} curve="log" unit={highCut} {...p.bind('highCutFreq')} />
            </Group>
          ),
        },
        {
          id: 'bands', label: 'Bands', on: split,
          content: (
            <>
              <Stack><Switch label="Three bands" {...p.bind('multiband')} /></Stack>
              <Group label="Split at">
                <Dial label="Low" min={50} max={500} curve="log" unit={U.hz} disabled={!split} {...p.bind('lowMidCrossover')} />
                <Dial label="High" min={1000} max={8000} curve="log" unit={U.hz} disabled={!split} {...p.bind('midHighCrossover')} />
              </Group>
              {['Low', 'Mid', 'High'].map((b) => (
                <Group key={b} label={b}>
                  <Dial label="Drive" min={0} max={2} unit={U.pct} disabled={!split} {...p.bind(`${b.toLowerCase()}Drive`)} />
                  <Dial label="Mix" min={0} max={1} unit={U.pct} disabled={!split} {...p.bind(`${b.toLowerCase()}Mix`)} />
                </Group>
              ))}
            </>
          ),
        },
        {
          id: 'tape', label: 'Tape', on: tape,
          content: (
            <>
              <Stack><Switch label="Tape" on={4} off={3} {...p.bind('driveCurve')} /></Stack>
              <Group>
                <Dial label="Bias" min={0} max={1} bipolar unit={biasUnit} disabled={!tape} {...p.bind('tapeBias')} />
                <Dial label="Wow" min={0} max={1} unit={U.pct} disabled={!tape} {...p.bind('tapeWow')} />
                <Dial label="Flutter" min={0} max={1} unit={U.pct} disabled={!tape} {...p.bind('tapeFlutter')} />
              </Group>
            </>
          ),
        },
      ]}
    />
  );
}
