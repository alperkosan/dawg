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
  ['last-letter', 'Last Letter', '#c98f8f', 'concert-grand-piano', 'rec:cello', 'chords', [0.3, 0.41], [1020, 91.2], fit(65, -1, 200, -3, 0.418, -10.4, -0.13)],
  ['cold-avenue', 'Cold Avenue', '#5b7083', 'concert-grand-piano', 'nova:Dark Noir Atmos', 'arpeggio', [0.2, 0.4], [680, 91.7], fit(65, 1, 200, 0, 0.294, -14.3, -0.68)],
  ['frost-rhodes', 'Frost Rhodes', '#7fc4d9', 'rhodes-mk1', 'nova:Ethereal Glass Pad', 'chords', [0.2, 0.28], [680, 96], fit(63, 0, 170, -10, 0.253, -10.3, -0.47)],
  ['cabin-air', 'Cabin Air', '#b98b62', 'rhodes-mk1', 'nova:Juno Dream Pad', 'slow', [0.25, 0.24], [850, 97.1], fit(63, 0, 170, -8, 0.444, -10.7, -0.36)],
  ['dusty-window', 'Dusty Window', '#c2a878', 'rhodes-mk1', 'rec:alto-flute', 'slow', [0.3, 0.26], [1020, 96.6], fit(60, 0, 150, 0, 0.376, -11.2, -0.38)],
  ['basement-psalm', 'Basement Psalm', '#8f6bb3', 'wurlitzer', 'rec:choir-oh', 'chords', [0.25, 0.32], [850, 94.7], fit(59, 0, 140, -1, 0.319, -9.7, -0.33)],
  ['dim-parlor', 'Dim Parlor', '#a0674b', 'wurlitzer', 'rec:cello', 'chords', [0.25, 0.31], [850, 95.1], fit(59, 0, 140, -6, 0.342, -8, -0.32)],
  ['sunday-static', 'Sunday Static', '#e3b15c', 'wurlitzer', 'nova:Airline Pad', 'slow', [0.3, 0.24], [1020, 97.1], fit(59, 0, 140, -9, 0.418, -12.1, -0.34)],
  ['ash-nylon', 'Ash Nylon', '#9a9a94', 'spanish-guitar', 'nova:Dark Noir Atmos', 'arpeggio', [0.25, 0.75], [850, 66.1], fit(63, 1, 170, -4, 0.329, -3.7, -1.72)],
  ['tide-nylon', 'Tide Nylon', '#3fa79a', 'spanish-guitar', 'nova:Glass Tide', 'slow', [0.25, 0.27], [850, 96.3], fit(63, 0, 170, -4, 0.36, -10.8, 0.22)],
  ['black-rosary', 'Black Rosary', '#7d5a6e', 'spanish-guitar', 'rec:choir-ah', 'arpeggio', [0.25, 0.68], [850, 73.3], fit(58, 0, 130, -4, 0.39, -3.9, -0.42)],
  ['walnut-road', 'Walnut Road', '#b07a3f', 'spanish-guitar', 'rec:cello', 'arpeggio', [0.25, 0.76], [850, 65], fit(58, 0, 130, -8, 0.363, -0.7, -0.28)],
  ['slow-neon', 'Slow Neon', '#d97aa8', 'electric-guitar', 'nova:Solar Drift Pad', 'chords', [0.25, 0.31], [850, 95.1], fit(63, 0, 170, 0, 0.364, -12.3, -0.3)],
  ['pale-harbor', 'Pale Harbor', '#8fb4c4', 'electric-guitar', 'rec:choir-oh', 'arpeggio', [0.25, 0.62], [585, 78.5], fit(61, 0, 160, 0, 0.313, -3.7, -0.27)],
  ['iron-vesper', 'Iron Vesper', '#b0564c', 'distorted-guitar', 'rec:choir-ah', 'line', [0.3, 0.8], [713, 60], fit(61, 0, 160, 0, 0.415, -2, 0.26)],
  ['snow-globe', 'Snow Globe', '#a9c3e6', 'vibraphone', 'nova:Angelic Choir Pad', 'arpeggio', [0.2, 0.43], [371, 90.3], fit(75, -1, 220, -5, 0.276, -6, -0.55)],
  ['paper-moon', 'Paper Moon', '#e0cf9b', 'vibraphone', 'nova:Lush Horizon Strings', 'slow', [0.3, 0.26], [454, 96.6], fit(75, -1, 220, -2, 0.402, -11.2, -0.34)],
  ['blue-lantern', 'Blue Lantern', '#4f8fd6', 'vibraphone', 'rec:alto-flute', 'slow', [0.3, 0.26], [557, 96.6], fit(71, -1, 220, 0, 0.441, -9.3, -0.35)],
  ['deep-wood', 'Deep Wood', '#8a5a3c', 'upright-bass', 'nova:Spinz 808 Sub', 'bass', [0.12, 0.6], [380, 80], fit(36, 1, 0, 0, 0.204, -19.7, -0.93)],
  ['crypt-walk', 'Crypt Walk', '#6f7f5e', 'upright-bass', 'rec:choir-oh', 'bass', [0.2, 0.72], [680, 69.4], fit(41, 0, 0, 0, 0.3, -6.1, -0.96)],
  ['night-freight', 'Night Freight', '#a97e4f', 'finger-bass', 'rec:studio-strings', 'bass', [0.15, 0.63], [510, 77.7], fit(40, 0, 0, 0, 0.19, -4.8, -0.71)],
  ['empty-pew', 'Empty Pew', '#6d6a94', 'cello', 'rec:choir-ah', 'line', [0.3, 0.8], [627, 60], fit(54, 0, 120, 0, 0.369, -3.1, 0.22)],
  ['slow-verdict', 'Slow Verdict', '#8c4f63', 'cello', 'nova:Obsidian Tension Pad', 'line', [0.3, 0.54], [465, 84.2], fit(54, 0, 120, 0, 0.414, -6.2, -0.79)],
  ['winter-nave', 'Winter Nave', '#b7a4dc', 'choir-ah', 'rec:studio-strings', 'slow', [0.4, 0.38], [1050, 92.5], fit(63, 0, 170, 0, 0.611, -6.9, -0.14)],
  ['low-vigil', 'Low Vigil', '#7c86b8', 'choir-oh', 'rec:cello', 'slow', [0.4, 0.43], [660, 90.3], fit(63, -1, 170, 0, 0.568, -3.3, 0.07)],
  ['smoke-ritual', 'Smoke Ritual', '#8a7f8c', 'choir-oh', 'nova:Dark Noir Atmos', 'line', [0.35, 0.69], [678, 72.4], fit(63, 1, 170, 0, 0.477, -4.7, -0.44)],
  ['jade-fog', 'Jade Fog', '#3f8f74', 'alto-flute', 'nova:Dark Noir Atmos', 'line', [0.3, 0.57], [540, 82.2], fit(66, 0, 210, 0, 0.418, -4.9, -0.79)],
  ['first-thaw', 'First Thaw', '#a3d9b1', 'flute', 'rec:choir-oh', 'slow', [0.35, 0.38], [556, 92.5], fit(76, -1, 220, 0, 0.479, -7.4, -0.07)],
  ['after-hours', 'After Hours', '#ea907c', 'vocal-chop', 'rec:studio-strings', 'line', [0.22, 0.3], [520, 82], fit(60, 0, 185, -3, 0.18, -12, -0.5)],
  ['short-bow', 'Short Bow', '#cc895e', 'spiccato-strings', 'rec:cello', 'arpeggio', [0.13, 0.24], [300, 48], fit(57, 0, 120, -2, 0.06, -13, -0.6)],
  ['grey-cathedral', 'Grey Cathedral', '#a3a9b5', 'studio-strings', 'rec:choir-ah', 'slow', [0.4, 0.32], [900, 94.7], fit(60, 0, 150, 0, 0.661, -9.2, -0.21)],
  ['blue-hour', 'Blue Hour', '#728ba5', 'choir-mm', 'rec:reed-flute', 'slow', [0.39, 0.37], [611, 92.9], fit(59, 0, 140, -5, 0.539, -6.7, -0.09), '2026-12-29'],
  ['burial-vault', 'Burial Vault', '#554362', 'dark-male-choir', 'rec:grit-strings', 'line', [0.35, 0.76], [595, 65], fit(54, -1, 120, 0, 0.497, 1.3, -0.07), '2026-12-29'],
  ['copper-rain', 'Copper Rain', '#c78052', 'tine-piano', 'rec:noir-horns', 'arpeggio', [0.16, 0.46], [544, 88.8], fit(59, 0, 140, 0, 0.217, -7.3, -0.6), '2026-12-29'],
  ['crossing', 'Crossing', '#be5f45', 'spiccato-strings', 'rec:balkan-choir', 'arpeggio', [0.11, 0.3], [355, 95.4], fit(60, 0, 150, 0, 0.028, -6.8, -0.55), '2026-12-29'],
  ['frozen-lake', 'Frozen Lake', '#8dc9db', 'ice-strings', 'rec:choir-mm', 'slow', [0.38, 0.35], [728, 93.7], fit(69, -1, 220, 0, 0.505, -7.4, -0.15), '2026-12-29'],
  ['last-word', 'Last Word', '#cd565f', 'choir-stab', 'rec:dark-male-choir', 'line', [0.1, 0.53], [340, 84.8], fit(61, -1, 160, 0, 0.151, -7.3, -0.97), '2026-12-29'],
  ['low-light', 'Low Light', '#bb8253', 'noir-horns', 'rec:string-section', 'line', [0.32, 0.77], [600, 63.8], fit(61, 0, 160, -3, 0.409, -1.7, 0.04), '2026-12-29'],
  ['mountain-pass', 'Mountain Pass', '#cc9349', 'string-section', 'rec:balkan-choir', 'slow', [0.36, 0.34], [810, 94], fit(60, 0, 150, 0, 0.473, -10.5, -0.17), '2026-12-29'],
  ['night-watch', 'Night Watch', '#7f7b91', 'string-section', 'rec:dark-male-choir', 'line', [0.28, 0.79], [862, 61.3], fit(60, 0, 150, 0, 0.424, -4.3, -0.1), '2026-12-29'],
  ['red-valley', 'Red Valley', '#a84653', 'balkan-choir', 'rec:string-section', 'line', [0.28, 0.8], [658, 60], fit(66, 0, 210, 0, 0.436, -1, 0.11), '2026-12-29'],
  ['salt-wind', 'Salt Wind', '#568d8f', 'reed-flute', 'rec:balkan-drone', 'line', [0.25, 0.8], [506, 60], fit(60, 0, 150, -2, 0.322, -3.9, 0.48), '2026-12-29'],
  ['soft-knock', 'Soft Knock', '#d9a465', 'tine-piano', 'rec:choir-mm', 'chords', [0.21, 0.36], [714, 93.3], fit(59, 0, 140, 0, 0.347, -11.7, 1.27), '2026-12-29'],
  ['still-water', 'Still Water', '#8799cc', 'balkan-choir', 'rec:balkan-drone', 'line', [0.26, 0.8], [561, 60], fit(66, 0, 210, 0, 0.352, -2.8, 0.21), '2026-12-29'],
  ['stone-circle', 'Stone Circle', '#a07665', 'balkan-drone', 'rec:dark-male-choir', 'line', [0.42, 0.8], [1428, 60], fit(64, -1, 180, 0, 0.568, -3, -0.01), '2026-12-29'],
  ['underpass', 'Underpass', '#714936', 'grit-strings', 'rec:dark-male-choir', 'bass', [0.18, 0.76], [413, 65], fit(42, 0, 0, 0, 0.235, -3.7, 0.08), '2026-12-29'],
  ['undertow', 'Undertow', '#996ba8', 'reverse-choir', 'rec:ice-strings', 'chords', [0.46, 0.8], [1564, 60], fit(59, 0, 140, -7, 0.657, -7.7, 2.79), '2026-12-29'],
].map(([id, name, color, recording, behind, phrase, [at, amount], [decay, sustain], found, added = '2026-12-26']) => {
  const { multiSamples, envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release, releaseShape } = recordingById(recording);
  const { sound } = backOf(behind);
  const front = { envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release };
  return {
    id, name, color, phrase, multiSamples, front: recording, back: behind, added,
    patch: { recording, ...front, releaseShape, decay, sustain, cutItself: false, back: { ...sound, at, amount, start: { at, amount }, front, fit: found } },
  };
});

export const layeredInstrument = (preset, name = preset.name) => ({
  id: `layered_${Date.now()}`, type: INSTRUMENT_TYPES.SAMPLE, name, color: preset.color, presetId: `factory:${preset.id}`,
  multiSamples: preset.multiSamples, ...structuredClone(preset.patch),
});
