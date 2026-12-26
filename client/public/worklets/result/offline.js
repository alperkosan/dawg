import { BLOCK, SR } from './measure.js';

// Loaded only in a dedicated Worker. Register the same gated class as the live insert.
export let Processor;
globalThis.AudioWorkletProcessor = class { port = { postMessage() {} }; };
globalThis.registerProcessor = (_, cls) => { Processor = cls; };

export function render({ channels, key }, settings) {
  const node = new Processor();
  const params = {};
  for (const { name, defaultValue } of Processor.parameterDescriptors) {
    params[name] = [Math.fround(settings[name] ?? defaultValue)];
  }
  const n = channels[0].length;
  const delay = Math.round(params.lookahead[0] * SR / 1000);
  const block = () => new Float32Array(BLOCK);
  const inputs = [channels.map(block), key?.map(block) || []];
  const out = channels.map(block), outputs = [out];
  const result = channels.map(() => new Float32Array(n));
  // Run through the preceding tail to settle the detector, then remove true lookahead.
  const warm = Math.ceil(Math.min(n, SR * 0.8) / BLOCK) * BLOCK;
  for (let at = -warm; at < n + delay; at += BLOCK) {
    const start = (at + 2 * n) % n;
    for (let bus = 0; bus < inputs.length; bus++) {
      const source = bus ? key : channels;
      for (let c = 0; c < inputs[bus].length; c++) {
        const x = source[c], dst = inputs[bus][c];
        for (let i = 0; i < BLOCK; i++) dst[i] = x[start + i < n ? start + i : start + i - n];
      }
    }
    node.process(inputs, outputs, params);
    const offset = at - delay;
    for (let c = 0; c < out.length; c++) {
      if (offset >= 0 && offset + BLOCK <= n) result[c].set(out[c], offset);
      else for (let i = Math.max(0, -offset); i < Math.min(BLOCK, n - offset); i++) result[c][offset + i] = out[c][i];
    }
  }
  return result;
}
