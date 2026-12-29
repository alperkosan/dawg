import { act, cleanup, renderHook } from '@testing-library/react';
import '@/config/pluginConfig'; // first: the effects and the kit import each other
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LAYERED_PRESETS, layeredInstrument } from '@/config/layeredPresets';
import { engineName, instrumentKind } from '@/config/instrumentNames';
import { useInstrument } from '@/features/instrument_editor/panel/useInstrument';
import { LayeredInstrument } from '@/lib/audio/instruments/layer/LayeredInstrument';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { pickPatch, readPatch } from '@/lib/audio/synth/synthPatch';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { NativeAudioEngineFacade } from '@/lib/core/NativeAudioEngineFacade';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { listPresets, presetPatch, savePreset } from '@/services/instrumentPresets';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { fakeContext } from '../audio/fakeAudio';

const [grand, chapel, marble] = LAYERED_PRESETS;
const stored = () => useInstrumentsStore.getState().instruments[0];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // no offline audio here: the synth stays live
  localStorage.clear();
  useInstrumentsStore.setState({ instruments: [] });
  useMixerStore.setState({ mixerTracks: [{ id: 't', name: 't', type: 'track', insertEffects: [], sends: [] }] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  AudioEngineGlobal.set?.(null);
});

const saveAndOpen = async () => {
  const saved = JSON.parse(JSON.stringify(ProjectSerializer.serializeInstruments(useInstrumentsStore.getState())));
  useInstrumentsStore.setState({ instruments: [] });
  await ProjectSerializer.deserializeInstruments(saved);
  return saved[0];
};

it('takes one channel, and comes back from a project exactly as it was', async () => {
  useInstrumentsStore.getState().handleAddNewInstrument({ ...layeredInstrument(grand), mixerTrackId: 't' });
  expect(useInstrumentsStore.getState().instruments).toHaveLength(1);
  const { back, decay, sustain } = stored();
  await saveAndOpen();
  expect(stored()).toMatchObject({ back, decay, sustain, presetId: 'factory:midnight-grand' });
  expect(back).toEqual(grand.patch.back);
});

it('brings a recording behind back from a project too, and says nowhere else which recordings are in front', async () => {
  useInstrumentsStore.getState().handleAddNewInstrument({ ...layeredInstrument(marble), mixerTrackId: 't' });
  const saved = await saveAndOpen();
  expect(stored().back).toEqual(marble.patch.back);
  expect(saved.back).toMatchObject({ recording: 'choir-oh' });
  expect('recording' in saved).toBe(false);
});

it('says nothing about a back in a project that has none, also after its window was used', async () => {
  const { back, ...plain } = layeredInstrument(grand); // eslint-disable-line no-unused-vars
  useInstrumentsStore.getState().handleAddNewInstrument({ ...plain, ...readPatch('sample', plain), mixerTrackId: 't' });
  expect('back' in (await saveAndOpen())).toBe(false);
  expect(pickPatch('sample', { back: null, gain: 1 })).toEqual({ gain: 1 });
});

it('is found among the sounds of its own recordings, and can be kept as a sound of the user', () => {
  const { multiSamples } = grand;
  expect(listPresets('sample').factory).toEqual([]);
  expect(listPresets('sample', false, multiSamples).factory.map((p) => p.name)).toEqual(LAYERED_PRESETS.filter((p) => p.front === grand.front).map((p) => p.name));
  savePreset('sample', 'Mine', readPatch('sample', layeredInstrument(chapel)));
  expect(presetPatch('sample', listPresets('sample', false, multiSamples).user[0]).back).toEqual(chapel.patch.back);
});

const DRAWN = {
  'balkan-choir': 'voice', 'balkan-drone': 'voice', 'dark-male-choir': 'voice', 'choir-mm': 'voice', 'choir-stab': 'voice', 'reverse-choir': 'voice',
  'string-section': 'strings', 'grit-strings': 'strings', 'ice-strings': 'strings', 'reed-flute': 'flute', 'tine-piano': 'piano', 'noir-horns': 'brass',
  'vocal-chop': 'voice', 'spiccato-strings': 'strings',
  'concert-grand-piano': 'piano', 'rhodes-mk1': 'keys', wurlitzer: 'keys', 'spanish-guitar': 'guitar', 'electric-guitar': 'guitar', 'distorted-guitar': 'guitar',
  vibraphone: 'mallet', 'upright-bass': 'sub', 'finger-bass': 'sub', 'choir-ah': 'voice', 'choir-oh': 'voice', flute: 'flute', 'alto-flute': 'flute', cello: 'strings', 'studio-strings': 'strings',
};
it('is drawn as the instrument in front, and says that it is layered', () => {
  for (const preset of LAYERED_PRESETS) expect([preset.name, instrumentKind(layeredInstrument(preset))]).toEqual([preset.name, preset === chapel ? 'keys' : DRAWN[preset.front]]); // its own name comes first
  expect(engineName(layeredInstrument(grand))).toBe('Layered');
});

it('can be undone, redone, compared and taken away, in the project and in what is heard', async () => {
  vi.useFakeTimers();
  const { back, ...plain } = layeredInstrument(grand);
  useInstrumentsStore.getState().handleAddNewInstrument({ ...plain, id: 'k', mixerTrackId: 't', decay: 0, sustain: 100 });
  const running = new MultiSampleInstrument(stored(), fakeContext(1), new Map());
  await running.initialize();
  const engine = { instruments: new Map([['k', running]]) };
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  const { result, rerender } = renderHook(({ instrument }) => useInstrument(instrument, {}), { initialProps: { instrument: stored() } });
  const settle = () => { act(() => vi.advanceTimersByTime(1000)); rerender({ instrument: stored() }); };

  act(() => result.current.set({ back, decay: 680, sustain: 88.8 }));
  settle();
  expect(engine.instruments.get('k')).toBeInstanceOf(LayeredInstrument);
  expect(stored()).toMatchObject({ back, decay: 680 });

  act(() => result.current.undo());
  settle();
  expect(engine.instruments.get('k')).toBe(running);
  expect(stored()).toMatchObject({ back: null, decay: 0, sustain: 100 });

  act(() => result.current.redo());
  settle();
  expect(engine.instruments.get('k')).toBeInstanceOf(LayeredInstrument);
  expect(stored().back).toEqual(back);

  act(() => result.current.copySlot());
  act(() => result.current.set({ ...back.front, back: null }));
  settle();
  act(() => result.current.compare('B'));
  settle();
  expect(stored().back).toEqual(back);
  vi.useRealTimers();
});

it('follows a change of the store in the running engine', async () => {
  const { back, ...plain } = layeredInstrument(grand);
  const running = new MultiSampleInstrument(plain, fakeContext(1), new Map());
  await running.initialize();
  const engine = { instruments: new Map([['k', running]]) };
  const update = (params) => NativeAudioEngineFacade.prototype.updateInstrumentParameters.call(engine, 'k', params);
  update({ back });
  expect(engine.instruments.get('k')).toBeInstanceOf(LayeredInstrument);
  update({ gain: 0.5 });
  expect(running.data.gain).toBe(0.5);
  update({ back: null });
  expect(engine.instruments.get('k')).toBe(running);
});
