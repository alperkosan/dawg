import { generateNoteId, noteNameToMidi } from '@/utils/noteUtils';

const PASTE_STEP = 4;

/** The piano roll writes startTime, the step grid only time. */
export const noteStart = (note) => note.startTime ?? note.time ?? 0;
export const noteEnd = (note) => noteStart(note) + (note.visualLength || note.length || 1);

const place = (note, shift = 0) => {
  const pitch = typeof note.pitch === 'string' ? noteNameToMidi(note.pitch) : note.pitch;
  return `${Math.round((noteStart(note) + shift) * 1000)}:${pitch}`;
};

/** New notes with their own ids, `shift` steps later. */
export const copyNotes = (notes, shift = 0) => notes.map((note) => {
  const start = noteStart(note) + shift;
  return { ...note, id: generateNoteId(), startTime: start, time: start };
});

/** Pasted where they were copied; if they still lie there, moved on to the next free beat instead of doubling them. */
export const placeNotes = (copied, existing) => {
  const taken = new Set(existing.map((note) => place(note)));
  let shift = 0;
  while (copied.length && copied.every((note) => taken.has(place(note, shift)))) shift += PASTE_STEP;
  return copyNotes(copied, shift);
};

/** Same notes at the same places, whatever their ids. */
export const sameNotes = (a, b) => {
  const list = (notes) => notes.map((note) => `${place(note)}:${noteEnd(note)}:${note.velocity}`).sort().join('|');
  return a.length === b.length && list(a) === list(b);
};

/** What Ctrl+V means in one instrument's piano roll when several channels may have been copied. */
export const notesForRoll = (channels, instrumentId) => {
  const filled = channels.filter((channel) => channel.notes.length);
  return (filled.find((channel) => channel.instrumentId === instrumentId) ?? filled[0])?.notes ?? [];
};
