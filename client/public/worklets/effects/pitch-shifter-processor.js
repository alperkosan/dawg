/**
 * Pitch shifter.
 *
 * pitchAlgorithm 0  Fast    two crossfading delay taps, spliced where the waveforms match (about 21 ms late, no formants)
 *                1  Smooth  phase-locked vocoder, 4096 samples at 48 kHz
 *                2  Punchy  the same with 2048 samples and phases restarted on hits
 *
 * The vocoder moves each spectral peak together with the bins around it (Laroche and Dolson), so
 * partials stay whole instead of falling apart into grains. Left and right share one set of phase
 * rotations, which keeps the stereo image. Formants are moved by reshaping the smoothed spectrum.
 */
import { Selector, finite, secondsBefore } from '../motion.js';
import { gated } from '../idle-gate.js';
const TAU = 2 * Math.PI;
const wrap = (x) => x - TAU * Math.round(x / TAU);

class Vocoder {
  constructor(size, sampleRate, restartOnHits, input) {
    this.size = size;
    this.hop = size / 4;
    this.bins = size / 2 + 1;
    this.restartOnHits = restartOnHits;
    this.blur = Math.max(2, Math.round((100 * size) / sampleRate)); // envelope smoothing, about 100 Hz each side
    const f = () => new Float32Array(this.bins);
    this.window = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((TAU * i) / size));
    this.cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((TAU * i) / size));
    this.sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin((TAU * i) / size));
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    this.x = [f(), f(), f(), f()]; // left re, left im, right re, right im
    this.y = [f(), f(), f(), f()];
    this.mag = f();
    this.lastMag = f();
    this.previous = [f(), f(), f(), f()];
    this.turn = f(); // phase rotation of every bin so far
    this.nextTurn = f();
    this.envelope = f();
    this.sum = new Float64Array(this.bins + 1);
    this.peaks = new Int32Array(this.bins);
    this.input = input;
    this.output = [new Float32Array(size * 2), new Float32Array(size * 2)];
    this.reset();
  }

  reset() {
    this.output.forEach((b) => b.fill(0));
    this.turn.fill(0);
    this.lastMag.fill(0);
    this.previous.forEach((p) => p.fill(0));
    this.running = false;
    this.offset = 0;
  }

  /** Decimation-in-time FFT, in place on this.re / this.im. */
  fft() {
    const { re, im, size, cos, sin } = this;
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let half = 1; half < size; half <<= 1) {
      const step = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const a = start + k;
          const b = a + half;
          const tr = re[b] * cos[w] - im[b] * sin[w];
          const ti = re[b] * sin[w] + im[b] * cos[w];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }

  process(start, outL, outR, ratio, formant) {
    // Rebuild overlap from the shared dry history when switching methods.
    if (!this.running) {
      const end = Math.ceil(start / this.hop) * this.hop;
      for (let back = 3; back > 0; --back) {
        const at = end - back * this.hop;
        if (at > 0) this.frame(at, ratio, formant, start);
      }
      this.running = true;
    }
    const mask = this.size * 2 - 1;
    for (let i = 0; i < outL.length; i++) {
      const now = start + i;
      if (now && now % this.hop === 0) this.frame(now, ratio, formant, now);
      const at = now & mask;
      outL[i] = this.output[0][at];
      outR[i] = this.output[1][at];
      this.output[0][at] = this.output[1][at] = 0;
    }
  }

  // Short frames cannot resolve closely spaced bass harmonics. If both channels
  // repeat accurately, transpose whole cycles together in the same overlap.
  periodicFrame(end, ratio, skip) {
    const { size, hop, input, output, window } = this;
    const mask = input[0].length - 1;
    const stride = size / 128;
    const error = lag => {
      let sum = 0;
      for (let i = end - size / 2; i < end; i += stride) {
        const a = i & mask, b = (i - lag) & mask;
        sum += (input[0][a] - input[0][b]) ** 2 + (input[1][a] - input[1][b]) ** 2;
      }
      return sum;
    };
    let lag = 0, best = Infinity;
    for (let step = stride; step >= 1; step >>= 1) {
      const high = lag ? lag + step : size / 2;
      for (let i = lag ? lag - step : hop; i <= high; i += step) {
        const e = error(i);
        if (e < best) { lag = i; best = e; }
      }
    }
    const a = error(lag - 1), b = error(lag + 1);
    if (best > (a + b) * 0.15 || a + b === 0) return false;
    const period = lag + (a - b) / (2 * (a + b - 2 * best));
    this.offset = (this.offset + (ratio - 1) * hop) % period;
    for (let i = skip; i < size; i++) {
      const p = this.offset + (i - size / 2) * ratio;
      const pos = end - size / 2 + p - period * Math.round(p / period);
      const j = Math.floor(pos);
      const gain = window[i] ** 2 / 1.5;
      for (let c = 0; c < 2; c++) {
        const x = input[c][j & mask];
        output[c][(end + i) & (size * 2 - 1)] += gain * (x + (pos - j) * (input[c][(j + 1) & mask] - x));
      }
    }
    return true;
  }

  /** Shift the frame that ends at ring position `end`; output earlier than `now` is dropped. */
  frame(end, ratio, formant, now) {
    const { size, hop, bins, re, im, mag, lastMag, previous, turn, nextTurn, peaks, x, y } = this;
    const ring = size * 2;
    const half = size / 2;
    // Both channels go through one complex transform. The frame centre is time zero, which keeps
    // each partial's main lobe smooth enough to interpolate between bins.
    for (let i = 0; i < size; i++) {
      const at = (end - size + i) & (this.input[0].length - 1);
      const to = (i + half) & (size - 1);
      re[to] = this.input[0][at] * this.window[i];
      im[to] = this.input[1][at] * this.window[i];
    }
    this.fft();
    let total = 0;
    let rise = 0;
    for (let k = 0; k < bins; k++) {
      const m = (-k) & (size - 1);
      x[0][k] = (re[k] + re[m]) / 2; x[1][k] = (im[k] - im[m]) / 2;
      x[2][k] = (im[k] + im[m]) / 2; x[3][k] = (re[m] - re[k]) / 2;
      mag[k] = Math.sqrt(x[0][k] ** 2 + x[1][k] ** 2 + x[2][k] ** 2 + x[3][k] ** 2);
      total += mag[k];
      if (mag[k] > lastMag[k]) rise += mag[k] - lastMag[k];
      lastMag[k] = mag[k];
    }
    const hit = this.restartOnHits && rise > total * 0.45;

    if (this.restartOnHits && size >= 2048 && !hit && ratio === formant && mag[2] + mag[3] > total * 0.1
      && this.periodicFrame(end, ratio, now - end)) return;

    let count = 0;
    for (let k = 1; k < bins - 1; k++) {
      if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]
        && (k < 2 || mag[k] > mag[k - 2]) && (k > bins - 3 || mag[k] >= mag[k + 2])) peaks[count++] = k;
    }

    y.forEach((b) => b.fill(0));
    let from = 0;
    for (let n = 0; n < count; n++) {
      const p = peaks[n];
      const to = n + 1 < count ? (p + peaks[n + 1] + 1) >> 1 : bins;
      // True frequency of the peak, from how far its phase moved since the last frame
      const c = x[0][p] ** 2 + x[1][p] ** 2 >= x[2][p] ** 2 + x[3][p] ** 2 ? 0 : 1;
      const angle = Math.atan2(x[c * 2 + 1][p], x[c * 2][p]);
      const last = Math.atan2(previous[c * 2 + 1][p], previous[c * 2][p]);
      const omega = (TAU * p) / size + wrap(angle - last - (TAU * p * hop) / size) / hop;
      const spin = hit || ratio === 1 ? 0 : wrap(turn[p] + (ratio - 1) * omega * hop);
      const cs = Math.cos(spin);
      const sn = Math.sin(spin);
      const move = ((ratio - 1) * omega * size) / TAU;
      const whole = Math.floor(move);
      const part = move - whole;
      for (let k = from; k < to; k++) {
        nextTurn[k] = spin;
        const a = k + whole;
        if (a < 0 || a >= bins - 1) continue;
        const lr = x[0][k] * cs - x[1][k] * sn;
        const li = x[0][k] * sn + x[1][k] * cs;
        const rr = x[2][k] * cs - x[3][k] * sn;
        const ri = x[2][k] * sn + x[3][k] * cs;
        y[0][a] += lr * (1 - part); y[1][a] += li * (1 - part);
        y[2][a] += rr * (1 - part); y[3][a] += ri * (1 - part);
        y[0][a + 1] += lr * part; y[1][a + 1] += li * part;
        y[2][a + 1] += rr * part; y[3][a + 1] += ri * part;
      }
      from = to;
    }
    // Only peaks need a phase estimate. Keep the complex bins for the next hop.
    this.previous = x;
    this.x = previous;
    this.turn = nextTurn;
    this.nextTurn = turn;

    if (Math.abs(formant / ratio - 1) > 0.001) this.moveFormants(ratio, formant, count);

    // Back to time: left in the real part, right in the imaginary part (conjugate in, conjugate out)
    for (let k = 0; k < bins; k++) {
      const m = (-k) & (size - 1);
      re[k] = y[0][k] - y[3][k]; im[k] = -(y[1][k] + y[2][k]);
      if (m !== k) { re[m] = y[0][k] + y[3][k]; im[m] = -(y[2][k] - y[1][k]); }
    }
    this.fft();
    const gain = 1.06 / (size * 1.5); // squared Hann windows at a quarter-frame hop add up to 1.5; 1.06 makes up for bin interpolation
    const skip = now - end;
    for (let i = skip; i < size; i++) {
      const at = (end + i) & (ring - 1);
      const s = (i + half) & (size - 1);
      this.output[0][at] += re[s] * this.window[i] * gain;
      this.output[1][at] -= im[s] * this.window[i] * gain;
    }
  }

  /** The shift carried the spectral envelope along by `ratio`; put it at `formant` instead. */
  moveFormants(ratio, formant, count) {
    const { bins, mag, peaks, envelope, sum, blur, y } = this;
    // Envelope: a line over the peaks (dips between harmonics are not formants), then smoothed
    let last = 0;
    let level = count ? mag[peaks[0]] : 0;
    for (let n = 0; n <= count; n++) {
      const p = n < count ? peaks[n] : bins - 1;
      const next = n < count ? mag[p] : mag[bins - 1];
      // Skip ripples: a peak far below the line between its neighbours
      if (n > 0 && n < count - 1 && next < 0.3 * Math.min(level, mag[peaks[n + 1]])) continue;
      for (let k = last; k <= p; k++) envelope[k] = level + ((next - level) * (k - last)) / Math.max(1, p - last);
      last = p;
      level = next;
    }
    for (let k = 0; k < bins; k++) sum[k + 1] = sum[k] + envelope[k];
    for (let k = 0; k < bins; k++) {
      const a = Math.max(0, k - blur);
      const b = Math.min(bins, k + blur + 1);
      envelope[k] = (sum[b] - sum[a]) / (b - a);
    }
    const at = (k) => {
      if (k >= bins - 1) return envelope[bins - 1];
      const i = Math.floor(k);
      return envelope[i] + (envelope[i + 1] - envelope[i]) * (k - i);
    };
    let before = 1e-12;
    let after = 1e-12;
    for (let k = 0; k < bins; k++) {
      const g = Math.min(8, Math.max(0.03, (at(k / formant) + 1e-9) / (at(k / ratio) + 1e-9)));
      for (let c = 0; c < 4; c++) {
        before += y[c][k] ** 2;
        y[c][k] *= g;
        after += y[c][k] ** 2;
      }
    }
    const makeup = Math.min(4, Math.max(0.25, Math.sqrt(before / after)));
    for (let c = 0; c < 4; c++) for (let k = 0; k < bins; k++) y[c][k] *= makeup;
  }
}

/** Between y1 and y2. */
const curve = (y0, y1, y2, y3, t) => y1 + t * (0.5 * (y2 - y0) + t * (y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3 + t * (0.5 * (y3 - y0) + 1.5 * (y1 - y2))));

/** Two delay taps that slide through a short window; each new tap starts where it matches the other one. */
class Splicer {
  constructor(sampleRate, quick = false) {
    this.quick = quick;
    this.span = Math.round(sampleRate * 0.03);
    this.search = Math.round(sampleRate * 0.02);
    this.length = Math.round(sampleRate * 0.012);
    this.size = 1 << Math.ceil(Math.log2((this.span + this.search + this.length) * 2));
    this.buffer = [new Float32Array(this.size), new Float32Array(this.size)];
    // Both sides together, every sixth sample: the piece that is heard, and all pieces it is compared with
    this.points = Math.ceil(this.length / 6);
    this.heard = new Float64Array(this.points);
    this.reach = this.search + 8;
    this.past = new Float64Array(this.reach + 6 * this.points);
    this.scores = new Float64Array(4);
    this.reset();
  }

  reset() {
    this.buffer.forEach((b) => b.fill(0));
    this.write = 0;
    this.phase = [0, 0.5];
    this.offset = [0, 0];
    this.filter = new Float64Array(8);
    this.up = null;
    this.blend = 0;
    this.speed = null;
  }

  delay(tap, up) {
    return 3 + this.offset[tap] + this.span * (up ? 1 - this.phase[tap] : this.phase[tap]);
  }

  /** How well four neighbouring places fit, `apart` samples from one another. */
  compare(lag, apart) {
    const { heard, past, points, scores } = this;
    let a = lag + 1, b = a + apart, c = b + apart, d = c + apart;
    let dotA = 0, dotB = 0, dotC = 0, dotD = 0, powerA = 1e-9, powerB = 1e-9, powerC = 1e-9, powerD = 1e-9;
    for (let i = 0; i < points; i++) {
      const x = heard[i], ya = past[a], yb = past[b], yc = past[c], yd = past[d];
      dotA += x * ya;
      dotB += x * yb;
      dotC += x * yc;
      dotD += x * yd;
      powerA += ya * ya;
      powerB += yb * yb;
      powerC += yc * yc;
      powerD += yd * yd;
      a += 6;
      b += 6;
      c += 6;
      d += 6;
    }
    scores[0] = dotA / Math.sqrt(powerA);
    scores[1] = dotB / Math.sqrt(powerB);
    scores[2] = dotC / Math.sqrt(powerC);
    scores[3] = dotD / Math.sqrt(powerD);
    return scores;
  }

  align(tap, up) {
    const [l, r] = this.buffer;
    const mask = this.size - 1;
    const current = this.delay(1 - tap, up);
    const other = this.write - Math.round(current);
    this.offset[tap] = 0;
    const next = this.delay(tap, up);
    const base = this.write - Math.round(next);
    const { heard, past } = this;
    for (let i = 0, m = 0; i < heard.length; i++, m += 6) heard[i] = l[(other - m) & mask] + r[(other - m) & mask];
    for (let i = 0; i < past.length; i++) past[i] = l[(base + 1 - i) & mask] + r[(base + 1 - i) & mask]; // past[lag + 1 + m]
    let best = 0;
    let top = -Infinity;
    for (let lag = 0; lag < this.search; lag += 16) {
      const scores = this.compare(lag, 4);
      for (let i = 0; i < 4 && lag + 4 * i < this.search; i++) if (scores[i] > top) { top = scores[i]; best = lag + 4 * i; }
    }
    for (const near of [2, -2, 1, -1]) {
      if (best + near < 0) continue;
      const s = this.compare(best + near, 0)[0];
      if (s > top) { top = s; best += near; }
    }
    // Fractional alignment avoids a small systematic tuning error at each splice.
    const around = this.compare(best - 1, 2), left = around[0], right = around[1];
    const bend = 2 * top - left - right;
    const fraction = current - Math.round(current) - next + Math.round(next);
    this.offset[tap] = best + fraction + (bend > 0 ? Math.max(-0.5, Math.min(0.5, (right - left) / (2 * bend))) : 0);
  }

  // Two Butterworth sections before upshifting keep treble below the new Nyquist.
  lowpass(inL, inR, outL, outR, ratio) {
    const g = Math.tan(Math.PI * 0.42 / ratio);
    const state = this.filter;
    for (let j = 0; j < 2; j++) {
      const a = 1 / (1 + g * (g + (j ? 0.765367 : 1.847759)));
      const b = g * a, c = g * b;
      const left = j ? outL : inL, right = j ? outR : inR;
      let s1 = state[j * 2], s2 = state[j * 2 + 1], t1 = state[j * 2 + 4], t2 = state[j * 2 + 5];
      for (let i = 0; i < left.length; i++) {
        const d = left[i] - s2, e = right[i] - t2;
        const v = a * s1 + b * d, w = a * t1 + b * e;
        const y = Math.fround(s2 + b * s1 + c * d), z = Math.fround(t2 + b * t1 + c * e);
        s1 = 2 * v - s1;
        t1 = 2 * w - t1;
        s2 = 2 * y - s2;
        t2 = 2 * z - t2;
        outL[i] = y;
        outR[i] = z;
      }
      state[j * 2] = s1;
      state[j * 2 + 1] = s2;
      state[j * 2 + 4] = t1;
      state[j * 2 + 5] = t2;
    }
  }

  process(inL, inR, outL, outR, ratio) {
    const up = ratio > 1;
    // Reflect the taps in place when the direction changes.
    if (this.up !== null && this.up !== up) {
      for (let i = 0; i < 2; i++) this.phase[i] = 1 - this.phase[i];
    }
    this.up = up;
    if (up || this.blend) this.lowpass(inL, inR, outL, outR, Math.max(1, ratio));
    const target = Math.min(1, Math.max(0, (ratio - 1) * 6));
    const fade = 1 / (sampleRate * 0.006);
    const speed = Math.abs(ratio - 1) / this.span;
    this.speed ??= speed;
    const change = (speed - this.speed) / inL.length;
    const mask = this.size - 1;
    const [bl, br] = this.buffer, { phase, offset, span } = this;
    let { blend, speed: step, write } = this, phase0 = phase[0], phase1 = phase[1];
    // The taps are half a turn apart, so one cosine that turns with them gives both gains
    const turning = this.quick && !change;
    let cos = Math.cos(TAU * (phase0 + step)), sin = Math.sin(TAU * (phase0 + step));
    const c = Math.cos(TAU * step), s = Math.sin(TAU * step);
    for (let i = 0; i < inL.length; i++) {
      blend += Math.max(-fade, Math.min(fade, target - blend));
      bl[write] = inL[i] + blend * (outL[i] - inL[i]);
      br[write] = inR[i] + blend * (outR[i] - inR[i]);
      step += change;
      phase0 += step;
      phase1 += step;
      if (phase0 >= 1) {
        phase[0] = phase0 -= 1;
        phase[1] = phase1;
        this.write = write;
        this.align(0, up);
      }
      if (phase1 >= 1) {
        phase[0] = phase0;
        phase[1] = phase1 -= 1;
        this.write = write;
        this.align(1, up);
      }
      let gain0, gain1;
      if (turning) {
        gain0 = 0.5 - 0.5 * cos;
        gain1 = 1 - gain0;
        const last = cos;
        cos = last * c - sin * s;
        sin = sin * c + last * s;
      } else {
        gain0 = Math.sin(Math.PI * phase0) ** 2;
        gain1 = Math.sin(Math.PI * phase1) ** 2;
      }
      const pos0 = write - (3 + offset[0] + span * (up ? 1 - phase0 : phase0)), pos1 = write - (3 + offset[1] + span * (up ? 1 - phase1 : phase1));
      const a = Math.floor(pos0), b = Math.floor(pos1), t = pos0 - a, u = pos1 - b;
      const a0 = (a - 1) & mask, a1 = a & mask, a2 = (a + 1) & mask, a3 = (a + 2) & mask;
      const b0 = (b - 1) & mask, b1 = b & mask, b2 = (b + 1) & mask, b3 = (b + 2) & mask;
      outL[i] = Math.fround(curve(bl[a0], bl[a1], bl[a2], bl[a3], t) * gain0) + curve(bl[b0], bl[b1], bl[b2], bl[b3], u) * gain1;
      outR[i] = Math.fround(curve(br[a0], br[a1], br[a2], br[a3], t) * gain0) + curve(br[b0], br[b1], br[b2], br[b3], u) * gain1;
      write = (write + 1) & mask;
    }
    phase[0] = phase0;
    phase[1] = phase1;
    this.blend = blend;
    this.speed = step;
    this.write = write;
  }
}

const stereo = n => [new Float32Array(n), new Float32Array(n)];

class PitchShifterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      // 1 after a silence it begins anew, on the grid of the song. 0: as before 31.12.2026
      { name: 'steady', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'timing', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'pitch', defaultValue: 0, minValue: -24, maxValue: 24 }, // semitones
      { name: 'fineTune', defaultValue: 0, minValue: -100, maxValue: 100 }, // cents
      { name: 'formantShift', defaultValue: 0, minValue: -24, maxValue: 24 }, // semitones, on top of where formants land
      { name: 'quality', defaultValue: 1, minValue: 0, maxValue: 2 }, // no longer used; saved projects still send it
      { name: 'pitchAlgorithm', defaultValue: 1, minValue: 0, maxValue: 2 }, // 0 fast, 1 smooth, 2 punchy
      { name: 'formantPreservation', defaultValue: 0, minValue: 0, maxValue: 1 }, // 1 = formants stay when pitch moves
      { name: 'inputGain', defaultValue: 0, minValue: -24, maxValue: 24 }, // dB
      { name: 'outputGain', defaultValue: 0, minValue: -24, maxValue: 24 }, // dB
      { name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1 },
    ];
  }

  constructor(options) {
    super();
    this.method = new Selector(1);
    this.preserve = new Selector();
    this.timing = new Selector(1);
    const scale = sampleRate > 150000 ? 4 : sampleRate > 75000 ? 2 : 1;
    this.size = 4096 * scale;
    this.dry = stereo(this.size * 2);
    this.peaks = new Float32Array(this.size * 2 / 32);
    this.fast = new Splicer(sampleRate, options?.processorOptions?.quick);
    this.engines = [[null, null, null], [null, null, null]];
    // They take 2 ms. Who begins with the fast method gets them when another one is chosen.
    if (options?.processorOptions?.settings?.pitchAlgorithm !== 0) for (const timing of [0, 1]) for (const mode of [1, 2]) this.engine(timing, mode);
    this.start = this.quiet = 0;
    this.before = secondsBefore(options);
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
      if (data.type === 'reset' || data.type === 'flush') {
        this.fast.reset();
        for (const bank of this.engines) for (const engine of bank) engine?.reset();
        this.dry.forEach(x => x.fill(0));
        this.peaks.fill(0);
        this.start = 0;
        this.active = this.old = null;
      }
    };
  }

  slept(seconds) {
    if (this.steady) this.start += Math.round(seconds * sampleRate);
  }

  /** What it still knows of the sound before a silence turns the phases of the next one */
  begin(input) {
    const silent = input.every((x) => x.every((v) => Math.abs(v) < 1e-6));
    if (!silent && this.quiet > 0.25 * sampleRate + 2 * this.size) {
      this.fast.reset();
      for (const bank of this.engines) for (const engine of bank) {
        engine?.reset();
        engine?.nextTurn.fill(0); // a silent frame leaves it as it is, and it is the next one's `turn`
      }
      if (this.active) Object.assign(this.active, { gain: 1, hold: 0 });
    }
    this.quiet = silent ? this.quiet + input[0].length : 0;
  }

  engine(timing, mode) {
    const size = timing ? this.size : 2048;
    return mode ? this.engines[timing][mode] ??= new Vocoder(mode === 1 ? size : size / 2, sampleRate, mode === 2, this.dry) : null;
  }

  // A sudden rise in the delayed dry signal marks where vocoder smear may become audible.
  suppressEcho(voice, left, right) {
    const { peaks, start } = this;
    const mask = peaks.length - 1;
    const reach = voice.delay / 32;
    for (let i = 0; i < left.length; i += 32) {
      const at = Math.floor((start + i - voice.delay) / 32);
      let recent = 0, ahead = 0;
      for (let j = -10; j <= 0; j++) recent = Math.max(recent, peaks[(at + j) & mask]);
      for (let j = 1; j < reach; j++) ahead = Math.max(ahead, peaks[(at + j) & mask]);
      const end = Math.min(i + 32, left.length);
      let gain = 1;
      if (voice.mode && ahead > recent * 4) {
        let peak = 1e-9;
        for (let k = i; k < end; k++) peak = Math.max(peak, Math.abs(left[k]), Math.abs(right[k]));
        gain = Math.min(1, 1.6 * recent / peak);
      }
      // Fast taps move in time. Keep an isolated attack on the fixed head
      // until both taps have passed it, instead of replaying it twice.
      if (!voice.mode) {
        if (recent < ahead * 0.05) voice.hold = sampleRate * 0.032;
        gain = voice.hold > 0 ? 0 : Math.min(1, voice.gain + 0.1);
        voice.hold -= end - i;
      }
      const delta = (gain - voice.gain) / (end - i);
      for (let k = i; k < end; k++) {
        voice.gain += delta;
        if (voice.mode) {
          left[k] *= voice.gain;
          right[k] *= voice.gain;
        } else this.fastMix[k] = voice.gain;
      }
      voice.gain = gain;
    }
  }

  render(voice, out, pitch, formants, wet) {
    const { mode, delay, engine } = voice;
    const [l, r] = out;
    const shifting = Math.abs(pitch) >= 0.01 || (mode && Math.abs(formants) >= 0.01);
    const target = shifting ? 1 : 0;
    voice.on ??= target;
    if (shifting) {
      voice.ratio = 2 ** (pitch / 12);
      voice.formant = 2 ** (formants / 12);
    }
    if (voice.on || shifting) {
      if (mode) {
        engine.process(this.start, l, r, voice.ratio, voice.formant);
      } else {
        if (!this.fastRendered) {
          this.fast.process(this.input[0], this.input[1], this.processed[0], this.processed[1], voice.ratio);
          this.fastRendered = true;
        }
        l.set(this.processed[0]);
        r.set(this.processed[1]);
      }
      if (delay) this.suppressEcho(voice, l, r);
    } else {
      if (engine?.running) engine.reset();
      l.fill(0);
      r.fill(0);
    }

    const mask = this.dry[0].length - 1;
    const step = 1 / (0.015 * sampleRate);
    const separate = !delay || voice.ratio !== 1 ? 1 : 0;
    voice.apart ??= separate;
    const delta = (wet - this.wet) / l.length;
    for (let i = 0; i < l.length; i++) {
      voice.on += Math.max(-step, Math.min(step, target - voice.on));
      voice.apart += Math.max(-step, Math.min(step, separate - voice.apart));
      const mix = (this.wet + delta * (i + 1)) * voice.on * (delay && !mode ? this.fastMix[i] : 1);
      // Formant-only moves stay in phase, so use a linear blend.
      if (mix === 1) continue;
      const at = (this.start + i - delay) & mask;
      if (mix === 0) {
        l[i] = this.dry[0][at];
        r[i] = this.dry[1][at];
        continue;
      }
      const level = 1 + voice.apart * (1 / Math.sqrt(mix * mix + (1 - mix) ** 2) - 1);
      l[i] = (this.dry[0][at] * (1 - mix) + l[i] * mix) * level;
      r[i] = (this.dry[1][at] * (1 - mix) + r[i] * mix) * level;
    }
  }

  process(inputs, outputs, parameters) {
    const [left, right = left] = inputs[0];
    const output = outputs[0];
    if (!output?.length) return true;
    const n = output[0].length;
    if (this.input?.[0].length !== n) {
      this.input = stereo(n);
      this.processed = stereo(n);
      this.fastMix = new Float32Array(n);
      this.current = stereo(n);
      this.previous = stereo(n);
    }
    const read = name => parameters[name][0];
    this.steady = (parameters.steady?.[0] ?? 1) >= 0.5;
    if (this.steady) {
      if (!this.active) this.start = Math.round(this.before * sampleRate);
      this.begin(inputs[0]);
    }
    const pitch = read('pitch') + read('fineTune') / 100;
    const formants = (this.preserve.read(parameters.formantPreservation) ? 0 : pitch) + read('formantShift');
    const mode = this.method.read(parameters.pitchAlgorithm);
    const timing = this.timing.read(parameters.timing);
    const pre = 10 ** (read('inputGain') / 20);
    const post = 10 ** (read('outputGain') / 20);
    const wet = read('wet');
    if (!this.active || (!this.old && (mode !== this.active.mode || timing !== this.active.timing))) {
      const engine = this.engine(timing, mode);
      const delay = timing ? engine?.size ?? Math.round(sampleRate * 0.021) : 0;
      this.old = this.active;
      this.fade = 0;
      this.active = { mode, timing, delay, engine, gain: 1, hold: 0 };
      if (!this.old) {
        this.pre = pre;
        this.post = post;
        this.wet = wet;
      }
    }
    const mask = this.dry[0].length - 1;
    for (let i = 0; i < n; i++) {
      const g = this.pre + (pre - this.pre) * (i + 1) / n;
      const at = (this.start + i) & mask;
      const l = this.dry[0][at] = this.input[0][i] = finite(left[i]) * g;
      const r = this.dry[1][at] = this.input[1][i] = finite(right[i]) * g;
      const bin = at >> 5;
      this.peaks[bin] = Math.max(at % 32 ? this.peaks[bin] : 0, Math.abs(l), Math.abs(r));
    }
    this.fastRendered = false;
    this.render(this.active, this.current, pitch, formants, wet);
    if (this.old) this.render(this.old, this.previous, pitch, formants, wet);
    if (!this.fastRendered) {
      this.fast.blend = 0;
      this.fast.speed = null;
      for (let i = 0; i < n; i++) {
        this.fast.buffer[0][this.fast.write] = this.input[0][i];
        this.fast.buffer[1][this.fast.write] = this.input[1][i];
        this.fast.write = (this.fast.write + 1) & (this.fast.size - 1);
      }
    }
    for (let i = 0; i < n; i++) {
      const g = this.post + (post - this.post) * (i + 1) / n;
      if (this.old) this.fade = Math.min(1, this.fade + 1 / (0.02 * sampleRate));
      for (let c = 0; c < output.length; c++) {
        const y = this.current[c][i];
        output[c][i] = this.bypassed ? finite(inputs[0][c]?.[i] ?? left[i])
          : g * (this.old ? y * this.fade + this.previous[c][i] * (1 - this.fade) : y);
      }
    }
    if (this.old && this.fade === 1) {
      this.old.engine?.reset();
      this.old = null;
    }
    this.start += n;
    this.pre = pre;
    this.post = post;
    this.wet = wet;
    return true;
  }
}

registerProcessor('pitch-shifter-processor', gated(PitchShifterProcessor));
