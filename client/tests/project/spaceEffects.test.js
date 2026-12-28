import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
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

it('keeps old Delay timing and engine, and saves a note choice and character through a round trip', async () => {
  const type = 'ModernDelay', only = { notes: [{ patternId: 'p', instrumentId: 'keys', noteId: 'a' }] };
  const settings = { engine: 1, timing: 1, delayModel: 4, duck: 0.5, lowCut: 180, only };
  await ProjectSerializer.deserializeMixer({ tracks: [{ id: 't', type: 'track', insertEffects: [
    { type, id: 'old', parameters: { wet: 0.4 } }, { type, id: 'chosen', settings },
  ] }] });
  const first = save();
  await ProjectSerializer.deserializeMixer(first);
  const [old, chosen] = save().tracks.find((t) => t.id === 't').insertEffects;
  expect(old.settings).toMatchObject({ wet: 0.4, timing: 0, engine: 0, lowCut: 0, duck: 0 });
  expect(chosen.settings).toMatchObject(settings);
  expect(pluginRegistry[type].defaultSettings.engine ?? 0).toBe(0);
});

describe.each([
  ['ModernDelay', 'timing'], ['Imager', 'split'], ['TidalFilter', 'sweep'],
  ['VortexPhaser', 'blend'], ['OrbitPanner', 'bass'], ['ArcadeCrusher', 'level'],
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
