/** The last seconds of a sound, by the frame at which they were played. Also keeps its lowest and highest points, for drawing much of it at once. */
export const FINE = 64; // samples per pair of extremes

export class SoundRing {
  constructor(rate, seconds) {
    this.rate = rate; this.size = Math.ceil((rate * seconds) / FINE) * FINE;
    this.reset(0);
  }

  reset(frame, sides = 2) {
    this.first = this.head = frame; this.sides = Array.from({ length: sides }, () => new Float32Array(this.size));
    this.low = this.sides.map(() => new Float32Array(this.size / FINE)); this.high = this.sides.map(() => new Float32Array(this.size / FINE));
  }

  /** A 'sound' message of meter-processor.js */
  push({ data, used, frame, sides }) {
    if (frame !== this.head || sides !== this.sides.length) this.reset(frame, sides); // the engine was asleep, or a channel came along
    const part = data.length / sides;
    for (let s = 0; s < sides; s++) {
      const ring = this.sides[s], low = this.low[s], high = this.high[s];
      for (let i = 0; i < used; i++) {
        const at = (frame + i) % this.size, v = data[s * part + i], fine = (at / FINE) | 0;
        ring[at] = v;
        if (at % FINE === 0 || frame + i === this.first) { low[fine] = high[fine] = v; } else { if (v < low[fine]) low[fine] = v; if (v > high[fine]) high[fine] = v; }
      }
    }
    this.head = frame + used; this.first = Math.max(this.first, this.head - this.size + FINE);
  }

  has(from, to) { return from >= this.first && to <= this.head; }

  /** `length` samples of every side from a frame on; what is not there is silence. */
  take(from, length) {
    return this.sides.map((ring) => {
      const out = new Float32Array(length), a = Math.max(from, this.first), b = Math.min(from + length, this.head);
      for (let at = a; at < b;) { const start = at % this.size, count = Math.min(b - at, this.size - start); out.set(ring.subarray(start, start + count), at - from); at += count; }
      return out;
    });
  }

  /** Lowest and highest point of one side between two frames, null when nothing is there. */
  extremes(side, from, to) {
    const a = Math.max(Math.floor(from), this.first), b = Math.min(Math.ceil(to), this.head);
    if (b <= a) return null;
    let low = Infinity, high = -Infinity;
    if (b - a < 4 * FINE) { const ring = this.sides[side]; for (let i = a; i < b; i++) { const v = ring[i % this.size]; if (v < low) low = v; if (v > high) high = v; } return [low, high]; }
    for (let i = Math.floor(a / FINE); i < Math.ceil(b / FINE); i++) { const at = i % (this.size / FINE); if (this.low[side][at] < low) low = this.low[side][at]; if (this.high[side][at] > high) high = this.high[side][at]; }
    return [low, high];
  }

  /** Whether the last moment is silent: pictures hold still then, to be read in peace. */
  silent(seconds = 0.3) {
    const from = this.head - seconds * this.rate;
    return this.sides.every((_, side) => { const e = this.extremes(side, from, this.head); return !e || (e[1] < 1e-5 && e[0] > -1e-5); });
  }
}
