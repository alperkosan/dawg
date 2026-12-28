/**
 * The second engine of the Delay (`engine` 1). One time and one feedback for both sides, and the echoes
 *   - are as clear, or as dark and unsteady, as their character makes them, every time they go round (see rules.js)
 *   - leave the lows out from `lowCut` down, so they do not pile up under a bass
 *   - step back by `duck` while a note is struck, and come out where it rings off
 *   - are made of chosen notes only, where the processor is told which: the way into the line opens and closes with the notes
 *
 * Everything is worked out in blocks: no echo comes sooner than SHORTEST, so what a block reads was written before it.
 */
import { fastTanh } from '../fast-tanh.js';
import { DUCKED, LONGEST, OPEN, characterOf, feedbackOf, mixOf, topOf } from './rules.js';

const { abs, exp, floor, max, min, sin, PI, tan } = Math;
const TAU = 2 * PI;
const BLOCK = 128;
const STEP = 16; // samples between two looks at the levels
const SPREAD = [0.0053, 0.0089, 0.0137, 0.0211]; // seconds of the four stages that spread a hit out
const SHIFT = 1.07; // the other side: never the same
const finite = (x) => (Number.isFinite(x) ? x : 0);
const smooth = (x) => x * x * (3 - 2 * x);
const block = () => new Float64Array(BLOCK);
const WAY = block(), GATE = block(), INTO = [block(), block()], X = [block(), block()], DIRECT = block();

/** One line of memory. A time that changes is faded over to, or, where the speed of a tape changes, run up to. */
class Line {
  constructor(rate) {
    this.buffer = new Float32Array(Math.ceil((LONGEST + 0.1) * rate));
    this.time = 0;
    this.speed = 0;
    this.old = 0;
    this.fade = 1;
  }

  read(at, delay, shift, out, frames) {
    const { buffer } = this, n = buffer.length;
    if (!shift && delay === floor(delay)) {
      let i = at - delay;
      if (i < 0) i += n;
      for (let k = 0; k < frames; k++) { out[k] = buffer[i]; if (++i === n) i = 0; }
      return;
    }
    for (let k = 0; k < frames; k++) {
      const d = delay + (shift ? shift[k] : 0), whole = d | 0, f = d - whole;
      let i = at + k - whole;
      if (i < 0) i += n; else if (i >= n) i -= n;
      const b = buffer[i], a = buffer[i + 1 === n ? 0 : i + 1], c = buffer[i ? i - 1 : n - 1], e = buffer[i < 2 ? i + n - 2 : i - 2];
      out[k] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (e - a + 3 * (b - c))));
    }
  }
}

/** Four all-passes: a hit becomes a soft cloud and loses nothing. On the average they are `late` samples late. */
class Haze {
  constructor(rate, shift) { this.stages = SPREAD.map((s) => ({ line: new Float64Array(Math.ceil(s * shift * rate)), length: 1, at: 0 })); this.late = 0; }

  /** Short echoes have no room for a long cloud */
  size(time) { return min(1, (0.4 * time) / this.stages.reduce((sum, { line }) => sum + line.length, 0)); }

  fit(time) {
    const scale = this.scale = this.size(time);
    this.late = 0;
    for (const stage of this.stages) { stage.length = max(1, floor(stage.line.length * scale)); stage.at = 0; stage.line.fill(0); this.late += stage.length; }
  }

  run(x, frames) {
    for (const stage of this.stages) {
      const { line, length } = stage;
      let { at } = stage;
      for (let i = 0; i < frames; i++) {
        const late = line[at], w = x[i] + late * 0.6;
        line[at] = w;
        if (++at === length) at = 0;
        x[i] = late - w * 0.6;
      }
      stage.at = at;
    }
  }
}

/** Two poles without a peak: lows or highs. `soft`: 1.41 bends as late as it can, 2 soon and gently. Stays calm while it is moved. */
class Cut {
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

export class Echo {
  constructor(rate) {
    this.rate = rate;
    this.lines = [new Line(rate), new Line(rate)];
    this.hazes = [new Haze(rate, 1), new Haze(rate, SHIFT)];
    this.entries = [new Cut(), new Cut()];
    this.tops = [new Cut(), new Cut()];
    this.used = 0;
    this.gates = [];
    this.gate = 1; // how far the way in is open
    this.toGate = 1;
    this.reset();
  }

  reset() {
    for (const line of this.lines) { line.buffer.fill(0, 0, min(this.used, line.buffer.length)); line.time = 0; line.fade = 1; line.speed = 0; }
    for (const cut of [...this.entries, ...this.tops]) { cut.a = 0; cut.b = 0; }
    this.at = 0;
    this.used = 0;
    this.high = [0, 0]; // high cut
    this.under = [0, 0]; // floor of the character
    this.blend = 0; // how much of what is heard comes through the haze
    this.cloud = false; // it is there, filled or filling
    this.fill = 1;
    this.warm = 0; // frames until it has filled
    this.sway = 0;
    this.phase = [0, 0, 0];
    this.now = null; // the settings as they stand, null before the first block
    this.power = 0; // of the sound that comes in
    this.crest = 0;
    this.aligned = false;
    this.held = 1; // what ducking leaves
    this.slope = this.sum = this.part = this.before = 0;
    this.stop = 0;
    this.lead = 1;
    this.quiet = false;
  }

  /** Stop: the echoes end within 10 ms, a sound that goes on starts new ones */
  end() { if (this.now) this.stop = 1; else this.reset(); }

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

  aim(s) {
    const { rate } = this, character = characterOf(s.model), seconds = s.time, mix = mixOf(s.wet), top = topOf(character, seconds);
    const pole = (hz) => (hz > 0 ? 1 - exp((-TAU * hz) / rate) : 0), warp = (hz) => tan((PI * min(hz, 0.45 * rate)) / rate);
    return {
      dry: mix.dry, wet: mix.wet, width: (1 - s.width) / 2, ping: s.pingPong, fb: feedbackOf({ feedbackLeft: s.feedback }),
      high: s.highCut >= OPEN ? 1 : pole(s.highCut), top: top ? 1 : 0, topAt: warp(top || 9000), soft: character.soft, low: s.lowCut > 20 ? 1 : 0, lowAt: warp(max(20, s.lowCut)),
      floor: pole(character.floor), drive: character.drive, lean: character.lean,
      slow: (character.sway[0] * Math.SQRT2 * rate) / (TAU * SLOW), fast: (character.sway[1] * rate) / (TAU * FAST[0]), duck: (s.duck * DUCKED * Math.LN10) / 20,
    };
  }

  /** Worked out only when something was turned */
  goalOf(s) {
    const { said } = this;
    if (said) { let same = true; for (const key in s) if (s[key] !== said[key]) { same = false; break; } if (same) return this.goal; }
    this.said = { ...s };
    return (this.goal = this.aim(s));
  }

  /** One block nearer to where the settings stand. What stands there already is handed on as it is. */
  toward(from, goal, share) {
    if (from === goal) return goal;
    const next = {};
    let there = true;
    for (const key in goal) { const gap = goal[key] - from[key]; if (abs(gap) < 1e-7) next[key] = goal[key]; else { next[key] = from[key] + gap * share; there = false; } }
    return there ? goal : next;
  }

  /** Speed of the tape: a slow wave and two fast ones, in samples of delay */
  wander(v, p, frames) {
    const { rate, phase } = this, rates = [SLOW, ...FAST];
    if (this.song !== undefined && this.song !== null) { rates.forEach((hz, i) => { phase[i] = (this.song * hz) % 1; }); this.song = null; }
    const slow0 = p.slow, fast0 = p.fast, a = 1 - exp(-1 / (0.03 * rate));
    let { sway } = this;
    for (let i = 0; i < frames; i++) {
      const k = (i + 1) / frames, at = i / rate;
      const goal = (slow0 + (v.slow - slow0) * k) * sin(TAU * (phase[0] + at * rates[0])) + (fast0 + (v.fast - fast0) * k) * (sin(TAU * (phase[1] + at * rates[1])) + 0.7 * sin(TAU * (phase[2] + at * rates[2])));
      if (this.before > 0) { this.before--; sway = 0; }
      else sway += (goal - sway) * a;
      WAY[i] = sway;
    }
    this.sway = sway;
    for (let i = 0; i < 3; i++) phase[i] = (phase[i] + (frames * rates[i]) / rate) % 1;
  }

  /** The way in, sample by sample. Returns false when it is open all the time. */
  open(frames) {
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
      GATE[i] = smooth(this.gate);
    }
    for (const gate of gates) gate[0] -= frames;
    return true;
  }

  /** @param s { time seconds, model, feedback, pingPong, wet, highCut, lowCut, duck, width } */
  process(input, output, s) {
    const [inL, inR = inL] = input, [outL, outR] = output, frames = inL.length, { rate, lines } = this;
    const goal = this.goalOf(s), v = this.now ? this.toward(this.now, goal, 1 - exp(-frames / (0.012 * rate))) : goal, p = this.now || v;
    this.now = v;
    this.used = min(lines[0].buffer.length, this.used + frames);

    const tape = characterOf(s.model).sway[0] > 0, haze = characterOf(s.model).haze > 0, time = tape ? s.time * rate : max(BLOCK * 2, Math.round(s.time * rate));
    const sways = v.slow > 1e-6 || v.fast > 1e-6 || abs(this.sway) > 1e-6;
    if (sways) this.wander(v, p, frames);
    if (haze && !this.cloud) {
      this.cloud = true;
      this.hazes.forEach((h) => h.fit(time));
      this.blend = this.fill = this.used <= frames ? 1 : 0;
      this.warm = this.blend ? 0 : this.hazes[1].late + floor(0.03 * rate);
    }
    const spreads = haze && this.hazes[0].scale === this.hazes[0].size(time); // else the cloud goes first and comes back in another size

    for (let c = 0; c < 2; c++) {
      const line = lines[c], x = X[c];
      if (!line.time) line.time = time;
      if (tape) {
        // The speed of a tape has weight: it is run up to, and the sound bends on the way. What was being faded is done with first.
        if (line.time !== time) {
          const from = line.time, acceleration = 1 - exp(-1 / (0.005 * rate));
          for (let i = 0; i < frames; i++) {
            const speed = max(-0.5, min(0.5, (time - line.time) / (0.12 * rate)));
            line.speed += (speed - line.speed) * acceleration;
            line.time = abs(time - line.time) < 0.01 ? time : line.time + line.speed;
            DIRECT[i] = (sways ? WAY[i] : 0) + line.time - from;
          }
          line.read(this.at, from, DIRECT, x, frames);
        } else line.read(this.at, line.time, sways ? WAY : null, x, frames);
      } else {
        line.speed = 0;
        if (line.time !== time && line.fade === 1) { line.old = line.time; line.time = time; line.fade = 0; }
        line.read(this.at, line.time, sways ? WAY : null, x, frames);
      }
      line.fadeFrom = line.fade;
      if (line.fade < 1) {
        const step = 1 / (0.03 * rate);
        line.read(this.at, line.old, sways ? WAY : null, DIRECT, frames);
        for (let i = 0; i < frames; i++) { line.fade = min(1, line.fade + step); x[i] = DIRECT[i] + (x[i] - DIRECT[i]) * smooth(line.fade); }
      }
    }
    if (this.cloud) this.spread(spreads, sways, frames);
    this.around(v, p, frames);

    // Into the lines: what the notes let in, without its lows
    const gated = this.open(frames), a = INTO[0], b = INTO[1], fresh = this.lead < 1;
    for (let i = 0; i < frames; i++) {
      let g = gated ? GATE[i] : 1;
      if (fresh) { this.lead = min(1, this.lead + 1 / (0.01 * rate)); g *= this.lead; }
      a[i] = finite(inL[i]) * g;
      b[i] = finite(inR[i]) * g;
    }
    if (p.low > 0 || v.low > 0) for (let c = 0; c < 2; c++) {
      const x = INTO[c], whole = v.low === 1 && p.low === 1;
      if (!whole) DIRECT.set(x);
      this.entries[c].run(x, p.lowAt, v.lowAt, Math.SQRT2, true, frames);
      if (!whole) for (let i = 0; i < frames; i++) { const k = p.low + ((v.low - p.low) * (i + 1)) / frames; x[i] = DIRECT[i] + (x[i] - DIRECT[i]) * k; }
    }
    const [l, r] = X, A = lines[0].buffer, B = lines[1].buffer, n = A.length;
    let { at } = this;
    for (let i = 0; i < frames; i++) {
      const k = (i + 1) / frames, ping = p.ping + (v.ping - p.ping) * k, fb = p.fb + (v.fb - p.fb) * k, stay = 1 - ping;
      // Side to side: everything goes in on the left, as loud as it is on both sides together
      A[at] = a[i] * stay + (a[i] + b[i]) * Math.SQRT1_2 * ping + held(fb * (l[i] * stay + r[i] * ping));
      B[at] = b[i] * stay + held(fb * (r[i] * stay + l[i] * ping));
      if (++at === n) at = 0;
    }
    this.at = at;
    this.mix(inL, inR, outL, outR, v, p, frames);
    if (!Number.isFinite(l[frames - 1] + r[frames - 1])) { this.used = n; this.reset(); }
  }

  /** The haze: read earlier by as much as it is late, and faded in once it has filled */
  spread(on, sways, frames) {
    const step = 1 / (0.03 * this.rate);
    this.warm = max(0, this.warm - frames);
    for (let c = 0; c < 2; c++) {
      const line = this.lines[c], haze = this.hazes[c], x = X[c];
      line.read(this.at, max(2 * BLOCK, line.time - haze.late), sways ? WAY : null, DIRECT, frames);
      if (line.fadeFrom < 1) { line.read(this.at, max(2 * BLOCK, line.old - haze.late), sways ? WAY : null, GATE, frames); for (let i = 0; i < frames; i++) { const k = smooth(min(1, line.fadeFrom + (1 + i) * step)); DIRECT[i] = GATE[i] + (DIRECT[i] - GATE[i]) * k; } }
      // It fills without a bang, which would ring on in it
      if (this.fill < 1) { const rise = 1 / (0.02 * this.rate); for (let i = 0; i < frames; i++) DIRECT[i] *= smooth(min(1, this.fill + (i + 1) * rise)); if (c) this.fill = min(1, this.fill + frames * rise); }
      haze.run(DIRECT, frames);
      let { blend } = this;
      for (let i = 0; i < frames; i++) { if (!this.warm) blend = on ? min(1, blend + step) : max(0, blend - step); x[i] += (DIRECT[i] - x[i]) * smooth(blend); }
      if (c) this.blend = blend;
    }
    if (!on && this.blend === 0) this.cloud = false;
  }

  /** Once round: what the character does to it */
  around(v, p, frames) {
    for (let c = 0; c < 2; c++) {
      const x = X[c];
      if (v.drive > 1e-4 || p.drive > 1e-4 || v.lean > 1e-5) {
        const drive = v.drive, lean = v.lean;
        if (drive > 1e-3) for (let i = 0; i < frames; i++) { const y = fastTanh(x[i] * drive) / drive; x[i] = y + lean * y * y; }
      }
      if (v.top > 0) {
        const whole = v.top === 1 && p.top === 1;
        if (!whole) DIRECT.set(x);
        this.tops[c].run(x, p.topAt, v.topAt, v.soft, false, frames);
        if (!whole) for (let i = 0; i < frames; i++) { const k = p.top + ((v.top - p.top) * (i + 1)) / frames; x[i] = DIRECT[i] + (x[i] - DIRECT[i]) * k; }
      }
      if (v.high < 1 || p.high < 1) {
        let y = this.high[c];
        for (let i = 0; i < frames; i++) { y += (p.high + ((v.high - p.high) * (i + 1)) / frames) * (x[i] - y); x[i] = y; }
        this.high[c] = abs(y) < 1e-20 ? 0 : y;
      } else this.high[c] = x[frames - 1];
      if (v.floor > 1e-7 || p.floor > 1e-7) {
        let y = this.under[c];
        const pole = v.floor;
        for (let i = 0; i < frames; i++) { y += pole * (x[i] - y); x[i] -= y; }
        this.under[c] = abs(y) < 1e-20 ? 0 : y;
      } else this.under[c] = 0;
    }
  }

  mix(inL, inR, outL, outR, v, p, frames) {
    const { rate } = this, [l, r] = X, ducks = v.duck > 1e-5 || p.duck > 1e-5;
    const follow = (seconds) => 1 - exp(-STEP / (seconds * rate)), rise = follow(0.004), fall = follow(0.04), back = follow(0.012), out = follow(0.07), hold = 1 - follow(2.5);
    // Meter in song samples, carrying unfinished windows across render blocks. Each window sets the next ramp.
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
        const cross = (r[i] - l[i]) * width;
        outL[i] = finite(inL[i]) * dry + (l[i] + cross) * wet;
        if (outR) outR[i] = finite(inR[i]) * dry + (r[i] - cross) * wet;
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

const SLOW = 0.7, FAST = [6.3, 10.1]; // Hz at which a tape wanders
const GLIDE = 0.004; // seconds in which the way in opens and closes: it is done when the note begins
/** Feedback stays below full scale, and rounds off instead of breaking */
const held = (x) => (x > 0.8 ? 0.8 + 0.18 * fastTanh((x - 0.8) / 0.18) : x < -0.8 ? -0.8 - 0.18 * fastTanh((-x - 0.8) / 0.18) : x);
