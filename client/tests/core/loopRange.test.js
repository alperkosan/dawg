import { beforeEach, describe, expect, it, vi } from 'vitest';
import { activeLoopRegion, userLoop } from '@/lib/core/loopRange';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { storeManager } from '@/store/StoreManager';
import { PlaybackService } from '@/lib/core/services/PlaybackService';

const verse = { id: 'a', startTime: 0, endTime: 16 };
const chorus = { id: 'b', startTime: 32, endTime: 48 };

describe('the part that is repeated', () => {
  it('is the loop of the pattern that is open, in steps', () => {
    const state = { activePatternId: 'p1', patterns: { p1: { settings: { loop: { start: 4, end: 12 } } } }, arrangementLoopRegions: [chorus] };
    expect(userLoop('pattern', state)).toEqual({ start: 4, end: 12 });
    expect(userLoop('pattern', { ...state, activePatternId: 'p2' })).toBeNull();
  });

  it('is the loop of the song in song mode, whatever the pattern repeats', () => {
    const state = { activePatternId: 'p1', patterns: { p1: { settings: { loop: { start: 4, end: 12 } } } }, arrangementLoopRegions: [verse, chorus] };
    expect(userLoop('song', state)).toEqual({ start: 0, end: 64 });
    expect(userLoop('song', { ...state, activeLoopRegionId: 'b' })).toEqual({ start: 128, end: 192 });
  });

  it('may be as short as a step, and forgets a loop that is gone', () => {
    expect(userLoop('song', { arrangementLoopRegions: [{ id: 'c', startTime: 2, endTime: 2.25 }] })).toEqual({ start: 8, end: 9 });
    expect(activeLoopRegion({ arrangementLoopRegions: [verse], activeLoopRegionId: 'gone' })).toBe(verse);
    expect(userLoop('song', { arrangementLoopRegions: [] })).toBeNull();
  });
});

describe('the store and the engine', () => {
  let controller;
  beforeEach(() => {
    controller = { setLoopRange: vi.fn(), setLoopEnabled: vi.fn() };
    usePlaybackStore.setState({ _controller: controller, _isInitialized: true, playbackMode: 'pattern', loopEnabled: false });
    useArrangementStore.setState({ activePatternId: 'p1', patterns: { p1: { id: 'p1', data: {}, length: 64, settings: { length: 64 } } }, arrangementLoopRegions: [], activeLoopRegionId: null });
    window.__stores = { useArrangementStore };
    storeManager.stores = { ...storeManager.stores, arrangement: useArrangementStore, playback: usePlaybackStore };
  });

  it('keep a loop that begins at 0 when a note is added', async () => {
    useArrangementStore.getState().setPatternLoop('p1', { start: 0, end: 16 });
    usePlaybackStore.getState().updateLoopLength();
    expect(controller.setLoopRange).toHaveBeenLastCalledWith(0, 16);
    await vi.waitFor(() => expect(controller.setLoopEnabled).toHaveBeenCalledWith(true));
  });

  it('play the loop that was set while stopped, instead of the whole pattern', () => {
    useArrangementStore.getState().setPatternLoop('p1', { start: 8, end: 24 });
    const service = { loopSettings: { auto: true }, playbackMode: 'pattern', transport: { setLoopPoints: vi.fn() }, _getPatternLength: () => 64, _getSongLength: () => 256 };
    PlaybackService.prototype._updateLoopSettings.call(service);
    expect(service.transport.setLoopPoints).toHaveBeenCalledWith(8, 24);
    useArrangementStore.getState().setPatternLoop('p1', null);
    PlaybackService.prototype._updateLoopSettings.call(service);
    expect(service.transport.setLoopPoints).toHaveBeenLastCalledWith(0, 64);
  });

  it('leave a playing song alone when a pattern gets a loop, and the other way round', async () => {
    usePlaybackStore.setState({ playbackMode: 'song' });
    useArrangementStore.setState({ arrangementLoopRegions: [chorus] });
    useArrangementStore.getState().setPatternLoop('p1', { start: 8, end: 24 });
    expect(controller.setLoopRange).toHaveBeenLastCalledWith(128, 192);

    usePlaybackStore.setState({ playbackMode: 'pattern' });
    await useArrangementStore.getState().addArrangementLoopRegion(0, 4, 'x');
    expect(controller.setLoopRange).toHaveBeenLastCalledWith(8, 24);
  });
});
