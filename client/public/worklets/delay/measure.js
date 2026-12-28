import { weighted } from '../bugu/measure.js';
import { Echo } from './echo.js';
import { HEARD, mixOf, stepOf } from './rules.js';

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

export function peakOf({ mix, volume }) {
  let peak = 0;
  for (const ch of mix) for (const x of ch) peak = Math.max(peak, Math.abs(x));
  return db((peak * volume) ** 2);
}

// Bound every sample on the line from the unprocessed mix to the current mix.
// A processor downstream may be nonlinear, so the caller renders the proposed setting again.
function quieter(base, mix, volume, before, wet) {
  const limit = 10 ** (Math.max(0, before + 0.1) / 20);
  let fraction = 1;
  for (let c = 0; c < mix.length; c++) {
    for (let i = 0; i < mix[c].length; i++) {
      const x = mix[c][i] * volume;
      if (Math.abs(x) <= limit) continue;
      const b = base[c][i] * volume;
      fraction = Math.min(fraction, (Math.sign(x) * limit - b) / (x - b));
    }
  }
  return Math.max(0, Math.floor(wet * fraction * 98) / 100);
}

/** Unselected voices alone through the same gate and first repeat, compared to the original channel. */
function ringOf({ voices, turns, bpm }, rate, settings, reference) {
  const engine = new Echo(rate), out = voices.map((ch) => new Float32Array(ch.length));
  engine.setGate(false, true);
  for (const { frame, open } of turns) {
    if (frame <= 0) engine.setGate(open, true);
    else engine.turn(open, frame);
  }
  const params = { ...settings, direct: 0, feedback: 0, model: settings.delayModel, highCut: settings.filterFreq, time: stepOf(settings, bpm) };
  for (let i = 0; i < voices[0].length; i += 128) {
    const block = (ch) => ch.subarray(i, i + 128);
    engine.process(voices.map(block), out.map(block), params);
  }
  return db(power(out) / Math.max(1e-10, reference));
}

export function measure({ dry, original, wet, first, mix, base, rate, volume, settings, spill }) {
  const gain = mixOf(settings).dry;
  const echoes = (x) => power(x.map((ch, c) => ch.map((v, i) => v - (original ? original[c][i] : gain * dry[c][i]))));
  const all = echoes(wet), once = echoes(first);
  const result = balance({ dry, wet, mix, base, rate, volume });
  const { peak, beforePeak } = result;
  const reference = power(dry);
  const ring = spill ? ringOf(spill, rate, settings, reference) : -Infinity;
  return {
    ...result, ring, ringing: ring >= HEARD,
    safeWet: peak > Math.max(0, beforePeak) ? quieter(base, mix, volume, beforePeak, settings.wet) : null,
    rise: all > 1e-7 ? db(all / Math.max(1e-12, once)) : 0, echo: db(all / Math.max(1e-10, reference)),
  };
}

// Same fixed level match and master comparison for both inserts. Ignore very quiet
// bass in Reverb's reading (stereo RMS below -42 dBFS in a 400 ms window).
function balance({ dry, wet, mix, base, rate, volume }, minimum = 0) {
  const loud = (x) => power(x.map((ch) => weighted(ch, rate)));
  const before = loud(dry), after = loud(wet);
  const b = lows(base, rate), floor = Math.max(...b) * 0.01;
  const changes = lows(mix, rate).map((v, i) => b[i] > floor && v >= minimum ? db(v / b[i]) : -Infinity).filter(Number.isFinite).sort((a, b) => a - b);
  const peak = peakOf({ mix, volume }), beforePeak = peakOf({ mix: base, volume });
  return {
    peak, beforePeak,
    gain: before && after ? Math.min(4, Math.sqrt(after / before)) : 1,
    bass: changes[Math.floor(changes.length * 0.9)] || 0,
  };
}

export const room = (data) => balance(data, 0.8 * data.rate * 10 ** -4.2 / data.volume ** 2);

export function wave({ dry, edges }) {
  const peaks = new Float32Array(edges.length - 1);
  for (let j = 0; j < peaks.length; j++) {
    for (let i = edges[j]; i < Math.min(dry[0].length, edges[j + 1]); i++) peaks[j] = Math.max(peaks[j], Math.abs(dry[0][i]), Math.abs(dry[1][i]));
  }
  const top = Math.max(1e-8, ...peaks);
  return peaks.map((v) => Math.sqrt(v / top));
}
