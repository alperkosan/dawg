/**
 * Gives back the level an effect takes away (or adds), whatever its settings are, so that turning it up is
 * judged by its sound and not by its loudness.
 *
 * Compares the power going in and coming out over the last SECONDS of sound, so short-term dynamics stay.
 * Silence is not counted. The average grows from the start, so the match is right soon after the sound begins.
 *
 *   const from = match.gain, step = match.next(amount) / frames;   // once per block, then ramp from + step * i
 *   match.add(powerIn, powerOut, frames);                          // sums of squares, before the gain
 */
const SECONDS = 4;
const LIMIT = 24; // dB

export class LevelMatch {
  constructor(rate) {
    this.rate = rate;
    this.reset();
  }

  reset() {
    this.gain = 1;
    // As if a little unchanged sound had passed, so the first hit does not swing it
    this.time = 0.1;
    this.in = this.out = 0.01 * 0.1 * this.rate;
  }

  /** Moves the gain to its next value, for `amount` 0..1 of the match; returns the difference. */
  next(amount) {
    const from = this.gain;
    const db = Math.min(LIMIT, Math.max(-LIMIT, 10 * Math.log10(this.in / this.out)));
    this.gain = amount > 0 ? Math.pow(10, (db * amount) / 20) : 1;
    return this.gain - from;
  }

  add(powerIn, powerOut, frames) {
    if (!(powerIn > 1e-7 * frames) || !(powerOut > 0) || !Number.isFinite(powerIn + powerOut)) return;
    const length = frames / this.rate;
    this.time = Math.min(SECONDS, this.time + length);
    const keep = 1 - length / this.time;
    this.in = this.in * keep + powerIn;
    this.out = this.out * keep + powerOut;
  }
}
