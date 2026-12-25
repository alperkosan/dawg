// All channels and both sides of a parallel mix share the same two taps.
export class Lookahead {
  constructor(rate) {
    this.size = Math.ceil(rate * 0.01) + 1;
    this.fade = Math.round(rate * 0.01);
    this.reset();
  }

  reset() {
    this.delay = -1;
    this.previous = 0;
    this.remaining = 0;
  }

  // Sample the latest request at block boundaries, only once the current fade has ended.
  set(samples) {
    samples = Math.min(samples, this.size - 1);
    if (this.remaining || samples === this.delay) return;
    if (this.delay >= 0) {
      this.previous = this.delay;
      this.remaining = this.fade;
    }
    this.delay = samples;
  }

  read(line, pos, frame, gain = 1, previousGain = gain) {
    let at = pos - this.delay;
    if (at < 0) at += this.size;
    const next = line[at] * gain;
    if (frame >= this.remaining) return next;
    let old = pos - this.previous;
    if (old < 0) old += this.size;
    return next + (line[old] * previousGain - next) * ((this.remaining - frame) / this.fade);
  }

  advance(frames) {
    this.remaining = Math.max(0, this.remaining - frames);
  }
}
