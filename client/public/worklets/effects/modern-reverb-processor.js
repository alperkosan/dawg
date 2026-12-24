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
const DIFFUSE_L = [0.00471, 0.0036, 0.01273, 0.0093];
const DIFFUSE_R = [0.00523, 0.00319, 0.01183, 0.01031];
const SPRING_STAGES = 40;

const LATE_GAIN = 1.05;
const EARLY_GAIN = 0.88;

/** Leaves everything under 0.8 alone and rounds off what is above. */
function soften(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.5 * Math.tanh((a - 0.8) * 2);
  return x < 0 ? -y : y;
}

const powerOfTwo = (n) => 2 ** Math.ceil(Math.log2(n));

class ModernReverbProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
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
      { name: 'reverbAlgorithm', defaultValue: 4, minValue: 0, maxValue: 4 }, // Room, Hall, Plate, Spring, Chamber
    ];
  }

  constructor() {
    super();
    const sr = globalThis.sampleRate || 48000;
    this.sampleRate = sr;
    this.bypassed = false;

    this.preLength = powerOfTwo(0.5 * sr + 256);
    this.preL = new Float32Array(this.preLength);
    this.preR = new Float32Array(this.preLength);

    this.diffusersL = DIFFUSE_L.map((s) => new Allpass(s * sr));
    this.diffusersR = DIFFUSE_R.map((s) => new Allpass(s * sr));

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
    this.phase = Float32Array.from({ length: LINES }, (_, i) => (i * 2.399963) % (2 * Math.PI));
    this.offset = new Float32Array(LINES);
    this.slope = new Float32Array(LINES);

    this.spring = new Float32Array(SPRING_STAGES * 2);
    this.shimmer = new OctaveUp(0.18 * sr);

    this.space = -1;
    this.scale = -1;
    this.reset();

    this.port.onmessage = (event) => {
      const { type, data } = event.data;
      if (type === 'bypass') this.bypassed = Boolean(data?.bypassed ?? event.data.value);
      else if (type === 'reset' || type === 'flush') this.reset();
    };
  }

  reset() {
    for (const b of [this.preL, this.preR, this.earlyL, this.earlyR, this.damped, this.now, this.spring, ...this.lines]) b.fill(0);
    for (const d of [...this.diffusersL, ...this.diffusersR, this.shimmer]) d.reset();
    this.at = 0;
    this.cutInL = this.cutOutL = this.cutInR = this.cutOutR = 0;
    this.topL = this.topR = this.earlyTopL = this.earlyTopR = 0;
    this.rising = this.shimmerTop = this.shimmerLowA = this.shimmerLowB = 0;
    this.wetNow = -1;
  }

  _place(space, scale) {
    const [short, long] = space.lines;
    for (let i = 0; i < LINES; i++) this.delay[i] = short * (long / short) ** SPREAD[i] * scale * this.sampleRate;
    for (let i = 0; i < EARLY_L.length; i++) {
      this.earlyAtL[i] = EARLY_L[i][0] * space.early * scale * this.sampleRate;
      this.earlyAtR[i] = EARLY_R[i][0] * space.early * scale * this.sampleRate;
    }
  }

  process(inputs, outputs, parameters) {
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
    const P = (name) => parameters[name][0];

    // --- The room ---
    const which = Math.max(0, Math.min(4, Math.floor(P('reverbAlgorithm'))));
    const space = SPACES[which];
    const wantedScale = 0.32 + 0.68 * P('size');
    if (which !== this.space) {
      if (this.space >= 0) this.reset();
      this.space = which;
      this.scale = wantedScale;
      this._place(space, this.scale);
    } else if (Math.abs(wantedScale - this.scale) > 1e-4) {
      this.scale += (wantedScale - this.scale) * 0.03; // the walls glide while Size is turned
      this._place(space, this.scale);
    }

    // --- How long lows and highs ring ---
    const decay = Math.max(0.1, P('decay'));
    const decayHigh = decay * (0.07 + 0.88 * (1 - P('damping')) ** 1.2);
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
    const pre = Math.floor(P('preDelay') * sr);
    let at = this.at;
    let { cutInL, cutOutL, cutInR, cutOutR, topL, topR, earlyTopL, earlyTopR, rising } = this;

    for (let n = 0; n < frames; n++) {
      const dryL = inL[n];
      const dryR = inR[n];
      cutOutL = cut * (cutOutL + dryL - cutInL);
      cutInL = dryL;
      cutOutR = cut * (cutOutR + dryR - cutInR);
      cutInR = dryR;
      preL[at & preMask] = cutOutL;
      preR[at & preMask] = cutOutR;
      let left = preL[(at - pre) & preMask];
      let right = preR[(at - pre) & preMask];

      if (space.spring) {
        // A coil passes lows and highs at different speeds: the chirp
        let x = (left + right) * 0.5;
        for (let s = 0; s < SPRING_STAGES * 2; s += 2) {
          const y = -0.62 * x + spring[s] + 0.62 * spring[s + 1];
          spring[s] = x;
          spring[s + 1] = y;
          x = y;
        }
        left = right = x;
      }

      left = l2.run(l1.run(left, diffusion), diffusion);
      right = r2.run(r1.run(right, diffusion), diffusion);

      // Early reflections: each wall answers on its own side, a little of the other side mixed in
      earlyL[at & earlyMask] = left * 0.8 + right * 0.2;
      earlyR[at & earlyMask] = right * 0.8 + left * 0.2;
      let nearL = 0;
      let nearR = 0;
      for (let i = 0; i < 8; i++) {
        nearL += earlyL[(at - earlyAtL[i]) & earlyMask] * EARLY_L[i][1];
        nearR += earlyR[(at - earlyAtR[i]) & earlyMask] * EARLY_R[i][1];
      }
      earlyTopL += (nearL - earlyTopL) * earlyTop;
      earlyTopR += (nearR - earlyTopR) * earlyTop;

      if (shimmer > 0.001) {
        const up = this.shimmer.run(rising) * shimmer * 0.9;
        left += up;
        right += up;
      }
      left = l4.run(l3.run(left, diffusion), diffusion) * 0.35;
      right = r4.run(r3.run(right, diffusion), diffusion) * 0.35;

      // Read the lines: even ones drift (four-point interpolation keeps their highs), odd ones stand still
      for (let i = 0; i < LINES; i += 2) {
        const line = lines[i];
        const d = offset[i] + slope[i] * n;
        const whole = d | 0;
        const f = d - whole;
        const y0 = line[(at - whole + 1) & mask];
        const y1 = line[(at - whole) & mask];
        const y2 = line[(at - whole - 1) & mask];
        const y3 = line[(at - whole - 2) & mask];
        const c1 = 0.5 * (y2 - y0);
        const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
        const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
        const x = y1 + f * (c1 + f * (c2 + f * c3));
        damped[i] = x + (damped[i] - x) * keep[i];
        now[i] = damped[i] * gain[i];
        const j = i + 1;
        const z = lines[j][(at - (delay[j] | 0)) & mask];
        damped[j] = z + (damped[j] - z) * keep[j];
        now[j] = damped[j] * gain[j];
      }

      // Every line answers into every other one (Hadamard, loses and adds nothing)
      for (let step = 1; step < LINES; step <<= 1) {
        for (let i = 0; i < LINES; i += step << 1) {
          for (let j = i; j < i + step; j++) {
            const a = now[j];
            const b = now[j + step];
            now[j] = a + b;
            now[j + step] = a - b;
          }
        }
      }
      for (let i = 0; i < LINES; i += 2) {
        lines[i][at & mask] = left + now[i] * 0.25;
        lines[i + 1][at & mask] = right + now[i + 1] * 0.25;
      }

      // Two different sums of the same lines: as wide as two rooms
      let lateL = 0;
      let lateR = 0;
      for (let i = 0; i < LINES; i += 4) {
        const a = damped[i];
        const b = damped[i + 1];
        const c = damped[i + 2];
        const d = damped[i + 3];
        lateL += a + b * 0.35 - c - d * 0.35;
        lateR += b - a * 0.35 - d + c * 0.35;
      }
      if (shimmer > 0.001) {
        this.shimmerTop += ((lateL + lateR) * 0.5 * shimmerLevel - this.shimmerTop) * shimmerTop;
        // The lowest lows would stay where they are and pile up: keep them out of the circle
        this.shimmerLowA += (this.shimmerTop - this.shimmerLowA) * shimmerLow;
        const once = this.shimmerTop - this.shimmerLowA;
        this.shimmerLowB += (once - this.shimmerLowB) * shimmerLow;
        rising = once - this.shimmerLowB;
      }

      const roomL = earlyTopL * earlyLevel + lateL * lateMix;
      const roomR = earlyTopR * earlyLevel + lateR * lateMix;
      topL += (roomL - topL) * top;
      topR += (roomR - topR) * top;

      // Dry stays full up to 50 %, then fades out so that 100 % is reverb only
      const amount = wetFrom + ((wet - wetFrom) * (n + 1)) / frames;
      const dry = amount <= 0.5 ? 1 : 2 * (1 - amount);
      outL[n] = dryL * dry + soften((topL * own + topR * across) * amount);
      outR[n] = dryR * dry + soften((topR * own + topL * across) * amount);
      at++;
    }

    // A broken sample from another effect would circle in here for ever
    if (!Number.isFinite(outL[frames - 1] + outR[frames - 1] + now[0])) {
      this.reset();
      outL.fill(0);
      outR.fill(0);
      return true;
    }
    this.at = at & 0x3fffffff;
    Object.assign(this, { cutInL, cutOutL, cutInR, cutOutR, topL, topR, earlyTopL, earlyTopR, rising });
    return true;
  }
}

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
}

/** One octave up: two read points running at double speed, fading into each other. */
class OctaveUp {
  constructor(window) {
    this.window = Math.floor(window);
    this.length = powerOfTwo(this.window + 4);
    this.buffer = new Float32Array(this.length);
    this.reset();
  }

  reset() {
    this.buffer.fill(0);
    this.at = 0;
    this.back = this.window;
  }

  run(x) {
    const mask = this.length - 1;
    this.buffer[this.at & mask] = x;
    // The distance shrinks by one sample per sample, so the reading point moves twice as fast
    this.back = this.back > 1 ? this.back - 1 : this.window;
    const half = this.window >> 1;
    const other = this.back > half ? this.back - half : this.back + half;
    const fade = Math.sin((Math.PI * this.back) / this.window) ** 2;
    const y = this.buffer[(this.at - this.back) & mask] * fade + this.buffer[(this.at - other) & mask] * (1 - fade);
    this.at = (this.at + 1) & mask;
    return y;
  }
}

registerProcessor('modern-reverb-processor', gated(ModernReverbProcessor));
