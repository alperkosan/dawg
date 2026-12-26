/**
 * Oversampling for waveshapers, one instance per channel:
 *
 *   const high = os.up(block);                 // block.length * factor samples, reused buffer
 *   for (...) high[i] = shape(high[i]);
 *   os.down(target);                           // back to block.length samples
 *
 * Cascaded linear-phase half-band filters: flat to 18 kHz at 44.1 kHz, about 70 dB of rejection.
 * The delay is a whole number of samples: oversamplingLatency(factor). Delay the dry signal by as much.
 * EffectFactory.getLatencySamples() reports the same numbers.
 */
const LATENCY = { 1: 0, 2: 31, 4: 35, 8: 37 };

export const oversamplingFactor = (value) => (value >= 8 ? 8 : value >= 4 ? 4 : value >= 2 ? 2 : 1);
export const oversamplingLatency = (value) => LATENCY[oversamplingFactor(value)];

// taps (4k - 1), and samples of extra delay at the lower rate that make the stage's delay whole at the input rate
const STAGES = [{ taps: 63, pad: 0 }, { taps: 15, pad: 1 }, { taps: 11, pad: 3 }];
const BETA = 6.76; // Kaiser window, 70 dB

function bessel(x) {
  let sum = 1, term = 1;
  for (let k = 1; k < 30; k++) { term *= (x / (2 * k)) ** 2; sum += term; }
  return sum;
}

/** Every second tap of a half-band filter; the ones between are 0, apart from the middle one, which is 0.5. */
function halfBand(taps) {
  const centre = (taps - 1) / 2;
  const side = [];
  for (let i = 0; i < taps; i += 2) {
    const t = i - centre;
    const window = bessel(BETA * Math.sqrt(1 - (t / (centre + 1)) ** 2)) / bessel(BETA);
    side.push((Math.sin((Math.PI * t) / 2) / (Math.PI * t)) * window);
  }
  const sum = side.reduce((a, b) => a + b, 0);
  return Float64Array.from(side, (h) => (h * 0.5) / sum); // exact unity at 0 Hz
}

class Stage {
  constructor({ taps, pad }, frames) {
    this.h = halfBand(taps);
    this.n = this.h.length;           // taps on the filtered phase
    this.mid = (taps - 3) / 4;        // delay of the untouched phase, in low-rate samples
    this.pad = pad;
    this.high = new Float32Array(frames * 2);
    // History in front of the block, so the inner loops need no wrapping
    this.x = new Float64Array(this.n + frames);
    this.even = new Float64Array(this.n + frames);
    this.odd = new Float64Array(this.n + frames);
    this.late = new Float64Array(pad);
    this.sums = new Float64Array(frames);
  }

  up(input, frames) {
    const { h, n, mid, x, high } = this;
    x.copyWithin(0, frames, frames + n);
    for (let i = 0; i < frames; i++) x[n + i] = input[i];
    const half = n >> 1;
    let i = 0;
    // Four samples side by side: the same sums, but the processor need not wait for one to finish before the next
    for (; i + 4 <= frames; i += 4) {
      const at = n + i;
      let a = 0, b = 0, c = 0, d = 0;
      // Of the values under the two arms of the filter only one each is new per tap
      let p0 = x[at], p1 = x[at + 1], p2 = x[at + 2], p3 = x[at + 3], q0 = x[i + 1], q1 = x[i + 2], q2 = x[i + 3], q3 = x[i + 4];
      for (let k = 0; k < half; k++) {
        const g = h[k];
        a += g * (p0 + q0);
        b += g * (p1 + q1);
        c += g * (p2 + q2);
        d += g * (p3 + q3);
        p3 = p2; p2 = p1; p1 = p0; p0 = x[at - 1 - k];
        q0 = q1; q1 = q2; q2 = q3; q3 = x[i + 5 + k];
      }
      high[2 * i] = 2 * a;
      high[2 * i + 1] = x[at - mid];
      high[2 * i + 2] = 2 * b;
      high[2 * i + 3] = x[at + 1 - mid];
      high[2 * i + 4] = 2 * c;
      high[2 * i + 5] = x[at + 2 - mid];
      high[2 * i + 6] = 2 * d;
      high[2 * i + 7] = x[at + 3 - mid];
    }
    for (; i < frames; i++) {
      const at = n + i;
      let sum = 0;
      for (let k = 0; k < half; k++) sum += h[k] * (x[at - k] + x[at - n + 1 + k]);
      high[2 * i] = 2 * sum;
      high[2 * i + 1] = x[at - mid];
    }
    return high;
  }

  down(output, frames) {
    const { h, n, mid, even, odd, high, pad, late, sums } = this;
    even.copyWithin(0, frames, frames + n);
    odd.copyWithin(0, frames, frames + n);
    for (let i = 0; i < frames; i++) { even[n + i] = high[2 * i]; odd[n + i] = high[2 * i + 1]; }
    const half = n >> 1;
    let i = 0;
    for (; i + 4 <= frames; i += 4) {
      const at = n + i;
      let a = 0, b = 0, c = 0, d = 0;
      let p0 = even[at], p1 = even[at + 1], p2 = even[at + 2], p3 = even[at + 3], q0 = even[i + 1], q1 = even[i + 2], q2 = even[i + 3], q3 = even[i + 4];
      for (let k = 0; k < half; k++) {
        const g = h[k];
        a += g * (p0 + q0);
        b += g * (p1 + q1);
        c += g * (p2 + q2);
        d += g * (p3 + q3);
        p3 = p2; p2 = p1; p1 = p0; p0 = even[at - 1 - k];
        q0 = q1; q1 = q2; q2 = q3; q3 = even[i + 5 + k];
      }
      sums[i] = a + 0.5 * odd[at - mid - 1];
      sums[i + 1] = b + 0.5 * odd[at - mid];
      sums[i + 2] = c + 0.5 * odd[at - mid + 1];
      sums[i + 3] = d + 0.5 * odd[at - mid + 2];
    }
    for (; i < frames; i++) {
      const at = n + i;
      let sum = 0;
      for (let k = 0; k < half; k++) sum += h[k] * (even[at - k] + even[at - n + 1 + k]);
      sums[i] = sum + 0.5 * odd[at - mid - 1];
    }
    // The last `pad` samples come out with the next block
    for (let j = 0; j < pad; j++) output[j] = late[j];
    for (let j = pad; j < frames; j++) output[j] = sums[j - pad];
    for (let j = 0; j < pad; j++) late[j] = sums[frames - pad + j];
  }

  reset() {
    for (const buffer of [this.high, this.x, this.even, this.odd, this.late]) buffer.fill(0);
  }
}

export class Oversampler {
  constructor(factor = 2, frames = 128) {
    this.factor = oversamplingFactor(factor);
    this.latency = LATENCY[this.factor];
    this.frames = frames;
    this.stages = [];
    for (let rate = 1, i = 0; rate < this.factor; rate *= 2, i++) this.stages.push(new Stage(STAGES[i], frames * rate));
    this.plain = new Float32Array(frames);
  }

  up(input) {
    if (!this.stages.length) { this.plain.set(input); return this.plain; }
    let signal = input;
    for (let i = 0; i < this.stages.length; i++) signal = this.stages[i].up(signal, this.frames << i);
    return signal;
  }

  down(output) {
    if (!this.stages.length) { output.set(this.plain); return; }
    for (let i = this.stages.length - 1; i >= 0; i--) this.stages[i].down(i ? this.stages[i - 1].high : output, this.frames << i);
  }

  reset() { this.stages.forEach((stage) => stage.reset()); }
}

/** A whole-sample delay for the dry signal, block by block. */
export class BlockDelay {
  constructor(samples, frames = 128) {
    this.samples = samples;
    this.line = new Float32Array(samples + frames);
  }

  /** Writes the block and returns a view of the same length, `samples` old. Valid until the next call. */
  push(block) {
    const { line, samples } = this;
    line.copyWithin(0, block.length, block.length + samples);
    line.set(block, samples);
    return line;
  }

  reset() { this.line.fill(0); }
}
