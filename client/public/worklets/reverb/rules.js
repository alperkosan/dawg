/** Engine 1. Times in seconds, cutoffs in Hz, gains linear. */
import { DUCKED, mixOf as levels } from '../delay/rules.js';

export const DEFAULTS = {
  engine: 1, direct: 1, wet: 0.45, distance: 0.5, reverbAlgorithm: 4, size: 0.6, decay: 1.9,
  lowCut: 180, duck: 0, width: 1, only: null,
};

export const PLACES = [
  // First and last round trip, last wall, early energy, high decay at 6 kHz, pre-delay, brightness.
  { name: 'Room', lines: [0.011, 0.039], wall: 0.032, early: 0.46, high: 0.44, pre: 0.016, top: 13500 },
  { name: 'Hall', lines: [0.036, 0.097], wall: 0.092, early: 0.14, high: 0.59, pre: 0.046, top: 14500 },
  { name: 'Plate', lines: [0.009, 0.043], wall: 0.009, early: 0.04, high: 0.83, pre: 0.008, top: 19000 },
  { name: 'Spring', lines: [0.023, 0.054], wall: 0.026, early: 0.32, high: 0.32, pre: 0.01, top: 6400 },
  { name: 'Chamber', lines: [0.019, 0.056], wall: 0.047, early: 0.26, high: 0.68, pre: 0.025, top: 16500 },
];
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const placeOf = ({ reverbAlgorithm = 4 }) => PLACES[clamp(Math.round(reverbAlgorithm), 0, 4)];
export const durationOf = ({ decay = 1.9 }) => clamp(decay, 0.1, 20);
export const beatsOf = (seconds, bpm, from = 0) => typeof bpm === 'number' ? seconds * bpm / 60 : bpm.beatAfter(from, seconds) - from;
export const secondsOf = (beats, bpm, from = 0) => typeof bpm === 'number' ? beats * 60 / bpm : bpm.secondsBetween(from, from + beats);

export function distanceOf(settings) {
  const place = placeOf(settings), d = clamp(settings.distance ?? 0.5);
  return {
    dry: Math.cos(0.94 * d),
    room: (0.26 + 2.12 * Math.sin(1.08 * d) + 0.22 * d ** 3) * (place === PLACES[3] ? 1.18 : 1),
    preDelay: 0.001 + place.pre * (1 - d) ** 2,
    early: place.early * (1.35 - 0.95 * d),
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

const WALL = [[0.07, 0.19, 0.29, 0.41, 0.53, 0.68, 0.83, 0.97], [0.11, 0.16, 0.34, 0.46, 0.61, 0.74, 0.88, 1]];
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
  const wall = place.wall * scale;
  const walls = WALL.map((side) => side.map((t) => pre + Math.round(t * wall * rate)));
  return { lines, wall, loss, pre, walls };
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
    plate: +(placeOf(s) === PLACES[2]), spring: +(placeOf(s) === PLACES[3]),
  };
}
