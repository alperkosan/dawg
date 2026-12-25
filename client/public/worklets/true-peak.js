// Peak in [n - 64, n - 63) on a 16x grid. Keep in sync with EffectFactory.
export const PEAK_DELAY = 64;
export const peakLookahead = rate => PEAK_DELAY + Math.ceil(rate * 0.0015);

const taps = 128;
const phases = 16;
const inner = 4;

// Blackman-windowed sinc. Outside the centre eight taps, factor out sin(pi * phase).
// The remaining slowly varying tails share three FIRs (quadratic interpolation
// about the midpoint). Symmetric phases use the same sums and opposite differences.
function sinc(x) {
  const a = Math.PI * x;
  return Math.sin(a) / a * (0.42 + 0.5 * Math.cos(a / 64) + 0.08 * Math.cos(a / 32));
}
const even = new Float64Array(64), odd = new Float64Array(64), curve = new Float64Array(64);
const step = 0.375;
for (let k = inner; k < 64; k++) {
  const mid = sinc(k + 0.5);
  const a = sinc(k + 0.5 - step) / Math.cos(Math.PI * step);
  const b = sinc(k + 0.5 + step) / Math.cos(Math.PI * step);
  even[k] = mid;
  odd[k] = (b - a) / (2 * step);
  curve[k] = (a + b - 2 * mid) / (2 * step * step);
}

let bound = 1;
const bank = Array.from({ length: phases / 2 }, (_, i) => {
  const t = (i + 1) / phases, d = t - 0.5, scale = Math.sin(Math.PI * t);
  const h = Float64Array.from({ length: 2 * inner }, (_, k) => sinc(k - inner + 1 - t));
  let norm = h.reduce((sum, v) => sum + Math.abs(v), 0);
  for (let k = inner; k < 64; k++) {
    const a = even[k] + d * d * curve[k], b = d * odd[k];
    norm += scale * (Math.abs(a + b) + Math.abs(a - b));
  }
  bound = Math.max(bound, norm);
  return { h, d, scale };
});

export class TruePeak {
  constructor() {
    this.x = new Float64Array(2 * taps);
    this.reset();
  }

  reset() {
    this.x.fill(0);
    this.pos = this.last = this.max = 0;
  }

  push(sample, threshold = 0) {
    const x = this.x, pos = this.pos;
    x[pos] = x[pos + taps] = sample;
    this.max = Math.max(this.max, Math.abs(sample));
    const at = pos + 64;
    let peak = Math.abs(x[at]);
    // The last and current 128-sample chunks cover every tap. For every phase,
    // |sum(h*x)| <= max|x| * sum|h|, including the interpolated tails above.
    const skip = Math.max(this.last, this.max) * bound < threshold;
    if (++this.pos === taps) {
      this.last = this.max;
      this.pos = this.max = 0;
    }
    if (skip) return peak;

    let a = 0, b = 0, c = 0;
    for (let k = inner; k < 64; k++) {
      const l = x[at - k], r = x[at + k + 1];
      a += even[k] * (l + r);
      b += odd[k] * (l - r);
      c += curve[k] * (l + r);
    }
    for (let p = 0; p < bank.length; p++) {
      const { h, d, scale } = bank[p];
      const tail = a + d * d * c;
      let l = scale * (tail + d * b), r = scale * (tail - d * b);
      for (let j = 0; j < 2 * inner; j++) {
        l += h[j] * x[at - inner + 1 + j];
        r += h[j] * x[at + inner - j];
      }
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
    }
    return peak;
  }
}

// Sliding minimum. Keep the full history so increasing lookahead can recall older peaks.
export class PeakHold {
  constructor(capacity) {
    this.gains = new Float64Array(capacity + 1);
    this.times = new Float64Array(capacity + 1);
    this.reset();
  }

  reset() {
    this.time = this.head = this.end = this.active = this.size = 0;
  }

  push(needed, size) {
    const { gains, times } = this;
    const n = gains.length, now = this.time++;
    let end = this.end;
    while (end > this.head && gains[(end - 1) % n] >= needed) end--;
    gains[end % n] = needed;
    times[end % n] = now;
    this.end = end + 1;
    if (times[this.head % n] <= now - (n - 1)) this.head++;
    let active = size > this.size ? this.head : Math.min(this.active, end);
    while (times[active % n] <= now - size) active++;
    this.size = size;
    this.active = active;
    return gains[active % n];
  }
}
