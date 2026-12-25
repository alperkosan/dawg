import { afterEach, expect, it, vi } from 'vitest';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { useMixerStore } from '@/store/useMixerStore';

afterEach(() => vi.restoreAllMocks());

it('gives a channel its level and pan even when an instrument opened it first', async () => {
  const insert = () => ({ setGain: vi.fn(), setPan: vi.fn(), effects: new Map(), sends: new Map() });
  const opened = insert();
  const mixerInserts = new Map([['track-1', opened]]);
  const engine = { mixerInserts, createMixerInsert: (id) => { mixerInserts.set(id, insert()); return mixerInserts.get(id); } };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  const before = useMixerStore.getState().mixerTracks;
  useMixerStore.setState({ mixerTracks: [
    { id: 'track-1', name: 'Kick', volume: -20, pan: 0.5, insertEffects: [], sends: [] },
    { id: 'track-2', name: 'Snare', volume: -6, pan: 0, insertEffects: [], sends: [] },
  ] });
  await EngineStateSyncService.getInstance()._runSyncMixerTracks();
  useMixerStore.setState({ mixerTracks: before });
  expect(opened.setGain).toHaveBeenCalledTimes(1);
  expect(opened.setGain.mock.calls[0][0]).toBeCloseTo(0.1, 5);
  expect(opened.setPan).toHaveBeenCalledWith(0.5);
  expect(mixerInserts.get('track-2').setGain.mock.calls[0][0]).toBeCloseTo(0.501, 3);
});
