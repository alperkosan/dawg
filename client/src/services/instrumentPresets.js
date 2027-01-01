/**
 * Instrument presets: the factory list, the user's own sounds, sounds downloaded from the community,
 * and packs (one file with several sounds in it). Own waves live inside the patch, so nothing goes missing.
 */
import { cleanPatch, isSynth, readPatch, savedPatch } from '@/lib/audio/synth/synthPatch';
import { DRUM_KITS } from '@/config/drumKits';
import { VA_SYNTH_PRESETS, ZENITH_SYNTH_PRESETS } from '@/config/instrumentCategories';
import { backId, backOf, recordingById, recordingOf } from '@/config/layers';
import { LAYERED_PRESETS } from '@/config/layeredPresets';
import { freeName } from '@/lib/utils/freeName';
import { useAuthStore } from '@/store/useAuthStore';

export const PACK_EXTENSION = '.dawgpack';
const PACK_FORMAT = 'dawg-preset-pack';

const key = (type) => `presets_instrument_${type}_${useAuthStore.getState().user?.id || 'guest'}`;
const load = (name) => {
  try {
    const list = JSON.parse(localStorage.getItem(name));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
const store = (type, list) => localStorage.setItem(key(type), JSON.stringify(list));
const newId = () => `preset_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

const FACTORY = Object.fromEntries(Object.entries({ zenith: ZENITH_SYNTH_PRESETS, vasynth: VA_SYNTH_PRESETS }).map(([type, groups]) => [
  type,
  Object.values(groups).flatMap((g) => g.presets.map((p) => ({ id: `factory:${p.presetName}`, name: p.name, category: g.name, presetName: p.presetName, ...(p.retired && { retired: true }) }))),
]));

const KITS = DRUM_KITS.map(({ id, name, pads }) => ({ id: `factory:${id}`, name, category: 'Drum kits', patch: { pads, oneShot: true, cutItself: false } }));

/** What a layered sound is made of, in words: "Grand Piano + Choir Ah". */
export const layerNames = (recording, back) => [recordingById(recording)?.name, backOf(backId(back))?.name].filter(Boolean).join(' + ');

const LAYERED = LAYERED_PRESETS.map(({ id, name, patch, multiSamples }) => {
  const recording = recordingOf({ multiSamples });
  return { id: `factory:${id}`, name, category: recordingById(recording)?.name, description: layerNames(recording, patch.back), recording, multiSamples, patch };
});

/** Sounds of the user, as they were kept. Those made of a recording of ours say which one, so they can be played anywhere; null is a file of the user's own. */
const ownSounds = (type) => load(key(type)).filter((p) => p.data).map((p) => ({
  id: p.id, name: p.name, patch: p.data,
  recording: p.data.recording, multiSamples: recordingById(p.data.recording)?.multiSamples,
}));

/** The user's sounds that bring everything they need: the picker and the packs work with these. */
export const completeSounds = (type) => ownSounds(type).filter((p) => isSynth(type) || (p.multiSamples && !p.patch.pads));

/**
 * What the window of an instrument offers. Drum kits and other samplers share an engine, but the sound of one means
 * nothing to the other. A layered instrument goes through all layered sounds, a recording by itself through its own.
 * A sound we no longer offer is only there while it is the one that plays (`playing`, its id).
 */
export function listPresets(type, kit = false, multiSamples = null, layered = false, playing = null) {
  const here = recordingOf({ multiSamples });
  const suits = (p) => p.recording === here || (layered && Boolean(p.recording && p.patch.back));
  // Sounds from before the recording was kept with them say nothing about it, and stay where they always were
  const user = ownSounds(type).filter((p) => Boolean(p.patch.pads) === kit && (isSynth(type) || kit || p.recording === undefined || suits(p)));
  if (kit) return { factory: KITS, user };
  const community = load('downloaded_presets')
    .filter((p) => p.engineType?.toLowerCase() === type && (p.presetType || 'instrument') === 'instrument')
    .map((p) => ({ id: p.id, name: p.name, category: 'Community', patch: p.presetData }));
  const offered = FACTORY[type]?.filter((p) => !p.retired || p.id === playing);
  return { factory: [...(offered || (here ? LAYERED.filter(suits) : [])), ...community], user };
}

/** The complete patch of a listed preset. A factory sound can be asked for as an old project has it. */
export const presetPatch = (type, preset, voicing) => (preset.patch ? savedPatch(type, preset.patch) : readPatch(type, { presetName: preset.presetName, voicing }));

export function savePreset(type, name, patch) {
  const list = load(key(type));
  const same = list.find((p) => p.name === name);
  const preset = { id: same?.id || newId(), name, presetType: 'instrument', engineType: type, createdAt: Date.now(), data: patch };
  store(type, same ? list.map((p) => (p === same ? preset : p)) : [...list, preset]);
  return { id: preset.id, name, patch };
}

export function renamePreset(type, id, name) {
  const list = load(key(type)), free = freeName(name, list.filter((p) => p.id !== id));
  store(type, list.map((p) => (p.id === id ? { ...p, name: free } : p)));
}

export const deletePreset = (type, id) => store(type, load(key(type)).filter((p) => p.id !== id));

/** All own sounds of an engine as the text of one pack file. */
export const packText = (name, type, presets) => JSON.stringify({
  format: PACK_FORMAT,
  version: 1,
  name,
  presets: presets.map((p) => ({ name: p.name, engine: type, patch: presetPatch(type, p) })),
}, null, 1);

export function downloadPack(name, type, presets) {
  const url = URL.createObjectURL(new Blob([packText(name, type, presets)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'DAWG'}${PACK_EXTENSION}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FIT = ['home', 'octave', 'cut', 'dark', 'attack', 'level', 'gain'];
/** A sampler sound from a file: played by a recording of ours, with nothing behind it that we do not have. */
const playable = ({ recording, pads, back }) => Boolean(recordingById(recording)) && !pads
  && (!back || Boolean(backOf(backId(back)) && FIT.every((x) => Number.isFinite(back.fit?.[x]))));

/**
 * Add the sounds of a pack (or a single preset exported by the old panel) to the user's own.
 * Returns what was added per engine: { zenith: 3 }. Throws when the file holds no sounds.
 */
export function importPack(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    file = null;
  }
  const entries = file?.format === PACK_FORMAT ? file.presets : file?.data && file.engineType ? [{ name: file.name, engine: file.engineType, patch: file.data }] : [];
  const added = {};
  for (const entry of (Array.isArray(entries) ? entries : []).slice(0, 500)) {
    if (!entry?.patch || typeof entry.patch !== 'object') continue;
    if (!isSynth(entry.engine) && !(entry.engine === 'sample' && playable(entry.patch))) continue;
    const patch = savedPatch(entry.engine, cleanPatch(entry.engine, entry.patch));
    const name = String(entry.name || 'Untitled').slice(0, 60);
    const own = load(key(entry.engine));
    if (own.some((p) => p.name === name && JSON.stringify(savedPatch(entry.engine, p.data)) === JSON.stringify(patch))) continue;
    // Never overwrite a sound of the user's that happens to have the same name
    let free = name;
    for (let n = 2; own.some((p) => p.name === free); n++) free = `${name} ${n}`;
    savePreset(entry.engine, free, patch);
    added[entry.engine] = (added[entry.engine] || 0) + 1;
  }
  if (!entries?.length) throw new Error('No presets in this file');
  return added;
}
