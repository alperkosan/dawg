/**
 * Loudness as broadcasters and streaming services measure it: ITU-R BS.1770, shown as EBU Tech 3341 (momentary, short-term and
 * integrated) and Tech 3342 (range) ask for. tests/worklets/loudnessMeter.test.js holds it to the test signals of both.
 */
import { TruePeak } from '../true-peak.js';

const SLICE = 0.01; // s. With longer steps a short sound falls between two readings and is shown too quiet
const M = 40, S = 300, STEP = 10; // momentary and short-term in slices, and how often the gates look
const FLOOR = -70, TOP = 20, FINE = 100; // LUFS, and bins per LU
const BINS = (TOP - FLOOR) * FINE;
export const lufsOf = (power) => (power > 1e-12 ? -0.691 + 10 * Math.log10(power) : -Infinity);

function weighting(rate) {
  const k1 = Math.tan((Math.PI * 1681.974450955533) / rate), q1 = 0.7071752369554196, vh = 10 ** (3.999843853973347 / 20), vb = vh ** 0.4996667741545416, a = 1 + k1 / q1 + k1 * k1;
  const k2 = Math.tan((Math.PI * 38.13547087602444) / rate), q2 = 0.5003270373238773, b = 1 + k2 / q2 + k2 * k2;
  return [(vh + (vb * k1) / q1 + k1 * k1) / a, (2 * (k1 * k1 - vh)) / a, (vh - (vb * k1) / q1 + k1 * k1) / a, (2 * (k1 * k1 - 1)) / a, (1 - k1 / q1 + k1 * k1) / a, (2 * (k2 * k2 - 1)) / b, (1 - k2 / q2 + k2 * k2) / b];
}

/** Levels above -70 LUFS with their power, so that hours of them take no more room than a minute. */
class Levels {
  constructor() { this.counts = new Float64Array(BINS); this.powers = new Float64Array(BINS); this.count = 0; this.power = 0; }
  add(power) {
    const level = lufsOf(power);
    if (level < FLOOR) return;
    const bin = Math.min(BINS - 1, Math.floor((level - FLOOR) * FINE));
    this.counts[bin]++; this.powers[bin] += power; this.count++; this.power += power;
  }
  /** First bin that is not below the mean by more than this many LU. */
  gate(below) { return Math.max(0, Math.ceil((lufsOf(this.power / this.count) - below - FLOOR) * FINE - 1e-6)); }
}

export class LoudnessMeter {
  constructor(rate) { this.rate = rate; this.weights = weighting(rate); this.size = Math.round(rate * SLICE); this.reset(); }

  reset() {
    this.filters = [new Float64Array(4), new Float64Array(4)];
    this.slices = new Float64Array(S); this.tops = new Float64Array(S); this.squares = new Float64Array(S);
    this.at = 0; this.sum = 0; this.square = 0; this.top = 0; this.frames = 0;
    this.sumM = 0; this.sumS = 0;
    this.momentary = this.shortTerm = this.maxM = this.maxS = -Infinity;
    this.blocks = new Levels(); this.shorts = new Levels();
    this.peaks = [new TruePeak(), new TruePeak()]; this.truePeak = 0;
  }

  /** @param {Float32Array} left @param {Float32Array} right the same one for a mono sound that plays on both sides */
  push(left, right = left, length = left.length) {
    const [b0, b1, b2, a1, a2, c1, c2] = this.weights, sides = [left, right];
    for (let done = 0; done < length;) {
      const count = Math.min(length - done, this.size - this.frames);
      for (let side = 0; side < 2; side++) {
        const x = sides[side], f = this.filters[side], peak = this.peaks[side];
        let [s1, s2, t1, t2] = f, sum = 0, square = 0, top = this.top, highest = this.truePeak;
        for (let i = done, end = done + count; i < end; i++) {
          const v = x[i], y = b0 * v + s1; s1 = b1 * v - a1 * y + s2; s2 = b2 * v - a2 * y;
          const z = y + t1; t1 = -2 * y - c1 * z + t2; t2 = y - c2 * z;
          sum += z * z; square += v * v;
          const size = v < 0 ? -v : v; if (size > top) top = size;
          const between = peak.push(v, highest); if (between > highest) highest = between;
        }
        f[0] = Math.abs(s1) < 1e-20 ? 0 : s1; f[1] = Math.abs(s2) < 1e-20 ? 0 : s2; f[2] = Math.abs(t1) < 1e-20 ? 0 : t1; f[3] = Math.abs(t2) < 1e-20 ? 0 : t2;
        this.sum += sum; this.square += square; this.top = top; this.truePeak = highest;
      }
      done += count; this.frames += count;
      if (this.frames === this.size) this._slice();
    }
  }

  _slice() {
    const { slices, tops, squares } = this, here = this.at % S, power = this.sum / this.size;
    slices[here] = power; tops[here] = this.top; squares[here] = this.square / this.size / 2;
    this.at++; this.frames = 0; this.sum = 0; this.square = 0; this.top = 0;
    if (this.at % S === 0 || this.at < S) { // added up anew now and then, or rounding would pile up
      this.sumS = 0; for (let i = 0; i < S; i++) this.sumS += slices[i];
    } else this.sumS += power - (this.left ?? 0);
    this.left = slices[this.at % S];
    this.sumM = 0; for (let i = 1; i <= Math.min(M, this.at); i++) this.sumM += slices[(this.at - i + S) % S];
    this.momentary = lufsOf(this.sumM / M); this.shortTerm = lufsOf(this.sumS / S);
    if (this.at >= M) this.maxM = Math.max(this.maxM, this.momentary);
    if (this.at >= S) this.maxS = Math.max(this.maxS, this.shortTerm);
    if (this.at % STEP) return;
    if (this.at >= M) this.blocks.add(this.sumM / M);
    if (this.at >= S) this.shorts.add(this.sumS / S);
  }

  get seconds() { return this.at * SLICE; }

  integrated() {
    const { blocks } = this;
    if (!blocks.count) return -Infinity;
    let count = 0, power = 0;
    for (let bin = blocks.gate(10); bin < BINS; bin++) { count += blocks.counts[bin]; power += blocks.powers[bin]; }
    return lufsOf(power / count);
  }

  range() {
    const { shorts } = this;
    if (!shorts.count) return 0;
    const from = shorts.gate(20); let all = 0;
    for (let bin = from; bin < BINS; bin++) all += shorts.counts[bin];
    const at = (share) => { let place = Math.round((all - 1) * share) + 1; for (let bin = from; bin < BINS; bin++) { place -= shorts.counts[bin]; if (place <= 0) return bin; } return from; };
    return (at(0.95) - at(0.1)) / FINE;
  }

  /**
   * Everything the window shows. In LUFS, LU, dBTP and dB.
   * `plr`: highest true peak above the integrated loudness, how much room the hits have in the whole song.
   * `psr`: highest sample of the last three seconds above their loudness, the same for now.
   */
  read() {
    const integrated = this.integrated(), truePeak = this.truePeak > 1e-6 ? 20 * Math.log10(this.truePeak) : -Infinity;
    let top = 0, square = 0;
    for (let i = 0; i < S; i++) top = Math.max(top, this.tops[i]);
    for (let i = 1; i <= Math.min(30, this.at); i++) square += this.squares[(this.at - i + S) % S];
    const peak = top > 1e-6 ? 20 * Math.log10(top) : -Infinity;
    return {
      momentary: this.momentary, shortTerm: this.shortTerm, integrated, range: this.range(), maxMomentary: this.maxM, maxShortTerm: this.maxS, truePeak, peak,
      rms: square > 1e-12 ? 10 * Math.log10(square / 30) : -Infinity, plr: truePeak - integrated, psr: peak - this.shortTerm, seconds: this.seconds,
    };
  }
}
