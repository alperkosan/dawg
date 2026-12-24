/**
 * Maximizer Processor
 *
 * Loudness maximizer:
 * - Input gain, then saturation that rounds the peaks and leaves quiet sound as loud as it was, at twice the sample rate so its harmonics do not fold back
 * - Stereo-linked brick-wall limiter with true lookahead: the gain is the minimum
 *   needed over the lookahead window, smoothed across that same window, so peaks
 *   are caught without overshoot or gain steps
 * - Output never exceeds the ceiling
 * - K-weighted loudness metering
 * Latency: lookahead + 31 samples, as EffectFactory.getLatencySamples() reports
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { BlockDelay, Oversampler } from '../oversampler.js';

const METER_FPS = 15;

class MaximizerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'inputGain', defaultValue: 2, minValue: -12, maxValue: 12 },      // dB
      { name: 'saturation', defaultValue: 0.2, minValue: 0, maxValue: 1 },
      { name: 'ceiling', defaultValue: -0.5, minValue: -6, maxValue: 0 },       // dB
      { name: 'release', defaultValue: 0.15, minValue: 0.01, maxValue: 1 },      // seconds
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'lookahead', defaultValue: 3, minValue: 0, maxValue: 10 },        // milliseconds
      { name: 'truePeak', defaultValue: 1, minValue: 0, maxValue: 1 }
    ];
  }

  constructor() {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;

    this.shapers = [0, 1].map(() => ({ os: new Oversampler(2), dry: new BlockDelay(31), out: new Float32Array(128) }));
    this.lookaheadSamples = -1;
    this.setLookahead(3);
    this.releaseGain = 1;
    // Last three driven samples per channel, for inter-sample peak estimation
    this.history = [new Float64Array(3), new Float64Array(3)];

    // Metering
    this.meterInterval = Math.max(1, Math.round(this.sampleRate / (128 * METER_FPS)));
    this.blockCounter = 0;
    this.minGain = 1;
    this.outPeak = 0;
    this.initLoudness();
  }

  setLookahead(ms) {
    const samples = Math.max(1, Math.round((ms / 1000) * this.sampleRate));
    if (samples === this.lookaheadSamples) return;
    this.lookaheadSamples = samples;
    const size = samples + 1;
    this.size = size;
    this.pos = 0;
    this.time = 0;
    this.dryBuf = [new Float32Array(size), new Float32Array(size)];
    this.wetBuf = [new Float32Array(size), new Float32Array(size)];
    // Monotonic queue for the sliding minimum
    this.queueGain = new Float64Array(size + 1);
    this.queueTime = new Float64Array(size + 1);
    this.queueHead = 0;
    this.queueLength = 0;
    // Moving average of the held gain
    this.smoothBuf = new Float64Array(size).fill(1);
    this.smoothSum = size;
  }

  // ITU-R BS.1770 K-weighting (shelf + high-pass), 400ms window, 100ms steps
  initLoudness() {
    const sr = this.sampleRate;
    const shelf = (() => {
      const K = Math.tan(Math.PI * 1681.974450955533 / sr);
      const Q = 0.7071752369554196;
      const Vh = Math.pow(10, 3.999843853973347 / 20);
      const Vb = Math.pow(Vh, 0.4996667741545416);
      const a0 = 1 + K / Q + K * K;
      return [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0,
        2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    })();
    const highpass = (() => {
      const K = Math.tan(Math.PI * 38.13547087602444 / sr);
      const Q = 0.5003270373238773;
      const a0 = 1 + K / Q + K * K;
      return [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    })();
    this.kCoeffs = [shelf, highpass];
    this.kState = [new Float64Array(4), new Float64Array(4)]; // two transposed biquads per channel
    this.stepSize = Math.round(sr * 0.1);
    this.stepCount = 0;
    this.stepSum = 0;
    this.steps = [];
    this.loudness = -144;
    this.loudnessPeak = -144;
    this.loudnessHistory = []; // last 60s at 10 values/s
    this.lra = 0;
  }

  kWeight(x, z) {
    const s = this.kCoeffs[0];
    const h = this.kCoeffs[1];
    const y = s[0] * x + z[0];
    z[0] = s[1] * x - s[3] * y + z[1];
    z[1] = s[2] * x - s[4] * y;
    const out = h[0] * y + z[2];
    z[2] = h[1] * y - h[3] * out + z[3];
    z[3] = h[2] * y - h[4] * out;
    return out;
  }

  finishLoudnessStep() {
    this.steps.push(this.stepSum / this.stepSize);
    if (this.steps.length > 4) this.steps.shift();
    this.stepSum = 0;
    this.stepCount = 0;
    for (const z of this.kState) {
      for (let i = 0; i < 4; i++) if (Math.abs(z[i]) < 1e-20) z[i] = 0;
    }

    const mean = this.steps.reduce((a, b) => a + b, 0) / this.steps.length;
    this.loudness = mean > 1e-14 ? 10 * Math.log10(mean) - 0.691 : -144;
    if (this.loudness > this.loudnessPeak) this.loudnessPeak = this.loudness;
    if (this.loudness > -70) {
      this.loudnessHistory.push(this.loudness);
      if (this.loudnessHistory.length > 600) this.loudnessHistory.shift();
    }
    if (this.loudnessHistory.length >= 20) {
      const sorted = this.loudnessHistory.slice().sort((a, b) => a - b);
      this.lra = sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.1)];
    }
  }

  // Largest value of the cubic through four samples, between the middle two
  interSamplePeak(y0, y1, y2, y3) {
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return Math.max(
      Math.abs(y1 + c1 * 0.25 + c2 * 0.0625 + c3 * 0.015625),
      Math.abs(y1 + c1 * 0.5 + c2 * 0.25 + c3 * 0.125),
      Math.abs(y1 + c1 * 0.75 + c2 * 0.5625 + c3 * 0.421875)
    );
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length || !output || !output.length) return true;

    const channels = Math.min(input.length, output.length, 2);
    const inputGain = Math.pow(10, parameters.inputGain[0] / 20);
    const saturation = parameters.saturation[0];
    const bend = 1.5 * saturation;
    const ceiling = Math.pow(10, parameters.ceiling[0] / 20);
    const releaseCoeff = Math.exp(-1 / (parameters.release[0] * this.sampleRate));
    const wet = parameters.wet[0];
    const dryMix = 1 - wet;
    const truePeak = parameters.truePeak[0] >= 0.5;
    this.setLookahead(parameters.lookahead[0]);

    const frames = input[0].length;
    const drySignal = [];
    for (let ch = 0; ch < channels; ch++) {
      const { os, dry, out } = this.shapers[ch];
      const delayed = dry.push(input[ch]);
      const high = os.up(input[ch]); // always run, so turning saturation up does not click
      if (saturation > 0.001) {
        const into = inputGain * bend;
        for (let i = 0; i < high.length; i++) high[i] = fastTanh(high[i] * into) / bend;
        os.down(out);
      } else {
        os.down(out);
        for (let i = 0; i < frames; i++) out[i] = delayed[i] * inputGain;
      }
      drySignal[ch] = delayed;
    }

    const size = this.size;
    const queueSize = this.queueGain.length;
    const { queueGain, queueTime, smoothBuf } = this;

    for (let i = 0; i < frames; i++) {
      const pos = this.pos;
      const readPos = pos + 1 < size ? pos + 1 : 0; // oldest sample = full lookahead delay

      // Stereo-linked peak detection
      let peak = 0;
      for (let ch = 0; ch < channels; ch++) {
        const x = this.shapers[ch].out[i];
        this.dryBuf[ch][pos] = drySignal[ch][i];
        this.wetBuf[ch][pos] = x;

        const abs = x < 0 ? -x : x;
        if (abs > peak) peak = abs;
        const h = this.history[ch];
        if (truePeak && (abs > ceiling * 0.5 || h[2] > ceiling * 0.5 || h[2] < -ceiling * 0.5)) {
          const isp = this.interSamplePeak(h[0], h[1], h[2], x);
          if (isp > peak) peak = isp;
        }
        h[0] = h[1]; h[1] = h[2]; h[2] = x;
      }
      const needed = peak > ceiling ? ceiling / peak : 1;

      // Sliding minimum over the lookahead window
      const now = this.time++;
      while (this.queueLength > 0) {
        const last = (this.queueHead + this.queueLength - 1) % queueSize;
        if (queueGain[last] < needed) break;
        this.queueLength--;
      }
      const tail = (this.queueHead + this.queueLength) % queueSize;
      queueGain[tail] = needed;
      queueTime[tail] = now;
      this.queueLength++;
      if (queueTime[this.queueHead] <= now - size) {
        this.queueHead = (this.queueHead + 1) % queueSize;
        this.queueLength--;
      }
      const held = queueGain[this.queueHead];

      // Release, then average across the window (reaches the minimum exactly on the peak)
      this.releaseGain = held < this.releaseGain
        ? held
        : held + (this.releaseGain - held) * releaseCoeff;
      this.smoothSum += this.releaseGain - smoothBuf[pos];
      smoothBuf[pos] = this.releaseGain;
      if (pos === 0) { // clear accumulated rounding error once per window
        let sum = 0;
        for (let k = 0; k < size; k++) sum += smoothBuf[k];
        this.smoothSum = sum;
      }
      const gain = this.smoothSum / size;
      if (gain < this.minGain) this.minGain = gain;

      for (let ch = 0; ch < channels; ch++) {
        let limited = this.wetBuf[ch][readPos] * gain;
        if (limited > ceiling) limited = ceiling;
        else if (limited < -ceiling) limited = -ceiling;
        const out = this.dryBuf[ch][readPos] * dryMix + limited * wet;
        output[ch][i] = out;

        const abs = out < 0 ? -out : out;
        if (abs > this.outPeak) this.outPeak = abs;
        const k = this.kWeight(out, this.kState[ch]);
        this.stepSum += channels === 1 ? 2 * k * k : k * k;
      }
      if (++this.stepCount >= this.stepSize) this.finishLoudnessStep();

      this.pos = readPos;
    }

    if (channels === 1 && output[1]) output[1].set(output[0]);

    if (++this.blockCounter >= this.meterInterval) {
      this.port.postMessage({
        type: 'meters',
        gr: 1 - this.minGain,
        out: this.outPeak,
        lufs: this.loudness,
        lra: this.lra,
        peak: this.loudnessPeak
      });
      this.blockCounter = 0;
      this.minGain = 1;
      this.outPeak = 0;
    }

    return true;
  }
}

registerProcessor('maximizer-processor', gated(MaximizerProcessor, { hold: 4 }));
