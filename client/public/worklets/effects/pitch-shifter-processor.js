/**
 * Pitch shifter.
 *
 * pitchAlgorithm 0  Fast    two crossfading delay taps, spliced where the waveforms match (about 20 ms late, no formants)
 *                1  Smooth  phase-locked vocoder, 2048-point frames (43 ms late at 48 kHz)
 *                2  Punchy  the same with 1024-point frames and phases restarted on hits (21 ms late)
 *
 * The vocoder moves each spectral peak together with the bins around it (Laroche and Dolson), so
 * partials stay whole instead of falling apart into grains. Left and right share one set of phase
 * rotations, which keeps the stereo image. Formants are moved by reshaping the smoothed spectrum.
 */
import { gated } from '../idle-gate.js';
const TAU = 2 * Math.PI;
const wrap = (x) => x - TAU * Math.round(x / TAU);

class Vocoder {
  constructor(size, sampleRate, restartOnHits) {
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
    this.phase = [f(), f()];
    this.turn = f(); // phase rotation of every bin so far
    this.nextTurn = f();
    this.envelope = f();
    this.sum = new Float64Array(this.bins + 1);
    this.peaks = new Int32Array(this.bins);
    this.input = [new Float32Array(size * 2), new Float32Array(size * 2)];
    this.output = [new Float32Array(size * 2), new Float32Array(size * 2)];
    this.reset();
  }

  reset() {
    this.input.forEach((b) => b.fill(0));
    this.stop();
    this.now = 0; // position in the rings; both are two frames long
  }

  /** Forget the output; the input ring keeps running so that switching on has material to start from. */
  stop() {
    this.output.forEach((b) => b.fill(0));
    this.turn.fill(0);
    this.lastMag.fill(0);
    this.phase.forEach((p) => p.fill(0));
    this.running = false;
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

  process(inL, inR, outL, outR, ratio, formant) {
    const ring = this.size * 2;
    if (!this.running) {
      // Fill the overlap from what was already heard, so there is no hole when the shift starts
      for (let back = 3; back > 0; back--) {
        const end = (this.now - (this.now % this.hop) - (back - 1) * this.hop + ring) % ring;
        this.frame(end, ratio, formant, this.now);
      }
      this.running = true;
    }
    for (let i = 0; i < inL.length; i++) {
      const at = this.now;
      this.input[0][at] = inL[i];
      this.input[1][at] = inR[i];
      outL[i] = this.output[0][at];
      outR[i] = this.output[1][at];
      this.output[0][at] = 0;
      this.output[1][at] = 0;
      this.now = (at + 1) % ring;
      if (this.now % this.hop === 0) this.frame(this.now, ratio, formant, this.now);
    }
  }

  /** Keep the input ring current while nothing is being shifted. */
  listen(inL, inR) {
    if (this.running) this.stop();
    for (let i = 0; i < inL.length; i++) {
      this.input[0][this.now] = inL[i];
      this.input[1][this.now] = inR[i];
      this.now = (this.now + 1) % (this.size * 2);
    }
  }

  /** Shift the frame that ends at ring position `end`; output earlier than `now` is dropped. */
  frame(end, ratio, formant, now) {
    const { size, hop, bins, re, im, mag, lastMag, phase, turn, nextTurn, peaks, x, y } = this;
    const ring = size * 2;
    const half = size / 2;
    // Both channels go through one complex transform. The frame centre is time zero, which keeps
    // each partial's main lobe smooth enough to interpolate between bins.
    for (let i = 0; i < size; i++) {
      const at = (end - size + i + ring * 2) % ring;
      const to = (i + half) % size;
      re[to] = this.input[0][at] * this.window[i];
      im[to] = this.input[1][at] * this.window[i];
    }
    this.fft();
    let total = 0;
    let rise = 0;
    for (let k = 0; k < bins; k++) {
      const m = (size - k) % size;
      x[0][k] = (re[k] + re[m]) / 2; x[1][k] = (im[k] - im[m]) / 2;
      x[2][k] = (im[k] + im[m]) / 2; x[3][k] = (re[m] - re[k]) / 2;
      mag[k] = Math.sqrt(x[0][k] ** 2 + x[1][k] ** 2 + x[2][k] ** 2 + x[3][k] ** 2);
      total += mag[k];
      if (mag[k] > lastMag[k]) rise += mag[k] - lastMag[k];
      lastMag[k] = mag[k];
    }
    const hit = this.restartOnHits && rise > total * 0.45;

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
      const omega = (TAU * p) / size + wrap(angle - phase[c][p] - (TAU * p * hop) / size) / hop;
      const spin = hit ? 0 : wrap(turn[p] + (ratio - 1) * omega * hop);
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
    for (let k = 0; k < bins; k++) {
      phase[0][k] = Math.atan2(x[1][k], x[0][k]);
      phase[1][k] = Math.atan2(x[3][k], x[2][k]);
    }
    this.turn = nextTurn;
    this.nextTurn = turn;

    if (Math.abs(formant / ratio - 1) > 0.001) this.moveFormants(ratio, formant, count);

    // Back to time: left in the real part, right in the imaginary part (conjugate in, conjugate out)
    for (let k = 0; k < bins; k++) {
      const m = (size - k) % size;
      re[k] = y[0][k] - y[3][k]; im[k] = -(y[1][k] + y[2][k]);
      if (m !== k) { re[m] = y[0][k] + y[3][k]; im[m] = -(y[2][k] - y[1][k]); }
    }
    this.fft();
    const gain = 1.06 / (size * 1.5); // squared Hann windows at a quarter-frame hop add up to 1.5; 1.06 makes up for bin interpolation
    const skip = (now - end + ring) % ring;
    for (let i = skip; i < size; i++) {
      const at = (end + i) % ring;
      const s = (i + half) % size;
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

/** Two delay taps that slide through a short window; each new tap starts where it matches the other one. */
class Splicer {
  constructor(sampleRate) {
    this.span = Math.round(sampleRate * 0.03);
    this.search = Math.round(sampleRate * 0.02);
    this.length = Math.round(sampleRate * 0.012);
    this.size = 1 << Math.ceil(Math.log2((this.span + this.search + this.length) * 2));
    this.buffer = [new Float32Array(this.size), new Float32Array(this.size)];
    this.reset();
  }

  reset() {
    this.buffer.forEach((b) => b.fill(0));
    this.write = 0;
    this.phase = [0, 0.5];
    this.offset = [0, 0];
  }

  listen(inL, inR) {
    for (let i = 0; i < inL.length; i++) {
      this.buffer[0][this.write] = inL[i];
      this.buffer[1][this.write] = inR[i];
      this.write = (this.write + 1) & (this.size - 1);
    }
  }

  delay(tap, up) {
    return 3 + this.offset[tap] + this.span * (up ? 1 - this.phase[tap] : this.phase[tap]);
  }

  align(tap, up) {
    const [l, r] = this.buffer;
    const mask = this.size - 1;
    const other = this.write - Math.round(this.delay(1 - tap, up));
    this.offset[tap] = 0;
    const base = this.write - Math.round(this.delay(tap, up));
    const score = (lag) => {
      let dot = 0;
      let energy = 1e-9;
      for (let m = 0; m < this.length; m += 6) {
        const a = l[(other - m) & mask] + r[(other - m) & mask];
        const b = l[(base - lag - m) & mask] + r[(base - lag - m) & mask];
        dot += a * b;
        energy += b * b;
      }
      return dot / Math.sqrt(energy);
    };
    let best = 0;
    let top = -Infinity;
    const tryLag = (lag) => { const s = score(lag); if (s > top) { top = s; best = lag; } };
    for (let lag = 0; lag < this.search; lag += 4) tryLag(lag);
    for (const near of [2, -2, 1, -1]) if (best + near >= 0) tryLag(best + near);
    this.offset[tap] = best;
  }

  process(inL, inR, outL, outR, ratio) {
    const up = ratio > 1;
    const step = Math.abs(ratio - 1) / this.span;
    const mask = this.size - 1;
    const [bl, br] = this.buffer;
    for (let i = 0; i < inL.length; i++) {
      bl[this.write] = inL[i];
      br[this.write] = inR[i];
      outL[i] = 0;
      outR[i] = 0;
      for (let tap = 0; tap < 2; tap++) {
        this.phase[tap] += step;
        if (this.phase[tap] >= 1) {
          this.phase[tap] -= 1;
          this.align(tap, up);
        }
        const gain = Math.sin(Math.PI * this.phase[tap]) ** 2;
        const pos = this.write - this.delay(tap, up);
        const a = Math.floor(pos);
        const t = pos - a;
        for (let c = 0; c < 2; c++) {
          const b = c ? br : bl;
          const y0 = b[(a - 1) & mask];
          const y1 = b[a & mask];
          const y2 = b[(a + 1) & mask];
          const y3 = b[(a + 2) & mask];
          const s = y1 + t * (0.5 * (y2 - y0) + t * (y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3 + t * (0.5 * (y3 - y0) + 1.5 * (y1 - y2))));
          (c ? outR : outL)[i] += s * gain;
        }
      }
      this.write = (this.write + 1) & mask;
    }
  }
}

class PitchShifterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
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

  constructor() {
    super();
    this.bypassed = false;
    this.engines = [new Splicer(sampleRate), new Vocoder(2048, sampleRate, false), new Vocoder(1024, sampleRate, true)];
    this.in = [new Float32Array(128), new Float32Array(128)];
    this.out = [new Float32Array(128), new Float32Array(128)];
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
      else if (data.type === 'reset' || data.type === 'flush') this.engines.forEach((e) => e.reset());
    };
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output?.length) return true;
    if (!input?.length || this.bypassed) {
      output.forEach((channel, c) => (input?.[c] ? channel.set(input[c]) : channel.fill(0)));
      return true;
    }

    const read = (name) => parameters[name][0];
    const total = read('pitch') + read('fineTune') / 100;
    const mode = Math.min(2, Math.max(0, Math.floor(read('pitchAlgorithm'))));
    const kept = read('formantPreservation') > 0.5;
    const formants = (kept ? 0 : total) + read('formantShift');
    const pre = Math.pow(10, read('inputGain') / 20);
    const post = Math.pow(10, read('outputGain') / 20);
    const wet = read('wet');
    const shifting = Math.abs(total) >= 0.01 || (mode > 0 && Math.abs(formants) >= 0.01);

    const frames = output[0].length;
    if (this.in[0].length !== frames) {
      this.in = [new Float32Array(frames), new Float32Array(frames)];
      this.out = [new Float32Array(frames), new Float32Array(frames)];
    }
    const [inL, inR] = this.in;
    const [outL, outR] = this.out;
    const right = input[1] || input[0];
    for (let i = 0; i < frames; i++) {
      inL[i] = input[0][i] * pre;
      inR[i] = right[i] * pre;
    }

    this.engines.forEach((engine, m) => {
      if (shifting && m === mode) engine.process(inL, inR, outL, outR, Math.pow(2, total / 12), Math.pow(2, formants / 12));
      else engine.listen(inL, inR);
    });

    // The shifted voice does not line up with the dry one, so a plain crossfade would lose up to 3 dB
    const level = shifting ? post / Math.hypot(1 - wet, wet) : post;
    for (let c = 0; c < output.length; c++) {
      const dry = c ? inR : inL;
      const shifted = shifting ? (c ? outR : outL) : dry;
      for (let i = 0; i < frames; i++) output[c][i] = (dry[i] * (1 - wet) + shifted[i] * wet) * level;
    }
    return true;
  }
}

registerProcessor('pitch-shifter-processor', gated(PitchShifterProcessor));
