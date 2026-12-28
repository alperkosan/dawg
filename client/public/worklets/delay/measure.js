import { weighted } from '../bugu/measure.js';
import { mixOf } from './rules.js';

const db = (p) => 10 * Math.log10(Math.max(1e-14, p));
const power = (channels) => {
  let sum = 0;
  for (const ch of channels) for (const x of ch) sum += x * x;
  return sum;
};

/** Two low-pass sections at 150 Hz. Compare overlapping 400 ms windows. */
function lows(channels, rate) {
  const w = 2 * Math.PI * 150 / rate, c = Math.cos(w), a = Math.sin(w) * Math.SQRT1_2;
  const h = (1 - c) / 2 / (1 + a), j = 2 * c / (1 + a), k = (1 - a) / (1 + a);
  function pass(x) {
    let p = 0, q = 0;
    return x.map((v) => {
      const y = h * v + p;
      p = 2 * h * v + j * y + q;
      q = h * v - k * y;
      return y;
    });
  }
  const low = channels.map((ch) => pass(pass(ch))), width = Math.round(rate * 0.4), windows = [];
  for (let i = 0; i + width <= low[0].length; i += Math.round(width / 2)) {
    windows.push(power(low.map((ch) => ch.subarray(i, i + width))));
  }
  return windows;
}

export function measure({ dry, wet, first, mix, base, rate, volume, settings }) {
  const gain = settings.engine || settings.timing ? mixOf(settings.wet).dry :
    (1 - settings.wet) / Math.hypot(1 - settings.wet, settings.wet);
  const echoes = (x) => power(x.map((ch, c) => ch.map((v, i) => v - gain * dry[c][i])));
  const loud = (x) => power(x.map((ch) => weighted(ch, rate)));
  const before = loud(dry), after = loud(wet), all = echoes(wet), once = echoes(first);
  const b = lows(base, rate), floor = Math.max(...b) * 0.01;
  const changes = lows(mix, rate).map((v, i) => b[i] > floor ? db(v / b[i]) : -Infinity).filter(Number.isFinite).sort((a, b) => a - b);
  let peak = 0;
  for (const ch of mix) for (const x of ch) peak = Math.max(peak, Math.abs(x));
  return {
    gain: before && after ? Math.min(4, Math.sqrt(after / before)) : 1,
    bass: changes[Math.floor(changes.length * 0.9)] || 0, peak: db((peak * volume) ** 2),
    rise: all > 1e-7 ? db(all / Math.max(1e-12, once)) : 0, echo: db(all / Math.max(1e-10, power(dry))),
  };
}

export function wave({ dry, edges }) {
  const peaks = new Float32Array(edges.length - 1);
  for (let j = 0; j < peaks.length; j++) {
    for (let i = edges[j]; i < Math.min(dry[0].length, edges[j + 1]); i++) peaks[j] = Math.max(peaks[j], Math.abs(dry[0][i]), Math.abs(dry[1][i]));
  }
  const top = Math.max(1e-8, ...peaks);
  return peaks.map((v) => Math.sqrt(v / top));
}
