/**
 * Basses of DAWG Nova that are plucked by a hand: a plain wave at the pitch of the key is the body, and a recording an
 * octave above it gives the strike and the string. At the same pitch the two would take the lowest notes from each other.
 */
import { env, fx, makePreset, mod, osc } from './studioPresets.js';
import { grows, held, rec } from './recordedLeads.js';

const bass = (oscillators, { filter, filterEnvelope = env(0.003, 0.5, 0.35, 0.2), amp, modulation = [], eq = {} }) => makePreset({
  oscillators,
  filter: { type: 'lowpass', resonance: 0.7, envelopeAmount: 0, velocitySensitivity: 0.6, keyTracking: 0.3, drive: 0, ...filter },
  filterEnvelope,
  amplitudeEnvelope: amp,
  modulation: [mod('velocity', 'filter.cutoff', 0.3), mod('mod_wheel', 'filter.cutoff', 0.35), ...modulation],
  effects: fx({ drive: 0.1, eq: { low: 0, mid: 0, high: 0, ...eq }, reverb: { wet: 0.03, roomType: 'room', damping: 4000 } }),
  voiceMode: 'mono',
  portamento: 0.02,
  masterVolume: 0.9,
});

export const RECORDED_BASSES = {
  'Deep Wood Bass': bass([osc('sine', { level: 0.5 }), rec('upright-bass', { level: 0.48, octave: 1 }), held('upright-bass', 0.25, { level: 0.01, octave: 1 })],
    { filter: { cutoff: 1900 }, filterEnvelope: env(0.4, 1, 0.8, 0.3), amp: env(0.003, 1.5, 0.92, 0.14), modulation: [grows(3, 0.18)] }),
  'Night Saw Bass': bass([osc('warm_saw', { level: 0.24 }), rec('upright-bass', { level: 0.44, octave: 1 }), osc('sine', { level: 0.3 })],
    { filter: { type: 'lowpass24', cutoff: 420, resonance: 1, envelopeAmount: 1600 }, filterEnvelope: env(0.002, 0.22, 0.2, 0.14), amp: env(0.002, 1, 0.8, 0.12) }),
  'Round Pulse Bass': bass([osc('juno_pulse', { level: 0.3 }), rec('finger-bass', { level: 0.45, octave: 1 }), osc('triangle', { level: 0.25 })],
    { filter: { type: 'lowpass24', cutoff: 520, envelopeAmount: 1300 }, filterEnvelope: env(0.002, 0.28, 0.25, 0.15), amp: env(0.003, 1.2, 0.75, 0.14), eq: { mid: -1 } }),
  'Silk Thread Bass': bass([osc('sine', { level: 0.5 }), rec('harp', { level: 0.66, octave: 1 })],
    { filter: { cutoff: 2200 }, amp: env(0.002, 1.5, 0.85, 0.15) }),
};
