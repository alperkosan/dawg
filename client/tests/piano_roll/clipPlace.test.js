import { describe, expect, it } from 'vitest';
import { clipPlace, patternSegments, songStepAt } from '@/lib/utils/clipPlace';
import { joinRow } from '@/lib/utils/joinClips';
import { noteStarts } from '@/lib/utils/clipNotes';

const p = { id: 'p', length: 64, settings: { length: 16 }, data: { x: [{ time: 2, length: 6 }] } };
const a = { type: 'pattern', id: 'a', trackId: 't', patternId: 'p', startTime: 1.25, duration: 3, patternOffset: 26 };
const b = { ...a, id: 'b', trackId: 'u', startTime: 2, duration: 9, patternOffset: 0 };
const plan = (clips, tracks = []) => patternSegments(clips, tracks, 'p', p);
const at = (step, opened = 'a', clips = [a, b], tracks) => clipPlace(plan(clips, tracks), step, opened);

describe('the song in the pattern ruler', () => {
  it('keeps substep precision and uses half-open intervals, the stored period and the source offset', () => {
    expect(at(4.999)).toBeNull();
    expect(at(5).step).toBe(10);
    expect(at(10.75).step).toBe(15.75);
    expect(at(11).step).toBe(0);
    expect(at(16.99).step).toBeCloseTo(5.99);
    expect(at(17).segment.id).toBe('b');
    expect(at(40.25).step).toBe(0.25);
    expect(at(44)).toBeNull();
    expect(at(5, null, [{ ...a, patternOffset: 0, offset: 18 }]).step).toBe(2);
  });

  it('matches every occurrence the scheduler plays and seeks within the sounding repetition', () => {
    const clip = { ...b, patternOffset: 22, duration: 11 };
    for (let step = 0; step < 16; step += 0.5) {
      for (const local of noteStarts(step, 16, 22, 44)) {
        const place = at(8 + local, null, [clip]);
        expect(place.step).toBe(step);
        expect(songStepAt(place, step)).toBe(8 + local);
      }
    }
    expect(songStepAt(at(7), 1)).toBe(12);
    expect(songStepAt(at(11.879694189408694), 0)).toBe(11);
    expect(songStepAt(at(15), 12)).toBe(7);
    expect(songStepAt(at(15), 6)).toBeNull();
    expect(songStepAt(at(25, 'b'), 3)).toBe(27);
    expect(songStepAt(at(43, 'b'), 15)).toBe(39);
    expect(songStepAt(at(25, 'b'), 16)).toBeNull();
  });

  it('prefers the opened overlap, otherwise the first audible occurrence of this pattern', () => {
    expect(at(9, 'a', [b, a]).step).toBe(14);
    expect(at(9, 'b').step).toBe(1);
    expect(at(9, null).step).toBe(14);
    for (const patch of [{ muted: true }, { type: 'audio' }, { patternId: 'other' }]) {
      expect(at(9, 'a', [{ ...a, ...patch }, b]).step).toBe(1);
    }
    expect(at(9, 'a', [a, b], [{ id: 't', muted: true }]).step).toBe(1);
    expect(at(9, 'a', [a, b], [{ id: 't' }, { id: 'u', solo: true }]).step).toBe(1);
    expect(at(9, 'a', [a, b], [{ id: 't' }, { id: 'u' }, { id: 'v', solo: true }])).toBeNull();
  });

  it('follows the new notes across an internal join and stops at the exact end', () => {
    const { clip, data } = joinRow([a, { ...b, startTime: 4.25, duration: 2 }], { p }, () => 'n');
    const segments = patternSegments([{ ...clip, patternId: 'new' }], [], 'new', { data, settings: { length: 32 } });
    expect(data.x.map(n => n.time)).toEqual([8, 14]);
    expect(clipPlace(segments, 19, null).step).toBe(14);
    expect(clipPlace(segments, 25, null)).toBeNull();
  });
});
