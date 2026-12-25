import { describe, expect, it } from 'vitest';
import { BANDS, analyse, fullestPart, summarise } from '@/features/mixer/reference/mixMeasure';
import { compareMix } from '@/features/mixer/reference/mixCompare';

const RATE = 48000;
const sine = (hz, level, seconds, phase = 0) =>
  Float32Array.from({ length: RATE * seconds }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE + phase));
const add = (...parts) => parts[0].map((_, i) => parts.reduce((sum, p) => sum + p[i], 0));
const part = (channels) => summarise(analyse(channels, RATE));
const at = (id) => BANDS.findIndex((b) => b.id === id);

describe('measuring a mix', () => {
  it('reads the EBU reference tone: -23 dBFS on both sides is -23 LUFS', () => {
    const tone = sine(1000, 10 ** (-23 / 20), 5);
    expect(part([tone, tone]).lufs).toBeCloseTo(-23, 1);
  });

  it('leaves out silence and quiet parts, as the standard asks', () => {
    const tone = sine(1000, 0.1, 10);
    const half = tone.map((v, i) => (i < RATE * 5 ? v : v * 0.001));
    expect(part([half, half]).lufs).toBeCloseTo(part([tone, tone]).lufs, 0);
  });

  it('finds a peak that lies between the samples', () => {
    const tone = sine(RATE / 4, 1, 1, Math.PI / 4); // every sample is at 0.707
    expect(part([tone, tone]).peak).toBeGreaterThan(-0.4);
    expect(part([tone, tone]).peak).toBeLessThan(0.3);
  });

  it('measures how far loudness moves', () => {
    const tone = sine(1000, 0.1, 40).map((v, i) => (i < RATE * 20 ? v : v * 10 ** (-10 / 20)));
    expect(part([tone, tone]).range).toBeCloseTo(10, 0);
  });

  it('puts a sound in its own band', () => {
    BANDS.forEach(({ from, to }, i) => {
      const tone = sine(Math.sqrt(from * to), 0.1, 2);
      const { bands } = part([tone, tone]);
      expect(bands.indexOf(Math.max(...bands))).toBe(i);
    });
  });

  it('tells middle from sides', () => {
    const middle = sine(1000, 0.1, 2);
    const side = sine(1500, 0.1, 2);
    expect(part([middle, middle]).width).toBe(-40);
    expect(part([middle]).width).toBe(-40);
    expect(part([add(middle, side), add(middle, side.map((v) => -v))]).width).toBeCloseTo(0, 0);
  });

  it('finds the loudest stretch and measures only that', () => {
    const song = sine(1000, 0.2, 20).map((v, i) => (i >= RATE * 8 && i < RATE * 13 ? v : v * 0.1));
    const mix = analyse([song, song], RATE);
    expect(fullestPart(mix, 5)).toBeCloseTo(8, 1);
    expect(summarise(mix, 8, 13).lufs - summarise(mix, 0, 8).lufs).toBeCloseTo(20, 0);
  });

  it('survives silence and very short sounds', () => {
    for (const seconds of [0.01, 0.2, 2]) {
      const quiet = new Float32Array(Math.round(RATE * seconds));
      const { lufs, peak, bands } = part([quiet, quiet]);
      expect(lufs).toBe(-70);
      expect([peak, ...bands].every(Number.isFinite)).toBe(true);
    }
  });
});

describe('comparing with a reference', () => {
  const song = (bass, level = 1) => {
    const x = add(sine(35, 0.2 * bass, 6), sine(90, 0.1, 6), sine(800, 0.1, 6), sine(3000, 0.05, 6)).map((v) => v * level);
    return part([x, x]);
  };

  it('has nothing to say about a mix that is the same', () => {
    expect(compareMix(song(1), song(1)).findings).toEqual([]);
  });

  it('names the missing bass, and by how much', () => {
    const { findings } = compareMix(song(0.3), song(1));
    expect(findings[0].id).toBe('sub');
    // 10.5 dB less bass, which also makes the whole a little quieter
    expect(findings[0].amount).toBeGreaterThan(-10.5);
    expect(findings[0].amount).toBeLessThan(-8.5);
  });

  it('does not take a quieter mix for a differently balanced one', () => {
    const { findings } = compareMix(song(1, 0.5), song(1));
    expect(findings.map((f) => f.id)).toEqual(['loud']);
    expect(findings[0].amount).toBeCloseTo(-6, 1);
  });

  it('knows every band the measurement has', () => {
    const { findings, matches } = compareMix(song(0.3), song(1));
    expect([...findings.map((f) => f.id), ...matches].filter((id) => at(id) >= 0)).toHaveLength(BANDS.length);
  });
});
