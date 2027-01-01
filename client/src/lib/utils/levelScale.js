/**
 * Where a level in dB sits on a fader or meter, 0 at the bottom to 1 at the top.
 *
 * Mixing happens within a few dB of 0, so that part gets the most room and the
 * quiet end is squeezed. The fader and the meters share it, so a level lines up
 * across them. Only the drawing bends: the dB values themselves are untouched.
 */
export const MIN_DB = -60;
export const MAX_DB = 12;

/** Smaller gives the middle more room. */
const BEND = 12;

const bend = (db) => Math.asinh(db / BEND);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const dbToPosition = (db, min = MIN_DB, max = MAX_DB) => (
  (bend(clamp(db, min, max)) - bend(min)) / (bend(max) - bend(min))
);

/** What a fader at this level multiplies the sound by. At its very bottom it reads -∞, and that is what is heard. */
export const faderGain = (db) => (db < MIN_DB + 0.05 ? 0 : 10 ** (db / 20));

export const positionToDb = (position, min = MIN_DB, max = MAX_DB) => clamp(
  BEND * Math.sinh(bend(min) + clamp(position, 0, 1) * (bend(max) - bend(min))), min, max);
