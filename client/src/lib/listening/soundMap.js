/**
 * What sounds when, and at which pitch: one row for every third of a semitone, one column for every step of time.
 * Low notes are looked at longer and high ones shorter, as the ear does. A sine with a top of 1 reads 0 dB in its row.
 */
import { createFft } from '../audio/dsp/fft.js';
import { dB } from './numbers.js';
import { hzOf } from './pitch.js';

export const LOW = 21; // A0, 27.5 Hz
export const HIGH = 135; // 19.9 kHz
export const PER_NOTE = 3;
export const ROWS = (HIGH - LOW) * PER_NOTE + 1;
export const SILENT = -120;
export const noteOfRow = (row) => LOW + row / PER_NOTE;
export const rowOf = (note) => (note - LOW) * PER_NOTE;

/** Up to which note, how long it is looked at, in seconds, and to which share of the samples it can be thinned out before that. */
const ZONES = [[36, 0.37, 16], [48, 0.3, 16], [60, 0.22, 16], [72, 0.16, 16], [84, 0.11, 4], [96, 0.074, 4], [108, 0.048, 1], [120, 0.032, 1], [HIGH + 1, 0.022, 1]];

/** Every `by`th sample from sample `first` * by on, without what would fold back onto the notes that are read from it. */
function thin(x, by, first, count) {
  if (by === 1) return (i) => x[i] || 0;
  const reach = by * 5, taps = Float64Array.from({ length: 2 * reach + 1 }, (_, i) => { const t = (i - reach) / by, w = (Math.PI * (i - reach)) / reach; return (t ? Math.sin(Math.PI * t) / (Math.PI * t) : 1) * (0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w)); });
  const all = taps.reduce((a, b) => a + b, 0), out = new Float32Array(Math.max(0, count));
  for (let i = 0; i < out.length; i++) {
    const middle = (first + i) * by; let sum = 0;
    for (let k = Math.max(-reach, -middle), end = Math.min(reach, x.length - 1 - middle); k <= end; k++) sum += x[middle + k] * taps[k + reach];
    out[i] = sum / all;
  }
  return (i) => out[i - first] || 0;
}

/**
 * @param {Float32Array[]} channels one or two
 * @param {{ from?: number, to?: number, step?: number }} part in seconds; `step` is the time between columns
 * @returns {{ from: number, step: number, columns: number, level: Float32Array }} `level` in dB, column after column
 */
export function soundMap(channels, rate, { from = 0, to = channels[0].length / rate, step = 0.01 } = {}) {
  const [left, right = left] = channels, columns = Math.max(1, Math.round((to - from) / step)), power = new Float32Array(columns * ROWS), thinned = new Map();
  let first = 0;
  for (const [end, seconds, wanted] of ZONES) {
    const rows = []; for (; first < ROWS && noteOfRow(first) < end; first++) rows.push(first);
    const by = Math.max(1, 2 ** Math.floor(Math.log2((wanted * rate) / 44100))), slow = rate / by;
    const n = 2 * Math.round((slow * seconds) / 2), size = 2 ** Math.ceil(Math.log2(n * 1.3)), fft = createFft(size), width = slow / size;
    if (!thinned.has(by)) { const start = Math.floor((from - 0.2) * slow), count = Math.ceil((to - from + 0.6) * slow); thinned.set(by, left === right ? Array(2).fill(thin(left, by, start, count)) : [left, right].map((x) => thin(x, by, start, count))); }
    const [l, r] = thinned.get(by);
    const re = new Float64Array(size), im = new Float64Array(size), spectrum = new Float64Array(size / 2 + 1);
    const hann = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)), scale = 2 / hann.reduce((a, b) => a + b, 0);
    const spans = rows.map((row) => [hzOf(noteOfRow(row) - 0.5 / PER_NOTE) / width, hzOf(noteOfRow(row) + 0.5 / PER_NOTE) / width]);
    // Long looks change slowly: they are taken less often and joined by straight lines
    const every = Math.max(1, Math.floor(seconds / 8 / step)), looks = Math.ceil((columns - 1) / every) + 1;
    let before = null;
    for (let look = 0; look < looks; look++) {
      const middle = Math.round((from + look * every * step) * slow), start = middle - n / 2;
      for (let i = 0; i < n; i++) { re[i] = l(start + i) * hann[i]; im[i] = r(start + i) * hann[i]; }
      re.fill(0, n); im.fill(0, n);
      fft(re, im);
      // Left is the real part, right the imaginary one; the power of both together needs them not taken apart
      for (let k = 1; k < size / 2; k++) spectrum[k] = ((re[k] ** 2 + im[k] ** 2 + re[size - k] ** 2 + im[size - k] ** 2) / 4) * scale * scale;
      const now = spans.map(([a, b]) => {
        const low = Math.ceil(a), high = Math.min(size / 2 - 1, Math.floor(b));
        if (a >= size / 2 - 1) return 0;
        let most = 0;
        for (let k = low; k <= high; k++) if (spectrum[k] > most) most = spectrum[k];
        if (most) return most;
        const at = (a + b) / 2, k = Math.floor(at), share = at - k; // finer than the spectrum: between two of its lines
        return spectrum[k] ** (1 - share) * spectrum[k + 1] ** share;
      });
      if (!look) rows.forEach((row, i) => { power[row] = now[i]; });
      else for (let j = 1; j <= every; j++) {
        const column = (look - 1) * every + j;
        if (column < columns) rows.forEach((row, i) => { power[column * ROWS + row] = before[i] + ((now[i] - before[i]) * j) / every; });
      }
      before = now;
    }
  }
  for (let i = 0; i < power.length; i++) power[i] = dB(power[i]);
  return { from, step, columns, level: power };
}

export const levelAt = (map, seconds, note) => {
  const column = Math.round((seconds - map.from) / map.step), row = Math.round(rowOf(note));
  return column >= 0 && column < map.columns && row >= 0 && row < ROWS ? map.level[column * ROWS + row] : SILENT;
};
