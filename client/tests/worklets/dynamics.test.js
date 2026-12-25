import { beforeAll, expect, it } from 'vitest';
import { ottPresets } from '../../src/config/presets/ottPresets';

const rates = [44100, 48000, 96000];
const ott = 'multiband-compressor';
const processors = {};
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (name, cls) => { processors[name] = cls; };
  for (const name of [ott]) await import(`../../public/worklets/effects/${name}-processor.js`);
});

const block = n => 128 * Math.ceil(n / 128);
const signal = (n, fn) => Float32Array.from({ length: block(n) }, (_, i) => fn(i));
const tone = (rate, hz, level) => signal(rate * 0.32, i => level * Math.sin(2 * Math.PI * hz * i / rate));
const db = x => 20 * Math.log10(x);
const lin = d => 10 ** (d / 20);

function run(name, rate, settings, x, move) {
  globalThis.sampleRate = rate;
  const Processor = processors[`${name}-processor`];
  const node = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map(p => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 128) {
    move?.(i, params);
    node.process([[x.subarray(i, i + 128)]], [[y.subarray(i, i + 128)]], params);
  }
  return y;
}

function gain(x, y, from = 0, end = x.length) {
  let a = 0, b = 0;
  for (let i = from; i < end; i++) { a += x[i] ** 2; b += y[i] ** 2; }
  return 10 * Math.log10(b / a);
}

// Goertzel on the impulse response, including the exact crossover frequencies.
function response(y, rate, hz) {
  const c = 2 * Math.cos(2 * Math.PI * hz / rate);
  let a = 0, b = 0;
  for (let i = 0; i < y.length; i++) {
    const next = y[i] + c * a - b;
    b = a;
    a = next;
  }
  return 10 * Math.log10(a * a + b * b - c * a * b);
}

it.each(rates)('OTT sums flat from 20 Hz to 20 kHz at %i Hz', rate => {
  const x = signal(8192, i => i === 0 ? 1 : 0);
  const grid = Array.from({ length: 101 }, (_, i) => 20 * 1000 ** (i / 100));
  for (const [lowCrossover, highCrossover] of [[250, 2500], [800, 1000], [800, 2400], [80, 8000]]) {
    for (const wet of [0, 0.25, 0.5, 1]) {
      const y = run(ott, rate, { depth: 0, wet, lowCrossover, highCrossover }, x);
      const errors = [...grid, lowCrossover, highCrossover].map(hz => Math.abs(response(y, rate, hz)));
      expect(Math.max(...errors), `${lowCrossover}/${highCrossover} wet ${wet}`).toBeLessThan(0.05);
    }
  }
});

it('OTT starts at the requested blend and keeps invalid samples out of the detector', () => {
  const x = tone(48000, 1000, 0.5);
  x[0] = 1;
  const dry = run(ott, 48000, { depth: 0 }, x);
  expect(run(ott, 48000, { wet: 0, lowGain: 12, highGain: 12 }, x)).toEqual(dry);
  x.set([NaN, Infinity, -Infinity], 256);
  const y = run(ott, 48000, {}, x);
  expect(y.every(Number.isFinite)).toBe(true);
  expect(gain(x, y, 1000)).toBeGreaterThan(-24);
});

it('keeps the fully wet OTT preset levels on noise and a hit after a pause', () => {
  let seed = 7;
  const noise = signal(48000, () => 2 * (seed = seed * 16807 % 2147483647) / 2147483647 - 1);
  const hit = noise.map(v => v * 0.002);
  hit.set(tone(48000, 120, 0.5).subarray(0, 9600), 24000);
  // Measured RMS gain in dB before the crossover change.
  const before = { drums: [-0.13, -2.42], aggressive: [-0.33, -2.29], bass: [3.29, -6.13], vocal: [-2.73, 0.14],
    master: [0.87, -0.74], synth: [-2.32, 0.95], pad: [2.07, -2.98], subtle: [0.02, -0.92] };
  for (const [i, x] of [hit, noise.map(v => v * 0.3)].entries()) {
    for (const { id, settings } of ottPresets) {
      const change = gain(x, run(ott, 48000, { ...settings, wet: 1 }, x));
      expect(Math.abs(change - before[id.slice(4)][i]), id).toBeLessThan(0.5);
    }
  }
});
