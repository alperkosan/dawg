/** Single tones: which ones are in a moment of sound, and how one of them goes on. */
import { createFft } from '../audio/dsp/fft.js';
import { dB, median, piece, toMono } from './numbers.js';
import { noteOf } from './pitch.js';

/**
 * The tones that stand out between two moments, the strongest first.
 * @returns {{ hz: number, note: number, level: number, above: number }[]} `level` in dB, `above`: dB over what is around it
 */
export function tonesIn(channels, rate, from, to, { count = 8, lowest = 30, highest = 16000, above = 9 } = {}) {
  const length = Math.max(64, Math.round((to - from) * rate)), x = piece(toMono(channels), Math.round(from * rate), length);
  const size = 2 ** Math.max(14, Math.ceil(Math.log2(length * 4))), re = new Float64Array(size), im = new Float64Array(size), width = rate / size;
  let all = 0;
  for (let i = 0; i < length; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / length); re[i] = x[i] * w; all += w; }
  createFft(size)(re, im);
  const level = Float64Array.from({ length: size / 2 }, (_, k) => dB(((re[k] ** 2 + im[k] ** 2) * 4) / all ** 2));
  const near = Math.ceil((2 * rate) / length / width), found = []; // half as wide as one tone is here
  for (let k = Math.max(near, Math.ceil(lowest / width)); k < Math.min(level.length - near, highest / width); k++) {
    if (level[k] < level[k - 1] || level[k] <= level[k + 1]) continue;
    let top = true;
    for (let j = k - near; j <= k + near && top; j++) top = level[j] <= level[k];
    if (!top) continue;
    const reach = Math.max(near * 4, Math.round(k * 0.12)), around = [];
    for (let j = Math.max(1, k - reach); j < Math.min(level.length, k + reach); j += Math.max(1, near >> 2)) around.push(level[j]);
    const over = level[k] - median(around);
    if (over < above) continue;
    const [a, b, c] = [level[k - 1], level[k], level[k + 1]], off = (a - c) / (2 * (a - 2 * b + c) || 1);
    found.push({ hz: (k + off) * width, note: noteOf((k + off) * width), level: b - ((a - c) * off) / 4, above: over });
  }
  const most = Math.max(...found.map((t) => t.level));
  return found.filter((t) => t.level > most - 60).sort((a, b) => b.level - a.level).slice(0, count);
}

/** Amplitude and phase of one frequency around a sample. */
function look(x, middle, hz, rate, length) {
  let re = 0, im = 0, all = 0;
  const turn = (-2 * Math.PI * hz) / rate, start = Math.round(middle - length / 2);
  for (let i = 0; i < length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / length), v = (x[start + i] || 0) * w;
    re += v * Math.cos(turn * (start + i)); im += v * Math.sin(turn * (start + i)); all += w;
  }
  return { level: dB((4 * (re * re + im * im)) / all ** 2), angle: Math.atan2(im, re) };
}

/**
 * How a tone and its overtones go on after every one of these moments; the median of all of them.
 * @param {number[]} times seconds at which it begins
 * @param {number[]} moments ms after that
 * @returns {{ moments: number[], overtones: number[][], cents: number[] }} dB of every overtone (the first is the tone), and
 *   how far the tone is from `hz`
 */
export function followTone(channels, rate, hz, times, { moments = [0, 20, 50, 100, 150, 200, 300, 400, 600, 800], overtones = 6 } = {}) {
  const x = toMono(channels), length = Math.round(rate * Math.min(0.2, Math.max(0.02, 6 / hz))), shift = Math.max(1, Math.round(length / 8));
  const numbers = Array.from({ length: overtones }, (_, i) => i + 1).filter((n) => n * hz < rate * 0.45);
  const over = (of) => median(times.map(of));
  return {
    moments,
    overtones: numbers.map((n) => moments.map((ms) => over((t) => look(x, (t + ms / 1000) * rate, n * hz, rate, length).level))),
    cents: moments.map((ms) => over((t) => {
      const at = (t + ms / 1000) * rate, a = look(x, at - shift, hz, rate, length).angle, b = look(x, at + shift, hz, rate, length).angle;
      let turned = b - a; turned -= 2 * Math.PI * Math.round(turned / (2 * Math.PI));
      return 1200 * Math.log2(Math.max(0.5, 1 + (turned * rate) / (2 * Math.PI * 2 * shift * hz)));
    })),
  };
}
