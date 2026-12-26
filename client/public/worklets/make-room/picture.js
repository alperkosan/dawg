/** The picture of one hit: the same engine over the same sound. The window uses it while a handle is dragged, the worker for all hits. */
import { ATTACK, dip, render } from './room.js';
import { curve } from './solve.js';

export { ATTACK, dip };
export { retune } from './align.js';
export const BEFORE = 0.13, SPAN = 0.72; // seconds before the hit, and in all. One value per ms
export const PAD = 1; // seconds of silence around a recording, so that its first and last hit have a picture too
const RUN = 0.62; // seconds of music the engine hears before the hit

export function padded(x, rate) { const y = new Float32Array(x.length + 2 * PAD * rate); y.set(x, PAD * rate); return y; }

/** The kick as it is heard: higher where the bass pushes with it, lower where it eats it. `sum`, `kick`, `bass`: curves in dB. */
export function audible(kick, bass, sum) {
  const y = new Float32Array(kick.length);
  for (let i = 0; i < y.length; i++) y[i] = kick[i] + Math.min(3, Math.max(-14, sum[i] - 10 * Math.log10(10 ** (kick[i] / 10) + 10 ** (bass[i] / 10) + 1e-14)));
  return y;
}

export const kickLine = (kick, at, rate, low) => curve(kick, (PAD - BEFORE) * rate + at, SPAN, rate, low || 28);

/** { bass, kick }: the line of the bass and the kick as it is heard. `turn`: how the waves stand when the run begins. `ear`: the kick as the effect hears it, if that is another sound. */
export function hitLines(bass, kick, at, settings, rate, low, { known = null, turn = 0, line = null, ear = null } = {}) {
  const cutOut = (x, y, from) => {
    const b = curve(x, from, SPAN, rate, low || 28);
    if (!line) return { bass: b, kick: null };
    const sum = new Float32Array(Math.min(x.length, y.length));
    for (let i = 0; i < sum.length; i++) sum[i] = x[i] + y[i];
    return { bass: b, kick: audible(line, b, curve(sum, from, SPAN, rate, low || 28)) };
  };
  const still = !(settings.depth > 0) && !(settings.align > 0), before = still ? BEFORE + 0.16 : RUN;
  const a = Math.round((PAD - before) * rate + at), b = Math.round((PAD + SPAN - BEFORE + 0.16) * rate + at), x = bass.subarray(a, b), y = kick.subarray(a, b);
  return cutOut(still ? x : render([x], [ear ? ear.subarray(a, b) : y], ear ? { ...settings, apart: 1 } : settings, rate, { known, turn }).out[0], y, (before - BEFORE) * rate);
}
