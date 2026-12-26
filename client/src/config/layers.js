import { instrumentKind } from './instrumentNames';
import { MULTI_SAMPLER_PRESETS, ZENITH_SYNTH_PRESETS } from './instrumentCategories';

/**
 * What a layered sound is made of: the recordings that can stand in front, and the sounds that can stand behind one.
 * A project says it with `multiSamples` and with `back.presetName` or `back.recording` (see lib/audio/instruments/layer).
 */

/** Recordings that play a melody, each with its envelope. Those that go on while a key is held can also stand behind. */
export const RECORDINGS = Object.values(MULTI_SAMPLER_PRESETS).flatMap(({ presets }) => presets)
  .map((preset) => ({ kind: instrumentKind(preset.name), ...preset }));

const folderOf = (url = '') => url.slice(0, url.lastIndexOf('/'));
const IDS = new Map(RECORDINGS.map(({ id, multiSamples }) => [folderOf(multiSamples[0].url), id]));

/** Which recording an instrument plays, or null when it is none of ours. */
export const recordingOf = (instrument) => IDS.get(folderOf(instrument?.multiSamples?.[0]?.url)) || null;

const RECORDED = new Map(RECORDINGS.map((recording) => [recording.id, recording]));
export const recordingById = (id) => RECORDED.get(id) || null;

const NOVA = new Map(Object.values(ZENITH_SYNTH_PRESETS).flatMap(({ presets }) => presets).map((preset) => [preset.presetName, preset]));

const recorded = (id, group) => {
  const { name, kind, color } = RECORDED.get(id);
  return { id: `rec:${id}`, name, kind, color, group, sound: { recording: id } };
};
const nova = (presetName, group) => {
  const { name, color } = NOVA.get(presetName) || { name: presetName, color: '#8b93a7' };
  return { id: `nova:${presetName}`, name, kind: instrumentKind({ name, presetName, type: 'zenith' }), color, group, sound: { presetName, voicing: 1 } };
};

/** On the shelf, in this order. 'fits' is not a kind of sound: it is what suits the recording in front, see fitsWith. */
export const BACK_GROUPS = ['fits', 'choir', 'strings', 'pad', 'air', 'low'];

export const BACKS = [
  recorded('choir-ah', 'choir'),
  recorded('choir-oh', 'choir'),
  nova('Angelic Choir Pad', 'choir'),
  nova('Rising Choir', 'choir'),
  nova('Prism Vocal Cloud', 'choir'),
  recorded('studio-strings', 'strings'),
  nova('Lush Horizon Strings', 'strings'),
  nova('Amber Bow Lead', 'strings'),
  nova('Juno Dream Pad', 'pad'),
  nova('Solar Drift Pad', 'pad'),
  nova('Dark Noir Atmos', 'pad'),
  nova('Obsidian Tension Pad', 'pad'),
  nova('Pulse Horizon Pad', 'pad'),
  nova('Trance Gate Pad', 'pad'),
  nova('Sidechain Pump Pad', 'pad'),
  recorded('flute', 'air'),
  recorded('alto-flute', 'air'),
  nova('Ethereal Glass Pad', 'air'),
  nova('Glass Tide', 'air'),
  nova('Airline Pad', 'air'),
  nova('Phantom Notch Pad', 'air'),
  nova('Spinz 808 Sub', 'low'),
  nova('Dark Neuro Reese', 'low'),
];
const BY_ID = new Map(BACKS.map((back) => [back.id, back]));

/** The id of what a project has behind its recording. */
export const backId = (back) => (back?.recording ? `rec:${back.recording}` : back?.presetName ? `nova:${back.presetName}` : null);

/** Also for a sound that is no longer on the shelf: an old project goes on calling it by its name. */
export function backOf(id) {
  if (BY_ID.has(id)) return BY_ID.get(id);
  return id?.startsWith('nova:') ? nova(id.slice(5), null) : null;
}

/** Best first: heard and measured in a phrase of the recording. What the ready made sounds use is among them. */
const FITS = {
  'concert-grand-piano': ['rec:choir-oh', 'nova:Juno Dream Pad', 'rec:studio-strings', 'nova:Angelic Choir Pad', 'nova:Dark Noir Atmos', 'rec:choir-ah'],
  'rhodes-mk1': ['nova:Juno Dream Pad', 'rec:alto-flute', 'nova:Ethereal Glass Pad', 'rec:choir-oh', 'nova:Solar Drift Pad', 'rec:studio-strings'],
  wurlitzer: ['rec:choir-oh', 'nova:Airline Pad', 'rec:studio-strings', 'rec:alto-flute', 'nova:Solar Drift Pad', 'nova:Juno Dream Pad'],
  'spanish-guitar': ['rec:choir-ah', 'nova:Dark Noir Atmos', 'rec:flute', 'nova:Glass Tide', 'rec:alto-flute', 'rec:choir-oh'],
  'electric-guitar': ['nova:Solar Drift Pad', 'rec:choir-oh', 'nova:Airline Pad', 'rec:studio-strings', 'nova:Glass Tide', 'rec:choir-ah'],
  'distorted-guitar': ['rec:choir-ah', 'nova:Obsidian Tension Pad', 'nova:Dark Noir Atmos', 'rec:choir-oh', 'rec:studio-strings'],
  'upright-bass': ['nova:Spinz 808 Sub', 'rec:choir-oh', 'nova:Dark Noir Atmos', 'rec:studio-strings', 'nova:Dark Neuro Reese'],
  'finger-bass': ['rec:studio-strings', 'nova:Dark Noir Atmos', 'rec:choir-oh', 'nova:Spinz 808 Sub', 'nova:Dark Neuro Reese'],
  'choir-ah': ['rec:studio-strings', 'nova:Obsidian Tension Pad', 'nova:Dark Noir Atmos', 'nova:Lush Horizon Strings', 'nova:Ethereal Glass Pad'],
  'choir-oh': ['nova:Glass Tide', 'nova:Dark Noir Atmos', 'rec:studio-strings', 'nova:Juno Dream Pad', 'nova:Obsidian Tension Pad'],
  flute: ['rec:choir-oh', 'nova:Glass Tide', 'rec:studio-strings', 'nova:Airline Pad', 'rec:choir-ah'],
  'alto-flute': ['nova:Dark Noir Atmos', 'rec:studio-strings', 'nova:Juno Dream Pad', 'rec:choir-oh', 'nova:Phantom Notch Pad'],
  vibraphone: ['nova:Angelic Choir Pad', 'rec:alto-flute', 'nova:Lush Horizon Strings', 'nova:Ethereal Glass Pad', 'rec:choir-oh', 'rec:studio-strings'],
  'studio-strings': ['rec:choir-ah', 'nova:Obsidian Tension Pad', 'nova:Ethereal Glass Pad', 'nova:Dark Noir Atmos', 'rec:choir-oh'],
};
const ALIKE = { 'velvet-rhodes-mk1': 'rhodes-mk1', 'acoustic-nylon-guitar': 'spanish-guitar', 'cinematic-ensemble-strings': 'studio-strings' };

/** What suits a recording, best first; for one that is not ours, what suits most. */
export const fitsWith = (recordingId) => FITS[ALIKE[recordingId] || recordingId] || FITS['concert-grand-piano'];
