import { describe, it, expect, beforeEach, vi } from 'vitest';

const openStudio = async () => {
  vi.resetModules();
  return (await import('../../src/store/usePlaybackStore')).usePlaybackStore;
};

describe('settings of the studio', () => {
  beforeEach(() => localStorage.clear());

  it('are off the first time', async () => {
    const { keyboardPianoMode, followPlayheadMode } = (await openStudio()).getState();
    expect([keyboardPianoMode, followPlayheadMode]).toEqual([false, 'OFF']);
  });

  it('are as they were left when the studio opens again', async () => {
    const before = await openStudio();
    before.getState().setKeyboardPianoMode(true);
    before.getState().setFollowPlayheadMode('PAGE');
    const { keyboardPianoMode, followPlayheadMode } = (await openStudio()).getState();
    expect([keyboardPianoMode, followPlayheadMode]).toEqual([true, 'PAGE']);
  });

  it('ignore a stored value they do not know', async () => {
    localStorage.setItem('dawg-studio-settings', '{"followPlayheadMode":"SIDEWAYS"');
    expect((await openStudio()).getState().followPlayheadMode).toBe('OFF');
    localStorage.setItem('dawg-studio-settings', '{"followPlayheadMode":"SIDEWAYS"}');
    expect((await openStudio()).getState().followPlayheadMode).toBe('OFF');
  });
});
