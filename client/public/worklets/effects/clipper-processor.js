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

    const size = 256; // power of two, longer than the largest latency
    this.mask = size - 1;
    this.pos = 0;
    this.deltaMask = 255;
    this.deltaPos = 0;
    this.ch = [0, 1].map(() => ({
      clean: new Float32Array(size),     // driven input
      dry: new Float32Array(size),       // untouched input, for mix
      delta: new Float64Array(256),      // high-rate difference
      late: new Float64Array(size),      // filtered difference, waiting for the clean signal
      hot: 0, tail: 0, dcX: 0, dcY: 0,
      guard: { out: new Float64Array(GUARD), need: new Float64Array(GUARD).fill(1), held: new Float64Array(GUARD).fill(1), at: 0, busy: 0 }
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
      case 5: y = Math.min(c, Math.round(a / this.step) * this.step); break;
      default: if (a > c) y = c;
    }
    if (this.dent > 0 && a > y) y -= (this.dent * c * (a - y)) / (a - y + c);
    return x < 0 ? -y : y;
  }

  /** Difference between shaped and clean signal for the newest sample, at the input rate. */
  difference(ch, x, c) {
    if (this.factor === 1) return this.shape(x, c) - x;
    const { fir, factor, taps, mask, deltaMask } = this;
    const { clean, delta } = ch;

    if ((x < 0 ? -x : x) > this.gate) ch.hot = 2 * HALF + 1;
    const run = ch.hot > 0;
    if (run) { ch.hot--; ch.tail = 2 * HALF + 2; }
    for (let k = 0; k < factor; k++) {
      let d = 0;
      if (run) {
        let up = 0;
        for (let i = k, n = this.pos; i < taps; i += factor, n--) up += fir[i] * clean[n & mask];
        up *= factor;
        d = this.shape(up, c) - up;
      }
      delta[(this.deltaPos + k) & deltaMask] = d;
    }
    if (ch.tail <= 0) return 0;
    ch.tail--;
    let out = 0;
    for (let i = 0; i < taps; i++) out += fir[i] * delta[(this.deltaPos - i) & deltaMask];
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
    if (g.busy <= 0) { g.held[at] = 1; return late; }
    g.busy--;
    let low = 1;
    for (let k = 0; k < GUARD; k++) if (g.need[k] < low) low = g.need[k];
    g.held[at] = low;
    let sum = 0;
    for (let k = 0; k < GUARD; k++) sum += g.held[k];
    return (late * sum) / GUARD;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    if (!input || !input.length || this.bypassed) {
      for (let c = 0; c < output.length; c++) {
        const source = input && (input[c] || input[0]);
        if (source) output[c].set(source); else output[c].fill(0);
      }
      return true;
    }

    const db = (x) => Math.pow(10, x / 20);
    this.setFactor(parameters.oversample[0]);
    const ceiling = db(parameters.ceiling[0]);
    const pre = db(parameters.preGain[0]);
    const post = db(parameters.postGain[0]);
    const wet = parameters.mix[0] / 100;
    const useDc = parameters.dcFilter[0] >= 0.5;
    const dcCoeff = Math.exp((-2 * Math.PI * 2) / this.sampleRate); // 2 Hz
    this.mode = Math.round(parameters.mode[0]);
    this.hard = parameters.hardness[0] / 100;
    this.dent = (parameters.harmonics[0] / 100) * 0.5;
    this.step = 2 / Math.pow(2, Math.floor(4 + this.hard * 12)); // crush: 4 to 16 bits
    const knee = [1, 0.85 * this.hard, 0.68 * this.hard, 0.5 * this.hard, 1, 0][this.mode] ?? 1;
    this.gate = ceiling * knee * 0.6; // peaks between samples can stand above the samples

    const { mask, latency, factor } = this;
    const early = factor === 1 ? 0 : GUARD - 1;            // the guard's own delay
    const hold = latency - early - (factor === 1 ? 0 : 2 * HALF); // what the filters do not already delay
    const channels = Math.min(input.length, output.length, 2);
    const frames = output[0].length;

    for (let i = 0; i < frames; i++) {
      const pos = this.pos;
      for (let c = 0; c < channels; c++) {
        const ch = this.ch[c];
        const dry = input[c][i];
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
      this.deltaPos = (this.deltaPos + factor) & this.deltaMask;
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
