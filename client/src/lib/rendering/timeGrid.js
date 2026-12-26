/** The lines of time, for every panel that lays music out from left to right. Places are in beats. */

export const BEATS_PER_BAR = 4;
export const BARS_PER_PHRASE = 4;

/**
 * How strong a line is follows from how far its like stand apart, so while zooming lines fade
 * in and out instead of popping up, and a far view is as calm as a near one.
 */
export function lineInk(spacing) {
  const near = Math.log2(spacing / 10) / Math.log2(768 / 10);
  return near <= 0 ? 0 : 0.3 * Math.min(1, near) ** 1.4;
}

/** Zoomed out, only every 2nd, 4th, 8th... bar keeps its number, so they stay `minPx` apart. */
export function barStepFor(pixelsPerBeat, minPx) {
  let step = 1;
  while (step * BEATS_PER_BAR * pixelsPerBeat < minPx && step < 1024) step *= 2;
  return step;
}

const isOn = (place, unit) => Math.abs(place - Math.round(place / unit) * unit) < 1e-6;

/**
 * Lines between two places by rank: the grid's own unit, beats, bars, phrases, and groups of four of those
 * for as long as it takes to have something to hold on to. Each line is in its highest rank only.
 * @returns {Array<{every: number, ink: number, at: number[]}>} faintest first
 */
export function timeLines(from, to, pixelsPerBeat, unit = 1) {
  const ranks = unit < BEATS_PER_BAR ? [unit] : [];
  if (unit < 1) ranks.push(1);
  for (let every = BEATS_PER_BAR; ; every *= 4) {
    ranks.push(every);
    if (every * pixelsPerBeat >= 768 || every >= 4096) break;
  }
  return ranks.map((every, i) => {
    const ink = lineInk(every * pixelsPerBeat);
    const at = [];
    if (ink > 0.004) {
      for (let n = Math.max(0, Math.ceil(from / every)); n * every <= to; n++) {
        if (i === ranks.length - 1 || !isOn(n * every, ranks[i + 1])) at.push(n * every);
      }
    }
    return { every, ink, at };
  }).filter((rank) => rank.at.length);
}
