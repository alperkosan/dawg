import { describe, it, expect } from 'vitest';
import { drawStroke, erase, movePoint, putPoint, readout } from '../../src/lib/automation/curveEditing';

const P = (...pairs) => pairs.map(([time, value]) => ({ time, value }));

describe('drawing automation', () => {
  it('puts one point where it was clicked, and replaces one at the same time', () => {
    expect(putPoint(P([0, 10], [8, 20]), { time: 4, value: 99 })).toEqual({ points: P([0, 10], [4, 99], [8, 20]), index: 1 });
    expect(putPoint(P([0, 10], [8, 20]), { time: 8, value: 99 })).toEqual({ points: P([0, 10], [8, 99]), index: 1 });
  });

  it('keeps hold of a point that is dragged past others, which come back', () => {
    const start = P([0, 1], [4, 2], [8, 3]);
    const past = movePoint(start, 1, { time: 8, value: 50 });
    expect(past).toEqual({ points: P([0, 1], [8, 50]), index: 1 });
    expect(movePoint(start, 1, { time: 10, value: 50 })).toEqual({ points: P([0, 1], [8, 3], [10, 50]), index: 2 });
    expect(start).toEqual(P([0, 1], [4, 2], [8, 3]));
  });

  it('draws over what was there, also with a fast hand', () => {
    const drawn = drawStroke(P([0, 0], [3, 90], [9, 7]), [{ time: 2, value: 20 }, { time: 5, value: 50 }], 1);
    expect(drawn).toEqual(P([0, 0], [2, 20], [3, 30], [4, 40], [5, 50], [9, 7]));
  });

  it('draws the same to the left, and the last pass counts', () => {
    expect(drawStroke([], [{ time: 2, value: 20 }, { time: 0, value: 0 }], 1)).toEqual(P([0, 0], [1, 10], [2, 20]));
    expect(drawStroke([], [{ time: 0, value: 0 }, { time: 1, value: 10 }, { time: 0, value: 60 }], 1)).toEqual(P([0, 60], [1, 10]));
  });

  it('never draws before the start', () => {
    expect(drawStroke([], [{ time: -3, value: 5 }, { time: 1, value: 5 }], 1)[0].time).toBe(0);
    expect(putPoint([], { time: -1, value: 5 }).points[0].time).toBe(0);
  });

  it('erases what the eraser passes', () => {
    expect(erase(P([0, 1], [4, 2], [5, 3], [9, 4]), 3.5, 5.5)).toEqual(P([0, 1], [9, 4]));
  });
});

describe('value of a point in words', () => {
  it('uses the unit of the lane', () => {
    expect(readout(7, 127)).toBe('100%');
    expect(readout(10, 0)).toBe('L100');
    expect(readout(10, 64)).toBe('C');
    expect(readout(10, 127)).toBe('R100');
    expect(readout('pitchBend', 4096)).toBe('+1.00 st');
    expect(readout('pitchBend', -8192)).toBe('-2.00 st');
    expect(readout(74, 127)).toBe('20.0 kHz');
    expect(readout(74, 0)).toBe('20 Hz');
  });
});
