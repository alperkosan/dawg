/**
 * Multiband compressor (OTT style)
 *
 * Three bands, each pulled towards -18 dB from above (downward ratio) and from
 * below (upward ratio, 12 dB at most). A hit after a quiet moment drops the lift at once, so it does not jump out,
 * and what is nearly silence is left alone. Bands are split with Linkwitz-Riley 24 dB/oct filters.
 *
 * Posts { type: 'metering', gr, bands: { low, mid, high } } where each band is
 * { level, gain }: the detector level and the gain applied to it right now, in dB.
 */
import { gated } from '../idle-gate.js';

const { abs, cos, exp, log, max, min, sin } = Math;
const DB = 20 / Math.LN10; // natural log of a linear gain -> dB
const THRESHOLD = -18;
const MIN_LEVEL = 0.00001; // -100 dB detector floor
const MAX_GAIN = 12; // most a quiet band is lifted; the same as LIFT in OTTUI_V2.jsx
const HUSH = -80; // no lift here, full lift from 20 dB above
const MIN_GAIN = -40;
const STEP = 4; // samples per detector update; the gain glides between them
const Q = Math.SQRT1_2;
const BANDS = ['low', 'mid', 'high'];
const UP = BANDS.map(name => `${name}UpRatio`);
const DOWN = BANDS.map(name => `${name}DownRatio`);
const TRIM = BANDS.map(name => `${name}Gain`);
const SECTIONS = 9; // biquads per channel, 4 state values each

class MultibandCompressorProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'depth', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'time', defaultValue: 0.5, minValue: 0, maxValue: 10 },

      { name: 'lowUpRatio', defaultValue: 3, minValue: 1, maxValue: 20 },
      { name: 'lowDownRatio', defaultValue: 3, minValue: 1, maxValue: 20 },
      { name: 'lowGain', defaultValue: 0, minValue: -24, maxValue: 24 },

      { name: 'midUpRatio', defaultValue: 3, minValue: 1, maxValue: 20 },
      { name: 'midDownRatio', defaultValue: 3, minValue: 1, maxValue: 20 },
      { name: 'midGain', defaultValue: 0, minValue: -24, maxValue: 24 },

      { name: 'highUpRatio', defaultValue: 3, minValue: 1, maxValue: 20 },
      { name: 'highDownRatio', defaultValue: 3, minValue: 1, maxValue: 20 },
      { name: 'highGain', defaultValue: 0, minValue: -24, maxValue: 24 },

      { name: 'lowCrossover', defaultValue: 250, minValue: 80, maxValue: 800 },
      { name: 'highCrossover', defaultValue: 2500, minValue: 1000, maxValue: 8000 },

      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 }
    ];
  }

  constructor() {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.bypassed = false;
    this.bands = BANDS.map(() => new Float64Array(128));
    this.meter = { type: 'metering', gr: 0, bands: {} };
    for (const name of BANDS) this.meter.bands[name] = { level: 0, gain: 0 };
    this.filters = [new Float64Array(SECTIONS * 4), new Float64Array(SECTIONS * 4)];
    this.envelopes = [new Float64Array(3), new Float64Array(3)]; // dB
    this.peaks = [new Float64Array(3), new Float64Array(3)]; // dB, quick attack
    this.applied = [new Float64Array(3), new Float64Array(3)]; // linear, where the glide stands
    this.gains = [new Float64Array(3), new Float64Array(3)]; // dB, for the meters
    this.lowSplit = { freq: 0 };
    this.highSplit = { freq: 0 };
    this.meteringCounter = 0;
    this.meteringInterval = 1024;

    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed);
      if (data.type === 'reset') this.resetState();
    };
  }

  /** Butterworth lowpass and highpass sharing one denominator; recomputed only when the frequency moves. */
  tune(split, freq) {
    if (split.freq === freq) return;
    const omega = 2 * Math.PI * freq / this.sampleRate;
    const c = cos(omega);
    const alpha = sin(omega) / (2 * Q);
    const a0 = 1 + alpha;
    split.freq = freq;
    split.lp = (1 - c) / 2 / a0; // b0 = b2, b1 = 2 * b0
    split.hp = (1 + c) / 2 / a0; // b0 = b2, b1 = -2 * b0
    split.a1 = -2 * c / a0;
    split.a2 = (1 - alpha) / a0;
  }

  filter(from, to, n, state, section, b0, b1, a1, a2, b2 = b0) {
    const k = section * 4;
    let x1 = state[k];
    let x2 = state[k + 1];
    let y1 = state[k + 2];
    let y2 = state[k + 3];
    for (let i = 0; i < n; i++) {
      const x = from[i];
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      to[i] = y;
    }
    // A NaN would stay in the filter for ever; tiny values would slow it down
    if (!(abs(y1) < 1e6)) x1 = x2 = y1 = y2 = 0;
    else if (abs(y1) < 1e-20 && abs(y2) < 1e-20) y1 = y2 = 0;
    state[k] = x1;
    state[k + 1] = x2;
    state[k + 2] = y1;
    state[k + 3] = y2;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const n = input[0].length;
    const channels = min(input.length, output.length, 2);
    if (this.bypassed) {
      for (let ch = 0; ch < channels; ch++) output[ch].set(input[ch]);
      return true;
    }
    const depth = parameters.depth[0];
    const time = parameters.time[0];
    const wet = parameters.wet[0];
    const dry = 1 - wet;
    const rate = this.sampleRate / STEP;
    const attack = exp(-1 / ((0.001 + time * 0.1) * rate)); // 1 ms and up
    const quick = exp(-1 / (0.0003 * rate));
    const release = exp(-1 / ((0.01 + time * 0.5) * rate)); // 10 ms and up

    const lo = this.lowSplit;
    const hi = this.highSplit;
    this.tune(lo, parameters.lowCrossover[0]);
    this.tune(hi, parameters.highCrossover[0]);

    for (let ch = 0; ch < channels; ch++) {
      const dryIn = input[ch];
      const out = output[ch];
      const f = this.filters[ch];
      const low = this.bands[0], mid = this.bands[1], high = this.bands[2];
      for (let i = 0; i < n; i++) mid[i] = Number.isFinite(dryIn[i]) ? dryIn[i] : 0;
      this.filter(mid, low, n, f, 0, lo.lp, 2 * lo.lp, lo.a1, lo.a2);
      this.filter(low, low, n, f, 1, lo.lp, 2 * lo.lp, lo.a1, lo.a2);
      this.filter(mid, mid, n, f, 2, lo.hp, -2 * lo.hp, lo.a1, lo.a2);
      this.filter(mid, mid, n, f, 3, lo.hp, -2 * lo.hp, lo.a1, lo.a2);

      // The high split sums to this allpass. Give the low band the same phase.
      this.filter(low, low, n, f, 4, hi.a2, hi.a1, hi.a1, hi.a2, 1);
      this.filter(mid, high, n, f, 5, hi.hp, -2 * hi.hp, hi.a1, hi.a2);
      this.filter(high, high, n, f, 6, hi.hp, -2 * hi.hp, hi.a1, hi.a2);
      this.filter(mid, mid, n, f, 7, hi.lp, 2 * hi.lp, hi.a1, hi.a2);
      this.filter(mid, mid, n, f, 8, hi.lp, 2 * hi.lp, hi.a1, hi.a2);

      out.fill(0);
      for (let b = 0; b < 3; b++) {
        const band = this.bands[b];
        const up = (1 - 1 / parameters[UP[b]][0]) * depth;
        const down = (1 - 1 / parameters[DOWN[b]][0]) * depth;
        const makeup = exp(parameters[TRIM[b]][0] / DB) * wet;
        let env = this.envelopes[ch][b];
        let peak = this.peaks[ch][b];
        let gain = 0;
        let now = this.applied[ch][b];
        for (let i = 0; i < n; i += STEP) {
          const top = max(abs(band[i]), abs(band[i + 1]), abs(band[i + 2]), abs(band[i + 3]), MIN_LEVEL);
          const level = DB * log(top);
          const k = level > env ? attack : release;
          env = k * env + (1 - k) * level;
          const q = level > peak ? quick : release;
          peak = q * peak + (1 - q) * level;
          if (env > THRESHOLD) {
            gain = max((THRESHOLD - env) * down, MIN_GAIN);
          } else {
            gain = min(max(THRESHOLD - max(env, peak), 0) * up, MAX_GAIN);
            if (env < HUSH + 20) gain *= max(0, (env - HUSH) / 20);
          }
          const target = dry + exp(gain / DB) * makeup;
          if (now === 0) now = target;
          const glide = (target - now) / STEP;
          for (let j = i; j < i + STEP; j++) {
            now += glide;
            out[j] += band[j] * now;
          }
        }
        this.applied[ch][b] = now;
        this.envelopes[ch][b] = env;
        this.peaks[ch][b] = peak;
        this.gains[ch][b] = gain;
      }
    }

    this.meteringCounter += n;
    if (this.meteringCounter >= this.meteringInterval) {
      this.meteringCounter = 0;
      this.postMeters(channels);
    }
    return true;
  }

  postMeters(channels) {
    const bands = this.meter.bands;
    let sum = 0;
    for (let b = 0; b < 3; b++) {
      const ch = channels > 1 && this.envelopes[1][b] > this.envelopes[0][b] ? 1 : 0;
      const band = bands[BANDS[b]];
      band.level = this.envelopes[ch][b];
      band.gain = this.gains[ch][b];
      sum += this.gains[ch][b];
    }
    this.meter.gr = abs(sum / 3);
    this.port.postMessage(this.meter);
  }

  resetState() {
    for (let ch = 0; ch < 2; ch++) {
      this.filters[ch].fill(0);
      this.envelopes[ch].fill(0);
      this.peaks[ch].fill(0);
      this.gains[ch].fill(0);
      this.applied[ch].fill(0);
    }
  }
}

registerProcessor('multiband-compressor-processor', gated(MultibandCompressorProcessor, { hold: 3 }));
