import { describe, expect, it } from 'vitest';
import { Look, OCTAVES, correlation, peaksOf, readMeters, smooth, widthOf } from '@/lib/listening/meters';
import { FINE, SoundRing } from '@/components/plugins/meters/SoundRing';
import { RATE, sine } from './knownSong';

const noise = (seconds, seed) => { let s = seed; return Float32Array.from({ length: RATE * seconds }, () => { s = (s * 16807) % 2147483647; return (s / 1073741823.5 - 1) * 0.3; }); };
const sum = (...parts) => parts[0].map((_, i) => parts.reduce((all, p) => all + p[i], 0));

describe('the spectrum', () => {
  it('reads a tone at its level, on the side it is on', () => {
    const size = 8192, hz = (200 * RATE) / size, look = new Look(RATE, size).take(sine(hz, 1, 0.5), new Float32Array(RATE)), at = (of) => 10 * Math.log10(look.power(of)[200] + 1e-14);
    expect(at('left')).toBeCloseTo(-6, 1); expect(at('right')).toBeLessThan(-100); expect(at('stereo')).toBeCloseTo(-9, 1); expect(at('mid')).toBeCloseTo(-12, 1); expect(at('side')).toBeCloseTo(-12, 1);
  });
  it('names the tones that stand out, also over noise, and nothing in noise alone', () => {
    const x = sum(sine(196, 1, 0.3), sine(1480, 1, 0.1), noise(1, 5).map((v) => v * 0.03)), look = new Look(RATE, 16384).take(x, x), found = peaksOf(look.power(), look.binHz);
    expect(found.slice(0, 2).map((t) => Math.round(t.hz))).toEqual([196, 1480]);
    expect(found[0].level).toBeCloseTo(-10.5, 0);
  });
  it('keeps the level of noise when it is made calmer', () => {
    const x = noise(1, 9), look = new Look(RATE, 8192).take(x, x), power = look.power(), calm = smooth(power, 1 / 3), mean = (p) => p.subarray(500, 2500).reduce((a, b) => a + b, 0);
    expect(10 * Math.log10(mean(calm) / mean(power))).toBeCloseTo(0, 0);
  });
});

describe('the stereo field', () => {
  const of = (l, r) => new Look(RATE, 8192).take(l, r).both(20, 20000);
  it.each([['the same', 1, 1], ['turned round', -1, -1]])('%s on both sides', (_, sign, wanted) => { const x = noise(1, 3); expect(correlation(of(x, x.map((v) => v * sign)))).toBeCloseTo(wanted, 5); });
  it('finds nothing in common between two noises, and as much side as middle', () => { const sums = of(noise(1, 3), noise(1, 77)); expect(Math.abs(correlation(sums))).toBeLessThan(0.06); expect(widthOf(sums)).toBeCloseTo(0, 0); });
  it('says nothing about silence', () => { const x = new Float32Array(RATE); expect(correlation(of(x, x))).toBeNull(); });
});

describe('all meters over a stretch', () => {
  it('tells a sound that is pressed flat from one that has hits', () => {
    const flat = noise(4, 3), hits = flat.map((v, i) => v * (0.05 + Math.exp(-((i % (RATE / 2)) / RATE) * 14))), [a, b] = [flat, hits].map((x) => readMeters({ channels: [x], rate: RATE })), octave = OCTAVES.indexOf(1000);
    expect(b.dynamics[octave] - a.dynamics[octave]).toBeGreaterThan(3); expect(b.loudness.plr - a.loudness.plr).toBeGreaterThan(3);
  });
  it('reads the slope: every octave of white noise holds 3 dB more', () => expect(readMeters({ channels: [noise(4, 3)], rate: RATE }).spectrum.slope).toBeCloseTo(3, 0));
});

describe('the last seconds of a sound', () => {
  const message = (x, frame, used, sides = 2) => { const data = new Float32Array(1024 * sides); for (let s = 0; s < sides; s++) data.set(x.subarray(frame, frame + used).map((v) => v * (s + 1)), s * 1024); return { data, used, frame, sides }; };
  const x = Float32Array.from({ length: 20000 }, (_, i) => Math.sin(i * 0.37) * (i / 20000));
  it('gives back what was played, by its frame, and silence for the rest', () => {
    const ring = new SoundRing(8000, 1); for (let f = 0; f + 1000 <= x.length; f += 1000) ring.push(message(x, f, 1000));
    const [l, r] = ring.take(15000, 6000); expect(l.subarray(0, 5000)).toEqual(x.subarray(15000, 20000)); expect(l.subarray(5000).every((v) => v === 0)).toBe(true); expect(r[7]).toBeCloseTo(2 * x[15007], 6);
  });
  it('knows the lowest and highest point of any stretch, short or long', () => {
    const ring = new SoundRing(8000, 1); for (let f = 0; f + 1000 <= x.length; f += 1000) ring.push(message(x, f, 1000));
    for (const [from, to] of [[19000, 19050], [14000, 19000]]) { const part = x.subarray(Math.floor(from / FINE) * FINE, Math.ceil(to / FINE) * FINE), [low, high] = ring.extremes(0, from, to); expect(high).toBeLessThanOrEqual(Math.max(...part) + 1e-6); expect(high).toBeGreaterThanOrEqual(Math.max(...x.subarray(from, to)) - 1e-6); expect(low).toBeLessThanOrEqual(Math.min(...x.subarray(from, to)) + 1e-6); }
  });
  it('begins anew after a gap instead of joining what does not belong together', () => {
    const ring = new SoundRing(8000, 1); ring.push(message(x, 0, 1000)); ring.push(message(x, 5000, 1000));
    expect(ring.first).toBe(5000); expect(ring.extremes(0, 0, 4000)).toBeNull();
  });
});
