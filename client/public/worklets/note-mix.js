/** Shared by Delay and Reverb. The gate is before the memory, Duck after it. */
import { GLIDE } from './delay/rules.js';

const { abs, exp, min, max } = Math;
const STEP = 16;
const finite = (x) => (Number.isFinite(x) ? x : 0);
const smooth = (x) => x * x * (3 - 2 * x);

/** Two poles without a peak: lows or highs. `soft`: 1.41 bends as late as it can, 2 soon and gently. Stays calm while it is moved. */
export class Cut {
  constructor() { this.a = 0; this.b = 0; }

  run(x, g0, g1, soft, high, frames) {
    let { a, b } = this;
    const step = (g1 - g0) / frames;
    for (let i = 0; i < frames; i++) {
      const g = g0 + (i + 1) * step, v = (x[i] - (soft + g) * a - b) / (1 + soft * g + g * g), band = g * v + a, low = g * band + b;
      a = g * v + band;
      b = g * band + low;
      x[i] = high ? v : low;
    }
    this.a = abs(a) < 1e-20 ? 0 : a;
    this.b = abs(b) < 1e-20 ? 0 : b;
  }
}

export class NoteMix {
  constructor(rate) {
    this.rate = rate;
    this.gates = [];
    this.gate = 1; // how far the way in is open
    this.toGate = 1;
  }

  resetMix() {
    this.power = 0; // of the sound that comes in
    this.crest = 0;
    this.aligned = false;
    this.held = 1; // what ducking leaves
    this.slope = this.sum = this.part = this.before = 0;
    this.stop = 0;
    this.lead = 1;
  }

  /** The way in opens or closes: done at `frame` of this block or one of the next */
  turn(open, frame) { this.gates.push([frame, open ? 1 : 0]); }
  /** ... and stands like this from now on */
  setGate(open, snap = false) { this.gates.length = 0; this.toGate = open ? 1 : 0; if (snap) this.gate = this.toGate; }

  /** Where the tape of the song is, in seconds: it wanders the same way every time the song is played */
  place(seconds) {
    const frame = Math.round(seconds * this.rate);
    this.song = seconds;
    this.before = max(0, -frame);
    // A loop moves the tape head, but the level detector is still listening to the
    // same stream. Keep even the unfinished window, as in an unrolled export.
    if (this.aligned) return;
    this.aligned = true;
    this.part = ((frame % STEP) + STEP) % STEP;
    this.sum = 0;
  }

  /** The way in, sample by sample. Returns false when it is open all the time. */
  open(frames, envelope) {
    const { gates } = this, glide = Math.round(GLIDE * this.rate), step = 1 / glide;
    if (!gates.length && this.gate === 1 && this.toGate === 1) return false;
    for (let i = 0; i < frames; i++) {
      // Even two onsets closer than the glide must each reach their own level.
      if (gates.length && gates[0][0] - glide < i) {
        const [frame, target] = gates[0];
        if (frame <= i) { this.gate = this.toGate = target; gates.shift(); }
        else this.gate += (target - this.gate) / (frame - i + 1);
      } else if (this.gate !== this.toGate) {
        this.gate = this.toGate ? min(1, this.gate + step) : max(0, this.gate - step);
      }
      envelope[i] = smooth(this.gate);
    }
    for (const gate of gates) gate[0] -= frames;
    return true;
  }

  mix(inL, inR, outL, outR, v, p, frames, room, envelope) {
    const { rate } = this, [l, r] = room, ducks = v.duck > 1e-5 || p.duck > 1e-5;
    const follow = (seconds) => 1 - exp(-STEP / (seconds * rate)), rise = follow(0.004), fall = follow(0.04), back = follow(0.012), out = follow(0.07), hold = 1 - follow(2.5);
    // Meter in song samples, carrying unfinished windows across render blocks. Each window sets the next ramp.
    const meter = this.meter;
    let gain = this.held;
    for (let from = 0; from < frames;) {
      const to = min(frames, from + STEP - this.part), share = to / frames;
      if (ducks) for (let i = from; i < to; i++) { const a = finite(inL[i]), b = finite(inR[i]); this.sum += a * a + b * b; }
      this.part += to - from;
      let goal = 1;
      if (ducks && this.part === STEP) {
        const now = this.sum / STEP;
        this.power += (now - this.power) * (now > this.power ? rise : fall);
        // How near the sound is to its last top: a note that is struck counts whole, one that rings out less and less
        // At 3 dB below it is one half, at 8 dB next to nothing. Quiet or loud makes no difference.
        this.crest = max(this.power, this.crest * hold);
        const near = (this.power * 2) / (this.crest + 1e-9), up = near * near * near, much = up / (1 + up);
        goal = exp(-(p.duck + (v.duck - p.duck) * share) * much);
      }
      for (let i = from; i < to; i++) {
        gain += this.slope;
        const k = (i + 1) / frames, dry = p.dry + (v.dry - p.dry) * k, width = p.width + (v.width - p.width) * k;
        let wet = (p.wet + (v.wet - p.wet) * k) * gain;
        if (this.stop > 0) { this.stop = max(1e-9, this.stop - 1 / (0.01 * rate)); wet *= smooth(this.stop); }
        const direct = envelope ? dry + ((p.direct + (v.direct - p.direct) * k) - dry) * (1 - envelope[i]) : dry;
        const cross = (r[i] - l[i]) * width;
        // Only a visible Reverb subscribes. Measure both sides after width and duck, excluding direct.
        if (meter) meter.power += ((l[i] + cross) ** 2 + (r[i] - cross) ** 2) * wet * wet;
        outL[i] = finite(inL[i]) * direct + (l[i] + cross) * wet;
        if (outR) outR[i] = finite(inR[i]) * direct + (r[i] - cross) * wet;
      }
      if (this.part === STEP) {
        this.part = this.sum = 0;
        this.slope = (goal - gain) * (ducks || gain < 0.9999 ? (goal < gain ? back : out) : 1) / STEP;
      }
      from = to;
    }
    this.held = gain;
    if (this.stop > 0 && this.stop <= 1e-8) { const { gate, toGate, gates } = this; this.reset(); Object.assign(this, { gate, toGate, gates }); this.lead = 0; }
  }
}
