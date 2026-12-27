import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULTS, advise, clean, gainsFor } from '@/lib/audio/effects/limiter/rules';

const RATE = 44100;
vi.setConfig({ testTimeout: 30000 }); // whole songs are reckoned here, beside everything else that runs
let m, Limiter;
beforeAll(async () => {
  delete globalThis.registerProcessor;
  m = await import('../../public/worklets/limiter/measure.js');
  Limiter = (await import('../../public/worklets/limiter/shim.js')).processors['limiter-processor'];
});

const both = (x) => [x, x.slice()];
const tone = (hz, seconds, level) => both(Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE)));
/** Drums over a held bass, and where they hit */
function song(seconds = 6) {
  const hits = [], x = new Float32Array(seconds * RATE);
  for (let beat = 0; beat * 0.5 < seconds; beat++) hits.push(Math.round(beat * 0.5 * RATE));
  for (let i = 0; i < x.length; i++) { const t = i / RATE, h = t % 0.5; x[i] = 0.14 * Math.sin(2 * Math.PI * 65 * t) + 0.1 * Math.sin(2 * Math.PI * 523 * t) + 0.7 * Math.sin(2 * Math.PI * (55 * h + 2 * (1 - Math.exp(-60 * h)))) * Math.exp(-18 * h); }
  return { sound: both(x), hits };
}

describe('what a Limiter does to a song', () => {
  it('measures loudness as the standard does', () => {
    expect(m.loudness(tone(997, 4, 10 ** (-20 / 20)), RATE)).toBeCloseTo(-20, 1); // both sides
    expect(m.loudness(tone(997, 0.25, 0.1), RATE)).toBeGreaterThan(-25); // shorter than one block of it
    expect(m.loudness(both(new Float32Array(RATE)), RATE)).toBe(-70);
    expect(m.truePeak([Float32Array.from({ length: 4000 }, (_, i) => 0.5 * Math.sin((Math.PI / 2) * i + Math.PI / 4)), new Float32Array(4000)])).toBeCloseTo(-6.02, 1);
  });

  it('gets louder and harms more, point by point, under the ceiling', () => {
    const { sound, hits } = song(), before = m.arrival(sound, RATE), list = gainsFor(before, DEFAULTS).map((gain) => m.point(sound, hits, { ...DEFAULTS, gain }, RATE, before));
    for (let i = 1; i < list.length; i++) { expect(list[i].loudness).toBeGreaterThan(list[i - 1].loudness); expect(Math.max(...list[i].lost)).toBeGreaterThanOrEqual(Math.max(...list[i - 1].lost) - 0.05); }
    for (const point of list) expect(point.truePeak).toBeLessThanOrEqual(-0.99);
    const best = advise(list);
    expect(best.reason).not.toBeNull();
    expect(best.gain).toBeGreaterThan(list[0].gain);
    expect(best.gain).toBeLessThan(list.at(-1).gain);
    expect(list[0].tops).toHaveLength(m.COLUMNS);
  });

  it('turns by exactly the gain below the ceiling, with the latency taken out', () => {
    const quiet = tone(300, 1, 0.05), out = m.limit(quiet, { ...DEFAULTS, gain: 6 }, RATE);
    for (const i of [5000, 20001, 43000]) expect(out[0][i]).toBeCloseTo(quiet[0][i] * 10 ** (6 / 20), 5);
    // Where the song moves the gain it is heard there
    const moved = m.limit(quiet, DEFAULTS, RATE, { gain: { every: 128, values: Float32Array.from({ length: 400 }, (_, i) => (i < 170 ? 0 : -12)) } });
    expect(m.peak(both(moved[0].slice(4000, 20000)))).toBeCloseTo(0.05, 3);
    expect(m.peak(both(moved[0].slice(24000, 43000)))).toBeCloseTo(0.05 * 10 ** (-12 / 20), 3);
  });

  it('does not call a hit crushed because the song turned it down', () => {
    const { sound, hits } = song(), before = m.arrival(sound, RATE), moves = { gain: { every: 128, values: Float32Array.from({ length: 2100 }, (_, i) => (i < 1000 ? -10 : 0)) } };
    const { lost } = m.point(sound, hits, DEFAULTS, RATE, before, { moves });
    expect(Math.max(...lost)).toBeLessThan(0.3);
  });

  it('finds notes without being told, and how far each is turned down', () => {
    const x = new Float32Array(3 * RATE);
    for (const [at, level] of [[0.2, 0.2], [0.8, 0.2], [1.4, 0.8], [2, 0.2]]) for (let i = 0; i < 0.3 * RATE; i++) x[Math.round(at * RATE) + i] += level * Math.sin((2 * Math.PI * 330 * i) / RATE) * Math.exp(-i / 5000);
    const sound = both(x), found = m.onsets(sound, RATE), peaks = m.notePeaks(sound, found, RATE), before = m.arrival(sound, RATE);
    expect(found).toHaveLength(4);
    expect(peaks[2]).toBeGreaterThan(peaks[0] + 10);
    const { lost, loudness } = m.point(sound, found, { ...DEFAULTS, ceiling: -8 }, RATE, before, { notes: true });
    expect(lost[2]).toBeGreaterThan(4);
    expect(lost[0]).toBeLessThan(0.1);
    expect(loudness).toBeLessThan(before.loudness);
  });

  it('shows two bars as they are in the whole song, and what comes behind', () => {
    const { sound } = song(), settings = { ...DEFAULTS, gain: 4 }, view = m.near(sound, 3 * RATE, 4 * RATE, settings, RATE);
    expect(view.tops).toHaveLength(1000);
    expect(Math.max(...view.arriving)).toBeGreaterThan(0.7);
    expect(Math.max(...view.tops)).toBeLessThanOrEqual(10 ** (-1 / 20));
    expect(m.behind(sound, settings, { type: 'Maximizer', settings: { inputGain: 4, saturation: 0 } }, RATE)).toBeGreaterThan(1);
    expect(m.behind(sound, settings, { type: 'Limiter', settings: { ...DEFAULTS, gain: 0 } }, RATE)).toBeCloseTo(0, 1);
  });
});

describe('listening without the effect', () => {
  const node = () => { globalThis.sampleRate = RATE; return new Limiter(); };
  const values = (settings) => Object.fromEntries(Limiter.parameterDescriptors.map((d) => [d.name, [clean(settings)[d.name] ?? d.defaultValue]]));
  const run = (one, x, settings) => { const out = both(new Float32Array(x[0].length)), p = values(settings); for (let i = 0; i < x[0].length; i += 128) one.process([x.map((c) => c.subarray(i, i + 128))], [out.map((c) => c.subarray(i, i + 128))], p); return out; };

  it('plays the song as it arrives, turned to the same loudness, and goes back to the bit', () => {
    const { sound } = song(), x = sound.map((c) => c.slice(0, 128 * 900)), settings = { ...DEFAULTS, gain: 6 }, plain = run(node(), x, settings), one = node();
    one.port.onmessage({ data: { type: 'before', on: true, gain: 5, trim: -3 } });
    const clean_ = run(one, x, settings), late = 64 + Math.ceil(RATE * 0.0015), level = 10 ** (2 / 20);
    for (const i of [30000, 60123, 110000]) expect(clean_[0][i]).toBeCloseTo(x[0][i - late] * level, 3);
    one.port.onmessage({ data: { type: 'before', on: false } });
    run(one, x, settings);
    const fresh = node();
    run(fresh, x, settings); run(fresh, x, settings);
    expect(Array.from(run(one, x, settings)[0])).toEqual(Array.from(run(fresh, x, settings)[0]));
    expect(plain[0].some((v) => v !== 0)).toBe(true);
  });
});
