// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';

const SR = 48000, BLOCK = 128, ENGINES = {};
beforeAll(async () => {
  globalThis.sampleRate = SR;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (name, cls) => { ENGINES[name.replace('-processor', '')] = cls; };
  await Promise.all(['modern-reverb', 'modern-delay'].map((name) => import(`../../public/worklets/effects/${name}-processor.js`)));
});

/** `field` holds what the short road needs. Without it the engine goes the long way. Returns how often it was there. */
function compare(name, field, settings) {
  const Engine = ENGINES[name], short = new Engine({}), long = new Engine({});
  const parameters = Object.fromEntries(Engine.parameterDescriptors.map((p) => [p.name, [Math.fround(settings[p.name] ?? p.defaultValue)]]));
  const last = Object.keys(settings)[0], value = parameters[last][0];
  let seed = 1, taken = 0, apart = 0;
  for (let k = 0; k < 1200; k++) {
    const sound = k % 400 < 260, input = [0, 1].map(() => Float32Array.from({ length: BLOCK }, () => { seed = (seed * 16807) % 2147483647; return sound ? seed / 4294967294 - 0.25 : 0; }));
    // A knob moves twice, the second time before the first move is over
    if (k === 500 || k === 505) parameters[last][0] = Math.fround(value * (k === 500 ? 0.7 : 0.9));
    long[field] = null;
    taken += short[field] ? 1 : 0;
    const a = [new Float32Array(BLOCK), new Float32Array(BLOCK)], b = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    short.process([input], [a], parameters);
    long.process([input], [b], parameters);
    for (let c = 0; c < 2; c++) for (let i = 0; i < BLOCK; i++) if (a[c][i] !== b[c][i]) apart++;
  }
  return { taken, apart };
}

describe('the short road of an effect at rest', () => {
  it.each([
    ['size', { size: 0.6, wet: 1 }], ['pre-delay', { preDelay: 0.03, wet: 0.4, reverbAlgorithm: 2 }],
    ['spring', { decay: 3, wet: 1, reverbAlgorithm: 3, modDepth: 1, modRate: 5 }], ['shimmer', { shimmer: 0.6, wet: 1, reverbAlgorithm: 1 }],
  ])('reverb sounds the same to the last bit: %s', (_name, settings) => {
    const { taken, apart } = compare('modern-reverb', 'steady', settings);
    expect(apart).toBe(0);
    expect(taken).toBeGreaterThan(900);
  });

  it.each([
    ['tape', { feedbackLeft: 0.6, delayModel: 1, wobble: 0.5, flutter: 0.3, saturation: 0.4, pingPong: 0.7 }],
    ['tempo', { bpm: 120, tempoSync: 1, noteDivision: 1, delayModel: 1, wobble: 0.2 }], ['diffused', { diffusion: 0.6, saturation: 0.2 }],
  ])('delay sounds the same to the last bit: %s', (_name, settings) => {
    const { taken, apart } = compare('modern-delay', 'calm', settings);
    expect(apart).toBe(0);
    expect(taken).toBeGreaterThan(700);
  });
});
