/** Units: how a parameter is shown, and how typed text is read back into its stored value. */
const num = (text) => {
  const m = String(text).replace(',', '.').match(/-?\d*\.?\d+/);
  return m ? parseFloat(m[0]) : NaN;
};
const trim = (v, d) => {
  const s = v.toFixed(d);
  return Number(s) === 0 ? (0).toFixed(d) : s; // no "-0.0"
};

export const U = {
  db: { show: (v) => `${trim(v, 1)} dB`, read: num },
  gainDb: { // stored linear, shown in dB
    show: (v) => (v <= 0.0001 ? '-inf' : `${trim(20 * Math.log10(v), 1)} dB`),
    read: (t) => (/inf/i.test(t) ? 0 : Math.pow(10, num(t) / 20)),
  },
  hz: {
    show: (v) => (v >= 1000 ? `${trim(v / 1000, v >= 10000 ? 1 : 2)} kHz` : `${trim(v, v < 10 ? 2 : 0)} Hz`),
    read: (t) => num(t) * (/k/i.test(t) ? 1000 : 1),
  },
  ms: {
    show: (v) => (v >= 1000 ? `${trim(v / 1000, 2)} s` : `${trim(v, v < 10 ? 1 : 0)} ms`),
    read: (t) => num(t) * (/\ds|\d\s+s/i.test(t) ? 1000 : 1),
  },
  sec: { // stored in seconds, shown in ms or s
    show: (v) => (v >= 1 ? `${trim(v, 2)} s` : `${trim(v * 1000, v < 0.01 ? 1 : 0)} ms`),
    read: (t) => (/\ds|\d\s+s/i.test(t) ? num(t) : num(t) / 1000),
  },
  pct: { show: (v) => `${trim(v * 100, 0)}%`, read: (t) => num(t) / 100 }, // stored 0..1
  pct100: { show: (v) => `${trim(v, 0)}%`, read: num }, // stored 0..100
  signedPct100: { show: (v) => `${v > 0.5 ? '+' : ''}${trim(v, 0)}%`, read: num },
  ratio: { show: (v) => `${trim(v, 1)}:1`, read: num },
  bpm: { show: (v) => `${trim(v, 1)} BPM`, read: num },
  semi: { show: (v) => `${v > 0 ? '+' : ''}${trim(v, 0)} st`, read: num },
  deg: { show: (v) => `${trim(v, 0)}°`, read: num },
  x: { show: (v) => `${trim(v, 2)}x`, read: num },
  int: { show: (v) => trim(v, 0), read: num },
  num: { show: (v) => trim(v, 2), read: num },
  pan: { // -1..1
    show: (v) => (Math.abs(v) < 0.01 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`),
    read: (t) => ((/l/i.test(t) ? -1 : 1) * Math.abs(num(t))) / 100,
  },
  tune: { show: (v) => `${v > 0 ? '+' : ''}${v.toFixed(Math.abs(v % 1) > 0.05 ? 1 : 0)} st`, read: num },
  cents: { show: (v) => `${v > 0 ? '+' : ''}${Math.round(v)} ct`, read: num },
  steps: { show: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}`, read: num }, // whole, signed: octaves
  signedPct: { show: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`, read: (t) => num(t) / 100 },
  times: { show: (v) => `${v.toFixed(2)}x`, read: num },
};
// How long a drum rings, in ms. At the end of the dial the recording stays as it is (FULL_DECAY in sample/pads.js)
const WHOLE = 4000;
U.ring = { show: (v) => (v >= WHOLE ? 'Full' : U.ms.show(v)), read: (t) => (/full/i.test(t) ? WHOLE : U.ms.read(t)) };
U.signedHz = { show: (v) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${U.hz.show(Math.abs(v))}`, read: U.hz.read };

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const toDb = (lin) => (lin > 1e-7 ? 20 * Math.log10(lin) : -140);

/** Value <-> 0..1 position. `curve: 'log'` for frequency and time ranges. */
export const toPos = (v, min, max, curve) => clamp(
  curve === 'log' ? Math.log(Math.max(v, min) / min) / Math.log(max / min) : (v - min) / (max - min), 0, 1);
export const fromPos = (p, min, max, curve) => (
  curve === 'log' ? min * Math.pow(max / min, clamp(p, 0, 1)) : min + (max - min) * clamp(p, 0, 1));
