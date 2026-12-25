/** Narrower than this, a note can no longer be seen or grabbed. */
const MIN_NOTE_PX = 8;

/**
 * How long a note shows on the grid, in steps: its real length, but wide enough to grab (never wider than a
 * step for that). Drawing and clicking share it, so a note is caught exactly where it is seen.
 */
export const shownLength = (note, stepWidth) =>
    Math.max(note.visualLength ?? note.length, Math.min(1, MIN_NOTE_PX / stepWidth));
