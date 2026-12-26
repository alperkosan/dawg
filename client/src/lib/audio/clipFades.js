/**
 * How an audio clip fades: one rule for playing, for exporting and for drawing it.
 * The level leaves silence and arrives at full in a soft S, so neither end of a fade can be heard as a corner.
 */

/** Level from 0 to 1 at a part of the way from silence to full */
export const fadeLevel = (part) => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, part)))) / 2;

/** The longest a fade can be, in whatever unit the clip's length is given */
export const longestFade = (length) => length / 2;

/** What the fades leave of the clip's level at a moment in it */
export function clipLevel(at, { length, fadeIn = 0, fadeOut = 0 }) {
  const opening = Math.min(fadeIn, longestFade(length));
  const closing = Math.min(fadeOut, longestFade(length));
  return (opening > 0 ? fadeLevel(at / opening) : 1) * (closing > 0 ? fadeLevel((length - at) / closing) : 1);
}

const STEPS = 24; // straight pieces per curve; closer to it than 0.3%
const SILENT = 0.0001;

/**
 * Writes the fades into a gain, in seconds.
 * @param {AudioParam} param
 * @param {number} when - time of the context at which the clip starts to sound
 * @param {{length: number, fadeIn: number, fadeOut: number, gain: number, elapsed?: number}} clip
 *   `elapsed`: how far into the clip it starts, when playing from the middle
 */
export function scheduleFades(param, when, { gain, elapsed = 0, ...clip }) {
  const level = (at) => Math.max(SILENT, gain * clipLevel(at, clip));
  const opening = Math.min(clip.fadeIn || 0, longestFade(clip.length));
  const closing = Math.min(clip.fadeOut || 0, longestFade(clip.length));
  param.setValueAtTime(level(elapsed), when);
  const curve = (from, span) => {
    if (!(span > 0.001)) return;
    for (let i = 0; i <= STEPS; i++) {
      const at = from + (span * i) / STEPS;
      if (at > elapsed) param.linearRampToValueAtTime(level(at), when + at - elapsed);
    }
  };
  curve(0, opening);
  curve(clip.length - closing, closing);
}
