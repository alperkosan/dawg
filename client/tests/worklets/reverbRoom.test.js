import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULTS, beatsOf, decayAt, distanceOf, mixOf, secondsOf, tailOf } from '../../public/worklets/reverb/rules.js';
import { TempoMap } from '../../src/lib/automation/tempoMap.js';

let Processor;
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_, c) => { Processor = c; };
  await import('../../public/worklets/effects/modern-reverb-processor.js');
});

function play(options, { rate = 44100, lead = 0, chosen = false, stop = false } = {}) {
  globalThis.sampleRate = rate;
  globalThis.currentFrame = 0;
  const s = { ...DEFAULTS, ...options };
  const node = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map((d) => [d.name, [s[d.name] ?? d.defaultValue]]));
  const tell = (data) => node.port.onmessage({ data });
  if (chosen) {
    tell({ type: 'clock', clock: { beats: 0, time: lead / rate, bpm: 120, start: 0, end: null } });
    tell({ type: 'notes', turns: [{ beat: 0, open: false }, { beat: 0.5, open: true }, { beat: 1, open: false }] });
  }
  const n = 128 * Math.ceil((rate + lead) / 128), x = new Float32Array(n), y = [new Float32Array(n), new Float32Array(n)];
  x[lead] = x[lead + rate / 4] = x[lead + rate / 2] = 0.5;
  for (let i = 0; i < n; i += 128) {
    globalThis.currentFrame = i;
    if (stop && i === 32768) tell({ type: 'flush' });
    node.process([i > lead + rate / 2 ? [] : [x.subarray(i, i + 128)]], [y.map((c) => c.subarray(i, i + 128))], params);
  }
  return y.map((c) => c.subarray(lead, lead + rate));
}

describe('Reverb engine 1', () => {
  it('maps seconds through a tempo change and keeps the decay independent of distance', () => {
    const tempo = new TempoMap(120, [{ beat: 2, bpm: 60 }]);
    expect(beatsOf(2, tempo, 1)).toBe(2.5);
    expect(secondsOf(2.5, tempo, 1)).toBe(2);
    expect(beatsOf(2, 90)).toBe(3);
    expect(tailOf({ wet: 0 })).toBe(0);
    expect(tailOf({ decay: 20 })).toBeGreaterThan(20);
    expect(decayAt(DEFAULTS, 0)).toBeCloseTo(DEFAULTS.decay, 6);
    expect(decayAt(DEFAULTS, 8000)).toBeLessThan(decayAt(DEFAULTS, 500));
    for (const key of ['dry', 'preDelay', 'early', 'highCut']) {
      expect(distanceOf({ distance: 1 })[key]).toBeLessThan(distanceOf({ distance: 0 })[key]);
    }
  });

  it.each([44100, 48000])('keeps the attack at %i Hz and admits only selected notes into the tail', (rate) => {
    for (const wet of [0, 0.5, 1]) {
      const [x] = play({ wet }, { rate, chosen: true });
      expect(x[0]).toBe(0.5);
      expect(x[rate / 4]).toBeCloseTo(0.5 * mixOf(DEFAULTS).dry, 6);
    }
    const [x] = play({ direct: 0 }, { rate, chosen: true, stop: true });
    expect(x.subarray(0, rate / 4 + 1).every((v) => !v)).toBe(true);
    expect(x.subarray(rate / 2, 32768).some((v) => Math.abs(v) > 1e-5)).toBe(true);
    expect(x.subarray(34000).every((v) => !v)).toBe(true);
  });

  it.each([0, 1, 2, 3, 4])('matches with a 941 sample pre-roll in place %i', (reverbAlgorithm) => {
    const s = { direct: 0, reverbAlgorithm, duck: 0.7, width: 0 };
    const [a, b] = play(s), [live] = play(s, { lead: 941 });
    expect(a.some((v) => Math.abs(v) > 0.001)).toBe(true);
    expect(a.every((v, i) => v === b[i] && v === live[i])).toBe(true);
  });
});
