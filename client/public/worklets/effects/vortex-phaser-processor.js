/**
 * VortexPhaser: a chain of first-order all-pass stages swept by a sine LFO, mixed with the dry signal.
 * Every two stages make one notch. Feedback sharpens the peaks between the notches.
 */
import { gated } from '../idle-gate.js';
const STAGES = 12;
const STEP = 16; // samples between exact coefficients; in between they are interpolated
const LOW = 200;
const SPAN = 1800;
const TWO_PI = 2 * Math.PI;

class VortexPhaserProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rate', defaultValue: 0.5, minValue: 0.01, maxValue: 10 },
      { name: 'depth', defaultValue: 0.6, minValue: 0, maxValue: 1 },
      { name: 'stages', defaultValue: 4, minValue: 2, maxValue: 12 },
      { name: 'feedback', defaultValue: 0.3, minValue: 0, maxValue: 0.95 },
      // Added to a fixed quarter cycle between left and right: -90 = together, 90 = opposite
      { name: 'stereoPhase', defaultValue: 90, minValue: -90, maxValue: 180 },
      { name: 'wet', defaultValue: 0.7, minValue: 0, maxValue: 1 }
    ];
  }

  constructor() {
    super();
    this.bypassed = false;
    this.phase = 0; // radians, left channel
    this.untilPost = 0;
    this.channels = [0, 1].map(() => ({
      x: new Float64Array(STAGES), // last input of each stage
      y: new Float64Array(STAGES), // last output of each stage
      feedback: 0,
      coefficient: null
    }));

    this.port.onmessage = (e) => {
      if (e.data.type === 'bypass') this.bypassed = Boolean(e.data.data?.bypassed ?? e.data.value);
      else if (e.data.type === 'reset' || e.data.type === 'flush') this.channels.forEach((c) => this.clear(c));
    };
  }

  clear(c) {
    c.x.fill(0);
    c.y.fill(0);
    c.feedback = 0;
  }

  /** All-pass coefficient at an LFO phase; each stage turns the phase by 90 degrees at `hz`. */
  coefficient(phase, depth) {
    const hz = LOW + SPAN * depth * (Math.sin(phase) + 1) / 2;
    const t = Math.tan(Math.min(Math.PI * hz / sampleRate, Math.PI / 2 - 0.01));
    return (t - 1) / (t + 1);
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input?.length || !output?.length) return true;

    if (this.bypassed) {
      for (let ch = 0; ch < output.length; ch++) {
        if (input[ch]) output[ch].set(input[ch]);
        else output[ch].fill(0);
      }
      return true;
    }

    const size = input[0].length;
    const depth = parameters.depth[0];
    const stages = Math.min(STAGES, Math.floor(parameters.stages[0]));
    const amount = Math.min(0.95, parameters.feedback[0]);
    const offset = Math.PI / 2 + (parameters.stereoPhase[0] / 180) * Math.PI;
    const wet = parameters.wet[0];
    const dry = 1 - wet;
    const increment = (parameters.rate[0] / sampleRate) * TWO_PI;

    for (let ch = 0; ch < Math.min(input.length, output.length, 2); ch++) {
      const from = input[ch];
      const to = output[ch];
      const c = this.channels[ch];
      const { x, y } = c;
      const phase = this.phase + ch * offset;
      let a = c.coefficient ?? this.coefficient(phase, depth);
      let feedback = c.feedback;

      for (let start = 0; start < size; start += STEP) {
        const end = Math.min(size, start + STEP);
        const next = this.coefficient(phase + end * increment, depth);
        const slope = (next - a) / (end - start);
        for (let i = start; i < end; i++) {
          a += slope;
          const sample = from[i];
          let s = sample + feedback * amount;
          for (let k = 0; k < stages; k++) {
            const out = a * (s - y[k]) + x[k];
            x[k] = s;
            y[k] = out;
            s = out;
          }
          feedback = s;
          to[i] = dry * sample + wet * s;
        }
        a = next;
      }

      c.coefficient = a;
      c.feedback = feedback;
      if (!Number.isFinite(feedback)) { // bad input: start clean and let the dry sound through
        this.clear(c);
        for (let i = 0; i < size; i++) to[i] = Number.isFinite(from[i]) ? from[i] : 0;
      }
    }

    this.phase = (this.phase + size * increment) % TWO_PI;
    if ((this.untilPost -= size) <= 0) { // the window draws the sweep from this, about 23 times a second
      this.untilPost = 2048;
      this.port.postMessage({ type: 'lfo', phase: this.phase / TWO_PI, time: currentTime });
    }
    return true;
  }
}

registerProcessor('vortex-phaser-processor', gated(VortexPhaserProcessor));
