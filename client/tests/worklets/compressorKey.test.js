import { beforeAll, it, expect } from 'vitest';

const RATE = 44100;
let Compressor;
beforeAll(async () => {
  globalThis.sampleRate = RATE;
  globalThis.currentTime = 0;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_, processor) => { Compressor = processor; };
  await import('../../public/worklets/effects/compressor-processor.js');
});

const tone = (db) => Float32Array.from({ length: RATE }, (_, n) => 10 ** (db / 20) * Math.sin(2 * Math.PI * 1000 * n / RATE));

/** Gain in dB once it has settled. key: null for an input without channels, as a quiet source gives */
function gain(sound, key, connected) {
  const node = new Compressor();
  if (connected !== undefined) node.handleMessage({ type: 'sidechain', connected });
  const values = { threshold: -30, ratio: 4, knee: 0, attack: 0.004, release: 0.1, scEnable: 1, scFilterType: 0, lookahead: 0, mix: 100, wet: 1 };
  const params = Object.fromEntries(Compressor.parameterDescriptors.map((p) => [p.name, [values[p.name] ?? p.defaultValue]]));
  let before = 0, after = 0;
  for (let n = 0; n + 128 <= sound.length; n += 128) {
    const block = sound.subarray(n, n + 128), out = [new Float32Array(128)];
    node.process([[block], key ? [key.subarray(n, n + 128)] : []], [out], params);
    if (n > RATE / 2) for (let i = 0; i < 128; i++) { before += block[i] ** 2; after += out[0][i] ** 2; }
  }
  return 10 * Math.log10(after / before);
}

it('does not duck itself while the key it listens to is quiet', () => {
  expect(gain(tone(-12), null, true)).toBeCloseTo(0, 1);
});

it('still ducks under a sounding key', () => {
  expect(gain(tone(-40), tone(-12), true)).toBeLessThan(-10);
});

it('hears itself when no key is chosen, or when it was taken away', () => {
  expect(gain(tone(-12), null)).toBeLessThan(-10);
  expect(gain(tone(-12), null, false)).toBeLessThan(-10);
});
