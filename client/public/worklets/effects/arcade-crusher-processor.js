/**
 * ArcadeCrusher Processor
 * Bit crusher: holds samples, drives, rounds to few bits, then the small speaker (low and high cut, 12 dB per octave).
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';

class ArcadeCrusherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'bitDepth', defaultValue: 8, minValue: 1, maxValue: 16 },
      { name: 'sampleRateReduction', defaultValue: 2, minValue: 1, maxValue: 50 },
      { name: 'lowCut', defaultValue: 20, minValue: 20, maxValue: 2000 },       // Hz, 20 = off
      { name: 'highCut', defaultValue: 20000, minValue: 1000, maxValue: 20000 }, // Hz, 20000 = off
      { name: 'crush', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.effectType = options?.processorOptions?.effectType || 'ArcadeCrusher';
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;

    this.channelState = [
      { held: 0, count: 0, low: new Float64Array(2), high: new Float64Array(2) },
      { held: 0, count: 0, low: new Float64Array(2), high: new Float64Array(2) }
    ];

    this.port.onmessage = (e) => {
      if (e.data.type === 'updateSettings') {
        Object.assign(this.settings, e.data.data);
      } else if (e.data.type === 'bypass') {
        this.bypassed = e.data.value;
      }
    };
  }

  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }

  /** Butterworth filter over a block, in place; keeps the low or the high side of the cutoff. */
  filter(x, s, hz, keepLow) {
    const g = Math.tan((Math.PI * Math.min(hz, this.sampleRate / 2.2)) / this.sampleRate);
    const a1 = 1 / (1 + g * (g + Math.SQRT2));
    let [z1, z2] = s;
    for (let i = 0; i < x.length; i++) {
      const v3 = x[i] - z2;
      const v1 = a1 * (z1 + g * v3);
      const v2 = z2 + g * v1;
      z1 = 2 * v1 - z1;
      z2 = 2 * v2 - z2;
      x[i] = keepLow ? v2 : x[i] - Math.SQRT2 * v1 - v2;
    }
    s[0] = Math.abs(z1) > 1e-20 ? z1 : 0;
    s[1] = Math.abs(z2) > 1e-20 ? z2 : 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

    if (!input || !input.length || this.bypassed) {
      if (output && output.length) {
        for (let channel = 0; channel < output.length; channel++) {
          output[channel].set(input?.[channel] || new Float32Array(128));
        }
      }
      return true;
    }

    const wetParam = this.getParam(parameters.wet, 0);
    const wet = wetParam !== undefined ? wetParam :
                (this.settings.wet !== undefined ? this.settings.wet : 1.0);
    const dry = 1 - wet;
    const step = 2 / Math.pow(2, Math.floor(this.getParam(parameters.bitDepth, 0) || 8));
    const hold = Math.floor(this.getParam(parameters.sampleRateReduction, 0) || 1);
    const crush = this.getParam(parameters.crush, 0) ?? 0.5;
    const lowCut = this.getParam(parameters.lowCut, 0) ?? 20;
    const highCut = this.getParam(parameters.highCut, 0) ?? 20000;
    // Driven before rounding, so the noise is not amplified; around -12 dBFS keeps its level at any drive
    const drive = 1 + crush * 9;
    const level = 0.25 / Math.tanh(0.25 * drive);

    for (let channel = 0; channel < Math.min(output.length, 2); channel++) {
      const from = input[channel] || input[0];
      const to = output[channel];
      const s = this.channelState[channel];

      for (let i = 0; i < from.length; i++) {
        if (++s.count >= hold) {
          s.count = 0;
          const x = crush > 0 ? fastTanh(from[i] * drive) * level : from[i];
          s.held = Math.round(x / step) * step; // silence stays silent
        }
        to[i] = s.held;
      }
      if (lowCut > 20.5) this.filter(to, s.low, lowCut, false);
      if (highCut < 19900) this.filter(to, s.high, highCut, true);
      if (dry > 0) for (let i = 0; i < from.length; i++) to[i] = dry * from[i] + wet * to[i];
    }

    return true;
  }
}

registerProcessor('arcade-crusher-processor', gated(ArcadeCrusherProcessor));
