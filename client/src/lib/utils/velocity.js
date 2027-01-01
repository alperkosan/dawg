/**
 * How hard a note is played. Notes store 2 to 127, and older ones a share from 0 to 1. Both are told apart by their size,
 * so a 1 is the whole share, the loudest there is: nothing may write it as the quietest step.
 */
const QUIETEST = 2, LOUDEST = 127;

export const clampVelocity = (velocity) => Math.max(QUIETEST, Math.min(LOUDEST, Math.round(velocity)));

/** 0 to 127 however the note stores it */
export function velocityOf(note) {
  const raw = typeof note?.velocity === 'number' ? note.velocity : 100;
  return raw <= 1 ? raw * 127 : raw;
}
