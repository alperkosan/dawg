import { beforeAll, describe, expect, it } from 'vitest';
import { reverbPresets } from '../../src/config/presets/reverbPresets.js';

const SR = 48000;
let Reverb;
beforeAll(async () => {
  globalThis.sampleRate = SR;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Reverb = cls; };
  await import('../../public/worklets/effects/modern-reverb-processor.js');
});

const render = (settings, seconds, sound) => {
  const node = new Reverb({});
  const parameters = Object.fromEntries(Reverb.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const out = [new Float32Array(seconds * SR), new Float32Array(seconds * SR)];
  for (let at = 0; at + 128 <= out[0].length; at += 128) {
    const input = Float32Array.from({ length: 128 }, (_, i) => sound(at + i));
    node.process([[input, input]], [out.map((c) => c.subarray(at, at + 128))], parameters);
  }
  return out;
};
const click = (i) => (i === 0 ? 0.5 : 0);
const level = (x, from, to) => {
  let sum = 0;
  for (let i = Math.floor(from * SR); i < to * SR; i++) sum += x[i] * x[i];
  return 10 * Math.log10(sum / ((to - from) * SR) + 1e-30);
};
const highs = (x) => x.map((v, i) => (i > 1 ? v - 2 * x[i - 1] + x[i - 2] : 0)); // leans on everything above 6 kHz

describe('reverb', () => {
  it('rings as long as Decay says', () => {
    const [left] = render({ wet: 1, decay: 2, damping: 0, highCut: 20000, preDelay: 0 }, 2, click);
    expect(level(left, 0.3, 0.5) - level(left, 1.3, 1.5)).toBeGreaterThan(24);
    expect(level(left, 0.3, 0.5) - level(left, 1.3, 1.5)).toBeLessThan(36);
  });

  it('keeps air in the tail', () => {
    const [left] = render({ wet: 1, decay: 2.5 }, 1, click);
    const top = highs(left);
    expect(level(top, 0.1, 0.2) - level(top, 0.5, 0.6)).toBeLessThan(32); // the reverb before this one: 37
  });

  it('opens to both sides', () => {
    const [left, right] = render({ wet: 1 }, 1, click);
    let both = 0;
    let l = 0;
    let r = 0;
    left.forEach((v, i) => { both += v * right[i]; l += v * v; r += right[i] ** 2; });
    expect(Math.abs(both / Math.sqrt(l * r))).toBeLessThan(0.3);
    expect(10 * Math.log10(l / r)).toBeCloseTo(0, -1);
  });

  it('fades at the wildest settings', () => {
    for (const reverbAlgorithm of [0, 1, 2, 3, 4]) {
      const [left] = render({ wet: 1, decay: 20, shimmer: 1, damping: 0, size: 1, highCut: 20000, lowCut: 20, reverbAlgorithm }, 8,
        (i) => (i < SR / 2 ? 0.4 * Math.sin((i * i) / 90000) : 0));
      expect(level(left, 7, 8)).toBeLessThan(level(left, 1, 2) - 8);
    }
  });

  it('is not silenced for ever by a broken sample', () => {
    const [left] = render({ wet: 1 }, 1, (i) => (i === 100 ? NaN : i === 9600 ? 0.5 : 0));
    expect(level(left, 0.25, 0.5)).toBeGreaterThan(-80);
  });

  it('has presets that name every knob within its range', () => {
    expect(new Set(reverbPresets.map((p) => p.id)).size).toBe(reverbPresets.length);
    for (const { name, settings } of reverbPresets) {
      expect(Object.keys(settings).sort(), name).toEqual(Reverb.parameterDescriptors.map((p) => p.name).sort());
      for (const p of Reverb.parameterDescriptors) {
        expect(settings[p.name], `${name} ${p.name}`).toBeGreaterThanOrEqual(p.minValue);
        expect(settings[p.name], `${name} ${p.name}`).toBeLessThanOrEqual(p.maxValue);
      }
    }
  });
});
