/**
 * The channel rack shows steps; notes may lie between them (swing, a late snare, a roll).
 * A note belongs to the step it is heard as: up to a quarter step early still counts as that step.
 */
const EARLY = 0.25;
/** Shifts this small come from playing or humanizing, not from a groove. */
const STRAIGHT = 0.04;

const startOf = (note) => note?.startTime ?? note?.time ?? 0;

export const cellOf = (note) => Math.floor(startOf(note) + EARLY);

export const notesInCell = (notes, step) => (notes || []).filter((note) => cellOf(note) === step);

const middle = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

/** How late (or early) notes sound in the steps picked by `fits`; the first hit of each step counts. */
const shifts = (channels, fits) => channels.flatMap((notes) => {
  const first = new Map();
  for (const note of notes || []) {
    const cell = cellOf(note);
    if (fits(cell)) first.set(cell, Math.min(first.get(cell) ?? Infinity, startOf(note) - cell));
  }
  return [...first.values()];
});

/**
 * Where a hit put on a step should sound. A groove lives in the notes, so a new one follows its neighbours:
 * its own channel at the same place in the beat, then the other channels there, then every off-beat 16th.
 * On the beat only the channel itself counts: a late snare must not drag the kick along.
 * With `pitch` only the notes of that pitch are its own, for on a drum kit every key is another drum.
 */
export function timeInGroove(data, instrumentId, step, pitch) {
  if (!Number.isInteger(step)) return step;
  const samePlace = (cell) => (cell - step) % 4 === 0;
  const all = Object.values(data || {});
  const found = [
    () => shifts([(data?.[instrumentId] || []).filter((note) => pitch === undefined || note.pitch === pitch)], samePlace),
    () => (step % 4 ? shifts(all, samePlace) : []),
    () => (step % 2 ? shifts(all, (cell) => cell % 2 === 1) : []),
  ];
  for (const look of found) {
    const near = look();
    if (!near.length) continue;
    const shift = middle(near);
    return Math.abs(shift) < STRAIGHT ? step : Math.max(0, Math.round((step + shift) * 1000) / 1000);
  }
  return step;
}

/** A one-shot plays to its end however short its note is; everything else stops with the note */
export const holdsNotes = (instrument) => instrument?.type !== 'sample' || Boolean(instrument.multiSamples?.length);

const isStepPitch = (pitch) => pitch == null || pitch === 60 || pitch === 72 || pitch === 'C4' || pitch === 'C5';
const lengthOf = (note) => note.visualLength ?? note.length ?? 1;

/**
 * Whether a channel shows as pads. Pads say "a hit on this step" and nothing else, so they are only for notes
 * they could have written themselves: one per step, straight or all in the same groove, and one step long where
 * the length is heard. Everything else (rolls, loose timing, held notes, melodies, drum kits) is shown as it
 * lies in the piano roll.
 * @param {{kit?: boolean, holds?: boolean}} [channel] `holds`: its notes sound as long as they are held
 */
export function showsAsPads(notes, { kit = false, holds = false } = {}) {
  if (kit) return false;
  const taken = new Set();
  const groove = new Map();
  for (const note of notes || []) {
    const cell = cellOf(note);
    if (!isStepPitch(note.pitch) || (holds && Math.abs(lengthOf(note) - 1) > 0.25) || taken.has(cell)) return false;
    taken.add(cell);
    const place = cell % 4;
    groove.set(place, [...(groove.get(place) || []), startOf(note) - cell]);
  }
  return [...groove.values()].every((late) => Math.max(...late) - Math.min(...late) <= STRAIGHT * 2);
}
