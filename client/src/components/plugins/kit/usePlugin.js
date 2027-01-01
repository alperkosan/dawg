import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMixerStore } from '@/store/useMixerStore';
import { PresetManager } from '@/services/PresetManager';
import { freeName } from '@/lib/utils/freeName';
import { parameterBatcher } from '@/services/ParameterBatcher';
import { useAudioPlugin } from '@/hooks/useAudioPlugin';
import { movesInEffect } from '@/lib/automation/targets';
import { normalizeEffectParam } from '@/lib/audio/effects/parameterMappings.js';
import { olderSettings } from '@/lib/audio/effects/olderSettings.js';
import { getPlate } from './plates';
import { same, useHistory } from './useHistory';

const NONE = {};

/**
 * State of one plugin window. The mixer store is the only source of truth, so presets,
 * undo, A/B, automation and knobs always agree, and no UI keeps local copies.
 *
 *   const p = usePlugin(props);
 *   p.v.threshold            current value (falls back to the plugin's default)
 *   p.set('threshold', -20)  or p.set({ threshold: -20, ratio: 4 })
 *   p.bind('threshold')      { value, defaultValue, onChange, automate } for Dial, Fader, Switch, Segments, Pick
 */
export function usePlugin({ trackId, effect, effectNode, definition }) {
  const change = useMixerStore((s) => s.handleMixerEffectChange);
  const defaults = definition.defaultSettings || NONE;
  const v = useMemo(() => ({ ...defaults, ...effect.settings }), [defaults, effect.settings]);
  const latest = useRef(v);
  latest.current = v;

  const set = useCallback((keyOrValues, value) => {
    change(trackId, effect.id, keyOrValues, value);
  }, [change, trackId, effect.id]);

  // Make sure the running node matches what the window shows when it opens
  useEffect(() => {
    if (effectNode) parameterBatcher.setParameters(effectNode, latest.current, { immediate: true });
  }, [effectNode]);

  const steps = useHistory(v, set);

  // Presets
  const manager = useMemo(
    () => new PresetManager(definition.type, definition.category, definition.presets || []),
    [definition]
  );
  const [presetVersion, setPresetVersion] = useState(0);
  const presets = useMemo(
    () => ({ factory: manager.getFactoryPresets(), user: manager.getUserPresets() }),
    [manager, presetVersion] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const current = [...presets.factory, ...presets.user].find((x) => x.id === effect.presetId);
  const edited = Boolean(current) && Object.entries(current.settings)
    .some(([k, x]) => (typeof x === 'number' && typeof v[k] === 'number' ? Math.abs(x - v[k]) > 1e-4 : !same(x, v[k])));

  const loadPreset = useCallback((preset) => {
    // Start from defaults so a preset never inherits leftovers from the previous one
    change(trackId, effect.id, { ...defaults, ...olderSettings(definition.type), ...preset.settings }, null, { presetId: preset.id, presetName: preset.name });
  }, [change, defaults, definition.type, trackId, effect.id]);
  const stepPreset = useCallback((dir) => {
    const all = [...presets.factory, ...presets.user];
    if (!all.length) return;
    const i = all.findIndex((x) => x.id === effect.presetId);
    loadPreset(all[i < 0 ? (dir > 0 ? 0 : all.length - 1) : (i + dir + all.length) % all.length]);
  }, [presets, effect.presetId, loadPreset]);
  const savePreset = useCallback(async (name) => {
    manager.currentSettings = { ...latest.current };
    const saved = await manager.savePreset(name);
    setPresetVersion((n) => n + 1);
    if (saved?.id) change(trackId, effect.id, latest.current, null, { presetId: saved.id, presetName: name });
  }, [manager, change, trackId, effect.id]);
  const renamePreset = useCallback((id, name) => {
    manager.storage.rename(definition.type, id, freeName(name, manager.getUserPresets().filter((x) => x.id !== id)));
    setPresetVersion((n) => n + 1);
  }, [manager, definition.type]);
  const deletePreset = useCallback((id) => {
    manager.deletePreset(id);
    setPresetVersion((n) => n + 1);
  }, [manager]);

  // `at`: which setting the song moves, when that is not the one that is stored (a band of an equaliser)
  const place = useCallback((at) => ({ kind: 'effect', channelId: trackId, effectId: effect.id, key: at, owner: getPlate(definition.type).name }), [trackId, effect.id, definition.type]);
  const bind = useCallback((key) => {
    const at = normalizeEffectParam(definition.type, key);
    return {
      value: v[key],
      defaultValue: defaults[key],
      onChange: (x) => set(key, x),
      automate: movesInEffect(at, effectNode) ? place(at) : undefined,
    };
  }, [v, defaults, set, place, effectNode, definition.type]);

  return {
    trackId, effect, effectNode, definition, plate: getPlate(definition.type),
    v, defaults, set, bind, place,
    bypass: Boolean(effect.bypass),
    toggleBypass: () => set('bypass', !effect.bypass),
    reset: () => change(trackId, effect.id, { ...defaults }, null, { clearPreset: true }),
    ...steps,
    presets, presetName: current?.name || 'Default', presetId: effect.presetId, edited,
    loadPreset, stepPreset, savePreset, renamePreset, deletePreset,
  };
}

/** Messages the processor posts (meters, steps). Keep results in a ref and read them in draw(). */
export function useNodeMessages(effectNode, onMessage) {
  const handler = useRef(onMessage);
  handler.current = onMessage;
  useEffect(() => {
    const port = effectNode?.port;
    if (!port) return undefined;
    const listen = (e) => handler.current(e.data);
    port.addEventListener('message', listen);
    port.start?.();
    return () => port.removeEventListener('message', listen);
  }, [effectNode]);
}

/**
 * The plugin's OUTPUT signal, for drawing. Read inside draw(); nothing here re-renders React.
 *   signal.wave()  Float32Array of samples, or null
 *   signal.freq()  Float32Array of dB per FFT bin, or null (signal.binHz = Hz per bin)
 *   signal.peak()  linear peak of the current window
 */
export function useSignal(p, { fftSize = 2048, smoothing = 0.75 } = {}) {
  const { getAnalyser } = useAudioPlugin(p.trackId, p.effect.id, { fftSize, smoothingTimeConstant: smoothing });
  return useMemo(() => {
    let wave = null;
    let freq = null;
    const api = {
      binHz: 48000 / fftSize,
      wave() {
        const a = getAnalyser();
        if (!a) return null;
        if (!wave || wave.length !== a.fftSize) wave = new Float32Array(a.fftSize);
        a.getFloatTimeDomainData(wave);
        return wave;
      },
      freq() {
        const a = getAnalyser();
        if (!a) return null;
        if (!freq || freq.length !== a.frequencyBinCount) freq = new Float32Array(a.frequencyBinCount);
        a.getFloatFrequencyData(freq);
        api.binHz = a.context.sampleRate / a.fftSize;
        return freq;
      },
      peak() {
        const w = api.wave();
        let max = 0;
        if (w) for (let i = 0; i < w.length; i++) { const x = Math.abs(w[i]); if (x > max) max = x; }
        return max;
      },
    };
    return api;
  }, [getAnalyser, fftSize]);
}
