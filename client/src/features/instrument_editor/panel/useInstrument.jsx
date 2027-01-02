import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InstrumentIcon } from '@/components/icons/InstrumentIcons';
import { same, useHistory } from '@/components/plugins/kit';
import { engineName } from '@/config/instrumentNames';
import { padRecordings } from '@/config/drumKits';
import { recordingById, recordingOf } from '@/config/layers';
import { canHaveBack } from '@/lib/audio/instruments/layer/back';
import { apiClient } from '@/services/api';
import { completeSounds, deletePreset, downloadPack, importPack, listPresets, presetPatch, renamePreset, savePreset } from '@/services/instrumentPresets';
import { isSynth, patchKeys, readPatch } from '@/lib/audio/synth/synthPatch';
import { aimMacro, applyMacros, macroBase, macroOpen, macroSections, put, removeSlot } from '@/lib/audio/synth/macros';
import { askMember } from '@/store/useAuthStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocale } from '@/store/useLocaleStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { movesInInstrument } from '@/lib/automation/targets';
import { hearPatch } from './instrumentSound';

/** One enamel per engine, so you know which machine you are in before reading anything. */
const PLATES = {
  Nova: { paint: '#2F3A5C', dark: true },
  Volt: { paint: '#8A3A2B', dark: true },
  Sampler: { paint: '#CFC7B6' },
  'Drum Kit': { paint: '#93A074' },
  Layered: { paint: '#2F6470', dark: true },
};

/**
 * The patch as this window holds it. A recording that melodies are played on can be exchanged, so for those the
 * recording belongs to it as well, and the preset it began from: undo and A/B bring all of it back together.
 */
const read = (type, instrument) => ({
  ...readPatch(type, instrument),
  swing: instrument.swing, // how this channel plays, not how it sounds: presets leave it alone, undo brings it back
  ...(canHaveBack(instrument) && { multiSamples: instrument.multiSamples, presetId: instrument.presetId }),
});
const NOT_HEARD = new Set(['multiSamples', 'swing']); // the engine gets these another way
const soundsOf = (pads) => pads?.map((pad) => `${pad.note}:${pad.sound}`).join();

const get = (source, path) => path.split('.').reduce((x, key) => x?.[key], source);

/**
 * State of an instrument window, in the shape <Faceplate> expects of a plugin.
 *   p.v                                  the patch (see synthPatch.js)
 *   p.set('filter.cutoff', 800)          or p.set({ 'fm.enabled': true, 'fm.depth': 2 })
 *   p.bind('filter.cutoff')              { value, defaultValue, onChange, automate }
 * You hear a change at once; the project gets it a moment later, so dragging stays light.
 */
export function useInstrument(instrument, { onShare }) {
  const { id, type } = instrument;
  const { t } = useLocale();
  const engine = engineName(instrument);
  const [v, setV] = useState(() => read(type, instrument));
  const latest = useRef(v);
  // The macro that is choosing its dials. Meanwhile every dial shows, sets and plays that macro's far end.
  const [aiming, setAiming] = useState(null);
  const aim = useRef(null);
  const pending = useRef(null);

  const flush = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    const { values } = pending.current;
    pending.current = null;
    useInstrumentsStore.getState().updateInstrument(id, values, false);
  }, [id]);
  useEffect(() => flush, [flush]);

  const apply = useCallback((patch, keys, extra) => {
    // A macro is heard through the dials it moves
    const touched = keys.includes('macros') ? [...new Set([...keys, ...macroSections(latest.current.macros), ...macroSections(patch.macros)])] : keys;
    // Another drum on a pad brings its recordings along
    if (soundsOf(patch.pads) !== soundsOf(latest.current.pads)) {
      const multiSamples = padRecordings(patch.pads);
      hearPatch(id, type, { ...patch, multiSamples }, ['pads', 'multiSamples']);
      extra = { ...extra, multiSamples };
    }
    const { multiSamples: recordings, ...values } = patch;
    const exchanged = recordings && !same(recordings, latest.current.multiSamples);
    latest.current = patch;
    setV(patch);
    hearPatch(id, type, aim.current === null ? patch : macroOpen(patch, aim.current), exchanged ? [...new Set(['multiSamples', ...touched])].filter((key) => key !== 'swing') : touched.filter((key) => !NOT_HEARD.has(key)));
    clearTimeout(pending.current?.timer);
    pending.current = { values: { ...pending.current?.values, ...values, ...(exchanged && { multiSamples: recordings }), ...extra }, timer: setTimeout(flush, 180) };
  }, [id, type, flush]);

  // Changed from outside (channel rack, community preset, project load)
  useEffect(() => {
    if (pending.current) return;
    const next = read(type, instrument);
    if (same(next, latest.current)) return;
    latest.current = next;
    setV(next);
  }, [type, instrument]);

  const set = useCallback((pathOrValues, value) => {
    const values = typeof pathOrValues === 'string' ? { [pathOrValues]: value } : pathOrValues;
    let patch = latest.current;
    const keys = Object.keys(values).map((path) => path.split('.')[0]);
    for (const [path, x] of Object.entries(values)) {
      if (aim.current !== null && typeof x === 'number' && macroBase(patch, path) !== undefined) {
        patch = aimMacro(patch, aim.current, path, x);
        keys.push('macros');
      } else if (aim.current === null || !/^(fm|transient)\.enabled$/.test(path)) patch = put(patch, path.split('.'), x);
    }
    apply(patch, [...new Set(keys)]);
  }, [apply]);
  const aimWith = useCallback((index) => {
    if (aim.current === index) return;
    const keys = [aim.current, index].flatMap((i) => (i === null ? [] : macroSections([latest.current.macros[i]])));
    aim.current = index;
    setAiming(index);
    hearPatch(id, type, index === null ? latest.current : macroOpen(latest.current, index), [...new Set(keys)]);
  }, [id, type]);
  const replace = useCallback((patch, extra) => apply(patch, patchKeys(type), extra), [apply, type]);

  const steps = useHistory(v, replace);

  // Presets
  const [version, setVersion] = useState(0);
  const kit = Boolean(instrument.pads);
  const recording = recordingOf(v);
  const layered = Boolean(v.back);
  const chosen = (v.multiSamples ? v.presetId : instrument.presetId) || `factory:${instrument.presetName}`;
  const presets = useMemo(() => listPresets(type, kit, v.multiSamples, layered, chosen), [type, kit, version, recording, layered, chosen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Undo brings the drums of the kit before back, so its name goes by what is on the pads
  const presetId = (kit && chosen.startsWith('factory:') && presets.factory.find((x) => soundsOf(x.patch.pads) === soundsOf(v.pads))?.id) || chosen;
  const all = [...presets.factory, ...presets.user];
  const current = all.find((x) => x.id === presetId);
  const whole = (preset) => ({
    ...presetPatch(type, preset),
    swing: v.swing,
    ...(v.multiSamples && { recording: preset.multiSamples ? recordingOf(preset) : v.recording, multiSamples: preset.multiSamples || v.multiSamples, presetId: preset.id }),
  });
  const defaults = useMemo(() => {
    if (current) return v.multiSamples ? whole(current) : { ...presetPatch(type, current, v.voicing), swing: v.swing };
    // A recording of ours starts out with the envelope it was given
    return v.multiSamples ? read(type, { ...(recordingById(recording) || { multiSamples: v.multiSamples }), presetId: v.presetId, swing: v.swing }) : { ...readPatch(type, { presetName: instrument.presetName, voicing: v.voicing }), swing: v.swing };
  }, [v.swing, type, current?.id, version, instrument.presetName, v.voicing, recording]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadPreset = (preset) => replace(whole(preset), {
    presetId: preset.id,
    ...(preset.presetName && { presetName: preset.presetName }),
  });
  const stepPreset = (dir) => {
    if (!all.length) return;
    const i = all.findIndex((x) => x.id === presetId);
    loadPreset(all[i < 0 ? (dir > 0 ? 0 : all.length - 1) : (i + dir + all.length) % all.length]);
  };
  const keep = async (name) => {
    const { multiSamples, presetId: before, swing: _swing, ...patch } = latest.current; // eslint-disable-line no-unused-vars
    // Mixer channels belong to this song, not to the sound
    if (patch.pads) patch.pads = patch.pads.map(({ channel, ...pad }) => pad); // eslint-disable-line no-unused-vars
    const saved = savePreset(type, name, type === 'sample' && !kit ? { ...patch, recording } : patch);
    setVersion((n) => n + 1);
    replace({ ...latest.current, ...(multiSamples && { presetId: saved.id }) }, { presetId: saved.id });
  };

  const complete = useMemo(() => completeSounds(type).length, [type, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const packs = {
    count: complete,
    open: async (file) => {
      try {
        const added = Object.values(importPack(await file.text())).reduce((a, b) => a + b, 0);
        setVersion((n) => n + 1);
        apiClient.showToast(added ? `${added} ${t('plate.packAdded')}` : t('plate.packNothing'), added ? 'success' : 'info', 3000);
      } catch {
        apiClient.showToast(t('plate.packBad'), 'warning', 3500);
      }
    },
    save: () => downloadPack(`DAWG ${engine}`, type, completeSounds(type)),
    share: type !== 'sample' && (() => {
      if (askMember()) onShare({ ...latest.current, swing: undefined });
    }),
    community: type !== 'sample' && (() => usePanelsStore.getState().setPresetLibraryOpen(true)),
  };

  const rename = (name) => {
    useInstrumentsStore.getState().updateInstrument(id, { name });
    // The channel carries the instrument's name until someone names it differently
    const track = useMixerStore.getState().mixerTracks.find((x) => x.id === instrument.mixerTrackId);
    if (track?.name === instrument.name) useMixerStore.getState().setTrackName(track.id, name);
  };
  // A kit or a recording nobody has named is called what it is; a second one on the channels carries a number
  const soundName = kit || (current && recordingOf(current) === recording) ? current?.name : recordingById(recording)?.name;
  const lastName = useRef(soundName);
  useEffect(() => {
    const [name, before] = [soundName, lastName.current];
    lastName.current = name || before;
    if (!name || name === before || (instrument.name !== before && !(instrument.name.startsWith(`${before} `) && /^\d+$/.test(instrument.name.slice(before.length + 1))))) return;
    const taken = useInstrumentsStore.getState().instruments.filter((x) => x.id !== id).map((x) => x.name);
    let free = name;
    for (let n = 2; taken.includes(free); n++) free = `${name} ${n}`;
    rename(free);
  }, [soundName]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (aiming === null ? v : macroOpen(v, aiming)), [v, aiming]);
  const heard = useMemo(() => (aiming === null ? applyMacros(v) : shown), [v, aiming, shown]);
  // `of`: whose dial it is, when that is not the whole instrument (a drum of a kit)
  const place = (path, of = instrument.name) => (aiming === null && movesInInstrument(path) ? { kind: 'instrument', instrumentId: id, key: path, owner: of } : undefined);
  const bind = (path) => {
    const base = aiming === null ? undefined : macroBase(v, path);
    const target = v.macros?.flatMap((m, i) => (aiming === null || aiming === i ? m.targets : [])).find((x) => x.path === path);
    return {
      value: get(shown, path),
      defaultValue: base ?? get(defaults, path), // while aiming, a double-click lets go of the dial
      onChange: (x) => set(path, x),
      reach: target && (aiming === null ? target.to : base),
      automate: place(path),
    };
  };

  return {
    id, type, v: shown, heard, set, bind, place, defaults,
    macros: v.macros, aiming, aim: aimWith,
    setMacro: (i, change) => apply({ ...latest.current, macros: latest.current.macros.map((m, j) => (j === i ? { ...m, ...change } : m)) }, ['macros']),
    removeSlot: (i) => apply(removeSlot(latest.current, i), ['modSlots', 'macros']),
    cancel: () => {
      if (aim.current === null) return false;
      aimWith(null);
      return true;
    },
    trackId: instrument.mixerTrackId,
    plate: { ...PLATES[engine], name: instrument.name },
    engine,
    icon: <InstrumentIcon of={instrument} color={instrument.color} size={26} />,
    rename,
    bypass: Boolean(instrument.isMuted),
    toggleBypass: () => useInstrumentsStore.getState().handleToggleInstrumentMute(id),
    reset: () => replace(defaults),
    ...steps,
    presets, presetId, presetName: current?.name || t('plate.presets'), edited: Boolean(current) && !same(defaults, v),
    loadPreset, stepPreset, savePreset: keep,
    renamePreset: (which, name) => { renamePreset(type, which, name); setVersion((n) => n + 1); },
    deletePreset: (which) => { deletePreset(type, which); setVersion((n) => n + 1); },
    packs: isSynth(type) || recording ? packs : null,
  };
}
