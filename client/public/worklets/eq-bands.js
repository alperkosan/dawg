/**
 * What one band of the equaliser is made of: the biquads that carry it, shared by the processor and by
 * everything that draws or predicts an EQ (EQCalculations, the plugin window, the mixer stage).
 *
 * Band fields that came later, all optional; left out they mean what a band did before them:
 *   slope  12 | 24 | 48 dB/oct, for low and high cuts only (12)
 *   place  'stereo' | 'mid' | 'side' (stereo)
 */
import { matchedEQ } from './matched-eq.js';

const isCut = (type) => type === 'lowpass' || type === 'highpass';

/** 12, 24 or 48; anything else, and every band that is not a cut, is 12. */
export const slopeOf = (band) => (isCut(band?.type) && (band.slope === 24 || band.slope === 48) ? band.slope : 12);

/** 'stereo', 'mid' or 'side' */
export const placeOf = (band) => (band?.place === 'mid' || band?.place === 'side' ? band.place : 'stereo');

// Butterworth sections of order n, gentlest first: Q_k = 1 / (2 cos((2k - 1) pi / 2n))
const butterworth = (n) => Array.from({ length: n / 2 }, (_, k) => 1 / (2 * Math.cos(((2 * k + 1) * Math.PI) / (2 * n))));
const ORDERS = { 24: butterworth(4), 48: butterworth(8) };
/** The q at which a steep cut is exactly Butterworth */
export const FLAT_Q = 0.71;

/** How many biquads a band needs */
export const sectionCount = (band) => slopeOf(band) / 12;

/**
 * Biquad coefficients of one band, in the order the sound passes them. A steeper cut is a cascade of matched
 * second-order cuts with Butterworth damping; `q` scales the last, most resonant one, so q 0.71 is Butterworth
 * at every slope and higher q gives the same kind of peak at the corner as a 12 dB cut.
 */
export function bandSections(band, sampleRate, reduction = 0) {
  const slope = slopeOf(band);
  if (slope === 12) return [matchedEQ(band.type, band.frequency, band.gain, band.q, sampleRate, reduction)];
  const qs = ORDERS[slope];
  return qs.map((q, i) => matchedEQ(band.type, band.frequency, 0, i === qs.length - 1 ? (q * band.q) / FLAT_Q : q, sampleRate));
}

/** Level a cut passes at its own frequency for a q (linear), and back: where its handle sits on the screen. */
export const cutPeak = (q, slope = 12) => (slope === 12 ? q : (q * Math.SQRT1_2) / FLAT_Q);
export const cutQ = (peak, slope = 12) => (slope === 12 ? peak : (peak * FLAT_Q) / Math.SQRT1_2);

// A constant-peak band-pass
function bandPass(frequency, q, sampleRate) {
  const w = (2 * Math.PI * Math.max(20, Math.min(frequency, sampleRate * 0.45))) / sampleRate;
  const alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
  return { b0: alpha / a0, b1: 0, b2: -alpha / a0, a1: (-2 * Math.cos(w)) / a0, a2: (1 - alpha) / a0 };
}

/**
 * What "Hear band" lets through: the range the band works on. Around a bell or a notch, below a low shelf
 * or a low cut, above a high shelf or a high cut.
 */
export function listenSections(band, sampleRate) {
  const f = Math.max(20, Math.min(20000, band.frequency || 1000));
  if (band.type === 'peaking' || band.type === 'notch') {
    const q = Math.max(0.7, Math.min(18, band.q || 1));
    return [bandPass(f, q, sampleRate), bandPass(f, q, sampleRate)];
  }
  const below = band.type === 'lowshelf' || band.type === 'highpass';
  return bandSections({ type: below ? 'lowpass' : 'highpass', frequency: f, gain: 0, q: FLAT_Q, slope: 24 }, sampleRate);
}
