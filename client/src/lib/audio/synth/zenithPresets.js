/**
 * DAWG Nova (Zenith Engine) Factory Presets
 *
 * Nexus / Roland Zenology-caliber hybrid presets combining:
 * - 18 custom band-limited Fourier wavetables (WavetableBank)
 * - Multi-voice stereo unison stacks
 * - Per-voice 2-Operator FM shimmer & bell sparkle
 * - Per-voice physical attack transients (hammer, mallet, pick, breath, click)
 * - True 24dB/oct cascaded filtering
 * - Built-in per-preset Studio Stereo FX (Analog Drive, EQ, Dimension Chorus, Ping-Pong Delay, Lush Convolver Reverb)
 */

import { VOICING, organsInTune } from './voicing.js';
import { changed, novaOrgan } from './organs.js';
import { STUDIO_PRESETS } from './studioPresets.js';
import { MOTION_PRESETS } from './motionPresets.js';
import { RECORDED_PRESETS } from './recordedPresets.js';
import { RECORDED_LEADS } from './recordedLeads.js';
import { RECORDED_BASSES } from './recordedBasses.js';
import { RECORDED_KALIMBAS } from './recordedKalimbas.js';
import { factoryMacros } from './zenithMacros.js';
import { drivenBy, oldDriveLoss } from './novaDrive.js';
import { NOVA_TRIMS } from './presetTrims.js';

const IDLE_LFOS = [
  { frequency: 0, depth: 0, waveform: 'sine', tempoSync: false, tempoSyncRate: '1/4' },
  { frequency: 0, depth: 0, waveform: 'sine', tempoSync: false, tempoSyncRate: '1/4' },
  { frequency: 0, depth: 0, waveform: 'sine', tempoSync: false, tempoSyncRate: '1/4' },
  { frequency: 0, depth: 0, waveform: 'sine', tempoSync: false, tempoSyncRate: '1/4' },
];

const osc = (overrides = {}) => ({
  enabled: true,
  waveform: 'warm_saw',
  detune: 0,
  octave: 0,
  semitone: 0,
  level: 0.4,
  pulseWidth: 0.5,
  unisonVoices: 1,
  unisonDetune: 0,
  unisonSpread: 0,
  ...overrides,
});

const lfos = (frequency, extra) => [{ ...IDLE_LFOS[0], frequency, ...extra }, ...IDLE_LFOS.slice(1)];
const route = (source, destination, amount) => ({ enabled: true, source, destination, amount, curve: 'linear' });
// A slow breath on the filter, closed until the Drift macro opens it
const WHEEL = route('mod_wheel', 'filter.cutoff', 0.35);
const DRIFT = [route('lfo_1', 'filter.cutoff', 0)];

const off = () => osc({ enabled: false, waveform: 'sine', level: 0 });

const env = (attack, decay, sustain, release, velocitySensitivity = 0.65) => ({
  delay: 0,
  attack,
  hold: 0,
  decay,
  sustain,
  release,
  velocitySensitivity,
});

export const ZENITH_PRESETS = {
  ...STUDIO_PRESETS,
  ...MOTION_PRESETS,
  ...RECORDED_PRESETS,
  ...RECORDED_LEADS,
  ...RECORDED_BASSES,
  ...RECORDED_KALIMBAS,
  // =========================================================================
  // KEYS & BELLS (Nexus / DX7 / Rhodes / Organ / Kalimba)
  // =========================================================================
  'Crystal FM Keys': {
    oscillators: [
      osc({ waveform: 'fm_epiano', level: 0.56 }),
      osc({ waveform: 'crystal_bell', octave: 1, detune: 5, level: 0.24, unisonVoices: 3, unisonDetune: 14, unisonSpread: 65 }),
      osc({ waveform: 'sine', octave: 0, detune: -4, level: 0.3 }),
      off(),
    ],
    fm: { enabled: true, ratio: 7.0, depth: 1.65, decay: 0.22, sustain: 0.04, waveform: 'sine', targetOsc: 0 },
    transient: { enabled: true, type: 'hammer', level: 0.14, decay: 0.018, freq: 3400, q: 1.8 },
    filter: { type: 'lowpass', cutoff: 3800, resonance: 0.9, envelopeAmount: 5200, velocitySensitivity: 0.8, keyTracking: 0.45, drive: 0.08 },
    filterEnvelope: env(0.002, 0.55, 0.28, 0.8, 0.7),
    amplitudeEnvelope: env(0.003, 0.95, 0.42, 1.15, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.08,
      eq: { low: 1.5, mid: -1.0, high: 2.8 },
      chorus: { mix: 0.42, rate: 0.7, depth: 0.0026 },
      delay: { wet: 0.24, timeLeft: 0.24, timeRight: 0.36, feedback: 0.34, filterFreq: 5200 },
      reverb: { wet: 0.38, roomType: 'plate', damping: 7800 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.74,
  },

  'Midnight Rhodes': {
    oscillators: [
      osc({ waveform: 'rhodes_tine', level: 0.65 }),
      osc({ waveform: 'sine', detune: -3, level: 0.34 }),
      osc({ waveform: 'fm_epiano', octave: 1, detune: 6, level: 0.15 }),
      off(),
    ],
    fm: { enabled: true, ratio: 14.0, depth: 0.65, decay: 0.09, sustain: 0.01, waveform: 'sine', targetOsc: 0 },
    transient: { enabled: true, type: 'hammer', level: 0.16, decay: 0.022, freq: 1850, q: 1.4 },
    filter: { type: 'lowpass', cutoff: 2100, resonance: 1.1, envelopeAmount: 3600, velocitySensitivity: 0.85, keyTracking: 0.35, drive: 0.22 },
    filterEnvelope: env(0.002, 0.48, 0.22, 0.65, 0.75),
    amplitudeEnvelope: env(0.004, 1.1, 0.35, 0.95, 0.88),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.22,
      eq: { low: 2.5, mid: 0.8, high: 1.2 },
      chorus: { mix: 0.48, rate: 0.55, depth: 0.0032 },
      delay: { wet: 0.14, timeLeft: 0.32, timeRight: 0.48, feedback: 0.26, filterFreq: 3200 },
      reverb: { wet: 0.28, roomType: 'room', damping: 5200 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.76,
  },

  'Felt Lo-Fi Piano': {
    oscillators: [
      osc({ waveform: 'lofi_tape', level: 0.64 }),
      osc({ waveform: 'triangle', detune: 9, level: 0.28 }),
      osc({ waveform: 'lofi_tape', octave: -1, detune: -5, level: 0.18 }),
      osc({ waveform: 'pink_noise', level: 0.015 }),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'hammer', level: 0.22, decay: 0.032, freq: 920, q: 1.2 },
    filter: { type: 'lowpass', cutoff: 1450, resonance: 0.7, envelopeAmount: 2100, velocitySensitivity: 0.8, keyTracking: 0.3, drive: 0.18 },
    filterEnvelope: env(0.008, 0.42, 0.18, 0.7, 0.7),
    amplitudeEnvelope: env(0.012, 0.85, 0.26, 1.1, 0.85),
    lfos: [
      { frequency: 0.45, depth: 0.08, waveform: 'sine', tempoSync: false, tempoSyncRate: '1/4' },
      ...IDLE_LFOS.slice(1),
    ],
    modulation: [WHEEL],
    effects: {
      drive: 0.24,
      eq: { low: 2.0, mid: 1.2, high: -3.2 },
      chorus: { mix: 0.36, rate: 0.42, depth: 0.0036 },
      delay: { wet: 0.16, timeLeft: 0.29, timeRight: 0.41, feedback: 0.25, filterFreq: 2100 },
      reverb: { wet: 0.36, roomType: 'room', damping: 3600 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.76,
  },

  'Gospel B3 Organ': {
    oscillators: [
      osc({ waveform: 'organ_drawbar', level: 0.56 }),
      osc({ waveform: 'organ_drawbar', octave: 1, detune: 4, level: 0.24 }),
      osc({ waveform: 'sine', octave: -1, level: 0.32 }),
      osc({ waveform: 'sine', octave: 1, semitone: 7, level: 0.14 }), // 2-2/3' harmonic drawbar
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'click', level: 0.16, decay: 0.012, freq: 3800, q: 1.4 },
    filter: { type: 'lowpass', cutoff: 4200, resonance: 0.8, envelopeAmount: 900, velocitySensitivity: 0.3, keyTracking: 0.2, drive: 0.3 },
    filterEnvelope: env(0.002, 0.15, 0.9, 0.2, 0.3),
    amplitudeEnvelope: env(0.004, 0.08, 0.96, 0.16, 0.35),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.34,
      eq: { low: 2.2, mid: 1.8, high: 0.8 },
      chorus: { mix: 0.55, rate: 4.8, depth: 0.0022 }, // Leslie rotary shimmer!
      delay: { wet: 0.06, timeLeft: 0.22, timeRight: 0.31, feedback: 0.18, filterFreq: 3500 },
      reverb: { wet: 0.28, roomType: 'hall', damping: 5500 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.72,
  },

  'Nexus Glass Bell': {
    oscillators: [
      osc({ waveform: 'crystal_bell', octave: 0, level: 0.52, unisonVoices: 3, unisonDetune: 8, unisonSpread: 58 }),
      osc({ waveform: 'sine', octave: 0, detune: 4, level: 0.38 }),
      osc({ waveform: 'triangle', octave: 1, detune: -5, level: 0.14 }),
      off(),
    ],
    fm: { enabled: true, ratio: 3.0, depth: 0.85, decay: 0.18, sustain: 0.015, waveform: 'sine', targetOsc: 1 },
    transient: { enabled: true, type: 'mallet', level: 0.1, decay: 0.012, freq: 3600, q: 1.8 },
    filter: { type: 'lowpass', cutoff: 3400, resonance: 0.7, envelopeAmount: 3600, velocitySensitivity: 0.8, keyTracking: 0.35, drive: 0 },
    filterEnvelope: env(0.002, 0.75, 0.18, 1.35, 0.75),
    amplitudeEnvelope: env(0.003, 1.25, 0.14, 1.9, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0,
      eq: { low: -1.0, mid: 0.4, high: 0.8 },
      chorus: { mix: 0.24, rate: 0.55, depth: 0.0018 },
      delay: { wet: 0.14, timeLeft: 0.28, timeRight: 0.42, feedback: 0.24, filterFreq: 3800 },
      reverb: { wet: 0.42, roomType: 'plate', damping: 5800 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.62,
  },

  'Afro Kalimba': {
    oscillators: [
      osc({ waveform: 'hollow_wood', level: 0.65 }),
      osc({ waveform: 'sine', octave: 0, detune: 3, level: 0.32 }),
      osc({ waveform: 'triangle', octave: 2, level: 0.12 }),
      off(),
    ],
    fm: { enabled: true, ratio: 4.0, depth: 1.35, decay: 0.08, sustain: 0.01, waveform: 'sine', targetOsc: 0 },
    transient: { enabled: true, type: 'mallet', level: 0.28, decay: 0.014, freq: 2900, q: 3.2 },
    filter: { type: 'lowpass', cutoff: 3400, resonance: 1.4, envelopeAmount: 4200, velocitySensitivity: 0.85, keyTracking: 0.4, drive: 0.1 },
    filterEnvelope: env(0.001, 0.22, 0.12, 0.35, 0.75),
    amplitudeEnvelope: env(0.001, 0.42, 0.04, 0.55, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.12,
      eq: { low: 0.5, mid: 2.4, high: 1.6 },
      chorus: { mix: 0.22, rate: 0.6, depth: 0.002 },
      delay: { wet: 0.28, timeLeft: 0.238, timeRight: 0.357, feedback: 0.36, filterFreq: 4800 },
      reverb: { wet: 0.34, roomType: 'plate', damping: 6400 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.78,
  },

  // Struck like an electric piano, rings out like an organ
  'Shifting Keys': {
    oscillators: [
      osc({ waveform: 'organ_drawbar', waveformB: 'fm_epiano', morph: 0, level: 0.56 }),
      osc({ waveform: 'glass_pad', waveformB: 'rhodes_tine', morph: 0, detune: 6, level: 0.26, unisonVoices: 3, unisonDetune: 12, unisonSpread: 70 }),
      osc({ waveform: 'sine', octave: -1, level: 0.22 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'hammer', level: 0.12, decay: 0.02, freq: 2600, q: 1.6 },
    filter: { type: 'lowpass', cutoff: 2600, resonance: 0.9, envelopeAmount: 3800, velocitySensitivity: 0.8, keyTracking: 0.4, drive: 0.08 },
    filterEnvelope: env(0.002, 1.1, 0.08, 0.7, 0.7),
    amplitudeEnvelope: env(0.003, 1.4, 0.5, 0.9, 0.8),
    lfos: IDLE_LFOS,
    modulation: [route('env_1', 'osc.1.morph', 1), route('env_1', 'osc.2.morph', 1), WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.1,
      eq: { low: 1.0, mid: -0.5, high: 1.8 },
      chorus: { mix: 0.4, rate: 0.6, depth: 0.0028 },
      delay: { wet: 0.16, timeLeft: 0.3, timeRight: 0.45, feedback: 0.3, filterFreq: 4600 },
      reverb: { wet: 0.32, roomType: 'plate', damping: 7000 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.72,
  },

  // =========================================================================
  // PLUCKS & ARPS (Nexus Iconic Trance / Melodic House / Pop)
  // =========================================================================
  'Skyline Trance Pluck': {
    oscillators: [
      osc({ waveform: 'supersaw_bright', level: 0.52, unisonVoices: 5, unisonDetune: 28, unisonSpread: 82 }),
      osc({ waveform: 'juno_pulse', octave: 1, detune: -6, level: 0.26, unisonVoices: 3, unisonDetune: 18, unisonSpread: 65 }),
      osc({ waveform: 'sine', octave: -1, level: 0.24 }),
      off(),
    ],
    fm: { enabled: true, ratio: 2.0, depth: 0.55, decay: 0.09, sustain: 0.01, waveform: 'sine', targetOsc: 2 },
    transient: { enabled: true, type: 'click', level: 0.16, decay: 0.011, freq: 4600, q: 1.5 },
    filter: { type: 'lowpass24', cutoff: 520, resonance: 2.8, envelopeAmount: 7800, velocitySensitivity: 0.85, keyTracking: 0.45, drive: 0.14 },
    filterEnvelope: env(0.001, 0.22, 0.06, 0.32, 0.8),
    amplitudeEnvelope: env(0.001, 0.32, 0.05, 0.42, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.14,
      eq: { low: 0.5, mid: 0.8, high: 3.0 },
      chorus: { mix: 0.3, rate: 0.85, depth: 0.0022 },
      delay: { wet: 0.38, timeLeft: 0.238, timeRight: 0.357, feedback: 0.45, filterFreq: 5600 },
      reverb: { wet: 0.4, roomType: 'hall', damping: 7500 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.74,
  },

  'Harp Arpeggio': {
    oscillators: [
      osc({ waveform: 'nylon_pluck', level: 0.58, unisonVoices: 3, unisonDetune: 8, unisonSpread: 55 }),
      osc({ waveform: 'crystal_bell', octave: 1, level: 0.22 }),
      osc({ waveform: 'sine', octave: 0, level: 0.24 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'pick', level: 0.2, decay: 0.015, freq: 3600, q: 2.1 },
    filter: { type: 'lowpass', cutoff: 2200, resonance: 1.1, envelopeAmount: 5200, velocitySensitivity: 0.8, keyTracking: 0.4, drive: 0.04 },
    filterEnvelope: env(0.001, 0.42, 0.14, 0.75, 0.75),
    amplitudeEnvelope: env(0.002, 0.72, 0.08, 1.05, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.05,
      eq: { low: -1.0, mid: 1.2, high: 2.8 },
      chorus: { mix: 0.28, rate: 0.6, depth: 0.002 },
      delay: { wet: 0.32, timeLeft: 0.25, timeRight: 0.375, feedback: 0.4, filterFreq: 6200 },
      reverb: { wet: 0.46, roomType: 'hall', damping: 8200 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.75,
  },

  'Cyber Marimba': {
    oscillators: [
      osc({ waveform: 'hollow_wood', level: 0.55 }),
      osc({ waveform: 'fm_epiano', octave: 1, detune: -6, level: 0.28 }),
      osc({ waveform: 'triangle', octave: 0, detune: 5, level: 0.24 }),
      off(),
    ],
    fm: { enabled: true, ratio: 3.0, depth: 1.5, decay: 0.11, sustain: 0.02, waveform: 'sine', targetOsc: 0 },
    transient: { enabled: true, type: 'mallet', level: 0.24, decay: 0.016, freq: 2400, q: 2.8 },
    filter: { type: 'lowpass', cutoff: 2600, resonance: 1.6, envelopeAmount: 4800, velocitySensitivity: 0.85, keyTracking: 0.35, drive: 0.12 },
    filterEnvelope: env(0.001, 0.18, 0.1, 0.28, 0.75),
    amplitudeEnvelope: env(0.001, 0.34, 0.04, 0.38, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.12,
      eq: { low: 1.2, mid: 2.0, high: 1.8 },
      chorus: { mix: 0.26, rate: 0.9, depth: 0.0024 },
      delay: { wet: 0.3, timeLeft: 0.238, timeRight: 0.357, feedback: 0.38, filterFreq: 5000 },
      reverb: { wet: 0.3, roomType: 'plate', damping: 6500 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.78,
  },

  'Muted Guitar Pluck': {
    oscillators: [
      osc({ waveform: 'nylon_pluck', level: 0.62 }),
      osc({ waveform: 'pwm_thin', detune: 4, level: 0.22 }),
      osc({ waveform: 'sine', octave: -1, level: 0.18 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'pick', level: 0.26, decay: 0.014, freq: 2800, q: 2.4 },
    filter: { type: 'lowpass24', cutoff: 950, resonance: 2.2, envelopeAmount: 3800, velocitySensitivity: 0.85, keyTracking: 0.35, drive: 0.18 },
    filterEnvelope: env(0.001, 0.16, 0.08, 0.24, 0.8),
    amplitudeEnvelope: env(0.002, 0.28, 0.06, 0.32, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.18,
      eq: { low: 1.5, mid: 2.2, high: 0.8 },
      chorus: { mix: 0.32, rate: 0.75, depth: 0.0025 },
      delay: { wet: 0.26, timeLeft: 0.238, timeRight: 0.357, feedback: 0.34, filterFreq: 3800 },
      reverb: { wet: 0.26, roomType: 'room', damping: 5000 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.78,
  },

  // =========================================================================
  // LEADS & SUPERSAWS (Festival / Hip-Hop / Synthwave / Roland Brass)
  // =========================================================================
  'Stadium Supersaw': {
    oscillators: [
      osc({ waveform: 'supersaw_bright', level: 0.56, unisonVoices: 7, unisonDetune: 46, unisonSpread: 92 }),
      osc({ waveform: 'warm_saw', octave: 1, level: 0.26, unisonVoices: 5, unisonDetune: 32, unisonSpread: 78 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.28 }),
      osc({ waveform: 'noise', level: 0.03 }),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'click', level: 0.1, decay: 0.01, freq: 5500, q: 1.2 },
    filter: { type: 'lowpass', cutoff: 2600, resonance: 1.8, envelopeAmount: 6800, velocitySensitivity: 0.75, keyTracking: 0.4, drive: 0.22 },
    filterEnvelope: env(0.015, 0.35, 0.55, 0.45, 0.65),
    amplitudeEnvelope: env(0.008, 0.22, 0.85, 0.48, 0.7),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.24,
      eq: { low: 1.0, mid: 0.5, high: 3.4 },
      chorus: { mix: 0.38, rate: 0.9, depth: 0.0026 },
      delay: { wet: 0.28, timeLeft: 0.238, timeRight: 0.357, feedback: 0.38, filterFreq: 6200 },
      reverb: { wet: 0.4, roomType: 'hall', damping: 8400 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.7,
  },

  'Anthem Trance Lead': {
    oscillators: [
      osc({ waveform: 'supersaw_bright', level: 0.58, unisonVoices: 7, unisonDetune: 38, unisonSpread: 85 }),
      osc({ waveform: 'juno_pulse', detune: -9, level: 0.3, unisonVoices: 3, unisonDetune: 20, unisonSpread: 60 }),
      osc({ waveform: 'sawtooth', octave: 1, detune: 8, level: 0.22 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass24', cutoff: 1800, resonance: 2.8, envelopeAmount: 7200, velocitySensitivity: 0.8, keyTracking: 0.45, drive: 0.25 },
    filterEnvelope: env(0.01, 0.28, 0.48, 0.32, 0.7),
    amplitudeEnvelope: env(0.005, 0.18, 0.82, 0.35, 0.75),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.26,
      eq: { low: -1.0, mid: 1.5, high: 3.2 },
      chorus: { mix: 0.34, rate: 1.1, depth: 0.0024 },
      delay: { wet: 0.34, timeLeft: 0.238, timeRight: 0.357, feedback: 0.44, filterFreq: 5800 },
      reverb: { wet: 0.36, roomType: 'plate', damping: 8000 },
    },
    voiceMode: 'mono',
    portamento: 0.045,
    legato: true,
    masterVolume: 0.72,
  },

  'West Coast Glide': {
    oscillators: [
      osc({ waveform: 'sine', octave: 1, level: 0.62 }),
      osc({ waveform: 'triangle', octave: 1, detune: 5, level: 0.34 }),
      osc({ waveform: 'warm_saw', octave: 0, level: 0.16 }),
      off(),
    ],
    fm: { enabled: true, ratio: 2.0, depth: 0.22, decay: 0.15, sustain: 0.08, waveform: 'sine', targetOsc: 0 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass24', cutoff: 3400, resonance: 2.4, envelopeAmount: 2200, velocitySensitivity: 0.5, keyTracking: 0.5, drive: 0.16 },
    filterEnvelope: env(0.02, 0.25, 0.72, 0.25, 0.5),
    amplitudeEnvelope: env(0.012, 0.15, 0.88, 0.28, 0.6),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.16,
      eq: { low: -2.0, mid: 1.8, high: 1.5 },
      chorus: { mix: 0.28, rate: 0.7, depth: 0.002 },
      delay: { wet: 0.26, timeLeft: 0.238, timeRight: 0.357, feedback: 0.36, filterFreq: 4500 },
      reverb: { wet: 0.28, roomType: 'plate', damping: 6500 },
    },
    voiceMode: 'mono',
    portamento: 0.09,
    legato: true,
    masterVolume: 0.74,
  },

  'Jupiter Brass Lead': {
    oscillators: [
      osc({ waveform: 'brass_ens', level: 0.54, unisonVoices: 5, unisonDetune: 22, unisonSpread: 74 }),
      osc({ waveform: 'warm_saw', detune: -9, level: 0.34 }),
      osc({ waveform: 'juno_pulse', octave: -1, detune: 6, level: 0.26 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'breath', level: 0.09, decay: 0.09, freq: 2200, q: 1.5 },
    filter: { type: 'lowpass24', cutoff: 950, resonance: 2.4, envelopeAmount: 5400, velocitySensitivity: 0.85, keyTracking: 0.4, drive: 0.28 },
    filterEnvelope: env(0.055, 0.42, 0.55, 0.38, 0.75),
    amplitudeEnvelope: env(0.035, 0.25, 0.84, 0.42, 0.78),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.28,
      eq: { low: 2.0, mid: 1.6, high: 1.8 },
      chorus: { mix: 0.42, rate: 0.65, depth: 0.0028 },
      delay: { wet: 0.16, timeLeft: 0.28, timeRight: 0.42, feedback: 0.28, filterFreq: 4200 },
      reverb: { wet: 0.34, roomType: 'hall', damping: 6800 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.72,
  },

  'Prophet Analog Lead': {
    oscillators: [
      osc({ waveform: 'warm_saw', level: 0.54, unisonVoices: 3, unisonDetune: 20, unisonSpread: 68 }),
      osc({ waveform: 'juno_pulse', detune: -8, level: 0.38 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.24 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass24', cutoff: 1150, resonance: 3.4, envelopeAmount: 4900, velocitySensitivity: 0.78, keyTracking: 0.42, drive: 0.26 },
    filterEnvelope: env(0.02, 0.32, 0.44, 0.32, 0.68),
    amplitudeEnvelope: env(0.008, 0.2, 0.8, 0.36, 0.75),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.28,
      eq: { low: 0.8, mid: 1.8, high: 2.2 },
      chorus: { mix: 0.34, rate: 0.78, depth: 0.0024 },
      delay: { wet: 0.28, timeLeft: 0.238, timeRight: 0.357, feedback: 0.36, filterFreq: 4800 },
      reverb: { wet: 0.3, roomType: 'plate', damping: 6800 },
    },
    voiceMode: 'mono',
    portamento: 0.05,
    legato: true,
    masterVolume: 0.74,
  },

  'TB-303 Acid': {
    oscillators: [
      osc({ waveform: 'acid_303', level: 0.68 }),
      osc({ waveform: 'pwm_thin', detune: -5, level: 0.28 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.2 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'click', level: 0.14, decay: 0.009, freq: 2400, q: 2.0 },
    filter: { type: 'lowpass24', cutoff: 340, resonance: 8.8, envelopeAmount: 5600, velocitySensitivity: 0.9, keyTracking: 0.25, drive: 0.48 },
    filterEnvelope: env(0.002, 0.19, 0.08, 0.18, 0.85),
    amplitudeEnvelope: env(0.002, 0.24, 0.6, 0.2, 0.8),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.48,
      eq: { low: 2.2, mid: 2.4, high: 1.4 },
      chorus: { mix: 0.12, rate: 0.9, depth: 0.0018 },
      delay: { wet: 0.26, timeLeft: 0.178, timeRight: 0.238, feedback: 0.38, filterFreq: 4200 },
      reverb: { wet: 0.18, roomType: 'room', damping: 5200 },
    },
    voiceMode: 'mono',
    portamento: 0.04,
    legato: true,
    masterVolume: 0.76,
  },

  // =========================================================================
  // PADS, CHOIRS & STRINGS (Cinematic / Zenology / R&B / Ambient)
  // =========================================================================
  'Angelic Choir Pad': {
    oscillators: [
      osc({ waveform: 'choir_ah', waveformB: 'strings_ens', level: 0.52, unisonVoices: 5, unisonDetune: 24, unisonSpread: 88 }),
      osc({ waveform: 'glass_pad', octave: 1, level: 0.26, unisonVoices: 3, unisonDetune: 18, unisonSpread: 82 }),
      osc({ waveform: 'sine', octave: -1, level: 0.24 }),
      osc({ waveform: 'pink_noise', level: 0.025 }),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'breath', level: 0.08, decay: 0.32, freq: 1800, q: 1.8 },
    filter: { type: 'lowpass', cutoff: 1400, resonance: 1.6, envelopeAmount: 2400, velocitySensitivity: 0.45, keyTracking: 0.3, drive: 0.06 },
    filterEnvelope: env(0.65, 1.2, 0.7, 2.1, 0.35),
    amplitudeEnvelope: env(0.55, 0.9, 0.82, 2.2, 0.45),
    lfos: lfos(0.13),
    modulation: [...DRIFT, WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.06,
      eq: { low: 0.5, mid: 1.6, high: 2.4 },
      chorus: { mix: 0.55, rate: 0.45, depth: 0.0034 },
      delay: { wet: 0.26, timeLeft: 0.375, timeRight: 0.5, feedback: 0.42, filterFreq: 4800 },
      reverb: { wet: 0.58, roomType: 'shimmer', damping: 8800 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.68,
  },

  'Juno Dream Pad': {
    oscillators: [
      osc({ waveform: 'warm_saw', waveformB: 'choir_ah', level: 0.46, unisonVoices: 5, unisonDetune: 26, unisonSpread: 85 }),
      osc({ waveform: 'juno_pulse', detune: 8, level: 0.36, unisonVoices: 3, unisonDetune: 16, unisonSpread: 72 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.24 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass24', cutoff: 780, resonance: 2.1, envelopeAmount: 2200, velocitySensitivity: 0.4, keyTracking: 0.3, drive: 0.14 },
    filterEnvelope: env(0.55, 1.1, 0.62, 1.9, 0.35),
    amplitudeEnvelope: env(0.45, 0.8, 0.82, 2.0, 0.45),
    lfos: lfos(0.17),
    modulation: [...DRIFT, WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.16,
      eq: { low: 2.2, mid: -0.8, high: 1.6 },
      chorus: { mix: 0.68, rate: 0.52, depth: 0.0038 }, // Classic Roland Juno Chorus!
      delay: { wet: 0.22, timeLeft: 0.35, timeRight: 0.52, feedback: 0.36, filterFreq: 3800 },
      reverb: { wet: 0.48, roomType: 'hall', damping: 6500 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.68,
  },

  'Lush Horizon Strings': {
    oscillators: [
      osc({ waveform: 'strings_ens', waveformB: 'brass_ens', level: 0.52, unisonVoices: 5, unisonDetune: 22, unisonSpread: 90 }),
      osc({ waveform: 'strings_ens', octave: 1, detune: -6, level: 0.24, unisonVoices: 3, unisonDetune: 18, unisonSpread: 80 }),
      osc({ waveform: 'warm_saw', octave: -1, detune: 5, level: 0.26 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'breath', level: 0.06, decay: 0.22, freq: 3200, q: 1.2 },
    filter: { type: 'lowpass', cutoff: 2100, resonance: 0.9, envelopeAmount: 2200, velocitySensitivity: 0.45, keyTracking: 0.35, drive: 0.08 },
    filterEnvelope: env(0.48, 0.9, 0.72, 1.6, 0.4),
    amplitudeEnvelope: env(0.42, 0.7, 0.86, 1.8, 0.5),
    lfos: lfos(0.15),
    modulation: [...DRIFT, WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.08,
      eq: { low: 1.8, mid: 0.4, high: 2.4 },
      chorus: { mix: 0.52, rate: 0.58, depth: 0.003 },
      delay: { wet: 0.14, timeLeft: 0.36, timeRight: 0.48, feedback: 0.28, filterFreq: 4600 },
      reverb: { wet: 0.52, roomType: 'hall', damping: 7200 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.68,
  },

  'Dark Noir Atmos': {
    oscillators: [
      osc({ waveform: 'reese_grit', waveformB: 'choir_ah', octave: -1, level: 0.44, unisonVoices: 5, unisonDetune: 34, unisonSpread: 88 }),
      osc({ waveform: 'lofi_tape', detune: -11, level: 0.34, unisonVoices: 3, unisonDetune: 20, unisonSpread: 75 }),
      osc({ waveform: 'glass_pad', octave: 1, semitone: 7, level: 0.14 }), // haunted 5th overtone!
      osc({ waveform: 'pink_noise', level: 0.03 }),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass24', cutoff: 520, resonance: 2.6, envelopeAmount: 1600, velocitySensitivity: 0.5, keyTracking: 0.2, drive: 0.24 },
    filterEnvelope: env(0.85, 1.4, 0.55, 2.4, 0.35),
    amplitudeEnvelope: env(0.65, 1.0, 0.82, 2.5, 0.4),
    lfos: lfos(0.09),
    modulation: [...DRIFT, WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.26,
      eq: { low: 3.0, mid: -1.5, high: -1.2 },
      chorus: { mix: 0.56, rate: 0.35, depth: 0.004 },
      delay: { wet: 0.3, timeLeft: 0.42, timeRight: 0.63, feedback: 0.46, filterFreq: 2600 },
      reverb: { wet: 0.56, roomType: 'hall', damping: 4200 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.68,
  },

  'Ethereal Glass Pad': {
    oscillators: [
      osc({ waveform: 'glass_pad', waveformB: 'strings_ens', level: 0.48, unisonVoices: 5, unisonDetune: 20, unisonSpread: 92 }),
      osc({ waveform: 'crystal_bell', octave: 1, level: 0.24, unisonVoices: 3, unisonDetune: 16, unisonSpread: 82 }),
      osc({ waveform: 'sine', octave: 0, level: 0.3 }),
      off(),
    ],
    fm: { enabled: true, ratio: 3.0, depth: 0.45, decay: 0.9, sustain: 0.15, waveform: 'sine', targetOsc: 2 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass', cutoff: 2600, resonance: 1.4, envelopeAmount: 3400, velocitySensitivity: 0.5, keyTracking: 0.4, drive: 0.04 },
    filterEnvelope: env(0.55, 1.1, 0.65, 2.2, 0.4),
    amplitudeEnvelope: env(0.45, 0.9, 0.78, 2.3, 0.5),
    lfos: lfos(0.12),
    modulation: [...DRIFT, WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.04,
      eq: { low: -1.0, mid: 0.2, high: 3.8 },
      chorus: { mix: 0.5, rate: 0.5, depth: 0.0032 },
      delay: { wet: 0.34, timeLeft: 0.357, timeRight: 0.476, feedback: 0.46, filterFreq: 7600 },
      reverb: { wet: 0.62, roomType: 'shimmer', damping: 9800 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.68,
  },

  // Two pairs of waves that glide past each other and never meet twice in the same place
  'Glass Tide': {
    oscillators: [
      osc({ waveform: 'lofi_tape', waveformB: 'supersaw_bright', morph: 0.5, level: 0.46, unisonVoices: 3, unisonDetune: 18, unisonSpread: 88 }),
      osc({ waveform: 'crystal_bell', waveformB: 'sub_warm', morph: 0.5, octave: 1, detune: 5, level: 0.22, unisonVoices: 2, unisonDetune: 14, unisonSpread: 80 }),
      osc({ waveform: 'sine', octave: -1, level: 0.24 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass', cutoff: 2600, resonance: 1.2, envelopeAmount: 3200, velocitySensitivity: 0.45, keyTracking: 0.35, drive: 0.05 },
    filterEnvelope: env(0.7, 1.2, 0.7, 2.2, 0.35),
    amplitudeEnvelope: env(0.5, 0.9, 0.82, 2.2, 0.45),
    lfos: [
      { ...IDLE_LFOS[0], frequency: 0.19 },
      { ...IDLE_LFOS[0], frequency: 0.13, waveform: 'triangle' },
      ...IDLE_LFOS.slice(2),
    ],
    modulation: [route('lfo_2', 'filter.cutoff', 0.1), route('lfo_1', 'osc.1.morph', 0.5), route('lfo_2', 'osc.2.morph', 0.5), WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.05,
      eq: { low: 0.8, mid: 0, high: 2.2 },
      chorus: { mix: 0.45, rate: 0.4, depth: 0.0032 },
      delay: { wet: 0.24, timeLeft: 0.4, timeRight: 0.6, feedback: 0.42, filterFreq: 5200 },
      reverb: { wet: 0.55, roomType: 'hall', damping: 7600 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.68,
  },

  // =========================================================================
  // BASS & 808 (Trap / DnB / Future House / Analog Mono)
  // =========================================================================
  'Spinz 808 Sub': {
    oscillators: [
      osc({ waveform: 'sub_warm', octave: -1, level: 0.82 }),
      osc({ waveform: 'sine', octave: -1, level: 0.46 }),
      osc({ waveform: 'triangle', octave: 0, level: 0.14 }),
      off(),
    ],
    fm: { enabled: true, ratio: 1.0, depth: 0.45, decay: 0.045, sustain: 0.005, waveform: 'sine', targetOsc: 0 }, // punchy kick-like transient thump!
    transient: { enabled: true, type: 'hammer', level: 0.18, decay: 0.016, freq: 320, q: 1.6 },
    filter: { type: 'lowpass24', cutoff: 260, resonance: 1.4, envelopeAmount: 900, velocitySensitivity: 0.6, keyTracking: 0.1, drive: 0.38 },
    filterEnvelope: env(0.001, 0.12, 0.15, 0.25, 0.5),
    amplitudeEnvelope: env(0.002, 1.35, 0.35, 0.42, 0.75),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.42,
      eq: { low: 4.5, mid: 1.2, high: -3.5 },
      chorus: { mix: 0 },
      delay: { wet: 0 },
      reverb: { wet: 0 },
    },
    voiceMode: 'mono',
    portamento: 0.04,
    legato: true,
    masterVolume: 0.86,
  },

  'Dark Neuro Reese': {
    oscillators: [
      osc({ waveform: 'reese_grit', waveformB: 'supersaw_bright', octave: -1, level: 0.58, unisonVoices: 5, unisonDetune: 36, unisonSpread: 65 }),
      osc({ waveform: 'warm_saw', octave: -1, detune: -16, level: 0.42 }),
      osc({ waveform: 'sub_warm', octave: -1, level: 0.48 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: false, level: 0 },
    filter: { type: 'lowpass24', cutoff: 340, resonance: 3.4, envelopeAmount: 1650, velocitySensitivity: 0.7, keyTracking: 0.15, drive: 0.46 },
    filterEnvelope: env(0.015, 0.32, 0.28, 0.35, 0.6),
    amplitudeEnvelope: env(0.008, 0.25, 0.86, 0.3, 0.7),
    lfos: IDLE_LFOS,
    modulation: [WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.44,
      eq: { low: 3.8, mid: 1.6, high: -1.5 },
      chorus: { mix: 0.32, rate: 0.45, depth: 0.0028 },
      delay: { wet: 0 },
      reverb: { wet: 0.08, roomType: 'room', damping: 3200 },
    },
    voiceMode: 'mono',
    portamento: 0.055,
    legato: true,
    masterVolume: 0.8,
  },

  // The wave opens and closes like a mouth, in time with the song
  'Talking Bass': {
    oscillators: [
      osc({ waveform: 'sub_warm', waveformB: 'supersaw_bright', morph: 0.5, level: 0.5 }),
      osc({ waveform: 'sub_warm', waveformB: 'choir_ah', morph: 0.5, detune: 7, level: 0.4 }),
      osc({ waveform: 'sine', octave: -1, level: 0.4 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'click', level: 0.08, decay: 0.012, freq: 2400, q: 1.2 },
    filter: { type: 'lowpass24', cutoff: 800, resonance: 7, envelopeAmount: 700, velocitySensitivity: 0.4, keyTracking: 0.2, drive: 0.35 },
    filterEnvelope: env(0.004, 0.3, 0.4, 0.2, 0.5),
    amplitudeEnvelope: env(0.004, 0.25, 0.9, 0.16, 0.4),
    lfos: lfos(4, { tempoSync: true, tempoSyncRate: '1/2' }),
    modulation: [route('lfo_1', 'filter.cutoff', 0.32), route('lfo_1', 'osc.1.morph', 0.5), route('lfo_1', 'osc.2.morph', 0.5), WHEEL, route('mod_wheel', 'osc.1.morph', 0.5)],
    effects: {
      drive: 0.3,
      eq: { low: 2.0, mid: 1.5, high: 0.5 },
      chorus: { mix: 0.12, rate: 0.4, depth: 0.002 },
      delay: { wet: 0 },
      reverb: { wet: 0.06, roomType: 'room', damping: 3600 },
    },
    voiceMode: 'mono',
    portamento: 0.05,
    legato: true,
    masterVolume: 0.74,
  },

  'Future House Donk': {
    oscillators: [
      osc({ waveform: 'sub_warm', octave: -1, level: 0.62 }),
      osc({ waveform: 'hollow_wood', octave: 0, level: 0.42 }),
      osc({ waveform: 'juno_pulse', octave: -1, detune: 8, level: 0.24 }),
      off(),
    ],
    fm: { enabled: true, ratio: 2.0, depth: 3.2, decay: 0.14, sustain: 0.02, waveform: 'sine', targetOsc: 0 },
    transient: { enabled: true, type: 'click', level: 0.18, decay: 0.01, freq: 2600, q: 2.0 },
    filter: { type: 'lowpass24', cutoff: 360, resonance: 2.8, envelopeAmount: 3600, velocitySensitivity: 0.85, keyTracking: 0.2, drive: 0.34 },
    filterEnvelope: env(0.001, 0.18, 0.08, 0.2, 0.8),
    amplitudeEnvelope: env(0.001, 0.28, 0.12, 0.22, 0.85),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.34,
      eq: { low: 3.2, mid: 2.5, high: 1.2 },
      chorus: { mix: 0.18, rate: 0.9, depth: 0.0018 },
      delay: { wet: 0 },
      reverb: { wet: 0.12, roomType: 'room', damping: 4200 },
    },
    voiceMode: 'mono',
    portamento: 0.02,
    legato: false,
    masterVolume: 0.82,
  },

  'Moog Punch Bass': {
    oscillators: [
      osc({ waveform: 'warm_saw', octave: -1, level: 0.56 }),
      osc({ waveform: 'juno_pulse', octave: -1, detune: -9, level: 0.44 }),
      osc({ waveform: 'sub_warm', octave: -2, level: 0.34 }),
      off(),
    ],
    fm: { enabled: false, depth: 0 },
    transient: { enabled: true, type: 'click', level: 0.12, decay: 0.01, freq: 1400, q: 1.5 },
    filter: { type: 'lowpass24', cutoff: 280, resonance: 3.2, envelopeAmount: 2900, velocitySensitivity: 0.8, keyTracking: 0.2, drive: 0.36 },
    filterEnvelope: env(0.002, 0.2, 0.16, 0.22, 0.75),
    amplitudeEnvelope: env(0.003, 0.26, 0.7, 0.22, 0.75),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.34,
      eq: { low: 3.5, mid: 1.4, high: -1.0 },
      chorus: { mix: 0.12, rate: 0.6, depth: 0.0016 },
      delay: { wet: 0 },
      reverb: { wet: 0.06, roomType: 'room', damping: 3200 },
    },
    voiceMode: 'mono',
    portamento: 0.025,
    legato: true,
    masterVolume: 0.82,
  },

  // =========================================================================
  // FX & CINEMATIC
  // =========================================================================
  'Cinematic Impact': {
    oscillators: [
      osc({ waveform: 'sub_warm', octave: -2, level: 0.82 }),
      osc({ waveform: 'reese_grit', octave: -1, level: 0.48, unisonVoices: 5, unisonDetune: 48, unisonSpread: 90 }),
      osc({ waveform: 'pink_noise', level: 0.36 }),
      off(),
    ],
    fm: { enabled: true, ratio: 1.5, depth: 2.6, decay: 0.18, sustain: 0.02, waveform: 'sine', targetOsc: 0 },
    transient: { enabled: true, type: 'hammer', level: 0.45, decay: 0.045, freq: 950, q: 1.2 },
    filter: { type: 'lowpass24', cutoff: 140, resonance: 3.0, envelopeAmount: 5400, velocitySensitivity: 0.9, keyTracking: 0, drive: 0.48 },
    filterEnvelope: env(0.001, 1.3, 0.05, 1.8, 0.85),
    amplitudeEnvelope: env(0.001, 1.6, 0.04, 2.2, 0.9),
    lfos: IDLE_LFOS,
    modulation: [WHEEL],
    effects: {
      drive: 0.48,
      eq: { low: 4.5, mid: 1.0, high: 1.2 },
      chorus: { mix: 0.25, rate: 0.5, depth: 0.003 },
      delay: { wet: 0.24, timeLeft: 0.32, timeRight: 0.48, feedback: 0.42, filterFreq: 3200 },
      reverb: { wet: 0.6, roomType: 'hall', damping: 5400 },
    },
    voiceMode: 'poly',
    portamento: 0,
    legato: false,
    masterVolume: 0.82,
  },
};

/**
 * Backward-compatibility alias map for saved projects using legacy Zenith preset names.
 */
const LEGACY_ZENITH_ALIASES = {
  'Deep Sub Bass': 'Spinz 808 Sub',
  'Reese Bass': 'Dark Neuro Reese',
  '808 Sub': 'Spinz 808 Sub',
  'Acid Bass': 'TB-303 Acid',
  'Acid Lead': 'TB-303 Acid',
  'Classic Lead': 'Prophet Analog Lead',
  'Wobble Bass': 'Dark Neuro Reese',
  'Supersaw Lead': 'Stadium Supersaw',
  'Pluck Lead': 'Skyline Trance Pluck',
  'Sync Lead': 'Anthem Trance Lead',
  'Arp Lead': 'Harp Arpeggio',
  'Brass Lead': 'Jupiter Brass Lead',
  'Warm Pad': 'Juno Dream Pad',
  'Dream Pad': 'Ethereal Glass Pad',
  'Strings': 'Lush Horizon Strings',
  'Ambient Pad': 'Dark Noir Atmos',
  'Riser': 'Cinematic Impact',
  'Impact': 'Cinematic Impact',
  'Sweep': 'Dark Noir Atmos',
  'E.Piano': 'Midnight Rhodes',
  'Organ': 'Gospel B3 Organ',
  'Bell': 'Nexus Glass Bell',
};

/** The factory sounds were mixed with the quieter drive of voicing 0. The strike does not pass through it. */
function revoice(preset, name) {
  const { filter, transient, modulation, masterVolume, effects } = preset;
  const drive = drivenBy(filter.drive, modulation.some((slot) => slot.enabled && slot.destination === 'filter.drive'));
  const loss = drive ? oldDriveLoss(drive) : 1;
  return {
    ...preset,
    masterVolume: masterVolume * loss,
    transient: { ...transient, level: (transient.level || 0) / loss },
    effects: { ...effects, trim: NOVA_TRIMS[name] },
  };
}

/**
 * Get preset by name (supports both new DAWG Nova presets and legacy Zenith aliases)
 * @param voicing 0 for the sound of old projects, see synthPatch.js
 */
export function getZenithPreset(presetName, voicing = VOICING) {
  const resolved = ZENITH_PRESETS[presetName]
    ? presetName
    : (LEGACY_ZENITH_ALIASES[presetName] || 'Crystal FM Keys');
  const factory = ZENITH_PRESETS[resolved];
  if (!factory) return null;
  let preset = voicing === 0 ? factory : revoice(factory, resolved);
  if (resolved === 'Gospel B3 Organ' && organsInTune(voicing)) preset = changed(preset, novaOrgan(osc));
  const category = Object.entries(getZenithPresetsByCategory()).find(([, names]) => names.includes(resolved))?.[0];
  return JSON.parse(JSON.stringify({ ...preset, voicing, macros: factoryMacros(preset, category) }));
}

/**
 * Get all preset names
 */
export function getZenithPresetNames() {
  return Object.keys(ZENITH_PRESETS);
}

/**
 * Get presets grouped by category
 */
export function getZenithPresetsByCategory() {
  return {
    Keys: [
      'Crystal FM Keys', 'Midnight Rhodes', 'Felt Lo-Fi Piano', 'Gospel B3 Organ', 'Nexus Glass Bell', 'Afro Kalimba', 'Shifting Keys',
      'Velvet Reed Keys', 'Neon Poly Keys', 'Dusty Cassette Keys', 'Glitch Candy Keys',
      'Ping Pulse Keys', 'Telephone Keys',
      'Hushed Hour Piano', 'Ink And Wood Piano', 'Lantern Keys', 'Moth Wing Keys',
      'Glasshouse Vibraphone', 'Candle Row Bells',
    ],
    Pluck: [
      'Skyline Trance Pluck', 'Harp Arpeggio', 'Cyber Marimba', 'Muted Guitar Pluck',
      'Lagos Sunset Pluck', 'Midnight Drill Bell', 'Satin Arp Pluck', 'Hyper Bubble Pluck', 'Paper Harp',
      'Still Water Harp', 'Slow Rain Marimba', 'Moss And Bark Mallet', 'Cedar Step Mallet',
      'River Thumb Kalimba', 'Soft Wood Kalimba',
    ],
    Lead: [
      'Stadium Supersaw', 'Anthem Trance Lead', 'West Coast Glide', 'Jupiter Brass Lead', 'Prophet Analog Lead', 'TB-303 Acid',
      'Outrun Sync Lead', 'Silk Flute Lead', 'Pixel Glitch Lead', 'Amber Bow Lead',
      'Stutter Lead', 'Vowel Band Lead', 'Pressure Brass', 'Breath Reed Lead',
      'Night Tine Lead', 'Breath Square Lead', 'Far Choir Lead', 'Canyon Wire Lead', 'Soft Moon Lead', 'Dusk Keys Lead',
    ],
    Pad: [
      'Angelic Choir Pad', 'Juno Dream Pad', 'Lush Horizon Strings', 'Dark Noir Atmos', 'Ethereal Glass Pad', 'Glass Tide',
      'Solar Drift Pad', 'Obsidian Tension Pad', 'Pulse Horizon Pad', 'Prism Vocal Cloud',
      'Trance Gate Pad', 'Sidechain Pump Pad', 'Airline Pad', 'Phantom Notch Pad', 'Rising Choir',
    ],
    Bass: [
      'Spinz 808 Sub', 'Dark Neuro Reese', 'Talking Bass', 'Future House Donk', 'Moog Punch Bass',
      'Amapiano Log Drum', 'Chrome Arp Bass', 'Garage Organ Bass', 'Drill Glide Bass', 'Half Time Wobble', 'Sixteenth Pulse Bass',
      'Deep Wood Bass', 'Night Saw Bass', 'Round Pulse Bass', 'Silk Thread Bass',
    ],
    FX: ['Cinematic Impact', 'Noise Riser', 'Downlifter', 'Sub Drop', 'Siren Sweep', 'Laser Zap', 'Reverse Swell'],
  };
}
