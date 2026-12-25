import { describe, it, expect } from 'vitest';
import { notesForRoll, placeNotes } from '../../src/lib/utils/noteClipboard';

const note = (id, startTime, pitch = 60) => ({ id, startTime, time: startTime, pitch, length: 2, velocity: 90 });
const starts = (notes) => notes.map((n) => n.startTime);

describe('pasting notes in the piano roll', () => {
  const copied = [note('a', 0), note('b', 6, 64)];

  it('keeps their place in another roll', () => {
    const pasted = placeNotes(copied, []);
    expect(starts(pasted)).toEqual([0, 6]);
    expect(pasted.map((n) => n.time)).toEqual([0, 6]);
    expect(pasted.some((n) => ['a', 'b'].includes(n.id))).toBe(false);
  });

  it('moves on instead of stacking on the same notes, however often it is pasted', () => {
    const first = placeNotes(copied, copied);
    expect(starts(first)).toEqual([4, 10]);
    expect(starts(placeNotes(copied, [...copied, ...first]))).toEqual([8, 14]);
  });

  it('knows notes from the step grid, which have a name and no startTime', () => {
    const steps = [{ id: 'x', time: 0, pitch: 'C4', velocity: 100 }];
    expect(starts(placeNotes(steps, []))).toEqual([0]);
    expect(starts(placeNotes(steps, [note('y', 0, 60)]))).toEqual([4]);
  });

  it('takes this instrument out of several copied channels, or else the first with notes', () => {
    const channels = [{ instrumentId: 'hat', notes: [] }, { instrumentId: 'kick', notes: [note('k', 0)] }, { instrumentId: 'bass', notes: [note('b', 1)] }];
    expect(notesForRoll(channels, 'bass')[0].id).toBe('b');
    expect(notesForRoll(channels, 'lead')[0].id).toBe('k');
    expect(notesForRoll([], 'lead')).toEqual([]);
  });
});
