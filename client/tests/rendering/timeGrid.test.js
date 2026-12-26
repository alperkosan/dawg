import { describe, it, expect } from 'vitest';
import { lineInk, timeLines } from '@/lib/rendering/timeGrid';

describe('lines of time', () => {
  it('grow firmer the further apart they stand, without a jump', () => {
    const steps = [8, 10, 12, 24, 48, 96, 192, 384, 768, 1500].map(lineInk);
    expect(steps[0]).toBe(0);
    expect(steps[1]).toBe(0);
    for (let i = 2; i < 9; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(steps[9]).toBe(steps[8]);
    for (let px = 8; px < 900; px++) expect(lineInk(px + 1) - lineInk(px)).toBeLessThan(0.01);
  });

  it('are each in one rank only, bars above beats and phrases above bars', () => {
    const lines = timeLines(0, 33, 48);
    expect(lines.map((rank) => rank.every)).toEqual([1, 4, 16]);
    expect(lines[2].at).toEqual([0, 16, 32]);
    expect(lines[1].at).toEqual([4, 8, 12, 20, 24, 28]);
    const all = lines.flatMap((rank) => rank.at);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(34);
  });

  it('are as calm far out as close up', () => {
    const weight = (pixelsPerBeat) => timeLines(0, 1200 / pixelsPerBeat, pixelsPerBeat).reduce((sum, { ink, at }) => sum + ink * at.length, 0);
    const all = [2, 5, 12, 24, 48, 96, 200].map(weight);
    expect(Math.max(...all)).toBeLessThan(5);
  });

  it('always leave something to hold on to', () => {
    for (const pixelsPerBeat of [1, 4, 12, 50, 480]) {
      const lines = timeLines(0, 1200 / pixelsPerBeat, pixelsPerBeat);
      expect(lines.at(-1).ink).toBeCloseTo(0.3, 5);
    }
  });
});
