import { describe, it, expect } from 'vitest';
import { crispScroll, gridLines, rowLines, snapSteps } from '@/features/piano_roll_v7/utils/gridLines.js';
import { noteBox } from '@/features/piano_roll_v7/utils/noteShape.js';
import { snap } from '@/lib/rendering/crisp';

describe('vertical lines of the piano roll', () => {
  const places = (snap, stepWidth = 20, endStep = 17) => gridLines({ startStep: 0, endStep }, snap, stepWidth).map(({ at }) => at);

  it('follow the snap between the beats', () => {
    expect(places(2)).toEqual([[2, 6, 10, 14], [4, 8, 12], [16], [0]]);
  });

  it('keep bars and beats with triplets', () => {
    const [thirds, beats] = places('2.67T', 20, 129);
    expect(thirds[0]).toBeCloseTo(8 / 3, 9);
    expect(beats).toContain(124);
    expect(places('1.33T')[0]).toHaveLength(8);
  });

  it('are only those of the grid when it is coarser than a beat', () => {
    expect(places(8)).toEqual([[8], [16], [0]]);
    expect(places(16)).toEqual([[16], [0]]);
  });

  it('draw steps when snapping is off', () => {
    expect(snapSteps(0)).toBe(1);
    expect(snapSteps('0.67T')).toBeCloseTo(2 / 3, 9);
  });
});

it('the octave line runs above B, under C', () => {
  // key 67 is C4 (60), key 68 is B3
  expect(rowLines({ startKey: 66, endKey: 69 })).toEqual({ rows: [66, 67, 69], octaves: [68] });
});

describe.each([1, 1.25, 1.5, 2])('at a display scale of %s', (scale) => {
  const whole = (value) => expect(Math.abs(value * scale - Math.round(value * scale))).toBeLessThan(1e-6);

  it('scrolled lines and notes start on the same whole pixel', () => {
    for (const scroll of [0, 13.37, 1201.618]) {
      const origin = 30 + crispScroll(30, scroll, scale);
      whole(origin);
      expect(Math.abs(origin - (30 - scroll)) * scale).toBeLessThanOrEqual(0.5 + 1e-6);
      for (const startTime of [0, 1, 8 / 3, 7.25]) {
        const box = noteBox({ startTime, pitch: 61, length: 1.5 }, { stepWidth: 23.7, keyHeight: 17.3 }, scale);
        expect(box.x).toBe(snap(startTime * 23.7, scale));
        for (const edge of [origin + box.x, origin + box.y, box.width, box.height]) whole(edge);
      }
    }
  });

  it('leaves one line free before the next note and the next row', () => {
    const dimensions = { stepWidth: 23.7, keyHeight: 17.3 };
    const first = noteBox({ startTime: 0, pitch: 61, length: 1 }, dimensions, scale);
    const next = noteBox({ startTime: 1, pitch: 60, length: 1 }, dimensions, scale);
    const line = Math.max(1, Math.round(scale)) / scale;
    expect(next.x - (first.x + first.width)).toBeCloseTo(line, 6);
    expect(next.y - (first.y + first.height)).toBeCloseTo(line, 6);
  });
});
