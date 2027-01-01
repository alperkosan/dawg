/**
 * DAWG Volt (VA Synth Engine) Factory Presets
 *
 * Focused, classic analog mono/poly synth patches enhanced with custom analog
 * wavetables (warm_saw, juno_pulse, rhodes_tine, sub_warm, acid_303, etc.)
 * and dialed-in built-in Studio Stereo FX (Drive, EQ, Dimension Chorus, Delay, Reverb).
 */

import { VOICING, organsInTune, roomyDrive } from './voicing.js';
import { changed, voltOrgan } from './organs.js';
import { VOLT_DRIVE_GAIN_DB, VOLT_HEADROOM_DB, VOLT_TRIMS } from './presetTrims.js';

const osc = (overrides = {}) => ({
  enabled: true,
  waveform: 'warm_saw',
  detune: 0,
  octave: 0,
  semitone: 0,
  level: 0.45,
  pulseWidth: 0.5,
  unisonVoices: 1,
  unisonDetune: 0,
  unisonSpread: 0,
  ...overrides,
});

const off = () => osc({ enabled: false, waveform: 'sine', level: 0 });

export const SYNTH_PRESETS = {
  // ===== KEYS =====
  'E. Piano': {
    oscillators: [
      osc({ waveform: 'rhodes_tine', level: 0.62 }),
      osc({ waveform: 'fm_epiano', octave: 1, detune: 5, level: 0.22 }),
      osc({ waveform: 'sine', detune: -3, level: 0.3 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 2400,
      resonance: 1.1,
      envelopeAmount: 3400,
      velocitySensitivity: 0.85,
      drive: 0.16,
    },
    filterEnvelope: { attack: 0.002, decay: 0.42, sustain: 0.22, release: 0.65, velocitySensitivity: 0.75 },
    amplitudeEnvelope: { attack: 0.003, decay: 0.85, sustain: 0.34, release: 0.95, velocitySensitivity: 0.88 },
    lfo: { frequency: 0, depth: 0, waveform: 'sine' },
    effects: {
      drive: 0.18,
      eq: { low: 2.0, mid: 0.5, high: 1.8 },
      chorus: { mix: 0.45, rate: 0.58, depth: 0.003 },
      delay: { wet: 0.18, timeLeft: 0.25, timeRight: 0.375, feedback: 0.28, filterFreq: 3800 },
      reverb: { wet: 0.32, roomType: 'plate', damping: 6200 },
    },
    voiceMode: 'poly',
    cutItself: false,
    masterVolume: 0.74,
  },

  'Organ': {
    oscillators: [
      osc({ waveform: 'organ_drawbar', level: 0.58 }),
      osc({ waveform: 'organ_drawbar', octave: 1, detune: 4, level: 0.24 }),
      osc({ waveform: 'sine', octave: -1, level: 0.32 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 3800,
      resonance: 0.8,
      envelopeAmount: 900,
      velocitySensitivity: 0.3,
      drive: 0.26,
    },
    filterEnvelope: { attack: 0.003, decay: 0.12, sustain: 0.92, release: 0.2, velocitySensitivity: 0.25 },
    amplitudeEnvelope: { attack: 0.004, decay: 0.08, sustain: 0.96, release: 0.18, velocitySensitivity: 0.35 },
    lfo: { frequency: 0, depth: 0, waveform: 'sine' },
    effects: {
      drive: 0.3,
      eq: { low: 2.0, mid: 1.5, high: 0.8 },
      chorus: { mix: 0.52, rate: 4.4, depth: 0.0022 },
      delay: { wet: 0.08, timeLeft: 0.24, timeRight: 0.36, feedback: 0.2, filterFreq: 3400 },
      reverb: { wet: 0.28, roomType: 'room', damping: 5400 },
    },
    voiceMode: 'poly',
    cutItself: false,
    masterVolume: 0.72,
  },

  // ===== PLUCK & LEADS =====
  'Pluck': {
    oscillators: [
      osc({ waveform: 'nylon_pluck', level: 0.54, unisonVoices: 3, unisonDetune: 18, unisonSpread: 72 }),
      osc({ waveform: 'juno_pulse', octave: 1, detune: -6, level: 0.24 }),
      osc({ waveform: 'crystal_bell', octave: 1, detune: 5, level: 0.16 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 680,
      resonance: 2.2,
      envelopeAmount: 6200,
      velocitySensitivity: 0.85,
      drive: 0.12,
    },
    filterEnvelope: { attack: 0.001, decay: 0.22, sustain: 0.08, release: 0.32, velocitySensitivity: 0.8 },
    amplitudeEnvelope: { attack: 0.002, decay: 0.34, sustain: 0.06, release: 0.42, velocitySensitivity: 0.85 },
    lfo: { frequency: 0, depth: 0, waveform: 'sine' },
    effects: {
      drive: 0.12,
      eq: { low: 0, mid: 1.2, high: 2.6 },
      chorus: { mix: 0.34, rate: 0.75, depth: 0.0024 },
      delay: { wet: 0.34, timeLeft: 0.238, timeRight: 0.357, feedback: 0.4, filterFreq: 5400 },
      reverb: { wet: 0.36, roomType: 'plate', damping: 7200 },
    },
    voiceMode: 'poly',
    cutItself: false,
    masterVolume: 0.74,
  },

  'Classic Lead': {
    oscillators: [
      osc({ waveform: 'warm_saw', level: 0.54, unisonVoices: 3, unisonDetune: 20, unisonSpread: 65 }),
      osc({ waveform: 'juno_pulse', detune: -8, level: 0.38 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.22 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 1200,
      resonance: 3.4,
      envelopeAmount: 4800,
      velocitySensitivity: 0.75,
      drive: 0.24,
    },
    filterEnvelope: { attack: 0.025, decay: 0.32, sustain: 0.42, release: 0.32, velocitySensitivity: 0.65 },
    amplitudeEnvelope: { attack: 0.008, decay: 0.2, sustain: 0.78, release: 0.38, velocitySensitivity: 0.75 },
    lfo: { frequency: 5.2, depth: 0.1, waveform: 'sine' },
    effects: {
      drive: 0.26,
      eq: { low: 0.5, mid: 1.8, high: 2.2 },
      chorus: { mix: 0.34, rate: 0.8, depth: 0.0024 },
      delay: { wet: 0.28, timeLeft: 0.238, timeRight: 0.357, feedback: 0.36, filterFreq: 4800 },
      reverb: { wet: 0.3, roomType: 'plate', damping: 6800 },
    },
    voiceMode: 'mono',
    portamento: 0.055,
    legato: true,
    cutItself: false,
    masterVolume: 0.72,
  },

  'Acid Lead': {
    oscillators: [
      osc({ waveform: 'acid_303', level: 0.68 }),
      osc({ waveform: 'pwm_thin', octave: 0, detune: -5, level: 0.3 }),
      off(),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 380,
      resonance: 8.5,
      envelopeAmount: 5400,
      velocitySensitivity: 0.9,
      drive: 0.45,
    },
    filterEnvelope: { attack: 0.002, decay: 0.19, sustain: 0.08, release: 0.18, velocitySensitivity: 0.85 },
    amplitudeEnvelope: { attack: 0.002, decay: 0.24, sustain: 0.58, release: 0.2, velocitySensitivity: 0.8 },
    lfo: { frequency: 0, depth: 0, waveform: 'sine' },
    effects: {
      drive: 0.46,
      eq: { low: 2.0, mid: 2.4, high: 1.2 },
      chorus: { mix: 0.14, rate: 0.9, depth: 0.0018 },
      delay: { wet: 0.26, timeLeft: 0.178, timeRight: 0.238, feedback: 0.38, filterFreq: 4200 },
      reverb: { wet: 0.18, roomType: 'room', damping: 5200 },
    },
    voiceMode: 'mono',
    portamento: 0.04,
    legato: true,
    cutItself: false,
    masterVolume: 0.74,
  },

  // ===== PADS & STRINGS =====
  'Warm Pad': {
    oscillators: [
      osc({ waveform: 'warm_saw', level: 0.46, unisonVoices: 5, unisonDetune: 24, unisonSpread: 82 }),
      osc({ waveform: 'juno_pulse', detune: -8, level: 0.36 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.22 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 680,
      resonance: 2.0,
      envelopeAmount: 2100,
      velocitySensitivity: 0.35,
      drive: 0.12,
    },
    filterEnvelope: { attack: 0.65, decay: 0.9, sustain: 0.58, release: 1.8, velocitySensitivity: 0.3 },
    amplitudeEnvelope: { attack: 0.55, decay: 0.7, sustain: 0.8, release: 2.0, velocitySensitivity: 0.4 },
    lfo: { frequency: 0.35, depth: 0.14, waveform: 'sine' },
    effects: {
      drive: 0.14,
      eq: { low: 2.2, mid: -0.6, high: 1.4 },
      chorus: { mix: 0.64, rate: 0.5, depth: 0.0036 },
      delay: { wet: 0.22, timeLeft: 0.36, timeRight: 0.52, feedback: 0.36, filterFreq: 3800 },
      reverb: { wet: 0.48, roomType: 'hall', damping: 6400 },
    },
    voiceMode: 'poly',
    cutItself: false,
    masterVolume: 0.68,
  },

  'Strings': {
    oscillators: [
      osc({ waveform: 'strings_ens', level: 0.52, unisonVoices: 5, unisonDetune: 20, unisonSpread: 85 }),
      osc({ waveform: 'strings_ens', octave: 1, detune: 7, level: 0.22 }),
      osc({ waveform: 'warm_saw', octave: -1, detune: -6, level: 0.24 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 1900,
      resonance: 0.9,
      envelopeAmount: 2200,
      velocitySensitivity: 0.45,
      drive: 0.08,
    },
    filterEnvelope: { attack: 0.42, decay: 0.8, sustain: 0.72, release: 1.5, velocitySensitivity: 0.4 },
    amplitudeEnvelope: { attack: 0.38, decay: 0.65, sustain: 0.85, release: 1.7, velocitySensitivity: 0.5 },
    lfo: { frequency: 0.4, depth: 0.08, waveform: 'sine' },
    effects: {
      drive: 0.08,
      eq: { low: 1.5, mid: 0.4, high: 2.2 },
      chorus: { mix: 0.52, rate: 0.55, depth: 0.003 },
      delay: { wet: 0.14, timeLeft: 0.35, timeRight: 0.48, feedback: 0.26, filterFreq: 4800 },
      reverb: { wet: 0.48, roomType: 'hall', damping: 7200 },
    },
    voiceMode: 'poly',
    cutItself: false,
    masterVolume: 0.68,
  },

  // ===== ANALOG BASS =====
  'Sub Bass': {
    oscillators: [
      osc({ waveform: 'sub_warm', octave: -1, level: 0.82 }),
      osc({ waveform: 'sine', octave: -1, level: 0.45 }),
      osc({ waveform: 'triangle', octave: 0, level: 0.14 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 260,
      resonance: 1.2,
      envelopeAmount: 550,
      velocitySensitivity: 0.5,
      drive: 0.3,
    },
    filterEnvelope: { attack: 0.003, decay: 0.16, sustain: 0.2, release: 0.25, velocitySensitivity: 0.45 },
    amplitudeEnvelope: { attack: 0.004, decay: 0.25, sustain: 0.85, release: 0.3, velocitySensitivity: 0.65 },
    lfo: { frequency: 0, depth: 0, waveform: 'sine' },
    effects: {
      drive: 0.32,
      eq: { low: 4.2, mid: 0.8, high: -3.5 },
      chorus: { mix: 0 },
      delay: { wet: 0 },
      reverb: { wet: 0 },
    },
    voiceMode: 'mono',
    portamento: 0.03,
    legato: true,
    cutItself: false,
    masterVolume: 0.85,
  },

  '808 Bass': {
    oscillators: [
      osc({ waveform: 'sub_warm', octave: -1, level: 0.84 }),
      osc({ waveform: 'sine', octave: -1, level: 0.48 }),
      osc({ waveform: 'warm_saw', octave: -1, level: 0.12 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 240,
      resonance: 1.6,
      envelopeAmount: 780,
      velocitySensitivity: 0.6,
      drive: 0.38,
    },
    filterEnvelope: { attack: 0.001, decay: 0.14, sustain: 0.12, release: 0.28, velocitySensitivity: 0.55 },
    amplitudeEnvelope: { attack: 0.002, decay: 1.15, sustain: 0.32, release: 0.4, velocitySensitivity: 0.75 },
    lfo: { frequency: 0, depth: 0, waveform: 'sine' },
    effects: {
      drive: 0.4,
      eq: { low: 4.5, mid: 1.2, high: -3.0 },
      chorus: { mix: 0 },
      delay: { wet: 0 },
      reverb: { wet: 0 },
    },
    voiceMode: 'mono',
    portamento: 0.04,
    legato: true,
    cutItself: false,
    masterVolume: 0.85,
  },

  'Reese Bass': {
    oscillators: [
      osc({ waveform: 'reese_grit', octave: -1, level: 0.56, unisonVoices: 5, unisonDetune: 32, unisonSpread: 60 }),
      osc({ waveform: 'warm_saw', octave: -1, detune: -14, level: 0.4 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.46 }),
    ],
    filter: {
      type: 'lowpass',
      cutoff: 360,
      resonance: 3.4,
      envelopeAmount: 1650,
      velocitySensitivity: 0.7,
      drive: 0.42,
    },
    filterEnvelope: { attack: 0.015, decay: 0.28, sustain: 0.26, release: 0.3, velocitySensitivity: 0.6 },
    amplitudeEnvelope: { attack: 0.008, decay: 0.22, sustain: 0.82, release: 0.28, velocitySensitivity: 0.7 },
    lfo: { frequency: 0.2, depth: 0.18, waveform: 'sine' },
    effects: {
      drive: 0.42,
      eq: { low: 3.5, mid: 1.6, high: -1.5 },
      chorus: { mix: 0.28, rate: 0.45, depth: 0.0026 },
      delay: { wet: 0 },
      reverb: { wet: 0.06, roomType: 'room', damping: 3000 },
    },
    voiceMode: 'mono',
    portamento: 0.05,
    legato: true,
    cutItself: false,
    masterVolume: 0.8,
  },
};

/**
 * Backward-compatibility alias map so older saved projects referencing pruned VA preset names keep playing cleanly.
 */
const LEGACY_VA_ALIASES = {
  'Piano': 'E. Piano',
  'Bass': 'Sub Bass',
  'Supersaw Lead': 'Classic Lead',
  'Lush Pad': 'Warm Pad',
  'Analog Pad': 'Warm Pad',
  'Bell Synth': 'Pluck',
  'Sidechain Lead': 'Classic Lead',
};

/**
 * Get list of preset names
 */
export function getPresetNames() {
  return Object.keys(SYNTH_PRESETS);
}

/**
 * Get preset by name (supports both active DAWG Volt presets and legacy aliases)
 * @param voicing 0 for the sound of old projects, see synthPatch.js
 */
export function getPreset(name, voicing = VOICING) {
  const resolved = SYNTH_PRESETS[name] ? name : (LEGACY_VA_ALIASES[name] || 'E. Piano');
  const preset = SYNTH_PRESETS[resolved];
  if (!preset) return null;
  const headroom = voicing === 0 ? 0 : VOLT_HEADROOM_DB[resolved] ?? 0;
  const masterVolume = preset.masterVolume * 10 ** (-headroom / 20);
  const trim = voicing === 0 ? 0 : VOLT_TRIMS[resolved] - (roomyDrive(voicing) ? VOLT_DRIVE_GAIN_DB[resolved] ?? 0 : 0);
  const sound = { ...preset, masterVolume, voicing, effects: { ...preset.effects, trim } };
  return JSON.parse(JSON.stringify(resolved === 'Organ' && organsInTune(voicing) ? changed(sound, voltOrgan(osc)) : sound));
}

/**
 * Check if preset exists (including legacy aliases)
 */
export function hasPreset(name) {
  return name in SYNTH_PRESETS || name in LEGACY_VA_ALIASES;
}
