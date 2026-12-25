/**
 * Measures a finished stereo mix. `analyse` walks the sound once and keeps small slices of it;
 * `summarise` then answers for any part of it at once. Pure functions, no audio nodes.
 *
 * Loudness follows ITU-R BS.1770-4 and EBU R128 (K weighting, gating, loudness range, true peak).
 */
export const BANDS = [
  { id: 'sub', from: 20, to: 60 },
  { id: 'bass', from: 60, to: 120 },
  { id: 'warmth', from: 120, to: 250 },
  { id: 'mud', from: 250, to: 500 },
  { id: 'body', from: 500, to: 2000 },
  { id: 'clarity', from: 2000, to: 5000 },
  { id: 'bright', from: 5000, to: 10000 },
  { id: 'air', from: 10000, to: 16000 },
];
/** Seconds per loudness slice. */
export const SLICE = 0.1;
/** Too quiet to be heard in the mix, relative to its loudness for bands and to the middle for width. */
const FLOOR = -40;
const WIDE_FROM = 200;

const FFT_SECONDS = 0.17;
const dB = (power) => 10 * Math.log10(power + 1e-20);
const lufsOf = (power) => -0.691 + dB(power);

/** The two K-weighting filters for any sample rate, as [b0, b1, b2, a1, a2]. */
function kFilters(rate) {
  const shelf = () => {
    const k = Math.tan((Math.PI * 1681.974450955533) / rate);
    const q = 0.7071752369554196;
    const vh = 10 ** (3.999843853973347 / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0,
      (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  const pass = () => {
    const k = Math.tan((Math.PI * 38.13547087602444) / rate);
    const q = 0.5003270373238773;
    const a0 = 1 + k / q + k * k;
    return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  return [shelf(), pass()];
}

/** How much power K weighting leaves of a frequency. */
export function kWeight(hz, rate) {
  const w = (2 * Math.PI * hz) / rate;
  const power = (c0, c1, c2) => (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2;
  return kFilters(rate).reduce((all, [b0, b1, b2, a1, a2]) => (all * power(b0, b1, b2)) / power(1, a1, a2), 1);
}

/** K-weighted power of every slice, added to `out`. */
function addLoudness(x, rate, size, out) {
  const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = kFilters(rate);
  let s1 = 0; let s2 = 0; let t1 = 0; let t2 = 0;
  for (let slice = 0; slice < out.length; slice++) {
    let sum = 0;
    const end = Math.min(x.length, (slice + 1) * size);
    for (let i = slice * size; i < end; i++) {
      const v = x[i];
      const y = b0 * v + s1;
      s1 = b1 * v - a1 * y + s2;
      s2 = b2 * v - a2 * y;
      const z = y + t1;
      t1 = -2 * y - c1 * z + t2;
      t2 = y - c2 * z;
      sum += z * z;
    }
    out[slice] += sum / size;
  }
}

// Values between the samples, a quarter apart: a sound can be higher there than at any sample
const TAPS = 12;
const BETWEEN = [1, 2, 3].map((quarter) => {
  const taps = Array.from({ length: TAPS }, (_, i) => {
    const at = i - TAPS / 2 + 1 - quarter / 4;
    return (Math.sin(Math.PI * at) / (Math.PI * at)) * Math.cos((Math.PI * at) / TAPS) ** 2;
  });
  const sum = taps.reduce((a, b) => a + b, 0);
  return taps.map((v) => v / sum);
});

/** True peak of every slice, the higher of what `out` holds and this channel. */
function addPeaks(x, size, out) {
  for (let slice = 0; slice < out.length; slice++) {
    const start = slice * size;
    const end = Math.min(x.length, start + size);
    let peak = 0;
    for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(x[i]));
    const near = peak * 0.7;
    if (near > 0.01) {
      for (let i = start; i < end; i++) {
        if (Math.abs(x[i]) < near) continue;
        // On both sides of a high sample
        for (let from = i - 1; from <= i; from++) {
          for (const taps of BETWEEN) {
            let v = 0;
            for (let k = 0; k < TAPS; k++) v += taps[k] * (x[from + k - TAPS / 2 + 1] || 0);
            peak = Math.max(peak, Math.abs(v));
          }
        }
      }
    }
    out[slice] = Math.max(out[slice], peak);
  }
}

/** In-place FFT; the length of `re` and `im` is a power of two. */
function createFft(n) {
  const cos = Float64Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n));
  const sin = Float64Array.from({ length: n / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / n));
  return (re, im) => {
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const a = i + k;
          const b = a + half;
          const wr = cos[k * step];
          const wi = sin[k * step];
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  };
}

/** Power per band, and of the middle and the sides, for every stretch of the sound. */
function spectra(left, right, rate) {
  const n = 2 ** Math.round(Math.log2(rate * FFT_SECONDS));
  const hop = n / 2;
  const count = Math.max(1, Math.ceil(left.length / hop));
  const fft = createFft(n);
  const hann = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  // Power of a full window, so that the bands of a sound add up to its mean square
  const scale = 2 / (n * hann.reduce((sum, w) => sum + w * w, 0));
  const edges = BANDS.map(({ from, to }) => [Math.ceil((from * n) / rate), Math.min(n / 2, Math.ceil((to * n) / rate))]);
  const wideFrom = Math.ceil((WIDE_FROM * n) / rate);
  const wideTo = edges[edges.length - 1][1];

  const bands = new Float32Array(count * BANDS.length);
  const middle = new Float32Array(count);
  const sides = new Float32Array(count);
  const re = new Float64Array(n);
  const im = new Float64Array(n);

  for (let frame = 0; frame < count; frame++) {
    const start = frame * hop - n / 2;
    for (let i = 0; i < n; i++) {
      const at = start + i;
      const inside = at >= 0 && at < left.length;
      re[i] = inside ? left[at] * hann[i] : 0;
      im[i] = inside ? right[at] * hann[i] : 0;
    }
    fft(re, im);
    // Left went in as the real part and right as the imaginary one; this takes them apart again
    const powerAt = (k) => {
      const lr = (re[k] + re[n - k]) / 2; const li = (im[k] - im[n - k]) / 2;
      const rr = (im[k] + im[n - k]) / 2; const ri = (re[n - k] - re[k]) / 2;
      return [((lr + rr) ** 2 + (li + ri) ** 2) / 2, ((lr - rr) ** 2 + (li - ri) ** 2) / 2];
    };
    edges.forEach(([from, to], band) => {
      let sum = 0;
      for (let k = Math.max(1, from); k < to; k++) {
        const [m, s] = powerAt(k);
        sum += m + s;
        if (k >= wideFrom && k < wideTo) { middle[frame] += m * scale; sides[frame] += s * scale; }
      }
      bands[frame * BANDS.length + band] = sum * scale;
    });
  }
  return { bands, middle, sides, frameSeconds: hop / rate };
}

/** @param {Float32Array[]} channels one or two of them */
export function analyse(channels, rate) {
  const [left, right = left] = channels;
  const size = Math.round(rate * SLICE);
  const slices = Math.max(1, Math.floor(left.length / size));
  const loudness = new Float32Array(slices);
  const peaks = new Float32Array(slices);
  [left, right].forEach((x) => addLoudness(x, rate, size, loudness));
  (right === left ? [left] : [left, right]).forEach((x) => addPeaks(x, size, peaks));
  return { duration: left.length / rate, loudness, peaks, ...spectra(left, right, rate) };
}

/** Mean power of `length` slices in a row, for every start. */
function windows(slices, length) {
  if (slices.length < length) return slices.length ? [slices.reduce((a, b) => a + b, 0) / slices.length] : [];
  const out = [];
  let sum = 0;
  slices.forEach((v, i) => {
    sum += v;
    if (i >= length) sum -= slices[i - length];
    if (i >= length - 1) out.push(Math.max(0, sum / length));
  });
  return out;
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
/** Leaves out silence, then what is far below the rest. */
function gated(powers, below) {
  const heard = powers.filter((p) => lufsOf(p) > -70);
  if (!heard.length) return [];
  const gate = mean(heard) * 10 ** (-below / 10);
  return heard.filter((p) => p > gate);
}

/** What a part of the mix sounds like. Without a part, the whole of it. */
export function summarise(mix, from = 0, to = mix.duration) {
  const cut = (list, seconds) => {
    const start = Math.min(list.length - 1, Math.round(from / seconds));
    return [start, Math.max(start + 1, Math.min(list.length, Math.round(to / seconds)))];
  };
  const [a, b] = cut(mix.loudness, SLICE);
  const slices = mix.loudness.slice(a, b);
  const blocks = gated(windows(slices, 4), 10);
  const lufs = blocks.length ? lufsOf(mean(blocks)) : -70;

  const long = gated(windows(slices, 30), 20).map(lufsOf).sort((x, y) => x - y);
  const at = (share) => long[Math.round((long.length - 1) * share)];
  const range = slices.length >= 30 && long.length ? at(0.95) - at(0.1) : 0;

  const peak = Math.max(-70, 2 * dB(Math.max(...mix.peaks.slice(a, b))));

  const [first, last] = cut(mix.middle, mix.frameSeconds);
  const over = (list, step = 1, offset = 0) => {
    let sum = 0;
    for (let i = first; i < last; i++) sum += list[i * step + offset];
    return sum / (last - first);
  };
  return {
    lufs, range, peak,
    punch: peak - lufs,
    width: Math.max(FLOOR, dB(over(mix.sides)) - dB(over(mix.middle))),
    bands: BANDS.map((_, i) => Math.max(FLOOR, dB(over(mix.bands, BANDS.length, i)) - lufs)),
  };
}

/** Where the loudest stretch of this many seconds begins. */
export function fullestPart(mix, seconds) {
  const length = Math.round(seconds / SLICE);
  if (mix.loudness.length <= length) return 0;
  const all = windows(mix.loudness, length);
  return all.indexOf(Math.max(...all)) * SLICE;
}
