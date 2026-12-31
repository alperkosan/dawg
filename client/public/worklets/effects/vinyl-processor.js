/**
 * Vinyl: makes a sound seem to come off an old record.
 *
 * wear     narrows the sound from both ends and towards the middle, and roughens the groove
 * wow      slow pitch drift from a record that is not centred, once per turn
 * flutter  quick, small pitch wobble from a tired motor
 * crackle  dust and scratches, from a fizz too fine to pick apart to a rare thud
 * hiss     the noise of the surface; it breathes with the turn
 * follow   0 = crackle and hiss stay level, 1 = they rise and fall with the music
 * rpm      0 = 33, 1 = 45, 2 = 78 turns a minute: how fast the wow goes round and scratches return
 * wet      how much of all of it. Not a blend with the clean sound: that would phase against the drifting pitch
 * dark     takes the top down further than wear does, to about 1.3 kHz
 * level    dB on the way out, so that a record is as loud as the sound that was cut on it. Always the same for the same
 *          settings: it never follows the music
 *
 * The needle comes down with the first sound and is lifted by stop, or after 8 seconds without music, so an
 * idle channel is silent. The noise is the same every time the needle comes down: an export repeats exactly.
 *
 * Dust: each particle lifts the stylus, and a cartridge hears speed, not height. So a particle is one or a few
 * uneven bumps, as long as the particle is wide and the groove slow, sent through the playback curve: a spike of
 * about 0.1 ms and a slower swing back, mostly on one wall. It has no pitch of its own. Checked against recordings
 * of bare grooves at 33, 45 and 78.
 *
 * Latency: latencyOf() samples, the middle of the drift. EffectFactory.getLatencySamples repeats the maths.
 *
 * Messages in: record, reset, bypass, { type: 'before', on }: the clean sound instead, as late as the record, and
 * { type: 'watch', on }. Only while somebody watches it posts { type: 'spin', on, angle, bend, ticks: [{ angle, level }] }
 * about 45 times a second while the needle is down; bend is how far the pitch is off, in cents.
 */
import { gated } from '../idle-gate.js';
import { secondsBefore } from '../motion.js';
import { BlockDelay, Oversampler, oversamplingLatency } from '../oversampler.js';

const TURNS = [100 / 3 / 60, 45 / 60, 78 / 60]; // per second
const LIFT_AFTER = 8; // seconds
const SIZE = 4096; // delay line
const TAU = 2 * Math.PI;
const SPOTS = 32; // places round the record, each with its own amount of dirt
const MARKS = 32; // flaws that reach across several grooves and so come back every turn
const CUTS = 3; // the first of them are scratches
const LUMPS = 192; // bumps under or just ahead of the needle at one time
const BIGGEST = 13; // against the usual particle

// Room on either side for the drift and, at the top of flutter, for the motor to sag and catch up: no more than
// the knobs ask for, as it delays the whole channel.
const centre = (wow, flutter, wet, rate) =>
  8 + Math.round(wet * (0.0036 * wow + 0.0003 * flutter + 0.005 * Math.max(0, 4 * flutter - 3)) * rate);
const TRACE = oversamplingLatency(2) + 2;
export const latencyOf = ({ wow = 0, flutter = 0, wet = 1 }, rate) => centre(wow, flutter, wet, rate) + TRACE;

// Windowed sinc. A cubic loses several dB at the top halfway between samples.
const PHASES = 2048;
const sinc = new Float32Array(16 * PHASES);
for (let p = 0; p < PHASES; p++) {
  let sum = 0;
  for (let i = 0; i < 16; i++) {
    const x = Math.PI * (i - 7 - p / PHASES);
    sum += sinc[p * 16 + i] = x ? Math.sin(x) / x * (0.5 + 0.5 * Math.cos(x / 8)) : 1;
  }
  for (let i = 0; i < 16; i++) sinc[p * 16 + i] /= sum;
}

/** Both sides of the groove at once: they are read at the same place. */
function read(left, right, x, y, at, delay, step) {
  const last = SIZE - 16;
  for (let n = 0; n < x.length; n++) {
    delay += step;
    const place = at + n - delay;
    const k = Math.floor(place);
    const phase = Math.floor((place - k) * PHASES);
    if (!phase) {
      x[n] = left[k & (SIZE - 1)];
      y[n] = right[k & (SIZE - 1)];
      continue;
    }
    const from = (k - 7) & (SIZE - 1), taps = phase * 16;
    let l = 0, r = 0;
    if (from <= last) {
      for (let i = 0; i < 16; i++) {
        const w = sinc[taps + i];
        l += left[from + i] * w;
        r += right[from + i] * w;
      }
    } else {
      for (let i = 0; i < 16; i++) {
        const w = sinc[taps + i], j = (from + i) & (SIZE - 1);
        l += left[j] * w;
        r += right[j] * w;
      }
    }
    x[n] = l;
    y[n] = r;
  }
}

/** Low cut and high cut, 12 dB per octave each. */
class Band {
  constructor() { this.s = new Float64Array(4); }

  /** Where the cuts should be; worked out again only when they move. */
  aim(low, high) {
    if (low !== this.lowHz) { this.lowHz = low; this.lowAim = Math.tan((Math.PI * low) / sampleRate); }
    if (high !== this.highHz) { this.highHz = high; this.highAim = Math.tan((Math.PI * Math.min(high, sampleRate / 2.2)) / sampleRate); }
  }

  /** Silence after silence: the cuts move, nothing else does. */
  rest(low, high) {
    const { s } = this;
    if (s[0] !== 0 || s[1] !== 0 || s[2] !== 0 || s[3] !== 0) return false;
    this.aim(low, high);
    this.low = this.lowAim;
    this.high = this.highAim;
    return true;
  }

  /** The same cuts for two channels, side by side. */
  static both(one, two, x, y, low, high, shelf = 0) {
    one.aim(low, high);
    two.aim(low, high);
    const g = one.lowAim, G = one.highAim;
    if (one.low !== g || one.high !== G || two.low !== g || two.high !== G) {
      one.run(x, low, high, shelf);
      two.run(y, low, high, shelf);
      return;
    }
    const { s } = one, t = two.s;
    const a = 1 / (1 + g * (g + Math.SQRT2)), A = 1 / (1 + G * (G + Math.SQRT2));
    let s0 = s[0], s1 = s[1], s2 = s[2], s3 = s[3], t0 = t[0], t1 = t[1], t2 = t[2], t3 = t[3];
    for (let i = 0; i < x.length; i++) {
      const l = x[i], r = y[i];
      let v3 = l - s1, w3 = r - t1;
      let v1 = a * (s0 + g * v3), w1 = a * (t0 + g * w3);
      let v2 = s1 + g * v1, w2 = t1 + g * w1;
      s0 = 2 * v1 - s0;
      t0 = 2 * w1 - t0;
      s1 = 2 * v2 - s1;
      t1 = 2 * w2 - t1;
      const p = l - Math.SQRT2 * v1 - v2, q = r - Math.SQRT2 * w1 - w2;
      v3 = p - s3;
      w3 = q - t3;
      v1 = A * (s2 + G * v3);
      w1 = A * (t2 + G * w3);
      v2 = s3 + G * v1;
      w2 = t3 + G * w1;
      s2 = 2 * v1 - s2;
      t2 = 2 * w1 - t2;
      s3 = 2 * v2 - s3;
      t3 = 2 * w2 - t3;
      x[i] = v2 + shelf * (v2 - p);
      y[i] = w2 + shelf * (w2 - q);
    }
    s[0] = still(s0); s[1] = still(s1); s[2] = still(s2); s[3] = still(s3);
    t[0] = still(t0); t[1] = still(t1); t[2] = still(t2); t[3] = still(t3);
  }

  run(x, low, high, shelf = 0) {
    const s = this.s;
    this.aim(low, high);
    const g = this.lowAim, G = this.highAim;
    let lo = this.low ?? g, hi = this.high ?? G;
    const dl = (g - lo) / x.length, dh = (G - hi) / x.length;
    this.low = g;
    this.high = G;
    let a = 1 / (1 + g * (g + Math.SQRT2)), A = 1 / (1 + G * (G + Math.SQRT2));
    for (let i = 0; i < x.length; i++) {
      if (dl || dh) {
        lo += dl;
        hi += dh;
        a = 1 / (1 + lo * (lo + Math.SQRT2));
        A = 1 / (1 + hi * (hi + Math.SQRT2));
      }
      let v3 = x[i] - s[1];
      let v1 = a * (s[0] + lo * v3);
      let v2 = s[1] + lo * v1;
      s[0] = 2 * v1 - s[0];
      s[1] = 2 * v2 - s[1];
      const y = x[i] - Math.SQRT2 * v1 - v2;
      v3 = y - s[3];
      v1 = A * (s[2] + hi * v3);
      v2 = s[3] + hi * v1;
      s[2] = 2 * v1 - s[2];
      s[3] = 2 * v2 - s[3];
      // Leave some short wavelengths for the stylus to trace on a worn cut.
      x[i] = v2 + shelf * (v2 - y);
    }
    for (let k = 0; k < 4; k++) if (Math.abs(s[k]) < 1e-20) s[k] = 0;
  }
}

function still(x) { return Math.abs(x) < 1e-20 ? 0 : x; }

const WORN = 3000;
const PAST = 16; // samples of the groove behind the needle

// RIAA recording shelves at twice the sample rate. Playback uses their exact inverses.
function shelf(zero, pole, rate = 2 * sampleRate) {
  const c = 2 * rate;
  const d = 1 + c * pole;
  return [(1 + c * zero) / d, (1 - c * zero) / d, (1 - c * pole) / d];
}

class Wall {
  constructor() {
    this.band = new Band();
    this.line = new Float32Array(SIZE);
    this.full = new Float32Array(128);
    this.cut = new Float32Array(128);
    this.os = new Oversampler(2);
    this.dry = new BlockDelay(TRACE);
    this.bass = shelf(0.00318, 0.000318);
    this.treble = shelf(0.000075, 0.00000318);
    this.s = new Float64Array(5);
    this.history = new Float64Array(PAST + 256);
  }

  reset() {
    this.line.fill(0);
    this.band.s.fill(0);
    this.os.reset();
    this.dry.reset();
    this.s.fill(0);
    this.history.fill(0);
  }
}

/**
 * The needle in the groove. The walls are worked out side by side, which takes half the time of one after the other;
 * they lean opposite ways, so `k` has the other sign on the second.
 */
function trace(one, two, strength, drive) {
  const { full } = one, other = two.full;
  const clean = one.dry.push(full), pure = two.dry.push(other);
  const previous = one.strength ?? strength;
  one.strength = strength;
  if (!strength && !previous) {
    for (let i = 0; i < full.length; i++) { full[i] = clean[i]; other[i] = pure[i]; }
    return;
  }
  const high = one.os.up(full), over = two.os.up(other);
  const [a0, a1, a2] = one.bass, [b0, b1, b2] = one.treble;
  const { s, history: h } = one, { s: t, history: g } = two;
  const rate = 2 * sampleRate;
  const dc = TAU * 12 / rate;
  const step = (strength - previous) * drive / high.length;
  let k = previous * drive;
  let s0 = s[0], s1 = s[1], s2 = s[2], s3 = s[3], s4 = s[4], t0 = t[0], t1 = t[1], t2 = t[2], t3 = t[3], t4 = t[4];
  h.copyWithin(0, high.length, high.length + PAST);
  g.copyWithin(0, high.length, high.length + PAST);
  for (let i = 0; i < high.length; i++) {
    k += step;
    const x = high[i] * 0.101, X = over[i] * 0.101; // unity recording gain at 1 kHz
    const low = a0 * x + s0, deep = a0 * X + t0;
    s0 = a1 * x - a2 * low;
    t0 = a1 * X - a2 * deep;
    const u = b0 * low + s1, U = b0 * deep + t1;
    s1 = b1 * low - b2 * u;
    t1 = b1 * deep - b2 * U;
    h[PAST + i] = u;
    g[PAST + i] = U;

    // The contact point moves with wall velocity. Refine once at the displaced point.
    const here = PAST + i - 4, reach = k * rate, worn = Math.abs(k) * WORN;
    const v = h[here], V = g[here];
    const w = touch(h, here, reach, touch(h, here, reach, v)), W = touch(g, here, -reach, touch(g, here, -reach, V));
    // Only the tracing error goes through the playback filters. It is opposite on the two walls and would vanish
    // in mono, so a worn stylus adds some that is alike on both.
    const error = w - v + worn * v * v, fault = W - V + worn * V * V;
    s4 += dc * (error - s4);
    t4 += dc * (fault - t4);
    const y = error - s4, Y = fault - t4;
    const mid = (y + s2) / b0, half = (Y + t2) / b0;
    s2 = b2 * y - b1 * mid;
    t2 = b2 * Y - b1 * half;
    const out = (mid + s3) / a0, back = (half + t3) / a0;
    s3 = a2 * mid - a1 * out;
    t3 = a2 * half - a1 * back;
    high[i] = out / 0.101;
    over[i] = back / 0.101;
  }
  s[0] = s0; s[1] = s1; s[2] = s2; s[3] = s3; s[4] = s4;
  t[0] = t0; t[1] = t1; t[2] = t2; t[3] = t3; t[4] = t4;
  one.os.down(full);
  two.os.down(other);
  if (!strength) for (const wall of [one, two]) {
    wall.os.reset();
    wall.s.fill(0);
    wall.history.fill(0);
  }
  for (let i = 0; i < full.length; i++) { full[i] += clean[i]; other[i] += pure[i]; }
}

/** The groove where the needle touches it, given how fast it moves there. */
function touch(h, here, reach, speed) {
  let f = reach * speed, at = here;
  if (!(f >= -0.5 && f < 0.5)) { // further than to the nearest sample
    const d = Math.max(-2, Math.min(2, f)), m = Math.round(d);
    f = d - m;
    at += m;
  }
  const l = h[at - 1], c = h[at], r = h[at + 1];
  return c + 0.5 * f * (r - l + f * (r + l - 2 * c));
}

// Each excursion has zero mean delay, even the deep dip of a failing motor.
function excursion(phase) {
  const t = TAU * phase;
  return Math.sin(t) * (0.5 - 0.5 * Math.cos(t));
}

/** The playback curve, for both walls at once; unity at 1 kHz. */
function playback(L, R, s, [a0, a1, a2], [b0, b1, b2]) {
  let s0 = s[0], s1 = s[1], s2 = s[2], s3 = s[3];
  const unity = 1 / 0.101;
  for (let i = 0; i < L.length; i++) {
    const x = L[i] * unity, y = R[i] * unity;
    const l = a0 * x + s0, r = a0 * y + s1;
    s0 = a1 * x - a2 * l;
    s1 = a1 * y - a2 * r;
    const p = b0 * l + s2, q = b0 * r + s3;
    s2 = b1 * l - b2 * p;
    s3 = b1 * r - b2 * q;
    L[i] = p;
    R[i] = q;
  }
  s[0] = still(s0); s[1] = still(s1); s[2] = still(s2); s[3] = still(s3);
}

class VinylProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      // 1 the turntable runs from the beginning of the song, not from the first sound after a silence. Heard in files. 0: as before 31.12.2026
      { name: 'steady', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'wear', defaultValue: 0.35, minValue: 0, maxValue: 1 },
      { name: 'wow', defaultValue: 0.3, minValue: 0, maxValue: 1 },
      { name: 'flutter', defaultValue: 0.2, minValue: 0, maxValue: 1 },
      { name: 'crackle', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'hiss', defaultValue: 0.3, minValue: 0, maxValue: 1 },
      { name: 'follow', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'rpm', defaultValue: 0, minValue: 0, maxValue: 2 },
      { name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'dark', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'level', defaultValue: 0, minValue: -12, maxValue: 12 }
    ];
  }

  constructor(options) {
    super();
    this.bypassed = false;
    this.music = [new Wall(), new Wall()];
    this.dust = [0, 1].map(() => ({ band: new Band(), out: new Float32Array(128), pink: new Float64Array(3) }));
    this.poles = [0.99765, 0.963, 0.57].map((p) => p ** (44100 / sampleRate));
    this.rumble = new Band();
    this.deep = new Float32Array(128);
    // Bumps on their way to the needle: when (samples from this block), how wide before and after the top, how high
    this.lumps = 0;
    this.when = new Float64Array(LUMPS);
    this.rise = new Float64Array(LUMPS);
    this.fall = new Float64Array(LUMPS);
    this.left = new Float64Array(LUMPS);
    this.right = new Float64Array(LUMPS);
    this.bass = shelf(0.000318, 0.00318, sampleRate);
    this.treble = shelf(0.00000318, 0.000075, sampleRate);
    this.curve = new Float64Array(4);
    this.dirt = new Float64Array(SPOTS);
    this.marks = Array.from({ length: MARKS }, () => ({ away: 0, slide: 0, size: 0, wall: 0, turns: 0, of: 1 }));
    this.sway = new Float64Array(4);
    this.phases = new Float64Array(3);
    this.rub = new Float64Array(4);
    this.at = 0;
    this.wear = this.mono = this.dark = this.gain = null;
    this.before = this.clean = 0; // the clean sound: wanted, and how much of it is heard
    this.watched = false;
    this.needle = this.quiet = this.wait = this.sincePost = 0;
    this.down = false;
    this.ticks = [];
    // Offline gets both IDs at construction. Live inserts supply them when connected.
    this.record = options?.processorOptions?.settings?.record;
    this.past = secondsBefore(options);
    this.offline = Boolean(options?.processorOptions?.offline);
    this.rewind();
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.value);
      else if (data.type === 'before') this.before = data.on ? 1 : 0;
      else if (data.type === 'watch') this.watched = Boolean(data.on);
      else if (data.type === 'record' && !this.record) {
        this.record = data.record;
        this.rewind();
      } else if (data.type === 'reset' || data.type === 'flush') {
        this.down = false;
        this.wait = 0.15 * sampleRate;
        for (const wall of this.music) wall.reset();
      }
    };
  }

  rewind() {
    let seed = 20011;
    if (this.record) for (const c of this.record.join('/')) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
    this.seed = this.motor = seed || 1;
    this.lumps = this.ticks.length = 0;
    this.due = this.patch = this.crowd = 0;
    this.grit = 1;
    this.spot = 0;
    this.curve.fill(0);
    let near = this.gauss();
    for (let k = 0; k < SPOTS; k++) this.dirt[k] = near = 0.72 * near + 0.69 * this.gauss();
    for (let k = 0; k < MARKS; k++) this.mark(k, true);
    this.angle = this.wander = this.shake = 0;
    this.sag = -3 - 3 * this.jitter();
    this.duration = 1.25 + 0.2 * this.jitter();
    this.warp = this.jitter();
    this.ripple = this.jitter();
    this.sway.fill(0);
    for (let k = 0; k < 3; k++) this.phases[k] = TAU * this.jitter();
    this.rub.fill(0);
    this.rubbed = this.motor;
    this.delay = null;
    this.loud = this.loudest = this.hiss = this.dustGain = this.power = 0;
    this.bottom = this.top = 0;
    this.rumble.s.fill(0);
    for (const d of this.dust) {
      d.pink.fill(0);
      d.band.s.fill(0);
    }
  }

  random() {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    this.seed = x ^ (x << 5);
    return (this.seed >>> 0) / 4294967296;
  }

  gauss() {
    return Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(TAU * this.random());
  }

  // Dust settings must never change the pitch.
  jitter() {
    this.motor = (Math.imul(this.motor, 1664525) + 1013904223) >>> 0;
    return this.motor / 4294967296;
  }

  pitch(wow, flutter, wet, turns, n) {
    const dt = n / sampleRate;
    if (this.wander <= 0) {
      this.slow = 0.55 + this.jitter() * 0.67;
      this.wander += this.slow;
      this.lean = this.jitter() < 0.5 ? -1 : 1;
    }
    if (this.shake <= 0) {
      this.fast = 0.15 + this.jitter() * 0.12;
      this.shake += this.fast;
      this.tremor = this.jitter() < 0.5 ? -1 : 1;
    }
    this.wander -= dt;
    this.shake -= dt;
    this.sag += dt;
    if (this.sag >= this.duration) {
      this.sag = -4 - 5 * this.jitter();
      this.duration = 1.25 + 0.2 * this.jitter();
    }

    // Off centre is a true circle, but no record is flat: twice and three times a turn it also rises. And neither a
    // turntable nor its motor keeps to one rate: each swing strays in depth or in speed, so none is a steady tone.
    const { sway, phases } = this;
    for (let k = 0; k < 4; k++) {
      const keep = Math.exp(-dt / (k ? 0.35 : 4));
      sway[k] = keep * sway[k] + Math.sqrt(1 - keep * keep) * 2 * (this.jitter() + this.jitter() + this.jitter() - 1.5);
    }
    phases[0] = (phases[0] + TAU * 7.3 * dt * (1 + 0.22 * sway[1])) % TAU;
    phases[1] = (phases[1] + TAU * 4.6 * dt * (1 + 0.22 * sway[2])) % TAU;
    phases[2] = (phases[2] + TAU * 10.7 * dt * (1 + 0.22 * sway[3])) % TAU;
    const round = TAU * (this.angle + turns * dt);
    const drift = (0.0076 * (1 + 0.09 * sway[0]) * Math.sin(round) + 0.0011 * Math.sin(2 * round + TAU * this.warp)
      + 0.0005 * Math.sin(3 * round + TAU * this.ripple)) / turns
      + 0.0076 * this.lean * this.slow * excursion(this.wander / this.slow);
    const shake = 0.0017 * (1 + 0.35 * sway[2]) * Math.sin(phases[0]) / 7.3 + 0.001 * (1 + 0.35 * sway[3]) * Math.sin(phases[1]) / 4.6
      + 0.001 * (1 + 0.35 * sway[1]) * Math.sin(phases[2]) / 10.7 + 0.0022 * this.tremor * this.fast * excursion(this.shake / this.fast);
    const dip = this.sag > 0 ? -0.031 * this.duration * excursion(this.sag / this.duration) : 0;
    const motion = wow * drift + flutter * shake + Math.max(0, 4 * flutter - 3) * dip;
    const target = centre(wow, flutter, wet, sampleRate) + wet * motion * sampleRate / TAU;
    if (this.delay === null) {
      this.delay = target;
      this.transition = 0;
    } else if (wow !== this.wow || flutter !== this.flutter || turns !== this.turns || wet !== this.wet) {
      this.transition = 1 + Math.abs(target - this.delay) / (0.0055 * sampleRate); // long enough to get there
    }
    this.wow = wow;
    this.flutter = flutter;
    this.turns = turns;
    this.wet = wet;
    // Bound the read speed while moving to a new orbit, then let the motor take over.
    this.transition = Math.max(0, this.transition - dt);
    const limit = 0.0055 + 0.04 * Math.max(0, 1 - this.transition / 0.25);
    return Math.max(-limit, Math.min(limit, (target - this.delay) / n));
  }

  /** Where the turntable is now if it has run since the song began */
  runTo(wow, flutter, wet, turns, n) {
    for (let block = Math.round(((this.past + currentTime) * sampleRate) / n); block > 0; block--) {
      this.pitch(wow, flutter, wet, turns, n);
      this.angle = (this.angle + turns * n / sampleRate) % 1;
    }
    this.delay = null; // the needle comes down where the groove is
  }

  /** One bump. Widths in seconds; no narrower than the patch of vinyl the stylus rests on. */
  lump(at, height, wall, before, after) {
    const k = this.lumps;
    if (k === LUMPS) return;
    this.lumps++;
    before = Math.sqrt(before * before + 3.6e-10) * sampleRate;
    after = Math.sqrt(after * after + 3.6e-10) * sampleRate;
    this.when[k] = at + 3.2 * before;
    this.rise[k] = before;
    this.fall[k] = after;
    this.left[k] = height * Math.cos(wall);
    this.right[k] = height * Math.sin(wall);
  }

  /**
   * Which wall is hit, as an angle: 0 left, a quarter turn right, with a little of the opposite sign on the other.
   * Halfway between, both move together, which is sideways; the other way the stylus is lifted.
   */
  wall() {
    const which = this.random(), about = 0.13 * this.gauss();
    return which < 0.41 ? about - 0.14 : which < 0.82 ? TAU / 4 + 0.14 + about : which < 0.91 ? 2 * about - TAU / 8 : TAU / 8 + 2 * about;
  }

  /** `size` is 1 for the usual particle. Dirt is never one neat grain: the larger, the more uneven. */
  particle(at, size, gain, wall, speed) {
    size *= BIGGEST / (size + BIGGEST);
    const wide = (4e-6 + 10e-6 * size ** 0.3 * Math.exp(0.5 * this.gauss()) * this.grit) / speed;
    const height = gain * size * (this.random() < 0.8 ? 1 : -1);
    this.lump(at, height, wall, wide * (0.5 + 0.5 * this.random()), wide * (0.7 + 0.9 * this.random()));
    let more = size > 2 ? Math.floor((1 + Math.min(3, Math.sqrt(size))) * this.random() ** 3) : 0;
    let later = at;
    while (more--) {
      later += wide * sampleRate * (3 + 14 * this.random());
      this.lump(later, height * (0.05 + 0.35 * this.random() ** 2) * (this.random() < 0.7 ? 1 : -1), wall + 0.3 * this.gauss(),
        wide * (0.4 + 0.8 * this.random()), wide * (0.6 + 1.4 * this.random()));
    }
    // Now and then a big one throws the arm, which swings back ever slower and shakes the player: a dull thud
    if (size > 6.5 && this.random() < 0.35) {
      const thud = Math.abs(height) * (0.15 + 0.75 * this.random() ** 2), slow = 0.0011 * (0.7 + 0.8 * this.random());
      const arm = Math.sin(2 * wall) < 0.3 ? -TAU / 8 : TAU / 8;
      this.lump(at, thud, arm, slow * 0.6, slow);
      this.lump(at + 3.4 * slow * sampleRate, -0.6 * thud, arm, 1.3 * slow, 2.2 * slow);
      this.lump(at + 10 * slow * sampleRate, 0.3 * thud, arm, 2.6 * slow, 4.5 * slow);
    }
    if (size > 4) this.ticks.push({ angle: this.angle, level: Math.min(0.3, gain * size) });
  }

  /** A flaw across the grooves: it swells and fades over some turns, and slants, so it comes back a little early or late. */
  mark(k, old) {
    const m = this.marks[k], cut = k < CUTS;
    m.away = this.random(); // turns until the needle gets there
    m.slide = (this.random() - 0.5) * (cut ? 0.006 : 0.002);
    m.size = (cut ? 12 : 1.4) * Math.exp((cut ? 0.5 : 1.2) * this.gauss());
    m.wall = this.wall();
    m.of = 8 + Math.floor((cut ? 16 : 34) * this.random());
    m.turns = old ? 1 + Math.floor(m.of * this.random()) : m.of;
  }

  sprinkle(n, crackle, turns, speed) {
    // More dust is more of it, and larger pieces
    const gain = 0.0205 * crackle ** 1.2 * (1 + 0.3 * crackle);
    const usual = (20 + 400 * crackle ** 1.5) / sampleRate;
    const mono = turns === TURNS[2]; // before stereo a needle felt only the sideways part
    const place = this.angle * SPOTS, k = Math.floor(place) % SPOTS;
    if (k !== this.spot) {
      // The next groove passes nearly the same dirt. Change what lies half a turn away.
      this.spot = k;
      const far = (k + SPOTS / 2) % SPOTS;
      this.dirt[far] = 0.97 * this.dirt[far] + 0.243 * this.gauss();
    }
    const here = this.around(place, 0);
    let at = 0;
    for (;;) {
      if (this.patch <= 0) {
        // Dirt lies in smears and tufts; each has its own grain
        this.patch = -Math.log(1 - this.random()) * 0.03 * sampleRate;
        this.crowd = Math.exp(0.8 * this.gauss() - 0.32);
        this.grit = Math.exp(0.4 * this.gauss());
      }
      const density = usual * this.crowd * Math.exp(0.6 * here - 0.18);
      const until = Math.min(n - at, this.patch), next = this.due / density;
      if (next < until) {
        at += next;
        this.patch -= next;
        this.due = -Math.log(1 - this.random());
        const size = 0.5 * Math.exp(1.7 * this.gauss());
        this.particle(at, size, gain, mono ? TAU / 8 : this.wall(), speed);
      } else {
        at += until;
        this.patch -= until;
        this.due -= until * density;
        if (at >= n) break;
      }
    }

    const passed = turns * n / sampleRate;
    const lying = 4 + (MARKS - 4) * Math.min(1, 1.1 * crackle);
    for (let i = 0; i < MARKS; i++) {
      const m = this.marks[i];
      const away = m.away;
      m.away -= passed;
      if (m.away > 0) continue;
      if (i < lying) {
        const size = m.size * Math.sqrt(Math.sin(Math.PI * (m.turns - 0.5) / m.of)) * Math.exp(0.3 * this.gauss());
        const hard = i < CUTS ? gain * Math.min(1, 0.35 + 1.1 * crackle) : gain;
        let hit = away * n / passed;
        this.particle(hit, size, hard, mono ? TAU / 8 : m.wall + 0.1 * this.gauss(), speed);
        // A cut has torn edges
        for (let more = i < CUTS ? Math.floor(4 * this.random()) : 0; more--;) {
          hit -= Math.log(1 - this.random()) * 0.0016 * sampleRate;
          this.particle(hit, size * 0.4 * this.random(), hard, mono ? TAU / 8 : m.wall + 0.3 * this.gauss(), speed);
        }
      }
      if (--m.turns <= 0) this.mark(i, false);
      else m.away += 1 + m.slide * (1 + 0.6 * this.gauss());
    }
  }

  /** How dirty the record is round about here: 0 as usual, 1 clearly more. */
  around(place, shift) {
    const from = Math.floor(place), part = place - from, bend = part * part * (3 - 2 * part);
    const a = this.dirt[(from + shift) % SPOTS], b = this.dirt[(from + shift + 1) % SPOTS];
    return Math.max(-2, Math.min(2, a + bend * (b - a)));
  }

  /** The bumps under the needle, as the speed they move it with. */
  bumps(L, R, from, step) {
    const n = L.length, { when, rise: before, fall: after, left, right } = this;
    let kept = 0;
    for (let k = 0; k < this.lumps; k++) {
      const top = when[k], rise = before[k], fall = after[k], l = left[k], r = right[k];
      const end = top + 3.2 * fall, last = Math.min(n - 1, Math.floor(end));
      const up = 0.000075 * sampleRate / rise, down = 0.000075 * sampleRate / fall;
      for (let i = Math.max(0, Math.ceil(top - 3.2 * rise)); i <= last; i++) {
        const rising = i < top, u = (i - top) / (rising ? rise : fall);
        const y = -u * Math.exp(-0.5 * u * u) * (rising ? up : down) * (from + step * i);
        L[i] += y * l;
        R[i] += y * r;
      }
      if (end < n) continue;
      when[kept] = top - n;
      before[kept] = rise;
      after[kept] = fall;
      left[kept] = l;
      right[kept++] = r;
    }
    this.lumps = kept;
  }

  /** Loud, bright passages plough the groove as they are played: where it was worn, the needle scrapes along. */
  scrape(L, R, A, B, amount) {
    const { rub } = this, slope = sampleRate / 48000, fade = Math.exp(-1 / (0.0012 * sampleRate)), rise = 1 - Math.exp(-1 / (0.00007 * sampleRate));
    const loud = amount * slope ** 0.5; // the same per hertz at any rate
    let { rubbed } = this;
    let a = rub[0], b = rub[1], e = rub[2], f = rub[3];
    for (let i = 0; i < L.length; i++) {
      const x = Math.abs(A[i] - a) * slope, y = Math.abs(B[i] - b) * slope;
      a = A[i];
      b = B[i];
      e = x > e ? e + rise * (x - e) : e * fade;
      f = y > f ? f + rise * (y - f) : f * fade;
      rubbed = (Math.imul(rubbed, 1664525) + 1013904223) | 0;
      const one = rubbed / 2147483648;
      rubbed = (Math.imul(rubbed, 1664525) + 1013904223) | 0;
      const two = rubbed / 2147483648;
      // Hardly at all until the needle has trouble following
      L[i] += loud * one * e * e / (e + 0.05);
      R[i] += loud * two * f * f / (f + 0.05);
    }
    this.rubbed = rubbed;
    rub[0] = a; rub[1] = b; rub[2] = still(e); rub[3] = still(f);
  }

  /** The noise of the surface, and a deeper one from the bearing, which shakes the needle up and down more than sideways. */
  surface(L, R, rumble, from, step) {
    // Every part of the turn has its own share of noise: in the middle, at the sides, in the air of it, in the bearing
    const place = this.angle * SPOTS;
    const middle = 1 + 0.18 * this.around(place, 5), sides = 1 + 0.18 * this.around(place, 16);
    const air = 0.1848 * (1 + 0.28 * this.around(place, 23)), bearing = 24 * (1 + 0.3 * this.around(place, 11));
    const p = this.dust[0].pink, q = this.dust[1].pink, a = 1 - this.poles[0], b = 1 - this.poles[1], c = 1 - this.poles[2];
    let { seed } = this;
    let p0 = p[0], p1 = p[1], p2 = p[2], q0 = q[0], q1 = q[1], q2 = q[2];
    for (let i = 0; i < L.length; i++) {
      const g = from + step * i;
      // Three times this.random()
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      let one = (seed >>> 0) / 4294967296 * 2 - 1;
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      let two = (seed >>> 0) / 4294967296 * 2 - 1;
      one *= 1.5275 * one * one; // as strong, but grainier
      two *= 1.5275 * two * two;
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      p0 += a * (one * 42.15 - p0);
      p1 += b * (one * 8.01 - p1);
      p2 += c * (one * 2.45 - p2);
      q0 += a * (two * 42.15 - q0);
      q1 += b * (two * 8.01 - q1);
      q2 += c * (two * 2.45 - q2);
      // Deep down the needle is moved up and down, which is opposite on the two sides; at the top each wall is on its own
      const mid = middle * (0.55 * (p0 + p1) + 0.68 * (p2 + one * air));
      const side = sides * (0.8 * (q0 + q1) + 0.7 * (q2 + two * air));
      L[i] += g * (mid + side);
      R[i] += g * (mid - side);
      rumble[i] = g * bearing * ((seed >>> 0) / 4294967296 * 2 - 1);
    }
    this.seed = seed;
    p[0] = p0; p[1] = p1; p[2] = p2;
    q[0] = q0; q[1] = q1; q[2] = q2;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    if (!input || !input.length || this.bypassed) {
      for (let ch = 0; ch < output.length; ch++) {
        const from = input && (input[ch] || input[0]);
        if (from) output[ch].set(from); else output[ch].fill(0);
      }
      return true;
    }

    const P = (name) => parameters[name][0];
    const n = output[0].length;
    const wet = P('wet');
    const turns = TURNS[Math.round(P('rpm'))];
    const wearTo = P('wear') * wet;
    const move = 1 - Math.exp(-n / (0.03 * sampleRate));
    const wearFrom = this.wear ?? wearTo;
    this.wear = wearFrom + (wearTo - wearFrom) * move;
    if (Math.abs(wearTo - this.wear) < 1e-4) this.wear = wearTo;
    const wear = this.wear;
    const darkTo = P('dark') * wet, darkFrom = this.dark ?? darkTo;
    this.dark = darkFrom + (darkTo - darkFrom) * move;
    if (Math.abs(darkTo - this.dark) < 1e-4) this.dark = darkTo;

    const travel = n / sampleRate;
    let peak = 0, powerIn = 0;
    for (let ch = 0; ch < 2; ch++) {
      const from = input[ch] || input[0];
      const line = this.music[ch].line;
      for (let i = 0; i < n; i++) {
        const x = from[i];
        peak = Math.max(peak, Math.abs(x));
        powerIn += x * x;
        line[(this.at + i) & (SIZE - 1)] = x;
      }
    }

    // ---- the needle
    this.wait = Math.max(0, this.wait - n);
    this.quiet = peak > 3e-5 ? 0 : this.quiet + n;
    if (this.quiet > LIFT_AFTER * sampleRate) this.down = false;
    else if (peak > 3e-5 && !this.wait) {
      if (this.needle === 0) {
        this.rewind();
        if (this.offline && (parameters.steady?.[0] ?? 1) >= 0.5) this.runTo(P('wow'), P('flutter'), wet, turns, n);
      }
      this.down = true;
    }
    const needleFrom = this.needle;
    this.needle = this.down ? Math.min(1, needleFrom + travel / 0.03) : Math.max(0, needleFrom - travel / 0.3);
    const needleStep = (this.needle - needleFrom) / n;

    const delayStep = this.pitch(P('wow'), P('flutter'), wet, turns, n);
    const low = 14 + 116 * wear ** 6;
    // A well kept record stays bright, 8 kHz at 0.25
    const high = (3000 + 17000 / (1 + (wear / 0.21) ** 5)) * (this.dark ? 2 ** (-1.2 * this.dark) : 1);
    const cut = Math.min(1, wear * 6);
    const blend = Math.min(1, Math.max(wear, this.dark) * 6);
    const blendFrom = Math.min(1, Math.max(wearFrom, darkFrom) * 6);
    // Set cutting velocity from slow input power. Playback gain never follows it.
    const level = Math.sqrt(powerIn / (2 * n));
    this.power += (level * level - this.power) * (1 - Math.exp(-travel / 0.65));
    const drive = Math.min(6, 0.26 / (0.012 + Math.sqrt(this.power)) ** 0.83);
    // A 5 cm/s cut, 10 to 18 micron stylus, from 146 to 60 mm. Tracing error grows as 1/speed squared.
    // Played often: 2 to 5 times a clean pressing, which gives 0.5 to 4 % at 1 kHz.
    const speed = TAU * (0.146 - 0.086 * wear) * turns;
    const tip = (10 + 8 * wear) * (turns === TURNS[2] ? 5 : 1); // shellac was played with a far thicker needle
    const strength = (2 + 3 * wear) * tip * 1e-6 * 0.05 * Math.SQRT1_2 * cut / (speed * speed);
    const blendStep = (blend - blendFrom) / n;
    const [one, two] = this.music;
    read(one.line, two.line, one.full, two.full, this.at, this.delay, delayStep);
    one.cut.set(one.full);
    two.cut.set(two.full);
    Band.both(one.band, two.band, one.cut, two.cut, low, high, 0.08);
    for (const { full, cut: filtered } of this.music) {
      for (let i = 0; i < n; i++) full[i] += (blendFrom + blendStep * (i + 1)) * (filtered[i] - full[i]);
    }
    trace(one, two, strength, drive);
    this.at = (this.at + n) & (SIZE - 1);
    this.delay += delayStep * n;

    // How loud the music is now, against the loudest of the last seconds
    this.loud += (level - this.loud) * (1 - Math.exp(-travel / (level > this.loud ? 0.01 : 0.35)));
    this.loudest = Math.max(this.loud, this.loudest * Math.exp(-travel / 6));
    const rise = this.loudest > 1e-5 ? this.loud / this.loudest : 0;
    const crackle = P('crackle') * wet;
    const hiss = P('hiss') * wet;
    const breath = 1 - P('follow') * (1 - rise);
    const hissFrom = this.hiss;
    const dustFrom = this.dustGain;
    const noiseGain = 0.0195 * (sampleRate / 44100) ** 0.55;
    this.hiss += (noiseGain * hiss * hiss * breath - hissFrom) * move;
    this.dustGain += (breath - dustFrom) * move;
    const hissStep = (this.hiss - hissFrom) / n;
    const dustStep = (this.dustGain - dustFrom) / n;

    const L = this.dust[0].out.fill(0), R = this.dust[1].out.fill(0);
    const angleTo = this.angle + turns * travel;
    const rumble = this.deep.fill(0);
    if (needleFrom > 0 || this.needle > 0) {
      if (crackle > 0) this.sprinkle(n, crackle, turns, speed);
      const { curve } = this;
      if (this.lumps) this.bumps(L, R, dustFrom, dustStep);
      if (this.lumps || curve[0] || curve[1] || curve[2] || curve[3]) {
        playback(L, R, curve, this.bass, this.treble);
        if (!this.lumps && Math.abs(curve[0]) + Math.abs(curve[1]) + Math.abs(curve[2]) + Math.abs(curve[3]) < 1e-9) curve.fill(0);
      }
      const hissing = hissFrom > 1e-7 || this.hiss > 1e-7;
      if (hissing) this.surface(L, R, rumble, hissFrom, hissStep);
      if (wear > 0) this.scrape(L, R, one.full, two.full, 0.18 * wear * wear);
      // Without hiss there is nothing to filter
      if (hissing || !this.rumble.rest(30, 110)) this.rumble.run(rumble, 30, 110);
      const top = 16000 - 5500 * wear, [d, e] = this.dust;
      const quiet = wear === 0 && !hissing && !this.lumps && !curve[0] && !curve[1] && !curve[2] && !curve[3];
      const resting = quiet && d.band.rest(45, top);
      if (!quiet || !e.band.rest(45, top) || !resting) Band.both(d.band, e.band, L, R, 45, top);
    }
    this.angle = angleTo % 1;

    // Vertical travel is limited in the bass. Separation falls again at short wavelengths.
    const bass = 1 - Math.exp(-TAU * 260 / sampleRate);
    const treble = 1 - Math.exp(-TAU * 3500 / sampleRate);
    const monoTo = turns === TURNS[2] ? wet : 0;
    const mono = this.mono ?? monoTo;
    this.mono = mono + (monoTo - mono) * move;
    if (Math.abs(monoTo - this.mono) < 1e-5) this.mono = monoTo;
    const A = this.music[0].full, B = this.music[1].full;
    const [outL, outR] = output;
    const monoStep = this.mono - mono;
    let { bottom, top } = this;
    for (let i = 0; i < n; i++) {
      const side = (A[i] - B[i]) * 0.5;
      bottom += bass * (side - bottom);
      top += treble * (side - top);
      const depth = wearFrom + (wear - wearFrom) * (i + 1) / n;
      const gain = 1 + 0.1 * depth;
      const bleed = depth * (bottom + 0.5 * (side - top));
      const g = needleFrom + needleStep * i;
      const l = gain * (A[i] - bleed) + g * (L[i] + rumble[i]);
      const r = gain * (B[i] + bleed) + g * (R[i] - 0.6 * rumble[i]);
      const mix = mono + monoStep * i / n;
      const centreSample = (l + r) * 0.5;
      outL[i] = l + mix * (centreSample - l);
      if (outR) outR[i] = mix === 1 ? outL[i] : r + mix * (centreSample - r);
    }
    this.bottom = bottom;
    this.top = top;
    this.leave(outL, outR, P('level'), move, centre(P('wow'), P('flutter'), wet, sampleRate) + TRACE);

    this.sincePost += n;
    if (this.sincePost >= sampleRate / 45) {
      this.sincePost = 0;
      if (this.watched && (this.needle > 0 || this.told)) {
        this.port.postMessage({ type: 'spin', on: this.needle > 0, angle: this.angle, bend: -1200 * Math.log2(1 + delayStep), ticks: this.ticks });
      }
      this.told = this.needle > 0; // once more after the needle is up
      this.ticks = [];
    }
    return true;
  }

  /** On the way out: the level, and for somebody who compares, the clean sound at its own. */
  leave(outL, outR, level, move, late) {
    const n = outL.length, to = level ? 10 ** (level / 20) : 1, from = this.gain ?? to;
    this.gain = Math.abs(to - from) < 1e-5 ? to : from + (to - from) * move;
    if (from !== 1 || this.gain !== 1) {
      const step = (this.gain - from) / n;
      for (let i = 0; i < n; i++) {
        const g = from + step * i;
        outL[i] *= g;
        if (outR) outR[i] *= g;
      }
    }
    const heard = this.clean;
    if (!heard && !this.before) return;
    this.clean = Math.max(0, Math.min(1, heard + (this.before ? n : -n) / (0.015 * sampleRate)));
    const step = (this.clean - heard) / n, [one, two] = this.music;
    for (let i = 0; i < n; i++) {
      const share = heard + step * i, k = (this.at - n + i - late) & (SIZE - 1);
      outL[i] += share * (one.line[k] - outL[i]);
      if (outR) outR[i] += share * (two.line[k] - outR[i]);
    }
  }
}

registerProcessor('vinyl-processor', gated(VinylProcessor, { hold: LIFT_AFTER + 2 }));
