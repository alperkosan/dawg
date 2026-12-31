/** Small parts the pedals are built from. Each works in place on one channel of `n` samples. */
const TAU = 2 * Math.PI;

/** One biquad (RBJ cookbook), transposed form II. */
export class Biquad {
  constructor(rate) { this.rate = rate; this.a = this.b = 0; this.b0 = 1; this.b1 = this.b2 = this.a1 = this.a2 = 0; }

  set(type, hz, q = 0.707, db = 0) {
    const w = TAU * Math.min(hz, this.rate * 0.46) / this.rate, cos = Math.cos(w), sin = Math.sin(w), alpha = sin / (2 * q), A = 10 ** (db / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'low') { b1 = 1 - cos; b0 = b2 = b1 / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else if (type === 'high') { b1 = -(1 + cos); b0 = b2 = -b1 / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else if (type === 'peak') { b0 = 1 + alpha * A; b1 = a1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a2 = 1 - alpha / A; }
    else {
      const s = type === 'lowshelf' ? 1 : -1, r = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - s * (A - 1) * cos + r); b1 = s * 2 * A * (A - 1 - s * (A + 1) * cos); b2 = A * (A + 1 - s * (A - 1) * cos - r);
      a0 = A + 1 + s * (A - 1) * cos + r; a1 = -s * 2 * (A - 1 + s * (A + 1) * cos); a2 = A + 1 + s * (A - 1) * cos - r;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }

  run(x, n = x.length) {
    const { b0, b1, b2, a1, a2 } = this;
    let { a, b } = this;
    for (let i = 0; i < n; i++) {
      const v = x[i], y = b0 * v + a;
      a = b1 * v - a1 * y + b;
      b = b2 * v - a2 * y;
      x[i] = y;
    }
    this.a = Math.abs(a) < 1e-18 ? 0 : a; this.b = Math.abs(b) < 1e-18 ? 0 : b;
  }
}

/** A one-pole filter: `low` keeps what is under the corner, otherwise what is above. */
export class Pole {
  constructor(rate) { this.rate = rate; this.z = 0; this.k = 1; }
  set(hz) { this.k = 1 - Math.exp(-TAU * hz / this.rate); return this; }
  low(v) { return (this.z += this.k * (v - this.z) + 1e-20); }
  high(v) { return v - this.low(v); }
}

/** A delay line that is read between its samples. */
export class Line {
  constructor(samples) { this.size = 2 ** Math.ceil(Math.log2(samples + 4)); this.mask = this.size - 1; this.x = new Float32Array(this.size); this.at = 0; }
  push(v) { this.at = (this.at + 1) & this.mask; this.x[this.at] = v; }
  /** 0: the sample pushed last */
  read(back) {
    const whole = Math.floor(back), t = back - whole, i = this.at - whole, { x, mask } = this;
    const a = x[(i + 1) & mask], b = x[i & mask], c = x[(i - 1) & mask], d = x[(i - 2) & mask];
    if (whole < 1) return b + (c - b) * t;
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }
}

export const gainOf = (db) => 10 ** (db / 20);
export const mixed = (low, high, t) => low * (high / low) ** t; // a knob over frequencies and gains
