import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useArrangementStore } from '@/store/useArrangementStore';
import { memory, put, step } from '@/lib/audio/effects/transient/steps';
import { ENGINE, upgrade } from '@/lib/audio/effects/delay/rules';
import { pluginRegistry } from '@/config/pluginConfig';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePlugin } from '@/components/plugins/kit/usePlugin';
import { EffectService } from '@/lib/services/EffectService';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';

const initial = useMixerStore.getState();
const save = () => JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState().mixer));

afterEach(() => {
  useMixerStore.setState(initial);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps sparse Reverb recordings on engine 0, starts on engine 1 and saves chosen notes', async () => {
  const type = 'ModernReverb', only = { notes: [{ patternId: 'p', instrumentId: 'kit', noteId: 'snare' }] };
  const settings = { engine: 1, direct: 0, wet: 1, distance: 0.73, duck: 0.3, only };
  await ProjectSerializer.deserializeMixer({ tracks: [{ id: 't', type: 'track', insertEffects: [
    { type, id: 'room', parameters: { wet: 0.9 } }, { type, id: 'pick', settings },
  ] }] });
  await ProjectSerializer.deserializeMixer(save());
  const [old, chosen] = save().tracks.find((t) => t.id === 't').insertEffects;
  expect(old.settings).toMatchObject({ wet: 0.9, engine: 0 });
  expect(chosen.settings).toMatchObject(settings);
  expect(pluginRegistry[type].defaultSettings).toMatchObject({ engine: 1, wet: 0.42, distance: 0.35, duck: 0.24 });
});

it('starts a new Reverb on a parallel return with the original turned off', () => {
  vi.spyOn(EffectService, 'addEffect').mockResolvedValue('room-fx');
  useMixerStore.setState({ mixerTracks: [
    { id: 'source', sends: [{ busId: 'return', level: 0.5 }], insertEffects: [] },
    { id: 'return', type: 'bus', insertEffects: [] },
  ] });
  useMixerStore.getState().handleMixerEffectAdd('return', 'ModernReverb');
  const [fx] = useMixerStore.getState().mixerTracks[1].insertEffects;
  expect(fx.settings).toMatchObject({ engine: 1, wet: 1, direct: 0 });
});

it('fills in the original values when adding a partial engine 0 setting', () => {
  vi.spyOn(EffectService, 'addEffect').mockResolvedValue('old-fx');
  useMixerStore.setState({ mixerTracks: [{ id: 'original', type: 'track', insertEffects: [] }] });
  useMixerStore.getState().handleMixerEffectAdd('original', 'ModernReverb', { engine: 0, width: 0.7 });
  const [fx] = useMixerStore.getState().mixerTracks[0].insertEffects;
  expect(fx.settings).toMatchObject({ engine: 0, width: 0.7, wet: 0.25, decay: 1.9, size: 0.6 });
});

it('keeps old Delay timing and engine, and saves a note choice and character through a round trip', async () => {
  const type = 'ModernDelay', only = { notes: [{ patternId: 'p', instrumentId: 'keys', noteId: 'a' }] };
  const settings = { engine: 1, direct: 0, wet: 0.78, timing: 1, delayModel: 4, duck: 0.5, lowCut: 180, only };
  await ProjectSerializer.deserializeMixer({ tracks: [{ id: 't', type: 'track', insertEffects: [
    { type, id: 'old', parameters: { wet: 0.4 } }, { type, id: 'chosen', settings },
  ] }] });
  const first = save();
  await ProjectSerializer.deserializeMixer(first);
  const [old, chosen] = save().tracks.find((t) => t.id === 't').insertEffects;
  expect(old.settings).toMatchObject({ wet: 0.4, timing: 0, engine: 0, lowCut: 0, duck: 0 });
  expect(chosen.settings).toMatchObject(settings);
  expect(pluginRegistry[type].defaultSettings.engine).toBe(1);
});

it('restores a sparse legacy Delay exactly after a single upgrade', async () => {
  const at = ['master', 'legacy'];
  await ProjectSerializer.deserializeMixer({ master: { id: 'master', type: 'master', insertEffects: [
    { id: at[1], type: 'ModernDelay', settings: { wet: 1, timeLeft: 0.34, timeRight: 0.55, feedbackRight: 0.43 } },
  ] } });
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  const old = memory(at);
  put(at, upgrade({ ...ENGINE, ...old.settings }));
  const command = step(at, old, ENGINE);
  expect(memory(at).settings).toMatchObject({ engine: 1, direct: 0, wet: 1 });
  command.undo();
  expect(memory(at)).toEqual(old);
});

it('copies selected echo keys when duplicating a pattern', async () => {
  const note = { patternId: 'p', instrumentId: 'i', noteId: 'n' };
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  useMixerStore.setState({ mixerTracks: [{ id: 't', insertEffects: [
    { type: 'ModernDelay', id: 'delay', settings: { engine: 1, only: { notes: [note] } } },
  ] }] });
  const state = useArrangementStore.getState();
  try {
    useArrangementStore.setState({ patterns: { p: { id: 'p', name: 'One', data: { i: [{ id: 'n', time: 0 }] } } } });
    const id = state.duplicatePattern('p');
    await vi.waitFor(() => expect(memory(['t', 'delay']).settings.only.notes).toEqual([note, { ...note, patternId: id }]));
  } finally { useArrangementStore.setState(state); }
});

describe.each([
  ['ModernDelay', 'timing'], ['Imager', 'split'], ['TidalFilter', 'sweep'],
  ['VortexPhaser', 'blend'], ['VortexPhaser', 'steady'], ['StardustChorus', 'steady'], ['BassEnhancer808', 'steady'], ['Saturator', 'steady'], ['ArcadeCrusher', 'steady'], ['PitchShifter', 'steady'], ['OrbitPanner', 'bass'], ['ArcadeCrusher', 'level'],
  ['PitchShifter', 'timing'], ['HalfTime', 'timing'], ['RhythmFX', 'timing']
])('%s project mode', (type, key) => {
  const definition = pluginRegistry[type];
  const track = (id, kind, settings = {}) => ({ id, type: kind, insertEffects: [{ id: 'fx', type, settings }] });
  const mode = id => useMixerStore.getState().mixerTracks.find(t => t.id === id).insertEffects[0].settings[key];

  it('marks only missing values on load and preserves explicit modes through save, load and save', async () => {
    await ProjectSerializer.deserializeMixer({
      tracks: [track('old', 'track'), track('bus', 'bus', { [key]: 1 })],
      master: track('master', 'master', { [key]: 0 }),
      send_channels: [{ id: 'aux', type: 'bus', insertEffects: [{ effectType: type, parameters: { wet: 0.25 } }] }]
    });
    expect(['old', 'bus', 'master', 'aux'].map(mode)).toEqual([0, 1, 0, 0]);
    const first = save();
    await ProjectSerializer.deserializeMixer(first);
    expect(save()).toEqual(first);
    expect(['old', 'bus', 'master', 'aux'].map(mode)).toEqual([0, 1, 0, 0]);

    useMixerStore.setState({ mixerTracks: [track('new', 'track')], sendChannels: [] });
    expect(save().tracks[0].insertEffects[0].settings[key]).toBe(1);
    expect(definition.defaultSettings[key]).toBe(1);
    for (const preset of definition.presets) expect(preset.settings[key]).toBe(1);
  });

  it('starts new mixer and kit inserts in the current mode', () => {
    vi.spyOn(EffectService, 'addEffect').mockResolvedValue('kit-fx');
    useMixerStore.setState({ mixerTracks: [{ id: 'kit', type: 'track', insertEffects: [] }], sendChannels: [] });
    useMixerStore.getState().handleMixerEffectAdd('kit', type, { wet: 0.4 });
    expect(mode('kit')).toBe(1);
    if (type === 'ModernDelay') {
      const template = ProjectSerializer.createEmptyProjectTemplate();
      const starter = template.mixer.tracks.flatMap(t => t.insertEffects).find(f => f.type === type);
      expect(starter.settings.timing).toBe(1);
    }
  });

  it('switches old inserts on preset and Reset, and restores them on undo', async () => {
    await ProjectSerializer.deserializeMixer({ master: track('master', 'master') });
    vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => {
      const effect = useMixerStore(s => s.mixerTracks[0].insertEffects[0]);
      return usePlugin({ trackId: 'master', effect, definition });
    });
    expect(result.current.v[key]).toBe(0);
    act(() => result.current.loadPreset(definition.presets[0]));
    expect(mode('master')).toBe(1);
    act(() => result.current.undo());
    expect(mode('master')).toBe(0);
    act(() => result.current.reset());
    expect(mode('master')).toBe(1);
    unmount();
  });

  it('handles sample editor chains and forwards both modes live and offline', async () => {
    const add = vi.spyOn(useInstrumentsStore.getState(), 'handleAddNewInstrument').mockImplementation(() => {});
    const inst = { id: 's', type: 'sample', effectChain: [{ type: type.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase(), parameters: {} }] };
    const saved = ProjectSerializer.serializeInstruments({ instruments: [inst] }, { samples: [] });
    ProjectSerializer.deserializeInstruments([inst]);
    ProjectSerializer.deserializeInstruments(saved);
    expect(add.mock.calls.map(([data]) => data.effectChain[0].parameters[key])).toEqual([0, 1]);
    const setValueAtTime = vi.fn();
    vi.stubGlobal('AudioWorkletNode', class {
      parameters = new Map([[key, { setValueAtTime }]]);
      connect() {}
    });
    const context = { audioWorklet: { addModule: vi.fn().mockResolvedValue() }, currentTime: 0, createGain: () => ({ connect() {} }) };
    for (const value of [0, 1]) {
      const settings = { [key]: value };
      await effectRegistry.createEffectNode(type, context, settings);
      EffectFactory.deserialize({ type, settings }, context);
    }
    expect(setValueAtTime.mock.calls.map(([v]) => v)).toEqual([0, 0, 1, 1]);
  });
});
