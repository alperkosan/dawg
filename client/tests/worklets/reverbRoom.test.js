import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULTS, beatsOf, decayAt, distanceOf, mixOf, networkOf, PLACES, secondsOf, selectPlace, tailOf } from '../../public/worklets/reverb/rules.js';
import { Room } from '../../public/worklets/reverb/room.js';
import { TempoMap } from '../../src/lib/automation/tempoMap.js';

let Processor;
beforeAll(async () => {
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_, c) => { Processor = c; };
  await import('../../public/worklets/effects/modern-reverb-processor.js');
});

function play(options, { rate = 44100, lead = 0, chosen = false, beat = null, stop = false } = {}) {
  globalThis.sampleRate = rate;
  globalThis.currentFrame = 0;
  const s = { ...DEFAULTS, ...options };
  const node = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map((d) => [d.name, [s[d.name] ?? d.defaultValue]]));
  const tell = (data) => node.port.onmessage({ data });
  if (beat !== null) tell({ type: 'clock', clock: { beats: beat, time: lead / rate, bpm: 120, start: 0, end: null } });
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

  it('picks all three dimensions together and keeps every delay within the buffers', () => {
    expect(selectPlace(4)).toMatchObject({ decay: DEFAULTS.decay, size: DEFAULTS.size });
    expect(PLACES).toHaveLength(6);
    const times = [0, 4, 1, 5].map((i) => selectPlace(i).decay);
    expect(times[0]).toBeLessThan(0.6);
    expect(times[3]).toBeGreaterThan(5);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]);
    for (const reverbAlgorithm of PLACES.keys()) {
      const place = selectPlace(reverbAlgorithm);
      expect(Object.keys(place).sort()).toEqual(['decay', 'reverbAlgorithm', 'size']);
      for (const rate of [44100, 48000, 96000]) {
        const net = networkOf({ ...place, size: 1, distance: 0 }, rate);
        expect(net.taps[0]).toHaveLength(12);
        expect(Math.max(...net.walls.flat(), ...net.lines.map((l) => l.frames))).toBeLessThan(new Room(rate).memory[0].length - 128);
        expect(decayAt({ ...place, decay: 0.1 }, 500, rate)).toBeCloseTo(0.1, 1);
      }
    }
  });

  it.each([44100, 48000])('locks feedback motion to the song even without picked notes at %i Hz', (rate) => {
    const s = { ...selectPlace(2), direct: 0 };
    const [a] = play(s, { rate, beat: 7 });
    const [b] = play(s, { rate, beat: 7, lead: 941 });
    const [c] = play(s, { rate, beat: 0 });
    expect(a.every((v, i) => v === b[i])).toBe(true);
    expect(a.some((v, i) => Math.abs(v - c[i]) > 1e-5)).toBe(true);
  });

  it.each([0, 1, 2, 3, 4, 5])('matches with a 941 sample pre-roll in place %i', (reverbAlgorithm) => {
    const s = { direct: 0, reverbAlgorithm, duck: 0.7, width: 0 };
    const [a, b] = play(s), [live] = play(s, { lead: 941 });
    expect(a.some((v) => Math.abs(v) > 0.001)).toBe(true);
    expect(a.every((v, i) => v === b[i] && v === live[i])).toBe(true);
  });
});
