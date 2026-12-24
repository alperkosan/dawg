/**
 * What the stage hears: spectra in musical bands, where a channel lives, and who covers whom.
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

export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Channels that hide each other: loud in the same band, at the same moment, in the same place.
 * @param sounds [{ id, pan, mean }] average power per band
 * @param shared Map(pairKey -> average of the weaker of the two, band by band)
 * @param time Map(pairKey -> 0..1, how much of the time both sound); a single crash over a hit is no clash
 */
export function findClashes(sounds, shared, { time, limit = 3, threshold = 0.25 } = {}) {
  const mix = new Float32Array(BANDS);
  sounds.forEach((s) => { for (let i = 0; i < BANDS; i++) mix[i] += s.mean[i] * TILT[i]; });
  const top = Math.max(...mix);
  if (!(top > 0)) return [];

  const found = [];
  for (let a = 0; a < sounds.length; a++) {
    for (let b = a + 1; b < sounds.length; b++) {
      const both = shared.get(pairKey(sounds[a].id, sounds[b].id));
      const near = 1 - Math.abs(sounds[a].pan - sounds[b].pan) / 0.7;
      const often = time ? Math.min(1, (time.get(pairKey(sounds[a].id, sounds[b].id)) || 0) / 0.4) : 1;
      if (!both || near <= 0 || often <= 0) continue;
      let best = null;
      for (let i = 1; i < BANDS - 1; i++) {
        let together = 0;
        let louder = 0;
        let weight = 0;
        for (let k = i - 1; k <= i + 1; k++) {
          together += both[k];
          const stronger = Math.max(sounds[a].mean[k], sounds[b].mean[k]);
          louder += stronger;
          weight += (stronger * TILT[k]) / 3;
        }
        if (!(louder > 0)) continue;
        // A quarrel 18 dB under the loudest band of the song bothers nobody
        const matters = Math.max(0, Math.min(1, 1 + (10 * Math.log10(weight / top + 1e-12)) / 18));
        const score = Math.sqrt(Math.min(1, together / louder)) * matters * near * often;
        if (!best || score > best.score) best = { score, band: i };
      }
      if (best && best.score >= threshold) {
        found.push({ key: pairKey(sounds[a].id, sounds[b].id), a: sounds[a].id, b: sounds[b].id, score: best.score, freq: bandFreq(best.band), band: best.band });
      }
    }
  }
  return found.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** The one that can spare the band: the smaller part of its own sound sits there. */
export function whoYields(clash, soundA, soundB) {
  const share = (s) => {
    let here = 0;
    let all = 0;
    for (let i = 0; i < BANDS; i++) {
      const w = s.mean[i] * TILT[i];
      all += w;
      if (Math.abs(i - clash.band) <= 1) here += w;
    }
    return all > 0 ? here / all : 0;
  };
  return share(soundA) <= share(soundB) ? soundA.id : soundB.id;
}

/** A gentle dip at a frequency; asking again deepens the same dip instead of stacking filters. */
export function withDip(bands, freq, { step = -3, floor = -9 } = {}) {
  const near = bands.findIndex((b) => b.active !== false && b.type === 'peaking' && b.gain < 0 && Math.abs(Math.log2(b.frequency / freq)) < 0.3);
  if (near >= 0) return bands.map((b, i) => (i === near ? { ...b, gain: Math.max(floor, b.gain + step) } : b));
  let n = 1;
  while (bands.some((b) => b.id === `room-${n}`)) n++;
  return [...bands, { id: `room-${n}`, type: 'peaking', frequency: Math.round(freq), gain: step, q: 1.4, active: true }];
}

/** EQ curve in dB, one value per point from bottom to top. */
export function eqCurve(bands, out, sampleRate = 48000) {
  const filters = bands.filter((b) => b.active !== false)
    .map((b) => EQCalculations.calculateBiquadCoefficients(b.type, b.frequency, b.gain || 0, b.q || 0.71, sampleRate));
  for (let i = 0; i < out.length; i++) {
    const f = tToFreq(i / (out.length - 1));
    out[i] = filters.reduce((sum, c) => sum + EQCalculations.getFrequencyResponse(c, f, sampleRate).magnitudeDB, 0);
  }
  return out;
}
