import { INSTRUMENT_TYPES } from './constants';
import { MULTI_SAMPLER_PRESETS } from './instrumentCategories';

/**
 * Recordings with a synth behind them, ready to play: one channel, one instrument (see lib/audio/instruments/layer).
 * The numbers are what the window itself would find for these pairs with their phrase; nothing is measured on opening.
 */
const fit = (home, octave, cut, dark, attack, level, gain) => ({ home, octave, cut, dark, attack, level, gain });

// id, name, colour, recording, sound behind it, phrase, [at, amount], [decay, sustain] of the recording, fit
export const LAYERED_PRESETS = [
  ['midnight-grand', 'Midnight Grand', '#6d7fd1', 'concert-grand-piano', 'Juno Dream Pad', 'arpeggio', [0.2, 0.46], [680, 88.8], fit(65, 0, 200, 0, 0.235, -11, -0.78)],
  ['chapel-keys', 'Chapel Keys', '#c9a45c', 'concert-grand-piano', 'Angelic Choir Pad', 'slow', [0.3, 0.26], [1020, 96.6], fit(65, 0, 200, -6, 0.391, -18.4, 0.14)],
  ['frost-rhodes', 'Frost Rhodes', '#7fc4d9', 'rhodes-mk1', 'Ethereal Glass Pad', 'chords', [0.2, 0.28], [680, 96], fit(63, 0, 170, -10, 0.253, -10.3, -0.47)],
  ['cabin-air', 'Cabin Air', '#b98b62', 'rhodes-mk1', 'Juno Dream Pad', 'slow', [0.25, 0.24], [850, 97.1], fit(63, 0, 170, -8, 0.444, -10.7, -0.36)],
  ['ash-nylon', 'Ash Nylon', '#9a9a94', 'spanish-guitar', 'Dark Noir Atmos', 'arpeggio', [0.25, 0.75], [850, 66.1], fit(63, 1, 170, -4, 0.329, -3.7, -1.72)],
  ['tide-nylon', 'Tide Nylon', '#3fa79a', 'spanish-guitar', 'Glass Tide', 'slow', [0.25, 0.27], [850, 96.3], fit(63, 0, 170, -4, 0.36, -10.8, 0.22)],
  ['slow-neon', 'Slow Neon', '#d97aa8', 'electric-guitar', 'Solar Drift Pad', 'chords', [0.25, 0.31], [850, 95.1], fit(63, 0, 170, 0, 0.364, -12.3, -0.3)],
  ['snow-globe', 'Snow Globe', '#a9c3e6', 'vibraphone', 'Angelic Choir Pad', 'arpeggio', [0.2, 0.43], [371, 90.3], fit(75, -1, 220, -5, 0.276, -6, -0.55)],
  ['paper-moon', 'Paper Moon', '#e0cf9b', 'vibraphone', 'Lush Horizon Strings', 'slow', [0.3, 0.26], [454, 96.6], fit(75, -1, 220, -2, 0.402, -11.2, -0.34)],
  ['deep-wood', 'Deep Wood', '#8a5a3c', 'upright-bass', 'Spinz 808 Sub', 'bass', [0.12, 0.6], [380, 80], fit(36, 1, 0, 0, 0.204, -19.7, -0.93)],
].map(([id, name, color, recording, presetName, phrase, [at, amount], [decay, sustain], found]) => {
  const { multiSamples, envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release, releaseShape } = MULTI_SAMPLER_PRESETS.acoustic.presets.find((p) => p.id === recording);
  const front = { envelopeEnabled, attack, decay: ownDecay, sustain: ownSustain, release };
  return {
    id, name, color, phrase, multiSamples, presetName, added: '2026-12-26',
    patch: { recording, ...front, releaseShape, decay, sustain, cutItself: false, back: { presetName, voicing: 1, at, amount, start: { at, amount }, front, fit: found } },
  };
});

export const layeredInstrument = (preset, name = preset.name) => ({
  id: `layered_${Date.now()}`, type: INSTRUMENT_TYPES.SAMPLE, name, color: preset.color, presetId: `factory:${preset.id}`,
  multiSamples: preset.multiSamples, ...structuredClone(preset.patch),
});
