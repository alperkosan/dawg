/**
 * Fourth set of DAWG Nova factory sounds: recordings in the slots. A slot plays its recording from the beginning, from
 * a later point without the strike, or holds one moment of it for as long as the key is down.
 */
import { env, fx, makePreset, mod, osc } from './studioPresets.js';

const rec = (recording, opts = {}) => ({ ...osc('recording', opts), recording, start: opts.start ?? 0, hold: opts.hold ?? false });
const held = (recording, start, opts) => rec(recording, { ...opts, start, hold: true });
/** The slots behind the strike grow slowly while the key is down: the filter envelope opens them, not the filter. */
const grows = (...slots) => slots.map(([n, amount]) => mod('env_1', `osc.${n}.level`, amount));

/**
 * A struck recording, something held behind it that grows, and mostly a second strike. Two recordings struck at one pitch can
 * take single notes away from each other (seen: 7 dB), so measure every semitone after a change, or put one an octave away.
 */
const struck = (oscillators, { cutoff, behind = [], amp = env(0.003, 3, 0.45, 0.8), effects }) => makePreset({
  oscillators,
  filter: { type: 'lowpass', cutoff, resonance: 0.5, envelopeAmount: 0, velocitySensitivity: 0.6, keyTracking: 0.2, drive: 0 },
  filterEnvelope: env(0.7, 1.5, 0.75, 0.9),
  amplitudeEnvelope: amp,
  modulation: [mod('velocity', 'filter.cutoff', 0.28), mod('mod_wheel', 'filter.cutoff', 0.35), ...grows(...behind)],
  effects,
  masterVolume: 0.9,
});
const room = (wet, eq = {}) => fx({ drive: 0, eq: { low: -1, mid: 0, high: 0, ...eq }, reverb: { wet, roomType: 'hall', damping: 6500 } });

export const RECORDED_PRESETS = {
  // Keys
  'Hushed Hour Piano': struck([rec('concert-grand-piano', { level: 0.9 }), held('alto-flute', 0.4, { level: 0.01 }), rec('harp', { level: 0.2 })],
    { cutoff: 2400, behind: [[2, 0.14]], effects: room(0.26, { high: -1 }) }),
  'Ink And Wood Piano': struck([rec('concert-grand-piano', { level: 0.8 }), held('choir-oh', 0.35, { level: 0.01 }), rec('marimba', { level: 0.3 })],
    { cutoff: 3200, behind: [[2, 0.2]], effects: room(0.24, { high: -1 }) }),
  'Lantern Keys': struck([rec('wurlitzer', { level: 0.5 }), held('choir-oh', 0.35, { level: 0.01 }), rec('concert-grand-piano', { level: 0.45 })],
    { cutoff: 2200, behind: [[2, 0.16]], effects: room(0.24, { high: -1 }) }),
  'Moth Wing Keys': struck([rec('rhodes-mk1', { level: 0.4 }), held('alto-flute', 0.4, { level: 0.01 }), rec('concert-grand-piano', { level: 0.55 })],
    { cutoff: 2100, behind: [[2, 0.14]], amp: env(0.003, 2.6, 0.38, 1), effects: room(0.26, { low: -1, high: -1 }) }),
  'Glasshouse Vibraphone': struck([rec('vibraphone', { level: 0.4 }), held('choir-oh', 0.35, { level: 0.01 }), rec('marimba', { level: 0.32, octave: -1 })],
    { cutoff: 1700, behind: [[2, 0.16]], amp: env(0.003, 3, 0.4, 1.1), effects: room(0.26, { low: -1.5, high: -1.5 }) }),

  // Plucks
  'Still Water Harp': struck([rec('harp', { level: 0.85 }), held('choir-oh', 0.35, { level: 0.01 }), rec('concert-grand-piano', { level: 0.3 })],
    { cutoff: 2600, behind: [[2, 0.16]], amp: env(0.004, 2.6, 0.38, 1), effects: room(0.28, { high: -0.5 }) }),
  'Slow Rain Marimba': struck([rec('marimba', { level: 0.9 }), held('alto-flute', 0.4, { level: 0.01, octave: 1 }), held('marimba', 0.15, { level: 0.1 })],
    { cutoff: 4000, behind: [[2, 0.1]], amp: env(0.002, 1.8, 0.3, 0.9), effects: room(0.24, { low: -1.5, high: -0.5 }) }),
  'Moss And Bark Mallet': struck([rec('marimba', { level: 0.8 }), held('choir-ah', 0.35, { level: 0.01 }), rec('harp', { level: 0.3 })],
    { cutoff: 3600, behind: [[2, 0.18]], amp: env(0.002, 2.2, 0.35, 1), effects: room(0.26, { low: -1.5 }) }),
  'Cedar Step Mallet': struck([rec('marimba', { level: 0.6 }), held('choir-oh', 0.35, { level: 0.01 }), rec('concert-grand-piano', { level: 0.45 })],
    { cutoff: 2600, behind: [[2, 0.16]], amp: env(0.003, 2.6, 0.38, 1), effects: room(0.26, { low: -1.5, high: -1 }) }),
  'Candle Row Bells': struck([rec('vibraphone', { level: 0.35 }), held('alto-flute', 0.4, { level: 0.01 }), rec('concert-grand-piano', { level: 0.6 })],
    { cutoff: 1900, behind: [[2, 0.14]], amp: env(0.003, 2.6, 0.38, 1), effects: room(0.26, { low: -1, high: -1 }) }),
};
