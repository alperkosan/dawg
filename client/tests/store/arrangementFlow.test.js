import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { barStepFor } from '@/lib/rendering/timeGrid';
import { uiUpdateManager } from '@/lib/core/UIUpdateManager';

// Its frame loop would outlive the test page
afterAll(() => uiUpdateManager.stop());

const clips = () => useArrangementStore.getState().arrangementClips;

describe('one gesture, one undo step', () => {
  beforeEach(() => {
    useArrangementStore.setState((s) => ({
      arrangementTracks: [{ id: 't' }],
      arrangementClips: [0, 8, 16].map((startTime, i) => ({ id: `c${i}`, trackId: 't', startTime, duration: 8 })),
      history: { ...s.history, past: [], future: [] },
    }));
  });

  it('undoes and redoes a move of several clips at once', () => {
    const { asOneUndoStep, updateArrangementClip, undo, redo } = useArrangementStore.getState();
    asOneUndoStep(() => clips().forEach((c) => updateArrangementClip(c.id, { startTime: c.startTime + 4 })));
    expect(useArrangementStore.getState().history.past).toHaveLength(1);
    undo();
    expect(clips().map((c) => c.startTime)).toEqual([0, 8, 16]);
    redo();
    expect(clips().map((c) => c.startTime)).toEqual([4, 12, 20]);
  });

  it('records edits separately again afterwards, also when the edit failed', () => {
    const { asOneUndoStep, updateArrangementClip } = useArrangementStore.getState();
    expect(() => asOneUndoStep(() => { throw new Error('x'); })).toThrow('x');
    updateArrangementClip('c0', { startTime: 1 });
    updateArrangementClip('c1', { startTime: 9 });
    expect(useArrangementStore.getState().history.past).toHaveLength(2);
  });
});

describe('what the Space bar plays', () => {
  const front = (...stack) => usePanelsStore.setState((s) => ({
    panelStack: stack,
    panels: Object.fromEntries(Object.entries(s.panels).map(([id, p]) => [id, { ...p, isOpen: stack.includes(id), isMinimized: false }])),
  }));
  const press = async () => {
    await usePlaybackStore.getState().matchModeToWindow();
    return usePlaybackStore.getState().playbackMode;
  };
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    usePlaybackStore.setState({ playbackMode: 'pattern', isPlaying: false, _songByWindow: false, _patternByHand: false });
  });

  it('is the song in the arrangement and the pattern again in the piano roll', async () => {
    front('channel-rack', 'arrangement-v2');
    expect(await press()).toBe('song');
    front('arrangement-v2', 'piano-roll');
    expect(await press()).toBe('pattern');
  });

  it('does not change because of the mixer', async () => {
    front('arrangement-v2', 'mixer');
    expect(await press()).toBe('song');
    front('mixer');
    expect(await press()).toBe('song');
  });

  it('is what the user picked by hand', async () => {
    front('arrangement-v2');
    await usePlaybackStore.getState().setPlaybackMode('pattern');
    expect(await press()).toBe('pattern');
    await usePlaybackStore.getState().setPlaybackMode('song');
    front('arrangement-v2', 'piano-roll');
    expect(await press()).toBe('song');
  });
});

describe('a click on a timeline', () => {
  const click = async (state, panel = 'arrangement-v2', seek = 'seekSong') => {
    const _controller = { jumpToStep: vi.fn() };
    usePanelsStore.setState((s) => ({ panelStack: [panel], panels: { ...s.panels, [panel]: { ...s.panels[panel], isOpen: true, isMinimized: false } } }));
    usePlaybackStore.setState({ isPlaying: false, _songByWindow: false, _patternByHand: false, _controller, _applyPlaybackMode: async (playbackMode) => usePlaybackStore.setState({ playbackMode }), ...state });
    await usePlaybackStore.getState()[seek](32);
    return _controller.jumpToStep.mock.calls.map(([step]) => step);
  };
  const { _applyPlaybackMode } = usePlaybackStore.getState();
  afterEach(() => usePlaybackStore.setState({ _controller: null, _applyPlaybackMode, isPlaying: false, playbackMode: 'pattern' }));

  it('leaves a playing pattern where it is', async () => {
    expect(await click({ playbackMode: 'pattern', isPlaying: true })).toEqual([]);
    expect(usePlaybackStore.getState().playbackMode).toBe('pattern');
  });

  it('does not move the start of a pattern chosen by hand', async () => {
    expect(await click({ playbackMode: 'pattern', _patternByHand: true })).toEqual([]);
  });

  it('moves the song, playing or not', async () => {
    expect(await click({ playbackMode: 'song', isPlaying: true })).toEqual([32]);
    expect(await click({ playbackMode: 'song' })).toEqual([32]);
    expect(await click({ playbackMode: 'pattern' })).toEqual([32]); // stopped: the arrangement brings its song
  });

  it('keeps a paused or playing song in song mode for the ruler of a sounding clip', async () => {
    for (const isPlaying of [false, true]) {
      expect(await click({ playbackMode: 'song', isPlaying, _songByWindow: true }, 'piano-roll', 'seekSongClip')).toEqual([32]);
      expect(usePlaybackStore.getState().playbackMode).toBe('song');
    }
  });

  it('of the piano roll moves the pattern and leaves a playing song alone', async () => {
    const roll = (state) => click(state, 'piano-roll', 'seekPattern');
    expect(await roll({ playbackMode: 'song', isPlaying: true })).toEqual([]);
    expect(await roll({ playbackMode: 'pattern', isPlaying: true })).toEqual([32]);
    expect(await roll({ playbackMode: 'pattern' })).toEqual([32]);
    expect(await roll({ playbackMode: 'song', _songByWindow: true })).toEqual([32]); // stopped: the roll brings its pattern
  });
});

it('spaces bar numbers out when the whole song is on screen', () => {
  expect(barStepFor(48, 30)).toBe(1);
  expect(barStepFor(2.6, 30)).toBe(4);
  expect(barStepFor(0, 30)).toBeLessThanOrEqual(1024);
});
