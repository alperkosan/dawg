/** Short phrases to hear a layered sound with, and to balance one whose channel has no notes yet. Times in beats. */

/** [when, how long, note or chord, velocity]; the notes of a chord fall a hair apart. */
const written = (rows) => rows.flatMap(([t, d, notes, v]) => [notes].flat().map((n, i) => ({ t: t + i * 0.012, d: d - i * 0.012, n, v: i ? v - 4 : v })))
  .sort((a, b) => a.t - b.t);

export const PHRASES = {
  arpeggio: { bpm: 140, beats: 16, home: 65, notes: written([
    [0, 3.6, 49, 92], [0, 0.9, 61, 96], [0.5, 0.9, 68, 74], [1, 0.9, 73, 86], [1.5, 1.6, 76, 104], [2.5, 0.9, 75, 82], [3, 0.95, 68, 78],
    [4, 3.6, 45, 90], [4, 0.9, 57, 92], [4.5, 0.9, 64, 72], [5, 0.9, 69, 84], [5.5, 1.6, 73, 100], [6.5, 0.9, 71, 80], [7, 0.95, 64, 76],
    [8, 3.6, 54, 92], [8, 0.9, 61, 90], [8.5, 0.9, 66, 74], [9, 0.9, 69, 86], [9.5, 1.6, 73, 102], [10.5, 0.9, 71, 84], [11, 0.95, 69, 78],
    [12, 3.6, 44, 94], [12, 0.9, 56, 94], [12.5, 0.9, 63, 74], [13, 0.9, 68, 86], [13.5, 2.4, 72, 106],
  ]) },
  chords: { bpm: 88, beats: 16, home: 63, notes: written([
    [0, 2.1, [48, 58, 62, 63, 67], 96], [2.58, 0.9, [58, 62, 65, 70], 76], [3.58, 0.4, 67, 70],
    [4, 2.1, [53, 56, 60, 63, 67], 92], [6.58, 0.9, [56, 60, 65, 68], 78], [7.5, 0.45, 70, 82],
    [8, 2.1, [51, 56, 60, 63, 67], 96], [10.58, 0.9, [55, 60, 63, 72], 80], [11.58, 0.4, 70, 70],
    [12, 2.1, [50, 56, 60, 62, 65], 92], [14.08, 1.7, [55, 59, 63, 68], 86],
  ]) },
  slow: { bpm: 76, beats: 16, home: 63, notes: written([
    [0, 3.7, [53, 60, 64], 78], [0, 1.4, 69, 94], [1.55, 0.9, 72, 80], [2.55, 1.4, 67, 86],
    [4, 3.7, [52, 59, 62], 76], [4, 1.4, 67, 92], [5.55, 0.9, 71, 78], [6.55, 1.4, 64, 84],
    [8, 3.7, [50, 57, 60], 78], [8, 1.4, 65, 94], [9.55, 0.9, 69, 80], [10.55, 1.4, 72, 90],
    [12, 3.7, [48, 58, 64], 76], [12, 3.4, 67, 88],
  ]) },
  line: { bpm: 142, beats: 16, home: 72, notes: written([
    [0, 1.4, 75, 98], [1.5, 0.45, 74, 80], [2, 1.9, 72, 92], [4, 0.9, 67, 84], [5, 0.45, 70, 78], [5.5, 2.3, 72, 96],
    [8, 1.4, 75, 100], [9.5, 0.45, 77, 84], [10, 1.9, 79, 102], [12, 0.9, 74, 88], [13, 0.45, 72, 78], [13.5, 2.3, 71, 94],
  ]) },
  riff: { bpm: 100, beats: 16, home: 48, notes: written([
    [0, 1.2, [45, 52, 57], 106], [1.5, 0.45, [45, 52], 88], [2, 0.5, [48, 55], 98], [2.5, 1.3, [50, 57, 62], 108],
    [4, 1.2, [45, 52, 57], 106], [5.5, 0.45, [45, 52], 88], [6, 0.5, [43, 50], 98], [6.5, 1.3, [40, 47, 52], 108],
    [8, 1.2, [41, 48, 53], 106], [9.5, 0.45, [41, 48], 88], [10, 0.5, [43, 50], 98], [10.5, 1.3, [45, 52, 57], 108],
    [12, 0.5, [43, 50], 100], [12.75, 0.5, [48, 55], 94], [13.5, 2.3, [40, 47, 52], 112],
  ]) },
  solo: { bpm: 104, beats: 16, home: 72, notes: written([
    [0, 0.75, 69, 98], [0.75, 0.5, 72, 92], [1.25, 2.6, 74, 108], [4, 0.5, 72, 94], [4.5, 0.5, 69, 90], [5, 0.5, 67, 88], [5.5, 2.4, 69, 106],
    [8, 0.75, 76, 104], [8.75, 0.5, 74, 96], [9.25, 2.5, 76, 108], [12, 0.5, 74, 96], [12.5, 0.5, 72, 92], [13, 2.9, 69, 108],
  ]) },
  bass: { bpm: 92, beats: 16, home: 36, notes: written([
    [0, 1.4, 33, 104], [1.58, 0.4, 33, 80], [2, 0.9, 40, 92], [3.08, 0.8, 43, 86],
    [4, 1.4, 29, 104], [5.58, 0.4, 29, 80], [6, 0.9, 36, 92], [7.08, 0.8, 40, 86],
    [8, 1.4, 38, 104], [9.58, 0.4, 38, 80], [10, 0.9, 33, 92], [11.08, 0.8, 36, 88],
    [12, 1.9, 28, 106], [14, 0.9, 35, 92], [15.08, 0.8, 32, 86],
  ]) },
};

/** A phrase in seconds, in the octave where the instrument is at home. */
export function placed({ bpm, beats, home: own, notes }, home) {
  const beat = 60 / bpm;
  const shift = 12 * Math.round((home - own) / 12);
  return { seconds: beats * beat, notes: notes.map(({ t, d, n, v }) => ({ t: t * beat, d: d * beat, n: n + shift, v })) };
}

const LONGEST = 16; // seconds

/** The phrase a channel plays, from the notes of its pattern; null when there is nothing to go by. */
export function phraseOf(notes = [], bpm, toMidi) {
  const step = 15 / bpm;
  const played = notes.filter((note) => !note.isMuted).map((note) => {
    const velocity = note.velocity ?? 100;
    const length = note.length ?? note.duration;
    return {
      t: (note.startTime ?? note.time ?? 0) * step,
      d: Math.max(0.05, (typeof length === 'number' ? length : 1) * step),
      n: toMidi(note.pitch ?? note.note),
      v: Math.max(1, Math.min(127, Math.round(velocity > 1 ? velocity : velocity * 127))),
    };
  }).filter(({ t, n }) => t < LONGEST && Number.isFinite(n)).sort((a, b) => a.t - b.t);
  if (!played.length) return null;
  const end = Math.max(...played.map(({ t, d }) => t + Math.min(d, 8)));
  const bar = 16 * step;
  return { seconds: Math.max(1, Math.ceil(end / bar - 0.01) * bar), notes: played };
}
