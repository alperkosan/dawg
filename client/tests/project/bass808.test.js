import { beforeEach, expect, it } from 'vitest';
import { isBass808 } from '@/config/instrumentNames';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

beforeEach(() => {
  useInstrumentsStore.setState({ instruments: [] });
  useMixerStore.setState({ mixerTracks: [{ id: 't', name: 't', type: 'track', insertEffects: [], sends: [] }] });
});
const first = () => useInstrumentsStore.getState().instruments[0];

it('knows an 808 that plays the bass from the drums of the same machine', () => {
  for (const name of ['808.wav', '[808] 704AK.wav', 'ProdScope - Bodega - 808.wav']) expect(isBass808({ name }), name).toBe(true);
  for (const name of ['808 Kick', 'TR808_hat_02.wav', '808 Clap', '808 Cowbell', 'Bass O.wav']) expect(isBass808({ name }), name).toBe(false);
  expect(isBass808({ name: 'Sub 808', type: 'zenith' })).toBe(false);
});

it('lets a new 808 cut itself, unless it was told otherwise', () => {
  const add = (more) => { useInstrumentsStore.setState({ instruments: [] }); useInstrumentsStore.getState().handleAddNewInstrument({ name: '808.wav', url: '/808.wav', mixerTrackId: 't', ...more }); return first().cutItself; };
  expect(add({})).toBe(true);
  expect(add({ cutItself: false })).toBe(false);
  expect(add({ name: 'Snare.wav' })).toBe(false);
});

it('opens an old project as it was heard', async () => {
  await ProjectSerializer.deserializeInstruments([{ id: 'a', name: '808', type: 'sample', url: '/808.wav', mixerTrackId: 't' }]);
  expect(first().cutItself).toBe(false);
});
