/**
 * How loud a sound is after it was struck, in the three bands of the Shaper: what tells the snare from the hi-hat where both ring.
 * Read from its recording, so a project does not have to keep it.
 */
import { BANDS, SPLIT } from './shaper.js';

const STEP = 0.0015, LONGEST = 2; // seconds
const { abs, ceil, exp, floor, log10, max, min, PI } = Math;

/** `x`: the sides of a recording. `gain`: what it is played with; `decay`: seconds after which a pad has faded it out. { step, bands: [dB], tops: [dB], starts: [seconds] } */
export function levelsOf(x, rate, { gain = 1, decay = Infinity } = {}) {
  const n = min(x[0].length, ceil(LONGEST * rate)), steps = ceil(n / rate / STEP), tops = BANDS.map(() => new Float64Array(steps)), [slow, fast] = SPLIT.map((hz) => 1 - exp((-2 * PI * hz) / rate));
  for (const side of x) {
    let a = 0, b = 0, c = 0, d = 0;
    for (let i = 0; i < n; i++) {
      const v = Number.isFinite(side[i]) ? side[i] : 0, k = floor(i / rate / STEP);
      a += slow * (v - a);
      b += slow * (a - b);
      c += fast * (v - c);
      d += fast * (c - d);
      [abs(b), abs(d - a), abs(v - c)].forEach((level, band) => { if (level > tops[band][k]) tops[band][k] = level; });
    }
  }
  const bands = tops.map((list, band) => {
    const back = ceil(BANDS[band].held / STEP);
    return Float32Array.from(list, (_, k) => {
      let level = 0;
      for (let j = max(0, k - back); j <= k; j++) level = max(level, list[j]);
      return 20 * log10(max(1e-9, level * gain * max(0, 1 - (k * STEP) / decay)));
    });
  });
  const loudest = bands.map((list) => list.reduce((most, v) => max(most, v), -200));
  return { step: STEP, bands, tops: loudest, starts: bands.map((list, band) => max(0, list.findIndex((v) => v > loudest[band] - 12)) * STEP) };
}
