/**
 * Lets a sound through while it is loud enough and holds it back while it is not: a gate, or an expander that is gentler about it.
 *
 * A gate opens at `threshold` and closes only once the sound has stayed `hysteresis` below that for the hold time, so that a sound that
 * hovers around the line does not flutter. The hold is never shorter than half a turn of the deepest tone it listens to: between two
 * crests of a bass every sample is small, and that is not a pause.
 * An expander turns down what lies under the threshold by `ratio`, the further the quieter. Neither takes more than `range`.
 *
 * It hears its own channel or another one (`key`), through a low and a high cut that the sound itself does not pass. The sound waits
 * `lookahead` for the decision, so the first instant of a hit is not cut off. While it is open it passes sample for sample.
 */
import { Lookahead } from '../lookahead.js';

const { abs, ceil, log10, max, min, round, tan, PI, SQRT2 } = Math;
export const FULL = 80; // dB. A range of this much is silence
const DEEPEST = 30; // Hz
const KNEE = 6; // dB, of the expander
const SETTLE = 0.01; // s, the level an expander goes by falls with
const STEP = 4; // samples between two decisions of the expander
const lin = (db) => 10 ** (db / 20);

/** How much an expander takes from a level `under` dB below its threshold. The picture in the window uses the same one. */
export function expanded(under, ratio, range) {
  const below = under <= -KNEE / 2 ? 0 : under >= KNEE / 2 ? under : (under + KNEE / 2) ** 2 / (2 * KNEE);
  return min(range, below * (ratio - 1));
}

/** 12 dB/oct, one channel */
class Cut {
  constructor() { this.freq = 0; this.a = 0; this.b = 0; }
  set(freq, rate) {
    if (freq === this.freq) return;
    this.freq = freq;
    const g = tan((PI * min(freq, rate * 0.45)) / rate);
    this.a1 = 1 / (1 + g * (g + SQRT2)); this.a2 = g * this.a1; this.a3 = g * this.a2;
  }
  next(x, high) {
    const v3 = x - this.a, v1 = this.a1 * this.b + this.a2 * v3, v2 = this.a + this.a2 * this.b + this.a3 * v3;
    this.b = 2 * v1 - this.b; this.a = 2 * v2 - this.a;
    return high ? x - SQRT2 * v1 - v2 : v2;
  }
  rest() {
    if (abs(this.a) < 1e-15) this.a = 0;
    if (abs(this.b) < 1e-15) this.b = 0;
    if (!Number.isFinite(this.a + this.b)) { this.a = 0; this.b = 0; }
  }
}

export class Gate {
  constructor(rate) {
    this.rate = rate;
    this.ahead = new Lookahead(rate);
    this.lines = [0, 1].map(() => new Float32Array(this.ahead.size));
    this.pos = 0;
    this.lows = [new Cut(), new Cut()];
    this.highs = [new Cut(), new Cut()];
    this.open = false;
    this.since = 0; // samples since the sound was last above the closing line
    this.level = 0; // what an expander goes by
    this.target = 0;
    this.gain = null; // the first block starts where it belongs, without a swell
    this.said = { came: 0, heard: 0, left: 0, taken: 0 };
  }

  /** Since the last time: the loudest sample that came in, that was listened to and that went out, and the most that was taken (dB) */
  report() {
    const said = { ...this.said, open: this.open };
    this.said.came = this.said.heard = this.said.left = this.said.taken = 0;
    return said;
  }

  /**
   * @param key channels to listen to instead of the input; [] while that channel is silent, null without one
   * @param s { expand, threshold, hysteresis, ratio, range (dB), attack, hold, release, lookahead (ms), low, high (Hz), hear }
   */
  process(input, key, output, s) {
    const { rate, ahead, lines, lows, highs, said } = this;
    const frames = input[0].length, count = min(input.length, output.length, 2), source = key || input, listeners = min(source.length, 2);
    const range = max(0, s.range), floor = range >= FULL ? 0 : lin(-range);
    const opens = lin(s.threshold), closes = lin(s.threshold - max(0, s.hysteresis));
    const cutsLow = s.low > 20.5, cutsHigh = s.high < 19500;
    for (let ch = 0; ch < listeners; ch++) { lows[ch].set(s.low, rate); highs[ch].set(s.high, rate); }
    ahead.set(round((s.lookahead / 1000) * rate));
    const shortest = 0.5 / max(DEEPEST, s.low), stays = ceil(max(s.hold / 1000, shortest) * rate) + ahead.delay;
    // Up in a straight line, down by the same number of dB every moment: what an ear takes for even
    const up = (1 - floor) / max(1, (s.attack / 1000) * rate), down = lin(-max(range, 1) / max(1, (s.release / 1000) * rate));
    const settle = Math.exp(-1 / (SETTLE * rate));
    if (this.gain === null) { this.gain = this.target = s.expand ? 1 : floor; }
    let { gain, pos, since, level, open, target } = this;

    for (let i = 0; i < frames; i++) {
      let a = 0;
      for (let ch = 0; ch < listeners; ch++) {
        let x = source[ch][i];
        if (!Number.isFinite(x)) x = 0;
        if (cutsLow) x = lows[ch].next(x, true);
        if (cutsHigh) x = highs[ch].next(x, false);
        if (s.hear && ch < count) output[ch][i] = x;
        if (abs(x) > a) a = abs(x);
      }
      if (a > said.heard) said.heard = a;

      if (s.expand) {
        if (a >= level) { level = a; since = 0; } else if (++since > stays) level *= settle;
        if (i % STEP === 0) target = range >= FULL && level < 1e-6 ? 0 : lin(-expanded(s.threshold - 20 * log10(level + 1e-9), s.ratio, range));
        open = target > 0.99;
      } else {
        if (a >= opens) { open = true; since = 0; } else if (open) { if (a >= closes) since = 0; else if (++since > stays) open = false; }
        target = open ? 1 : floor;
      }
      if (gain < target) gain = min(target, gain + up);
      else if (gain > target) { gain = max(target, gain * down); if (gain < 1e-4 && !target) gain = 0; }

      for (let ch = 0; ch < count; ch++) {
        const x = Number.isFinite(input[ch][i]) ? input[ch][i] : 0;
        lines[ch][pos] = x;
        const y = ahead.read(lines[ch], pos, i) * gain;
        if (!s.hear) output[ch][i] = y; else if (ch >= listeners) output[ch][i] = listeners ? output[0][i] : 0;
        if (abs(x) > said.came) said.came = abs(x);
        if (abs(y) > said.left) said.left = abs(y);
      }
      if (gain < 1) { const taken = gain > 1e-4 ? -20 * log10(gain) : FULL; if (taken > said.taken) said.taken = taken; }
      if (++pos === ahead.size) pos = 0;
    }
    ahead.advance(frames);
    if (level < 1e-9) level = 0;
    for (let ch = 0; ch < 2; ch++) { lows[ch].rest(); highs[ch].rest(); }
    Object.assign(this, { gain, pos, since, level, open, target });
  }
}
