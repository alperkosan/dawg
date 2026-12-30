import { VA_SYNTH_PRESETS, ZENITH_SYNTH_PRESETS } from '@/config/instrumentCategories';
import { SYNTH_PRESETS } from '@/lib/audio/synth/presets';
import { ZENITH_PRESETS } from '@/lib/audio/synth/zenithPresets';
import { readPatch, patchToPreset } from '@/lib/audio/synth/synthPatch';

const ENGINES = {
  zenith: { groups: ZENITH_SYNTH_PRESETS, bank: ZENITH_PRESETS },
  vasynth: { groups: VA_SYNTH_PRESETS, bank: SYNTH_PRESETS },
};
export const ROLE_KEYS = ['keys', 'pluck', 'lead', 'pad', 'bass', 'fx'];
export const PILOT_NAMES = [
  'zenith:Crystal FM Keys', 'zenith:Shifting Keys', 'zenith:Midnight Drill Bell',
  'zenith:Stadium Supersaw', 'zenith:West Coast Glide', 'zenith:Angelic Choir Pad',
  'zenith:Trance Gate Pad', 'zenith:Dark Neuro Reese', 'zenith:Drill Glide Bass',
  'zenith:Noise Riser', 'vasynth:Classic Lead', 'vasynth:808 Bass',
];

/** The factory registry only. Never use listPresets().factory, which may include downloaded sounds. */
export function factoryInventory() {
  const items = [];
  const ids = new Set();
  for (const [engineType, { groups, bank }] of Object.entries(ENGINES)) {
    const names = new Set();
    for (const [role, group] of Object.entries(groups)) {
      if (!ROLE_KEYS.includes(role)) throw new Error(`Unclassified synth role: ${engineType}/${role}`);
      for (const { id, presetName, name } of group.presets) {
        const factoryId = `${engineType}:${presetName}`;
        if (!Object.hasOwn(bank, presetName)) throw new Error(`Missing factory preset: ${factoryId}`);
        if (names.has(presetName) || ids.has(id)) throw new Error(`Duplicate factory preset: ${factoryId}`);
        names.add(presetName); ids.add(id);
        items.push({ factoryId, pickerId: id, engineType, presetName, name, role, pilot: PILOT_NAMES.includes(factoryId) });
      }
    }
    for (const name of Object.keys(bank)) if (!names.has(name)) throw new Error(`Unclassified factory preset: ${engineType}:${name}`);
  }
  for (const pilot of PILOT_NAMES) if (!items.some((item) => item.factoryId === pilot)) throw new Error(`Missing pilot: ${pilot}`);
  return items;
}

export function resolveFactory(engineType, presetName, voicing = 1) {
  if (![0, 1].includes(voicing)) throw new Error(`Unsupported voicing: ${voicing}`);
  const subject = factoryInventory().find((item) => item.engineType === engineType && item.presetName === presetName);
  if (!subject) throw new Error(`Unknown factory preset (fallback forbidden): ${engineType}:${presetName}`);
  assertFiniteTree(ENGINES[engineType].bank[presetName]);
  const patch = readPatch(engineType, { presetName, voicing });
  const enginePatch = patchToPreset(engineType, { presetName, ...patch });
  if (!enginePatch || enginePatch.voicing !== voicing || !['mono', 'poly'].includes(patch.voiceMode)) throw new Error(`Invalid resolved patch: ${subject.factoryId}`);
  if (!patch.oscillators.some((osc) => osc.enabled && osc.level > 0)) throw new Error(`No active oscillator: ${subject.factoryId}`);
  assertFiniteTree(enginePatch);
  return { ...subject, voicing, patch, enginePatch };
}

function assertFiniteTree(value) {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite patch parameter');
  if (value && typeof value === 'object') Object.values(value).forEach(assertFiniteTree);
}

export function selectSubjects({ pilot = false, engineType, presetName } = {}) {
  if (engineType && !Object.hasOwn(ENGINES, engineType)) throw new Error(`Unknown engine: ${engineType}`);
  const selected = factoryInventory().filter((item) =>
    (!pilot || item.pilot) && (!engineType || item.engineType === engineType) && (!presetName || item.presetName === presetName));
  if (!selected.length) throw new Error('No matching factory presets');
  return selected;
}
