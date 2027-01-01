/**
 * Leads of DAWG Nova that begin with something played: a recording gives the attack and the breath, a plain wave or a
 * held voice gives the length. A wave at the pitch of a struck recording takes single keys away from it (seen: 4 dB with
 * a Wurlitzer), so it sits an octave off, and every semitone is worth measuring after a change.
 */
import { env, fx, lfo, lfos, makePreset, mod, osc } from './studioPresets.js';

export const rec = (recording, opts = {}) => ({ ...osc('recording', opts), recording, start: opts.start ?? 0, hold: opts.hold ?? false });
export const held = (recording, start, opts) => rec(recording, { ...opts, start, hold: true });
export const grows = (slot, amount) => mod('env_1', `osc.${slot}.level`, amount);
const shakes = (...slots) => slots.map((slot) => mod('lfo_1', `osc.${slot}.detune`, 0.006));

const room = ({ drive = 0, wet = 0.2 } = {}) => fx({
  drive,
  eq: { low: -1.5, mid: 0, high: 0 },
  delay: { wet: 0.14, timeLeft: 0.28, timeRight: 0.42, feedback: 0.26, filterFreq: 3200 },
  reverb: { wet, roomType: 'hall', damping: 6000 },
});

/** `glide` in seconds makes it a lead of one voice; without it chords are possible. */
const lead = (oscillators, { cutoff, opens = 0, filterEnvelope = env(0.5, 1.5, 0.8, 0.6), glide = 0, vibrato, modulation = [], effects = room() }) => makePreset({
  oscillators,
  filter: { type: 'lowpass', cutoff, resonance: 0.6, envelopeAmount: opens, velocitySensitivity: 0.6, keyTracking: 0.3, drive: 0 },
  filterEnvelope,
  amplitudeEnvelope: env(0.004, 1.5, 0.85, 0.35),
  lfos: vibrato ? lfos(lfo(vibrato)) : lfos(),
  modulation: [mod('velocity', 'filter.cutoff', 0.3), mod('mod_wheel', 'filter.cutoff', 0.35), ...modulation],
  effects,
  voiceMode: glide ? 'mono' : 'poly',
  portamento: glide,
  masterVolume: 0.9,
});

export const RECORDED_LEADS = {
  'Night Tine Lead': lead([rec('wurlitzer', { level: 0.6 }), osc('sine', { level: 0.16, octave: -1 }), rec('flute', { level: 0.26, octave: 1 })],
    { cutoff: 3000, glide: 0.03, effects: room({ drive: 0.1 }) }),
  'Breath Square Lead': lead([osc('juno_pulse', { level: 0.16 }), rec('flute', { level: 0.58 }), osc('triangle', { level: 0.24 })],
    { cutoff: 1400, opens: 700, filterEnvelope: env(0.01, 0.6, 0.55, 0.4), glide: 0.035, vibrato: 5.1, modulation: shakes(1, 3) }),
  'Far Choir Lead': lead([rec('choir-oh', { level: 0.7, start: 0.06 }), rec('flute', { level: 0.4 }), rec('harp', { level: 0.3 })],
    { cutoff: 3200, glide: 0.025, effects: room({ wet: 0.24 }) }),
  'Canyon Wire Lead': lead([rec('electric-guitar', { level: 0.6 }), rec('flute', { level: 0.42 }), osc('sub_warm', { level: 0.1, octave: -1 })],
    { cutoff: 3000, glide: 0.025 }),
  'Soft Moon Lead': lead([osc('triangle', { level: 0.42 }), rec('flute', { level: 0.42 }), rec('rhodes-mk1', { level: 0.34 })],
    { cutoff: 3400, glide: 0.035, vibrato: 5, modulation: shakes(1) }),
  'Dusk Keys Lead': lead([rec('rhodes-mk1', { level: 0.55 }), rec('flute', { level: 0.2, octave: 1 }), held('choir-oh', 0.35, { level: 0.04, octave: -1 })],
    { cutoff: 3600, modulation: [grows(3, 0.3)], effects: room({ drive: 0.12 }) }),
};
