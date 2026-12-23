/**
 * Imager Processor
 *
 * 4-band stereo imaging in mid/side:
 * - Per-band width (-100 = mono, 0 = untouched, +100 = double side level)
 * - Global width, mid/side gain, low-end mono
 * - Stereoize: adds decorrelated side signal derived from the mid, so the
 *   mono sum is unchanged
 *
 * Bands: low < f1 < low-mid < f2 < high-mid < f3 .. f4 < high.
 * Between f3 and f4 the high-mid and high widths blend.
 * Only the side signal is split, and the bands sum back to the exact input.
 */
import { gated } from '../idle-gate.js';

class ImagerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'band1Freq', defaultValue: 100, minValue: 20, maxValue: 200 },
      { name: 'band2Freq', defaultValue: 600, minValue: 200, maxValue: 1000 },
      { name: 'band3Freq', defaultValue: 3000, minValue: 1000, maxValue: 6000 },
      { name: 'band4Freq', defaultValue: 6000, minValue: 3000, maxValue: 20000 },
      { name: 'band1Width', defaultValue: 0, minValue: -100, maxValue: 100 },
      { name: 'band2Width', defaultValue: 0, minValue: -100, maxValue: 100 },
      { name: 'band3Width', defaultValue: 0, minValue: -100, maxValue: 100 },
      { name: 'band4Width', defaultValue: 0, minValue: -100, maxValue: 100 },
      { name: 'globalWidth', defaultValue: 1, minValue: 0, maxValue: 2 },
      { name: 'stereoize', defaultValue: 0, minValue: 0, maxValue: 100 },
      { name: 'midGain', defaultValue: 1, minValue: 0, maxValue: 2 },
      { name: 'sideGain', defaultValue: 1, minValue: 0, maxValue: 2 },
      { name: 'lowMono', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'crossover', defaultValue: 160, minValue: 20, maxValue: 500 },
      { name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1 }
    ];
  }

  constructor() {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    // Two cascaded one-pole lowpasses per crossover
    this.split = new Float64Array(8);
    this.mono = new Float64Array(2);
    this.stereoizeLow = 0;
    this.delay = new Float32Array(Math.ceil(this.sampleRate * 0.02));
    this.delayPos = 0;

    this.meterInterval = Math.max(1, Math.round(this.sampleRate / (128 * 15)));
    this.blockCount = 0;
    this.sumLR = 0;
    this.sumL2 = 0;
    this.sumR2 = 0;
  }

  onePole(freq) {
    return 1 - Math.exp(-2 * Math.PI * Math.min(freq, this.sampleRate * 0.45) / this.sampleRate);
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length || !output || !output.length) return true;
    if (output.length < 2) {
      output[0].set(input[0]);
      return true;
    }

    const inL = input[0];
    const inR = input[1] || input[0];
    const outL = output[0];
    const outR = output[1];
    const p = (name) => parameters[name][0];

    const f1 = p('band1Freq');
    const f2 = Math.max(f1, p('band2Freq'));
    const f3 = Math.max(f2, p('band3Freq'));
    const f4 = Math.max(f3, p('band4Freq'));
    const a1 = this.onePole(f1);
    const a2 = this.onePole(f2);
    const a3 = this.onePole(f3);
    const a4 = this.onePole(f4);
    const g1 = 1 + p('band1Width') / 100;
    const g2 = 1 + p('band2Width') / 100;
    const g3 = 1 + p('band3Width') / 100;
    const g5 = 1 + p('band4Width') / 100;
    const g4 = (g3 + g5) * 0.5;

    const width = p('globalWidth');
    const midGain = p('midGain') * (width > 1 ? 1 - (width - 1) * 0.3 : 1);
    const sideGain = p('sideGain') * width;
    const stereoize = p('stereoize') / 100 * 0.6;
    const lowMono = p('lowMono') >= 0.5;
    const aMono = this.onePole(p('crossover'));
    const aStereoize = this.onePole(250);
    const wet = p('wet');
    const dry = 1 - wet;

    const s = this.split;
    const m = this.mono;
    const delay = this.delay;
    const tapA = Math.round(this.sampleRate * 0.0113);
    const tapB = Math.round(this.sampleRate * 0.0171);

    for (let i = 0; i < inL.length; i++) {
      const l = inL[i];
      const r = inR[i];
      const mid = (l + r) * 0.5;
      let side = (l - r) * 0.5;

      // Decorrelated copy of the mid, low end excluded
      this.stereoizeLow += aStereoize * (mid - this.stereoizeLow);
      delay[this.delayPos] = mid - this.stereoizeLow;
      if (stereoize > 0) {
        let ra = this.delayPos - tapA; if (ra < 0) ra += delay.length;
        let rb = this.delayPos - tapB; if (rb < 0) rb += delay.length;
        side += (delay[ra] - delay[rb]) * stereoize;
      }
      if (++this.delayPos >= delay.length) this.delayPos = 0;

      // Cumulative lowpasses; neighbouring differences are the bands
      s[0] += a1 * (side - s[0]); s[1] += a1 * (s[0] - s[1]);
      s[2] += a2 * (side - s[2]); s[3] += a2 * (s[2] - s[3]);
      s[4] += a3 * (side - s[4]); s[5] += a3 * (s[4] - s[5]);
      s[6] += a4 * (side - s[6]); s[7] += a4 * (s[6] - s[7]);
      let shaped = s[1] * g1 + (s[3] - s[1]) * g2 + (s[5] - s[3]) * g3
        + (s[7] - s[5]) * g4 + (side - s[7]) * g5;

      m[0] += aMono * (shaped - m[0]);
      m[1] += aMono * (m[0] - m[1]);
      if (lowMono) shaped -= m[1];

      const wetMid = mid * midGain;
      const wetSide = shaped * sideGain;
      const L = l * dry + (wetMid + wetSide) * wet;
      const R = r * dry + (wetMid - wetSide) * wet;
      outL[i] = L;
      outR[i] = R;

      this.sumLR += L * R;
      this.sumL2 += L * L;
      this.sumR2 += R * R;
    }

    for (const state of [s, m]) {
      for (let k = 0; k < state.length; k++) if (Math.abs(state[k]) < 1e-20) state[k] = 0;
    }
    if (Math.abs(this.stereoizeLow) < 1e-20) this.stereoizeLow = 0;

    if (++this.blockCount >= this.meterInterval) {
      const denom = Math.sqrt(this.sumL2 * this.sumR2);
      const corr = denom > 1e-9 ? this.sumLR / denom : 1;
      this.port.postMessage({ type: 'corr', value: Math.max(-1, Math.min(1, corr)) });
      this.blockCount = 0;
      this.sumLR = this.sumL2 = this.sumR2 = 0;
    }

    return true;
  }
}

registerProcessor('imager-processor', gated(ImagerProcessor));
