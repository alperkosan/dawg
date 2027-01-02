/** What the EQ screen reads from a spectrum: notes, peaks, levels per column. */
import { xFreq } from '../kit/draw';
import { clamp } from '../kit/units';

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** The nearest note to a frequency, with cents when it is off: "G3 +12" */
export function noteName(hz) {
  const midi = 69 + 12 * Math.log2(hz / 440);
  const n = Math.round(midi);
  const cents = Math.round((midi - n) * 100);
  const name = `${NOTES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
  return Math.abs(cents) >= 3 ? `${name} ${cents > 0 ? '+' : '-'}${Math.abs(cents)}` : name;
}

const hzText = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`);

/** "196 Hz  G3 +12" */
export const pitchText = (hz) => `${hzText(hz)}  ${noteName(hz)}`;

/** Level in dB per 2 px column, read from FFT bins the way D.spectrum reads them. */
export function columns(bins, binHz, w, out) {
  const n = Math.min(out.length, Math.floor(w / 2) + 1);
  for (let c = 0; c < n; c++) {
    const x = c * 2;
    const lo = Math.max(1, Math.floor(xFreq(x, w) / binHz));
    const hi = Math.min(bins.length - 1, Math.max(lo, Math.floor(xFreq(x + 2, w) / binHz)));
    let max = -200;
    if (hi === lo) {
      const at = Math.max(0, xFreq(x, w) / binHz);
      const i = Math.min(bins.length - 2, Math.floor(at));
      max = bins[i] + (bins[i + 1] - bins[i]) * (at - i);
    } else for (let i = lo; i <= hi; i++) if (bins[i] > max) max = bins[i];
    out[c] = Number.isFinite(max) ? Math.max(-200, max) : -200;
  }
  return n;
}

/**
 * The strongest real peaks of a spectrum: local maxima as wide as a tone is in the analyser's window, at least
 * 10 dB above the mean power from a sixth to half an octave away on both sides, loudest first, a quarter octave
 * apart at least and none more than 30 dB under the loudest. `sums` is scratch space.
 */
export function findPeaks(bins, binHz, most = 5, sums = new Float64Array(bins.length + 1)) {
  const n = bins.length;
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + (Number.isFinite(bins[i]) ? 10 ** (Math.max(-160, bins[i]) / 10) : 0);
  const mean = (a, b) => 10 * Math.log10((sums[b + 1] - sums[a]) / (b - a + 1) + 1e-30);
  const found = [];
  const lo = Math.max(3, Math.ceil(25 / binHz));
  const hi = Math.min(n - 3, Math.floor(18000 / binHz));
  for (let i = lo; i <= hi; i++) {
    const v = bins[i];
    if (!(v > -85 && v > bins[i - 1] && v >= bins[i + 1] && v > bins[i - 2] && v >= bins[i + 2])) continue;
    if (Math.min(bins[i - 1], bins[i + 1]) < v - 10) continue; // a lone bin is noise
    const a1 = Math.max(0, Math.floor(i * 2 ** -0.5)), a2 = Math.max(a1, Math.min(i - 3, Math.floor(i * 2 ** (-1 / 6))));
    const b2 = Math.min(n - 1, Math.ceil(i * 2 ** 0.5)), b1 = Math.min(b2, Math.max(i + 3, Math.ceil(i * 2 ** (1 / 6))));
    if (v - Math.max(mean(a1, a2), mean(b1, b2)) < 10) continue;
    // Between bins: the top of a parabola through the three
    const l = bins[i - 1], r = bins[i + 1], bend = l - 2 * v + r;
    const shift = bend < 0 ? clamp((0.5 * (l - r)) / bend, -0.5, 0.5) : 0;
    found.push({ f: (i + shift) * binHz, db: v });
  }
  found.sort((a, b) => b.db - a.db);
  const picked = [];
  for (const p of found) {
    if (picked.length >= most || p.db < found[0].db - 30) break;
    if (picked.every((q) => Math.abs(Math.log2(p.f / q.f)) > 0.25)) picked.push(p);
  }
  return picked;
}
