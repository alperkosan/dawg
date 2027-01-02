/**
 * Two to four compressors, each for a part of the spectrum.
 *
 * The parts are cut with Linkwitz-Riley filters, 24 dB/oct, and every part passes the phase of the cuts it did not meet. So the parts add up
 * to the sound that came in, level at every frequency, while nothing is pressed; only its phase turns at the cuts. The dry side of Mix
 * goes the same way, which keeps a blend free of holes.
 * Each part is pressed by its own level, left and right together, so the picture between the speakers stays. A level is held
 * for half a turn of the deepest tone its part can hold, or the gain would follow the wave itself and roughen it.
 */
const { abs, exp, log10, max, min, pow, tan, PI, SQRT2 } = Math;
export const MOST_BANDS = 4;
export const APART = 1.5; // two cuts are never closer than this, as a ratio
const STEP = 4; // samples between two decisions, the gain glides in between
const DEEPEST = 30; // Hz
const lin = (db) => pow(10, db / 20);

/** What a compressor takes from a level `over` dB above its threshold */
export function pressed(over, ratio, knee) {
  const half = knee / 2;
  const excess = over <= -half ? 0 : over >= half ? over : (over + half) ** 2 / (2 * knee);
  return excess * (1 - 1 / ratio);
}

/** One cut of one channel: `low` and `high` add up to an allpass */
class Split {
  constructor() { this.m = new Float64Array(6); this.low = 0; this.high = 0; }
  run(x, c) {
    const { m } = this;
    // A state variable filter gives the low pass and the allpass at once, a second one the other half of the slope
    let v3 = x - m[0], v1 = c.a1 * m[1] + c.a2 * v3, v2 = m[0] + c.a2 * m[1] + c.a3 * v3;
    m[1] = 2 * v1 - m[1]; m[0] = 2 * v2 - m[0];
    const all = x - 2 * SQRT2 * v1;
    v3 = v2 - m[2]; v1 = c.a1 * m[3] + c.a2 * v3; v2 = m[2] + c.a2 * m[3] + c.a3 * v3;
    m[3] = 2 * v1 - m[3]; m[2] = 2 * v2 - m[2];
    this.low = v2; this.high = all - v2;
  }
  rest() { for (let i = 0; i < 4; i++) if (!(abs(this.m[i]) < 1e6) || abs(this.m[i]) < 1e-15) this.m[i] = 0; }
}
/** The phase of a cut without the cut */
class Turn {
  constructor() { this.a = 0; this.b = 0; }
  run(x, c) {
    const v3 = x - this.a, v1 = c.a1 * this.b + c.a2 * v3, v2 = this.a + c.a2 * this.b + c.a3 * v3;
    this.b = 2 * v1 - this.b; this.a = 2 * v2 - this.a;
    return x - 2 * SQRT2 * v1;
  }
  rest() { if (!(abs(this.a) < 1e6) || abs(this.a) < 1e-15) this.a = 0; if (!(abs(this.b) < 1e6) || abs(this.b) < 1e-15) this.b = 0; }
}

export class Multiband {
  constructor(rate) {
    this.rate = rate;
    this.cuts = [0, 1, 2].map(() => ({ hz: 0, a1: 0, a2: 0, a3: 0 }));
    this.bands = Array.from({ length: MOST_BANDS }, () => ({ peak: 0, since: 0, taken: 0, makeup: null, gain: null, level: 0, most: 0 }));
    this.parts = new Float64Array(MOST_BANDS * 2 * STEP);
    this.count = 0;
    this.fade = 1; // around a change of the number of parts
    this.trim = null;
    this.reset();
  }

  reset() {
    this.sides = [0, 1].map(() => ({ splits: [0, 1, 2].map(() => new Split()), turns: [0, 1, 2].map(() => [new Turn(), new Turn()]) }));
  }

  /** Since the last time, for each part: its loudest sample and the most that was taken from it (dB) */
  report() {
    const said = this.bands.slice(0, this.count).map(({ level, most }) => ({ level, taken: most }));
    for (const band of this.bands) { band.level = 0; band.most = 0; }
    return said;
  }

  tune(wanted, frames) {
    let under = 20 / APART;
    for (let i = 0; i < this.count - 1; i++) {
      const cut = this.cuts[i], to = min(max(wanted[i], under * APART), this.rate * 0.45);
      under = to;
      // A cut that is moved glides, and lands
      const hz = !cut.hz || abs(to - cut.hz) < 0.01 * to / 100 ? to : cut.hz + (to - cut.hz) * (1 - exp(-frames / (this.rate * 0.03)));
      if (hz === cut.hz) continue;
      const g = tan((PI * hz) / this.rate);
      cut.hz = hz; cut.a1 = 1 / (1 + g * (g + SQRT2)); cut.a2 = g * cut.a1; cut.a3 = g * cut.a2;
    }
  }

  /** @param s { count, cuts: [Hz], knee, wet, output (dB), bands: [{ on, threshold, ratio, attack, release (ms), gain }], hear: index or -1 } */
  process(input, output, s) {
    const { rate, cuts, bands, parts } = this, frames = input[0].length, sound = min(input.length, output.length, 2);
    const count = min(MOST_BANDS, max(2, Math.round(s.count)));
    if (!this.count) this.count = count;
    // Other parts mean other filters: quiet for a moment, then from the beginning
    if (count !== this.count && this.fade === 0) { this.count = count; this.reset(); for (const cut of cuts) cut.hz = 0; for (const band of bands) { band.peak = 0; band.taken = 0; } }
    const fadeStep = (count !== this.count ? -1 : 1) / (0.006 * rate), n = this.count, { sides } = this;
    const glide = 1 - exp(-STEP / (0.01 * rate)), trimTo = lin(s.output);
    if (this.trim === null) this.trim = trimTo;
    if (!cuts[0].hz) this.tune(s.cuts, 32);
    const swing = s.bands.map((_, k) => 0.5 / max(DEEPEST, k ? cuts[k - 1].hz : 0));
    const times = s.bands.map((b, k) => ({
      attack: exp((-Math.LN10 * STEP) / (rate * max(0.05, b.attack) * 0.001)),
      release: exp((-Math.LN10 * STEP) / (rate * max(1, b.release) * 0.001)),
      holds: (swing[k] * rate) / STEP + 1,
      fall: exp(-STEP / (rate * max(0.002, swing[k]))),
    }));

    for (let at = 0; at < frames; at += STEP) {
      const size = min(STEP, frames - at);
      if (at % 32 === 0) this.tune(s.cuts, 32);
      for (let ch = 0; ch < sound; ch++) {
        const { splits, turns } = sides[ch];
        for (let i = 0; i < size; i++) {
          let rest = Number.isFinite(input[ch][at + i]) ? input[ch][at + i] : 0;
          for (let k = 0; k < n - 1; k++) {
            splits[k].run(rest, cuts[k]);
            let part = splits[k].low;
            for (let later = k + 1; later < n - 1; later++) part = turns[k][later - k - 1].run(part, cuts[later]);
            parts[(k * 2 + ch) * STEP + i] = part;
            rest = splits[k].high;
          }
          parts[((n - 1) * 2 + ch) * STEP + i] = rest;
          output[ch][at + i] = 0;
        }
      }
      this.trim += (trimTo - this.trim) * glide;
      for (let k = 0; k < n; k++) {
        const band = bands[k], b = s.bands[k], time = times[k];
        let top = 0;
        for (let ch = 0; ch < sound; ch++) for (let i = 0; i < size; i++) { const a = abs(parts[(k * 2 + ch) * STEP + i]); if (a > top) top = a; }
        if (top > band.level) band.level = top;
        if (top >= band.peak) { band.peak = top; band.since = 0; } else if (++band.since > time.holds) band.peak = max(top, band.peak * time.fall);
        if (band.peak < 1e-9) band.peak = 0;
        const want = b.on ? pressed(20 * log10(band.peak + 1e-9) - b.threshold, b.ratio, s.knee) : 0;
        band.taken = want + (band.taken - want) * (want > band.taken ? time.attack : time.release);
        if (band.taken < 1e-4 && !want) band.taken = 0;
        if (band.taken > band.most) band.most = band.taken;
        const makeup = b.on ? b.gain : 0;
        band.makeup = band.makeup === null ? makeup : abs(makeup - band.makeup) < 1e-3 ? makeup : band.makeup + (makeup - band.makeup) * glide;
        const gain = s.hear === k || s.hear < 0 ? 1 - s.wet + s.wet * lin(band.makeup - band.taken) : 0, from = band.gain ?? gain;
        for (let ch = 0; ch < sound; ch++) for (let i = 0; i < size; i++) output[ch][at + i] += parts[(k * 2 + ch) * STEP + i] * (from + ((gain - from) * (i + 1)) / size);
        band.gain = gain;
      }
      for (let i = 0; i < size; i++) {
        this.fade = min(1, max(0, this.fade + fadeStep));
        for (let ch = 0; ch < sound; ch++) output[ch][at + i] *= this.trim * this.fade * this.fade * (3 - 2 * this.fade);
      }
    }
    for (const side of sides) { for (const split of side.splits) split.rest(); for (const pair of side.turns) for (const turn of pair) turn.rest(); }
  }
}
