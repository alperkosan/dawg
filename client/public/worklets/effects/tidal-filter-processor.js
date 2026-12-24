/**
 * TidalFilter: resonant filter with four characters, drive and a cutoff LFO.
 *
 * Every filter is solved without a feedback delay (trapezoidal integrators), so it stays stable with the
 * cutoff anywhere up to 20 kHz and the resonance peak sits exactly on the cutoff.
 *
 * filterModel 0 = clean, state variable: filterType morphs low pass 0 > band pass 0.33 > high pass 0.66 > notch 1
 *             1 = ladder, 24 dB per octave low pass
 *             2 = gritty, 12 dB low pass that clips inside its resonance
 *             3 = smooth, 12 dB low pass with a mild resonance
 *
 * Resonance: as the peak grows the whole output comes down a little, so it sings instead of jumping out (not for the notch).
 *
 * Drive runs at twice the sample rate, so it does not fold back. Latency: 31 samples, with drive or without.
 *
 * Posts { type: 'lfo', cutoff } about 90 times a second while the LFO runs.
 * TidalFilterUI_V2.jsx draws the same maths: change both together.
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { BlockDelay, Oversampler } from '../oversampler.js';
const STEP = 16; // samples between coefficient updates
const NOTES = [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 3 / 16, 3 / 8, 1 / 12, 1 / 6]; // of a whole note

class TidalFilterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'cutoff', defaultValue: 1000, minValue: 20, maxValue: 20000 },
      { name: 'resonance', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'filterType', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'drive', defaultValue: 1.0, minValue: 1, maxValue: 10 },
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'filterModel', defaultValue: 0, minValue: 0, maxValue: 3 },
      { name: 'lfoEnabled', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'lfoRate', defaultValue: 1.0, minValue: 0.1, maxValue: 20 },
      { name: 'lfoDepth', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'lfoShape', defaultValue: 0, minValue: 0, maxValue: 3 }, // sine, triangle, square, saw
      { name: 'lfoTempoSync', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'lfoNoteDivision', defaultValue: 3, minValue: 0, maxValue: 9 }, // index into NOTES
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 400 }
    ];
  }

  constructor() {
    super();
    this.bypassed = false;
    this.state = [new Float64Array(4), new Float64Array(4)];
    this.drivers = [0, 1].map(() => ({ os: new Oversampler(2), dry: new BlockDelay(31), out: new Float32Array(128) }));
    this.clean = [null, null];
    this.model = 0;
    this.cutoff = 0; // smoothed, 0 = not started
    this.phase = 0; // LFO, 0..1
    this.sincePost = 0;
    this.port.onmessage = (e) => {
      if (e.data.type === 'bypass') this.bypassed = Boolean(e.data.value);
    };
  }

  lfo(shape) {
    const p = this.phase;
    if (shape === 1) return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    if (shape === 2) return p < 0.5 ? 1 : -1;
    if (shape === 3) return 2 * p - 1;
    return Math.sin(2 * Math.PI * p);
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
    const target = P('cutoff');
    const resonance = P('resonance');
    const type = P('filterType');
    const drive = P('drive');
    const wet = P('wet');
    const dry = 1 - wet;
    const model = Math.min(3, Math.floor(P('filterModel') + 0.001));
    const lfoOn = P('lfoEnabled') > 0.5;
    const depth = P('lfoDepth');
    const shape = Math.floor(P('lfoShape') + 0.001);
    const rate = P('lfoTempoSync') > 0.5
      ? P('bpm') / 240 / NOTES[Math.floor(P('lfoNoteDivision') + 0.001)]
      : P('lfoRate');

    if (model !== this.model) {
      this.model = model;
      for (const s of this.state) s.fill(0);
    }
    if (!this.cutoff) this.cutoff = target;

    // Drive fades in from exactly clean at 1. Level rises half as fast as the drive.
    const amount = Math.min(1, (drive - 1) * 2);
    const makeup = 1 / Math.sqrt(drive);

    // Mix of low, band and high outputs for the clean model
    let low = 1, band = 0, high = 0;
    if (model === 0) {
      if (type < 0.33) { band = type * 3; low = 1 - band; }
      else if (type < 0.66) { high = (type - 0.33) * 3; band = 1 - high; low = 0; }
      else { low = Math.min(1, (type - 0.66) * 3); high = 1; }
    }

    const damping = model === 2 ? 1.6 - 1.56 * resonance : model === 3 ? 1.6 - 1.2 * resonance : 1 - 0.9801 * resonance;
    const feedback = 3.9 * resonance; // ladder
    const calm = model === 1 ? 1 : Math.min(1, Math.cbrt(damping));
    const level = wet * (high === 1 ? calm + (1 - calm) * low : calm); // a notch has no peak to tame

    const n = output[0].length;
    const channels = Math.min(output.length, 2);
    for (let ch = 0; ch < channels; ch++) {
      const { os, dry: line, out } = this.drivers[ch];
      const source = input[ch] || input[0];
      const clean = line.push(source);
      this.clean[ch] = clean;
      if (amount > 0) {
        const high = os.up(source);
        for (let i = 0; i < high.length; i++) high[i] = fastTanh(high[i] * drive) * makeup;
        os.down(out);
        for (let i = 0; i < n; i++) out[i] = clean[i] + (out[i] - clean[i]) * amount;
      } else {
        for (let i = 0; i < n; i++) out[i] = clean[i];
      }
    }
    const glide = 1 - Math.exp(-STEP / (0.004 * sampleRate));
    let swept = target;

    for (let start = 0; start < n; start += STEP) {
      const end = Math.min(n, start + STEP);
      this.cutoff += (target - this.cutoff) * glide;
      if (Math.abs(target - this.cutoff) < target * 1e-4) this.cutoff = target;
      swept = this.cutoff;
      if (lfoOn) {
        this.phase = (this.phase + (rate * (end - start)) / sampleRate) % 1;
        swept = Math.max(20, Math.min(20000, swept * (1 + this.lfo(shape) * depth * 0.5)));
      }

      const g = Math.tan((Math.PI * Math.min(swept, sampleRate / 2.2)) / sampleRate);
      const a1 = 1 / (1 + g * (g + damping));
      const a2 = g * a1;
      const a3 = g * a2;
      const G = g / (1 + g);
      const h = 1 / (1 + g);
      const solve = 1 / (1 + feedback * G * G * G * G);

      for (let ch = 0; ch < channels; ch++) {
        const clean = this.clean[ch];
        const drivenIn = this.drivers[ch].out;
        const to = output[ch];
        const s = this.state[ch];
        for (let i = start; i < end; i++) {
          const x = clean[i];
          const v = drivenIn[i];

          let y;
          if (model === 1) {
            const held = (((s[0] * G + s[1]) * G + s[2]) * G + s[3]) * h;
            let u = fastTanh((v * (1 + feedback * 0.5) - feedback * held) * solve);
            for (let k = 0; k < 4; k++) {
              const d = (u - s[k]) * G;
              u = d + s[k];
              s[k] = u + d;
            }
            y = u;
          } else {
            const v3 = v - s[1];
            const v1 = a1 * s[0] + a2 * v3;
            const v2 = s[1] + a2 * s[0] + a3 * v3;
            s[0] = 2 * v1 - s[0];
            s[1] = 2 * v2 - s[1];
            if (model === 2) s[0] = fastTanh(s[0]);
            y = low * v2 + band * v1 + high * (v - damping * v1 - v2);
          }
          to[i] = dry * x + level * y;
        }
      }
    }

    for (const s of this.state) {
      for (let k = 0; k < 4; k++) if (!Number.isFinite(s[k]) || Math.abs(s[k]) < 1e-15) s[k] = 0;
    }

    if (lfoOn && (this.sincePost += n) >= 512) {
      this.sincePost = 0;
      this.port.postMessage({ type: 'lfo', cutoff: swept });
    }
    return true;
  }
}

registerProcessor('tidal-filter-processor', gated(TidalFilterProcessor, { sleeps: false }));
