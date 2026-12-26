/** What a drum is, by ear: is there a kick in this sound? Names lie ("Punch", "Low", "Perc 3"), the first moments do not. */
const band = (x, rate, lo, hi) => {
  const y = Float64Array.from(x);
  for (const [f, low] of [[lo, 0], [hi, 1], [hi, 1]]) {
    const o = (2 * Math.PI * f) / rate, c = Math.cos(o), al = Math.sin(o) / Math.SQRT2, a = 1 + al, k = (low ? 1 - c : 1 + c) / 2 / a, b1 = (low ? 2 : -2) * k, a1 = (-2 * c) / a, a2 = (1 - al) / a;
    let u = 0, v = 0;
    for (let i = 0; i < y.length; i++) { const s = y[i], q = k * s + u; u = b1 * s - a1 * q + v; v = k * s - a2 * q; y[i] = q; }
  }
  return y;
};
const power = (x, a, b) => { let t = 1e-14; for (let i = a; i < Math.min(b, x.length); i++) t += x[i] * x[i]; return t / Math.max(1, b - a); };
const db = (p) => 10 * Math.log10(p);

/**
 * Whole recordings: is there a kick in it? `low`: the same under 90 Hz, where the other drums are weak; `at`: samples at which
 * that begins to sound anew, `all`: the same for the whole. { kick, only: nothing but kicks, low }
 */
export function loopOf(x, rate, at, all) {
  const hears = (list) => list.slice(0, 24).map((from, i) => kindOf(x.subarray(Math.max(0, from - Math.round(0.004 * rate)), Math.min(x.length, from + Math.round(0.6 * rate), Math.max(from + Math.round(0.12 * rate), list[i + 1] ?? x.length))), rate));
  const deep = hears(at), kicks = deep.filter((q) => q.kind === 'kick'), every = hears(all);
  return { kick: kicks.length > 0 && kicks.length >= 0.4 * deep.length, only: every.length > 0 && every.every((q) => q.kind !== null), low: Math.max(-99, ...kicks.map((q) => q.low)) };
}

/**
 * One note of a channel, mono. { deep: dB its low part stands above the rest, ring: seconds until that part has sunk by 15 dB,
 * low: dB of the low part, late: seconds until it is there, kind: 'kick' | 'long' (an 808, a bass) | null }
 */
export function kindOf(sound, rate) {
  let top = 0;
  for (const v of sound) top = Math.max(top, Math.abs(v));
  if (top < 1e-4) return { deep: -99, ring: 0, low: -99, late: 0, kind: null };
  let from = 0;
  while (Math.abs(sound[from]) < 0.05 * top) from++;
  const x = sound.subarray(from), n = Math.round(0.25 * rate), step = Math.round(0.01 * rate);
  const under = band(x, rate, 28, 105), over = band(x, rate, 170, 4000), low = db(power(under, 0, n)), deep = low - db(power(over, 0, n));
  const line = [];
  for (let i = 0; i + 2 * step < x.length; i += step) line.push(db(power(under, i, i + 2 * step)));
  const best = line.reduce((m, v, i) => (v > line[m] ? i : m), 0);
  let end = best;
  for (let i = best; i < line.length; i++) if (line[i] > line[best] - 15) end = i;
  const ring = (end * step) / rate, late = (best * step) / rate;
  return { deep, ring, low, late, kind: deep < -2 || late > 0.12 ? null : ring > 0.55 ? 'long' : 'kick' };
}
