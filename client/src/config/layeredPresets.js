import { INSTRUMENT_TYPES } from './constants';
import { backOf, recordingById } from './layers';

/**
 * Recordings with a sound behind them, ready to play: one channel, one instrument (see lib/audio/instruments/layer).
 * The numbers are what the window itself would find for these pairs with their phrase; nothing is measured on opening.
 */
const fit = (home, octave, cut, dark, attack, level, gain) => ({ home, octave, cut, dark, attack, level, gain });

// id, name, colour, recording in front, sound behind it (see layers.js), phrase, [at, amount], [decay, sustain] of the recording, fit, { tone: Hz above which the recording is softer, added }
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
  ['moon-current', 'Moon Current', '#8fb8de', 'harp', 'nova:Glass Tide', 'arpeggio', [0.3, 0.5], [1020, 86.6], fit(66, 0, 210, -11, 0.49, -5.9, -0.72), { tone: 4500, added: '2026-12-31' }],
  ['velvet-bramble', 'Velvet Bramble', '#7a4a6b', 'harp', 'nova:Dark Noir Atmos', 'arpeggio', [0.25, 0.39], [850, 92.1], fit(66, 0, 210, -1, 0.345, -8.1, -0.76), { tone: 4500, added: '2026-12-31' }],
  ['ivory-stair', 'Ivory Stair', '#d8cdb4', 'harp', 'rec:studio-strings', 'slow', [0.35, 0.31], [1190, 95.1], fit(66, 0, 210, -12, 0.488, -10.5, -0.04), { tone: 4500, added: '2026-12-31' }],
  ['high-cirrus', 'High Cirrus', '#b5d3dc', 'harp', 'nova:Airline Pad', 'arpeggio', [0.25, 0.44], [850, 89.8], fit(66, 0, 210, -13, 0.326, -7.9, -0.73), { tone: 4500, added: '2026-12-31' }],
  ['amber-veil', 'Amber Veil', '#d9a24a', 'harp', 'nova:Solar Drift Pad', 'arpeggio', [0.25, 0.44], [850, 89.8], fit(66, 0, 210, -9, 0.372, -9.1, -0.75), { tone: 4500, added: '2026-12-31' }],
  ['frozen-fountain', 'Frozen Fountain', '#86d0d6', 'harp', 'nova:Ethereal Glass Pad', 'arpeggio', [0.25, 0.4], [850, 91.7], fit(66, 0, 210, -11, 0.364, -8.3, -0.78), { tone: 4500, added: '2026-12-31' }],
  ['driftwood-night', 'Driftwood Night', '#5a5f73', 'marimba', 'nova:Dark Noir Atmos', 'arpeggio', [0.25, 0.49], [850, 87.2], fit(69, 0, 220, -8, 0.326, -8.3, -0.5), { tone: 4500, added: '2026-12-31' }],
  ['cedar-haze', 'Cedar Haze', '#a9764f', 'marimba', 'nova:Juno Dream Pad', 'arpeggio', [0.2, 0.44], [680, 89.8], fit(69, -1, 220, -12, 0.37, -3.9, -0.51), { tone: 4500, added: '2026-12-31' }],
  ['hollow-reef', 'Hollow Reef', '#4a9c93', 'marimba', 'nova:Glass Tide', 'arpeggio', [0.25, 0.5], [850, 86.6], fit(69, -1, 220, -14, 0.405, -3.5, -0.48), { tone: 4500, added: '2026-12-31' }],
  ['warm-timber', 'Warm Timber', '#cf7f45', 'marimba', 'nova:Solar Drift Pad', 'arpeggio', [0.25, 0.51], [850, 86], fit(69, -1, 220, -15, 0.348, -7.1, -0.48), { tone: 4500, added: '2026-12-31' }],
  ['paper-canopy', 'Paper Canopy', '#c3cf9a', 'marimba', 'nova:Airline Pad', 'arpeggio', [0.25, 0.56], [850, 82.8], fit(69, -1, 220, -17, 0.322, -5.3, -0.43), { tone: 4500, added: '2026-12-31' }],
  ['linen-shore', 'Linen Shore', '#e2cfa6', 'marimba', 'nova:Lush Horizon Strings', 'arpeggio', [0.25, 0.53], [850, 84.8], fit(69, -1, 220, -16, 0.372, -4.2, -0.46), { tone: 4500, added: '2026-12-31' }],
].map(([id, name, color, recording, behind, phrase, [at, amount], [decay, sustain], found, { tone, added = '2026-12-26' } = {}]) => {
  const { multiSamples, envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release, releaseShape } = recordingById(recording);
  const { sound } = backOf(behind);
  const front = { envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release };
  return {
    id, name, color, phrase, multiSamples, front: recording, back: behind, added,
    patch: { recording, ...front, releaseShape, decay, sustain, cutItself: false, ...(tone && { filterCutoff: tone }), back: { ...sound, at, amount, start: { at, amount }, front, fit: found } },
  };
});

export const layeredInstrument = (preset, name = preset.name) => ({
  id: `layered_${Date.now()}`, type: INSTRUMENT_TYPES.SAMPLE, name, color: preset.color, presetId: `factory:${preset.id}`,
  multiSamples: preset.multiSamples, ...structuredClone(preset.patch),
});
