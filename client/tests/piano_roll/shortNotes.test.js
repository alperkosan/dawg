import { describe, it, expect } from 'vitest';
import { gluedNotes, shownLength } from '@/features/piano_roll_v7/utils/noteShape.js';
import { calculatePatternLoopLength } from '@/lib/utils/patternUtils.js';

const pattern = (...notes) => ({ id: 'p', length: 64, data: { bass: notes } });

describe('a short note in the piano roll', () => {
  it('shows its real length, so a cut can be seen', () => {
    expect(shownLength({ length: 0.4, visualLength: 0.4 }, 54)).toBe(0.4);
    expect(shownLength({ length: 0.4 }, 54)).toBe(0.4);
  });

  it('stays wide enough to grab, but never wider than a step', () => {
    expect(shownLength({ length: 0.02 }, 40) * 40).toBe(8);
    expect(shownLength({ length: 0.02 }, 5)).toBe(1);
  });

  it('shows a sequencer hit as one step, however long it sounds', () => {
    expect(shownLength({ length: 12, visualLength: 1 }, 40)).toBe(1);
  });
});

describe('where a pattern starts over', () => {
  it('a note cut by hand at the bar line does not open another bar', () => {
    expect(calculatePatternLoopLength(pattern({ startTime: 15.167, length: 0.861, visualLength: 0.861 }))).toBe(16);
  });

  it('a note that clearly reaches into the next bar still does', () => {
    expect(calculatePatternLoopLength(pattern({ startTime: 15.2, length: 1, visualLength: 1 }))).toBe(32);
  });

  it('a note that begins in the next bar does, however short', () => {
    expect(calculatePatternLoopLength(pattern({ startTime: 16, length: 0.1, visualLength: 0.1 }))).toBe(32);
  });
});

describe('gluing notes', () => {
  const n = (id, pitch, startTime, length, more) => ({ id, pitch, startTime, time: startTime, length, velocity: 90, ...more });

  it('makes one note of each pitch, from the first start to the last end', () => {
    const { before, after } = gluedNotes([n('b', 60, 2, 1.5, { velocity: 40 }), n('a', 60, 0, 2), n('x', 64, 0, 4), n('c', 60, 6, 1)]);
    expect(before.map((note) => note.id).sort()).toEqual(['a', 'b', 'c']);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ pitch: 60, startTime: 0, time: 0, length: 7, visualLength: 7, velocity: 90 });
    expect(['a', 'b', 'c']).not.toContain(after[0].id);
  });

  it('ends a sequencer hit where it is seen to end', () => {
    expect(gluedNotes([n('a', 60, 0, 16, { visualLength: 1 }), n('b', 60, 4, 12, { visualLength: 1 })]).after[0].length).toBe(5);
  });

  it('does nothing without two notes of a pitch', () => {
    expect(gluedNotes([n('a', 60, 0, 1), n('b', 62, 1, 1)])).toEqual({ before: [], after: [] });
  });
});
