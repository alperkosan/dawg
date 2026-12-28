/** Engine 1. Times in seconds, cutoffs in Hz, gains linear. */
import { DUCKED, mixOf as levels } from '../delay/rules.js';

export const PLACES = [
  // Starting dimensions, round trips, last wall, early energy, RT ratio at 6 kHz, pre-delay, brightness.
  { name: 'Room', size: 0.35, decay: 0.43, lines: [0.012, 0.041], wall: 0.034, early: 0.16, high: 0.39, pre: 0.012, top: 10600 },
  { name: 'Hall', size: 0.74, decay: 2.7, lines: [0.036, 0.097], wall: 0.092, early: 0.09, high: 0.56, pre: 0.046, top: 14500 },
  { name: 'Plate', size: 0.52, decay: 1.8, lines: [0.011, 0.061], wall: 0.007, early: 0.12, high: 0.93, pre: 0.003, top: 20000 },
  { name: 'Spring', size: 0.58, decay: 1.45, lines: [0.025, 0.061], wall: 0.142, early: 0.46, high: 0.31, pre: 0.006, top: 7600 },
  { name: 'Chamber', size: 0.74, decay: 1.22, lines: [0.021, 0.064], wall: 0.053, early: 0.23, high: 0.72, pre: 0.024, top: 17200 },
  { name: 'Grand', size: 1, decay: 5.8, lines: [0.063, 0.147], wall: 0.098, early: 0.055, high: 0.36, pre: 0.059, top: 10700 },
];
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const placeOf = ({ reverbAlgorithm = 4 }) => PLACES[clamp(Math.round(reverbAlgorithm), 0, PLACES.length - 1)];
/** One edit when a place is picked. Loading a song or dragging Decay never reapplies these. */
export function selectPlace(reverbAlgorithm) {
  const place = placeOf({ reverbAlgorithm });
  return { reverbAlgorithm: PLACES.indexOf(place), size: place.size, decay: place.decay };
}
export const DEFAULTS = {
  engine: 1, direct: 1, wet: 0.45, distance: 0.5, ...selectPlace(4),
  lowCut: 180, duck: 0, width: 1, only: null,
};
export const durationOf = ({ decay = 1.9 }) => clamp(decay, 0.1, 20);
export const beatsOf = (seconds, bpm, from = 0) => typeof bpm === 'number' ? seconds * bpm / 60 : bpm.beatAfter(from, seconds) - from;
export const secondsOf = (beats, bpm, from = 0) => typeof bpm === 'number' ? beats * 60 / bpm : bpm.secondsBetween(from, from + beats);

export function distanceOf(settings) {
  const place = placeOf(settings), d = clamp(settings.distance ?? 0.5);
  return {
    dry: Math.cos(0.94 * d),
    room: (0.26 + 2.12 * Math.sin(1.08 * d) + 0.22 * d ** 3) * (place === PLACES[3] ? 1.18 : 1),
    preDelay: 0.001 + place.pre * (1 - d) ** 2,
    // A short tail cannot accommodate three full-strength coil returns.
    early: place.early * (1.35 - 0.95 * d) * (place === PLACES[3] ? Math.min(1, durationOf(settings) / 1.4) : 1),
    highCut: place.top * 0.34 ** (d * d),
  };
}

export function mixOf(settings) {
  const { dry, wet } = levels({ wet: 0.25, ...settings, timing: 1 });
  if (settings.engine < 0.5) return { dry, wet };
  const distance = distanceOf(settings);
  return { dry: dry * distance.dry, wet: wet * distance.room };
}

/** Budget to -78 dB, plus the first trip and scatter. The file trims silence at -72 dBFS. */
export const tailOf = (s) => s.wet === 0 ? 0 : distanceOf(s).preDelay + 0.2 + durationOf(s) * 1.3;

const WALL = [
  [0.041, 0.083, 0.109, 0.194, 0.229, 0.337, 0.361, 0.472, 0.593, 0.679, 0.823, 0.947],
  [0.057, 0.071, 0.148, 0.177, 0.264, 0.291, 0.403, 0.439, 0.561, 0.727, 0.783, 1],
];
const WEIGHT = [
  [0.4, -0.38, -0.32, 0.36, 0.35, 0.28, -0.27, 0.29, 0.22, -0.21, 0.16, -0.14],
  [-0.39, 0.41, 0.37, 0.31, -0.29, 0.33, 0.26, -0.25, -0.23, 0.2, 0.17, 0.15],
];
// Three returns of the same packet, with opposite pickup polarities and slightly different paths.
const PICKUP = [[0.05, 0.064, 0.071, 0.087], [0.052, 0.061, 0.077, 0.081]];
const COIL = [[0.59, -0.54, 0.19, 0.26], [0.55, 0.57, -0.24, 0.21]];
const spread = [0, 0.52, 0.19, 0.77, 0.07, 0.64, 0.31, 0.93, 0.13, 0.58, 0.25, 0.85, 0.42, 0.71, 0.36, 1];
const TAU = 2 * Math.PI;

/** Fit the feedback loss to the round trip. Bound the pole on very short, dark tails. */
export function networkOf(s, rate = 48000) {
  const place = placeOf(s), decay = durationOf(s), [short, long] = place.lines;
  const scale = (0.35 + 0.65 * clamp(s.size ?? 0.6, 0.1)) * Math.min(1, decay * 0.22 / long);
  const lines = spread.map((point) => {
    const frames = Math.round(rate * scale * short * (long / short) ** point);
    const gain = 10 ** (-3 * frames / (rate * decay));
    const ratio = gain ** (1 / place.high - 1);
    const a = 1 - ratio * ratio, b = 1 - ratio * ratio * Math.cos(TAU * 6000 / rate);
    return { frames, gain, pole: Math.min(0.64, a / (b + Math.sqrt(b * b - a * a))) };
  });
  const loss = lines.reduce((sum, line) => sum + 1 - line.gain ** 2, 0) / lines.length;
  const pre = Math.round(distanceOf(s).preDelay * rate);
  const spring = place === PLACES[3];
  const wall = Math.min(place.wall * scale, decay * 0.12);
  const walls = WALL.map((side, c) => side.map((t, j) => {
    if (!spring) return pre + Math.round(t * wall * rate);
    const period = Math.round(wall * rate * (c ? 0.452 : 0.433));
    return pre + Math.round(PICKUP[c][j % 4] * wall * rate) + (j >> 2) * period;
  }));
  // Two-point FIR per path. Keep DC gain, soften later reflections more.
  const taps = walls.map((side, c) => side.map((delay, j) => {
    const gain = spring ? COIL[c][j % 4] * (-0.61) ** (j >> 2) : WEIGHT[c][j];
    const shade = gain * (0.05 + 0.026 * j + 0.013 * ((j * 3 + c) % 7));
    return { delay, gain: gain - shade, shade };
  }));
  // A modal peak gets narrower as Decay grows. Limit motion on sustained notes.
  return { lines, wall, loss, pre, walls, taps, motion: Math.min(1, 2.7 / decay) };
}

/** Predicted RT60 of the feedback network at one frequency, excluding the initial reflections. */
export function decayAt(s, hz, rate = 48000) {
  const { lines } = networkOf(s, rate);
  let time = 0, loss = 0;
  for (const { frames, gain, pole } of lines) {
    time += frames / rate;
    loss -= Math.log10(gain * (1 - pole) / Math.sqrt(1 + pole * pole - 2 * pole * Math.cos(TAU * hz / rate)));
  }
  return 3 * time / loss;
}

export function targetsOf(s, rate = 48000, network = networkOf(s, rate)) {
  const { early, highCut } = distanceOf(s), { dry, wet } = mixOf(s);
  const width = clamp(s.width ?? 1, 0, 2);
  return {
    dry, direct: +((s.direct ?? 1) >= 0.5), wet: wet * Math.sqrt(2 / (1 + width * width)), width: (1 - width) / 2,
    duck: (s.duck ?? 0) * DUCKED * Math.LN10 / 20,
    low: Math.tan(Math.PI * (s.lowCut ?? 180) / rate), top: 1 - Math.exp(-TAU * highCut / rate),
    early: Math.sqrt(early), late: Math.sqrt((1 - early) * network.loss) * 0.25,
    plate: +(placeOf(s) === PLACES[2]), spring: placeOf(s) === PLACES[3] ? clamp((durationOf(s) - 0.1) / 0.4) : 0,
  };
}
