/**
 * What the settings of a Delay (`engine` 1) mean, in one place: the processor, its window and the length of a file ask here,
 * so a picture never shows another echo than the one that is heard. Pure functions.
 */

/** Beats of a note value: 0 1/32, 1 1/16, 2 1/8, 3 1/4, 4 1/2, 5 a bar, 6 dotted 1/8, 7 dotted 1/4, 8 1/8 triplet, 9 1/4 triplet */
export const BEATS = [0.125, 0.25, 0.5, 1, 2, 4, 0.75, 1.5, 1 / 3, 2 / 3];
export const LONGEST = 6; // seconds between two echoes
export const SHORTEST = 0.02;
export const MOST = 0.97; // more feedback would never end
export const OPEN = 19900; // Hz: a high cut up there takes nothing away
export const GLIDE = 0.004; // seconds to open or close the note gate
export const DUCKED = 18; // dB an echo steps back at most

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * What a repeat goes through on its way round, by `delayModel`.
 *   top    Hz, two poles: where the highs end. `soft` 2: they fade from early on, 1.41: they end there. BBD: chips, see topOf()
 *   floor  Hz, one pole: where the lows end
 *   drive  how soon it rounds off: the third harmonic of a peak A is about (drive * A)^2 / 12
 *   lean   the second harmonic of a peak A is about lean * A / 2
 *   sway   share by which the speed wanders: slow and fast
 *   haze   0..1, how far a hit is spread out
 *
 * Tape: what the gap between tape and head takes is 54.6 dB * gap / wavelength (Wallace, 1951), about 0.86 dB per kHz at 3 um and
 * 19 cm/s; two soft poles at 7 kHz stay within 3 dB of it up to 12 kHz. 3 % third harmonic at -6 dBFS is where the level of a
 * tape is given. Speed that wanders by 0.15 % slowly and 0.08 % fast is that of a machine in good order.
 */
export const CHARACTERS = {
  0: { top: 0, soft: 2, floor: 0, drive: 0, lean: 0, sway: [0, 0], haze: 0 },
  1: { top: 7000, soft: 2, floor: 50, drive: 1.2, lean: 0, sway: [0.0015, 0.0008], haze: 0 },
  3: { top: 0, stages: 8192, soft: Math.SQRT2, floor: 50, drive: 0.8, lean: 0.05, sway: [0, 0], haze: 0 },
  4: { top: 7000, soft: 2, floor: 0, drive: 0, lean: 0, sway: [0, 0], haze: 1 },
};
/** `delayModel` 2 belongs to the older engine; here it is the dark one */
export const characterOf = (model) => CHARACTERS[Math.round(model)] || CHARACTERS[3];

/**
 * Where the highs of a character end, in Hz, 0: nowhere. A bucket brigade of n stages that waits d seconds is clocked at n / 2d, and what
 * comes near half of that has to be kept out: a longer wait is a darker one.
 */
export const topOf = ({ top, stages }, seconds) => (stages ? clamp(stages / (2 * seconds) / 3, 1200, 9000) : top);

/** Seconds from one echo to the next */
export function stepOf(settings, bpm) {
  const time = settings.tempoSync >= 0.5 ? ((BEATS[Math.round(settings.noteDivision ?? 3)] ?? 1) * 60) / bpm : settings.timeLeft ?? 0.375;
  return clamp(time, SHORTEST, LONGEST);
}
export const feedbackOf = (settings) => clamp(settings.feedbackLeft ?? 0.4, 0, MOST);
/** Gain of the original and its first repeat. Only the two historical laws fade the original with Mix. */
export function mixOf({ engine = 1, direct = 1, wet = 0.35, timing = 1 }) {
  if (engine >= 0.5) return { dry: direct >= 0.5 ? 1 : 0, wet: clamp(wet, 0, 1) };
  if (timing) return { dry: Math.min(1, 2 * (1 - wet)), wet };
  const level = 1 / Math.hypot(1 - wet, wet);
  return { dry: (1 - wet) * level, wet: wet * level };
}

const inDb = (v) => 20 * Math.log10(Math.max(1e-6, v));
export const HEARD = -30; // dB beside the sound: where an echo counts as gone, see countOf
/** Level of echo number k (1, 2, ...) beside the sound itself, in dB */
export const levelOf = (settings, k) => inDb(mixOf(settings).wet) + (k - 1) * inDb(feedbackOf(settings));
/** How many echoes are heard */
export function countOf(settings) {
  const first = inDb(mixOf(settings).wet), fall = -inDb(feedbackOf(settings));
  return first < HEARD ? 0 : Math.min(99, 1 + Math.floor((first - HEARD) / fall + 1e-6));
}
/** The feedback that makes it `count` echoes: the last of them lies halfway between heard and not */
export function feedbackFor(count, wet) {
  if (count <= 1) return 0;
  return clamp(10 ** (-(inDb(wet) - HEARD) / (count - 0.5) / 20), 0, MOST);
}
/** Allow the last repeat to fall below the file trim (-72 dBFS), even with ping-pong gain. */
export function tailOf(settings, bpm) {
  if (!mixOf(settings).wet) return 0;
  const step = stepOf(settings, bpm), fb = feedbackOf(settings);
  return step * (fb > 0 ? 1 + Math.ceil(-3.8 / Math.log10(fb)) : 1);
}
