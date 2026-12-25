import { beforeAll, expect, it } from 'vitest';
import { compressorPresets } from '../../src/config/presets/compressorPresets_simple';

let Compressor;
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_, processor) => { Compressor = processor; };
  await import('../../public/worklets/effects/compressor-processor.js');
});

const rate = 44100;
const lin = d => 10 ** (d / 20);
const signal = (n, fn) => Float32Array.from({ length: Math.ceil(n / 128) * 128 }, (_, i) => fn(i));
const sine = (hz, i, sr = rate) => Math.sin(2 * Math.PI * hz * i / sr);

function setup(sr, settings) {
  globalThis.sampleRate = sr;
  const node = new Compressor();
  const values = { threshold: -20, ratio: 4, knee: 0, attack: 0.01, release: 0.2, lookahead: 0, scFilterType: 0, ...settings };
  const params = Object.fromEntries(Compressor.parameterDescriptors.map(p => [p.name, [values[p.name] ?? p.defaultValue]]));
  return { node, params };
}

function render(x, settings, sr = rate, move) {
  const { node, params } = setup(sr, settings);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 128) {
    move?.(i, params);
    node.process([[x.subarray(i, i + 128)]], [[y.subarray(i, i + 128)]], params);
  }
  return y;
}

function reduction(x, y, start, n) {
  let dry = 0, wet = 0;
  for (let i = start; i < start + n; i++) {
    dry += x[i] ** 2;
    wet += y[i] ** 2;
  }
  return 10 * Math.log10(dry / wet);
}

const times = [20, 50, 100, 200, 400, 800, 1500, 3000];
const rows = [
  [1, 18.3, 600, [14.8, 12, 9.1, 5.9, 3.2, 1.6, 0.9, 0.4]],
  [1, 16.4, 50, [13.7, 11, 8.2, 5.1, 2.5, 1, 0.5, 0.1]],
  [1, 22.9, 600, [17.5, 13.7, 10, 6.3, 3.3, 1.6, 0.9, 0.4]],
  [1, 3.8, 600, [3.2, 3.1, 2.6, 1.8, 1, 0.5, 0.3, 0.1]],
  [2, 13.5, 600, [12.2, 10.5, 8.4, 6, 3.1, 0.9, 0.3, 0]],
  [2, 12.6, 50, [11, 8.9, 6.6, 4.2, 2, 0.6, 0.2, 0]]
];

function burst(sr, compressorModel, depth, hold) {
  const ms = t => Math.round(t * sr / 1000);
  const start = ms(100), end = ms(100 + hold);
  const loud = lin(-2);
  const x = signal(end + ms(3002), i => (i >= start && i < end ? loud : 0.01) * sine(1000, i, sr));
  const settings = compressorModel === 1 ? { compressorModel, release: 0.12 } : { compressorModel, attack: 0.0002, release: 0.25 };
  // Calibrate only on the last millisecond of the loud part.
  const on = x.subarray(0, end);
  const atEnd = y => reduction(x, y, end - ms(1), ms(1));
  let threshold = -2 - depth / 0.75;
  for (let i = 0; i < 5; i++) {
    const error = atEnd(render(on, { ...settings, threshold }, sr)) - depth;
    if (Math.abs(error) < 0.01) break;
    threshold += error / 0.75;
  }
  const y = render(x, { ...settings, threshold }, sr);
  expect(atEnd(y)).toBeCloseTo(depth, 1);
  return times.map(t => reduction(x, y, end + ms(t), ms(1)));
}

it.each(rows)('model %i releases from %f dB after %i ms', (model, depth, hold, expected) => {
  const reference = burst(rate, model, depth, hold);
  const tolerance = model === 1 ? 0.8 : 0.5;
  reference.forEach((v, i) => expect(Math.abs(v - expected[i]), `${times[i]} ms`).toBeLessThanOrEqual(tolerance));
  for (const sr of [48000, 96000]) {
    const actual = burst(sr, model, depth, hold);
    actual.forEach((v, i) => expect(Math.abs(v - reference[i]), `${sr} Hz, ${times[i]} ms`).toBeLessThanOrEqual(0.2));
  }
});

it.each([1, 2])('model %i attacks in its own units', compressorModel => {
  // At 48 kHz, 28 ms is one optical time constant and 3 ms is the FET 90% point.
  const { node, params } = setup(48000, { compressorModel });
  const x = new Float32Array(compressorModel === 1 ? 1344 : 144).fill(1);
  node.process([[x]], [[new Float32Array(x.length)]], params);
  const gain = node.channelState[0].gain;
  if (compressorModel === 1) expect(1 / gain - 1).toBeCloseTo((lin(15) - 1) * (1 - Math.exp(-1)), 6);
  else expect(-20 * Math.log10(gain)).toBeCloseTo(0.9 * 15, 6);
});

function noise(n) {
  let seed = 17;
  return signal(n, () => 2 * (seed = seed * 16807 % 2147483647) / 2147483647 - 1);
}

const real = [
  ['noise', () => noise(rate * 4).map(v => v * lin(-12) * Math.sqrt(3))],
  ['bass', () => signal(rate * 4, i => 0.4 * sine(40, i) + 0.15 * sine(80, i) + 0.08 * sine(120, i))],
  ['chord', () => signal(rate * 4, i => 0.15 * (sine(262, i) + sine(330, i) + sine(392, i) + sine(494, i)))]
];

function steady(x, compressorModel) {
  const y = render(x, { compressorModel });
  const levels = [];
  for (let i = 2 * rate; i < 4 * rate; i += 2205) levels.push(reduction(x, y, i, 2205));
  return { span: Math.max(...levels) - Math.min(...levels), db: reduction(x, y, 2 * rate, 2 * rate) };
}

it.each(real)('holds steady on %s within 1.5 dB of clean', (_, make) => {
  const x = make();
  const clean = steady(x, 0);
  for (const model of [1, 2]) {
    const { span, db } = steady(x, model);
    expect(span).toBeLessThanOrEqual(1);
    expect(Math.abs(db - clean.db)).toBeLessThanOrEqual(1.5);
  }
});

// Harmonics 2-9 over an integer number of periods, excluding DC.
function thd(y, hz) {
  const harmonics = [];
  for (let h = 1; h <= 9; h++) {
    let a = 0, b = 0;
    for (let i = 0.6 * rate; i < rate; i++) {
      const phase = 2 * Math.PI * h * hz * i / rate;
      a += y[i] * Math.cos(phase);
      b += y[i] * Math.sin(phase);
    }
    harmonics.push(Math.hypot(a, b));
  }
  return 100 * Math.hypot(...harmonics.slice(1)) / harmonics[0];
}
const aggressive = compressorPresets.find(p => p.name === 'Aggressive 1176').settings;

it('keeps FET distortion under 0.6% at a 0.17 output peak', () => {
  const x = signal(rate, i => lin(-2) * sine(1000, i));
  const y = render(x, { compressorModel: 2, threshold: -19.92, attack: 0.0002, release: 0.25 });
  const peak = y.subarray(rate / 2).reduce((p, v) => Math.max(p, Math.abs(v)), 0);
  expect(peak).toBeCloseTo(0.17, 3);
  expect(thd(y, 1000)).toBeLessThan(0.6);
});

it('reduces 50 Hz distortion in Aggressive 1176', () => {
  const x = signal(rate, i => lin(-6) * sine(50, i));
  // Same flat key and makeup off as the 10.88% measurement.
  const y = render(x, { ...aggressive, autoMakeup: 0 });
  expect(thd(y, 50)).toBeLessThan(10.88);
});

function largestStep(y, from) {
  let step = 0;
  for (let i = from; i < y.length; i++) step = Math.max(step, Math.abs(y[i] - y[i - 1]));
  return step;
}

it.each([-20, 0])('switches models and timing knobs smoothly at threshold %i', threshold => {
  const interval = 128 * 150;
  const models = [0, 1, 2, 0, 2, 1, 0];
  const x = signal(interval * models.length, i => 0.85 * Math.cos(2 * Math.PI * 50 * i / 48000));
  const limit = 1.5 * largestStep(render(x, { threshold }, 48000), interval);
  const y = render(x, { threshold }, 48000, (i, p) => {
    p.compressorModel[0] = models[Math.floor(i / interval)];
    p.attack[0] = i % interval < interval / 2 ? 0.01 : 0.02;
    p.release[0] = i % interval < interval / 2 ? 0.2 : 0.4;
  });
  expect(largestStep(y, interval)).toBeLessThanOrEqual(limit);
});

it.each([1, 2])('model %i recovers exactly before sleep at both release extremes', compressorModel => {
  // Run the full tail at 8 kHz. At 3 s release the slow optical time constant is 71.5 s.
  for (const release of [0.001, 3]) {
    const sr = 8000;
    const { node, params } = setup(sr, { compressorModel, threshold: -60, ratio: 20, attack: 0.0001, release });
    const x = new Float32Array(128).fill(1.5);
    const input = [[x]], output = [[new Float32Array(128)]];
    const state = node.channelState[0];
    for (let i = 0; i < 30 * sr; i += 128) node.process(input, output, params);
    expect(state.gain).toBeLessThan(0.001);
    expect(state.slow).toBeGreaterThan(0);
    x.fill(0);
    let previous = state.gain, monotone = true;
    for (let i = 0; i < 900 * sr && state.gain !== 1; i += 128) {
      node.process(input, output, params);
      if (!(state.gain >= previous && state.gain <= 1 && state.fast >= 0 && state.slow >= 0)) monotone = false;
      previous = state.gain;
    }
    expect(monotone).toBe(true);
    expect([state.gain, state.fast, state.slow]).toEqual([1, 0, 0]);
    x.fill(1);
    node.process(input, output, params);
    node.resetState();
    expect([state.gain, state.fast, state.slow]).toEqual([1, 0, 0]);
  }
});
