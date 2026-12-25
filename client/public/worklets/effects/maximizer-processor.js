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
import { Lookahead } from '../lookahead.js';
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
    this.lookahead = new Lookahead(this.sampleRate);
    const size = this.lookahead.size;
    this.pos = 0;
    this.time = 0;
    this.dryBuf = [new Float32Array(size), new Float32Array(size)];
    this.wetBuf = [new Float32Array(size), new Float32Array(size)];
    this.queueGain = new Float64Array(size + 1);
    this.queueTime = new Float64Array(size + 1);
    this.queueHead = 0;
    this.queueEnd = 0;
    this.active = 0;
    this.smoothBuf = new Float64Array(size).fill(1);
    this.smoothSum = 0;
    this.previousSum = 0;
    this.releaseGain = 1;
    // Last three driven samples per channel, for inter-sample peak estimation
    this.history = [new Float64Array(3), new Float64Array(3)];

    // Metering
    this.meterInterval = Math.max(1, Math.round(this.sampleRate / (128 * METER_FPS)));
    this.blockCounter = 0;
    this.minGain = 1;
    this.outPeak = 0;
    this.initLoudness();
    this.meter = { type: 'meters', gr: 0, out: 0, lufs: 0, lra: 0, peak: 0 };
  }

  gainSum(end, size) {
    let sum = 0;
    for (let i = 0; i < size; i++) {
      if (--end < 0) end = this.smoothBuf.length - 1;
      sum += this.smoothBuf[end];
    }
    return sum;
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
    this.steps = new Float64Array(4);
    this.stepIndex = 0;
    this.stepLength = 0;
    this.loudness = -144;
    this.loudnessPeak = -144;
    this.loudnessHistory = new Float64Array(600); // last 60s at 10 values/s
    this.sorted = new Float64Array(600);
    this.historyIndex = 0;
    this.historyLength = 0;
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
    this.steps[this.stepIndex] = this.stepSum / this.stepSize;
    this.stepIndex = (this.stepIndex + 1) % 4;
    if (this.stepLength < 4) this.stepLength++;
    this.stepSum = 0;
    this.stepCount = 0;
    for (let ch = 0; ch < 2; ch++) {
      const z = this.kState[ch];
      for (let i = 0; i < 4; i++) if (Math.abs(z[i]) < 1e-20) z[i] = 0;
    }

    let sum = 0;
    for (let i = 0; i < this.stepLength; i++) sum += this.steps[i];
    const mean = sum / this.stepLength;
    this.loudness = mean > 1e-14 ? 10 * Math.log10(mean) - 0.691 : -144;
    if (this.loudness > this.loudnessPeak) this.loudnessPeak = this.loudness;
    if (this.loudness > -70) {
      this.loudnessHistory[this.historyIndex] = this.loudness;
      this.historyIndex = (this.historyIndex + 1) % this.loudnessHistory.length;
      if (this.historyLength < this.loudnessHistory.length) this.historyLength++;
    }
    const count = this.historyLength;
    if (count >= 20) {
      const sorted = this.sorted;
      sorted.set(this.loudnessHistory);
      sorted.fill(Infinity, count);
      sorted.sort();
      this.lra = sorted[Math.floor(count * 0.95)] - sorted[Math.floor(count * 0.1)];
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
    const delay = this.lookahead;
    const before = delay.delay;
    delay.set(Math.max(1, Math.round((parameters.lookahead[0] / 1000) * this.sampleRate)));
    const size = delay.delay + 1;
    if (before !== delay.delay) {
      this.previousSum = this.smoothSum;
      this.smoothSum = this.gainSum(this.pos, size);
      this.active = this.queueHead;
    }

    const frames = input[0].length;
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
    }

    const capacity = delay.size;
    const queueSize = this.queueGain.length;
    const { queueGain, queueTime, smoothBuf } = this;

    for (let i = 0; i < frames; i++) {
      const pos = this.pos;

      // Stereo-linked peak detection
      let peak = 0;
      for (let ch = 0; ch < channels; ch++) {
        const x = this.shapers[ch].out[i];
        this.dryBuf[ch][pos] = this.shapers[ch].dry.line[i];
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

      // Keep minima for the full 10 ms so a longer tap can still see earlier peaks.
      const now = this.time++;
      let end = this.queueEnd;
      while (end > this.queueHead && queueGain[(end - 1) % queueSize] >= needed) end--;
      queueGain[end % queueSize] = needed;
      queueTime[end % queueSize] = now;
      this.queueEnd = end + 1;
      if (queueTime[this.queueHead % queueSize] <= now - capacity) this.queueHead++;
      let active = Math.min(this.active, end);
      while (queueTime[active % queueSize] <= now - size) active++;
      this.active = active;
      const held = queueGain[active % queueSize];

      // Release, then average across the window (reaches the minimum exactly on the peak)
      this.releaseGain = held < this.releaseGain
        ? held
        : held + (this.releaseGain - held) * releaseCoeff;
      let oldest = pos - size;
      if (oldest < 0) oldest += capacity;
      this.smoothSum += this.releaseGain - smoothBuf[oldest];
      let gain = this.smoothSum / size;
      if (i < delay.remaining) {
        const previousSize = delay.previous + 1;
        let old = pos - previousSize;
        if (old < 0) old += capacity;
        this.previousSum += this.releaseGain - smoothBuf[old];
        gain += (this.previousSum / previousSize - gain) * ((delay.remaining - i) / delay.fade);
      }
      smoothBuf[pos] = this.releaseGain;
      if (pos === 0) this.smoothSum = this.gainSum(pos + 1, size); // bound rounding drift
      if (gain < this.minGain) this.minGain = gain;

      for (let ch = 0; ch < channels; ch++) {
        let limited = delay.read(this.wetBuf[ch], pos, i) * gain;
        if (limited > ceiling) limited = ceiling;
        else if (limited < -ceiling) limited = -ceiling;
        const out = delay.read(this.dryBuf[ch], pos, i) * dryMix + limited * wet;
        output[ch][i] = out;

        const abs = out < 0 ? -out : out;
        if (abs > this.outPeak) this.outPeak = abs;
        const k = this.kWeight(out, this.kState[ch]);
        this.stepSum += channels === 1 ? 2 * k * k : k * k;
      }
      if (++this.stepCount >= this.stepSize) this.finishLoudnessStep();

      this.pos = pos + 1 < capacity ? pos + 1 : 0;
    }
    delay.advance(frames);

    if (channels === 1 && output[1]) output[1].set(output[0]);

    if (++this.blockCounter >= this.meterInterval) {
      const meter = this.meter;
      meter.gr = 1 - this.minGain;
      meter.out = this.outPeak;
      meter.lufs = this.loudness;
      meter.lra = this.lra;
      meter.peak = this.loudnessPeak;
      this.port.postMessage(meter);
      this.blockCounter = 0;
      this.minGain = 1;
      this.outPeak = 0;
    }

    return true;
  }
}

registerProcessor('maximizer-processor', gated(MaximizerProcessor, { hold: 4 }));
