import { beforeAll, describe, expect, it } from 'vitest';
import { vinylPresets } from '@/config/presets/vinylPresets';
import { pluginRegistry } from '@/config/pluginConfig';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';

const RATE = 48000;
let Vinyl;
beforeAll(async () => {
  globalThis.sampleRate = RATE;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Vinyl = cls; };
  await import('../../public/worklets/effects/vinyl-processor.js');
});

const OFF = { wear: 0, wow: 0, flutter: 0, crackle: 0, hiss: 0, follow: 0, rpm: 0, wet: 1 };
const start = () => new Vinyl();
const run = (settings, source, node = start()) => {
  const params = Object.fromEntries(Vinyl.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const [left, right] = Array.isArray(source) ? source : [source, source];
  const out = [new Float32Array(left.length), new Float32Array(left.length)];
  for (let at = 0; at + 128 <= left.length; at += 128) {
    node.process([[left.subarray(at, at + 128), right.subarray(at, at + 128)]], [out.map((c) => c.subarray(at, at + 128))], params);
  }
  return out;
};
const blocks = (seconds) => Math.floor((seconds * RATE) / 128) * 128;
const tone = (hz, seconds, level = 0.3) => Float32Array.from({ length: blocks(seconds) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
/** A short note, then nothing. */
const note = (seconds, length = 0.5) => tone(440, seconds).map((x, i) => (i < length * RATE ? x : 0));
const rms = (x, from = 0, to = x.length / RATE) => {
  let sum = 0;
  for (let i = Math.floor(from * RATE); i < Math.floor(to * RATE); i++) sum += x[i] * x[i];
  return 10 * Math.log10(sum / ((to - from) * RATE) + 1e-14);
};
const peak = (x, from = 0) => x.slice(from * RATE).reduce((a, b) => Math.max(a, Math.abs(b)), 0);

describe('Vinyl', () => {
  it('passes the sound untouched with everything at zero, and at an amount of zero', () => {
    const source = tone(440, 1);
    for (const settings of [OFF, { wear: 1, wow: 1, flutter: 1, crackle: 1, hiss: 1, wet: 0 }]) {
      const [left] = run(settings, source);
      for (let i = 2; i < left.length; i += 97) expect(left[i]).toBeCloseTo(source[i - 2], 5);
    }
  });

  it('bends the pitch by about 20 cents at full wow, once per turn', () => {
    const [left] = run({ ...OFF, wow: 1 }, tone(1000, 6));
    const cents = [];
    const crossings = [];
    for (let i = RATE; i < left.length; i++) if (left[i - 1] < 0 && left[i] >= 0) crossings.push(i - left[i] / (left[i] - left[i - 1]));
    for (let k = 50; k < crossings.length; k += 50) cents.push(1200 * Math.log2((50 * RATE) / (crossings[k] - crossings[k - 50]) / 1000));
    expect(Math.max(...cents)).toBeGreaterThan(12);
    expect(Math.max(...cents.map(Math.abs))).toBeLessThan(30);
    expect(Math.abs(cents.reduce((a, b) => a + b, 0) / cents.length)).toBeLessThan(3);
  });

  it('takes the top and the bottom away as the record wears, and keeps the loudness of a melody', () => {
    const lost = (hz) => rms(run({ ...OFF, wear: 1 }, tone(hz, 3))[0], 2) - rms(tone(hz, 3), 2);
    expect(lost(12000)).toBeLessThan(-12);
    expect(lost(50)).toBeLessThan(-12);
    expect(Math.abs(lost(700))).toBeLessThan(1);
  });

  it('is silent until music plays, crackles on through a rest and stops with the needle', () => {
    const settings = { ...OFF, crackle: 0.6, hiss: 0.5 };
    expect(peak(run(settings, new Float32Array(blocks(1)))[0])).toBe(0);
    const [left] = run(settings, note(14));
    expect(rms(left, 1, 7)).toBeGreaterThan(-60);
    expect(peak(left, 10)).toBeLessThan(1e-5);

    const node = start();
    run(settings, note(2), node);
    node.port.onmessage({ data: { type: 'reset' } });
    expect(peak(run(settings, new Float32Array(blocks(2)), node)[0], 0.5)).toBeLessThan(1e-5);
  });

  it('keeps crackle and hiss under the music', () => {
    const rest = (settings) => { const [left] = run({ ...OFF, ...settings }, note(6)); return { rms: rms(left, 1, 6), peak: peak(left, 1) }; };
    const hiss = rest({ hiss: 1 });
    expect(hiss.rms).toBeGreaterThan(-42);
    expect(hiss.rms).toBeLessThan(-28);
    const crackle = rest({ crackle: 1 });
    expect(crackle.peak).toBeGreaterThan(0.06);
    expect(crackle.peak).toBeLessThan(0.35);
    // Follow lets it sink with the music
    expect(rms(run({ ...OFF, hiss: 1, crackle: 1, follow: 1 }, note(6))[0], 3)).toBeLessThan(-60);
  });

  it('sounds the same every time', () => {
    const settings = { wear: 0.5, wow: 0.5, flutter: 0.5, crackle: 0.8, hiss: 0.5 };
    expect(run(settings, note(2))).toEqual(run(settings, note(2)));
  });

  it('agrees about its settings and latency everywhere', () => {
    const shape = (list) => list.map(({ name, defaultValue, minValue, maxValue }) => ({ name, defaultValue, minValue, maxValue }));
    expect(shape(effectRegistry.getEffect('Vinyl').parameters)).toEqual(shape(Vinyl.parameterDescriptors));
    const { defaultSettings } = pluginRegistry.Vinyl;
    expect(defaultSettings).toEqual(Object.fromEntries(Vinyl.parameterDescriptors.map((p) => [p.name, p.defaultValue])));
    for (const preset of vinylPresets) expect(Object.keys(preset.settings).filter((k) => !(k in defaultSettings))).toEqual([]);

    // Where a click comes out while the record turns, on average
    for (const settings of [OFF, { ...OFF, wow: 1, flutter: 1 }, { ...OFF, wow: 1, rpm: 2, wet: 0.5 }]) {
      const source = new Float32Array(blocks(20));
      const every = 9973;
      for (let i = every; i < source.length - 1000; i += every) source[i] = 0.5;
      const [left] = run(settings, source);
      const late = [];
      for (let i = every; i < source.length - 1000; i += every) {
        const near = [...left.subarray(i, i + 900)].map(Math.abs);
        late.push(near.indexOf(Math.max(...near)));
      }
      const mean = late.reduce((a, b) => a + b, 0) / late.length;
      expect(Math.abs(mean - EffectFactory.getLatencySamples('Vinyl', settings, RATE))).toBeLessThan(12);
    }
  });
});
