import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { pluginRegistry } from '@/config/pluginConfig';
import { DRUM_KITS } from '@/config/drumKits';
import { usePlugin } from '@/components/plugins/kit/usePlugin';
import { apiClient } from '@/services/api';
import { projectService } from '@/services/projectService';
import { EffectService } from '@/lib/services/EffectService';

const mixer = useMixerStore.getState;
const initial = mixer();
const save = () => JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState().mixer));
const modes = () => Object.fromEntries(mixer().mixerTracks.map(t => [t.id, t.insertEffects[0]?.settings.makeup]));

afterEach(() => {
  useMixerStore.setState(initial);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(['Saturator', 'Compressor'])('%s makeup', effectType => {
  const effect = (settings = {}) => ({ id: 'fx', type: effectType, settings });
  const track = (id, type, settings) => ({ id, type, insertEffects: [effect(settings)] });

  it('assigns old songs a mode before the mixer publishes inserts and preserves it through local snapshots', async () => {
    const song = {
      tracks: [
        track('keys', 'track', effectType === 'Saturator' ? { drive: 0.3 } : { autoMakeup: 1 }),
        track('bus', 'bus'),
        track('new', 'track', { makeup: 1 })
      ],
      master: track('master', 'master'),
      send_channels: [{ id: 'send', type: 'bus', insertEffects: [{ id: 'fx', effectType, parameters: { wet: 0.6 } }] }],
    };
    const seen = [];
    const unsubscribe = useMixerStore.subscribe(state => {
      for (const t of state.mixerTracks) for (const fx of t.insertEffects) seen.push(fx.settings.makeup);
    });
    vi.spyOn(apiClient, 'getProject').mockResolvedValue({ project: { projectData: JSON.stringify({ mixer: song }) } });
    vi.spyOn(ProjectSerializer, '_hydrateProjectAudioAssets').mockResolvedValue();
    await projectService.loadProject('old');
    unsubscribe();
    expect(seen).not.toContain(undefined);
    expect(modes()).toEqual({ keys: 0, bus: 0, master: 0, send: 0, new: 1 });
    const first = save();
    expect(first.send_channels[0].insertEffects[0]).toEqual({ id: 'fx', effectType, type: effectType, settings: { wet: 0.6, makeup: 0, ...(effectType === 'Saturator' && { steady: 0 }) } });
    expect(first.tracks[0].insertEffects[0].settings).toEqual(effectType === 'Saturator'
      ? { distortion: 0.3, makeup: 0, steady: 0 } : { autoMakeup: 1, makeup: 0 });
    await ProjectSerializer.deserializeMixer(first);
    expect(save()).toEqual(first);
    expect(modes().new).toBe(1);
  });

  it('keeps a legacy window on running match until preset or reset, including undo and redo', async () => {
    await ProjectSerializer.deserializeMixer({ master: track('master', 'master') });
    vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
    const definition = pluginRegistry[effectType];
    const { result, unmount } = renderHook(() => {
      const effect = useMixerStore(s => s.mixerTracks[0].insertEffects[0]);
      return usePlugin({ trackId: 'master', effect, definition });
    });
    expect(result.current.v.makeup).toBe(0);
    act(() => result.current.loadPreset(definition.presets[0]));
    expect(modes().master).toBe(1);
    act(() => result.current.undo());
    expect(modes().master).toBe(0);
    act(() => result.current.redo());
    expect(modes().master).toBe(1);
    act(() => result.current.undo());
    act(() => result.current.reset());
    unmount();
    expect(modes().master).toBe(1);
  });

  it('creates fixed inserts in the starter, kits and new projects, including a save before opening any window', async () => {
    const template = ProjectSerializer.createEmptyProjectTemplate();
    const inserts = template.mixer.tracks.flatMap(t => t.insertEffects).filter(f => f.type === effectType);
    expect(inserts.length).toBeGreaterThan(0);
    expect(inserts.every(f => f.settings.makeup === 1)).toBe(true);
    const kit = DRUM_KITS.flatMap(k => k.effects).find(([type]) => type === effectType);
    vi.spyOn(EffectService, 'addEffect').mockResolvedValue('kit-fx');
    useMixerStore.setState({ sendChannels: [], mixerTracks: [{ id: 'kit', type: 'track', insertEffects: [] }, track('bus', 'bus')] });
    mixer().handleMixerEffectAdd('kit', ...kit);
    expect(modes().kit).toBe(1);
    const first = save();
    await ProjectSerializer.deserializeMixer(first);
    expect(modes()).toMatchObject({ kit: 1, bus: 1 });
    expect(save().tracks.map(t => t.insertEffects[0]?.settings.makeup)).toEqual(first.tracks.map(t => t.insertEffects[0]?.settings.makeup));
  });

  it('keeps the sample editor parameter bag hidden and distinguishes a newly saved chain from an old one', () => {
    const add = vi.spyOn(useInstrumentsStore.getState(), 'handleAddNewInstrument').mockImplementation(() => {});
    const inst = { id: 'sampler', type: 'sample', effectChain: [{ type: effectType.toLowerCase(), parameters: {} }] };
    const saved = ProjectSerializer.serializeInstruments({ instruments: [inst] }, { samples: [] });
    ProjectSerializer.deserializeInstruments([inst]);
    ProjectSerializer.deserializeInstruments(saved);
    expect(add.mock.calls.map(([data]) => data.effectChain[0].parameters.makeup)).toEqual([0, 1]);
  });

  it.each([0, 1])('sets makeup %i on both live and offline worklet nodes', async makeup => {
    const setValueAtTime = vi.fn();
    vi.stubGlobal('AudioWorkletNode', class {
      parameters = new Map([['makeup', { setValueAtTime }]]);
      connect() {}
    });
    const context = { audioWorklet: { addModule: vi.fn().mockResolvedValue() }, currentTime: 0, createGain: () => ({ connect() {} }) };
    await effectRegistry.createEffectNode(effectType, context, { makeup });
    EffectFactory.deserialize(effect({ makeup }), context);
    expect(setValueAtTime.mock.calls).toEqual([[makeup, 0], [makeup, 0]]);
  });
});
