import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { barStepFor } from '@/features/arrangement_v2/renderers/gridRenderer';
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

it('spaces bar numbers out when the whole song is on screen', () => {
  expect(barStepFor(48, 30)).toBe(1);
  expect(barStepFor(2.6, 30)).toBe(4);
  expect(barStepFor(0, 30)).toBeLessThanOrEqual(1024);
});
