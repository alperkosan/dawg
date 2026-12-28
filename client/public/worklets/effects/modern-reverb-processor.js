import { audition, compare } from '../audition.js';
/**
 * REVERB ("Aether")
 *
 *   input -> low cut -> pre-delay -> diffusers -> early reflections ------------------+-> width -> high cut -> mix
 *                                             \-> 16 delay lines, Hadamard feedback --+
 *                                                   ^------ octave up (shimmer) ------/
 *
 * What makes the tail open instead of dull:
 * - Highs have a decay time of their own, set by Damping. Each line loses exactly what its length asks for,
 *   so a long tail keeps its air however often it goes round.
 * - Left and right are different rooms: own diffusers, own reflections, opposite sums of the lines.
 * - Sixteen long lines, half of them drifting slowly, leave no single resonance to ring.
 */
import { NoteGate } from '../delay/gate.js';
import { Room } from '../reverb/room.js';
import { gated } from '../idle-gate.js';

const LINES = 16;
const HF = 6000; // Damping sets the decay time here

// Per space: delay lines at full size (shortest and longest, seconds), early reflections (last one, seconds),
// how loud those are, and whether the sound first runs through a spring
const SPACES = [
  { lines: [0.017, 0.059], early: 0.048, earlyGain: 1.0 }, // Room
  { lines: [0.034, 0.101], early: 0.092, earlyGain: 0.8 }, // Hall
  { lines: [0.013, 0.053], early: 0.018, earlyGain: 0.6 }, // Plate: dense at once, hardly any walls
  { lines: [0.019, 0.047], early: 0.030, earlyGain: 0.5, spring: true }, // Spring
  { lines: [0.023, 0.077], early: 0.062, earlyGain: 0.9 }, // Chamber
];
// Places of the lines between shortest and longest: uneven, so their echoes never fall together
const SPREAD = [0, 0.52, 0.19, 0.77, 0.07, 0.64, 0.31, 0.93, 0.13, 0.58, 0.25, 0.85, 0.42, 0.71, 0.36, 1];
// Reflections: [time as a part of the last one, gain], a set for each side
const EARLY_L = [[0.07, 0.62], [0.19, -0.5], [0.29, 0.55], [0.41, 0.38], [0.53, -0.42], [0.68, 0.3], [0.83, -0.24], [0.97, 0.2]];
const EARLY_R = [[0.11, 0.6], [0.16, 0.46], [0.34, -0.54], [0.46, 0.44], [0.61, 0.34], [0.74, -0.31], [0.88, 0.22], [1, -0.19]];
const WEIGHT_L = EARLY_L.map(tap => tap[1]);
const WEIGHT_R = EARLY_R.map(tap => tap[1]);
const DIFFUSE_L = [0.00471, 0.0036, 0.01273, 0.0093];
const DIFFUSE_R = [0.00523, 0.00319, 0.01183, 0.01031];
const SPRING_STAGES = 40;

// Keep the output projections independent of the feedback matrix rows.
const LEFT = Float32Array.from([-1, 1, 1, -1, 1, -1, 1, -1, 1, 1, 1, -1, 1, 1, 1, 1],
  (sign, i) => sign * (i & 1 ? 0.55 : 0.93));
const RIGHT = Float32Array.from([-1, -1, 1, 1, 1, 1, -1, 1, -1, 1, 1, -1, 1, 1, -1, -1],
  (sign, i) => sign * (i & 1 ? 0.93 : 0.55));

// Rotate both sums together to preserve energy and the balance against dry audio.
const TAP_L = LEFT.map((x, i) => Math.cos(1.84) * x - Math.sin(1.84) * RIGHT[i]);
const TAP_R = RIGHT.map((x, i) => Math.sin(1.84) * LEFT[i] + Math.cos(1.84) * x);

const mixAt = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

// Four butterflies at once, first across rows, then down columns.
function hadamard4(x, i, stride) {
  const a = x[i] + x[i + stride];
  const b = x[i] - x[i + stride];
  const c = x[i + 2 * stride] + x[i + 3 * stride];
  const d = x[i + 2 * stride] - x[i + 3 * stride];
  x[i] = a + c;
  x[i + stride] = b + d;
  x[i + 2 * stride] = a - c;
  x[i + 3 * stride] = b - d;
}

function driftTap(line, at, d, mask) {
  const whole = d | 0;
  const f = d - whole;
  const i = at - whole;
  const a = line[(i + 1) & mask], b = line[i & mask];
  const c = line[(i - 1) & mask], e = line[(i - 2) & mask];
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (e - a + 3 * (b - c))));
}

const LATE_GAIN = 1.12;
const EARLY_GAIN = 0.88;

/** Leaves everything under 0.8 alone and rounds off what is above. */
function soften(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.5 * Math.tanh((a - 0.8) * 2);
  return x < 0 ? -y : y;
}

const powerOfTwo = (n) => 2 ** Math.ceil(Math.log2(n));

// A room that stands still is worked out one part at a time for the whole block, see _steady. Shared by all reverbs.
const BLOCK = 128;
const block = () => new Float64Array(BLOCK);
const A = block(), B = block(), COIL = block(), NEAR_L = block(), NEAR_R = block(), LATE_L = block(), LATE_R = block();
const CROSSED = Array.from({ length: LINES }, () => new Float32Array(BLOCK));

class ModernReverbProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'engine', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'direct', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'distance', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'duck', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'size', defaultValue: 0.6, minValue: 0.1, maxValue: 1 },
      { name: 'decay', defaultValue: 1.9, minValue: 0.1, maxValue: 20 },
      { name: 'damping', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'preDelay', defaultValue: 0.018, minValue: 0, maxValue: 0.5 },
      { name: 'wet', defaultValue: 0.25, minValue: 0, maxValue: 1 },
      { name: 'earlyLateMix', defaultValue: 0.65, minValue: 0, maxValue: 1 },
      { name: 'diffusion', defaultValue: 0.8, minValue: 0, maxValue: 1 },
      { name: 'width', defaultValue: 1, minValue: 0, maxValue: 2 },
      { name: 'modDepth', defaultValue: 0.3, minValue: 0, maxValue: 1 },
      { name: 'modRate', defaultValue: 0.5, minValue: 0.1, maxValue: 5 },
      { name: 'lowCut', defaultValue: 180, minValue: 20, maxValue: 1000 },
      { name: 'highCut', defaultValue: 14000, minValue: 2000, maxValue: 20000 },
      { name: 'shimmer', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'reverbAlgorithm', defaultValue: 4, minValue: 0, maxValue: 5 }, // Grand (5) is available in engine 1
    ];
  }

  constructor() {
    super();
    const sr = globalThis.sampleRate || 48000;
    this.sampleRate = sr;
    this.bypassed = false;
    this.plain = this.listen = 0;
    this.match = this.goalGain = 1;

    this.preLength = powerOfTwo(0.5 * sr + 256);
    this.preL = new Float32Array(this.preLength);
    this.preR = new Float32Array(this.preLength);

    this.diffusersL = DIFFUSE_L.map((s) => new Allpass(s * sr));
    this.diffusersR = DIFFUSE_R.map((s) => new Allpass(s * sr));

    this.plateL = [0.00113, 0.00197, 0.00279].map(s => new Allpass(s * sr));
    this.plateR = [0.00131, 0.00173, 0.00307].map(s => new Allpass(s * sr));
    this.oldL = new Int32Array(8);
    this.oldR = new Int32Array(8);
    this.oldDelay = new Float32Array(LINES);
    this.oldGain = new Float32Array(LINES);
    this.oldKeep = new Float32Array(LINES);
    this.earlyLength = powerOfTwo(0.1 * sr + 256);
    this.earlyL = new Float32Array(this.earlyLength);
    this.earlyR = new Float32Array(this.earlyLength);
    this.earlyAtL = new Int32Array(EARLY_L.length);
    this.earlyAtR = new Int32Array(EARLY_R.length);

    this.lineLength = powerOfTwo(0.105 * sr + 256);
    this.lines = Array.from({ length: LINES }, () => new Float32Array(this.lineLength));
    this.delay = new Float32Array(LINES); // samples, without drift
    this.damped = new Float32Array(LINES);
    this.keep = new Float32Array(LINES);
    this.gain = new Float32Array(LINES);
    this.now = new Float32Array(LINES);
    this.phase = new Float32Array(LINES);
    this.offset = new Float32Array(LINES);
    this.slope = new Float32Array(LINES);
    this.drifted = new Float64Array(LINES); // where the last block left the drift
    this.seen = new Float64Array(PARAMETERS.length).fill(NaN);
    this.steady = null;

    this.spring = new Float64Array(SPRING_STAGES);
    this.shimmer = new OctaveUp(0.18 * sr);

    this.scale = -1;
    this.reset();

    this.port.onmessage = (event) => {
      const { type, data } = event.data;
      if (type === 'before') audition(this, event.data);
      else if (type === 'roomMeter') {
        this.meter = event.data.on ? { power: 0, frames: 0 } : null;
      } else if (type === 'notes') {
        (this.gate ||= new NoteGate(sr)).know(event.data.turns);
        this.port.postMessage({ type: 'heard' });
      } else if (type === 'clock') {
        (this.gate ||= new NoteGate(sr)).clock(event.data.clock, event.data.tempo, globalThis.currentFrame || 0);
      } else if (type === 'bypass') {
        this.bypassed = Boolean(data?.bypassed ?? event.data.value);
        if (this.bypassed) this.room?.reset();
      } else if (type === 'reset' || type === 'flush') {
        if (this.room?.used) {
          if (this.bypassed || this._quietFrames) this.room.reset();
          else this.room.stop = 1;
        }
        if (this.space < 0 || this.bypassed || this._quietFrames) this.reset();
        else this.stop = 1;
      }
    };
  }

  reset() {
    // New memory is empty. Emptying it once more would only hold up the audio thread.
    if (this.used) {
      for (const b of [this.preL, this.preR, this.earlyL, this.earlyR, this.damped, this.now, this.spring, ...this.lines]) b.fill(0);
      for (const d of [...this.diffusersL, ...this.diffusersR, ...this.plateL, ...this.plateR, this.shimmer]) d.reset();
    }
    this.used = false;
    this.at = 0;
    this.cutInL = this.cutOutL = this.cutInR = this.cutOutR = 0;
    this.topL = this.topR = this.earlyTopL = this.earlyTopR = 0;
    this.rising = this.shimmerTop = this.shimmerLowA = this.shimmerLowB = 0;
    this.wetNow = this.pre = this.space = -1;
    this.stop = 0;
    this.inputFade = 1;
    for (let i = 0; i < LINES; i++) this.phase[i] = (i * 2.399963) % (2 * Math.PI);
    this.cross = this.preMix = 1;
    this.oldSpace = -1;
    this.levels = null;
    this.steady = null;
  }

  _place(space, scale) {
    this.decay = 0;
    const [short, long] = space.lines;
    for (let i = 0; i < LINES; i++) this.delay[i] = short * (long / short) ** SPREAD[i] * scale * this.sampleRate;
    for (let i = 0; i < EARLY_L.length; i++) {
      this.earlyAtL[i] = EARLY_L[i][0] * space.early * scale * this.sampleRate;
      this.earlyAtR[i] = EARLY_R[i][0] * space.early * scale * this.sampleRate;
    }
  }

  process(inputs, outputs, parameters) {
    const running = this.render(inputs, outputs, parameters);
    if (this.listen || this.plain) compare(this, inputs, outputs, this.sampleRate);
    return running;
  }

  render(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input?.[0] || !output?.[0]) return true;

    const inL = input[0];
    const inR = input[1] || inL;
    const outL = output[0];
    const outR = output[1] || output[0];
    if (this.bypassed) {
      outL.set(inL);
      if (output[1]) outR.set(inR);
      return true;
    }

    const sr = this.sampleRate;
    const frames = inL.length;
    if (parameters.engine?.[0] >= 0.5) {
      if (this.used) this.reset();
      const room = this.room ||= new Room(sr, hadamard4);
      this.gate?.tell(room, globalThis.currentFrame || 0, frames);
      const song = this.gate?.song;
      // Keep counting through a loop, just as when its repetitions are rendered in sequence.
      const origin = song?.clock ? Math.round(song.clock.frame - song.secondsTo(song.clock.beats) * sr) : null;
      const meter = room.meter = this.meter;
      room.process(input, output, parameters, origin);
      if (meter && (meter.frames += frames) >= sr / 30) {
        this.port.postMessage({ type: 'roomLevel', rms: Math.sqrt(meter.power / (2 * meter.frames)) });
        meter.power = meter.frames = 0;
      }
      return true;
    }
    if (this.room?.used) this.room.reset();
    this.used = true;
    if (this._still(parameters) && frames === BLOCK && !this.stop && this.inputFade === 1 && this.shimmer.clear(this.steady.shimmer)) {
      this._steady(inL, inR, outL, outR);
      return true;
    }
    const P = (name) => parameters[name][0];

    // --- The room ---
    const choice = Math.min(4, P('reverbAlgorithm'));
    const which = Number.isInteger(choice) ? choice : Math.max(0, this.space);
    const scale = 0.32 + 0.68 * P('size');
    // Move read points in the same live network. Clearing it here loses the tail.
    if (this.cross === 1 && (which !== this.space || scale !== this.scale)) {
      if (this.space >= 0) {
        this.oldSpace = this.space;
        this.oldDelay.set(this.delay);
        this.oldL.set(this.earlyAtL);
        this.oldR.set(this.earlyAtR);
        this.oldGain.set(this.gain);
        this.oldKeep.set(this.keep);
        this.cross = 0;
      }
      this.space = which;
      this.scale = scale;
      this._place(SPACES[which], scale);
    }
    const space = SPACES[this.space];
    const springTarget = +(this.space === 3), plateTarget = +(this.space === 2);

    // --- How long lows and highs ring ---
    const decay = Math.max(0.1, P('decay'));
    const decayHigh = decay * (0.07 + 0.88 * (1 - P('damping')) ** 1.2);
    if (this.decay !== decay || this.decayHigh !== decayHigh) {
      this.decay = decay;
      this.decayHigh = decayHigh;
      const cosHF = Math.cos((2 * Math.PI * Math.min(HF, sr * 0.4)) / sr);
      let ringing = 0;
      for (let i = 0; i < LINES; i++) {
        const seconds = this.delay[i] / sr;
        const g = 10 ** ((-3 * seconds) / decay);
        const ratio = 10 ** (-3 * seconds * (1 / decayHigh - 1 / decay));
        // One-pole lowpass that is down by exactly that much at HF
        const a = 1 - ratio * ratio;
        const b = 1 - ratio * ratio * cosHF;
        this.keep[i] = a > 1e-6 ? (b - Math.sqrt(b * b - a * a)) / a : 0;
        this.gain[i] = g;
        ringing += g * g;
      }
      this.ringing = ringing;
    }
    const ringing = this.ringing;
    // A long tail piles up; take half of that back so Decay changes the length more than the level
    const lateLevel = LATE_GAIN * Math.sqrt(Math.sqrt(1 - ringing / LINES));

    // What goes round through the octave is levelled fully, so it fades at every setting
    const shimmerLevel = Math.sqrt(1 - ringing / LINES);

    // --- Drift: every second line moves, each at its own pace ---
    const drift = P('modDepth') * 0.00026 * sr;
    const turn = (2 * Math.PI * P('modRate') * frames) / sr;
    for (let i = 0; i < LINES; i += 2) {
      const from = this.delay[i] + drift * (1 + Math.sin(this.phase[i]));
      this.phase[i] = (this.phase[i] + turn * (0.7 + 0.045 * i)) % (2 * Math.PI);
      const to = this.delay[i] + drift * (1 + Math.sin(this.phase[i]));
      this.offset[i] = from;
      this.slope[i] = (to - from) / frames;
      this.drifted[i] = to;
    }

    // --- Levels ---
    const wet = P('wet');
    const wetFrom = this.wetNow < 0 ? wet : this.wetNow;
    this.wetNow = wet;
    const width = P('width');
    const widthLevel = 1.41 / Math.sqrt(1 + width * width); // equally loud at every width
    const own = (0.5 + width * 0.5) * widthLevel;
    const across = (0.5 - width * 0.5) * widthLevel;
    const mix = P('earlyLateMix');
    const earlyLevel = Math.sqrt(1 - mix) * EARLY_GAIN * space.earlyGain;
    const lateMix = Math.sqrt(mix) * lateLevel;

    const cut = 1 / (1 + (2 * Math.PI * P('lowCut')) / sr);
    const highCut = P('highCut');
    const top = highCut >= 20000 ? 1 : 1 - Math.exp((-2 * Math.PI * highCut) / sr);
    const earlyTop = 1 - Math.exp((-2 * Math.PI * 9000) / sr);
    const diffusion = 0.1 + 0.6 * P('diffusion');
    const shimmer = P('shimmer');
    const shimmerLow = 1 - Math.exp((-2 * Math.PI * 250) / sr);
    const shimmerTop = 1 - Math.exp((-2 * Math.PI * 5000) / sr);

    const { preL, preR, earlyL, earlyR, earlyAtL, earlyAtR, lines, delay, damped, keep, gain, now, offset, slope, spring } = this;
    const [l1, l2, l3, l4] = this.diffusersL;
    const [r1, r2, r3, r4] = this.diffusersR;
    const preMask = this.preLength - 1;
    const earlyMask = this.earlyLength - 1;
    const mask = this.lineLength - 1;
    const wanted = Math.floor(P('preDelay') * sr);
    if (this.pre < 0) this.pre = wanted;
    if (this.preMix === 1 && wanted !== this.pre) {
      this.oldPre = this.pre;
      this.pre = wanted;
      this.preMix = 0;
    }
    const pre = this.pre;
    const rate = 1 / (0.03 * sr);
    const goal = [own, across, earlyLevel, lateMix, top, cut, diffusion];
    const level = this.levels ??= goal.slice();
    const delta = goal.map((x, i) => (x - level[i]) / frames);
    const moving = delta.some(x => x !== 0);
    const stopping = this.stop > 0;
    let at = this.at;
    let { cutInL, cutOutL, cutInR, cutOutR, topL, topR, earlyTopL, earlyTopR, rising } = this;

    for (let n = 0; n < frames; n++) {
      if (moving) for (let i = 0; i < level.length; i++) level[i] += delta[i];
      const crossing = this.cross < 1;
      const fade = ease(this.cross);
      const dryL = Number.isFinite(inL[n]) ? inL[n] : 0;
      const dryR = Number.isFinite(inR[n]) ? inR[n] : 0;
      if (this.inputFade < 1) this.inputFade = Math.min(1, this.inputFade + 1 / (0.01 * sr));
      cutOutL = level[5] * (cutOutL + dryL * this.inputFade - cutInL);
      cutInL = dryL * this.inputFade;
      cutOutR = level[5] * (cutOutR + dryR * this.inputFade - cutInR);
      cutInR = dryR * this.inputFade;
      preL[at & preMask] = cutOutL;
      preR[at & preMask] = cutOutR;
      let left = preL[(at - pre) & preMask];
      let right = preR[(at - pre) & preMask];

      if (this.preMix < 1) {
        const t = ease(this.preMix);
        left = mixAt(preL[(at - this.oldPre) & preMask], left, t);
        right = mixAt(preR[(at - this.oldPre) & preMask], right, t);
        this.preMix = Math.min(1, this.preMix + rate);
      }

      const springMix = crossing ? mixAt(+(this.oldSpace === 3), springTarget, fade) : springTarget;
      const plateMix = crossing ? mixAt(+(this.oldSpace === 2), plateTarget, fade) : plateTarget;
      if (springMix > 0) {
        // A coil passes lows and highs at different speeds: the chirp
        let x = (left + right) * 0.5;
        for (let s = 0; s < SPRING_STAGES; s++) {
          const y = spring[s] - 0.62 * x;
          spring[s] = x + 0.62 * y;
          x = y;
        }
        left = mixAt(left, x, springMix);
        right = mixAt(right, x, springMix);
      }
      const g = level[6];
      if (plateMix > 0) {
        let l = left, r = right;
        for (let i = 0; i < 3; i++) {
          l = this.plateL[i].run(l, g);
          r = this.plateR[i].run(r, g);
        }
        left = mixAt(left, l, plateMix);
        right = mixAt(right, r, plateMix);
      }

      left = l2.run(l1.run(left, g), g);
      right = r2.run(r1.run(right, g), g);

      // Early reflections: each wall answers on its own side, a little of the other side mixed in
      earlyL[at & earlyMask] = left * 0.8 + right * 0.2;
      earlyR[at & earlyMask] = right * 0.8 + left * 0.2;
      let nearL = 0;
      let nearR = 0;
      for (let i = 0; i < 8; i++) {
        let l = earlyL[(at - earlyAtL[i]) & earlyMask];
        let r = earlyR[(at - earlyAtR[i]) & earlyMask];
        if (crossing) {
          l = mixAt(earlyL[(at - this.oldL[i]) & earlyMask], l, fade);
          r = mixAt(earlyR[(at - this.oldR[i]) & earlyMask], r, fade);
        }
        nearL += l * WEIGHT_L[i];
        nearR += r * WEIGHT_R[i];
      }
      earlyTopL += (nearL - earlyTopL) * earlyTop;
      earlyTopR += (nearR - earlyTopR) * earlyTop;

      if (shimmer > 0.001) {
        const up = this.shimmer.run(rising) * shimmer * 0.9;
        left += up;
        right += up;
      }
      left = l4.run(l3.run(left, g), g) * 0.35;
      right = r4.run(r3.run(right, g), g) * 0.35;

      // Read the lines: even ones drift (four-point interpolation keeps their highs), odd ones stand still
      for (let i = 0; i < LINES; i += 2) {
        const j = i + 1;
        const d = offset[i] + slope[i] * n;
        let x = driftTap(lines[i], at, d, mask);
        let y = lines[j][(at - (delay[j] | 0)) & mask];
        let a = keep[i], b = keep[j], u = gain[i], v = gain[j];
        if (crossing) {
          x = mixAt(driftTap(lines[i], at, d - delay[i] + this.oldDelay[i], mask), x, fade);
          y = mixAt(lines[j][(at - (this.oldDelay[j] | 0)) & mask], y, fade);
          a = mixAt(this.oldKeep[i], a, fade);
          b = mixAt(this.oldKeep[j], b, fade);
          u = mixAt(this.oldGain[i], u, fade);
          v = mixAt(this.oldGain[j], v, fade);
        }
        damped[i] = x + (damped[i] - x) * a;
        damped[j] = y + (damped[j] - y) * b;
        now[i] = damped[i] * u;
        now[j] = damped[j] * v;
      }
      if (crossing) this.cross = Math.min(1, this.cross + rate * 0.6);
      for (let i = 0; i < LINES; i += 4) hadamard4(now, i, 1);
      for (let i = 0; i < 4; i++) hadamard4(now, i, 4);
      let lateL = 0;
      let lateR = 0;
      for (let i = 0; i < LINES; i += 2) {
        lines[i][at & mask] = left + now[i] * 0.25;
        lines[i + 1][at & mask] = right + now[i + 1] * 0.25;
        lateL += damped[i] * TAP_L[i] + damped[i + 1] * TAP_L[i + 1];
        lateR += damped[i] * TAP_R[i] + damped[i + 1] * TAP_R[i + 1];
      }
      if (shimmer > 0.001) {
        this.shimmerTop += ((lateL + lateR) * 0.5 * shimmerLevel - this.shimmerTop) * shimmerTop;
        // The lowest lows would stay where they are and pile up: keep them out of the circle
        this.shimmerLowA += (this.shimmerTop - this.shimmerLowA) * shimmerLow;
        const once = this.shimmerTop - this.shimmerLowA;
        this.shimmerLowB += (once - this.shimmerLowB) * shimmerLow;
        rising = once - this.shimmerLowB;
      }

      const roomL = earlyTopL * level[2] + lateL * level[3];
      const roomR = earlyTopR * level[2] + lateR * level[3];
      topL += (roomL - topL) * level[4];
      topR += (roomR - topR) * level[4];

      // Dry stays full up to 50 %, then fades out so that 100 % is reverb only
      const amount = wetFrom + ((wet - wetFrom) * (n + 1)) / frames;
      const dry = amount <= 0.5 ? 1 : 2 * (1 - amount);
      if (stopping) this.stop = Math.max(0, this.stop - 1 / (0.01 * sr));
      const tail = stopping ? ease(this.stop) : 1;
      outL[n] = dryL * dry + soften((topL * level[0] + topR * level[1]) * amount) * tail;
      outR[n] = dryR * dry + soften((topR * level[0] + topL * level[1]) * amount) * tail;
      at++;
    }

    // A broken sample from another effect would circle in here for ever
    if (!Number.isFinite(outL[frames - 1] + outR[frames - 1] + now[0])) {
      this.reset();
      outL.fill(0);
      outR.fill(0);
      return true;
    }
    this.levels = goal;
    this.at = at & 0x3fffffff;
    Object.assign(this, { cutInL, cutOutL, cutInR, cutOutR, topL, topR, earlyTopL, earlyTopR, rising });
    if (stopping && !this.stop) {
      this.reset();
      this.inputFade = 0;
      return true;
    }
    // Nothing on its way or waiting any more: the next block may take the short road
    const settled = this.cross === 1 && which === this.space && scale === this.scale && this.preMix === 1 && wanted === pre;
    this.steady = settled && !moving && wetFrom === wet && Math.min(...delay) > BLOCK + 2
      ? { drift, turn, wet, own, across, earlyLevel, lateMix, top, cut, diffusion, earlyTop, shimmer, shimmerLevel, shimmerLow, shimmerTop } : null;
    return true;
  }

  /** Are all settings what they were in the last block? */
  _still(parameters) {
    const { seen } = this;
    let same = this.steady !== null;
    for (let i = 0; i < PARAMETERS.length; i++) {
      const value = parameters[PARAMETERS[i]][0];
      if (value !== seen[i]) { seen[i] = value; same = false; }
    }
    return same;
  }

  /**
   * The same room to the last bit, at half the work: every delay in the circle is longer than a block, so each part
   * can run through the whole block before the next one begins.
   */
  _steady(inL, inR, outL, outR) {
    const { drift, turn, wet, own, across, earlyLevel, lateMix, top, cut, diffusion: g, earlyTop, shimmer, shimmerLevel, shimmerLow, shimmerTop } = this.steady;
    const { preL, preR, earlyL, earlyR, earlyAtL, earlyAtR, lines, delay, damped, keep, gain, offset, slope, drifted, phase, at, pre, spring } = this;
    for (let i = 0; i < LINES; i += 2) {
      const from = drifted[i];
      phase[i] = (phase[i] + turn * (0.7 + 0.045 * i)) % (2 * Math.PI);
      const to = drifted[i] = delay[i] + drift * (1 + Math.sin(phase[i]));
      offset[i] = from;
      slope[i] = (to - from) / BLOCK;
    }

    // --- Low cut and pre-delay ---
    const preMask = this.preLength - 1;
    let { cutInL, cutOutL, cutInR, cutOutR } = this;
    for (let n = 0; n < BLOCK; n++) {
      const dryL = Number.isFinite(inL[n]) ? inL[n] : 0;
      const dryR = Number.isFinite(inR[n]) ? inR[n] : 0;
      cutOutL = cut * (cutOutL + dryL - cutInL);
      cutInL = dryL;
      cutOutR = cut * (cutOutR + dryR - cutInR);
      cutInR = dryR;
      const i = at + n;
      preL[i & preMask] = cutOutL;
      preR[i & preMask] = cutOutR;
      A[n] = preL[(i - pre) & preMask];
      B[n] = preR[(i - pre) & preMask];
    }
    if (this.space === 3) {
      for (let n = 0; n < BLOCK; n++) COIL[n] = (A[n] + B[n]) * 0.5; // both sides go into one coil
      for (let s = 0; s < SPRING_STAGES; s += 4) {
        let s0 = spring[s], s1 = spring[s + 1], s2 = spring[s + 2], s3 = spring[s + 3];
        for (let n = 0; n < BLOCK; n++) {
          const x = COIL[n], y0 = s0 - 0.62 * x, y1 = s1 - 0.62 * y0, y2 = s2 - 0.62 * y1, y3 = s3 - 0.62 * y2;
          s0 = x + 0.62 * y0;
          s1 = y0 + 0.62 * y1;
          s2 = y1 + 0.62 * y2;
          s3 = y2 + 0.62 * y3;
          COIL[n] = y3;
        }
        spring[s] = s0;
        spring[s + 1] = s1;
        spring[s + 2] = s2;
        spring[s + 3] = s3;
      }
      for (let n = 0; n < BLOCK; n++) {
        A[n] += COIL[n] - A[n];
        B[n] += COIL[n] - B[n];
      }
    }
    if (this.space === 2) {
      LATE_L.set(A);
      LATE_R.set(B);
      for (let i = 0; i < 3; i++) {
        this.plateL[i].block(LATE_L, g);
        this.plateR[i].block(LATE_R, g);
      }
      for (let n = 0; n < BLOCK; n++) {
        A[n] += LATE_L[n] - A[n];
        B[n] += LATE_R[n] - B[n];
      }
    }
    const { diffusersL, diffusersR } = this;
    diffusersL[0].block(A, g);
    diffusersL[1].block(A, g);
    diffusersR[0].block(B, g);
    diffusersR[1].block(B, g);

    // --- Early reflections ---
    const earlyMask = this.earlyLength - 1;
    for (let n = 0; n < BLOCK; n++) {
      earlyL[(at + n) & earlyMask] = A[n] * 0.8 + B[n] * 0.2;
      earlyR[(at + n) & earlyMask] = B[n] * 0.8 + A[n] * 0.2;
    }
    let { earlyTopL, earlyTopR, topL, topR } = this;
    this._walls(NEAR_L, earlyL, earlyAtL, WEIGHT_L, at, earlyMask);
    this._walls(NEAR_R, earlyR, earlyAtR, WEIGHT_R, at, earlyMask);

    if (shimmer > 0.001) this.shimmer.add(A, B, shimmer);
    diffusersL[2].block(A, g);
    diffusersL[3].block(A, g);
    diffusersR[2].block(B, g);
    diffusersR[3].block(B, g);

    // --- The lines, four at a time: read, damp, and the first half of the matrix ---
    const mask = this.lineLength - 1;
    LATE_L.fill(0);
    LATE_R.fill(0);
    for (let i = 0; i < LINES; i += 4) {
      const j = i + 1, k = i + 2, m = i + 3;
      const line0 = lines[i], line1 = lines[j], line2 = lines[k], line3 = lines[m];
      const out0 = CROSSED[i], out1 = CROSSED[j], out2 = CROSSED[k], out3 = CROSSED[m];
      const from0 = offset[i], step0 = slope[i], from2 = offset[k], step2 = slope[k], at1 = at - (delay[j] | 0), at3 = at - (delay[m] | 0);
      const a0 = keep[i], a1 = keep[j], a2 = keep[k], a3 = keep[m], g0 = gain[i], g1 = gain[j], g2 = gain[k], g3 = gain[m];
      const l0 = TAP_L[i], l1 = TAP_L[j], l2 = TAP_L[k], l3 = TAP_L[m], r0 = TAP_R[i], r1 = TAP_R[j], r2 = TAP_R[k], r3 = TAP_R[m];
      let d0 = damped[i], d1 = damped[j], d2 = damped[k], d3 = damped[m];
      for (let n = 0; n < BLOCK; n++) {
        const x0 = driftTap(line0, at + n, from0 + step0 * n, mask), x1 = line1[(at1 + n) & mask];
        const x2 = driftTap(line2, at + n, from2 + step2 * n, mask), x3 = line3[(at3 + n) & mask];
        d0 = Math.fround(x0 + (d0 - x0) * a0);
        d1 = Math.fround(x1 + (d1 - x1) * a1);
        d2 = Math.fround(x2 + (d2 - x2) * a2);
        d3 = Math.fround(x3 + (d3 - x3) * a3);
        const y0 = Math.fround(d0 * g0), y1 = Math.fround(d1 * g1), y2 = Math.fround(d2 * g2), y3 = Math.fround(d3 * g3);
        const a = y0 + y1, b = y0 - y1, c = y2 + y3, d = y2 - y3;
        out0[n] = a + c;
        out1[n] = b + d;
        out2[n] = a - c;
        out3[n] = b - d;
        LATE_L[n] = LATE_L[n] + (d0 * l0 + d1 * l1) + (d2 * l2 + d3 * l3);
        LATE_R[n] = LATE_R[n] + (d0 * r0 + d1 * r1) + (d2 * r2 + d3 * r3);
      }
      damped[i] = d0;
      damped[j] = d1;
      damped[k] = d2;
      damped[m] = d3;
    }
    // --- The other half, and back into the lines ---
    let check = 0;
    for (let i = 0; i < 4; i++) {
      const feed = i & 1 ? B : A;
      const in0 = CROSSED[i], in1 = CROSSED[i + 4], in2 = CROSSED[i + 8], in3 = CROSSED[i + 12];
      const line0 = lines[i], line1 = lines[i + 4], line2 = lines[i + 8], line3 = lines[i + 12];
      for (let n = 0; n < BLOCK; n++) {
        const x = feed[n] * 0.35, to = (at + n) & mask;
        const a = in0[n] + in1[n], b = in0[n] - in1[n], c = in2[n] + in3[n], d = in2[n] - in3[n];
        check = a + c;
        line0[to] = x + Math.fround(a + c) * 0.25;
        line1[to] = x + Math.fround(b + d) * 0.25;
        line2[to] = x + Math.fround(a - c) * 0.25;
        line3[to] = x + Math.fround(b - d) * 0.25;
      }
    }
    if (shimmer > 0.001) this._rise(shimmerLevel, shimmerTop, shimmerLow);

    // --- Out ---
    const dry = wet <= 0.5 ? 1 : 2 * (1 - wet);
    for (let n = 0; n < BLOCK; n++) {
      earlyTopL += (NEAR_L[n] - earlyTopL) * earlyTop;
      earlyTopR += (NEAR_R[n] - earlyTopR) * earlyTop;
      topL += (earlyTopL * earlyLevel + LATE_L[n] * lateMix - topL) * top;
      topR += (earlyTopR * earlyLevel + LATE_R[n] * lateMix - topR) * top;
      const dryL = Number.isFinite(inL[n]) ? inL[n] : 0;
      const dryR = Number.isFinite(inR[n]) ? inR[n] : 0;
      outL[n] = dryL * dry + soften((topL * own + topR * across) * wet);
      outR[n] = dryR * dry + soften((topR * own + topL * across) * wet);
    }
    if (!Number.isFinite(outL[BLOCK - 1] + outR[BLOCK - 1] + check)) {
      this.reset();
      outL.fill(0);
      outR.fill(0);
      return;
    }
    this.at = (at + BLOCK) & 0x3fffffff;
    this.cutInL = cutInL;
    this.cutOutL = cutOutL;
    this.cutInR = cutInR;
    this.cutOutR = cutOutR;
    this.topL = topL;
    this.topR = topR;
    this.earlyTopL = earlyTopL;
    this.earlyTopR = earlyTopR;
  }

  /** The eight reflections of one side. */
  _walls(out, line, places, weights, at, mask) {
    const [w0, w1, w2, w3, w4, w5, w6, w7] = weights;
    const p0 = at - places[0], p1 = at - places[1], p2 = at - places[2], p3 = at - places[3];
    const p4 = at - places[4], p5 = at - places[5], p6 = at - places[6], p7 = at - places[7];
    for (let n = 0; n < BLOCK; n++) {
      out[n] = line[(p0 + n) & mask] * w0 + line[(p1 + n) & mask] * w1 + line[(p2 + n) & mask] * w2 + line[(p3 + n) & mask] * w3
        + line[(p4 + n) & mask] * w4 + line[(p5 + n) & mask] * w5 + line[(p6 + n) & mask] * w6 + line[(p7 + n) & mask] * w7;
    }
  }

  /** What the lines give goes into the octave. */
  _rise(level, top, low) {
    const { buffer, at, length } = this.shimmer, mask = length - 1;
    let { rising, shimmerTop, shimmerLowA, shimmerLowB } = this;
    for (let n = 0; n < BLOCK; n++) {
      buffer[(at + n) & mask] = rising;
      shimmerTop += ((LATE_L[n] + LATE_R[n]) * 0.5 * level - shimmerTop) * top;
      shimmerLowA += (shimmerTop - shimmerLowA) * low;
      const once = shimmerTop - shimmerLowA;
      shimmerLowB += (once - shimmerLowB) * low;
      rising = once - shimmerLowB;
    }
    this.shimmer.at = (at + BLOCK) & mask;
    this.rising = rising;
    this.shimmerTop = shimmerTop;
    this.shimmerLowA = shimmerLowA;
    this.shimmerLowB = shimmerLowB;
  }
}

const PARAMETERS = ModernReverbProcessor.parameterDescriptors.filter((p) => !['engine', 'direct', 'duck', 'distance'].includes(p.name)).map((p) => p.name);

/** Smears a sound without colouring it. */
class Allpass {
  constructor(samples) {
    this.buffer = new Float32Array(Math.max(1, Math.round(samples)));
    this.at = 0;
  }

  reset() {
    this.buffer.fill(0);
    this.at = 0;
  }

  run(x, g) {
    const held = this.buffer[this.at];
    const w = x + held * g;
    this.buffer[this.at] = w;
    if (++this.at >= this.buffer.length) this.at = 0;
    return held - w * g;
  }

  block(x, g) {
    const { buffer } = this, { length } = buffer;
    let { at } = this;
    for (let n = 0; n < BLOCK;) {
      for (const end = Math.min(BLOCK, n + length - at); n < end; n++, at++) {
        const held = buffer[at];
        const w = x[n] + held * g;
        buffer[at] = w;
        x[n] = held - w * g;
      }
      if (at >= length) at = 0;
    }
    this.at = at;
  }
}

const fades = new Map();
/** The fade of the octave for every distance, one table for all reverbs. */
function fadesOf(window) {
  let table = fades.get(window);
  if (!table) {
    fades.set(window, table = new Float64Array(window + 1));
    for (let back = 0; back <= window; back++) table[back] = Math.sin((Math.PI * back) / window) ** 2;
  }
  return table;
}

/** One octave up: two read points running at double speed, fading into each other. */
class OctaveUp {
  constructor(window) {
    this.window = Math.floor(window);
    this.length = powerOfTwo(this.window + 4);
    this.buffer = new Float32Array(this.length);
    this.fades = fadesOf(this.window);
    this.reset();
  }

  reset() {
    this.buffer.fill(0);
    this.at = 0;
    this.back = this.window;
  }

  /** Does it read only what was there before this block? Not when one of its points is about to jump. */
  clear(amount) {
    if (amount <= 0.001) return true;
    const half = this.window >> 1, room = 2 * BLOCK;
    return this.back > room && (this.back - half > room || this.back <= half + 1);
  }

  /** Adds a block to both sides. What it is fed with comes later, from _rise. */
  add(left, right, amount) {
    const { buffer, fades, at } = this, mask = this.length - 1, half = this.window >> 1;
    let { back } = this;
    const apart = back > half + 1 ? -half : half;
    for (let n = 0; n < BLOCK; n++) {
      back--;
      const fade = fades[back];
      const up = (buffer[(at + n - back) & mask] * fade + buffer[(at + n - back - apart) & mask] * (1 - fade)) * amount * 0.9;
      left[n] += up;
      right[n] += up;
    }
    this.back = back;
  }

  run(x) {
    const mask = this.length - 1;
    this.buffer[this.at & mask] = x;
    // The distance shrinks by one sample per sample, so the reading point moves twice as fast
    this.back = this.back > 1 ? this.back - 1 : this.window;
    const half = this.window >> 1;
    const other = this.back > half ? this.back - half : this.back + half;
    const fade = this.fades[this.back];
    const y = this.buffer[(this.at - this.back) & mask] * fade + this.buffer[(this.at - other) & mask] * (1 - fade);
    this.at = (this.at + 1) & mask;
    return y;
  }
}

registerProcessor('modern-reverb-processor', gated(ModernReverbProcessor));
