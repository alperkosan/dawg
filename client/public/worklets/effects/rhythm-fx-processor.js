/**
 * RhythmFX: a 16-step pattern that opens a gate, or decides when an effect is heard.
 *
 * pattern: array of levels 0..1. In gate mode the level is the step's volume, in every other
 * mode it is how much of the effect the step gets. Read from the saved settings at start, then
 * from 'setPattern' messages (arrays cannot travel as AudioParams).
 *
 * Messages in:  setPattern { pattern }, setStep { step, value },
 *               generateEuclidean { steps, pulses, rotation }, sync { beats, time }
 * Messages out: currentStep { step }, patternGenerated { pattern }
 */
import { Coming, Selector, finite, glide } from '../motion.js';
import { beatRandom } from '../beat-random.js';
import { gated } from '../idle-gate.js';
const GATE = 0, STUTTER = 1, REPEAT = 2, REVERSE = 3, GLITCH = 4, TAPE = 5;

class RhythmFXProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'timing', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'sliceBeats', defaultValue: 0, minValue: 0, maxValue: 4 },
      { name: 'division', defaultValue: 16, minValue: 1, maxValue: 64 }, // steps per bar, own tempo
      { name: 'chance', defaultValue: 100, minValue: 0, maxValue: 100 },
      { name: 'intensity', defaultValue: 100, minValue: 0, maxValue: 100 },
      { name: 'swing', defaultValue: 50, minValue: 0, maxValue: 100 }, // 50 = straight
      { name: 'gateLength', defaultValue: 100, minValue: 5, maxValue: 100 }, // % of the step
      { name: 'bufferSize', defaultValue: 500, minValue: 10, maxValue: 2000 }, // slice, ms
      { name: 'fadeTime', defaultValue: 10, minValue: 1, maxValue: 50 },
      { name: 'glitchAmount', defaultValue: 50, minValue: 0, maxValue: 100 },
      { name: 'tapeSpeed', defaultValue: 100, minValue: -200, maxValue: 200 }, // speed reached at the end
      { name: 'mode', defaultValue: 0, minValue: 0, maxValue: 5 },
      { name: 'bpm', defaultValue: 128, minValue: 20, maxValue: 300 },
      { name: 'tempoSync', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'noteDivision', defaultValue: 0.25, minValue: 0.01, maxValue: 4 } // step in beats, song tempo
    ].map((d) => ({ ...d, automationRate: 'k-rate' }));
  }

  constructor(options) {
    super();
    this.sr = globalThis.sampleRate || 48000;
    this.size = 1 << Math.ceil(Math.log2(this.sr * 12 + 4));
    this.mask = this.size - 1;
    this.L = new Float32Array(this.size);
    this.R = new Float32Array(this.size);
    this.pattern = new Array(16).fill(1);
    this.setPattern(options?.processorOptions?.settings?.pattern);
    this.sync = options?.processorOptions?.sync || null;
    this.coming = new Coming(options);
    this.bypassed = false;
    this.seed = 1;
    this.selector = new Selector();
    this.follow = new Selector();
    this.timing = new Selector(1);
    this.clear();
    this.port.onmessage = ({ data: m }) => {
      const data = m.data || {};
      switch (m.type) {
        case 'setPattern': this.setPattern(data.pattern); break;
        case 'updateSettings': this.setPattern(data.pattern); break;
        case 'setStep':
          if (data.step >= 0 && data.step < this.pattern.length && Number.isFinite(data.value)) this.pattern[data.step] = data.value;
          break;
        case 'generateEuclidean': this.generateEuclidean(data.steps, data.pulses, data.rotation); break;
        case 'sync': if (!this.coming.hear(m)) this.sync = m; break;
        case 'bypass': this.bypassed = Boolean(data.bypassed ?? data.value ?? m.value); break;
        case 'reset':
        case 'flush': this.clear(); break;
        default: break;
      }
    };
  }

  setPattern(pattern) {
    if (Array.isArray(pattern) && pattern.length) this.pattern = pattern.map((x) => Math.min(1, Math.max(0, Number(x) || 0)));
  }

  clear() {
    if (this.w) {
      this.L.fill(0);
      this.R.fill(0);
    }
    this.w = 0;
    this.mode = null;
    this.depth = this.brake = this.duration = null;
    this.transition = 1;
    this.index = 0;
    this.runStart = this.runLength = this.repeatAt = 0;
    this.next = this.chance = 0;
    this.step = 0;
    this.pos = 0; // samples into the step
    this.entered = false;
    this.on = false;
    this.env = -1; // gate level or effect amount, -1 = take the first target at once
    this.t = 0; // samples since the slice or brake started
    this.lag = 1;
    this.slope = 0;
    this.edgeL = this.edgeR = 0;
    this.oldLag = 1;
    this.oldSlope = 0;
    this.fade = 0;
    this.chunk = -1;
    this.waiting = true; // after a stop, step 1 falls on the first sound
  }

  random(index, salt) {
    if (this.modern) return beatRandom(index, salt);
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  level(index) {
    const n = this.pattern.length;
    const value = this.pattern[((index % n) + n) % n];
    return value && this.random(index, 0) < this.chance ? value : 0;
  }

  generateEuclidean(steps = 16, pulses = 4, rotation = 0) {
    const hits = Math.min(steps, Math.max(0, pulses));
    const even = new Array(steps).fill(0);
    let sum = 0;
    for (let i = 0; i < steps; i++) {
      sum += hits;
      if (sum >= steps) { sum -= steps; even[i] = 1; }
    }
    const r = ((rotation % steps) + steps) % steps;
    this.pattern = [...even.slice(r), ...even.slice(0, r)];
    this.port.postMessage({ type: 'patternGenerated', pattern: this.pattern });
  }

  /** Move the read position; the old one fades out so the cut does not click. */
  jump(lag, slope, repeat = false) {
    this.oldLag = this.lag;
    // Fade from the last sample inside the slice so the following hit cannot leak in.
    if (repeat && this.modern) this.oldLag++;
    this.oldSlope = repeat && this.modern ? 1 : this.slope;
    this.lag = lag;
    this.slope = slope;
    const same = lag === this.oldLag && slope === this.oldSlope;
    this.fade = this.modern && (same || this.env === 0) ? 0 : 1;
    this.edgeL = this.edgeR = 0;
    // Preserve a leading impulse when the recorded slice starts out of silence.
    if (repeat && this.modern) {
      // Ease the outgoing slope to zero over a fraction of a millisecond.
      const end = this.w - this.oldLag;
      const tangent = x => Math.max(-0.01, Math.min(0.01, x[end & this.mask] - x[(end - 1) & this.mask]));
      this.edgeL = tangent(this.L);
      this.edgeR = tangent(this.R);
      const at = this.w - lag;
      let before = 0;
      for (let j = 1; j <= 32; j++) {
        const i = (at - j) & this.mask;
        before = Math.max(before, Math.abs(this.L[i]), Math.abs(this.R[i]));
      }
      if (Math.max(Math.abs(this.L[at & this.mask]), Math.abs(this.R[at & this.mask])) > 4 * before) this.fade = 0;
    }
    this.t = 0;
  }

  read(buf, lag) {
    const pos = this.w - Math.min(this.size - 4, Math.max(1, lag));
    const i = Math.floor(pos);
    const f = pos - i;
    const a = buf[i & this.mask];
    return f ? a + (buf[(i + 1) & this.mask] - a) * f : a;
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
    const outL = output[0];
    const outR = output[1];

    const synced = this.follow.read(parameters.tempoSync);
    const beat = (60 / P('bpm')) * this.sr;
    const base = beat * (synced ? P('noteDivision') : 4 / P('division'));
    const swing = Math.min(75, Math.max(25, P('swing'))) / 50;
    const lengthOf = (step) => base * (step % 2 ? 2 - swing : swing);
    const requested = this.selector.read(parameters.mode);
    this.mode ??= requested;
    this.modern = this.timing.read(parameters.timing);
    const depth = P('intensity') / 100;
    this.depth ??= depth;
    const delta = (depth - this.depth) / inL.length;
    this.chance = P('chance') / 100;
    const open = P('gateLength') / 100;
    const fadeFrames = P('fadeTime') * this.sr / 1000;
    const ramp = 1 / (this.modern ? Math.min(fadeFrames, base * Math.min(swing, 2 - swing)) : fadeFrames);
    const beats = this.modern && P('sliceBeats');
    const slice = Math.max(32, beats ? beats * beat : P('bufferSize') * this.sr / 1000);
    const glitch = P('glitchAmount') / 100;
    const endSpeed = P('tapeSpeed') / 100;
    this.brake ??= endSpeed;
    this.duration ??= open;
    const slew = glide(1);
    const seam = 1 / Math.min(this.sr * 0.004, slice / 4);
    const count = this.pattern.length;

    if (this.sync && synced) {
      // Locate a pair first, since swing changes the boundary inside it.
      const time = this.sync.beats * beat + (globalThis.currentTime - this.sync.time) * this.sr;
      const pair = Math.floor(time / (2 * base));
      const rest = time - pair * 2 * base;
      const odd = rest >= lengthOf(0) ? 1 : 0;
      const index = pair * 2 + odd;
      if (this.index !== index || this.waiting) this.entered = false;
      this.index = index;
      this.step = ((index % count) + count) % count;
      this.pos = rest - odd * lengthOf(0);
      this.waiting = false;
    }
    this.sync = null;

    let length = lengthOf(this.index);
    const blend = 1 / (0.009 * this.sr);
    for (let i = 0; i < inL.length; i++) {
      const xL = finite(inL[i]);
      const xR = finite(inR[i]);
      this.depth += delta;
      this.brake += slew * (endSpeed - this.brake);
      this.duration += slew * (open - this.duration);
      this.L[this.w & this.mask] = xL;
      this.R[this.w & this.mask] = xR;
      this.w++;
      if (this.waiting && Math.abs(xL) + Math.abs(xR) > 1e-4) {
        this.waiting = false;
        this.entered = false;
      }

      // Switch at dry level, after the selector has stopped moving.
      if (requested !== this.mode) {
        this.transition = Math.max(0, this.transition - blend);
        if (!this.transition) {
          this.mode = requested;
          this.entered = this.on = false;
          this.lag = 1;
          this.slope = this.fade = 0;
          this.env = -1;
        }
      } else if (this.transition < 1) this.transition = Math.min(1, this.transition + blend);
      const mode = this.mode;
      const repeat = mode === STUTTER || mode === REPEAT;
      const joined = mode === REPEAT || mode === REVERSE || mode === TAPE;
      while (this.pos >= length - (this.modern ? 0.5 : 0)) {
        this.pos -= length;
        this.step = (++this.index % count + count) % count;
        this.entered = false;
        length = lengthOf(this.index);
      }
      if (!this.entered) {
        this.entered = true;
        const wasOn = this.on && this.step !== 0;
        this.on = this.level(this.index) > 0;
        this.next = this.modern ? this.level(this.index + 1) : 0;
        this.chunk = -1;
        if (this.on && (!wasOn || !joined)) {
          this.runStart = this.w;
          this.runLength = length;
          if (joined) {
            for (let j = 1; j + this.step < count; j++) {
              if (!(this.modern ? this.level(this.index + j) : this.pattern[this.step + j])) break;
              this.runLength += lengthOf(this.index + j);
            }
          }
          if (repeat) this.jump(this.modern ? 1 : slice, 0);
          if (mode === REVERSE || mode === TAPE) this.jump(1, mode === REVERSE ? 2 : 0);
          this.repeatAt = slice;
        }
        if (!this.waiting) this.port.postMessage({ type: 'currentStep', step: this.step });
      }

      const level = this.on ? this.pattern[this.step] || 0 : 0;
      const elapsed = this.w - this.runStart;
      const remaining = joined ? this.runLength * open - elapsed : length * open - this.pos;
      // The brake reaches its end speed at the requested fraction and holds it.
      let target = mode === TAPE || remaining > 0 ? level : 0;
      if (this.modern) {
        const untilNext = length - this.pos;
        const continues = this.on && joined && this.step + 1 < count && this.next > 0;
        const reset = this.on && (mode === STUTTER || (joined && !continues));
        const closed = continues && mode !== TAPE && remaining < untilNext - 1;
        const next = reset || closed ? 0 : this.next;
        if (mode !== TAPE && open < 1 && remaining <= level / ramp) target = 0;
        // Finish the change before the first sample of the new step.
        if (untilNext <= Math.abs(next - target) / ramp + 0.5) target = next;
      }
      if (this.env < 0) this.env = target;
      else if (this.env !== target) this.env += Math.max(-ramp, Math.min(ramp, target - this.env));

      let yL = xL;
      let yR = xR;
      if (mode === GATE) {
        yL *= this.env;
        yR *= this.env;
      } else if (this.env > 0 || (this.modern && this.on)) {
        if (repeat && (this.on || !this.modern)) {
          if (this.modern && elapsed >= Math.round(this.repeatAt)) {
            // Round each boundary from the start, so triplets never accumulate error.
            this.jump(1 + (elapsed <= this.size - slice - 4 ? elapsed : Math.round(slice)), 0, true);
            this.repeatAt += slice;
          } else if (!this.modern && this.t >= slice) {
            this.jump(this.lag + this.t > this.size - this.sr ? slice : this.lag + this.t, 0);
          }
        } else if (mode === REVERSE && this.t >= slice) this.jump(1, 2);
        else if (mode === GLITCH && (this.on || !this.modern)) {
          const chunk = Math.max(0, Math.floor(this.pos / length * 4));
          if (chunk !== this.chunk) {
            this.chunk = chunk;
            const lag = this.random(this.index, 1 + chunk) < glitch
              ? length / 4 + this.random(this.index, 9 + chunk) * slice : 1;
            if (lag !== this.lag) this.jump(lag, 0);
          }
        } else if (mode === TAPE && this.on) {
          this.slope = (1 - this.brake) * Math.min(1, elapsed / (this.runLength * this.duration));
        }
        const at = this.w - Math.min(this.size - 4, this.lag);
        const j = Math.floor(at);
        const a = j & this.mask, b = (j + 1) & this.mask;
        const f = at - j;
        let wL = this.L[a] + (this.L[b] - this.L[a]) * f;
        let wR = this.R[a] + (this.R[b] - this.R[a]) * f;
        if (mode === TAPE) {
          const speed = Math.min(1, Math.abs(1 - this.slope) * 6);
          wL *= speed * speed;
          wR *= speed * speed;
        }
        if (this.fade > 0) {
          const weight = this.modern ? this.fade * this.fade * (3 - 2 * this.fade) : this.fade;
          const t = this.t + 1;
          const edge = t * Math.max(0, 1 - t / (this.sr * 0.00025)) ** 2;
          wL += (this.read(this.L, this.oldLag) + edge * this.edgeL - wL) * weight;
          wR += (this.read(this.R, this.oldLag) + edge * this.edgeR - wR) * weight;
          this.fade = Math.max(0, this.fade - seam);
          this.oldLag += this.oldSlope;
        }
        this.lag = Math.max(1, this.lag + this.slope);
        this.t++;
        yL += (wL - xL) * this.env;
        yR += (wR - xR) * this.env;
      } else if (this.modern) {
        this.lag = 1;
        this.slope = this.fade = 0;
      }

      const mix = this.depth * this.transition;
      outL[i] = xL + (yL - xL) * mix;
      if (outR) outR[i] = xR + (yR - xR) * mix;
      if (!this.waiting) this.pos++;
    }
    this.depth = depth;
    return true;
  }
}

registerProcessor('rhythm-fx-processor', gated(RhythmFXProcessor, { sleeps: false }));
