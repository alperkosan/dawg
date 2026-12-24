import { describe, expect, it } from 'vitest';
import { firstFreeStart, instrumentsInClip } from '@/features/arrangement_v2/clipPlacement';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useArrangementStore, TRACK_COLORS } from '@/store/useArrangementStore';

describe('firstFreeStart', () => {
  const clips = [
    { trackId: 'a', startTime: 40, duration: 8 },
    { trackId: 'a', startTime: 0, duration: 32 },
    { trackId: 'b', startTime: 0, duration: 100 },
  ];
  it('stays where asked when there is room', () => {
    expect(firstFreeStart(clips, 'a', 32, 8)).toBe(32);
    expect(firstFreeStart(clips, 'c', 4, 8)).toBe(4);
  });
  it('goes past the clips in the way, and past gaps that are too small', () => {
    expect(firstFreeStart(clips, 'a', 0, 8)).toBe(32);
    expect(firstFreeStart(clips, 'a', 0, 16)).toBe(48);
  });
});

describe('instrumentsInClip', () => {
  const note = (time, pitch, more) => ({ time, pitch, ...more });
  const pattern = {
    length: 32,
    data: {
      kick: [note(0, 'C4'), note(4, 'C4'), note(8, 'C4')],
      lead: [note(0, 'C4'), note(2, 'E4')],
      late: [note(28, 'C4')],
      muted: [note(0, 'C4', { muted: true })],
      empty: [],
    },
  };
  it('lists who plays in the clip, melodies first', () => {
    expect(instrumentsInClip({ duration: 4 }, pattern)).toEqual(['lead', 'kick']);
  });
  it('follows a split clip and a repeating one', () => {
    expect(instrumentsInClip({ duration: 2, patternOffset: 24 }, pattern)).toEqual(['late']);
    expect(instrumentsInClip({ duration: 4, patternOffset: 24 }, pattern)).toEqual(['lead', 'kick', 'late']);
  });
  it('copes with a missing pattern', () => {
    expect(instrumentsInClip({ duration: 4 }, undefined)).toEqual([]);
  });
});

it('keeps the track colours of a saved project', () => {
  ProjectSerializer.deserializeArrangement({ tracks: [{ id: 'x', name: 'X', color: '#123456' }, { id: 'y', name: 'Y' }] });
  expect(useArrangementStore.getState().arrangementTracks.map((t) => t.color)).toEqual(['#123456', TRACK_COLORS[1]]);
});
