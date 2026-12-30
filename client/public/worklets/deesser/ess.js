/**
 * Finds the S of a voice and turns only that down.
 *
 * An S is told by what it is made of, not by how loud it is: its top stands above its body. How far it may stand out is counted
 * from the level of the voice itself, which is followed all the time, so a whispered line and a shouted one need no other setting.
 * What is taken away is the top above `freq`; without an S the sound passes sample for sample, and nothing is late.
 */
const { abs, exp, log10, max, min, tan, PI, SQRT2 } = Math;
const FLOOR = 1e-9; // energy, -90 dB
const START = 10 ** (-26 / 10); // level of a voice nobody has heard yet
const QUIET = 1e-6; // -60 dB, no voice below it
const db = (energy) => 10 * log10(energy + FLOOR);
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export const MOST = 14; // dB, the most that is ever taken away

/** How far over the voice an S may stand, in dB. The line in the window (components/plugins/deesser/line.js) is this one. */
export const limitOf = (amount) => 10 - 32 * amount;
const SHARE = 0.85; // of what is above that goes

/** One second order split; `low` and `band` are its memory. */
class Split {
  constructor() { this.low = 0; this.band = 0; this.mid = 0; this.high = 0; }
  set(freq, rate) {
    const g = tan((PI * min(freq, rate * 0.45)) / rate);
    this.a1 = 1 / (1 + g * (g + SQRT2));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  /** Moves on by one sample; returns the low part, `high` holds the rest above the split */
  next(x) {
    const v3 = x - this.low;
    const v1 = this.a1 * this.band + this.a2 * v3;
    const v2 = this.low + this.a2 * this.band + this.a3 * v3;
    this.band = 2 * v1 - this.band;
    this.low = 2 * v2 - this.low;
    this.mid = SQRT2 * v1;
    this.high = x - this.mid - v2;
    return v2;
  }
  rest() {
    if (abs(this.low) < 1e-15) this.low = 0;
    if (abs(this.band) < 1e-15) this.band = 0;
    if (!Number.isFinite(this.low + this.band)) { this.low = 0; this.band = 0; }
  }
}

export class DeEsser {
  constructor(rate) {
    this.rate = rate;
    const follow = (seconds) => 1 - exp(-1 / (rate * seconds));
    this.fast = follow(0.0015); // energies of top and body
    this.slow = follow(0.006);
    this.rise = follow(0.06); // the voice gets louder
    this.fall = follow(2.5); // or quieter
    this.close = follow(0.0008);
    this.open = follow(0.025);
    this.turn = follow(0.02);
    this.channels = [0, 1].map(() => ({ cut: new Split(), key: new Split(), body: new Split(), under: new Split() }));
    this.freq = 0;
    this.top = 0;
    this.body = 0;
    this.voice = START;
    this.heard = rate * 0.005; // samples of voice so far; START weighs as much as 5 ms
    this.taken = 0; // dB taken away now
    this.amount = -1;
    this.said = { level: 0, taken: 0, over: -Infinity }; // loudest input, most taken and strongest S since it was last read
  }

  tune(freq) {
    if (freq === this.freq) return;
    this.freq = freq;
    for (const c of this.channels) {
      c.cut.set(freq * 0.7, this.rate);
      c.key.set(freq, this.rate);
      c.body.set(3000, this.rate);
      c.under.set(250, this.rate);
    }
  }

  report() {
    const { level, taken, over } = this.said;
    this.said.level = 0; this.said.taken = 0; this.said.over = -Infinity;
    return { level, taken, over: over === -Infinity ? null : over };
  }

  /** @param hear only what is taken away, for listening in the window */
  process(input, output, { amount, freq, hear = false }) {
    this.tune(freq);
    if (this.amount < 0) this.amount = amount;
    const count = min(input.length, output.length, 2), frames = input[0].length;
    let { top, body, voice, taken } = this;
    for (let i = 0; i < frames; i++) {
      let t = 0, b = 0;
      for (let ch = 0; ch < count; ch++) {
        const c = this.channels[ch], x = Number.isFinite(input[ch][i]) ? input[ch][i] : 0;
        c.cut.next(x);
        c.key.next(x);
        c.under.next(c.body.next(x));
        t += c.key.high * c.key.high;
        b += c.under.high * c.under.high;
        if (abs(x) > this.said.level) this.said.level = abs(x);
      }
      t /= count; b /= count;
      top += (t - top) * (t > top ? this.fast : this.slow);
      body += (b - body) * (b > body ? this.fast : this.slow);
      if (abs(amount - this.amount) > 1e-5) this.amount += (amount - this.amount) * this.turn;
      // The voice is measured on its body, and only while it is one: breaths and gaps do not count
      if (body > 4 * top && body > voice * 0.003 && body > QUIET) {
        this.heard++; // the first moments count in full, so that a quiet voice is known by its first word
        voice += (body - voice) * max(1 / this.heard, body > voice ? this.rise : this.fall);
      }

      let want = 0;
      if (top > FLOOR * 10) {
        const sure = smooth((db(top) - db(body) + 9) / 8);
        if (sure > 0) {
          const over = db(top) - db(voice);
          if (this.amount > 0) want = sure * min(MOST, max(0, over - limitOf(this.amount)) * SHARE);
          if (sure > 0.5 && over > this.said.over) this.said.over = over;
        }
      }
      taken += (want - taken) * (want > taken ? this.close : this.open);
      if (taken < 1e-3 && !want) taken = 0;
      if (taken > this.said.taken) this.said.taken = taken;
      // A shelf: the middle of the split goes half the way, so that nothing is left over by phases that do not meet
      const half = taken ? 10 ** (-taken / 40) : 1;
      for (let ch = 0; ch < count; ch++) {
        const x = Number.isFinite(input[ch][i]) ? input[ch][i] : 0, { cut } = this.channels[ch], away = (half - 1) * cut.mid + (half * half - 1) * cut.high;
        output[ch][i] = hear ? -away : x + away;
      }
    }
    for (let ch = 0; ch < count; ch++) { const c = this.channels[ch]; c.cut.rest(); c.key.rest(); c.body.rest(); c.under.rest(); }
    this.top = top; this.body = body; this.voice = voice; this.taken = taken;
  }
}
