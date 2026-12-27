import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { pluginRegistry } from '@/config/pluginConfig';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlugin } from '@/components/plugins/kit/usePlugin';
import { EffectService } from '@/lib/services/EffectService';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { olderSettings } from '@/lib/audio/effects/olderSettings';

const initial = useMixerStore.getState();
const definition = pluginRegistry.Limiter;
const AS_BEFORE = { hold: 0, attack: 0.1, release: 100, lookahead: 5 };
const track = (id, type, settings) => ({ id, type, insertEffects: [{ id: 'fx', type: 'Limiter', settings }] });
const settingsOf = (id) => useMixerStore.getState().mixerTracks.find((t) => t.id === id).insertEffects[0].settings;

afterEach(() => {
  useMixerStore.setState(initial);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('fills what an older project leaves out with what it was, and keeps the rest through save and load', async () => {
  await ProjectSerializer.deserializeMixer({
    tracks: [track('bare', 'track', {}), track('set', 'track', { attack: 0.3, release: 250, lookahead: 8, gain: 4 }), track('new', 'track', { ...definition.defaultSettings })],
    master: track('master', 'master', { ceiling: -0.3, hold: 20 }),
    send_channels: [{ id: 'aux', type: 'bus', insertEffects: [{ effectType: 'Limiter', parameters: { gain: 2 } }] }],
  });
  expect(settingsOf('aux')).toMatchObject({ ...AS_BEFORE, gain: 2 });
  expect(settingsOf('bare')).toMatchObject(AS_BEFORE);
  expect(settingsOf('set')).toMatchObject({ hold: 0, attack: 0.3, release: 250, lookahead: 8, gain: 4 });
  expect(settingsOf('new')).toEqual(definition.defaultSettings);
  expect(settingsOf('master')).toMatchObject({ ...AS_BEFORE, hold: 20, ceiling: -0.3 });
  const saved = JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState().mixer));
  await ProjectSerializer.deserializeMixer(saved);
  expect(JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState().mixer))).toEqual(saved);
});

it('starts a new limiter with a hold', () => {
  vi.spyOn(EffectService, 'addEffect').mockResolvedValue('fx');
  useMixerStore.setState({ mixerTracks: [{ id: 'a', type: 'track', insertEffects: [] }] });
  useMixerStore.getState().handleMixerEffectAdd('a', 'Limiter');
  expect(settingsOf('a').hold).toBeGreaterThan(0);
});

it('plays a preset as it was made, on a new limiter too', () => {
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  useMixerStore.setState({ mixerTracks: [track('master', 'master', { ...definition.defaultSettings })] });
  const { result, unmount } = renderHook(() => usePlugin({ trackId: 'master', effect: useMixerStore((s) => s.mixerTracks[0].insertEffects[0]), definition }));
  for (const preset of definition.presets) {
    act(() => result.current.loadPreset(preset));
    expect(settingsOf('master')).toMatchObject({ hold: 0, ...preset.settings });
  }
  act(() => result.current.loadPreset({ id: 'mine', name: 'Mine', settings: { gain: 3 } })); // saved by a person, before the hold
  expect(settingsOf('master')).toMatchObject({ ...AS_BEFORE, gain: 3 });
  act(() => result.current.reset());
  expect(settingsOf('master')).toEqual(definition.defaultSettings);
  unmount();
});

it('tells the hold and a gain below zero to the processor, live and in a render', async () => {
  const set = vi.fn();
  vi.stubGlobal('AudioWorkletNode', class { parameters = new Map([['hold', { setValueAtTime: (v) => set('hold', v) }], ['gain', { setValueAtTime: (v) => set('gain', v) }]]); connect() {} });
  const context = { audioWorklet: { addModule: vi.fn().mockResolvedValue() }, currentTime: 0, createGain: () => ({ connect() {} }) };
  await effectRegistry.createEffectNode('Limiter', context, { hold: 12, gain: -6 });
  EffectFactory.deserialize({ type: 'limiter', settings: { hold: 12, gain: -6 } }, context);
  await effectRegistry.createEffectNode('Limiter', context, {});
  expect(set.mock.calls.filter(([k]) => k === 'hold').map(([, v]) => v)).toEqual([12, 12, 0]);
  expect(set.mock.calls.filter(([k]) => k === 'gain').map(([, v]) => v)).toEqual([-6, -6, 0]);
});

it('knows nothing of other effects', () => expect(olderSettings('Compressor')).toBe(null));
