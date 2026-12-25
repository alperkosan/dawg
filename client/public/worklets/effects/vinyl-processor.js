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
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { LevelMatch } from '../level-match.js';

const TURNS = [100 / 3 / 60, 45 / 60, 78 / 60]; // per second
const LIFT_AFTER = 8; // seconds
const SIZE = 4096; // delay line
const TAU = 2 * Math.PI;
const SCRATCHES = [
  { angle: 0.12, level: 1, pan: -0.3 }, { angle: 0.15, level: 0.5, pan: 0.2 }, { angle: 0.58, level: 0.8, pan: 0.4 },
  { angle: 0.61, level: 0.35, pan: -0.1 }, { angle: 0.86, level: 0.6, pan: 0 },
];

/** Swing of wow and flutter in seconds: up to 1.2% and 0.3% of pitch. */
const swing = (wow, flutter, turns) => [(0.012 * wow) / (TAU * turns), (0.003 * flutter) / (TAU * 7.3)];
const middle = ([slow, fast], rate) => 2 + (1.3 * slow + 1.2 * fast) * rate;
export const latencyOf = ({ wow = 0, flutter = 0, rpm = 0, wet = 1 }, rate) =>
  Math.round(middle(swing(wow * wet, flutter * wet, TURNS[Math.round(rpm)]), rate));

/** Low cut and high cut, 12 dB per octave each. */
class Band {
  constructor() { this.s = new Float64Array(4); }

  run(x, low, high) {
    const s = this.s;
    const g = Math.tan((Math.PI * low) / sampleRate);
    const G = Math.tan((Math.PI * Math.min(high, sampleRate / 2.2)) / sampleRate);
    const a = 1 / (1 + g * (g + Math.SQRT2));
    const A = 1 / (1 + G * (G + Math.SQRT2));
    for (let i = 0; i < x.length; i++) {
      let v3 = x[i] - s[1];
      let v1 = a * (s[0] + g * v3);
      let v2 = s[1] + g * v1;
      s[0] = 2 * v1 - s[0];
      s[1] = 2 * v2 - s[1];
      const y = x[i] - Math.SQRT2 * v1 - v2;
      v3 = y - s[3];
      v1 = A * (s[2] + G * v3);
      v2 = s[3] + G * v1;
      s[2] = 2 * v1 - s[2];
      s[3] = 2 * v2 - s[3];
      x[i] = v2;
    }
    for (let k = 0; k < 4; k++) if (Math.abs(s[k]) < 1e-20) s[k] = 0;
  }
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

  constructor() {
    super();
    this.bypassed = false;
    this.line = [new Float32Array(SIZE), new Float32Array(SIZE)];
    this.at = 0;
    this.music = [0, 1].map(() => ({ band: new Band(), full: new Float32Array(128), cut: new Float32Array(128) }));
    this.dust = [0, 1].map(() => ({ band: new Band(), out: new Float32Array(128) }));
    this.match = new LevelMatch(sampleRate);
    this.wear = null;
    this.delay = null;
    this.slow = this.fast = this.fast2 = 0; // drift and flutter, 0..1 of a cycle
    this.angle = 0;
    this.loud = 0;
    this.loudest = 0;
    this.gains = { hiss: 0, dust: 0 };
    this.needle = 0; // 0 lifted, 1 down
    this.down = false;
    this.wait = 0; // samples after a stop in which the last echo does not count as music
    this.quiet = 0;
    this.sincePost = 0;
    this.ticks = [];
    this.rewind();
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.value);
      else if (data.type === 'reset' || data.type === 'flush') {
        this.down = false;
        this.wait = 0.15 * sampleRate;
        this.line.forEach((l) => l.fill(0));
      }
    };
  }

  /** The start of the record: the same dust every time. */
  rewind() {
    this.seed = 20011;
    this.grains = [];
    this.pink = [0, 1, 2].map(() => new Float64Array(3));
    this.angle = 0;
  }

  random() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /** One speck under the needle: a short ring, higher and shorter for dust, lower and longer for a pop. */
  speck(start, level, pan, pop) {
    if (this.grains.length > 24) return;
    const hz = pop ? 500 + 700 * this.random() : 1400 + 4200 * this.random();
    const seconds = pop ? 0.0022 : 0.0002 + 0.0009 * this.random();
    this.grains.push({
      start, left: level * Math.min(1, 1 - pan), right: level * Math.min(1, 1 + pan),
      ring: 1, fall: Math.exp(-1 / (seconds * sampleRate)), phase: 0, step: (TAU * hz) / sampleRate,
    });
    this.ticks.push({ angle: this.angle, level });
  }

  noise(k) {
    const p = this.pink[k];
    const white = this.random() * 2 - 1;
    p[0] = 0.99765 * p[0] + white * 0.099046;
    p[1] = 0.963 * p[1] + white * 0.2965164;
    p[2] = 0.57 * p[2] + white * 1.0526913;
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
    this.wear = this.wear === null ? wearTo : this.wear + (wearTo - this.wear) * move;
    if (Math.abs(wearTo - this.wear) < 1e-4) this.wear = wearTo;
    const wear = this.wear;

    // ---- the pitch: one moving delay for both sides, as both share the record
    const depth = swing(P('wow') * wet, P('flutter') * wet, turns);
    this.slow = (this.slow + (turns * 0.31 * n) / sampleRate) % 1;
    this.fast = (this.fast + (7.3 * n) / sampleRate) % 1;
    this.fast2 = (this.fast2 + (4.7 * n) / sampleRate) % 1;
    const turn = TAU * (this.angle + (turns * n) / sampleRate);
    const drift = 0.8 * Math.sin(turn) + 0.15 * Math.sin(2 * turn + 1) + 0.35 * Math.sin(TAU * this.slow);
    const shake = 0.7 * Math.sin(TAU * this.fast) + 0.5 * Math.sin(TAU * this.fast2);
    const delayTo = middle(depth, sampleRate) + (depth[0] * drift + depth[1] * shake) * sampleRate;
    if (this.delay === null) this.delay = delayTo;
    // A knob may ask for more than the pitch can follow: at most 3% faster or slower
    const delayStep = Math.max(-0.03, Math.min(0.03, (delayTo - this.delay) / n));

    // ---- groove and tone
    const push = 1 + 2.5 * wear;
    const lean = 0.25 * wear; // more on one side: even harmonics
    const rest = fastTanh(lean);
    const slope = 1 / (push * (1 - rest * rest));
    const low = 20 * Math.pow(12, wear);
    const high = 20000 * Math.pow(0.17, wear);
    const cut = Math.min(1, wear * 8);
    let peak = 0;
    let powerIn = 0;
    let powerOut = 0;
    for (let ch = 0; ch < 2; ch++) {
      const from = input[ch] || input[0];
      const line = this.line[ch];
      const m = this.music[ch];
      let delay = this.delay;
      for (let i = 0; i < n; i++) {
        const x = from[i];
        if (x > peak) peak = x; else if (-x > peak) peak = -x;
        powerIn += x * x;
        line[(this.at + i) & (SIZE - 1)] = x;
        delay += delayStep;
        const place = this.at + i - delay + SIZE;
        const k = Math.floor(place);
        const f = place - k;
        const a = line[(k - 1) & (SIZE - 1)], b = line[k & (SIZE - 1)], c = line[(k + 1) & (SIZE - 1)], d = line[(k + 2) & (SIZE - 1)];
        let y = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
        if (wear > 0) y = (fastTanh(y * push + lean) - rest) * slope;
        m.full[i] = m.cut[i] = y;
      }
      m.band.run(m.cut, low, high);
      for (let i = 0; i < n; i++) m.full[i] += (m.cut[i] - m.full[i]) * cut;
    }
    this.at = (this.at + n) & (SIZE - 1);
    this.delay += delayStep * n;
    const toMiddle = 0.35 * wear; // of the other side: old records are nearly mono
    const gainFrom = Math.min(2, this.match.gain);
    this.match.next(cut);
    const gainStep = (Math.min(2, this.match.gain) - gainFrom) / n;

    // ---- the needle
    this.wait = Math.max(0, this.wait - n);
    this.quiet = peak > 3e-5 ? 0 : this.quiet + n;
    if (this.quiet > LIFT_AFTER * sampleRate) this.down = false;
    else if (peak > 3e-5 && !this.wait) {
      if (this.needle === 0) this.rewind();
      this.down = true;
    }
    const needleFrom = this.needle;
    const travel = n / sampleRate;
    this.needle = this.down ? Math.min(1, needleFrom + travel / 0.03) : Math.max(0, needleFrom - travel / 0.3);
    const needleStep = (this.needle - needleFrom) / n;

    // How loud the music is now, against the loudest of the last seconds
    const level = Math.sqrt(powerIn / (2 * n));
    this.loud += (level - this.loud) * (1 - Math.exp(-travel / (level > this.loud ? 0.01 : 0.35)));
    this.loudest = Math.max(this.loud, this.loudest * Math.exp(-travel / 6));
    const rise = this.loudest > 1e-5 ? this.loud / this.loudest : 0;
    const crackle = P('crackle') * wet;
    const hiss = P('hiss') * wet;
    const breath = 1 - P('follow') * (1 - rise);
    const hissFrom = this.gains.hiss;
    const dustFrom = this.gains.dust;
    this.gains.hiss += (0.022 * hiss * hiss * breath - hissFrom) * move;
    this.gains.dust += (breath - dustFrom) * move;
    const hissStep = (this.gains.hiss - hissFrom) / n;
    const dustStep = (this.gains.dust - dustFrom) / n;

    const [L, R] = this.dust.map((d) => d.out.fill(0));
    const angleTo = this.angle + (turns * n) / sampleRate;
    if (needleFrom > 0 || this.needle > 0) {
      if (crackle > 0) {
        const chance = ((1.5 + 26 * Math.pow(crackle, 1.5)) * n) / sampleRate;
        if (this.random() < chance) {
          const pop = this.random() < 0.05;
          const strength = crackle * (0.03 + 0.2 * Math.pow(this.random(), 5)) * (pop ? 1.6 : 1);
          this.speck(Math.floor(this.random() * n), strength, this.random() * 1.6 - 0.8, pop);
        }
        for (const s of SCRATCHES) {
          const place = s.angle < this.angle ? s.angle + 1 : s.angle;
          if (place < angleTo) this.speck(Math.floor(((place - this.angle) / (angleTo - this.angle)) * n), 0.16 * s.level * crackle * crackle, s.pan, true);
        }
      }
      if (hissFrom > 1e-7 || this.gains.hiss > 1e-7) {
        const swish = 1 + 0.12 * Math.sin(TAU * this.angle); // the surface breathes with every turn
        for (let i = 0; i < n; i++) {
          const g = (hissFrom + hissStep * i) * swish;
          const both = this.noise(2) * 0.7;
          L[i] = g * (both + this.noise(0) * 0.7);
          R[i] = g * (both + this.noise(1) * 0.7);
        }
      }
      for (const s of this.grains) {
        for (let i = s.start; i < n; i++) {
          const y = Math.sin(s.phase) * s.ring * (dustFrom + dustStep * i);
          L[i] += y * s.left;
          R[i] += y * s.right;
          s.phase += s.step;
          s.ring *= s.fall;
        }
        s.start = 0;
      }
      this.grains = this.grains.filter((s) => s.ring > 1e-4);
      for (let i = 0; i < n; i++) {
        const g = needleFrom + needleStep * i;
        L[i] *= g;
        R[i] *= g;
      }
    } else {
      this.grains.length = 0;
    }
    this.angle = angleTo % 1;
    // The surface is heard through the same worn needle, though never as dull as the music
    const dull = Math.max(4500, high * 1.6);
    this.dust.forEach((d) => d.band.run(d.out, 120, Math.min(16000, dull)));

    const [A, B] = this.music.map((m) => m.full);
    for (let i = 0; i < n; i++) {
      const l = A[i] + (B[i] - A[i]) * toMiddle;
      const r = B[i] + (A[i] - B[i]) * toMiddle;
      powerOut += l * l + r * r;
      const g = gainFrom + gainStep * i;
      output[0][i] = l * g + L[i];
      if (output[1]) output[1][i] = r * g + R[i];
    }
    if (peak > 3e-5) this.match.add(powerIn, powerOut, n);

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
