/** Nova voices for the underground kits. The first route of each pad also serves the Drift macro. */
import { env, fmOn, fx, lfo, lfos, makePreset, mod, osc, trOn } from './studioPresets.js';

const mono = (portamento) => ({ voiceMode: 'mono', legato: true, portamento });
const stack = (unisonVoices, unisonDetune, unisonSpread) => ({ unisonVoices, unisonDetune, unisonSpread });
const low = (cutoff, envelopeAmount, resonance = 1, drive = 0, keyTracking = 0.32) => ({
  type: 'lowpass24', cutoff, resonance, drive, envelopeAmount, keyTracking, velocitySensitivity: 0.65,
});
const wheel = (amount) => mod('mod_wheel', 'filter.cutoff', amount);
const bend = (oscillator, amount) => mod('env_1', `osc.${oscillator}.detune`, amount);
const echo = (wet, feedback = 0.23) => ({ wet, feedback, timeLeft: 0.145, timeRight: 0.29, filterFreq: 3800 });
const space = (wet, damping = 5300) => ({ wet, damping, roomType: 'plate' });
const beat = (tempoSyncRate) => lfo(2, 'triangle', { tempoSync: true, tempoSyncRate });

const Keys = {
  'Plugg Tines': makePreset({
    oscillators: [
      osc('fm_epiano', { level: 0.57, waveformB: 'rhodes_tine', morph: 0.3 }),
      osc('sine', { level: 0.36 }),
      osc('crystal_bell', { octave: 1, level: 0.12 }),
    ],
    fm: fmOn(3, 0.56, 0.19, 0.015),
    transient: trOn('hammer', 0.048, 0.014, 2140),
    filter: low(1720, 3300),
    filterEnvelope: env(0.003, 0.46, 0.16, 0.51),
    amplitudeEnvelope: env(0.006, 1.63, 0.16, 0.62),
    lfos: lfos(lfo(3.6)),
    modulation: [mod('lfo_1', 'osc.2.level', 0.12), mod('velocity', 'osc.3.level', 0.18), wheel(0.34)],
    effects: fx({ chorus: { mix: 0.23, rate: 0.48, depth: 0.002 }, delay: echo(0.13), reverb: space(0.29) }),
    masterVolume: 0.68,
  }),
  'Dusk Bell': makePreset({
    oscillators: [osc('sine', { level: 0.71 }), osc('hollow_wood', { level: 0.21 }), osc('glass_pad', { level: 0.11, octave: 1 })],
    fm: fmOn(2.71, 1.2, 0.32, 0.02),
    filter: low(780, 1900, 1.7),
    filterEnvelope: env(0.002, 0.37, 0.08, 0.48),
    amplitudeEnvelope: env(0.004, 1.42, 0.012, 0.88),
    modulation: [mod('velocity', 'filter.cutoff', 0.09), wheel(0.39), mod('mod_wheel', 'osc.3.level', 0.33)],
    effects: fx({ drive: 0, reverb: space(0.22, 3200), delay: echo(0.12, 0.41) }),
    masterVolume: 0.7,
  }),
  'Sigil Bell': makePreset({
    oscillators: [osc('crystal_bell', { level: 0.62 }), osc('pwm_thin', { level: 0.17, octave: 1 })],
    fm: fmOn(5.42, 1.9, 0.18, 0.09),
    filter: low(1980, 2850, 1.65, 0.72),
    filterEnvelope: env(0.001, 0.22, 0.1, 0.36),
    amplitudeEnvelope: env(0.002, 0.72, 0.035, 0.47),
    lfos: lfos(beat('1/4')),
    modulation: [mod('lfo_1', 'osc.2.level', 0.53), wheel(0.27), mod('mod_wheel', 'osc.2.detune', -0.12)],
    effects: fx({ drive: 0.08, delay: echo(0.21, 0.42), reverb: space(0.23) }),
    masterVolume: 0.62,
  }),
  'Clash Stab': makePreset({
    oscillators: [
      osc('juno_pulse', { level: 0.52 }),
      osc('brass_ens', { level: 0.35, semitone: 7 }),
      osc('sawtooth', { level: 0.23, octave: 1, detune: -6 }),
    ],
    filter: low(770, 4200, 2.5, 0.38),
    filterEnvelope: env(0.013, 0.125, 0.02, 0.09),
    amplitudeEnvelope: env(0.002, 0.354, 0, 0.085),
    modulation: [mod('velocity', 'filter.cutoff', 0.2), wheel(0.39), mod('mod_wheel', 'osc.2.level', 0.38)],
    effects: fx({ drive: 0.04, reverb: space(0.09) }),
    masterVolume: 0.68,
  }),
};

const Pluck = {
  'Pocket Chip': makePreset({
    oscillators: [osc('square', { level: 0.52 }), osc('triangle', { level: 0.26, octave: 1 })],
    filter: low(2160, 3200, 1.1),
    filterEnvelope: env(0.001, 0.038, 0, 0.05),
    amplitudeEnvelope: env(0.002, 0.32, 0.055, 0.067),
    modulation: [bend(2, 1), wheel(0.31), mod('mod_wheel', 'osc.2.level', 0.37)],
    effects: fx({ drive: 0, delay: echo(0.15, 0.13) }),
    masterVolume: 0.7,
  }),
  'Wood Keys': makePreset({
    oscillators: [osc('hollow_wood', { level: 0.5 }), osc('sine', { level: 0.36 }), osc('sine', { octave: 2, level: 0.13 })],
    fm: fmOn(3.04, 0.47, 0.053, 0),
    transient: trOn('mallet', 0.095, 0.009, 2940, 1.8),
    filter: low(1210, 4800, 1.12),
    filterEnvelope: env(0.001, 0.106, 0.03, 0.17),
    amplitudeEnvelope: env(0.002, 0.48, 0, 0.22),
    modulation: [mod('velocity', 'osc.3.level', 0.21), wheel(0.4)],
    effects: fx({ reverb: space(0.18, 4200) }),
    masterVolume: 0.75,
  }),
  // Crossfade the root and octave on alternate sixteenths. A slower fifth breaks the symmetry.
  'Jerk Orbit': makePreset({
    oscillators: [
      osc('triangle', { level: 0.42 }), osc('pwm_thin', { octave: 1, level: 0.23 }),
      osc('fm_epiano', { semitone: 7, level: 0.12 }),
    ],
    filter: low(1560, 2200, 2.2),
    filterEnvelope: env(0.002, 0.23, 0.18, 0.15),
    amplitudeEnvelope: env(0.004, 0.48, 0.68, 0.18),
    lfos: lfos(beat('1/2'), beat('2')),
    modulation: [mod('lfo_1', 'osc.1.level', 0.86), mod('lfo_1', 'osc.2.level', -0.72),
      mod('lfo_2', 'osc.3.level', 0.47), mod('lfo_1', 'filter.cutoff', 0.12), wheel(0.3)],
    effects: fx({ delay: echo(0.32, 0.39), reverb: space(0.26) }),
    masterVolume: 0.67,
  }),
};

const Lead = {
  'Rage Saw': makePreset({
    ...mono(0.046),
    oscillators: [
      osc('supersaw_bright', { level: 0.66, ...stack(7, 42, 91) }),
      osc('sawtooth', { level: 0.28, octave: 1, ...stack(3, 27, 71) }),
      osc('triangle', { level: 0.35 }),
    ],
    filter: low(4650, 3800, 1.3, 0.085),
    filterEnvelope: env(0.003, 0.42, 0.37, 0.25),
    amplitudeEnvelope: env(0.005, 0.28, 0.86, 0.17, 0.57),
    modulation: [wheel(0.22), mod('mod_wheel', 'osc.2.level', 0.34)],
    effects: fx({ drive: 0.12, delay: echo(0.21), reverb: space(0.21, 7300) }),
    masterVolume: 0.75,
  }),
  'Rage Clip': makePreset({
    ...mono(0.082),
    oscillators: [
      osc('supersaw_bright', { level: 0.84, ...stack(5, 38, 63) }),
      osc('square', { level: 0.44, pulseWidth: 0.39 }),
      osc('reese_grit', { level: 0.23, octave: -1 }),
    ],
    filter: low(2640, 4200, 1.5, 0.9),
    filterEnvelope: env(0.002, 0.24, 0.2, 0.13),
    amplitudeEnvelope: env(0.002, 0.21, 0.82, 0.097, 0.61),
    modulation: [wheel(0.32), mod('mod_wheel', 'osc.3.level', 0.2)],
    effects: fx({ drive: 0.72, eq: { low: -3, mid: 1, high: -3 }, delay: echo(0.13) }),
    masterVolume: 0.66,
  }),
  'Baile Whistle': makePreset({
    ...mono(0.061),
    oscillators: [osc('triangle', { octave: 1, level: 0.62 }), osc('pwm_thin', { octave: 1, level: 0.16 })],
    filter: low(2090, 1080, 0.84, 0.17, 0.12),
    filterEnvelope: env(0.001, 0.078, 0, 0.11),
    amplitudeEnvelope: env(0.003, 0.21, 0.62, 0.098),
    modulation: [bend(1, -0.24), bend(2, -0.24), wheel(0.13), mod('mod_wheel', 'osc.2.level', 0.22)],
    effects: fx({ drive: 0, eq: { low: -4, mid: -1, high: -5 }, delay: echo(0.19) }),
    masterVolume: 0.68,
  }),
};

const Pad = {
  'Plugg Veil': makePreset({
    oscillators: [
      osc('lofi_tape', { waveformB: 'choir_ah', morph: 0.18, level: 0.45 }),
      osc('strings_ens', { level: 0.27, ...stack(5, 19, 84) }),
      osc('sine', { level: 0.15, octave: 1 }),
    ],
    filter: low(1060, 1300),
    filterEnvelope: env(0.64, 1.25, 0.43, 1.1),
    amplitudeEnvelope: env(0.092, 1.33, 0.73, 1.27, 0.48),
    lfos: lfos(lfo(0.18), lfo(0.32)),
    modulation: [mod('lfo_1', 'filter.cutoff', 0.085), mod('lfo_2', 'osc.1.morph', 0.14), wheel(0.29)],
    effects: fx({ drive: 0, chorus: { mix: 0.13, rate: 0.31, depth: 0.003 }, reverb: space(0.21) }),
    masterVolume: 0.77,
  }),
  'Sigil Haze': makePreset({
    oscillators: [
      osc('glass_pad', { waveformB: 'reese_grit', morph: 0.34, level: 0.59, ...stack(3, 23, 89) }),
      osc('pwm_thin', { octave: 1, level: 0.23, ...stack(3, 16, 73) }),
      osc('pink_noise', { level: 0.036 }),
    ],
    fm: fmOn(4.37, 0.84, 0.39, 0.19),
    filter: low(1850, 1370, 2.65, 0.8),
    filterEnvelope: env(0.41, 1.24, 0.16, 0.88),
    amplitudeEnvelope: env(0.065, 1.2, 0.7, 1.05, 0.56),
    lfos: lfos(lfo(0.24), beat('1/4')),
    modulation: [mod('lfo_1', 'filter.cutoff', 0.13), mod('lfo_2', 'osc.2.level', 0.41), wheel(0.2), mod('mod_wheel', 'osc.1.morph', 0.46)],
    effects: fx({ drive: 0.1, delay: echo(0.17), reverb: space(0.38, 4100) }),
    masterVolume: 0.62,
  }),
};

const Bass = {
  'Clash Bass': makePreset({
    ...mono(0.025),
    oscillators: [osc('reese_grit', { level: 0.55 }), osc('juno_pulse', { level: 0.22, detune: -5 }), osc('sub_warm', { level: 0.53, octave: -1 })],
    filter: low(560, 910, 1.1, 0.58, 0.12),
    filterEnvelope: env(0.002, 0.21, 0.08, 0.11),
    amplitudeEnvelope: env(0.003, 0.65, 0.82, 0.078),
    modulation: [mod('velocity', 'filter.cutoff', 0.13), wheel(0.36), mod('mod_wheel', 'filter.resonance', 0.19)],
    effects: fx({ drive: 0, eq: { low: 0, mid: 0, high: -2 } }),
    masterVolume: 0.74,
  }),
  'Slide Clip 808': makePreset({
    ...mono(0.143),
    oscillators: [osc('sub_warm', { level: 0.88, octave: -1 }), osc('triangle', { level: 0.27 })],
    filter: low(720, 2140, 1, 0.94, 0),
    filterEnvelope: env(0.001, 0.069, 0, 0.08, 0.2),
    amplitudeEnvelope: env(0.002, 1.6, 0.39, 0.095, 0.59),
    modulation: [bend(1, 0.95), bend(2, 0.95), wheel(0.48), mod('mod_wheel', 'osc.2.level', 0.17)],
    effects: fx({ drive: 0.68, eq: { low: 2, mid: 0, high: -3 } }),
    masterVolume: 0.78,
  }),
  'Long 808': makePreset({
    voiceMode: 'mono',
    oscillators: [osc('sine', { level: 0.82, octave: -1 }), osc('sub_warm', { level: 0.17 })],
    filter: low(310, 860, 0.72, 0, 0),
    filterEnvelope: env(0.001, 0.093, 0, 0.16, 0.25),
    amplitudeEnvelope: env(0.006, 3.45, 0.22, 0.31, 0.62),
    modulation: [bend(1, 0.81), bend(2, 0.81), wheel(0.44), mod('mod_wheel', 'osc.2.level', 0.24)],
    effects: fx({ drive: 0, eq: { low: 1.2, mid: 0, high: 0 } }),
    masterVolume: 0.87,
  }),
};

const FX = {
  'Pitch Fold': makePreset({
    voiceMode: 'mono',
    oscillators: [osc('pwm_thin', { level: 0.43 }), osc('sine', { level: 0.51, octave: 1 }), osc('noise', { level: 0.055 })],
    filter: low(630, 4220, 2.4, 0.19),
    filterEnvelope: env(1.16, 1.47, 0, 0.62, 0.05),
    amplitudeEnvelope: env(0.18, 2.8, 0.02, 0.67, 0.57),
    modulation: [bend(1, 1), bend(2, 1), wheel(0.25), mod('mod_wheel', 'osc.2.detune', -0.5)],
    effects: fx({ delay: echo(0.36, 0.46), reverb: space(0.32) }),
    masterVolume: 0.73,
  }),
};

export const UNDERGROUND = { Keys, Pluck, Lead, Pad, Bass, FX };
export const UNDERGROUND_PRESETS = { ...Keys, ...Pluck, ...Lead, ...Pad, ...Bass, ...FX };
