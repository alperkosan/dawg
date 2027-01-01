import { afterEach, expect, it, vi } from 'vitest';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { channelStrip } from '@/lib/audio/channelStrip';
import { faderGain } from '@/lib/utils/levelScale';
import { useMixerStore } from '@/store/useMixerStore';

afterEach(() => vi.restoreAllMocks());

// The fader shows -∞ there. Files and automation were silent, the studio played on at -60 dB
it('a fader at the bottom is silence: in a file, when it is moved there and when a project opens', async () => {
  const insert = { setGain: vi.fn(), setPan: vi.fn(), effects: new Map(), sends: new Map() };
  const setMasterVolume = vi.fn();
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ mixerInserts: new Map([['a', insert]]), setMasterVolume });
  const before = useMixerStore.getState().mixerTracks;
  useMixerStore.setState({ mixerTracks: [{ id: 'a', name: 'a', volume: 0, pan: 0, insertEffects: [], sends: [] }] });
  useMixerStore.getState().handleMixerParamChange('a', 'volume', -60);
  useMixerStore.getState().handleMixerParamChange('master', 'volume', -60);
  expect(insert.setGain).toHaveBeenLastCalledWith(0);
  expect(setMasterVolume).toHaveBeenLastCalledWith(0);
  insert.setGain.mockClear();
  await EngineStateSyncService.getInstance()._runSyncMixerTracks();
  expect(insert.setGain).toHaveBeenLastCalledWith(0);
  expect(channelStrip(null, useMixerStore.getState().mixerTracks[0]).gain).toBe(0);
  useMixerStore.setState({ mixerTracks: before });
});

it('and every other place on it is what it says', () => {
  expect(faderGain(0)).toBe(1);
  expect(faderGain(-6)).toBeCloseTo(0.5012, 4);
  expect(faderGain(-59)).toBeCloseTo(10 ** (-59 / 20), 8);
});
