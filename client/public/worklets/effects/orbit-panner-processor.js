/**
 * OrbitPanner Processor v2.0
 * Professional auto-panning with multiple waveform shapes
 *
 * Features:
 * - Adjustable LFO rate (0.1-20 Hz)
 * - Morphing waveform shapes (sine → triangle → square)
 * - Stereo width control
 * - Equal power panning law
 * - Tempo sync (note divisions)
 */
import { gated } from '../idle-gate.js';

class OrbitPannerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rate', defaultValue: 1.0, minValue: 0.01, maxValue: 20 },
      { name: 'depth', defaultValue: 0.7, minValue: 0, maxValue: 1 },
      { name: 'shape', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'stereoWidth', defaultValue: 1.0, minValue: 0, maxValue: 2 },
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      // ✅ NEW: Tempo sync
      { name: 'tempoSync', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'noteDivision', defaultValue: 3, minValue: 0, maxValue: 9 }, // Same as ModernDelay
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 400 }
    ];
  }

  constructor(options) {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.effectType = options?.processorOptions?.effectType || 'OrbitPanner';
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;

    this.lfoPhase = 0;
    this.pan = null;
    this._untilPost = 0;

    this.port.onmessage = (e) => {
      if (e.data.type === 'updateSettings') {
        Object.assign(this.settings, e.data.data);
      } else if (e.data.type === 'bypass') {
        this.bypassed = Boolean(e.data.data?.bypassed ?? e.data.value);
      }
    };
  }

  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }

  // ✅ NEW: Convert note division to seconds (same as ModernDelay and TidalFilter)
  noteValueToSeconds(noteDivision, bpm) {
    const beats = [
      1/8, 1/4, 1/2, 1, 2, 4,  // 0-5: 1/32, 1/16, 1/8, 1/4, 1/2, 1/1
      0.75, 1.5,               // 6-7: dotted 1/8, dotted 1/4
      1/3, 2/3                 // 8-9: triplet 1/8, triplet 1/4
    ];
    return (60 / bpm) * (beats[Math.floor(noteDivision)] || 1); // a beat is a quarter note
  }

  // ✅ NEW: Calculate LFO rate (Hz or tempo sync)
  calculateLFORate(rate, tempoSync, noteDivision, bpm) {
    if (tempoSync > 0.5) {
      // Tempo sync: convert note division to Hz
      const noteSeconds = this.noteValueToSeconds(noteDivision, bpm);
      return 1 / noteSeconds; // Convert to Hz
    } else {
      // Free rate in Hz
      return rate;
    }
  }

  // Generate LFO with morphing waveform shapes
  generateLFO(phase, shape) {
    // Sine wave (shape: 0 to 0.33)
    if (shape <= 0.33) {
      return Math.sin(phase);
    }
    // Triangle wave (shape: 0.33 to 0.66)
    else if (shape <= 0.66) {
      const mix = (shape - 0.33) * 3; // 0 to 1
      const sine = Math.sin(phase);
      const triangle = (2 / Math.PI) * Math.asin(Math.sin(phase));
      return sine * (1 - mix) + triangle * mix;
    }
    // Square wave (shape: 0.66 to 1.0)
    else {
      const mix = (shape - 0.66) * 3; // 0 to 1
      const triangle = (2 / Math.PI) * Math.asin(Math.sin(phase));
      const square = phase % (2 * Math.PI) < Math.PI ? 1 : -1;
      return triangle * (1 - mix) + square * mix;
    }
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

    if (!input || !input.length || this.bypassed) {
      if (output && output.length) {
        for (let channel = 0; channel < output.length; channel++) {
          if (input?.[channel]) output[channel].set(input[channel]);
          else output[channel].fill(0);
        }
      }
      return true;
    }

    const wetParam = this.getParam(parameters.wet, 0);
    const wet = wetParam !== undefined ? wetParam :
                (this.settings.wet !== undefined ? this.settings.wet : 1.0);
    const dry = 1 - wet;

    const rate = this.getParam(parameters.rate, 0) || 1.0;
    const depth = this.getParam(parameters.depth, 0) ?? 0.7;
    const shape = this.getParam(parameters.shape, 0) || 0;
    const stereoWidth = this.getParam(parameters.stereoWidth, 0) ?? 1.0;
    // ✅ NEW: Tempo sync
    const tempoSync = this.getParam(parameters.tempoSync, 0) || 0;
    const noteDivision = this.getParam(parameters.noteDivision, 0) ?? 3;
    const bpm = this.getParam(parameters.bpm, 0) || 120;

    // ✅ NEW: Calculate effective rate (Hz or tempo sync)
    const effectiveRate = this.calculateLFORate(rate, tempoSync, noteDivision, bpm);
    const lfoIncrement = (effectiveRate / this.sampleRate) * 2 * Math.PI;

    // Largest pan step per sample: a full left-right jump takes 4 ms, so square shapes do not click.
    // The fastest smooth shape (20 Hz, full width) stays below it and is untouched.
    const maxStep = 2 / (0.004 * this.sampleRate);

    for (let i = 0; i < input[0].length; i++) {
      // Generate LFO value (-1 to 1)
      const lfoValue = this.generateLFO(this.lfoPhase, shape) * depth;

      // Calculate pan position (-1 = full left, 1 = full right)
      const target = lfoValue * stereoWidth;
      const last = this.pan ?? target;
      const pan = Math.max(last - maxStep, Math.min(last + maxStep, target));
      this.pan = pan;

      // Equal power, full level in the middle. The middle of the sound travels; its stereo width closes
      // towards the sides and opens again in the centre, so a stereo sound is untouched there.
      const angle = (pan + 1) * Math.PI / 4; // 0 to PI/2
      const inputLeft = input[0][i];
      const inputRight = input[1] ? input[1][i] : inputLeft;
      const middle = (inputLeft + inputRight) * Math.SQRT1_2;
      const sides = (inputLeft - inputRight) * 0.5 * Math.max(0, Math.cos(pan * Math.PI / 2));
      const wetLeft = middle * Math.cos(angle) + sides;
      const wetRight = middle * Math.sin(angle) - sides;

      // Mix dry (original stereo) with wet (auto-panned)
      if (output.length >= 1) {
        output[0][i] = dry * inputLeft + wet * wetLeft;
      }

      if (output.length >= 2) {
        output[1][i] = dry * inputRight + wet * wetRight;
      }

      // Update LFO phase
      this.lfoPhase += lfoIncrement;
      if (this.lfoPhase > 2 * Math.PI) {
        this.lfoPhase -= 2 * Math.PI;
      }
    }

    // Tell the window where the sound is, about 23 times a second
    if ((this._untilPost -= input[0].length) <= 0) {
      this._untilPost = 2048;
      this.port.postMessage({ type: 'lfo', phase: this.lfoPhase / (2 * Math.PI), time: globalThis.currentTime });
    }

    return true;
  }
}

registerProcessor('orbit-panner-processor', gated(OrbitPannerProcessor, { sleeps: false }));
