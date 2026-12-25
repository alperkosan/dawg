import { createHash } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';

let Compressor;
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_, processor) => { Compressor = processor; };
  await import('../../public/worklets/effects/compressor-processor.js');
});

function render(rate, settings, left, right = left, move) {
  globalThis.sampleRate = rate;
  const node = new Compressor();
  const params = Object.fromEntries(Compressor.parameterDescriptors.map(p => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const out = [new Float32Array(left.length), new Float32Array(left.length)];
  for (let i = 0; i < left.length; i += 128) {
    move?.(i, params);
    const block = x => x.subarray(i, i + 128);
    node.process([[block(left), block(right)]], [out.map(block)], params);
  }
  return out;
}

const rates = [44100, 48000, 96000];
const signal = (length, fn) => Float32Array.from({ length }, (_, i) => fn(i));

// Stereo Float32 renders from 4f061292, including the old power match.
it.each([0, 1])('matches the original samples with autoMakeup %i', autoMakeup => {
  const hash = createHash('sha256');
  const left = signal(16384, i => ((i * 73 % 257) - 128) / (i < 8192 ? 256 : 8192));
  const right = signal(left.length, i => left[(i * 7) % left.length] / 2);
  for (const rate of rates) for (const compressorModel of [0, 1, 2]) for (const detectionMode of [0, 1]) {
    const settings = {
      autoMakeup, makeup: autoMakeup ? 0 : 1, compressorModel, detectionMode,
      threshold: -22, ratio: 5, knee: 9, attack: 0.002, release: 0.05,
      upwardDepth: 0.4, stereoLink: 71, mix: 80, wet: 0.9, scFreq: 110, lookahead: 2
    };
    for (const channel of render(rate, settings, left, right)) hash.update(channel);
  }
  expect(hash.digest('hex')).toBe([
    '8fe19ec4072c0c199c9cee4db3cd625f65fa1644c8f136f266ad008d7f5baa90',
    'a6acdd9a3de0155a4f727b0bd5de408346fce9124b5ada5b7b6cdc8a517a2938'
  ][autoMakeup]);
});

const db = x => 20 * Math.log10(x);

it.each(rates)('keeps keys steady before, during and after an 808 at %i Hz', rate => {
  // Unlink the channels to isolate shared makeup from real gain reduction and colour.
  const bar = Math.ceil(rate / 256) * 128;
  const keys = signal(3 * bar, i => 0.02 * Math.sin(2 * Math.PI * 440 * (i % bar) / rate));
  const bass = signal(keys.length, i => {
    const t = (i - bar) / rate;
    return i >= bar && i < 2 * bar ? 0.8 * Math.exp(-2 * t) * Math.sin(2 * Math.PI * 50 * t) : 0;
  });
  const mixed = signal(5 * bar, i => keys[i % bar] + (bass[i] ?? 0));
  const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  for (const compressorModel of [0, 1, 2]) for (const detectionMode of [0, 1]) {
    const settings = {
      compressorModel, detectionMode, autoMakeup: 1, stereoLink: 0, scFilterType: 0,
      threshold: -25, ratio: 6, knee: 4, lookahead: 0
    };
    const [song, pressed] = render(rate, settings, keys, bass);
    expect(rms(pressed)).toBeLessThan(rms(bass));
    const [fresh] = render(rate, settings, keys.subarray(2 * bar));
    const level = rms(fresh);
    expect(level).toBeGreaterThan(rms(keys));
    for (const at of [0, bar, 2 * bar]) {
      expect(Math.abs(db(rms(song.subarray(at, at + bar)) / level))).toBeLessThan(0.1);
    }
    // Leave three bars for the Opto cell to discharge on a shared channel.
    const [together] = render(rate, { ...settings, release: 0.01 }, mixed);
    const tail = Math.floor(bar / 4);
    expect(Math.abs(db(rms(together.subarray(-tail)) / rms(fresh.subarray(-tail))))).toBeLessThan(0.1);
  }
});

it.each(rates)('glides to the 12 dB limit, through dry and back at %i Hz', rate => {
  const length = Math.ceil(rate * 0.12 / 128) * 128;
  const x = new Float32Array(5 * length).fill(0.0001);
  const [y] = render(rate, { autoMakeup: 1, threshold: 0, knee: 0, lookahead: 0 }, x, x, (i, p) => {
    if (i === length) p.threshold[0] = -60;
    if (i === 2 * length) p.mix[0] = 0;
    if (i === 3 * length) p.mix[0] = 100;
    if (i === 4 * length) p.autoMakeup[0] = 0;
  });
  let step = 0;
  for (let i = 1; i < y.length; i++) step = Math.max(step, Math.abs(db(y[i] / y[i - 1])));
  expect(step).toBeLessThan(0.06);
  expect(db(y[2 * length] / x[0])).toBeCloseTo(12, 3);
  expect(db(y[3 * length] / x[0])).toBeCloseTo(0, 3);
  expect(db(y[4 * length] / x[0])).toBeCloseTo(12, 3);
  expect(db(y.at(-1) / x[0])).toBeCloseTo(0, 3);
});

it('uses the static knee, detector and upward settings from the first sample', () => {
  const x = new Float32Array(128).fill(0.001);
  const gain = settings => {
    const [y] = render(48000, { autoMakeup: 1, threshold: -15, ratio: 4, knee: 0, lookahead: 0, ...settings }, x);
    return db(y[0] / x[0]);
  };
  expect(gain({})).toBeCloseTo(0);
  expect(gain({ knee: 16 })).toBeCloseTo(1);
  expect(gain({ scFilterType: 0 })).toBeCloseTo(3);
  expect(gain({ scFilterType: 0, autoMakeup: 0.5 })).toBeCloseTo(1.5);
  expect(gain({ detectionMode: 1, upwardRatio: 2, upwardDepth: 1 })).toBeCloseTo(-2.5);
});
