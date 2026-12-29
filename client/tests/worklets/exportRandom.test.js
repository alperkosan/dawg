import { beforeAll, expect, it, vi, afterAll } from 'vitest';
import { renderRandom } from '../../public/worklets/beat-random.js';

const processors = {};
beforeAll(async () => {
  vi.stubGlobal('sampleRate', 44100);
  vi.stubGlobal('AudioWorkletProcessor', class { constructor() { this.port = { postMessage() {} }; } });
  vi.stubGlobal('registerProcessor', (name, processor) => { processors[name] = processor; });
  await import('../../public/worklets/effects/limiter-processor.js');
  await import('../../public/worklets/effects/atmos-machine-processor.js');
  await import('../../public/worklets/effects/sample-morph-processor.js');
});
afterAll(() => vi.unstubAllGlobals());

it('keeps unseeded live grains random', () => {
  expect(renderRandom()).toBe(Math.random);
});

it.each([
  ['limiter', { dither: 1 }],
  ['atmos-machine', { movement: 0.8, wet: 0.9, size: 0.1 }],
  ['sample-morph', { randomness: 0.8, retrigger: 0.3, grainSize: 0.04 }],
])('repeats the same %s variation per insert without flattening it', (type, settings) => {
  const Processor = processors[type + '-processor'];
  const parameters = Object.fromEntries(Processor.parameterDescriptors.map(({ name, defaultValue }) => [name, [settings[name] ?? defaultValue]]));
  const run = (renderSeed) => {
    const node = new Processor({ processorOptions: { renderSeed } });
    const out = new Float32Array(128 * 380);
    for (let i = 0; i < out.length; i += 128) {
      const input = Float32Array.from({ length: 128 }, (_, j) => 0.3 * Math.sin((i + j) * 0.123));
      node.process([[input, input]], [[out.subarray(i, i + 128), new Float32Array(128)]], parameters);
    }
    return out;
  };
  const a = run(41), b = run(41), c = run(42);
  expect(a.every(Number.isFinite)).toBe(true);
  expect(a.every((v, i) => v === b[i])).toBe(true);
  expect(a.some((v, i) => v !== c[i])).toBe(true);
});
