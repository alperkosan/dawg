import { DEFAULTS as ROOM, distanceOf, mixOf, selectPlace } from '../../../../../public/worklets/reverb/rules.js';

export { beatsOf, secondsOf, decayAt, networkOf, selectPlace, mixOf } from '../../../../../public/worklets/reverb/rules.js';

// The AudioParam values when a file leaves a parameter out. Also used to undo into sparse files.
export const ENGINE = {
  engine: 0, direct: 1, distance: 0.5, duck: 0, only: null,
  size: 0.6, decay: 1.9, damping: 0.4, width: 1, preDelay: 0.018, wet: 0.25,
  earlyLateMix: 0.65, diffusion: 0.8, modDepth: 0.3, modRate: 0.5,
  lowCut: 180, highCut: 14000, shimmer: 0, reverbAlgorithm: 4,
};
export const DEFAULTS = { ...ROOM, distance: 0.35, wet: 0.42, duck: 0.24 };

// Keep the old place, size, time and fader. Find the closest linear gains on that place's
// distance curve. A fully wet mix has no original, even on an ordinary insert.
export function upgrade(old) {
  const { decay, size, wet, width, lowCut, reverbAlgorithm } = old;
  const next = { ...DEFAULTS, ...selectPlace(reverbAlgorithm), decay, size, width, lowCut, wet, direct: +(wet < 1), duck: 0 };
  const original = mixOf(old);
  let best = Infinity;
  for (let i = 0; i <= 100; i++) {
    const distance = i / 100, { dry, room } = distanceOf({ ...next, distance });
    const error = (original.dry - dry * next.direct) ** 2 + (original.wet - wet * room) ** 2;
    if (error < best) { best = error; next.distance = distance; }
  }
  return next;
}

export function warning(result) {
  if (!result || result.failed) return null;
  if (result.beforePeak <= 0 && result.peak > 0) return 'peak';
  return result.bass >= 3 ? 'bass' : null;
}
