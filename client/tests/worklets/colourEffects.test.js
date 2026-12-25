import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { LevelMatch } from '../../public/worklets/level-match';
import { saturatorPresets } from '@/config/presets/saturatorPresets_simple';
import { clipperPresets } from '@/config/presets/clipperPresets';
import { bassEnhancer808Presets } from '@/config/presets/bassEnhancer808Presets';

const rates = [44100, 48000, 96000];
const rate = 48000;
const tau = 2 * Math.PI;
const effects = {};
const off = { subBoost: 0, saturation: 0, punch: 0, taste: 0, texture: 0, wet: 1 };
const db = x => 20 * Math.log10(x + 1e-15);
const signal = (n, f) => Float32Array.from({ length: n & ~127 }, (_, i) => f(i));
const sine = (hz, i, sr = rate) => Math.sin(tau * hz * i / sr);
const rms = (x, a = 0, b = x.length) => {
  let energy = 0;
  for (let i = a; i < b; i++) energy += x[i] ** 2;
  return Math.sqrt(energy / (b - a));
};
const peak = x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const noise = n => {
  let seed = 83;
  return signal(n, () => (seed = seed * 16807 % 2147483647) / 1073741824 - 1);
};

// Left channel of the two PCM drum samples shipped with the app.
function drum(name) {
  const file = readFileSync('public/audio/samples/drums/' + name + '.wav');
  const fmt = file.indexOf('fmt '), start = file.indexOf('data') + 8;
  const sr = file.readUInt32LE(fmt + 12), stride = file.readUInt16LE(fmt + 20);
  return signal((file.length - start) / stride * rate / sr, i =>
    file.readIntLE(start + Math.floor(i * sr / rate) * stride, stride / 2) / 2 ** (4 * stride - 1));
}
const bass = drum('808'), kick = drum('kick');
const loop = signal(rate, i => 0.6 * bass[i] + 0.5 * (kick[i % (rate / 2)] || 0));

beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (name, cls) => { effects[name.replace('-processor', '')] = cls; };
  await import('../../public/worklets/effects/saturator-processor');
  await import('../../public/worklets/effects/clipper-processor');
  await import('../../public/worklets/effects/bass-enhancer-808-processor');
});

const sat = 'saturator', clip = 'clipper', sub = 'bass-enhancer-808';
function run(name, settings, x, sr = rate, automate) {
  globalThis.sampleRate = sr;
  const Effect = effects[name], node = new Effect();
  const p = Object.fromEntries(Effect.parameterDescriptors.map(d => [d.name, [settings[d.name] ?? d.defaultValue]]));
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 128) {
    automate?.(p, i / sr);
    node.process([[x.subarray(i, i + 128)]], [[y.subarray(i, i + 128)]], p);
  }
  return y;
}

it('reads every factory setting within the worklet limits, with fixed make-up on every Saturator preset', () => {
  for (const [name, presets] of [[sat, saturatorPresets], [clip, clipperPresets], [sub, bassEnhancer808Presets]]) {
    const descriptors = effects[name].parameterDescriptors;
    for (const { id, settings } of presets) {
      if (name === sat) expect(settings.makeup).toBe(1);
      for (const [key, value] of Object.entries(settings)) {
        const d = descriptors.find(p => p.name === key);
        expect(Math.max(d.minValue, Math.min(value, d.maxValue)), id + ' ' + key).toBe(value);
      }
    }
  }
});

it.each(rates)('aligns the wet impulse, keeps clean samples exact and enforces the clip ceiling at %i Hz', sr => {
  const impulse = signal(4096, i => i === 1500 ? 0.001 : 0);
  const clean = noise(4096).map(v => v * 0.1);
  for (const [factor, a, b] of [[1, 0, 0], [2, 31, 32], [4, 35, 64], [8, 37, 128]]) {
    for (const [name, settings, samples] of [[sat, { wet: 1, oversampling: factor }, a], [clip, { oversample: factor }, b], [sub, off, 0]]) {
      const y = run(name, settings, impulse, sr);
      const max = peak(y);
      expect(y.findIndex(v => Math.abs(v) === max) - 1500).toBe(samples);
    }
    const y = run(clip, { oversample: factor }, clean, sr);
    expect(y.subarray(b).every((v, i) => v === clean[i])).toBe(true);
    const loud = run(clip, { oversample: factor, preGain: 12, ceiling: -6, postGain: 3 }, loop.subarray(0, 8192), sr);
    expect(db(peak(loud))).toBeCloseTo(-3, 4);
  }
  expect(run(sub, off, clean, sr).every((v, i) => v === clean[i])).toBe(true);
});

it('treats bad drum samples exactly like zeros, including all filter and delay state', () => {
  const input = loop.slice(), clean = loop.slice();
  input.set([NaN, Infinity, -Infinity], 768);
  clean.fill(0, 768, 771);
  for (const [name, settings] of [[sat, {}], [sat, { multiband: 1, makeup: 0 }], [clip, { preGain: 12 }], [sub, {}]]) {
    const expected = run(name, settings, clean);
    expect(run(name, settings, input).every((v, i) => v === expected[i])).toBe(true);
  }
});

it.each(rates)('keeps the ends and LR4 splits flat, rejects cut frequencies and starts Tape silently at %i', sr => {
  const gain = (hz, settings = {}) => {
    const x = signal(sr * 0.4, i => 0.0001 * sine(hz, i, sr));
    const y = run(sat, { distortion: 0, wet: 1, autoGain: 0, ...settings }, x, sr);
    const at = x.length - sr / 5;
    return db(rms(y, at) / rms(x, at));
  };
  const ref = gain(1000);
  expect(gain(50) - ref).toBeCloseTo(-0.043, 1);
  expect(Math.abs(gain(15000) - ref)).toBeLessThan(0.2);
  expect(gain(100, { lowCutFreq: 500 }) - ref).toBeLessThan(-26);
  expect(gain(12000, { highCutFreq: 2000 }) - ref).toBeLessThan(-30);
  for (const [lo, hi] of [[50, 8000], [500, 1000], [250, 2500]]) {
    for (const hz of [lo, Math.round(Math.sqrt(lo * hi) / 5) * 5, hi]) {
      const split = gain(hz, { multiband: 1, lowMidCrossover: lo, midHighCrossover: hi });
      expect(Math.abs(split - db(0.35))).toBeLessThan(0.2);
    }
  }
  for (const multiband of [0, 1]) for (const tapeBias of [0, 1]) {
    expect(peak(run(sat, { multiband, tapeBias, driveCurve: 4, wet: 1 }, new Float32Array(2048), sr))).toBe(0);
  }
});

it('uses dB interpolation, input gain and each band drive below unity', () => {
  const x = signal(rate / 2, i => 0.0001 * sine(1000, i));
  for (const [driveCurve, expected] of [0.4, 1.35, 3.6, 0.45, 1.3].entries()) {
    const settings = { driveCurve, wet: 1, headroom: 6, distortion: (10 ** (7.9 / 20) / 1.5 - 1) / 9 };
    const measure = autoGain => rms(run(sat, { ...settings, autoGain }, x), 12000);
    expect(db(measure(1) / measure(0))).toBeCloseTo(expected, 3);
  }
  const settings = { multiband: 1, wet: 1, distortion: 0, lowDrive: 0.1, midDrive: 0.3, highDrive: 0.7 };
  const y = run(sat, settings, x);
  expect(db(rms(y, 12000, 21600) / rms(x, 12000, 21600))).toBeCloseTo(db(0.35 * 1.15) + 7.8, 2);
  const moving = run(sat, settings, x, rate, (p, t) => { p.midDrive[0] = t < 0.2 ? 0 : 2; });
  expect(peak(moving)).toBeLessThan(0.0002);
});

it('matches the old block gain sample for sample on a drum loop with the corrected input, DC and treble filters', () => {
  const settings = { makeup: 0, wet: 0.7, oversampling: 1, distortion: 0.25, driveCurve: 0 };
  const y = run(sat, settings, loop);
  const match = new LevelMatch(rate);
  const d = 3.25, gain = 0.85 * 10 ** (-0.4 * Math.log10(d));
  const soft = a => a < 0.7 ? a : 0.7 + 0.1 * (a - 0.7);
  let last = 0, dc = 0, flat = 0;
  for (let i = 0; i < y.length; i += 128) {
    const from = match.gain, step = match.next(1) / 128;
    let before = 0, after = 0;
    for (let j = 0; j < 128; j++) {
      const n = i + j, dry = loop[n];
      const x = Math.fround((dry + 0.15 * (loop[n - 1] || 0)) * d);
      const v = Math.fround(Math.sign(x) * soft(soft(Math.abs(x))) / 2);
      const shaped = Math.fround(v + d * Math.abs(v) * (0.104 * v + 0.005 * v ** 2 + 0.003 * v ** 3));
      dc = shaped - last + Math.exp(-tau * 5 / rate) * dc;
      last = shaped;
      flat = 1.15 * dc - 0.15 * flat;
      const wet = flat * gain;
      before += dry * dry;
      after += wet * wet;
      const expected = Math.fround(dry * (1 - settings.wet) + wet * (from + step * j) * settings.wet);
      if (y[n] !== expected) expect(y[n], 'sample ' + n).toBe(expected);
    }
    match.add(before, after, 128);
  }
});

it.each(rates)('passes high notes and keeps Punch off steady signals at %i', sr => {
  for (const f of [2000, 10000]) {
    const x = signal(sr, i => 0.02 * sine(f, i, sr));
    const y = run(sub, { taste: 0 }, x, sr);
    expect(Math.abs(db(rms(y, sr / 2) / rms(x, sr / 2)))).toBeLessThan(0.1);
  }
  const held = signal(sr, i => 0.25 * sine(50, i, sr));
  const chord = held.map((v, i) => v + 0.15 * (sine(75, i, sr) + sine(125, i, sr)));
  for (const x of [noise(sr * 2), held, chord]) {
    const y = run(sub, { ...off, punch: 1 }, x, sr);
    const residual = y.map((v, i) => v - x[i]);
    expect(rms(residual, sr / 2) / rms(x, sr / 2)).toBeLessThan(x === held ? 0.001 : 0.02);
  }
});

it('emphasizes the start of an 808 without increasing sustain or the noise floor', () => {
  const x = bass.subarray(0, rate);
  const y = run(sub, { ...off, punch: 1 }, x);
  const change = (a, b) => db(rms(y, a, b) / rms(x, a, b));
  expect(change(0, 1920)).toBeGreaterThan(2.4);
  expect(change(0, 1920)).toBeLessThan(3.8);
  expect(Math.abs(change(9600, 28800))).toBeLessThan(0.1);
  const hiss = noise(rate).map(v => v * 0.00001);
  const stopped = hiss.slice();
  stopped.set(x.subarray(0, rate / 2));
  const out = run(sub, { ...off, texture: 1 }, stopped);
  expect(db(rms(out, 26000) / rms(hiss, 26000))).toBeLessThan(0.05);
});

// Include the attack and its broadband energy in the 150 Hz split.
function share(x) {
  const n = x.length;
  let low = 0;
  for (let k = 0; k < 150; k++) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      re += x[i] * Math.cos(tau * k * i / n);
      im += x[i] * Math.sin(tau * k * i / n);
    }
    low += (k ? 2 : 1) * (re * re + im * im) / (n * n);
  }
  return 10 * Math.log10((rms(x) ** 2 - low) / low);
}

const peakBass = peak(bass);

it('keeps the harmonic share when the 808 drops 18 dB and leaves quiet keys alone', () => {
  const x = signal(rate, i => bass[i] * Math.max(0, Math.min(1, (0.7 * rate - i) / 480)) * 0.5 / peakBass);
  const settings = { ...off, texture: 1 };
  const full = run(sub, settings, x);
  const quiet = run(sub, settings, x.map(v => v / 8));
  expect(rms(full.map((v, i) => v - 8 * quiet[i]))).toBeLessThan(1e-5);
  const dry = share(x);
  expect(Math.abs(share(full) - dry - 4)).toBeLessThan(1);
  expect(Math.abs(share(run(sub, {}, x)) - dry - 0.5)).toBeLessThan(1);
  const keys = signal(rate, i => 0.002 * (sine(220, i) + sine(330, i) + sine(440, i)));
  expect(Math.abs(db(rms(run(sub, settings, keys)) / rms(keys)))).toBeLessThan(0.2);
});

it('follows a seven-semitone glide, rejects difference tones and limits kick interaction', () => {
  const settings = { ...off, texture: 1 };
  let phase = 0;
  const glide = signal(rate, i => {
    phase += tau * 45 * 2 ** (7 / 12 * Math.min(1, Math.max(0, (i / rate - 0.3) / 0.4))) / rate;
    return 0.25 * Math.cos(phase);
  });
  const added = run(sub, settings, glide).map((v, i) => v - glide[i]);
  expect(rms(added, 15000, 32000)).toBeGreaterThan(0.01);
  expect(peak(added)).toBeLessThan(0.16);
  const pair = signal(rate, i => 0.22 * (sine(50, i) + sine(73, i)));
  const out = run(sub, settings, pair);
  for (const hz of [23, 96, 123, 173, 196]) {
    let re = 0, im = 0;
    for (let i = 0; i < rate; i++) {
      const x = (out[i] - pair[i]) * (1 - Math.cos(tau * i / rate));
      re += x * sine(hz, i);
      im += x * Math.cos(tau * hz * i / rate);
    }
    expect(db(2 * Math.hypot(re, im) / rate / 0.22), String(hz)).toBeLessThan(-30);
  }
  const note = bass.subarray(0, rate).map(v => v * 0.5 / peakBass);
  const hit = signal(rate, i => 0.5 * (kick[i - rate / 2] || 0));
  const both = run(sub, {}, note.map((v, i) => v + hit[i]));
  const a = run(sub, {}, note), b = run(sub, {}, hit);
  const error = both.map((v, i) => v - a[i] - b[i]);
  expect(db(rms(error, 24000) / rms(both, 24000))).toBeLessThan(-17);
});

// The same four high-pass stages as the listening bench. Measure peak during the change.
function clicks(x, sr) {
  const g = 1 - Math.exp(-tau * 3000 / sr);
  const state = [0, 0, 0, 0];
  let max = 0;
  for (let i = 0; i < x.length; i++) {
    let v = x[i];
    for (let j = 0; j < 4; j++) {
      state[j] += g * (v - state[j]);
      v -= state[j];
    }
    if (i >= sr * 0.2) max = Math.max(max, Math.abs(v));
  }
  return db(max);
}

it.each(rates)('glides knobs and crossfades switched paths on a -12 dBFS note at %i', sr => {
  const x = signal(sr * 0.65, i => 10 ** (-12 / 20) * sine(100, i, sr));
  for (const [name, settings, changes] of [
    [sat, { wet: 1 }, { distortion: 0.55, tone: 6, wet: 0.5, autoGain: 0, headroom: 4 }],
    [clip, { mode: 1, hardness: 20 }, { preGain: 4, postGain: -6, hardness: 10, harmonics: 80, mix: 30, ceiling: -4 }],
    [sub, { ...off, subBoost: 0.3 }, { subBoost: 1, punch: 1, taste: 0.5, saturation: 0.5, texture: 0.25, wet: 0.1 }],
  ]) {
    for (const [key, target] of Object.entries(changes)) {
      let initial;
      const y = run(name, settings, x, sr, (p, t) => {
        initial ??= p[key][0];
        const progress = Math.min(1, Math.max(0, Math.floor((t - 0.25) * 60) / 20));
        p[key][0] = initial + progress * (target - initial);
      });
      expect(clicks(y, sr), name + ' ' + key).toBeLessThan(-80);
    }
  }
  for (const [key, value] of [['multiband', 1], ['driveCurve', 4], ['oversampling', 8], ['oversampling', 1], ['makeup', 0]]) {
    const y = run(sat, { wet: 1 }, x, sr, (p, t) => { if (t > 0.25) p[key][0] = value; });
    expect(clicks(y, sr), key).toBeLessThan(-60);
  }
});

// The curves themselves produce upper harmonics. Check the louder end of the sweep against a held note too.
it.each(rates)('adds no high-frequency spike over the driven or switched curve at %i', sr => {
  const x = signal(sr, i => 10 ** (-12 / 20) * sine(100, i, sr));
  for (const [key, target] of [['distortion', 0.75], ['driveCurve', 0], ['driveCurve', 1], ['driveCurve', 2]]) {
    const held = run(sat, { wet: 1, [key]: target }, x, sr);
    const moving = run(sat, { wet: 1 }, x, sr, (p, t) => {
      if (t > 0.25) p[key][0] = key === 'distortion' ? 0.25 + Math.min(0.5, Math.floor((t - 0.25) * 60) / 60) : target;
    });
    const limit = key === 'distortion' ? -80 : -60;
    expect(clicks(moving, sr)).toBeLessThan(Math.max(limit, clicks(held, sr) + 0.2));
  }
});
