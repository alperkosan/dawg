/** What the measuring plugins show, as numbers. The windows draw these and `npm run studio -- meters` prints them: one truth for both. */
import { createFft } from '../audio/dsp/fft.js';
import { noteOf } from './pitch.js';
import { LoudnessMeter } from '../../../public/worklets/meter/loudness.js';

const dB = (power) => (power > 1e-14 ? 10 * Math.log10(power) : -140);

/**
 * The spectrum of one look at a sound. A sine with a top of 1 reads 0 dB.
 *   const look = new Look(rate, 8192); look.take(left, right, start); look.power('mid')
 */
export class Look {
  constructor(rate, size) {
    this.rate = rate; this.size = size; this.binHz = rate / size; this.fft = createFft(size);
    this.re = new Float64Array(size); this.im = new Float64Array(size);
    this.hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    this.scale = (2 / this.hann.reduce((a, b) => a + b, 0)) ** 2;
  }

  take(left, right, start = 0) {
    const { re, im, hann, size } = this;
    for (let i = 0; i < size; i++) { re[i] = (left[start + i] || 0) * hann[i]; im[i] = (right[start + i] || 0) * hann[i]; }
    this.fft(re, im);
    return this;
  }

  /** @param {'stereo' | 'left' | 'right' | 'mid' | 'side'} of `stereo`: the mean of both sides */
  power(of = 'stereo', out = new Float64Array(this.size / 2)) {
    const { re, im, size, scale } = this;
    for (let k = 1; k < size / 2; k++) {
      // Left went in as the real part and right as the imaginary one
      const m = size - k, lr = (re[k] + re[m]) / 2, li = (im[k] - im[m]) / 2, rr = (im[k] + im[m]) / 2, ri = (re[m] - re[k]) / 2;
      out[k] = scale * (of === 'left' ? lr * lr + li * li : of === 'right' ? rr * rr + ri * ri : of === 'mid' ? ((lr + rr) ** 2 + (li + ri) ** 2) / 4 : of === 'side' ? ((lr - rr) ** 2 + (li - ri) ** 2) / 4 : (lr * lr + li * li + rr * rr + ri * ri) / 2);
    }
    return out;
  }

  /** Sums of L·L, R·R and L·R between two frequencies: what correlation and width are made of. */
  both(low, high) {
    const { re, im, size, binHz } = this; let ll = 0, rr = 0, lr = 0;
    for (let k = Math.max(1, Math.ceil(low / binHz)); k < Math.min(size / 2, high / binHz); k++) {
      const m = size - k, a = (re[k] + re[m]) / 2, b = (im[k] - im[m]) / 2, c = (im[k] + im[m]) / 2, d = (re[m] - re[k]) / 2;
      ll += a * a + b * b; rr += c * c + d * d; lr += a * c + b * d;
    }
    return [ll, rr, lr];
  }
}

/** The mean power within a share of an octave around every line: a calmer curve. 0: as it is. */
export function smooth(power, octaves, out = new Float64Array(power.length)) {
  if (!octaves) { out.set(power); return out; }
  const sums = new Float64Array(power.length + 1), reach = 2 ** (octaves / 2);
  for (let i = 0; i < power.length; i++) sums[i + 1] = sums[i] + power[i];
  for (let k = 1; k < power.length; k++) { const a = Math.max(1, Math.floor(k / reach)), b = Math.min(power.length, Math.ceil(k * reach) + 1); out[k] = (sums[b] - sums[a]) / (b - a); }
  return out;
}

/** dB added to a frequency so that music of this slope looks level. 1 kHz stays. */
export const tilted = (hz, slope) => slope * Math.log2(Math.max(hz, 1) / 1000);

/** Tones that stand out of a spectrum, the clearest first: { hz, note, level, above }. */
export function peaksOf(power, binHz, { count = 5, above = 8, lowest = 25, highest = 16000, floor = -80 } = {}) {
  // What is around it is the mean of the levels, not of the powers: there the tone itself would be most of it
  const found = [], levels = power.map(dB), calm = smooth(levels, 0.7);
  for (let k = Math.max(2, Math.ceil(lowest / binHz)); k < Math.min(power.length - 2, highest / binHz); k++) {
    if (!(power[k] > power[k - 1] && power[k] >= power[k + 1] && power[k] > power[k - 2] && power[k] > power[k + 2])) continue;
    const level = levels[k], over = level - calm[k];
    if (level < floor || over < above) continue;
    const a = levels[k - 1], c = levels[k + 1], off = (a - c) / (2 * (a - 2 * level + c) || 1), hz = (k + off) * binHz;
    found.push({ hz, note: noteOf(hz), level: level - ((a - c) * off) / 4, above: over });
  }
  const most = Math.max(...found.map((f) => f.level));
  return found.filter((f) => f.level > most - 36).sort((x, y) => y.level + y.above - x.level - x.above).slice(0, count);
}

/** Where a mix is usually looked at for being safe in mono: the bass belongs in the middle, the top may be wide. */
export const REGIONS = [[20, 120], [120, 500], [500, 2000], [2000, 8000], [8000, 20000]];
/** 1: the same on both sides. 0: nothing in common. Below 0 it gets quieter in mono. null: nothing to hear */
export const correlation = ([ll, rr, lr]) => (ll > 1e-9 && rr > 1e-9 ? lr / Math.sqrt(ll * rr) : ll + rr > 1e-9 ? 0 : null);
/** dB of the sides against the middle */
export const widthOf = ([ll, rr, lr]) => (ll + rr > 1e-9 ? dB(Math.max(1e-6, (ll + rr - 2 * lr) / Math.max(1e-12, ll + rr + 2 * lr))) : null);
/** dB by which the left side is louder */
export const balanceOf = ([ll, rr]) => (ll > 1e-9 && rr > 1e-9 ? dB(ll) - dB(rr) : null);

export const OCTAVES = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

/**
 * All meters over a stretch of sound, as the windows would show them at its end.
 * `spectrum`: dB of every octave, averaged, and its `slope` in dB per octave. `dynamics`: how far the loud moments of an octave stand
 * above its average, which is what compression takes away. `loudness`: see LoudnessMeter.
 */
export function readMeters({ channels, rate }, { size = 8192 } = {}) {
  const [left, right = left] = channels, loud = new LoudnessMeter(rate), look = new Look(rate, size), all = new Float64Array(size / 2), now = new Float64Array(size / 2);
  loud.push(left, right);
  const sums = REGIONS.map(() => [0, 0, 0]), whole = [0, 0, 0], moments = OCTAVES.map(() => []); let count = 0;
  const edges = OCTAVES.map((hz) => [Math.max(1, Math.round(hz / Math.SQRT2 / look.binHz)), Math.min(size / 2, Math.round((hz * Math.SQRT2) / look.binHz))]);
  for (let start = 0; start + size <= left.length || !count; start += size / 2) {
    look.take(left, right, start).power('stereo', now); count++;
    for (let k = 0; k < all.length; k++) all[k] += now[k];
    edges.forEach(([a, b], o) => { let sum = 0; for (let k = a; k < b; k++) sum += now[k]; moments[o].push(sum); });
    REGIONS.forEach(([low, high], i) => look.both(low, high).forEach((v, j) => { sums[i][j] += v; whole[j] += v; }));
  }
  const power = all.map((v) => v / count), mean = moments.map((list) => list.reduce((a, b) => a + b, 0) / count), octaves = mean.map(dB);
  const heard = octaves.map((level, i) => [Math.log2(OCTAVES[i]), level]).filter(([, level], i) => i > 0 && level > -90), mx = heard.reduce((s, [x]) => s + x, 0) / heard.length, my = heard.reduce((s, [, y]) => s + y, 0) / heard.length;
  const slope = heard.length > 2 ? heard.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / heard.reduce((s, [x]) => s + (x - mx) ** 2, 0) : null;
  return {
    loudness: loud.read(),
    spectrum: { octaves, slope, tones: peaksOf(power, look.binHz, { count: 8 }) },
    dynamics: moments.map((list, i) => { const sorted = [...list].sort((a, b) => a - b); return octaves[i] > -90 ? dB(sorted[Math.round((sorted.length - 1) * 0.95)]) - octaves[i] : null; }),
    stereo: { correlation: correlation(whole), width: widthOf(whole), balance: balanceOf(whole), regions: sums.map((s) => ({ correlation: correlation(s), width: widthOf(s) })) },
  };
}
