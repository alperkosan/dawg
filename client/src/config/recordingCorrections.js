/**
 * Measured faults of recordings, put right while they play; the files stay as they were made.
 * Looked up by address, because a saved project carries its own list of recordings.
 *
 * The Salamander piano was tuned for playing alone: flat at the bottom, sharp at the top, which
 * grates against synths that are exactly in tune. Neighbouring recordings also differ in loudness.
 */

// [how far the recording is off in cents, gain in dB, silence before the hammer in ms]
const SALAMANDER_PIANO = {
  A0: [-26, -0.2, 5],
  C1: [-25, 0.5, 21],
  Ds1: [-17, -1.2, 10],
  Fs1: [-10, 0.6, 14],
  A1: [-7, 0.3, 1],
  C2: [-11, 0.5, 6],
  Ds2: [-8, -1.0, 5],
  Fs2: [-5, -0.3, 1],
  A2: [-4, 0.6, 7],
  C3: [-4, 2.0, 8],
  Ds3: [-3, -1.4, 9],
  Fs3: [-5, -0.6, 10],
  A3: [0, 3.1, 8],
  C4: [-1, -3.0, 9],
  Ds4: [0, -0.7, 8],
  Fs4: [-3, -0.8, 9],
  A4: [1, 0.4, 7],
  C5: [2, 2.3, 4],
  Ds5: [3, 0.8, 9],
  Fs5: [3, -2.3, 8],
  A5: [4, 0.2, 4],
  C6: [7, 2.2, 9],
  Ds6: [7, -3.3, 7],
  Fs6: [14, 0.1, 7],
  A6: [11, 0.5, 6],
  C7: [24, -1.1, 6],
  Ds7: [19, 2.7, 9],
  Fs7: [27, 0.2, 8],
  A7: [38, -0.1, 7],
  C8: [99, -1.0, 7],
};

// A finger settles on the string before it is plucked, up to 40 ms on the low notes of the Spanish guitar; the note
// was late by that much. What is skipped, in ms: the string sounds about 4 ms after the start
const BEFORE_THE_PLUCK = {
  'spanish-guitar': {
    A1_v1: 5, A1_v2: 5, C2_v1: 3, C2_v2: 3, D2_v1: 17, D2_v2: 18,
    E2_v1: 11, E2_v2: 11, G2_v1: 38, G2_v2: 38, A2_v1: 26, A2_v2: 25,
    B2_v1: 21, B2_v2: 21, D3_v1: 4, D3_v2: 7, G3_v1: 4, G3_v2: 4,
    B3_v2: 3, G4_v1: 15, G4_v2: 15, A4_v1: 5, A4_v2: 5, C5_v1: 8,
    C5_v2: 8, D5_v1: 14, D5_v2: 20,
  },
  'electric-guitar': {
    E2_v2_2: 15, G3_v2_1: 15, E4_v2_2: 11,
  },
};

const CORRECTIONS = new Map(Object.entries(SALAMANDER_PIANO).map(([name, [cents, dB, ms]]) => [
  `/audio/samples/instruments/salamander-piano/${name}.mp3`,
  { pitch: -cents / 100, gain: 10 ** (dB / 20), startAt: ms / 1000 },
]));

for (const [folder, recordings] of Object.entries(BEFORE_THE_PLUCK)) {
  for (const [name, ms] of Object.entries(recordings)) CORRECTIONS.set(`/audio/samples/instruments/studio/${folder}/${name}.flac`, { pitch: 0, gain: 1, startAt: ms / 1000 });
}

/** @returns {{ pitch: number, gain: number, startAt: number } | undefined} semitones, factor, seconds */
export const recordingCorrection = (url) => CORRECTIONS.get(url);
