/**
 * The two organs as they sound from voicing 3 on. Before, the chorus meant as a turning speaker moved the pitch by more
 * than a semitone (2.2 ms at 4.8 Hz is 111 cents), and the drawbar wave, whose lowest pipe is the 16' one, was played
 * at the pitch of the key, an octave above where that pipe belongs. Chords also ran into too much drive.
 * What was saved with an earlier voicing keeps the organ it was made with.
 */
const pipes = (osc, chord) => [
  osc({ waveform: 'organ_drawbar', octave: -1, level: 0.56 }),
  osc({ waveform: 'organ_drawbar', level: 0.16 }),
  osc({ waveform: 'sine', octave: -1, level: 0.2 }),
  ...chord,
];

const TURN = 0.0003; // seconds the speaker moves: 15 cents
const ROOM = 0.2;

export const novaOrgan = (osc) => ({
  oscillators: pipes(osc, [osc({ waveform: 'sine', octave: 1, semitone: 7, level: 0.14 })]),
  filter: { drive: 0.06, cutoff: 2600, envelopeAmount: 600 },
  effects: { drive: 0.08, eq: { low: 0.5, mid: -1, high: 0 }, chorus: { depth: TURN }, reverb: { wet: ROOM } },
  trim: 0.8, // as loud as before
});

export const voltOrgan = (osc) => ({
  oscillators: pipes(osc, []),
  filter: { drive: 0.06 },
  effects: { drive: 0.08, eq: { low: 0.5, mid: -1, high: 0.5 }, chorus: { depth: TURN }, reverb: { wet: ROOM } },
  trim: 1.7,
});

/** A factory sound with the changes of a later voicing on top. */
export function changed(preset, { oscillators, filter, effects, trim = 0 }) {
  const now = preset.effects;
  const fx = Object.fromEntries(Object.entries(effects).map(([key, x]) => [key, typeof x === 'object' ? { ...now[key], ...x } : x]));
  return { ...preset, oscillators, filter: { ...preset.filter, ...filter }, effects: { ...now, ...fx, trim: now.trim + trim } };
}
