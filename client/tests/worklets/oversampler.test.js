import { describe, it, expect } from 'vitest';
import { Oversampler, oversamplingLatency } from '../../public/worklets/oversampler.js';

const RATE = 44100;
const sine = (n, f, a = 1) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / RATE));
const through = (factor, signal, shape = (x) => x) => {
  const os = new Oversampler(factor);
  const out = new Float32Array(signal.length);
  for (let at = 0; at < signal.length; at += 128) {
    const high = os.up(signal.subarray(at, at + 128));
    for (let i = 0; i < 128 * factor; i++) high[i] = shape(high[i]);
    os.down(out.subarray(at, at + 128));
  }
  return out;
};
const level = (signal, f) => { // amplitude of one frequency, after the filters settled
  let re = 0, im = 0, w = 0;
  for (let i = 2048; i < signal.length; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - 2048)) / (signal.length - 2048));
    re += h * signal[i] * Math.cos((2 * Math.PI * f * i) / RATE);
    im += h * signal[i] * Math.sin((2 * Math.PI * f * i) / RATE);
    w += h;
  }
  return (2 * Math.hypot(re, im)) / w;
};
const db = (x) => 20 * Math.log10(x);

describe.each([1, 2, 4, 8])('oversampler %ix', (factor) => {
  it('returns the same signal, late by exactly the reported latency', () => {
    const input = sine(16384, 1000);
    const output = through(factor, input);
    const late = oversamplingLatency(factor);
    let worst = 0;
    for (let i = 4096; i < 16000; i++) worst = Math.max(worst, Math.abs(output[i] - input[i - late]));
    expect(db(worst)).toBeLessThan(-60);
  });

  it('is flat up to 18 kHz', () => {
    for (const f of [100, 5000, 12000, 18000]) expect(Math.abs(db(level(through(factor, sine(16384, f)), f)))).toBeLessThan(0.1);
  });
});

it('removes the fold-back of a hard shaper', () => {
  const f = 5005;
  const alias = RATE - 5 * f; // 5th harmonic folds to here
  const shape = (x) => Math.tanh(5 * x);
  const plain = db(level(through(1, sine(16384, f), shape), alias));
  expect(db(level(through(2, sine(16384, f), shape), alias))).toBeLessThan(plain - 35);
});
