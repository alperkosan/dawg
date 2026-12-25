/**
 * Clipper Processor
 *
 * Cuts everything above the ceiling and leaves everything below it untouched.
 *
 * Only the DIFFERENCE between the shaped and the clean signal is made at the higher rate, filtered and
 * brought back; it is then added to the clean, equally delayed signal. So when nothing is clipped the
 * output is the input, bit for bit, whatever the oversampling.
 *
 * The way back to the input rate can push peaks slightly over the ceiling again. Cutting those off would fold
 * back just like clipping without oversampling, so the gain dips around them instead, within GUARD samples.
 *
 * Latency: 16 x oversample samples (0 when oversample is 1), as EffectFactory.getLatencySamples() reports.
 */
import { gated } from '../idle-gate.js';

const RING = 256;        // power of two, longer than the largest filter and latency
const HALF = 12;         // filter reach, in input samples to each side
const GUARD = 8;         // samples the gain takes to dip, within the latency the filters leave free
const SCOPE = 2048;      // samples per picture sent to an open window

class ClipperProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'ceiling', defaultValue: 0.0, minValue: -10, maxValue: 3 },       // dB
      { name: 'hardness', defaultValue: 100, minValue: 0, maxValue: 100 },      // knee; bit depth in crush mode
      { name: 'harmonics', defaultValue: 0, minValue: 0, maxValue: 100 },       // dents the clipped tops
      { name: 'preGain', defaultValue: 0, minValue: -12, maxValue: 12 },        // dB
      { name: 'postGain', defaultValue: 0, minValue: -12, maxValue: 12 },       // dB
      { name: 'mix', defaultValue: 100, minValue: 0, maxValue: 100 },
      { name: 'mode', defaultValue: 0, minValue: 0, maxValue: 5 },              // hard, soft, tube, diode, fold, crush
      { name: 'dcFilter', defaultValue: 1, minValue: 0, maxValue: 1 },          // removes offset made by uneven clipping
      { name: 'oversample', defaultValue: 2, minValue: 1, maxValue: 8 }         // 1, 2, 4, 8
    ];
  }

  constructor() {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.bypassed = false;
    this.start = new Float64Array(6);
    this.delta = new Float64Array(6);
    this.end = new Float64Array(6);
    this.factor = 0;
    this.setFactor(2);

    this.scopeOn = false;
    this.scopePos = 0;
    this.scope = [0, 1].map(() => ({ before: new Float32Array(SCOPE), after: new Float32Array(SCOPE), peak: 0 }));

    this.port.onmessage = (e) => {
      if (e.data.type === 'bypass') this.bypassed = e.data.value;
      else if (e.data.type === 'scope') this.scopeOn = Boolean(e.data.value);
    };
  }

  setFactor(value) {
    const factor = value >= 8 ? 8 : value >= 4 ? 4 : value >= 2 ? 2 : 1;
    if (factor === this.factor) return;
    this.factor = factor;
    this.latency = factor === 1 ? 0 : 16 * factor;

    // Windowed-sinc low-pass at 0.46 x the input rate, one symmetrical filter for up and down
    const reach = HALF * factor;
    this.taps = 2 * reach + 1;
    this.fir = new Float64Array(this.taps);
    let sum = 0;
    for (let i = 0; i < this.taps; i++) {
      const t = (i - reach) / factor;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * 0.92 * t) / (Math.PI * 0.92 * t);
      const w = (i + 1) / (this.taps + 1);
      this.fir[i] = sinc * (0.42 - 0.5 * Math.cos(2 * Math.PI * w) + 0.08 * Math.cos(4 * Math.PI * w));
      sum += this.fir[i];
    }
    for (let i = 0; i < this.taps; i++) this.fir[i] /= sum;

    this.mask = RING - 1;
    this.pos = 0;
    this.deltaPos = 0;
    this.ch = [0, 1].map(() => ({
      clean: new Float32Array(RING),     // driven input
      dry: new Float32Array(RING),       // untouched input, for mix
      delta: new Float64Array(2 * RING),      // high-rate difference
      late: new Float64Array(RING),      // filtered difference, waiting for the clean signal
      hot: 0, tail: 0, dcX: 0, dcY: 0,
      guard: { out: new Float64Array(GUARD), need: new Float64Array(GUARD).fill(1), held: new Float64Array(GUARD).fill(1), at: 0, busy: 0, sum: GUARD }
    }));
  }

  /** Static shape. Unity below the knee, never above the ceiling. The window draws the same curve (ClipperUI_V2). */
  shape(x, c) {
    const a = x < 0 ? -x : x;
    const h = this.hard;
    let y = a;
    switch (this.mode) {
      case 1: { const t = c * 0.85 * h; if (a > t) y = t + (c - t) * Math.tanh((a - t) / (c - t)); break; }
      case 2: { // tube: one half gives way earlier, which adds even harmonics
        const top = x > 0 ? c : c * 0.8;
        const t = top * 0.85 * h;
        if (a > t) y = t + (top - t) * Math.tanh((a - t) / (top - t));
        break;
      }
      case 3: { const t = c * 0.5 * h; if (a > t) y = t + (c - t) * (1 - Math.exp(-(a - t) / (c - t))); break; }
      case 4: if (a > c) { const p = (a - c) % (2 * c); y = p < c ? c - p : p - c; } break;
      case 5: {
        // Blend adjacent bit depths while the bits knob moves.
        const lo = Math.round(a / this.step) * this.step;
        const hi = Math.round(2 * a / this.step) * this.step * 0.5;
        y = Math.min(c, lo + this.fraction * (hi - lo));
        break;
      }
      default: if (a > c) y = c;
    }
    if (this.dent > 0 && a > y) y -= (this.dent * c * (a - y)) / (a - y + c);
    return x < 0 ? -y : y;
  }

  /** Difference between shaped and clean signal for the newest sample, at the input rate. */
  difference(ch, x, c) {
    if (this.factor === 1) return this.shape(x, c) - x;
    const { fir, factor, taps, mask } = this;
    const { clean, delta } = ch;

    if ((x < 0 ? -x : x) > this.gate) ch.hot = 2 * HALF + 1;
    const run = ch.hot > 0;
    if (run) { ch.hot--; ch.tail = 2 * HALF + 2; }
    if (run && factor === 2) {
      // Even and odd phases share the first half of the same symmetric input window.
      const pos = this.pos;
      let even = fir[2 * HALF] * clean[(pos - HALF) & mask], odd = 0;
      for (let i = 0; i < HALF; i++) {
        const first = clean[(pos - i) & mask];
        const last = pos - 2 * HALF + i;
        even += fir[2 * i] * (first + clean[last & mask]);
        odd += fir[2 * i + 1] * (first + clean[(last + 1) & mask]);
      }
      even *= 2;
      odd *= 2;
      const hard = this.mode === 0 && !this.dent;
      const e = hard ? Math.max(-c, Math.min(c, even)) : this.shape(even, c);
      const o = hard ? Math.max(-c, Math.min(c, odd)) : this.shape(odd, c);
      delta[this.deltaPos] = delta[this.deltaPos + RING] = e - even;
      delta[this.deltaPos + 1] = delta[this.deltaPos + RING + 1] = o - odd;
    } else {
      for (let k = 0; k < factor; k++) {
        let d = 0;
        if (run) {
          let up = 0;
          for (let i = k, n = this.pos; i < taps; i += factor, n--) up += fir[i] * clean[n & mask];
          up *= factor;
          d = this.shape(up, c) - up;
        }
        const at = (this.deltaPos + k) & mask;
        delta[at] = delta[at + RING] = d;
      }
    }
    if (ch.tail <= 0) return 0;
    ch.tail--;
    // Mirror the ring so the symmetric down-filter reads a contiguous window.
    const mid = taps >> 1;
    const last = this.deltaPos + RING, first = last - 2 * mid;
    let out = fir[mid] * delta[last - mid];
    for (let i = 0; i < mid; i += 2) {
      out += fir[i] * (delta[last - i] + delta[first + i])
        + fir[i + 1] * (delta[last - i - 1] + delta[first + i + 1]);
    }
    return out;
  }

  /** Keeps the signal under the ceiling without a corner. Returns the sample from GUARD - 1 samples ago. */
  guard(g, x, ceiling) {
    const at = g.at;
    const a = x < 0 ? -x : x;
    g.out[at] = x;
    g.need[at] = a > ceiling ? ceiling / a : 1;
    if (a > ceiling) g.busy = 2 * GUARD;
    g.at = at + 1 < GUARD ? at + 1 : 0;
    const late = g.out[g.at];
    if (g.busy <= 0) return late;
    g.busy--;
    let low = 1;
    for (let k = 0; k < GUARD; k++) low = Math.min(g.need[k], low);
    g.sum += low - g.held[at];
    g.held[at] = low;
    if (!g.busy) g.sum = GUARD;
    return (late * g.sum) / GUARD;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    if (!input || !input.length || this.bypassed) {
      for (let c = 0; c < output.length; c++) {
        const source = input && (input[c] || input[0]);
        if (!source) output[c].fill(0);
        else for (let i = 0; i < source.length; i++) output[c][i] = Number.isFinite(source[i]) ? source[i] : 0;
      }
      return true;
    }

    const db = (x) => Math.pow(10, x / 20);
    this.setFactor(parameters.oversample[0]);
    const frames = output[0].length;
    const useDc = parameters.dcFilter[0] >= 0.5;
    const dcCoeff = Math.exp((-2 * Math.PI * 2) / this.sampleRate);
    const mode = Math.round(parameters.mode[0]);
    const hardness = parameters.hardness[0] / 100;
    const target = [db(parameters.preGain[0]), db(parameters.postGain[0]), parameters.mix[0] / 100,
      db(parameters.ceiling[0]), mode === 5 ? Math.floor(4 + hardness * 12) : hardness, parameters.harmonics[0] / 200];
    const { start, end, delta } = this;
    const amount = 1 - Math.exp(-frames / (0.01 * this.sampleRate));
    for (let k = 0; k < target.length; k++) {
      const reset = this.mode === undefined || (k === 4 && (mode === 5) !== (this.mode === 5));
      start[k] = reset ? target[k] : end[k];
      const diff = target[k] - start[k];
      end[k] = Math.abs(diff) < 1e-7 ? target[k] : start[k] + amount * diff;
      delta[k] = (end[k] - start[k]) / frames;
    }
    this.mode = mode;
    // Use the lowest knee of the block so the fast path cannot skip a moving threshold.
    const h = Math.min(start[4], end[4]);
    this.gate = Math.min(start[3], end[3]) * [1, 0.85 * h, 0.68 * h, 0.5 * h, 1, 0][mode] * 0.6;

    const { mask, latency, factor } = this;
    const early = factor === 1 ? 0 : GUARD - 1;            // the guard's own delay
    const hold = latency - early - (factor === 1 ? 0 : 2 * HALF); // what the filters do not already delay
    const channels = Math.min(input.length, output.length, 2);

    for (let i = 0; i < frames; i++) {
      const pre = start[0] + delta[0] * i;
      const post = start[1] + delta[1] * i;
      const wet = start[2] + delta[2] * i;
      const ceiling = start[3] + delta[3] * i;
      this.hard = start[4] + delta[4] * i;
      this.dent = start[5] + delta[5] * i;
      if (mode === 5) {
        const bits = Math.floor(this.hard);
        this.step = 2 / (1 << bits);
        this.fraction = this.hard - bits;
      }
      const pos = this.pos;
      for (let c = 0; c < channels; c++) {
        const ch = this.ch[c];
        const dry = Number.isFinite(input[c][i]) ? input[c][i] : 0;
        ch.clean[pos] = dry * pre;
        ch.dry[pos] = dry;
        ch.late[pos] = this.difference(ch, dry * pre, ceiling);

        let d = ch.late[(pos - hold) & mask];
        if (useDc) {
          ch.dcY = d - ch.dcX + dcCoeff * ch.dcY;
          if (ch.dcY < 1e-9 && ch.dcY > -1e-9) ch.dcY = 0;
          ch.dcX = d;
          d = ch.dcY;
        }
        const before = ch.clean[(pos - latency) & mask];
        let after = ch.clean[(pos - latency + early) & mask] + d;
        if (early) after = this.guard(ch.guard, after, ceiling);
        if (after > ceiling) after = ceiling; else if (after < -ceiling) after = -ceiling;

        output[c][i] = ch.dry[(pos - latency) & mask] * (1 - wet) + after * post * wet;

        if (this.scopeOn) {
          const s = this.scope[c];
          s.before[this.scopePos] = before;
          s.after[this.scopePos] = after;
          const a = before < 0 ? -before : before;
          if (a > s.peak) s.peak = a;
        }
      }
      this.pos = (pos + 1) & mask;
      this.deltaPos = (this.deltaPos + factor) & mask;
      if (this.scopeOn && ++this.scopePos >= SCOPE) {
        const s = channels > 1 && this.scope[1].peak > this.scope[0].peak ? this.scope[1] : this.scope[0];
        this.port.postMessage({ type: 'scope', before: s.before, after: s.after });
        this.scope[0].peak = this.scope[1].peak = 0;
        this.scopePos = 0;
      }
    }
    if (channels === 1 && output[1]) output[1].set(output[0]);
    return true;
  }
}

registerProcessor('clipper-processor', gated(ClipperProcessor));
