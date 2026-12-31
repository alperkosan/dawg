/**
 * VortexPhaser: a chain of first-order all-pass stages swept by a sine LFO, mixed with the dry signal.
 * Every two stages make one notch. Feedback sharpens the peaks between the notches.
 */
import { gated } from '../idle-gate.js';
import { bassPole, finite, glide, phaserDry, secondsBefore, Selector } from '../motion.js';

const STAGES = 12;
const STEP = 16;
const TWO_PI = 2 * Math.PI;

function coefficient(phase, depth) {
  const hz = 200 + 900 * depth * (Math.sin(phase) + 1);
  const t = Math.tan(Math.PI * hz / sampleRate);
  return (t - 1) / (t + 1);
}

class VortexPhaserProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      // 1 the sweep goes on while the channel is silent, so it has its place in the song. 0 it waits, as before 31.12.2026
      { name: 'steady', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'blend', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'rate', defaultValue: 0.5, minValue: 0.01, maxValue: 10 },
      { name: 'depth', defaultValue: 0.6, minValue: 0, maxValue: 1 },
      { name: 'stages', defaultValue: 4, minValue: 2, maxValue: 12 },
      { name: 'feedback', defaultValue: 0.3, minValue: 0, maxValue: 0.95 },
      // Added to a fixed quarter cycle between left and right: -90 = together, 90 = opposite
      { name: 'stereoPhase', defaultValue: 90, minValue: -90, maxValue: 180 },
      { name: 'wet', defaultValue: 0.7, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();
    this.before = secondsBefore(options);
    this.steady = new Selector(1);
    this.phase = 0;
    this.untilPost = 0;
    this.stages = new Selector(4);
    this.blend = new Selector(1);
    this.fade = 1;
    this.channels = [0, 1].map(() => ({
      x: new Float64Array(STAGES),
      y: new Float64Array(STAGES),
      feedback: 0, bass: 0, coefficient: null
    }));
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
      if (data.type === 'reset' || data.type === 'flush') {
        for (const c of this.channels) {
          c.x.fill(0);
          c.y.fill(0);
          c.feedback = c.bass = 0;
        }
      }
    };
  }

  rests(p, n) {
    if (!this.steady.value) return;
    this.rate += (p.rate[0] - this.rate) * glide(n);
    this.phase = (this.phase + this.rate * n / sampleRate * TWO_PI) % TWO_PI;
  }

  slept() {
    if (!this.steady.value) return;
    for (const c of this.channels) c.coefficient = null; // where the sweep is now
  }

  process([input], [output], p) {
    this.steady.read(p.steady);
    const size = input[0].length;
    const stages = this.stages.read(p.stages);
    this.tap ??= stages;
    if (stages !== this.tap && this.fade === 1) {
      this.previous = this.tap;
      this.tap = stages;
      this.fade = 0;
    }
    const fadeStep = 1 / (0.012 * sampleRate);
    const pole = bassPole(sampleRate);
    const modern = this.blend.read(p.blend);
    const feedback = Math.min(0.95, p.feedback[0]);
    const mix = this.bypassed ? 0 : p.wet[0];
    const g = mix * (1 + feedback);
    const dry = modern ? phaserDry(g, feedback) : 1 - mix;
    const wet = modern ? dry * g : mix;
    const ease = glide(size);
    this.keep ??= modern;
    this.amount ??= feedback;
    this.dry ??= dry;
    this.wet ??= wet;
    this.depth ??= p.depth[0];
    this.offset ??= p.stereoPhase[0];
    if (this.rate === undefined) {
      this.rate = p.rate[0];
      if (this.steady.value) this.phase = (this.rate * this.before * TWO_PI) % TWO_PI;
    }
    const depthChange = (p.depth[0] - this.depth) * ease;
    const offsetChange = (p.stereoPhase[0] - this.offset) * ease;
    this.rate += (p.rate[0] - this.rate) * ease;
    const increment = this.rate / sampleRate * TWO_PI;

    for (let ch = 0; ch < output.length; ch++) {
      const from = input[ch] || input[0];
      const to = output[ch];
      const c = this.channels[ch];
      const { x, y } = c;
      const phase = this.phase + ch * (Math.PI / 2 + this.offset * Math.PI / 180);
      const step = increment + ch * offsetChange * Math.PI / (180 * size);
      let a = c.coefficient ?? coefficient(phase, this.depth);

      for (let start = 0; start < size; start += STEP) {
        const end = Math.min(size, start + STEP);
        const next = coefficient(phase + end * step, this.depth + depthChange * end / size);
        const slope = (next - a) / (end - start);
        for (let i = start; i < end; i++) {
          a += slope;
          const t = (i + 1) * ease / size;
          const sample = finite(from[i]);
          c.bass += (sample - c.bass) * pole;
          const low = c.bass * (this.keep + (modern - this.keep) * t);
          const high = sample - low;
          let s = high + c.feedback * (this.amount + (feedback - this.amount) * t);
          // Keep every tap warm. Crossfade inside the feedback loop as well as at the output.
          for (let k = 0; k < STAGES; k++) {
            const out = a * (s - y[k]) + x[k];
            x[k] = s;
            y[k] = out;
            s = out;
          }
          let tap = y[this.tap - 1];
          if (this.fade < 1) tap += (y[this.previous - 1] - tap) * Math.max(0, 1 - this.fade - i * fadeStep);
          c.feedback = tap;
          to[i] = low + (this.dry + (dry - this.dry) * t) * high + (this.wet + (wet - this.wet) * t) * tap;
        }
        a = next;
      }
      c.coefficient = a;
    }
    this.offset += offsetChange;
    this.depth += depthChange;
    this.keep += (modern - this.keep) * ease;
    this.amount += (feedback - this.amount) * ease;
    this.dry += (dry - this.dry) * ease;
    this.wet += (wet - this.wet) * ease;
    this.fade = Math.min(1, this.fade + size * fadeStep);
    this.phase = (this.phase + size * increment) % TWO_PI;
    if ((this.untilPost -= size) <= 0) {
      this.untilPost = 2048;
      this.port.postMessage({ type: 'lfo', phase: this.phase / TWO_PI, time: currentTime + size / sampleRate });
    }
    return true;
  }
}

registerProcessor('vortex-phaser-processor', gated(VortexPhaserProcessor));
