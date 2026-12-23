import { describe, it, expect, beforeAll } from 'vitest';

let Delay;
beforeAll(async () => {
  globalThis.sampleRate = 44100;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Delay = cls; };
  await import('../../public/worklets/effects/modern-delay-processor.js');
});

/** Level of each echo in dB, for a quiet 100 ms tone repeated every 200 ms */
const echoes = (delayModel, feedback, count) => {
  const node = new Delay({});
  const settings = { timeLeft: 0.2, timeRight: 0.2, feedbackLeft: feedback, feedbackRight: feedback, wet: 1, delayModel };
  const parameters = Object.fromEntries(Delay.parameterDescriptors.map((p) => [p.name, [settings[p.name] ?? p.defaultValue]]));
  const sums = new Array(count + 1).fill(0);
  for (let at = 0; at < 44100 * 0.2 * (count + 1); at += 128) {
    const tone = Float32Array.from({ length: 128 }, (_, i) => (at + i < 4410 ? 0.1 * Math.sin((2 * Math.PI * 500 * (at + i)) / 44100) : 0));
    const out = [new Float32Array(128), new Float32Array(128)];
    node.process([[tone, tone]], [out], parameters);
    out[0].forEach((x, i) => { const k = Math.floor((at + i) / 8820); if (k <= count) sums[k] += x * x; });
  }
  return sums.slice(1).map((s) => 10 * Math.log10(s / 4410 + 1e-20));
};

describe('ModernDelay echoes', () => {
  it.each([['digital', 0], ['tape', 1], ['analog', 2], ['BBD', 3]])('%s: fade by the feedback setting', (_name, model) => {
    for (const feedback of [0.4, 0.8]) {
      const level = echoes(model, feedback, 5);
      expect((level[4] - level[0]) / 4).toBeCloseTo(20 * Math.log10(feedback), 0);
    }
  });
});
