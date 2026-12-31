/**
 * The pedals. Each has `process(left, right, n, knob, song)`: it works in place, `knob(name)` is the smoothed value of a knob.
 * Those that clip run at eight times the rate and come out LATE samples later; the board keeps that delay when they are off.
 *
 * `light` is what its lamp shows, 0 to 1: how far a gate is open, where a wah stands, how much is held down.
 *
 * Levels: what clips is brought back to about the loudness that came in at the noon of a guitar (see LOUD), so stepping on a
 * pedal changes the sound and the Level knob is for making it stand out.
 */
import { Oversampler, oversamplingLatency } from '../oversampler.js';
import { fastTanh } from '../fast-tanh.js';
import { Biquad, Line, Pole, gainOf, mixed } from './parts.js';
import { DELAY_BEATS, TREMOLO_BEATS } from './params.js';

/** dB that bring each of them back to the loudness that came in, with Gain at 0, a half and 1. Measured on the electric guitar. */
export const LOUD = { drive: [-4.5, -10.7, -13], dist: [-11.1, -16.3, -16.7], fuzz: [-11.4, -13.1, -13.3], amp0: [-4.6, -12.1, -15.9], amp1: [-14.8, -16.8, -17.3], amp2: [-16.4, -16.6, -16.7] };
const evened = ([low, half, high], g) => low + (4 * half - 3 * low - high) * g + (2 * low + 2 * high - 4 * half) * g * g;

const TIMES = 8;
export const LATE = oversamplingLatency(TIMES);
const TAU = 2 * Math.PI;
const pair = (make) => [make(0), make(1)];

class Gate {
  constructor(rate) { this.rate = rate; this.env = 0; this.gain = 1; this.open = true; }
  process(l, r, n, knob) {
    const on = gainOf(knob('Level')), off = on * 0.5, fall = Math.exp(-1 / (0.03 * this.rate)), up = 1 - Math.exp(-1 / (0.0008 * this.rate)), down = 1 - Math.exp(-1 / (0.045 * this.rate));
    for (let i = 0; i < n; i++) {
      this.env = Math.max(Math.abs(l[i]), Math.abs(r[i]), this.env * fall);
      if (this.env > on) this.open = true; else if (this.env < off) this.open = false;
      this.gain += ((this.open ? 1 : 0) - this.gain) * (this.open ? up : down);
      l[i] *= this.gain; r[i] *= this.gain;
    }
    this.light = this.gain;
  }
}

class Comp {
  constructor(rate) { this.rate = rate; this.env = 0; this.gain = 1; }
  process(l, r, n, knob) {
    const sustain = knob('Sustain'), at = gainOf(-14 - 26 * sustain), power = -0.85, makeup = gainOf(knob('Level') + 3 + 13 * sustain);
    const rise = 1 - Math.exp(-1 / (0.004 * this.rate)), fall = 1 - Math.exp(-1 / (0.14 * this.rate));
    for (let i = 0; i < n; i++) {
      const v = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      this.env += (v - this.env) * (v > this.env ? rise : fall);
      const gain = makeup * (this.env > at ? (this.env / at) ** power : 1);
      l[i] *= gain; r[i] *= gain;
    }
    this.light = Math.min(1, (this.env / at) ** power);
  }
}

/** The rocker of a wah: `Pos` is the foot, `Touch` lets the strike of the string do it. */
class Wah {
  constructor(rate) { this.rate = rate; this.env = 0; this.pos = 0; this.s = pair(() => [0, 0]); }
  process(l, r, n, knob) {
    const foot = knob('Pos'), touch = knob('Touch'), rise = 1 - Math.exp(-1 / (0.006 * this.rate)), fall = 1 - Math.exp(-1 / (0.16 * this.rate));
    for (let from = 0; from < n; from += 16) {
      const to = Math.min(n, from + 16);
      for (let i = from; i < to; i++) { const v = Math.max(Math.abs(l[i]), Math.abs(r[i])); this.env += (v - this.env) * (v > this.env ? rise : fall); }
      this.pos += (Math.min(1, foot + touch * Math.min(1, this.env * 5)) - this.pos) * 0.35;
      const g = Math.tan(Math.PI * mixed(380, 2300, this.pos) / this.rate), k = 0.2 + 0.1 * this.pos, d = 1 / (1 + g * (g + k));
      for (let c = 0; c < 2; c++) {
        const x = c ? r : l, s = this.s[c];
        for (let i = from; i < to; i++) {
          const v3 = x[i] - s[1], band = d * (s[0] + g * v3), low = s[1] + g * band;
          s[0] = 2 * band - s[0]; s[1] = 2 * low - s[1];
          x[i] = 1.5 * k * 3.2 * band + 0.35 * low;
        }
      }
    }
    for (const s of this.s) for (let j = 0; j < 2; j++) if (Math.abs(s[j]) < 1e-18) s[j] = 0;
    this.light = this.pos;
  }
}

/** What a clipping pedal shares: filters around a curve that runs at eight times the rate. */
class Clip {
  constructor(rate) {
    this.rate = rate;
    this.over = pair(() => new Oversampler(TIMES));
    this.inner = pair(() => ({ pre: new Pole(rate * TIMES), post: new Pole(rate * TIMES), dc: new Pole(rate * TIMES).set(12) }));
    this.eq = pair(() => [new Biquad(rate), new Biquad(rate), new Biquad(rate)]);
    this.gain = null;
  }

  process(l, r, n, knob) {
    const s = this.settings(knob), last = this.gain ?? s.gain, step = (s.gain - last) / (n * TIMES);
    this.gain = s.gain;
    for (let c = 0; c < 2; c++) {
      const x = c ? r : l, high = this.over[c].up(x);
      this.inner[c].pre.set(s.pre); this.inner[c].post.set(s.post);
      this.shape(high, n * TIMES, last, step, this.inner[c], s);
      this.over[c].down(x);
      s.tone(this.eq[c]);
      for (const eq of this.eq[c]) eq.run(x, n);
      for (let i = 0; i < n; i++) x[i] *= s.level;
    }
  }
}

/** Overdrive: only what lies over 700 Hz is pushed into soft diodes, the string itself stays underneath. */
class Drive extends Clip {
  settings(knob) {
    const g = knob('Gain'), tone = knob('Tone');
    return { gain: mixed(4, 190, g), pre: 700, post: mixed(9000, 5200, g), level: gainOf(knob('Level') + evened(LOUD.drive, g)),
      tone: ([a, b, c]) => { a.set('low', mixed(1500, 9000, tone), 0.6); b.set('high', 60); c.set('peak', 800, 0.7, 2); } };
  }
  shape(x, n, gain, step, { pre, post }) {
    for (let i = 0; i < n; i++, gain += step) { const v = x[i]; x[i] = v + post.low(0.35 * fastTanh(pre.high(v) * gain)); }
  }
}

/** Distortion: everything is pushed into hard diodes. The more gain, the less is left of the top before them. */
class Dist extends Clip {
  settings(knob) {
    const g = knob('Gain'), tone = knob('Tone');
    return { gain: mixed(8, 900, g), pre: 95, post: mixed(12000, 5500, g), level: gainOf(knob('Level') + evened(LOUD.dist, g)),
      tone: ([a, b, c]) => { a.set('low', mixed(1300, 11000, tone), 0.7); b.set('high', 70); c.set('peak', 1100, 0.8, 1.5); } };
  }
  shape(x, n, gain, step, { pre, post }) {
    for (let i = 0; i < n; i++, gain += step) {
      const v = pre.high(x[i]) * gain, v2 = v * v;
      x[i] = post.low(0.6 * v / Math.sqrt(Math.sqrt(1 + v2 * v2)));
    }
  }
}

/** Fuzz: two transistors on a tired battery. One side of the wave folds over first, and what is quiet drops out. */
class Fuzz extends Clip {
  settings(knob) {
    const g = knob('Gain'), tone = knob('Tone');
    return { gain: mixed(20, 1400, g), pre: 45, post: 7000, level: gainOf(knob('Level') + evened(LOUD.fuzz, g)),
      tone: ([a, b, c]) => { a.set('low', mixed(1600, 9000, tone), 0.7); b.set('lowshelf', 220, 0.7, 4 - 9 * tone); c.set('peak', 750, 0.6, -5); } };
  }
  shape(x, n, gain, step, { pre, post, dc }) {
    for (let i = 0; i < n; i++, gain += step) {
      const v = pre.high(x[i]) * gain, first = fastTanh(v * 0.5 + 0.35) - 0.3364, quiet = first * first;
      x[i] = dc.high(post.low(0.55 * fastTanh(3.2 * first * quiet / (quiet + 0.004))));
    }
  }
}

/** Speakers as a row of filters: [type, Hz, Q, dB]. A close microphone, a little off the middle of the cone. */
const CABS = [
  [['high', 95, 0.8], ['peak', 140, 1.1, 2.5], ['peak', 480, 0.9, -3], ['peak', 2300, 1.1, 3], ['peak', 3600, 3, 1.5], ['low', 4800, 0.85], ['low', 5200, 0.65]],
  [['high', 80, 0.9], ['peak', 120, 1.2, 3], ['peak', 420, 0.8, -3], ['peak', 2500, 1, 2.5], ['peak', 3600, 4, -2], ['low', 4400, 0.85], ['low', 4700, 0.65]],
  [['high', 72, 1.1], ['peak', 105, 1, 5], ['peak', 420, 0.8, -3], ['peak', 1500, 0.8, -1.5], ['peak', 2700, 1.3, 2.5], ['low', 3900, 0.85], ['low', 4200, 0.65]],
];

/** An amplifier with its speaker: two valve stages, the tone knobs, a power stage. Voices: clean, crunch, lead. */
const VOICES = [
  { low: 40, gain: [1.2, 14], second: 1, top: 9000, power: 1.2 },
  { low: 85, gain: [5, 95], second: 2.2, top: 7500, power: 1.5 },
  { low: 105, gain: [25, 520], second: 3.4, top: 6500, power: 1.7 },
];
class Amp extends Clip {
  constructor(rate) {
    super(rate);
    this.eq = pair(() => Array.from({ length: 4 + CABS[0].length }, () => new Biquad(rate)));
    this.mid = pair(() => new Pole(rate * TIMES));
  }
  settings(knob) {
    const voice = VOICES[Math.round(knob('Voice'))], g = knob('Gain'), cab = CABS[Math.round(knob('Cab')) - 1], turn = (name) => (knob(name) - 0.5) * 2;
    return {
      gain: mixed(voice.gain[0], voice.gain[1], g), pre: voice.low, post: voice.top, voice,
      level: gainOf(knob('Level') + evened(LOUD[`amp${Math.round(knob('Voice'))}`], g)),
      tone: (eq) => {
        eq[0].set('lowshelf', 130, 0.7, 9 * turn('Bass'));
        eq[1].set('peak', 620, 0.6, 8 * turn('Mid') - 2);
        eq[2].set('highshelf', 2600, 0.7, 9 * turn('Treble') + 1.5);
        eq[3].set('high', 45);
        for (let i = 0; i < CABS[0].length; i++) if (cab) eq[4 + i].set(...cab[i]); else eq[4 + i].set('peak', 1000, 1, 0);
      },
    };
  }
  shape(x, n, gain, step, { pre, post, dc }, { voice: { second, power } }) {
    for (let i = 0; i < n; i++, gain += step) {
      // A valve bends one side sooner than the other: that is where its even overtones come from
      const one = post.low(fastTanh(pre.high(x[i]) * gain + 0.22) - 0.2165);
      const two = fastTanh(-one * second * 1.6 + 0.12) - 0.1194;
      x[i] = -dc.high(fastTanh(two * power) / power);
    }
  }
}

class Chorus {
  constructor(rate) { this.rate = rate; this.lines = pair(() => new Line(rate * 0.03)); this.phase = 0; }
  process(l, r, n, knob) {
    const step = knob('Rate') / this.rate, depth = knob('Depth') * 0.0032 * this.rate, base = 0.0075 * this.rate, mix = knob('Mix'), dry = Math.cos(mix * Math.PI * 0.25), wet = Math.sin(mix * Math.PI * 0.5) * 0.75;
    const [a, b] = this.lines;
    for (let i = 0; i < n; i++) {
      this.phase = (this.phase + step) % 1;
      a.push(l[i]); b.push(r[i]);
      const s = Math.sin(TAU * this.phase), c = Math.cos(TAU * this.phase);
      l[i] = dry * l[i] + wet * a.read(base + depth * s);
      r[i] = dry * r[i] + wet * b.read(base + depth * c);
    }
    this.light = 0.5 + 0.5 * Math.sin(TAU * this.phase);
  }
  slept(seconds, knob) { this.phase = (this.phase + seconds * knob('Rate')) % 1; }
}

class Phaser {
  constructor(rate) { this.rate = rate; this.phase = 0; this.s = pair(() => new Float64Array(6)); }
  process(l, r, n, knob) {
    const step = knob('Rate') / this.rate, depth = knob('Depth'), edge = knob('Edge'), level = 1 / (1 + edge * 0.45);
    for (let from = 0; from < n; from += 8) {
      const to = Math.min(n, from + 8);
      this.phase = (this.phase + step * (to - from)) % 1;
      for (let c = 0; c < 2; c++) {
        const x = c ? r : l, s = this.s[c], sweep = 0.5 + 0.5 * Math.sin(TAU * (this.phase + c * 0.08));
        const t = Math.tan(Math.PI * mixed(260, 260 * (1 + 9 * depth), sweep) / this.rate), k = (t - 1) / (t + 1);
        for (let i = from; i < to; i++) {
          let v = x[i] + edge * s[4];
          for (let j = 0; j < 4; j++) { const y = k * v + s[j]; s[j] = v - k * y; v = y; }
          s[4] = v + 1e-20;
          x[i] = level * (x[i] + v) * 0.8;
        }
      }
    }
    this.light = 0.5 + 0.5 * Math.sin(TAU * this.phase);
  }
  slept(seconds, knob) { this.phase = (this.phase + seconds * knob('Rate')) % 1; }
}

/** Always on the beat, and at the same place of the bar in every take. */
class Trem {
  constructor(rate) { this.rate = rate; this.gain = null; }
  process(l, r, n, knob, { beats, perSample }) {
    const note = TREMOLO_BEATS[Math.round(knob('Note'))], depth = knob('Depth'), ease = 1 - Math.exp(-1 / (0.004 * this.rate));
    for (let i = 0; i < n; i++) {
      const wave = 0.5 - 0.5 * Math.cos(TAU * (((beats + i * perSample) / note) % 1)); // loudest on the beat
      const goal = (1 - depth * wave ** 0.8) * (1 + 0.35 * depth);
      this.gain = this.gain === null ? goal : this.gain + (goal - this.gain) * ease;
      l[i] *= this.gain; r[i] *= this.gain;
    }
    this.light = Math.min(1, this.gain);
  }
}

/** A tape echo: every repeat is a little darker and thinner than the one before, and it answers from the other side. */
class Delay {
  constructor(rate) { this.rate = rate; this.lines = pair(() => new Line(rate * 3.2)); this.low = pair(() => new Pole(rate).set(3600)); this.high = pair(() => new Pole(rate).set(140)); this.time = null; }
  process(l, r, n, knob, { bpm }) {
    const beats = DELAY_BEATS[Math.round(knob('Note'))], goal = Math.min(3, beats ? beats * 60 / bpm : 0.11) * this.rate, back = knob('Repeats'), mix = knob('Mix');
    const [a, b] = this.lines, ease = 1 - Math.exp(-1 / (0.09 * this.rate));
    this.time ??= goal;
    for (let i = 0; i < n; i++) {
      this.time += (goal - this.time) * ease;
      const x = this.high[0].high(this.low[0].low(a.read(this.time))), y = this.high[1].high(this.low[1].low(b.read(this.time * 1.004)));
      a.push(fastTanh(l[i] + back * (0.6 * x + 0.4 * y))); b.push(fastTanh(r[i] + back * (0.6 * y + 0.4 * x)));
      l[i] += mix * 1.1 * x; r[i] += mix * 1.1 * y;
    }
  }
}

/** The spring tank of an amplifier: a chirp that spreads the strike, then eight lines that feed each other. */
const LINES = [0.0297, 0.0371, 0.0411, 0.0437, 0.0523, 0.0593, 0.0671, 0.0733];
class Reverb {
  constructor(rate) {
    this.rate = rate;
    this.chirp = Array.from({ length: 14 }, () => [new Float64Array(8), 0]);
    this.wide = Math.max(1, Math.min(8, Math.round(rate / 12000)));
    this.lines = LINES.map((s) => new Line(s * rate * 1.05)); this.lengths = LINES.map((s) => Math.round(s * rate)); this.damp = LINES.map(() => new Pole(rate));
    this.before = [new Pole(rate).set(4200), new Pole(rate).set(180)]; this.v = new Float64Array(8);
  }
  process(l, r, n, knob) {
    const size = knob('Size'), mix = knob('Mix') * 1.15, seconds = mixed(0.7, 3.6, size), { v, lines, lengths, damp } = this;
    const back = LINES.map((s) => 10 ** (-3 * s / seconds));
    damp.forEach((d) => d.set(mixed(2600, 4800, size)));
    for (let i = 0; i < n; i++) {
      let x = this.before[1].high(this.before[0].low((l[i] + r[i]) * 0.5));
      for (const c of this.chirp) { const [z] = c, at = c[1], old = z[at], y = -0.6 * x + old; z[at] = x + 0.6 * y; c[1] = (at + 1) % this.wide; x = y; }
      let sum = 0;
      for (let j = 0; j < 8; j++) { v[j] = damp[j].low(lines[j].x[(lines[j].at - lengths[j] + 1) & lines[j].mask]) * back[j]; sum += v[j]; }
      sum *= 0.25;
      for (let j = 0; j < 8; j++) lines[j].push(v[j] - sum + (j & 1 ? -x : x) * 0.42);
      l[i] += mix * (v[0] + v[2] - v[4] + v[6] * 0.8); r[i] += mix * (v[1] - v[3] + v[5] + v[7] * 0.8);
    }
  }
}

export const MAKERS = { gate: Gate, comp: Comp, wah: Wah, drive: Drive, dist: Dist, fuzz: Fuzz, amp: Amp, chorus: Chorus, phaser: Phaser, trem: Trem, delay: Delay, reverb: Reverb };
/** A tail that rings on after the foot has left the switch */
export const RINGS = new Set(['delay', 'reverb']);
export const CLIPS = new Set(['drive', 'dist', 'fuzz', 'amp']);
