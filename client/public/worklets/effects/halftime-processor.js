/**
 * HalfTime: replays the start of every cycle slower (or faster), then jumps back to "now".
 *
 * A playhead reads the recorded input at `rate`. At each cycle start it returns to the live
 * position, so at 1/2 speed the first half of the bar fills the whole bar. There is no latency.
 * When the pitch should differ from the speed, the playhead is read through aligned grains.
 *
 * Messages in:  { type: 'sync', beats, time }  song position in beats at an audio context time
 * Messages out: { type: 'time', phase, source, peak }  phase 0..1 in the cycle, source position
 *               being heard on the same scale, and the input peak since the last message
 */
import { Coming, Selector, finite, glide, secondsBefore } from '../motion.js';
import { beatRandom } from '../beat-random.js';
import { gated } from '../idle-gate.js';
const CLEAN = { flutter: 0, wowHz: 0, warmth: 0, lowpass: 0, glitch: 0 };
const CHARACTERS = [
  CLEAN,
  { flutter: 0.5, wowHz: 0.7, warmth: 35, lowpass: 11000, glitch: 0 }, // tape
  CLEAN, // grains: scattered grains instead of a clean read
  { flutter: 0.8, wowHz: 0.55, warmth: 20, lowpass: 14000, glitch: 0 }, // vinyl, once per turn at 33 rpm
  { flutter: 1.2, wowHz: 1.1, warmth: 45, lowpass: 5500, glitch: 0 }, // cassette
  { ...CLEAN, glitch: 0.4 }, // glitch: skips
];
const GUARD = 3; // samples the interpolator needs behind the write position
const MAX_GRAINS = 24;
const HANN = Float32Array.from({ length: 4097 }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * i / 2048));

class HalfTimeProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'timing', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'rate', defaultValue: 0.5, minValue: 0.25, maxValue: 2.0 },
      { name: 'cycle', defaultValue: 4, minValue: 1, maxValue: 8 }, // beats
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 300 },
      { name: 'smoothing', defaultValue: 50, minValue: 0, maxValue: 100 }, // tail kept at a jump
      { name: 'pitchShift', defaultValue: -12, minValue: -24, maxValue: 24 }, // used with pitchLock
      { name: 'grainSize', defaultValue: 100, minValue: 50, maxValue: 500 },
      { name: 'grainDensity', defaultValue: 8, minValue: 1, maxValue: 16 },
      { name: 'pitchLock', defaultValue: 0, minValue: 0, maxValue: 1 }, // 0 = pitch follows speed
      { name: 'mix', defaultValue: 100, minValue: 0, maxValue: 100 },
      { name: 'mode', defaultValue: 0, minValue: 0, maxValue: 5 },
      { name: 'analogWarmth', defaultValue: 0, minValue: 0, maxValue: 100 },
      { name: 'glitchAmount', defaultValue: 0, minValue: 0, maxValue: 100 },
      { name: 'reverse', defaultValue: 0, minValue: 0, maxValue: 1 }
    ].map((d) => ({ ...d, automationRate: 'k-rate' }));
  }

  constructor(options) {
    super(options);
    this.sync = options?.processorOptions?.sync || null; // where the song is right now
    this.coming = new Coming(options);
    this.past = secondsBefore(options);
    this.sr = globalThis.sampleRate || 48000;
    this.size = 1 << Math.ceil(Math.log2(this.sr * 16)); // at least 16 s
    this.mask = this.size - 1;
    this.buf = [new Float32Array(this.size), new Float32Array(this.size)];
    this.grains = Array.from({ length: MAX_GRAINS }, () => ({ on: false, lag: 0, t: 0, len: 1, step: 0, gain: 0, slew: 0 }));
    this.playing = []; // the grains that are on, in their order
    this.machine = new Selector();
    this.lock = new Selector();
    this.reverse = new Selector();
    this.timing = new Selector(1);
    this.lp = new Float32Array(2);
    this.bypassed = false;
    this.asked = '';
    this.seed = 1;
    this.clear();
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
      else if (data.type === 'reset' || data.type === 'flush') this.clear();
      else if (data.type === 'sync' && !this.coming.hear(data)) this.sync = data;
    };
  }

  clear() {
    // Only what has been written
    if (this.w) for (const buffer of this.buf) buffer.fill(0, 0, this.w);
    this.w = 0;
    this.speed = null;
    this.controls = null;
    this.turn = 0;
    this.origin = 0;
    this.c = 0; // samples into the cycle
    this.lag = GUARD;
    this.old = { lag: GUARD, t: Infinity, len: 1, back: false };
    this.grains.forEach((g) => { g.on = false; });
    this.playing.length = 0;
    this.last = null;
    this.nextGrain = 0;
    this.grainMix = 0;
    this.fresh = 1; // nothing to fade in after a stop, so the first hit keeps its attack
    this.slice = 0;
    this.skipped = 0;
    this.wow = this.flutterPhase = 0;
    this.lp.fill(0);
    this.peak = 0;
    this.blocks = 0;
    this.waiting = true; // after a stop the first cycle starts with the first sound
  }

  random(slot, salt) {
    if (this.modern) return beatRandom(this.turn * 65536 + slot, salt);
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /** How far behind "now" the playhead is at `c` samples into the cycle. */
  lagAt(c) {
    const { rate, reverse, length } = this.speed;
    if (reverse) return c * (1 + rate);
    return rate > 1 ? (length - c) * (rate - 1) : (c - this.origin) * (1 - rate);
  }

  jump(lag, tail, wrap = false) {
    // Turn the outgoing head back at the cut. Continuing would play the unused beat.
    this.old.back = wrap && this.modern;
    this.old.lag = this.lag;
    this.old.t = 0;
    this.old.len = tail;
    this.lag = lag;
    this.fresh = 0;
  }

  read(buf, lag) {
    const pos = this.w - Math.max(GUARD, lag);
    const i = Math.floor(pos);
    const f = pos - i;
    const m = this.mask;
    const y0 = buf[(i - 1) & m], y1 = buf[i & m], y2 = buf[(i + 1) & m], y3 = buf[(i + 2) & m];
    return y1 + 0.5 * f * (y2 - y0 + f * (2 * y0 - 5 * y1 + 4 * y2 - y3 + f * (3 * (y1 - y2) + y3 - y0)));
  }

  /** Shift a new grain a little so its waveform lines up with the grain already sounding. */
  align(lag, step) {
    const prev = this.last;
    if (!prev?.on) return lag;
    const limit = this.modern ? 48 : 72;
    const points = step > 0 ? Math.min(limit, Math.floor((lag - GUARD) / (14 * step))) : limit;
    if (points < 16) return lag;
    const reach = Math.round(this.sr * 0.012);
    const [L, R] = this.buf;
    let best = -Infinity;
    let found = lag;
    const stride = this.modern ? 6 * Math.max(1, Math.round(this.sr / 48000)) : 6;
    for (let o = 0; o <= reach * 2; o += stride) {
      let dot = 0;
      let energy = 1e-6;
      for (let k = 0; k < points; k++) {
        const d = k * 14 * step;
        const a = Math.floor(this.w - prev.lag + d) & this.mask;
        const b = Math.floor(this.w - lag - o + d) & this.mask;
        const y = L[b] + R[b];
        dot += (L[a] + R[a]) * y;
        energy += y * y;
      }
      const score = dot / Math.sqrt(energy);
      if (score > best) { best = score; found = lag + o; }
    }
    return found;
  }

  grainLag(len, step) {
    let lag = Math.max(this.lag, GUARD + Math.max(0, step - 1) * len);
    const { rate, reverse, length } = this.speed;
    // The entire window, including its fade, must fit before the cut.
    if (this.modern && !reverse && rate < 1) {
      const end = this.origin + (length - this.origin) * rate;
      lag = Math.max(lag, GUARD + this.c + step * len - end);
    }
    return lag;
  }

  spawn(len, step, scatter) {
    const g = this.grains.find((x) => !x.on);
    if (!g) return;
    // Grains read faster than time passes when pitched up: start far enough back
    const lag = this.grainLag(len, step);
    Object.assign(g, { on: true, t: 0, len, step, gain: 1, slew: 0 });
    g.lag = scatter ? lag + this.random(Math.round(this.c / this.nextGrain), 1) * len * 0.7 : this.align(lag, step);
    this.last = g;
    this.gather();
  }

  gather() {
    this.playing.length = 0;
    for (const g of this.grains) if (g.on) this.playing.push(g);
  }

  /** A cycle starts at full level at once, so the downbeat keeps its attack. */
  restart(len, step, overlap, tail) {
    for (const g of this.grains) if (g.on) g.slew = -1 / (this.modern ? Math.min(tail, this.sr * 0.002) : tail);
    const lag = this.grainLag(len, step);
    const hop = Math.floor(len / overlap);
    for (let k = overlap - 1; k >= 0; k--) {
      const g = this.grains.find((x) => !x.on);
      if (!g) return;
      Object.assign(g, { on: true, t: k * hop, len, step, lag, gain: 0, slew: 1 / (this.sr * 0.002) });
      this.last = g;
      this.gather();
    }
    this.nextGrain = hop;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output?.length) return true;
    if (!input?.length || this.bypassed) {
      output.forEach((ch, i) => {
        const x = input?.[i] || input?.[0];
        for (let k = 0; k < ch.length; k++) ch[k] = finite(x?.[k]);
      });
      return true;
    }
    const P = (name) => parameters[name][0];
    this.sync = this.coming.take() || this.sync;
    const inL = input[0];
    const inR = input[1] || inL;
    const n = inL.length;

    this.modern = this.timing.read(parameters.timing);
    // Speed settings change only once they have stopped moving, with one clean jump
    const rate = P('rate');
    const reverse = this.reverse.read(parameters.reverse);
    const beat = (60 / P('bpm')) * this.sr;
    let length = P('cycle') * beat;
    const reach = reverse ? 1 + rate : Math.abs(rate - 1);
    while (length * reach > this.size - this.sr * 3) length /= 2;
    const asked = `${rate}|${reverse}|${length}`;
    if (!this.speed) {
      this.speed = { rate, reverse, length, key: asked };
      this.lag = GUARD + this.lagAt(0);
    } else if (asked !== this.speed.key && asked === this.asked) {
      const speedChanged = rate !== this.speed.rate || reverse !== this.speed.reverse;
      const phase = this.c / this.speed.length;
      const relength = length !== this.speed.length;
      if (relength) this.origin *= length / this.speed.length;
      this.speed = { rate, reverse, length, key: asked };
      if (relength) this.c = (phase * length) % length;
      this.skipped = 0;
      if (speedChanged) this.jump(GUARD + this.lagAt(this.c), this.sr * 0.02);
    }
    this.asked = asked;
    const S = this.speed;

    // The insert timestamp may be ahead of the block during compensated preroll.
    let first = 0;
    const starting = this.sync && this.waiting;
    if (this.sync && S.key === asked) {
      const elapsed = (globalThis.currentTime - this.sync.time) * this.sr;
      if (this.waiting && this.modern) {
        first = Math.max(0, Math.round(-elapsed));
        if (first >= n) return true;
        for (const channel of output) channel.fill(0, 0, first);
      }
      const frames = this.sync.beats * beat + elapsed + first;
      this.turn = Math.floor(frames / S.length);
      const c = frames - this.turn * S.length;
      const seek = Math.abs(c - this.c) > this.sr * 0.004;
      this.c = c;
      if (this.waiting || seek) {
        // At a mid-cycle start the earlier input does not exist.
        this.origin = this.modern && this.waiting && !S.reverse && S.rate < 1 ? c : 0;
        const lag = GUARD + this.lagAt(c);
        if (this.waiting && this.modern) this.lag = lag;
        else if (seek) this.jump(lag, this.sr * 0.02);
      }
      this.sync = null;
      this.waiting = false;
    }

    const machine = this.machine.read(parameters.mode);
    const mode = CHARACTERS[machine];
    const scatter = machine === 2;
    const direction = S.reverse ? -1 : 1;
    const pitch = this.lock.read(parameters.pitchLock) ? Math.pow(2, P('pitchShift') / 12) : S.rate;
    const granular = scatter || Math.abs(pitch / S.rate - 1) > 0.003;
    const grainLen = Math.floor((P('grainSize') / 1000) * this.sr);
    const overlap = Math.min(8, Math.max(2, Math.round(P('grainDensity') / 2)));
    const hop = Math.floor(grainLen / overlap);
    if (this.modern && granular && starting) {
      this.restart(grainLen, pitch * direction, overlap, 1);
      this.nextGrain = hop - Math.floor(this.c % hop);
    }
    const grainGain = (scatter ? 1.5 : 1) * 2 / overlap;
    const tail = this.sr * (0.003 + 0.15 * (P('smoothing') / 100) ** 2);
    const fadeIn = 1 / (this.sr * 0.002);
    const glitch = Math.min(1, mode.glitch + P('glitchAmount') / 100);
    const warmth = Math.min(1, (mode.warmth + P('analogWarmth')) / 100);
    const drive = 1 + warmth * 4;
    // Parallel saturation keeps strong bass from losing level as the drive rises.
    const warm = warmth ? (this.modern ? 0.16 : 1) : 0;
    const makeup = this.modern ? (1.03 + 0.49 * warmth + 0.065 * warmth ** 2 + (machine === 4 ? 0.05 : 0)) / drive : drive ** -0.62;
    const pole = mode.lowpass ? 1 - Math.exp(-2 * Math.PI * mode.lowpass / this.sr) : 1;
    const depth = P('mix') / 100;
    const slew = glide(1);
    const controls = this.controls ??= {
      warm, drive, makeup, pole, depth, flutter: mode.flutter, grainGain
    };
    const outR = output[1];

    for (let i = first; i < n; i++) {
      const xL = finite(inL[i]);
      const xR = finite(inR[i]);
      controls.depth += slew * (depth - controls.depth);
      controls.warm += slew * (warm - controls.warm);
      controls.drive += slew * (drive - controls.drive);
      controls.makeup += slew * (makeup - controls.makeup);
      controls.pole += slew * (pole - controls.pole);
      controls.grainGain += slew * (grainGain - controls.grainGain);
      controls.flutter += slew / 25 * (mode.flutter - controls.flutter);
      const level = Math.max(Math.abs(xL), Math.abs(xR));
      if (level > this.peak) this.peak = level;
      if (this.waiting) {
        if (level > 1e-4) this.waiting = false;
        else {
          output[0][i] = 0;
          if (outR) outR[i] = 0;
          continue;
        }
      }
      this.buf[0][this.w & this.mask] = xL;
      this.buf[1][this.w & this.mask] = xR;
      this.w++;

      // Playhead
      this.c++;
      this.lag += 1 - S.rate * direction;
      this.old.lag += 1 - (this.old.back ? -1 : 1) * S.rate * direction;
      if (!this.waiting && (this.c >= S.length || this.c === 0)) {
        if (this.c > 0) { this.c -= S.length; this.turn++; }
        this.origin = 0;
        this.slice = 0;
        this.skipped = 0;
        this.jump(GUARD + this.lagAt(this.c), tail, true);
        if (granular) this.restart(grainLen, pitch * direction, overlap, tail);
      } else if ((glitch > 0 || this.skipped) && Math.floor((this.c / S.length) * 16) !== this.slice) {
        this.slice = Math.floor((this.c / S.length) * 16);
        const skip = this.random(this.slice, 2) < glitch && (!this.origin || this.c - this.origin > S.length / 16)
          ? (S.length / 16) * S.rate * direction : 0;
        if (skip || this.skipped) this.jump(Math.max(GUARD, GUARD + this.lagAt(this.c) + skip), this.sr * 0.004);
        this.skipped = skip;
      }

      let wobble = 0;
      if (controls.flutter > 1e-5) {
        if (mode.wowHz) this.wowHz = mode.wowHz;
        if (this.past) {
          this.wow += 2 * Math.PI * this.wowHz * this.past;
          this.flutterPhase += 2 * Math.PI * 7.3 * this.past;
          this.past = 0;
        }
        this.wow += 2 * Math.PI * this.wowHz / this.sr;
        this.flutterPhase += 2 * Math.PI * 7.3 / this.sr;
        wobble = controls.flutter * this.sr / 44100 *
          (45 * (1 + Math.sin(this.wow)) + 1.5 * (1 + Math.sin(this.flutterPhase)));
      }

      const target = granular ? 1 : 0;
      if (this.grainMix !== target) {
        const d = target - this.grainMix;
        this.grainMix += Math.sign(d) * Math.min(Math.abs(d), 1 / (this.sr * 0.012));
      }

      let wL = 0;
      let wR = 0;
      if (this.grainMix < 1) {
        this.fresh = Math.min(1, this.fresh + fadeIn);
        const g = this.fresh * (1 - this.grainMix);
        wL = this.read(this.buf[0], this.lag + wobble) * g;
        wR = this.read(this.buf[1], this.lag + wobble) * g;
        if (this.old.t < this.old.len) {
          const t = this.old.t++;
          const tailGain = (1 - t / this.old.len) ** 2;
          const k = (this.modern ? 0.4 * tailGain + 0.6 * (1 - this.fresh) : tailGain) * (1 - this.grainMix);
          wL += this.read(this.buf[0], this.old.lag + wobble) * k;
          wR += this.read(this.buf[1], this.old.lag + wobble) * k;
        }
      }
      if (this.grainMix > 0) {
        if (granular && --this.nextGrain <= 0) {
          this.nextGrain = hop;
          this.spawn(grainLen, pitch * direction, scatter);
        }
        const { playing } = this;
        for (let j = 0; j < playing.length; j++) {
          const g = playing[j];
          if (!g.on) { playing.splice(j--, 1); continue; }
          const k = HANN[Math.round(g.t * 4096 / g.len)] * controls.grainGain * this.grainMix * g.gain;
          wL += this.read(this.buf[0], g.lag + wobble) * k;
          wR += this.read(this.buf[1], g.lag + wobble) * k;
          g.lag += 1 - g.step;
          if (g.slew) g.gain = Math.min(1, g.gain + g.slew);
          if (++g.t >= g.len || g.gain <= 0) g.on = false;
        }
      }

      if (controls.warm > 1e-5) {
        wL += (Math.tanh(wL * controls.drive) * controls.makeup - wL) * controls.warm;
        wR += (Math.tanh(wR * controls.drive) * controls.makeup - wR) * controls.warm;
      }
      if (controls.pole < 0.99999) {
        wL = this.lp[0] += controls.pole * (wL - this.lp[0]);
        wR = this.lp[1] += controls.pole * (wR - this.lp[1]);
      } else {
        this.lp[0] = wL;
        this.lp[1] = wR;
      }

      const mix = controls.depth;
      const gain = this.modern ? 1 / Math.sqrt((1 - mix) ** 2 + mix ** 2) : 1;
      output[0][i] = (xL * (1 - mix) + wL * mix) * gain;
      if (outR) outR[i] = (xR * (1 - mix) + wR * mix) * gain;
    }

    if (++this.blocks >= 4) {
      this.port.postMessage({
        type: 'time', phase: Math.max(0, this.c) / S.length,
        source: (this.c - this.lag + GUARD) / S.length, origin: this.origin / S.length, peak: this.peak,
      });
      this.blocks = 0;
      this.peak = 0;
    }
    return true;
  }
}

registerProcessor('halftime-processor', gated(HalfTimeProcessor, { sleeps: false }));
