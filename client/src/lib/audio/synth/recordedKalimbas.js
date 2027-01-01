/**
 * Kalimbas of DAWG Nova, made of recordings of other instruments. What makes a plucked tine is a short ring at about five
 * and a half times its pitch, and the knock of the box. The body comes from a harp or a marimba, never from both: at one
 * pitch they take whole notes from each other (measured: 7 dB, and no listener noticed in a phrase).
 */
import { env, fx, makePreset, mod, osc, trOn } from './studioPresets.js';
import { grows, rec } from './recordedLeads.js';

/** The ring of the tine, 30 semitones up. The filter envelope opens it for a moment, not the filter. */
const tine = () => osc('sine', { octave: 2, semitone: 6, level: 0.004 });

const kalimba = (body, { ring, knock, cutoff, amp, eq }) => makePreset({
  oscillators: [body, tine()],
  transient: trOn('mallet', knock.level, 0.012, knock.freq, 1.6),
  filter: { type: 'lowpass', cutoff, resonance: 0.5, envelopeAmount: 0, velocitySensitivity: 0.6, keyTracking: 0.2, drive: 0 },
  filterEnvelope: env(0.001, 0.09, 0, 0.1, 0.9),
  amplitudeEnvelope: amp,
  modulation: [mod('velocity', 'filter.cutoff', 0.3), mod('mod_wheel', 'filter.cutoff', 0.35), grows(2, ring)],
  effects: fx({ drive: 0.04, eq: { low: 0, mid: 0.5, high: 0, ...eq }, delay: { wet: 0, timeLeft: 0.28, timeRight: 0.42, feedback: 0.25, filterFreq: 3500 }, reverb: { wet: 0.16, roomType: 'room', damping: 5500 } }),
  masterVolume: 0.9,
});

export const RECORDED_KALIMBAS = {
  'River Thumb Kalimba': kalimba(rec('harp', { level: 0.75 }),
    { ring: 0.13, knock: { level: 0.32, freq: 750 }, cutoff: 6200, amp: env(0.001, 0.8, 0.1, 0.5), eq: { low: 0.5, mid: 1 } }),
  'Soft Wood Kalimba': kalimba(rec('marimba', { level: 0.75 }),
    { ring: 0.14, knock: { level: 0.2, freq: 1900 }, cutoff: 7000, amp: env(0.001, 0.9, 0.12, 0.5) }),
};
