import { ZENITH_SYNTH_PRESETS } from './instrumentCategories';

/**
 * Names on screen. One or two words, and the last word says what it is ("Felt Piano", "Reese Bass"),
 * so a row can be read at a glance and gets the right drawing. `presetName` in projects is a lookup key and stays.
 */
const LABELS = Object.fromEntries(
  Object.values(ZENITH_SYNTH_PRESETS).flatMap((g) => g.presets.map((p) => [p.presetName, p.name])));

/** What to print for a stored preset key. */
export const presetLabel = (key) => LABELS[key] || key || '';

/** The engine behind an instrument. */
export const engineName = (inst) => {
  if (inst?.type === 'zenith') return 'Nova';
  if (inst?.type === 'vasynth') return 'Volt';
  if (inst?.type === 'synth') return 'Forge';
  if (inst?.pads) return 'Drum Kit';
  if (inst?.back) return 'Layered';
  return 'Sampler';
};

/** "TR_punch-kick 01.wav" -> "TR punch kick 01" */
export const nameFromFile = (file) => String(file || '')
  .split(/[\\/]/).pop()
  .replace(/\.(wav|mp3|ogg|flac|aiff?|m4a|webm)$/i, '')
  .replace(/[_\-\s]+/g, ' ')
  .trim()
  .replace(/^\p{Ll}/u, (c) => c.toUpperCase());

// First match wins, so the narrower word comes first ("open hat" before "hat", "bas" after "brass")
const KINDS = [
  ['voice', /\bchoir\b|\bkoro\b/], // before the hats: a choir can sing "oh"
  ['open-hat', /open ?-?_?(hi ?-?)?hat|\bohh?\b|açık (hi|zil)/],
  ['hat', /hi ?-?_?hat|\bhats?\b|\bhh\b|\bchh\b/],
  ['kick', /kick|\bbd\b|bass ?drum|davul/],
  ['snare', /snare|\bsd\b|trampet/],
  ['clap', /clap|snap|alkış|şıklat/],
  ['rim', /\brim|(side|cross) ?stick/],
  ['cymbal', /crash|ride|cymbal|splash|\bzil/],
  ['sub', /808|\bsub\b/],
  ['drum', /\btoms?\b|perc|conga|bongo|shaker|tamb|cowbell|tumba|cabasa|claves|guiro|triangle|woodblock|darbuka|bendir|\bdef\b|kaşık|kasik|drum/],
  ['kalimba', /kalimba|mbira/],
  ['mallet', /marimba|xylo|vibraphone|mallet/],
  ['harp', /\bharp\b|\barp\b(?! lead)/],
  ['organ', /organ|\borg\b/],
  ['bell', /bell|glocken|celesta|chime|\bçan\b/],
  ['guitar', /guitar|gitar|nylon|\bgtr\b|ukulele|bağlama|santur/],
  ['strings', /string|violin|cello|viola|keman|yaylı/],
  ['flute', /flute|flüt|\bney\b|recorder|piccolo/],
  ['brass', /brass|trumpet|horn|trombone|\bsax/],
  ['sub', /bass|\bbas\b|reese|donk/],
  ['voice', /choir|voice|vocal|\bvox\b|koro|vokal|\bses\b/],
  ['pad', /\bpad\b|atmos|ambien/],
  ['pluck', /pluck/],
  ['lead', /lead|\bsaw\b|supersaw|hyper ?saw|acid|glide/],
  ['fx', /\bfx\b|impact|riser|sweep|downlifter|siren|\bhit\b/],
  ['keys', /keys|rhodes|wurli|e\.? ?piano|electric piano|clav/],
  ['piano', /piano|piyano|grand/],
];

/** Which drawing fits: the name first, then the preset, the sample file, and last the engine. */
export function instrumentKind(of) {
  if (!of) return 'synth';
  const { name, presetName, url, type, multiSamples, pads, back } = typeof of === 'string' ? { name: of } : of;
  if (pads) return 'drum';
  const file = url && !/^(data|blob):/.test(url) ? url.split('/').pop() : '';
  // A layered sound has a name of its own; the folder of its recordings says what is played
  const folder = back && multiSamples?.[0]?.url?.split('/').at(-2);
  for (const text of [name, presetName, file, folder]) {
    // "_" counts as a letter for \b, so split on it
    const t = (text || '').toLocaleLowerCase('en').replace(/_/g, ' ');
    const hit = t && KINDS.find(([, words]) => words.test(t));
    if (hit) return hit[0];
  }
  if (multiSamples?.length) return 'keys';
  return type && type !== 'sample' ? 'synth' : 'wave';
}

const NEAREST = { clap: 'snare', rim: 'snare', 'open-hat': 'hat' };

/** The key a step of this channel plays: middle C, or in a drum kit the drum the channel is named after, else the first one. */
export function stepKey(instrument) {
  const pads = instrument?.pads;
  if (!pads?.length) return 'C4';
  const kind = instrumentKind({ ...instrument, pads: null });
  const pad = (wanted) => wanted && pads.find(({ name }) => instrumentKind(name || '') === wanted);
  return (pad(kind) || pad(NEAREST[kind]) || pads[0]).note;
}

const DRUM = /kick|snare|clap|snap|hat|hh|rim|tom|perc|cow ?bell|conga|clave|maraca|shaker|cymbal|crash|ride/i;

/** A recorded 808 that is played as a bass line, not one of the drums of that machine. */
export const isBass808 = ({ type = 'sample', name = '', multiSamples, pads }) => type === 'sample' && !multiSamples?.length && !pads
  && /808/.test(name) && !DRUM.test(name);
