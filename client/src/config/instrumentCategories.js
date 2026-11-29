import { INSTRUMENT_TYPES } from './constants';

/**
 * 🎹 INSTRUMENT CATEGORIES
 *
 * Playable melodic & studio instruments for DAWG Channel Rack.
 * Note: Drum one-shots live in the File Browser (drag-and-drop onto Channel Rack)
 * and are intentionally excluded from the Add Instrument browser.
 */

export const INSTRUMENT_CATEGORIES = {
  SAMPLER: 'sampler', // Kept for backward compatibility with single-sample drag-and-drop
  ZENITH_SYNTH: 'zenithSynth',
  MULTI_SAMPLER: 'multiSampler',
  VA_SYNTH: 'vaSynth',
  AI_INSTRUMENT: 'aiInstrument',
};

/**
 * Ordered engines displayed inside the Add Instrument browser.
 * Unified flagship architecture: DAWG Nova (all synths) + Studio Sampler (multi-sampled) + AI Instrument.
 * (Legacy VA_SYNTH & SAMPLER stay exported for saved-project backward compatibility.)
 */
export const PICKER_CATEGORIES = [
  INSTRUMENT_CATEGORIES.ZENITH_SYNTH,
  INSTRUMENT_CATEGORIES.MULTI_SAMPLER,
  INSTRUMENT_CATEGORIES.AI_INSTRUMENT,
];

export const CATEGORY_INFO = {
  [INSTRUMENT_CATEGORIES.SAMPLER]: {
    name: 'Sampler',
    icon: '🥁',
    description: 'Single sample instruments (dragged from File Browser)',
    engine: 'SingleSampleInstrument',
  },
  [INSTRUMENT_CATEGORIES.ZENITH_SYNTH]: {
    name: 'DAWG Nova',
    icon: '⚡',
    description: 'Flagship wavetable, FM & stereo FX workstation (Keys, Plucks, Leads, Pads, 808)',
    engine: 'ZenithSynthInstrument',
  },
  [INSTRUMENT_CATEGORIES.MULTI_SAMPLER]: {
    name: 'Studio Sampler',
    icon: '🎹',
    description: 'Multi-sampled acoustic & electro-mechanical instruments',
    engine: 'MultiSampleInstrument',
  },
  [INSTRUMENT_CATEGORIES.VA_SYNTH]: {
    name: 'DAWG Volt',
    icon: '🎛️',
    description: 'Classic analog mono/poly synthesizer with warm stereo FX',
    engine: 'VASynthInstrument_v2',
  },
  [INSTRUMENT_CATEGORIES.AI_INSTRUMENT]: {
    name: 'AI Instrument',
    icon: '✨',
    description: 'Generate bespoke playable instruments with AI (text-to-audio)',
    engine: 'AIInstrument',
  },
};

// =========================================================================
// 🥁 LEGACY SAMPLER PRESETS (Not shown in Instrument Picker — drums come from File Browser)
// =========================================================================
export const SAMPLER_PRESETS = {};

// =========================================================================
// 🎹 STUDIO SAMPLER (MULTI-SAMPLED ACOUSTIC & ELECTRO-MECHANICAL)
// =========================================================================
const makeNineKeyMap = (folder) => [
  { url: `/audio/samples/instruments/${folder}/C2.wav`, note: 'C2', midiNote: 36 },
  { url: `/audio/samples/instruments/${folder}/F2.wav`, note: 'F2', midiNote: 41 },
  { url: `/audio/samples/instruments/${folder}/C3.wav`, note: 'C3', midiNote: 48 },
  { url: `/audio/samples/instruments/${folder}/F3.wav`, note: 'F3', midiNote: 53 },
  { url: `/audio/samples/instruments/${folder}/C4.wav`, note: 'C4', midiNote: 60 },
  { url: `/audio/samples/instruments/${folder}/F4.wav`, note: 'F4', midiNote: 65 },
  { url: `/audio/samples/instruments/${folder}/C5.wav`, note: 'C5', midiNote: 72 },
  { url: `/audio/samples/instruments/${folder}/F5.wav`, note: 'F5', midiNote: 77 },
  { url: `/audio/samples/instruments/${folder}/C6.wav`, note: 'C6', midiNote: 84 },
];

export const MULTI_SAMPLER_PRESETS = {
  acoustic: {
    name: 'Acoustic',
    presets: [
      {
        id: 'concert-grand-piano',
        name: 'Concert Grand Piano',
        color: '#f59e0b',
        // Full 19-sample chromatic central octave + full 8-octave coverage!
        multiSamples: [
          { url: '/audio/samples/instruments/piano/C1.ogg', note: 'C1', midiNote: 24 },
          { url: '/audio/samples/instruments/piano/C2.ogg', note: 'C2', midiNote: 36 },
          { url: '/audio/samples/instruments/piano/C3.ogg', note: 'C3', midiNote: 48 },
          { url: '/audio/samples/instruments/piano/C4.ogg', note: 'C4', midiNote: 60 },
          { url: '/audio/samples/instruments/piano/Cs4.ogg', note: 'C#4', midiNote: 61 },
          { url: '/audio/samples/instruments/piano/D4.ogg', note: 'D4', midiNote: 62 },
          { url: '/audio/samples/instruments/piano/Ds4.ogg', note: 'D#4', midiNote: 63 },
          { url: '/audio/samples/instruments/piano/E4.ogg', note: 'E4', midiNote: 64 },
          { url: '/audio/samples/instruments/piano/F4.ogg', note: 'F4', midiNote: 65 },
          { url: '/audio/samples/instruments/piano/Fs4.ogg', note: 'F#4', midiNote: 66 },
          { url: '/audio/samples/instruments/piano/G4.ogg', note: 'G4', midiNote: 67 },
          { url: '/audio/samples/instruments/piano/Gs4.ogg', note: 'G#4', midiNote: 68 },
          { url: '/audio/samples/instruments/piano/A4.ogg', note: 'A4', midiNote: 69 },
          { url: '/audio/samples/instruments/piano/As4.ogg', note: 'A#4', midiNote: 70 },
          { url: '/audio/samples/instruments/piano/B4.ogg', note: 'B4', midiNote: 71 },
          { url: '/audio/samples/instruments/piano/C5.ogg', note: 'C5', midiNote: 72 },
          { url: '/audio/samples/instruments/piano/C6.ogg', note: 'C6', midiNote: 84 },
          { url: '/audio/samples/instruments/piano/C7.ogg', note: 'C7', midiNote: 96 },
          { url: '/audio/samples/instruments/piano/C8.ogg', note: 'C8', midiNote: 108 },
        ],
      },
      {
        id: 'velvet-rhodes-mk1',
        name: 'Velvet Rhodes MK1',
        color: '#a855f7',
        multiSamples: makeNineKeyMap('rhodes'),
      },
      {
        id: 'acoustic-nylon-guitar',
        name: 'Acoustic Nylon Guitar',
        color: '#10b981',
        multiSamples: makeNineKeyMap('nylon'),
      },
      {
        id: 'cinematic-ensemble-strings',
        name: 'Cinematic Strings',
        color: '#3b82f6',
        multiSamples: makeNineKeyMap('strings'),
      },
    ],
  },
};

// =========================================================================
// ⚡ DAWG NOVA (FLAGSHIP WAVETABLE + FM + STEREO FX WORKSTATION)
// =========================================================================
export const ZENITH_SYNTH_PRESETS = {
  keys: {
    name: 'Keys & Bells',
    presets: [
      { id: 'nova-crystal-fm-keys', name: 'Crystal FM Keys', presetName: 'Crystal FM Keys', color: '#38bdf8' },
      { id: 'nova-midnight-rhodes', name: 'Midnight Rhodes', presetName: 'Midnight Rhodes', color: '#a855f7' },
      { id: 'nova-felt-lofi-piano', name: 'Felt Lo-Fi Piano', presetName: 'Felt Lo-Fi Piano', color: '#f59e0b' },
      { id: 'nova-gospel-b3-organ', name: 'Gospel B3 Organ', presetName: 'Gospel B3 Organ', color: '#f97316' },
      { id: 'nova-nexus-glass-bell', name: 'Nexus Glass Bell', presetName: 'Nexus Glass Bell', color: '#22d3ee' },
      { id: 'nova-afro-kalimba', name: 'Afro Kalimba', presetName: 'Afro Kalimba', color: '#14b8a6' },
    ],
  },
  pluck: {
    name: 'Plucks & Arps',
    presets: [
      { id: 'nova-skyline-trance-pluck', name: 'Skyline Trance Pluck', presetName: 'Skyline Trance Pluck', color: '#ec4899' },
      { id: 'nova-harp-arpeggio', name: 'Harp Arpeggio', presetName: 'Harp Arpeggio', color: '#818cf8' },
      { id: 'nova-cyber-marimba', name: 'Cyber Marimba', presetName: 'Cyber Marimba', color: '#06b6d4' },
      { id: 'nova-muted-guitar-pluck', name: 'Muted Guitar Pluck', presetName: 'Muted Guitar Pluck', color: '#10b981' },
    ],
  },
  lead: {
    name: 'Leads',
    presets: [
      { id: 'nova-stadium-supersaw', name: 'Stadium Supersaw', presetName: 'Stadium Supersaw', color: '#f43f5e' },
      { id: 'nova-anthem-trance-lead', name: 'Anthem Trance Lead', presetName: 'Anthem Trance Lead', color: '#fb7185' },
      { id: 'nova-west-coast-glide', name: 'West Coast Glide', presetName: 'West Coast Glide', color: '#c084fc' },
      { id: 'nova-jupiter-brass-lead', name: 'Jupiter Brass Lead', presetName: 'Jupiter Brass Lead', color: '#f59e0b' },
      { id: 'nova-prophet-analog-lead', name: 'Prophet Analog Lead', presetName: 'Prophet Analog Lead', color: '#fb923c' },
      { id: 'nova-tb303-acid', name: 'TB-303 Acid', presetName: 'TB-303 Acid', color: '#ef4444' },
    ],
  },
  pad: {
    name: 'Pads & Choirs',
    presets: [
      { id: 'nova-angelic-choir-pad', name: 'Angelic Choir Pad', presetName: 'Angelic Choir Pad', color: '#8b5cf6' },
      { id: 'nova-juno-dream-pad', name: 'Juno Dream Pad', presetName: 'Juno Dream Pad', color: '#6366f1' },
      { id: 'nova-lush-horizon-strings', name: 'Lush Horizon Strings', presetName: 'Lush Horizon Strings', color: '#3b82f6' },
      { id: 'nova-dark-noir-atmos', name: 'Dark Noir Atmos', presetName: 'Dark Noir Atmos', color: '#64748b' },
      { id: 'nova-ethereal-glass-pad', name: 'Ethereal Glass Pad', presetName: 'Ethereal Glass Pad', color: '#0ea5e9' },
    ],
  },
  bass: {
    name: 'Bass & 808',
    presets: [
      { id: 'nova-spinz-808-sub', name: 'Spinz 808 Sub', presetName: 'Spinz 808 Sub', color: '#ef4444' },
      { id: 'nova-dark-neuro-reese', name: 'Dark Neuro Reese', presetName: 'Dark Neuro Reese', color: '#9333ea' },
      { id: 'nova-future-house-donk', name: 'Future House Donk', presetName: 'Future House Donk', color: '#ec4899' },
      { id: 'nova-moog-punch-bass', name: 'Moog Punch Bass', presetName: 'Moog Punch Bass', color: '#f97316' },
    ],
  },
  fx: {
    name: 'FX',
    presets: [
      { id: 'nova-cinematic-impact', name: 'Cinematic Impact', presetName: 'Cinematic Impact', color: '#4f46e5' },
    ],
  },
};

// =========================================================================
// 🎛️ DAWG VOLT (CLASSIC ANALOG MONO / POLY SYNTH — CURATED ESSENTIALS)
// =========================================================================
export const VA_SYNTH_PRESETS = {
  keys: {
    name: 'Keys',
    presets: [
      { id: 'volt-velvet-epiano', name: 'Velvet E.Piano', presetName: 'E. Piano', color: '#c084fc' },
      { id: 'volt-vintage-organ', name: 'Vintage Organ', presetName: 'Organ', color: '#fb923c' },
    ],
  },
  pluck: {
    name: 'Pluck',
    presets: [
      { id: 'volt-analog-pluck', name: 'Analog Pluck', presetName: 'Pluck', color: '#f472b6' },
    ],
  },
  lead: {
    name: 'Lead',
    presets: [
      { id: 'volt-prophet-lead', name: 'Prophet Lead', presetName: 'Classic Lead', color: '#fb7185' },
      { id: 'volt-tb303-acid', name: 'TB-303 Acid', presetName: 'Acid Lead', color: '#ef4444' },
    ],
  },
  pad: {
    name: 'Pad',
    presets: [
      { id: 'volt-juno-warm-pad', name: 'Juno Warm Pad', presetName: 'Warm Pad', color: '#818cf8' },
      { id: 'volt-analog-strings', name: 'Analog Strings', presetName: 'Strings', color: '#60a5fa' },
    ],
  },
  bass: {
    name: 'Bass',
    presets: [
      { id: 'volt-moog-sub-bass', name: 'Moog Sub Bass', presetName: 'Sub Bass', color: '#38bdf8' },
      { id: 'volt-808-analog', name: '808 Analog', presetName: '808 Bass', color: '#a855f7' },
      { id: 'volt-reese-drive', name: 'Reese Drive', presetName: 'Reese Bass', color: '#c026d3' },
    ],
  },
};

/**
 * Helper to create instrument from preset
 */
export function createInstrumentFromPreset(category, preset, options = {}) {
  const { mixerTrackId = null, customName = null } = options;

  const baseInstrument = {
    id: preset.id || `${category}_${Date.now()}`,
    name: customName || preset.name,
    color: preset.color || '#888888',
  };

  if (mixerTrackId) {
    baseInstrument.mixerTrackId = mixerTrackId;
  }

  switch (category) {
    case INSTRUMENT_CATEGORIES.SAMPLER:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.SAMPLE,
        url: preset.url,
        baseNote: preset.baseNote || 60,
      };

    case INSTRUMENT_CATEGORIES.MULTI_SAMPLER:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.SAMPLE,
        multiSamples: preset.multiSamples,
      };

    case INSTRUMENT_CATEGORIES.VA_SYNTH:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.VASYNTH,
        presetName: preset.presetName,
      };

    case INSTRUMENT_CATEGORIES.ZENITH_SYNTH:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.ZENITH,
        presetName: preset.presetName,
      };

    case INSTRUMENT_CATEGORIES.AI_INSTRUMENT:
      throw new Error('AI instruments must be created via AI Instrument Panel');

    default:
      throw new Error(`Unknown category: ${category}`);
  }
}

/**
 * Get all presets for a category
 */
export function getPresetsForCategory(category) {
  switch (category) {
    case INSTRUMENT_CATEGORIES.SAMPLER:
      return SAMPLER_PRESETS;
    case INSTRUMENT_CATEGORIES.MULTI_SAMPLER:
      return MULTI_SAMPLER_PRESETS;
    case INSTRUMENT_CATEGORIES.VA_SYNTH:
      return VA_SYNTH_PRESETS;
    case INSTRUMENT_CATEGORIES.ZENITH_SYNTH:
      return ZENITH_SYNTH_PRESETS;
    case INSTRUMENT_CATEGORIES.AI_INSTRUMENT:
      return {};
    default:
      return {};
  }
}

export const AI_INSTRUMENT_PRESETS = {
  quickStart: {
    name: 'Quick Start',
    presets: [],
  },
};
