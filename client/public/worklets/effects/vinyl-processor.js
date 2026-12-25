/**
 * Vinyl: makes a sound seem to come off an old record.
 *
 * wear     narrows the sound from both ends and towards the middle, and roughens the groove
 * wow      slow pitch drift from a record that is not centred, once per turn
 * flutter  quick, small pitch wobble from a tired motor
 * crackle  dust and scratches; a scratch comes back every turn
 * hiss     the steady noise of the surface
 * follow   0 = crackle and hiss stay level, 1 = they rise and fall with the music
 * rpm      0 = 33, 1 = 45, 2 = 78 turns a minute: how fast the wow goes round and scratches return
 * wet      how much of all of it. Not a blend with the clean sound: that would phase against the drifting pitch
 *
 * The needle comes down with the first sound and is lifted by stop, or after 8 seconds without music, so an
 * idle channel is silent. The noise is the same every time the needle comes down: an export repeats exactly.
 *
 * Latency: latencyOf() samples, the middle of the drift. EffectFactory.getLatencySamples repeats the maths.
 *
 * Posts { type: 'spin', on, angle, ticks: [{ angle, level }] } about 45 times a second while the needle is down.
 */
import { gated } from '../idle-gate.js';
import { BlockDelay, Oversampler, oversamplingLatency } from '../oversampler.js';

const TURNS = [100 / 3 / 60, 45 / 60, 78 / 60]; // per second
const LIFT_AFTER = 8; // seconds
const SIZE = 4096; // delay line
const TAU = 2 * Math.PI;
const SCRATCHES = [
  { angle: 0.12, level: 1, pan: -0.3 }, { angle: 0.15, level: 0.5, pan: 0.2 }, { angle: 0.58, level: 0.8, pan: 0.4 },
  { angle: 0.61, level: 0.35, pan: -0.1 }, { angle: 0.86, level: 0.6, pan: 0 },
];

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

function read(line, place) {
  const k = Math.floor(place);
  const phase = Math.floor((place - k) * PHASES);
  if (!phase) return line[k & (SIZE - 1)];
  let y = 0;
  for (let i = 0; i < 16; i++) y += line[(k - 7 + i) & (SIZE - 1)] * sinc[phase * 16 + i];
  return y;
}

/** Low cut and high cut, 12 dB per octave each. */
class Band {
  constructor() { this.s = new Float64Array(4); }

  run(x, low, high, shelf = 0) {
    const s = this.s;
    const g = Math.tan((Math.PI * low) / sampleRate);
    const G = Math.tan((Math.PI * Math.min(high, sampleRate / 2.2)) / sampleRate);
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

const WORN = 3000;

// RIAA recording shelves at twice the sample rate. Playback uses their exact inverses.
function shelf(zero, pole) {
  const c = 4 * sampleRate;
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
    this.history = new Float64Array(16);
  }

  reset() {
    this.line.fill(0);
    this.band.s.fill(0);
    this.os.reset();
    this.dry.reset();
    this.s.fill(0);
    this.history.fill(0);
  }

  trace(strength, drive) {
    const { full, dry, os, bass: a, treble: b, s, history: h } = this;
    const clean = dry.push(full);
    const previous = this.strength ?? strength;
    this.strength = strength;
    if (!strength && !previous) {
      for (let i = 0; i < full.length; i++) full[i] = clean[i];
      return;
    }
    const high = os.up(full);
    const rate = 2 * sampleRate;
    const dc = TAU * 12 / rate;
    const step = (strength - previous) * drive / high.length;
    let k = previous * drive;
    for (let i = 0; i < high.length; i++) {
      k += step;
      const x = high[i] * 0.101; // unity recording gain at 1 kHz
      const low = a[0] * x + s[0];
      s[0] = a[1] * x - a[2] * low;
      const u = b[0] * low + s[1];
      s[1] = b[1] * low - b[2] * u;
      h[i & 15] = u;

      // The contact point moves with wall velocity. Refine once at the displaced point.
      const v = h[(i - 4) & 15];
      let w = v;
      for (let j = 0; j < 2; j++) {
        const d = Math.max(-2, Math.min(2, k * rate * w));
        const m = Math.round(d), f = d - m, at = i - 4 + m;
        const l = h[(at - 1) & 15], c = h[at & 15], r = h[(at + 1) & 15];
        w = c + 0.5 * f * (r - l + f * (r + l - 2 * c));
      }
      // Only the tracing error goes through the playback filters. It is opposite on the two walls and would vanish
      // in mono, so a worn stylus adds some that is alike on both.
      const error = w - v + Math.abs(k) * WORN * v * v;
      s[4] += dc * (error - s[4]);
      const y = error - s[4];
      const mid = (y + s[2]) / b[0];
      s[2] = b[2] * y - b[1] * mid;
      const out = (mid + s[3]) / a[0];
      s[3] = a[2] * mid - a[1] * out;
      high[i] = out / 0.101;
    }
    os.down(full);
    if (!strength) {
      os.reset();
      s.fill(0);
      h.fill(0);
    }
    for (let i = 0; i < full.length; i++) full[i] += clean[i];
  }
}

// Each excursion has zero mean delay, even the deep dip of a failing motor.
function excursion(phase) {
  const t = TAU * phase;
  return Math.sin(t) * (0.5 - 0.5 * Math.cos(t));
}

class VinylProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'wear', defaultValue: 0.35, minValue: 0, maxValue: 1 },
      { name: 'wow', defaultValue: 0.3, minValue: 0, maxValue: 1 },
      { name: 'flutter', defaultValue: 0.2, minValue: 0, maxValue: 1 },
      { name: 'crackle', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'hiss', defaultValue: 0.3, minValue: 0, maxValue: 1 },
      { name: 'follow', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'rpm', defaultValue: 0, minValue: 0, maxValue: 2 },
      { name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();
    this.bypassed = false;
    this.music = [new Wall(), new Wall()];
    this.dust = [0, 1].map(() => ({ band: new Band(), out: new Float32Array(128), pink: new Float64Array(3) }));
    this.poles = [0.99765, 0.963, 0.57].map((p) => p ** (44100 / sampleRate));
    this.rumble = new Band();
    this.thump = new Float32Array(128);
    this.at = 0;
    this.wear = this.mono = null;
    this.needle = this.quiet = this.wait = this.sincePost = 0;
    this.down = false;
    this.ticks = [];
    this.grains = [];
    // Offline gets both IDs at construction. Live inserts supply them when connected.
    this.record = options?.processorOptions?.settings?.record;
    this.rewind();
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.value);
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
    this.scratch = this.random();
    this.grains.length = this.ticks.length = 0;
    this.fine = this.tick = this.group = 0;
    this.angle = this.time = this.wander = this.shake = 0;
    this.sag = -3 - 3 * this.jitter();
    this.duration = 1.25 + 0.2 * this.jitter();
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

  // Dust settings must never change the pitch.
  jitter() {
    this.motor = (Math.imul(this.motor, 1664525) + 1013904223) >>> 0;
    return this.motor / 4294967296;
  }

  pitch(wow, flutter, wet, turns, n) {
    const dt = n / sampleRate;
    this.time += dt;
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

    const t = TAU * this.time;
    const drift = 0.0081 * Math.sin(TAU * (this.angle + turns * dt)) / turns
      + 0.0076 * this.lean * this.slow * excursion(this.wander / this.slow);
    const shake = 0.0017 * Math.sin(7.3 * t) / 7.3 + 0.001 * Math.sin(4.6 * t) / 4.6
      + 0.001 * Math.sin(10.7 * t) / 10.7 + 0.0022 * this.tremor * this.fast * excursion(this.shake / this.fast);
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

  speck(start, level, pan, hz, decay, tick) {
    if (this.grains.length >= 24) return;
    this.grains.push({
      start, left: level * Math.min(1, 1 - pan), right: level * Math.min(1, 1 + pan),
      ring: 1, fall: Math.exp(-1 / (decay * sampleRate)), phase: 0, step: (TAU * hz) / sampleRate,
    });
    if (tick) this.ticks.push({ angle: this.angle, level });
  }

  sprinkle(n, crackle, angleTo) {
    crackle *= Math.min(1, 0.45 + 2.75 * crackle) * (1 + 0.21 * crackle);
    const fineRate = 80 + 200 * crackle;
    while (this.fine < n) {
      this.speck(Math.floor(this.fine), crackle * (0.002 + 0.01 * this.random()), this.random() * 1.8 - 0.9,
        3500 + 9500 * this.random(), 0.00006 + 0.00009 * this.random(), false);
      this.fine += 1 - Math.log(1 - this.random()) * sampleRate / fineRate;
    }
    this.fine -= n;
    if (this.tick < n) {
      const pan = this.random() * 1.6 - 0.8;
      const pop = this.random() < 0.055;
      const level = crackle * (pop ? 0.25 : 0.045 + 0.19 * this.random() ** 4);
      this.speck(Math.floor(this.tick), level, pan, 2300 + 7800 * this.random(), 0.00018 + 0.0003 * this.random(), true);
      if (pop) this.speck(Math.floor(this.tick), level * 0.28, pan, 140 + 180 * this.random(), 0.003, false);
      if (!this.group) this.group = 2 + Math.floor(4 * this.random());
      this.tick += sampleRate * (--this.group ? 0.004 + 0.019 * this.random()
        : 0.04 - Math.log(1 - this.random()) / (0.8 + 8.7 * crackle ** 1.5));
    }
    this.tick -= n;
    for (const s of SCRATCHES) {
      let place = (s.angle + this.scratch) % 1;
      if (place < this.angle) place++;
      if (place < angleTo) this.speck(Math.floor((place - this.angle) * n / (angleTo - this.angle)),
        0.2 * s.level * crackle * crackle, s.pan, 3300, 0.00046, true);
    }
  }

  noise(p) {
    const white = this.random() * 2 - 1;
    const a = this.poles;
    p[0] += (1 - a[0]) * (white * 42.15 - p[0]);
    p[1] += (1 - a[1]) * (white * 8.01 - p[1]);
    p[2] += (1 - a[2]) * (white * 2.45 - p[2]);
    return p[0] + p[1] + p[2] + white * 0.1848;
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
      if (this.needle === 0) this.rewind();
      this.down = true;
    }
    const needleFrom = this.needle;
    this.needle = this.down ? Math.min(1, needleFrom + travel / 0.03) : Math.max(0, needleFrom - travel / 0.3);
    const needleStep = (this.needle - needleFrom) / n;

    const delayStep = this.pitch(P('wow'), P('flutter'), wet, turns, n);
    const low = 14 + 116 * wear ** 6;
    const high = 3000 + 17000 / (1 + (wear / 0.21) ** 5); // a well kept record stays bright, 8 kHz at 0.25
    const cut = Math.min(1, wear * 6);
    const cutFrom = Math.min(1, wearFrom * 6);
    // Set cutting velocity from slow input power. Playback gain never follows it.
    const level = Math.sqrt(powerIn / (2 * n));
    this.power += (level * level - this.power) * (1 - Math.exp(-travel / 0.65));
    const drive = Math.min(6, 0.26 / (0.012 + Math.sqrt(this.power)) ** 0.83);
    // A 5 cm/s cut, 10 to 18 micron stylus, from 146 to 60 mm. Tracing error grows as 1/speed squared.
    // Played often: 2 to 5 times a clean pressing, which gives 0.5 to 4 % at 1 kHz.
    const speed = TAU * (0.146 - 0.086 * wear) * turns;
    const tip = (10 + 8 * wear) * (turns === TURNS[2] ? 5 : 1); // shellac was played with a far thicker needle
    const strength = (2 + 3 * wear) * tip * 1e-6 * 0.05 * Math.SQRT1_2 * cut / (speed * speed);
    const blendStep = (cut - cutFrom) / n;
    for (let ch = 0; ch < 2; ch++) {
      const wall = this.music[ch];
      const { full, line, band, cut: filtered } = wall;
      let delay = this.delay;
      for (let i = 0; i < n; i++) {
        delay += delayStep;
        full[i] = filtered[i] = read(line, this.at + i - delay);
      }
      band.run(filtered, low, high, 0.08);
      for (let i = 0; i < n; i++) full[i] += (cutFrom + blendStep * (i + 1)) * (filtered[i] - full[i]);
      wall.trace(ch ? -strength : strength, drive);
    }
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
    const noiseGain = 0.022 * (sampleRate / 44100) ** 0.55;
    this.hiss += (noiseGain * hiss * hiss * breath - hissFrom) * move;
    this.dustGain += (breath - dustFrom) * move;
    const hissStep = (this.hiss - hissFrom) / n;
    const dustStep = (this.dustGain - dustFrom) / n;

    const L = this.dust[0].out.fill(0), R = this.dust[1].out.fill(0);
    const angleTo = this.angle + turns * travel;
    const rumble = this.thump.fill(0);
    if (needleFrom > 0 || this.needle > 0) {
      if (crackle > 0) this.sprinkle(n, crackle, angleTo);
      if (hissFrom > 1e-7 || this.hiss > 1e-7) {
        const swish = 1 + 0.12 * Math.sin(TAU * this.angle);
        for (let i = 0; i < n; i++) {
          const g = (hissFrom + hissStep * i) * swish;
          const mid = 0.64 * this.noise(this.dust[0].pink);
          const side = 0.76 * this.noise(this.dust[1].pink);
          L[i] = g * (mid + side);
          R[i] = g * (mid - side);
          rumble[i] = g * 3 * (this.random() * 2 - 1);
        }
      }
      let active = 0;
      for (const s of this.grains) {
        for (let i = s.start; i < n; i++) {
          const y = Math.sin(s.phase) * s.ring * (dustFrom + dustStep * i);
          L[i] += y * s.left;
          R[i] += y * s.right;
          s.phase += s.step;
          s.ring *= s.fall;
        }
        s.start = 0;
        if (s.ring > 1e-4) this.grains[active++] = s;
      }
      this.grains.length = active;
      this.rumble.run(rumble, 30, 110);
      for (const d of this.dust) d.band.run(d.out, 180, 16000 - 5500 * wear);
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
    for (let i = 0; i < n; i++) {
      const side = (A[i] - B[i]) * 0.5;
      this.bottom += bass * (side - this.bottom);
      this.top += treble * (side - this.top);
      const depth = wearFrom + (wear - wearFrom) * (i + 1) / n;
      const gain = 1 + 0.1 * depth;
      const bleed = depth * (this.bottom + 0.5 * (side - this.top));
      const g = needleFrom + needleStep * i;
      const l = gain * (A[i] - bleed) + g * (L[i] + rumble[i]);
      const r = gain * (B[i] + bleed) + g * (R[i] + rumble[i]);
      const mix = mono + (this.mono - mono) * i / n;
      const centreSample = (l + r) * 0.5;
      output[0][i] = l + mix * (centreSample - l);
      if (output[1]) output[1][i] = mix === 1 ? output[0][i] : r + mix * (centreSample - r);
    }

    this.sincePost += n;
    if (this.sincePost >= sampleRate / 45) {
      this.sincePost = 0;
      if (this.needle > 0 || this.told) this.port.postMessage({ type: 'spin', on: this.needle > 0, angle: this.angle, ticks: this.ticks });
      this.told = this.needle > 0; // once more after the needle is up
      this.ticks = [];
    }
    return true;
  }
}

registerProcessor('vinyl-processor', gated(VinylProcessor, { hold: LIFT_AFTER + 2 }));
