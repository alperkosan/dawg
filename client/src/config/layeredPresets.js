import { INSTRUMENT_TYPES } from './constants';
import { backOf, recordingById } from './layers';

/**
 * Recordings with a sound behind them, ready to play: one channel, one instrument (see lib/audio/instruments/layer).
 * The numbers are what the window itself would find for these pairs with their phrase; nothing is measured on opening.
 */
const fit = (home, octave, cut, dark, attack, level, gain) => ({ home, octave, cut, dark, attack, level, gain });

// id, name, colour, recording in front, sound behind it (see layers.js), phrase, [at, amount], [decay, sustain] of the recording, fit
export const LAYERED_PRESETS = [
  ['midnight-grand', 'Midnight Grand', '#6d7fd1', 'concert-grand-piano', 'nova:Juno Dream Pad', 'arpeggio', [0.2, 0.46], [680, 88.8], fit(65, 0, 200, 0, 0.235, -11, -0.78)],
  ['chapel-keys', 'Chapel Keys', '#c9a45c', 'concert-grand-piano', 'nova:Angelic Choir Pad', 'slow', [0.3, 0.26], [1020, 96.6], fit(65, 0, 200, -6, 0.391, -18.4, 0.14)],
  ['marble-hall', 'Marble Hall', '#b9b6ae', 'concert-grand-piano', 'rec:choir-oh', 'arpeggio', [0.25, 0.61], [850, 79.2], fit(65, 0, 200, 0, 0.386, -10, -0.5)],
  ['last-letter', 'Last Letter', '#c98f8f', 'concert-grand-piano', 'rec:studio-strings', 'chords', [0.3, 0.37], [1020, 92.9], fit(65, 0, 200, -4, 0.382, -13.8, -0.18)],
  ['cold-avenue', 'Cold Avenue', '#5b7083', 'concert-grand-piano', 'nova:Dark Noir Atmos', 'arpeggio', [0.2, 0.4], [680, 91.7], fit(65, 1, 200, 0, 0.294, -14.3, -0.68)],
  ['frost-rhodes', 'Frost Rhodes', '#7fc4d9', 'rhodes-mk1', 'nova:Ethereal Glass Pad', 'chords', [0.2, 0.28], [680, 96], fit(63, 0, 170, -10, 0.253, -10.3, -0.47)],
  ['cabin-air', 'Cabin Air', '#b98b62', 'rhodes-mk1', 'nova:Juno Dream Pad', 'slow', [0.25, 0.24], [850, 97.1], fit(63, 0, 170, -8, 0.444, -10.7, -0.36)],
  ['dusty-window', 'Dusty Window', '#c2a878', 'rhodes-mk1', 'rec:alto-flute', 'slow', [0.3, 0.26], [1020, 96.6], fit(60, 0, 150, 0, 0.376, -11.2, -0.38)],
  ['basement-psalm', 'Basement Psalm', '#8f6bb3', 'wurlitzer', 'rec:choir-oh', 'chords', [0.25, 0.32], [850, 94.7], fit(59, 0, 140, -1, 0.319, -9.7, -0.33)],
  ['sunday-static', 'Sunday Static', '#e3b15c', 'wurlitzer', 'nova:Airline Pad', 'slow', [0.3, 0.24], [1020, 97.1], fit(59, 0, 140, -9, 0.418, -12.1, -0.34)],
  ['ash-nylon', 'Ash Nylon', '#9a9a94', 'spanish-guitar', 'nova:Dark Noir Atmos', 'arpeggio', [0.25, 0.75], [850, 66.1], fit(63, 1, 170, -4, 0.329, -3.7, -1.72)],
  ['tide-nylon', 'Tide Nylon', '#3fa79a', 'spanish-guitar', 'nova:Glass Tide', 'slow', [0.25, 0.27], [850, 96.3], fit(63, 0, 170, -4, 0.36, -10.8, 0.22)],
  ['black-rosary', 'Black Rosary', '#7d5a6e', 'spanish-guitar', 'rec:choir-ah', 'arpeggio', [0.25, 0.68], [850, 73.3], fit(58, 0, 130, -4, 0.39, -3.9, -0.42)],
  ['olive-wind', 'Olive Wind', '#9fb35a', 'spanish-guitar', 'rec:flute', 'arpeggio', [0.25, 0.68], [850, 73.3], fit(58, 1, 130, -4, 0.368, -3.2, -0.4)],
  ['slow-neon', 'Slow Neon', '#d97aa8', 'electric-guitar', 'nova:Solar Drift Pad', 'chords', [0.25, 0.31], [850, 95.1], fit(63, 0, 170, 0, 0.364, -12.3, -0.3)],
  ['pale-harbor', 'Pale Harbor', '#8fb4c4', 'electric-guitar', 'rec:choir-oh', 'arpeggio', [0.25, 0.62], [585, 78.5], fit(61, 0, 160, 0, 0.313, -3.7, -0.27)],
  ['iron-vesper', 'Iron Vesper', '#b0564c', 'distorted-guitar', 'rec:choir-ah', 'line', [0.3, 0.8], [713, 60], fit(61, 0, 160, 0, 0.415, -2, 0.26)],
  ['snow-globe', 'Snow Globe', '#a9c3e6', 'vibraphone', 'nova:Angelic Choir Pad', 'arpeggio', [0.2, 0.43], [371, 90.3], fit(75, -1, 220, -5, 0.276, -6, -0.55)],
  ['paper-moon', 'Paper Moon', '#e0cf9b', 'vibraphone', 'nova:Lush Horizon Strings', 'slow', [0.3, 0.26], [454, 96.6], fit(75, -1, 220, -2, 0.402, -11.2, -0.34)],
  ['blue-lantern', 'Blue Lantern', '#4f8fd6', 'vibraphone', 'rec:alto-flute', 'slow', [0.3, 0.26], [557, 96.6], fit(71, -1, 220, 0, 0.441, -9.3, -0.35)],
  ['deep-wood', 'Deep Wood', '#8a5a3c', 'upright-bass', 'nova:Spinz 808 Sub', 'bass', [0.12, 0.6], [380, 80], fit(36, 1, 0, 0, 0.204, -19.7, -0.93)],
  ['crypt-walk', 'Crypt Walk', '#6f7f5e', 'upright-bass', 'rec:choir-oh', 'bass', [0.2, 0.72], [680, 69.4], fit(41, 0, 0, 0, 0.3, -6.1, -0.96)],
  ['night-freight', 'Night Freight', '#a97e4f', 'finger-bass', 'rec:studio-strings', 'bass', [0.15, 0.63], [510, 77.7], fit(40, 0, 0, 0, 0.19, -4.8, -0.71)],
  ['winter-nave', 'Winter Nave', '#b7a4dc', 'choir-ah', 'rec:studio-strings', 'slow', [0.4, 0.38], [1050, 92.5], fit(63, 0, 170, 0, 0.611, -6.9, -0.14)],
  ['frozen-breath', 'Frozen Breath', '#86d0d8', 'choir-oh', 'nova:Glass Tide', 'slow', [0.4, 0.39], [669, 92.1], fit(63, 0, 170, 0, 0.611, -6.8, -0.05)],
  ['smoke-ritual', 'Smoke Ritual', '#8a7f8c', 'choir-oh', 'nova:Dark Noir Atmos', 'line', [0.35, 0.69], [678, 72.4], fit(63, 1, 170, 0, 0.477, -4.7, -0.44)],
  ['first-thaw', 'First Thaw', '#a3d9b1', 'flute', 'rec:choir-oh', 'slow', [0.35, 0.38], [556, 92.5], fit(76, -1, 220, 0, 0.479, -7.4, -0.07)],
  ['kite-weather', 'Kite Weather', '#69c3f0', 'flute', 'nova:Glass Tide', 'line', [0.3, 0.67], [481, 74.2], fit(76, -1, 220, 0, 0.442, -1.7, -0.41)],
  ['jade-fog', 'Jade Fog', '#3f8f74', 'alto-flute', 'nova:Dark Noir Atmos', 'line', [0.3, 0.57], [540, 82.2], fit(66, 0, 210, 0, 0.418, -4.9, -0.79)],
  ['evening-river', 'Evening River', '#5f86a8', 'alto-flute', 'rec:studio-strings', 'slow', [0.35, 0.42], [837, 90.8], fit(66, 0, 210, -2, 0.525, -6.1, 0)],
  ['grey-cathedral', 'Grey Cathedral', '#a3a9b5', 'studio-strings', 'rec:choir-ah', 'slow', [0.4, 0.32], [900, 94.7], fit(60, 0, 150, 0, 0.661, -9.2, -0.21)],
  ['slow-verdict', 'Slow Verdict', '#8c4f63', 'studio-strings', 'nova:Obsidian Tension Pad', 'line', [0.3, 0.7], [1020, 71.4], fit(60, 0, 150, -1, 0.169, -7.1, -0.47)],
].map(([id, name, color, recording, behind, phrase, [at, amount], [decay, sustain], found]) => {
  const { multiSamples, envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release, releaseShape } = recordingById(recording);
  const { sound } = backOf(behind);
  const front = { envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release };
  return {
    id, name, color, phrase, multiSamples, front: recording, back: behind, added: '2026-12-26',
    patch: { recording, ...front, releaseShape, decay, sustain, cutItself: false, back: { ...sound, at, amount, start: { at, amount }, front, fit: found } },
  };
});

export const layeredInstrument = (preset, name = preset.name) => ({
  id: `layered_${Date.now()}`, type: INSTRUMENT_TYPES.SAMPLE, name, color: preset.color, presetId: `factory:${preset.id}`,
  multiSamples: preset.multiSamples, ...structuredClone(preset.patch),
});
