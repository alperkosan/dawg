/**
 * Third set of DAWG Nova factory sounds: rhythms locked to the tempo, filters other than a lowpass,
 * effects, and sounds that open under pressure. Tempo-synced rates count in beats: '1/2' is an eighth note.
 */
import { env, fmOn, fx, lfo, lfos, makePreset, mod, osc, trOn } from './studioPresets.js';

const beat = (rate, waveform = 'sine') => lfo(2, waveform, { tempoSync: true, tempoSyncRate: rate });
const filter = (type, cutoff, resonance, envelopeAmount = 0, opts = {}) => ({
  type, cutoff, resonance, envelopeAmount, velocitySensitivity: 0.7, keyTracking: 0.25, drive: 0.05, ...opts,
});
const gate = (source, amount, ...oscillators) => oscillators.map((n) => mod(source, `osc.${n}.level`, amount, 's-curve'));
const wide = (unisonVoices, unisonDetune, unisonSpread = 80) => ({ unisonVoices, unisonDetune, unisonSpread });
const hall = (wet, damping = 7000) => ({ wet, roomType: 'hall', damping });
const plate = (wet, damping = 7000) => ({ wet, roomType: 'plate', damping });
const chorus = (mix) => ({ mix, rate: 0.6, depth: 0.0026 });
const echo = (wet, feedback = 0.32) => ({ wet, timeLeft: 0.25, timeRight: 0.375, feedback, filterFreq: 4600 });

export const MOTION_PRESETS = {
  // Rhythm in time with the song
  'Trance Gate Pad': makePreset({
    oscillators: [
      osc('supersaw_bright', { waveformB: 'strings_ens', morph: 0.2, level: 0.5, ...wide(5, 24) }),
      osc('warm_saw', { level: 0.5, octave: -1, ...wide(3, 14, 60) }),
    ],
    filter: filter('lowpass24', 1500, 1.8, 1800, { drive: 0.1 }),
    filterEnvelope: env(0.02, 0.9, 0.6, 0.5),
    amplitudeEnvelope: env(0.006, 0.4, 0.9, 0.35, 0.5),
    lfos: lfos(beat('1/2', 'triangle'), beat('4')),
    modulation: [...gate('lfo_1', 1, 1, 2), mod('lfo_2', 'filter.cutoff', 0.12), mod('velocity', 'filter.cutoff', 0.2),
      mod('mod_wheel', 'filter.cutoff', 0.4), mod('mod_wheel', 'osc.1.morph', 0.6)],
    effects: fx({ drive: 0.1, eq: { low: -2, mid: 0, high: 1.5 }, chorus: chorus(0.3), delay: echo(0.22), reverb: hall(0.32) }),
    masterVolume: 0.62,
  }),
  'Sidechain Pump Pad': makePreset({
    oscillators: [
      osc('warm_saw', { waveformB: 'glass_pad', morph: 0.35, level: 0.44, ...wide(5, 20) }),
      osc('strings_ens', { level: 0.34, octave: 1, ...wide(3, 14) }),
      osc('sub_warm', { level: 0.3, octave: -1 }),
    ],
    filter: filter('lowpass', 2400, 1.1, 900),
    filterEnvelope: env(0.3, 1.2, 0.7, 1),
    amplitudeEnvelope: env(0.02, 0.6, 0.9, 0.7, 0.45),
    lfos: lfos(beat('1'), beat('4', 'triangle')),
    // Down first, up again before the next beat: the breath of a kick that ducks the pad
    modulation: [mod('lfo_1', 'osc.1.level', -0.8), mod('lfo_1', 'osc.2.level', -0.65), mod('lfo_1', 'osc.3.level', -0.55),
      mod('lfo_2', 'osc.1.morph', 0.3), mod('velocity', 'filter.cutoff', 0.18), mod('mod_wheel', 'filter.cutoff', 0.35)],
    effects: fx({ eq: { low: -1.5, mid: -0.5, high: 1.5 }, chorus: chorus(0.4), reverb: hall(0.36) }),
    masterVolume: 0.65,
  }),
  'Half Time Wobble': makePreset({
    oscillators: [
      osc('reese_grit', { waveformB: 'supersaw_bright', morph: 0.25, level: 0.5, ...wide(3, 16, 50) }),
      osc('acid_303', { level: 0.3 }),
      osc('sine', { level: 0.5, octave: -1 }),
    ],
    filter: filter('lowpass24', 420, 5, 300, { drive: 0.3 }),
    filterEnvelope: env(0.003, 0.3, 0.4, 0.15),
    amplitudeEnvelope: env(0.004, 0.2, 0.95, 0.12, 0.6),
    lfos: lfos(beat('1/2', 'triangle'), beat('4')),
    modulation: [mod('lfo_1', 'filter.cutoff', 0.42), mod('lfo_2', 'osc.1.morph', 0.4), mod('velocity', 'filter.cutoff', 0.2),
      mod('mod_wheel', 'filter.cutoff', 0.3), mod('mod_wheel', 'filter.resonance', 0.3)],
    effects: fx({ drive: 0.3, eq: { low: 1, mid: 1.5, high: 0 } }),
    voiceMode: 'mono', portamento: 0.05, legato: true,
    masterVolume: 0.37,
  }),
  'Sixteenth Pulse Bass': makePreset({
    oscillators: [
      osc('juno_pulse', { waveformB: 'sawtooth', morph: 0.3, level: 0.5 }),
      osc('warm_saw', { level: 0.3, detune: 7 }),
      osc('sub_warm', { level: 0.42, octave: -1 }),
    ],
    filter: filter('lowpass24', 520, 3, 900, { drive: 0.2 }),
    filterEnvelope: env(0.002, 0.2, 0.3, 0.12),
    amplitudeEnvelope: env(0.003, 0.2, 0.9, 0.08, 0.6),
    lfos: lfos(beat('1/4', 'triangle'), beat('2')),
    modulation: [...gate('lfo_1', 0.9, 1, 2, 3), mod('lfo_1', 'filter.cutoff', 0.22), mod('lfo_2', 'filter.cutoff', 0.1),
      mod('velocity', 'filter.cutoff', 0.25), mod('mod_wheel', 'filter.cutoff', 0.4)],
    effects: fx({ drive: 0.2, eq: { low: 1, mid: 0.5, high: 0.5 } }),
    voiceMode: 'mono', portamento: 0.02, legato: true,
    masterVolume: 0.62,
  }),
  'Ping Pulse Keys': makePreset({
    oscillators: [
      osc('rhodes_tine', { waveformB: 'crystal_bell', morph: 0.2, level: 0.5 }),
      osc('juno_pulse', { level: 0.34, octave: 1, ...wide(3, 10) }),
      osc('sine', { level: 0.3, octave: -1 }),
    ],
    transient: trOn('hammer', 0.1, 0.016, 2200, 1.6),
    filter: filter('lowpass', 2100, 1.4, 2200),
    filterEnvelope: env(0.002, 0.5, 0.35, 0.5),
    amplitudeEnvelope: env(0.003, 1.6, 0.5, 0.5, 0.8),
    lfos: lfos(beat('1/2', 'triangle')),
    // The two sounds take turns, an eighth note each
    modulation: [mod('lfo_1', 'osc.1.level', 0.7), mod('lfo_1', 'osc.2.level', -0.7), mod('velocity', 'filter.cutoff', 0.25),
      mod('mod_wheel', 'osc.1.morph', 0.7), mod('mod_wheel', 'filter.cutoff', 0.25)],
    effects: fx({ eq: { low: -1, mid: 0, high: 1.5 }, chorus: chorus(0.25), delay: echo(0.3, 0.4), reverb: plate(0.24) }),
    masterVolume: 0.77,
  }),
  'Stutter Lead': makePreset({
    oscillators: [
      osc('supersaw_bright', { level: 0.48, ...wide(5, 18, 70) }),
      osc('square', { waveformB: 'acid_303', morph: 0.2, level: 0.3 }),
    ],
    filter: filter('lowpass', 2600, 2.4, 1500, { drive: 0.14 }),
    filterEnvelope: env(0.003, 0.3, 0.5, 0.2),
    amplitudeEnvelope: env(0.003, 0.2, 0.95, 0.16, 0.6),
    lfos: lfos(beat('1/4', 'triangle'), beat('4', 'triangle')),
    modulation: [...gate('lfo_1', 1, 1, 2), mod('lfo_2', 'filter.cutoff', 0.25), mod('velocity', 'filter.cutoff', 0.2),
      mod('mod_wheel', 'filter.cutoff', 0.3), mod('mod_wheel', 'osc.2.morph', 0.7)],
    effects: fx({ drive: 0.16, eq: { low: -2.5, mid: 1, high: 1 }, delay: echo(0.26, 0.4), reverb: plate(0.2) }),
    voiceMode: 'mono', portamento: 0.03, legato: true,
    masterVolume: 0.57,
  }),

  // Other filters
  'Airline Pad': makePreset({
    oscillators: [
      osc('choir_ah', { waveformB: 'glass_pad', morph: 0.4, level: 0.5, ...wide(5, 22, 90) }),
      osc('strings_ens', { level: 0.34, octave: 1, ...wide(3, 16, 90) }),
      osc('pink_noise', { level: 0.05 }),
    ],
    filter: filter('highpass', 620, 0.9, -200, { keyTracking: 0.5 }),
    filterEnvelope: env(1.2, 1, 0.8, 1.5),
    amplitudeEnvelope: env(0.7, 1, 0.9, 1.8, 0.4),
    lfos: lfos(lfo(0.13), lfo(0.21, 'triangle')),
    modulation: [mod('lfo_1', 'osc.1.morph', 0.35), mod('lfo_2', 'filter.cutoff', 0.08), mod('velocity', 'osc.2.level', 0.3),
      mod('mod_wheel', 'filter.cutoff', -0.4)],
    effects: fx({ eq: { low: -2, mid: -1, high: 1 }, chorus: chorus(0.45), delay: echo(0.18), reverb: hall(0.5, 9000) }),
    masterVolume: 0.77,
  }),
  'Telephone Keys': makePreset({
    oscillators: [
      osc('rhodes_tine', { waveformB: 'lofi_tape', morph: 0.45, level: 1 }),
      osc('triangle', { level: 0.5, detune: -6 }),
      osc('pink_noise', { level: 0.05 }),
    ],
    transient: trOn('click', 0.06, 0.012, 1800, 1.4),
    filter: filter('bandpass', 1150, 1.3, 500, { keyTracking: 0.35, drive: 0.25 }),
    filterEnvelope: env(0.003, 0.4, 0.3, 0.4),
    amplitudeEnvelope: env(0.004, 1.4, 0.4, 0.4, 0.8),
    lfos: lfos(lfo(0.7), lfo(5.2)),
    modulation: [mod('lfo_1', 'osc.1.detune', 0.008), mod('lfo_2', 'osc.1.detune', 0.003), mod('velocity', 'filter.cutoff', 0.18),
      mod('mod_wheel', 'filter.cutoff', 0.14), mod('mod_wheel', 'osc.1.morph', -0.45)],
    effects: fx({ drive: 0.24, eq: { low: -4, mid: 3, high: -2 }, reverb: { wet: 0.16, roomType: 'room', damping: 4200 } }),
    masterVolume: 1,
  }),
  'Vowel Band Lead': makePreset({
    oscillators: [
      osc('warm_saw', { waveformB: 'choir_ah', morph: 0.4, level: 1, ...wide(3, 10, 40) }),
      osc('juno_pulse', { level: 0.58, detune: 6 }),
    ],
    filter: filter('bandpass', 750, 2.2, 900, { keyTracking: 0.4, drive: 0.2 }),
    filterEnvelope: env(0.06, 0.35, 0.5, 0.25),
    amplitudeEnvelope: env(0.012, 0.2, 0.9, 0.2, 0.7),
    lfos: lfos(lfo(5.1), lfo(0.35)),
    modulation: [mod('lfo_1', 'osc.1.detune', 0.012), mod('lfo_1', 'osc.2.detune', 0.012), mod('lfo_2', 'filter.cutoff', 0.12),
      mod('velocity', 'filter.cutoff', 0.22), mod('mod_wheel', 'filter.cutoff', 0.24), mod('mod_wheel', 'osc.1.morph', 0.6)],
    effects: fx({ drive: 0.18, eq: { low: 0, mid: 1, high: 1 }, delay: echo(0.24), reverb: plate(0.22) }),
    voiceMode: 'mono', portamento: 0.07, legato: true,
    masterVolume: 1,
  }),
  'Phantom Notch Pad': makePreset({
    oscillators: [
      osc('supersaw_bright', { waveformB: 'choir_ah', morph: 0.5, level: 0.42, ...wide(5, 22, 90) }),
      osc('warm_saw', { level: 0.34, octave: -1, ...wide(3, 12, 60) }),
      osc('glass_pad', { level: 0.2, octave: 1 }),
    ],
    filter: filter('notch', 1000, 0.9, 0, { keyTracking: 0.1 }),
    filterEnvelope: env(0.5, 1, 0.8, 1),
    amplitudeEnvelope: env(0.45, 1, 0.9, 1.4, 0.45),
    lfos: lfos(beat('4', 'triangle'), lfo(0.17)),
    modulation: [mod('lfo_1', 'filter.cutoff', 0.38), mod('lfo_2', 'osc.1.morph', 0.35), mod('velocity', 'osc.1.level', 0.2),
      mod('mod_wheel', 'osc.1.morph', -0.5), mod('mod_wheel', 'filter.cutoff', 0.3)],
    effects: fx({ eq: { low: -1.5, mid: -0.5, high: -1 }, chorus: chorus(0.35), reverb: hall(0.42) }),
    masterVolume: 0.87,
  }),
  'Paper Harp': makePreset({
    oscillators: [
      osc('nylon_pluck', { waveformB: 'crystal_bell', morph: 0.15, level: 0.6 }),
      osc('hollow_wood', { level: 0.3, octave: 1 }),
    ],
    transient: trOn('pick', 0.2, 0.014, 3600, 1.4),
    filter: filter('highpass24', 240, 0.8, 700, { keyTracking: 0.6 }),
    filterEnvelope: env(0.002, 0.35, 0.1, 0.4),
    amplitudeEnvelope: env(0.002, 0.7, 0.02, 0.5, 0.85),
    lfos: lfos(),
    modulation: [mod('velocity', 'osc.1.morph', 0.25), mod('velocity', 'osc.2.level', 0.25), mod('mod_wheel', 'osc.1.morph', 0.8),
      mod('mod_wheel', 'filter.cutoff', 0.2)],
    effects: fx({ eq: { low: -2, mid: 0, high: 1 }, delay: echo(0.28, 0.38), reverb: hall(0.34, 9000) }),
    masterVolume: 0.57,
  }),

  // Effects
  'Noise Riser': makePreset({
    oscillators: [
      osc('noise', { level: 1 }),
      osc('supersaw_bright', { level: 0.68, octave: -1, ...wide(5, 26, 90) }),
    ],
    filter: filter('bandpass', 300, 1.6, 7000, { velocitySensitivity: 0.2, keyTracking: 0 }),
    filterEnvelope: env(4, 0.3, 1, 0.25, 0.1),
    amplitudeEnvelope: env(3.6, 0.3, 1, 0.3, 0.3),
    lfos: lfos(beat('1/4', 'triangle')),
    modulation: [mod('env_1', 'osc.2.detune', 1), mod('lfo_1', 'osc.1.level', 0.3), mod('mod_wheel', 'osc.2.detune', 1),
      mod('mod_wheel', 'filter.cutoff', 0.25)],
    effects: fx({ drive: 0.1, eq: { low: -4, mid: 0, high: 1 }, delay: echo(0.2), reverb: hall(0.4, 9000) }),
    masterVolume: 1,
  }),
  'Downlifter': makePreset({
    oscillators: [
      osc('noise', { level: 0.81 }),
      osc('reese_grit', { level: 0.7, octave: -1, ...wide(3, 24, 90) }),
    ],
    filter: filter('lowpass24', 160, 2.2, 9000, { velocitySensitivity: 0.2, keyTracking: 0 }),
    filterEnvelope: env(0.004, 3.6, 0, 1.2, 0.1),
    amplitudeEnvelope: env(0.004, 4.2, 0, 1.2, 0.4),
    lfos: lfos(lfo(6)),
    modulation: [mod('env_1', 'osc.2.detune', 1), mod('lfo_1', 'filter.cutoff', 0.04), mod('mod_wheel', 'filter.cutoff', 0.4)],
    effects: fx({ eq: { low: 0, mid: 0, high: 0 }, delay: echo(0.18), reverb: hall(0.45, 6000) }),
    masterVolume: 1,
  }),
  'Sub Drop': makePreset({
    oscillators: [
      osc('sine', { level: 0.8, octave: -2 }),
      osc('sub_warm', { level: 0.24, octave: -1 }),
    ],
    transient: trOn('click', 0.12, 0.012, 1600, 1),
    filter: filter('lowpass24', 700, 0.7, 600, { drive: 0.2, keyTracking: 0 }),
    filterEnvelope: env(0.002, 1.6, 0, 0.6, 0.1),
    amplitudeEnvelope: env(0.003, 3, 0, 0.5, 0.4),
    lfos: lfos(),
    // Two octaves down to the played note
    modulation: [mod('env_1', 'osc.1.detune', 1), mod('env_1', 'osc.1.detune', 1), mod('env_1', 'osc.2.detune', 1),
      mod('env_1', 'osc.2.detune', 1), mod('mod_wheel', 'filter.cutoff', 0.4)],
    effects: fx({ drive: 0.2, eq: { low: 1.5, mid: 0, high: -2 } }),
    voiceMode: 'mono',
    masterVolume: 0.97,
  }),
  'Siren Sweep': makePreset({
    oscillators: [
      osc('juno_pulse', { waveformB: 'sine', morph: 0.4, level: 0.5 }),
      osc('triangle', { level: 0.34, detune: 5 }),
    ],
    filter: filter('lowpass', 2600, 1.6, 0, { drive: 0.1 }),
    filterEnvelope: env(0.01, 0.3, 1, 0.3),
    amplitudeEnvelope: env(0.02, 0.2, 1, 0.3, 0.5),
    lfos: lfos(beat('2', 'triangle')),
    modulation: [mod('lfo_1', 'osc.1.detune', 0.42), mod('lfo_1', 'osc.2.detune', 0.42), mod('mod_wheel', 'osc.1.morph', -0.4),
      mod('mod_wheel', 'filter.cutoff', 0.3)],
    effects: fx({ drive: 0.12, eq: { low: -3, mid: 1, high: 0 }, delay: echo(0.36, 0.5), reverb: plate(0.3) }),
    voiceMode: 'mono', portamento: 0.06, legato: true,
    masterVolume: 0.9,
  }),
  'Laser Zap': makePreset({
    oscillators: [
      osc('sawtooth', { waveformB: 'sine', morph: 0.4, level: 1, octave: 1 }),
      osc('square', { level: 0.44, octave: 1, detune: 9 }),
    ],
    fm: fmOn(1.5, 0.8, 0.12, 0, 0),
    filter: filter('lowpass', 1800, 3, 6000, { keyTracking: 0.2 }),
    filterEnvelope: env(0.001, 0.16, 0, 0.12, 0.1),
    amplitudeEnvelope: env(0.001, 0.3, 0, 0.14, 0.6),
    lfos: lfos(),
    modulation: [mod('env_1', 'osc.1.detune', 1), mod('env_1', 'osc.1.detune', 1), mod('env_1', 'osc.2.detune', 1),
      mod('env_1', 'osc.2.detune', 1), mod('mod_wheel', 'osc.1.morph', -0.4), mod('mod_wheel', 'filter.cutoff', 0.3)],
    effects: fx({ drive: 0.14, eq: { low: -3, mid: 0, high: 0 }, delay: echo(0.3, 0.45), reverb: plate(0.24) }),
    masterVolume: 1,
  }),
  'Reverse Swell': makePreset({
    oscillators: [
      osc('strings_ens', { waveformB: 'crystal_bell', morph: 0.1, level: 0.7, ...wide(5, 24, 90) }),
      osc('choir_ah', { level: 0.54, octave: 1, ...wide(3, 16, 90) }),
      osc('noise', { level: 0.06 }),
    ],
    filter: filter('lowpass', 400, 1.4, 8000, { velocitySensitivity: 0.2 }),
    filterEnvelope: env(2, 0.05, 1, 0.06, 0.1),
    amplitudeEnvelope: env(2, 0.05, 1, 0.06, 0.3),
    lfos: lfos(),
    modulation: [mod('env_1', 'osc.1.morph', 0.7), mod('mod_wheel', 'filter.cutoff', 0.35)],
    effects: fx({ eq: { low: -3, mid: 0, high: 1 }, reverb: hall(0.4, 9000) }),
    masterVolume: 1,
  }),

  // Lean on the key
  'Pressure Brass': makePreset({
    oscillators: [
      osc('brass_ens', { waveformB: 'supersaw_bright', morph: 0.1, level: 0.52, ...wide(3, 14, 60) }),
      osc('warm_saw', { level: 0.32, detune: -6 }),
      osc('sub_warm', { level: 0.2, octave: -1 }),
    ],
    filter: filter('lowpass24', 900, 1.8, 1800, { drive: 0.18 }),
    filterEnvelope: env(0.05, 0.35, 0.4, 0.3),
    amplitudeEnvelope: env(0.03, 0.25, 0.88, 0.3, 0.7),
    lfos: lfos(lfo(5.3)),
    modulation: [mod('aftertouch', 'filter.cutoff', 0.42), mod('aftertouch', 'osc.1.morph', 0.6), mod('velocity', 'filter.cutoff', 0.28),
      mod('lfo_1', 'osc.1.detune', 0.006), mod('mod_wheel', 'filter.resonance', 0.3), mod('mod_wheel', 'filter.cutoff', 0.2)],
    effects: fx({ drive: 0.18, eq: { low: 0, mid: 1, high: 1 }, chorus: chorus(0.22), reverb: hall(0.26) }),
    masterVolume: 0.54,
  }),
  'Breath Reed Lead': makePreset({
    oscillators: [
      osc('hollow_wood', { waveformB: 'pwm_thin', morph: 0.15, level: 0.56 }),
      osc('triangle', { level: 0.26, detune: 4 }),
      osc('pink_noise', { level: 0.05 }),
    ],
    transient: trOn('breath', 0.12, 0.08, 2400, 1.4),
    filter: filter('lowpass', 1100, 1.2, 1100),
    filterEnvelope: env(0.05, 0.3, 0.55, 0.2),
    amplitudeEnvelope: env(0.035, 0.2, 0.88, 0.2, 0.7),
    lfos: lfos(lfo(4.9)),
    modulation: [mod('aftertouch', 'osc.1.morph', 0.75), mod('aftertouch', 'osc.1.level', 0.5), mod('aftertouch', 'filter.cutoff', 0.35), mod('aftertouch', 'osc.3.level', 0.12),
      mod('lfo_1', 'osc.1.detune', 0.01), mod('velocity', 'filter.cutoff', 0.25), mod('mod_wheel', 'filter.cutoff', 0.3)],
    effects: fx({ eq: { low: -1, mid: 1, high: 0 }, delay: echo(0.18), reverb: plate(0.28) }),
    voiceMode: 'mono', portamento: 0.05, legato: true,
    masterVolume: 0.7,
  }),
  'Rising Choir': makePreset({
    oscillators: [
      osc('choir_ah', { waveformB: 'strings_ens', morph: 0.1, level: 0.5, ...wide(5, 20, 85) }),
      osc('choir_ah', { level: 0.06, octave: 1, ...wide(3, 16, 90) }),
      osc('sine', { level: 0.24, octave: -1 }),
    ],
    filter: filter('lowpass', 1300, 1, 500),
    filterEnvelope: env(0.5, 1, 0.8, 1),
    amplitudeEnvelope: env(0.35, 0.8, 0.9, 1.3, 0.5),
    lfos: lfos(lfo(0.19)),
    // Pressure brings in the upper octave and opens the vowel
    modulation: [mod('aftertouch', 'osc.2.level', 0.7), mod('aftertouch', 'filter.cutoff', 0.4), mod('aftertouch', 'osc.1.morph', 0.5),
      mod('lfo_1', 'osc.1.morph', 0.15), mod('velocity', 'filter.cutoff', 0.15), mod('mod_wheel', 'filter.cutoff', 0.3)],
    effects: fx({ eq: { low: -1.5, mid: 0, high: 1 }, chorus: chorus(0.35), reverb: hall(0.46, 8000) }),
    masterVolume: 0.87,
  }),
};
