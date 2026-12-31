/** Equal-power panning with a sine, triangle or square sweep. */
import { gated } from '../idle-gate.js';
import { bassPole, finite, glide, secondsBefore, Selector, SweepClock } from '../motion.js';

function wave(phase, shape) {
  const sine = Math.sin(phase * 2 * Math.PI);
  if (shape <= 0.33) return sine;
  const triangle = 1 - Math.abs(4 * Math.abs(phase - 0.75) - 2);
  if (shape <= 0.66) return sine + (triangle - sine) * (shape - 0.33) * 3;
  return triangle + ((phase < 0.5 ? 1 : -1) - triangle) * (shape - 0.66) * 3;
}

class OrbitPannerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'bass', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'rate', defaultValue: 1.0, minValue: 0.01, maxValue: 20 },
      { name: 'depth', defaultValue: 0.7, minValue: 0, maxValue: 1 },
      { name: 'shape', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'stereoWidth', defaultValue: 1.0, minValue: 0, maxValue: 2 },
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'tempoSync', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'noteDivision', defaultValue: 3, minValue: 0, maxValue: 9 }, // Same as ModernDelay
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 400 }
    ];
  }

  constructor(options) {
    super();
    this.clock = new SweepClock(options);
    this.phase = 0;
    this.before = secondsBefore(options);
    this.pan = null;
    this.lowL = this.lowR = 0;
    this.untilPost = 0;
    this.bass = new Selector(1);
    this.port.onmessage = ({ data }) => {
      if (data.type === 'sync' && !data.then) this.clock.sync = data; // the clock follows the tempo by itself
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
    };
  }

  process([input], [output], p) {
    const [left, right = left] = input;
    const n = left.length;
    const syncRate = this.clock.advance(n, p.bpm[0], p.tempoSync, p.noteDivision);
    if (this.rate === undefined) this.phase = (p.rate[0] * this.before) % 1;
    let phase = syncRate ? this.clock.phase : this.phase;
    const pole = bassPole(sampleRate);
    const ease = glide(1);
    const bass = this.bass.read(p.bass);
    const wet = this.bypassed ? 0 : p.wet[0];
    const extent = p.depth[0] * p.stereoWidth[0];
    this.extent ??= extent;
    this.shape ??= p.shape[0];
    this.mix ??= wet;
    this.keep ??= bass;
    this.rate ??= p.rate[0];

    // Limit jumps of square waves, including a transport jump in the middle of a note.
    const maxStep = 2 / (0.004 * sampleRate);
    for (let i = 0; i < n; i++) {
      this.extent += (extent - this.extent) * ease;
      this.shape += (p.shape[0] - this.shape) * ease;
      this.mix += (wet - this.mix) * ease;
      this.keep += (bass - this.keep) * ease;
      this.rate += (p.rate[0] - this.rate) * ease;
      const target = wave(phase, this.shape) * this.extent;
      const last = this.pan ?? target;
      const pan = this.pan = Math.max(last - maxStep, Math.min(last + maxStep, target));
      const angle = (pan + 1) * Math.PI / 4;

      const l = finite(left[i]), r = finite(right[i]);
      this.lowL += (l - this.lowL) * pole;
      this.lowR += (r - this.lowR) * pole;
      const a = l - this.lowL * this.keep;
      const b = r - this.lowR * this.keep;
      // Close the stereo image towards the sides, keeping the original width at centre.
      const middle = (a + b) * Math.SQRT1_2;
      const sides = (a - b) * 0.5 * Math.max(0, Math.cos(pan * Math.PI / 2));
      output[0][i] = l + this.mix * (middle * Math.cos(angle) + sides - a);
      if (output[1]) output[1][i] = r + this.mix * (middle * Math.sin(angle) - sides - b);
      phase += (syncRate || this.rate) / sampleRate;
      if (phase >= 1) phase--;
    }
    this.phase = phase;
    if ((this.untilPost -= n) <= 0) {
      this.untilPost = 2048;
      this.port.postMessage({ type: 'lfo', phase, time: currentTime + n / sampleRate });
    }
    return true;
  }
}

registerProcessor('orbit-panner-processor', gated(OrbitPannerProcessor, { sleeps: false }));
