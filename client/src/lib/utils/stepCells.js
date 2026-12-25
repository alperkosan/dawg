/**
 * The channel rack shows steps; notes may lie between them (swing, a late snare, a roll).
 * A note belongs to the step it is heard as: up to a quarter step early still counts as that step.
 */
const EARLY = 0.25;

const startOf = (note) => note?.startTime ?? note?.time ?? 0;

export const cellOf = (note) => Math.floor(startOf(note) + EARLY);

export const notesInCell = (notes, step) => (notes || []).filter((note) => cellOf(note) === step);

/**
 * How the notes of one step share its pad: each lights it from where it sounds to where the next begins.
 * @returns {Array<{note: object, from: number, to: number}>} parts of the pad, 0 to 1
 */
export function padParts(notesOfCell, step) {
  // Tiny shifts from playing or humanizing are not worth showing
  const from = (note) => {
    const late = startOf(note) - step;
    return late < 0.04 ? 0 : late;
  };
  const sorted = [...notesOfCell].sort((a, b) => startOf(a) - startOf(b));
  return sorted.map((note, i) => ({ note, from: from(note), to: sorted[i + 1] ? from(sorted[i + 1]) : 1 }));
}
