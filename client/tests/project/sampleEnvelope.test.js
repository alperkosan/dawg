import { beforeEach, expect, it } from 'vitest';
import { readPatch } from '@/lib/audio/synth/synthPatch';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

beforeEach(() => {
  useInstrumentsStore.setState({ instruments: [] });
  useMixerStore.setState({ mixerTracks: [{ id: 't', name: 't', type: 'track', insertEffects: [], sends: [] }] });
});

const opened = async (data) => {
  await ProjectSerializer.deserializeInstruments([{ id: 'a', name: 'Kick', type: 'sample', url: '/kick.wav', mixerTrackId: 't', ...data }]);
  return useInstrumentsStore.getState().instruments[0].envelopeEnabled;
};

it('keeps the envelope an older project was heard with, and believes the switch once there was one', async () => {
  expect(await opened({ attack: 200 })).toBe(true);
  useInstrumentsStore.setState({ instruments: [] });
  expect(await opened({ envelopeEnabled: false, release: 400 })).toBe(true); // set in the sample editor, which had no switch
  useInstrumentsStore.setState({ instruments: [] });
  expect(await opened({})).toBe(false);
  useInstrumentsStore.setState({ instruments: [] });
  expect(await opened(readPatch('sample', { gain: 0.9 }))).toBe(false); // any dial of the window wrote the whole patch
  useInstrumentsStore.setState({ instruments: [] });
  expect(await opened({ attack: 200, multiSamples: [{ url: '/c.wav', midiNote: 60 }] })).toBe(false);
});
