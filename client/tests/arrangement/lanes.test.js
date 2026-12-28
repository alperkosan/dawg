import { beforeEach, describe, expect, it } from 'vitest';
import { LANES, laneOf, withLanes } from '@/lib/ui/lanes';
import { clipHeightIn, clipInset } from '@/features/arrangement_v2/clipBox';
import { shortName } from '@/features/arrangement_v2/renderers/clipFrame';
import { useArrangementStore } from '@/store/useArrangementStore';

const store = () => useArrangementStore.getState();
const names = () => store().arrangementTracks.map((track) => track.name);

describe('lanes of the arrangement', () => {
  beforeEach(() => useArrangementStore.setState({
    arrangementTracks: [{ id: 'a', name: 'Drums' }, { id: 'b', name: 'Bass' }],
    arrangementClips: [], history: { past: [], future: [], maxSize: 50 }
  }));

  it('are all there, the tracks first', () => {
    const lanes = withLanes(store().arrangementTracks);
    expect(lanes).toHaveLength(LANES);
    expect(lanes.slice(0, 3).map((lane) => lane.name)).toEqual(['Drums', 'Bass', 'Track 3']);
    expect([laneOf(lanes[1].id), laneOf(lanes[4].id)]).toEqual([-1, 4]);
  });

  it('become tracks when a clip is put on them, at their own place and in one undo step', () => {
    const lane = withLanes(store().arrangementTracks)[4].id;
    const id = store().addArrangementPatternClip(lane, 8, 'p', 16, null, 'Hook');
    expect(names()).toEqual(['Drums', 'Bass', 'Track 3', 'Track 4', 'Track 5']);
    const track = store().arrangementTracks[4].id;
    expect(laneOf(track)).toBe(-1);
    expect(store().arrangementClips.find((clip) => clip.id === id).trackId).toBe(track);
    store().undo();
    expect(names()).toEqual(['Drums', 'Bass']);
    expect(store().arrangementClips).toHaveLength(0);
  });

  it('take several clips that were moved there together', () => {
    const ids = [0, 16].map((at) => store().addArrangementPatternClip('a', at, 'p', 16, null, 'Hook'));
    const lane = withLanes(store().arrangementTracks)[2].id;
    store().asOneUndoStep(() => ids.forEach((id) => store().updateArrangementClip(id, { trackId: lane })));
    expect(names()).toHaveLength(3);
    expect(new Set(store().arrangementClips.map((clip) => clip.trackId))).toEqual(new Set([store().arrangementTracks[2].id]));
    store().undo();
    expect(names()).toHaveLength(2);
  });
});

describe('a clip in a low row', () => {
  it('fills it, and a high one keeps its air', () => {
    expect([clipInset(80), clipHeightIn(80)]).toEqual([4, 72]);
    expect([clipInset(16), clipHeightIn(16)]).toEqual([1, 14]);
  });

  it('keeps the end of a name that does not fit', () => {
    const ctx = { measureText: (text) => ({ width: text.length * 6 }) };
    expect(shortName(ctx, 'Pattern 12', 60)).toBe('Pattern 12');
    expect(shortName(ctx, 'Pattern 12', 40)).toBe('Pa..12');
    expect(shortName(ctx, 'Pattern 12', 5)).toBe('');
  });
});
