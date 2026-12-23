import { describe, it, expect } from 'vitest';
import { gated } from '../../public/worklets/idle-gate.js';

const RATE = 44100;
globalThis.sampleRate = RATE;
const blocks = (seconds) => Math.ceil((seconds * RATE) / 128);
const stereo = (value = 0) => [new Float32Array(128).fill(value), new Float32Array(128).fill(value)];

/** An echo: one block in comes back `distance` blocks later at half level. */
class Echo {
  constructor() { this.calls = 0; this.line = []; }
  process(inputs, outputs) {
    this.calls++;
    const input = inputs[0];
    if (!input || !input.length) return true; // like the real effects: no input, no sound
    this.line.push(input[0][0]);
    const back = this.line.length > 20 ? this.line[this.line.length - 21] * 0.5 : 0;
    outputs[0].forEach((channel) => channel.fill(back));
    return true;
  }
}

const run = (node, input) => {
  const out = stereo();
  const alive = node.process([input], [out], {});
  return { value: out[0][0], right: out[1][0], alive };
};

describe('idle gate', () => {
  it('lets the tail ring out when the input disconnects', () => {
    const node = new (gated(Echo, { hold: 0.5 }))();
    run(node, stereo(1));
    const heard = Array.from({ length: 30 }, () => run(node, []));
    expect(heard[19].value).toBeCloseTo(0.5);
    expect(heard[19].right).toBeCloseTo(0.5);
  });

  it('stops computing once input and output stayed silent, and wakes up at once', () => {
    const node = new (gated(Echo, { hold: 0.5 }))();
    for (let i = 0; i < blocks(0.5) + 5; i++) run(node, stereo(0));
    const before = node.calls;
    for (let i = 0; i < 100; i++) expect(run(node, []).alive).toBe(true);
    expect(node.calls).toBe(before);
    run(node, stereo(1));
    expect(node.calls).toBe(before + 1);
  });

  it('never sleeps between echoes that are further apart than the silence so far', () => {
    const node = new (gated(Echo, { hold: 0.5 }))();
    run(node, stereo(1));
    let echoes = 0;
    for (let i = 0; i < 25; i++) if (run(node, stereo(0)).value > 0.4) echoes++;
    expect(echoes).toBe(1);
  });

  it('keeps effects awake that run on the beat', () => {
    const node = new (gated(Echo, { sleeps: false }))();
    for (let i = 0; i < 2000; i++) run(node, []);
    expect(node.calls).toBe(2000);
  });

  it('is woken by a sidechain input', () => {
    const node = new (gated(Echo, { hold: 0.1 }))();
    for (let i = 0; i < 100; i++) node.process([[], []], [stereo()], {});
    const before = node.calls;
    node.process([[], stereo(1)], [stereo()], {});
    expect(node.calls).toBe(before + 1);
  });
});
