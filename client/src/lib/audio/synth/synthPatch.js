/**
 * A patch is everything that makes an instrument sound the way it does, and nothing else
 * (no id, no channel, no notes). Projects, presets, packs, undo and the audio engine all use this one shape.
 */
import { recordingOf } from '@/config/layers.js';
import { getZenithPreset } from './zenithPresets.js';
import { getPreset } from './presets.js';
import { VOICING } from './voicing.js';
import { applyMacros, cleanMacros } from './macros.js';

// `voicing` is no dial. 0 keeps the sound of a project or preset from before the synths were revoiced; those carry
// no value, so whoever reads them writes 0 (savedPatch, ProjectSerializer). See voicing.js for what the numbers mean.
const SYNTH_KEYS = ['voicing', 'oscillators', 'filter', 'filterEnvelope', 'amplitudeEnvelope', 'effects', 'voiceMode', 'portamento', 'legato', 'masterVolume'];
const SAMPLE_KEYS = [
  'gain', 'pan', 'pitch', 'reverse', 'cutItself',
  'envelopeEnabled', 'attack', 'decay', 'sustain', 'release',
  'releaseShape', // no dial: 'natural' dies away like a string; 'straight' is how every note faded before
  'filterType', 'filterCutoff', 'filterResonance', 'filterKeyTracking',
  'sampleStart', 'sampleEnd', 'loop', 'loopStart', 'loopEnd', 'slices',
  'sampleStartModulation', 'timeStretchEnabled', 'velocityCurveType',
  'vibrato', 'legato', // the left hand of a lead: cents, and notes that slide into each other (see instruments/sample/leadHand.js)
  'thickString', // no dial: { from, note, gain, tone }, keys that play the recording of a lower string; how much harder and darker in dB
  'oneShot', 'chokeGroup', // drums: ring out after the note, silence the others of the group
  'pads', // a drum kit: what each key plays (see instruments/sample/pads.js)
  'back', // what sounds behind the recording (see instruments/layer/back.js)
  'recording', // whose recordings these are, when they are ours (see config/layers.js)
];
const KEYS = {
  zenith: [...SYNTH_KEYS, 'fm', 'transient', 'lfos', 'modSlots', 'macros'],
  vasynth: [...SYNTH_KEYS, 'lfo1', 'modulationMatrix'],
  sample: SAMPLE_KEYS,
};

export const isSynth = (type) => type === 'zenith' || type === 'vasynth';
export const patchKeys = (type) => KEYS[type] || [];

const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

const OSC = { enabled: false, waveform: 'sawtooth', level: 0.25, octave: 0, semitone: 0, detune: 0, pulseWidth: 0.5, unisonVoices: 1, unisonDetune: 0, unisonSpread: 0 };
// Nova oscillators can glide towards a second waveform
const MORPH = { waveformB: '', morph: 0 };
const SUPERSAW = { unisonVoices: 7, unisonDetune: 50, unisonSpread: 50 };
const ENV = { delay: 0, attack: 0.01, hold: 0, decay: 0.2, sustain: 0.8, release: 0.4, velocitySensitivity: 0.7 };
const FILTER = { type: 'lowpass', cutoff: 2000, resonance: 1, envelopeAmount: 0, velocitySensitivity: 0.5, keyTracking: 0, drive: 0 };
const FX = { drive: 0, eq: { low: 0, mid: 0, high: 0 }, chorus: { mix: 0 }, delay: { wet: 0 }, reverb: { wet: 0, roomType: 'hall' }, trim: 0 };
// Nova spells these out, so that a macro has something to start from (the same values SynthMasterFX falls back to)
const NOVA_FX = { chorus: { rate: 0.65 }, delay: { timeLeft: 0.25, timeRight: 0.375, feedback: 0.32 } };
const FM = { enabled: false, ratio: 2, depth: 0, decay: 0.25, sustain: 0, waveform: 'sine', targetOsc: 0 };
const TRANSIENT = { enabled: false, type: 'click', level: 0, decay: 0.02, freq: 2000, q: 1 };

// A sampler nobody has touched
const SAMPLE = {
  gain: 1, pan: 0, pitch: 0, reverse: false,
  envelopeEnabled: false, attack: 0, decay: 0, sustain: 100, release: 50, releaseShape: 'straight',
  filterType: 'lowpass', filterCutoff: 20000, filterResonance: 1, filterKeyTracking: 0,
  sampleStart: 0, sampleEnd: 1, loop: false, slices: [],
  sampleStartModulation: { enabled: false, source: 'envelope', depth: 0.5 }, timeStretchEnabled: false, velocityCurveType: 'linear',
  back: null,
  vibrato: null, legato: false, thickString: null, // nobody's left hand, said out loud so that it can be taken away again
};

// An LFO nobody uses is stored at 0 Hz; give it a usable speed so it moves once it is routed
const lfo = (l = {}) => {
  const frequency = l.frequency ?? l.rate;
  return { waveform: 'sine', depth: 0, tempoSync: false, tempoSyncRate: '1/4', ...l, frequency: frequency > 0 ? frequency : 2 };
};
const effects = (...layers) => layers.filter(Boolean).reduce((all, fx) => {
  const next = { ...all };
  for (const [k, x] of Object.entries(fx)) if (x !== undefined) next[k] = x && typeof x === 'object' ? { ...all[k], ...x } : x;
  return next;
}, FX);
/** Volt patches saved by the old panel kept eq, chorus, delay and reverb outside `effects`. */
const looseEffects = ({ eq, chorus, delay, reverb } = {}) => ({ eq, chorus, delay, reverb });
const full = (x) => Boolean(x) && typeof x === 'object' && Object.keys(x).length > 0;

const NOBODY = new Set(['back', 'vibrato', 'thickString']);

/** Only the sound keys that are set on `source`: what goes into a saved project. */
export function pickPatch(type, source) {
  const patch = {};
  // No back and no hand are null in the studio, so that they can be taken away; a project then says nothing. An instrument carries
  // its recordings themselves, and only a sound that is kept without them has to say which ones it was made with
  const spared = (key) => (NOBODY.has(key) && source[key] === null) || (key === 'recording' && source.multiSamples);
  for (const key of patchKeys(type)) if (source?.[key] !== undefined && !spared(key)) patch[key] = copy(source[key]);
  return patch;
}

/** The complete sound of an instrument: its factory preset with the instrument's own changes on top. */
export function readPatch(type, source = {}) {
  const own = pickPatch(type, source);
  if (!isSynth(type)) {
    const recording = recordingOf(source);
    return { ...copy(SAMPLE), cutItself: !source?.multiSamples?.length, ...own, ...(recording && { recording }) };
  }
  const { voicing = VOICING } = own;
  const base = (type === 'zenith' ? getZenithPreset : getPreset)(source.presetName, voicing) || {};
  const layer = (key, defaults) => ({ ...defaults, ...base[key], ...own[key] });
  const oscillators = own.oscillators?.length ? own.oscillators : base.oscillators || [];
  const patch = {
    voicing,
    oscillators: Array.from({ length: type === 'zenith' ? 4 : 3 }, (_, i) => ({ ...OSC, ...(type === 'zenith' && MORPH), ...(oscillators[i]?.waveform === 'supersaw' && SUPERSAW), ...oscillators[i] })),
    filter: layer('filter', FILTER),
    filterEnvelope: layer('filterEnvelope', ENV),
    amplitudeEnvelope: layer('amplitudeEnvelope', ENV),
    effects: effects(type === 'zenith' && NOVA_FX, looseEffects(base), base.effects, own.effects, type === 'vasynth' && looseEffects(source)),
    voiceMode: own.voiceMode ?? base.voiceMode ?? 'poly',
    portamento: own.portamento ?? base.portamento ?? 0,
    legato: own.legato ?? base.legato ?? false,
    masterVolume: own.masterVolume ?? base.masterVolume ?? 0.7,
  };
  if (type === 'zenith') {
    const lfos = own.lfos || base.lfos || [];
    // Presets shared by the old panel used the name `modulation`
    const slots = own.modSlots || (Array.isArray(source.modulation) ? copy(source.modulation) : null) || base.modulation || base.modSlots || [];
    Object.assign(patch, {
      fm: layer('fm', FM),
      transient: layer('transient', TRANSIENT),
      lfos: Array.from({ length: 4 }, (_, i) => lfo(lfos[i])),
      modSlots: slots.filter((s) => s && (s.enabled || s.source || s.destination)),
      macros: cleanMacros(own.macros || base.macros),
    });
  } else {
    patch.lfo1 = lfo({ target: base.lfoTarget || 'filter.cutoff', ...base.lfo, ...own.lfo1 });
    patch.modulationMatrix = own.modulationMatrix || base.modulationMatrix || [];
  }
  return copy(patch);
}

/** The same for a sound that was stored somewhere: a preset, a pack, a download. */
export const savedPatch = (type, stored) => readPatch(type, { voicing: 0, ...stored });

/** Does this instrument carry changes of its own, or does it simply play its factory preset? */
const hasOwnSound = (type, source) => isSynth(type) && (KEYS[type].some((k) => source?.[k] !== undefined)
  || (type === 'vasynth' && Object.values(looseEffects(source)).some(full)));

/** The patch in the shape the synth voices load, or null when the factory preset plays unchanged. */
export function patchToPreset(type, source) {
  if (!hasOwnSound(type, source)) return null;
  const { modSlots, lfo1, macros, ...rest } = applyMacros(readPatch(type, source)); // eslint-disable-line no-unused-vars
  return type === 'zenith' ? { ...rest, modulation: modSlots } : { ...rest, lfo: lfo1, lfoTarget: lfo1.target };
}

/** The message a running instrument understands. `keys` limits it to the sections that changed. */
export function patchToEngine(type, patch, keys = patchKeys(type)) {
  const names = isSynth(type) ? { oscillators: 'oscillatorSettings', filter: 'filterSettings' } : {};
  const sound = applyMacros(patch);
  const message = {};
  for (const key of keys) if (key !== 'macros' && sound[key] !== undefined) message[names[key] || key] = sound[key];
  return message;
}

/** A patch from a file or another user: known keys only, no broken numbers, nothing oversized. */
export function cleanPatch(type, source) {
  const clean = (x, depth = 0) => {
    if (typeof x === 'number') return Number.isFinite(x) ? x : undefined;
    if (typeof x === 'string') return x.length <= 1000 ? x : undefined;
    if (typeof x === 'boolean') return x;
    if (!x || typeof x !== 'object' || depth > 4) return undefined;
    if (Array.isArray(x)) return x.slice(0, 32).map((y) => clean(y, depth + 1)).filter((y) => y !== undefined);
    return Object.fromEntries(Object.entries(x).slice(0, 40).map(([k, y]) => [k, clean(y, depth + 1)]).filter(([, y]) => y !== undefined));
  };
  return clean(pickPatch(type, { ...source, modSlots: source?.modSlots ?? source?.modulation }));
}
