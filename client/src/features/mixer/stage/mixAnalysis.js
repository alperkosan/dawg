/**
 * What the stage hears: spectra in musical bands, where a channel lives and how big it is.
 * Pure functions, no audio nodes.
 */
import { EQCalculations } from '@/lib/audio/EQCalculations';

export const BANDS = 28;
export const F_LOW = 32;
export const F_HIGH = 16000;
const SPAN = Math.log(F_HIGH / F_LOW);

export const freqToT = (f) => Math.max(0, Math.min(1, Math.log(f / F_LOW) / SPAN));
export const tToFreq = (t) => F_LOW * Math.exp(Math.max(0, Math.min(1, t)) * SPAN);
export const bandFreq = (i) => tToFreq((i + 0.5) / BANDS);

// Music falls with frequency; without this lift everything would seem to live in the bass
const TILT = Float32Array.from({ length: BANDS }, (_, i) => Math.sqrt(bandFreq(i) / 1000));

/** For every band, the FFT bins it covers and how much of each. */
export function createBandMap(binCount, sampleRate) {
  const width = sampleRate / 2 / binCount;
  return Array.from({ length: BANDS }, (_, i) => {
    const from = tToFreq(i / BANDS) / width + 0.5;
    const to = tToFreq((i + 1) / BANDS) / width + 0.5;
    const parts = [];
    for (let bin = Math.floor(from); bin < to && bin < binCount; bin++) {
      parts.push([bin, Math.min(to, bin + 1) - Math.max(from, bin)]);
    }
    return parts;
  });
}

/** Decibel spectrum to power per band. Returns the total. */
export function fftToBands(decibels, map, out) {
  let total = 0;
  for (let i = 0; i < BANDS; i++) {
    let power = 0;
    for (const [bin, share] of map[i]) power += share * 10 ** (decibels[bin] / 10);
    out[i] = power;
    total += power;
  }
  return total;
}

/** Outline of a sound, 0..1 per band against its own strongest band. */
export function outline(bands, out = new Float32Array(BANDS), range = 34) {
  let top = 0;
  for (let i = 0; i < BANDS; i++) top = Math.max(top, bands[i] * TILT[i]);
  for (let i = 0; i < BANDS; i++) {
    out[i] = top > 0 ? Math.max(0, 1 + (10 * Math.log10((bands[i] * TILT[i]) / top + 1e-12)) / range) : 0;
  }
  return out;
}

/**
 * Size of a sound on a scale shared by the whole mix: 1 for a band as strong as `top`, 0 when it is
 * `range` dB below. Louder than that grows on, so turning something up is always seen.
 */
export function sizeOf(bands, top, out = new Float32Array(BANDS), range = 48) {
  for (let i = 0; i < BANDS; i++) {
    out[i] = top > 0 ? Math.max(0, Math.min(1.35, 1 + (10 * Math.log10((bands[i] * TILT[i]) / top + 1e-12)) / range)) : 0;
  }
  return out;
}

/** The strongest band of a sound, the way it weighs for the ear. */
export const peakOf = (bands) => bands.reduce((top, v, i) => Math.max(top, v * TILT[i]), 0);

/** Where a sound sits between the lowest (0) and highest (1) band. Null when there is nothing to hear. */
export function centre(bands) {
  let sum = 0;
  let weighted = 0;
  for (let i = 0; i < BANDS; i++) {
    const w = bands[i] * TILT[i];
    sum += w;
    weighted += w * ((i + 0.5) / BANDS);
  }
  return sum > 0 ? weighted / sum : null;
}

/** What part of a sound each band is, all bands together 1. */
export function partsOf(bands, out = new Float32Array(BANDS)) {
  let all = 0;
  for (let i = 0; i < BANDS; i++) all += bands[i] * TILT[i];
  for (let i = 0; i < BANDS; i++) out[i] = all > 0 ? (bands[i] * TILT[i]) / all : 0;
  return out;
}

/** Places in a row, at least `gap` apart, in the order wanted and as near as possible to `wanted`. */
export function sideBySide(wanted, gap, limit) {
  const n = wanted.length;
  const room = n > 1 ? Math.min(gap, (2 * limit) / (n - 1)) : gap;
  const order = wanted.map((x, i) => i).sort((a, b) => wanted[a] - wanted[b] || a - b);
  const groups = [];
  order.forEach((index, i) => {
    let group = { sum: wanted[index] - i * room, count: 1 };
    // Neighbours that would overlap share the shift between them
    while (groups.length && groups[groups.length - 1].sum / groups[groups.length - 1].count > group.sum / group.count) {
      const before = groups.pop();
      group = { sum: before.sum + group.sum, count: before.count + group.count };
    }
    groups.push(group);
  });
  const out = new Array(n);
  let i = 0;
  groups.forEach((g) => {
    const base = Math.max(-limit, Math.min(limit - (n - 1) * room, g.sum / g.count));
    for (let k = 0; k < g.count; k++, i++) out[order[i]] = base + i * room;
  });
  return out;
}

/** A gentle dip at a frequency; asking again deepens the same dip instead of stacking filters. */
export function withDip(bands, freq, { step = -3, floor = -9 } = {}) {
  const near = bands.findIndex((b) => b.active !== false && b.type === 'peaking' && b.gain < 0 && Math.abs(Math.log2(b.frequency / freq)) < 0.3);
  if (near >= 0) return bands.map((b, i) => (i === near ? { ...b, gain: Math.max(floor, b.gain + step) } : b));
  let n = 1;
  while (bands.some((b) => b.id === `room-${n}`)) n++;
  return [...bands, { id: `room-${n}`, type: 'peaking', frequency: Math.round(freq), gain: step, q: 1.4, active: true }];
}

/** EQ curve in dB, one value per point from bottom to top. Bands on the sides only leave the middle alone, which is what is heard here. */
export function eqCurve(bands, out, sampleRate = 48000) {
  const filters = bands.filter((b) => b.active !== false && b.place !== 'side')
    .flatMap((b) => EQCalculations.bandSections({ ...b, gain: b.gain || 0, q: b.q || 0.71 }, sampleRate));
  for (let i = 0; i < out.length; i++) {
    const f = tToFreq(i / (out.length - 1));
    out[i] = filters.reduce((sum, c) => sum + EQCalculations.getFrequencyResponse(c, f, sampleRate).magnitudeDB, 0);
  }
  return out;
}

/** What an EQ does to each band of the stage, in dB. */
export function bandGains(bands, out = new Float32Array(BANDS), sampleRate) {
  const fine = eqCurve(bands, new Float32Array(2 * BANDS + 1), sampleRate);
  for (let i = 0; i < BANDS; i++) out[i] = fine[2 * i + 1];
  return out;
}

const octaves = (a, b) => Math.abs(Math.log2(a / b));
const isBell = (b) => b.type === 'peaking' && b.active !== false;

/**
 * The filter a hand takes hold of at a frequency: the one already working there, else one that does
 * nothing yet, else a new one. `bands` is the list with it in place.
 */
export function takeHold(bands, freq, most = 20) {
  const nearest = (list) => list.sort((a, b) => octaves(a.frequency, freq) - octaves(b.frequency, freq))[0];
  const working = nearest(bands.filter((b) => isBell(b) && b.gain && octaves(b.frequency, freq) < 0.4));
  if (working) return { id: working.id, bands };
  const idle = nearest(bands.filter((b) => isBell(b) && !b.gain)) || (bands.length >= most ? nearest(bands.filter(isBell)) : null);
  if (idle) return { id: idle.id, bands: bands.map((b) => (b.id === idle.id ? { ...b, frequency: Math.round(freq), gain: 0 } : b)) };
  let n = 1;
  while (bands.some((b) => b.id === `touch-${n}`)) n++;
  return { id: `touch-${n}`, bands: [...bands, { id: `touch-${n}`, type: 'peaking', frequency: Math.round(freq), gain: 0, q: 1, active: true }] };
}
