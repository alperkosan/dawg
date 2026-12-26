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

const [grand, chapel] = LAYERED_PRESETS;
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

it('says nothing about a back in a project that has none, also after its window was used', async () => {
  const { back, ...plain } = layeredInstrument(grand); // eslint-disable-line no-unused-vars
  useInstrumentsStore.getState().handleAddNewInstrument({ ...plain, ...readPatch('sample', plain), mixerTrackId: 't' });
  expect('back' in (await saveAndOpen())).toBe(false);
  expect(pickPatch('sample', { back: null, gain: 1 })).toEqual({ gain: 1 });
});

it('is found among the sounds of its own recordings, and can be kept as a sound of the user', () => {
  const { multiSamples } = grand;
  expect(listPresets('sample').factory).toEqual([]);
  expect(listPresets('sample', false, multiSamples).factory.map((p) => p.name)).toEqual([grand.name, chapel.name]);
  savePreset('sample', 'Mine', readPatch('sample', layeredInstrument(chapel)));
  expect(presetPatch('sample', listPresets('sample').user[0]).back).toEqual(chapel.patch.back);
});

it('is drawn as the instrument in front, and says that it is layered', () => {
  const kinds = LAYERED_PRESETS.map((p) => instrumentKind(layeredInstrument(p)));
  expect(kinds).toEqual(['piano', 'keys', 'keys', 'keys', 'guitar', 'guitar', 'guitar', 'mallet', 'mallet', 'sub']);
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
