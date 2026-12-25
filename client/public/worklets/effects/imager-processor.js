/**
 * Imager Processor
 *
 * 4-band stereo imaging in mid/side:
 * - Per-band width (-100 = mono, 0 = untouched, +100 = double side level)
 * - Global width, mid/side gain, low-end mono
 * - Stereoize: adds decorrelated side signal derived from the mid, so the
 *   mono sum is unchanged
 */
import { gated } from '../idle-gate.js';

const clean = x => Number.isFinite(x) ? x : 0;
const blend = (a, b, t) => a + (b - a) * t;

class Biquad {
  constructor() {
    this.reset();
  }

  reset() {
    this.z1 = this.z2 = 0;
  }

  tune(hz, sr, kind, q = Math.SQRT1_2) {
    const w = 2 * Math.PI * Math.min(hz / sr, 0.45);
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const norm = 1 / (1 + alpha);
    this.a1 = -2 * cos * norm;
    this.a2 = (1 - alpha) * norm;
    if (kind === 'allpass') {
      this.b0 = this.a2;
      this.b1 = this.a1;
      this.b2 = 1;
    } else {
      const sign = kind === 'low' ? 1 : -1;
      this.b0 = this.b2 = (1 - sign * cos) * norm / 2;
      this.b1 = sign * 2 * this.b0;
    }
  }

  run(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.z2 + this.b1 * x - this.a1 * y;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

// A fourth-order Linkwitz-Riley pair sums to a second-order allpass.
// Subtract the low band from that sum and give the mid the same phase.
class Crossover {
  constructor() {
    this.first = new Biquad();
    this.second = new Biquad();
    this.sum = new Biquad();
    this.mid = new Biquad();
    this.other = new Biquad();
  }

  tune(hz, sr) {
    if (this.hz === hz) return;
    if (this.hz && Math.abs(this.hz - hz) > 0.01) hz = blend(this.hz, hz, 1 - Math.exp(-128 / (sr * 0.04)));
    this.hz = hz;
    this.first.tune(hz, sr, 'low');
    this.second.tune(hz, sr, 'low');
    this.sum.tune(hz, sr, 'allpass');
    this.mid.tune(hz, sr, 'allpass');
    this.other.tune(hz, sr, 'allpass');
  }

  reset() {
    this.hz = 0;
    this.first.reset();
    this.second.reset();
    this.mid.reset();
    this.sum.reset();
    this.other.reset();
  }

  run(x) {
    this.low = this.second.run(this.first.run(x));
    this.high = this.sum.run(x) - this.low;
  }
}


class ImagerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'split', defaultValue: 1, minValue: 0, maxValue: 1 },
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
    this.low = new Crossover();
    this.middle = new Crossover();
    this.high = new Crossover();
    this.bass = new Crossover();
    this.spread = Array.from({ length: 14 }, (_, i) => {
      const filter = new Biquad();
      if (i < 2) filter.tune(220, this.sampleRate, 'high');
      else filter.tune(250 * 36 ** ((i - 2) / 11), this.sampleRate, 'allpass', 1.5);
      return filter;
    });
    this.port.onmessage = ({ data }) => {
      if (data.type === 'reset' || data.type === 'flush') this.reset();
    };
  }

  reset() {
    this.low.reset();
    this.middle.reset();
    this.high.reset();
    this.bass.reset();
    for (const filter of this.spread) filter.reset();
    this.delay.fill(0);
    this.mono.fill(0);
    this.split.fill(0);
    this.delayPos = this.stereoizeLow = 0;
    this.gains = this.oldGains = this.mix = null;
    this.blockCount = this.sumLR = this.sumL2 = this.sumR2 = 0;
  }

  process(inputs, outputs, parameters) {
    const [inL, inR = inL] = inputs[0];
    const [outL, outR] = outputs[0];
    if (!inL || !outL) return true;
    const n = inL.length;
    if (!outR) {
      for (let i = 0; i < n; i++) outL[i] = clean(inL[i]);
      return true;
    }

    const p = name => parameters[name][0];
    const mode = parameters.split?.[0] ?? 1;
    if (Number.isInteger(mode)) this.mode = mode;
    const modern = this.mode ?? 1;
    const mono = p('lowMono');
    if (Number.isInteger(mono)) this.lowMono = mono;
    this.mix ??= modern;
    if (!modern || this.mix < 1) this.legacy(inputs, outputs, parameters);
    if (modern || this.mix > 0) this.image(inL, inR, outL, outR, p, modern);

    for (let i = 0; i < n; i++) {
      const l = outL[i], r = outR[i];
      this.sumLR += l * r;
      this.sumL2 += l * l;
      this.sumR2 += r * r;
    }
    if (!Number.isFinite(this.sumL2 + this.sumR2)) {
      this.reset();
      outL.fill(0);
      outR.fill(0);
    } else if (++this.blockCount >= this.meterInterval) {
      const denom = Math.sqrt(this.sumL2 * this.sumR2);
      const corr = denom ? this.sumLR / denom : this.sumL2 || this.sumR2 ? 0 : 1;
      this.port.postMessage({ type: 'corr', value: Math.max(-1, Math.min(1, corr)) });
      this.blockCount = this.sumLR = this.sumL2 = this.sumR2 = 0;
    }
    return true;
  }

  image(inL, inR, outL, outR, p, modern) {
    const { low, middle, high, bass, spread, sampleRate: sr } = this;
    const wet = p('wet');
    const sideGain = p('sideGain') * p('globalWidth');
    const width = key => 1 - wet + wet * sideGain * (1 + p(key) / 100);
    const target = [
      width('band1Width'), width('band2Width'), width('band3Width'), width('band4Width'),
      1 - wet + wet * p('midGain'), 0.0057 * p('stereoize') * wet * sideGain, wet
    ];
    const split = +(target[0] !== target[1] || target[1] !== target[2] || target[2] !== target[3]);
    const mono = wet ? this.lowMono || 0 : 0;
    if (!this.gains) {
      this.gains = target.slice();
      this.bandsMix = split;
      this.bassMix = mono;
    }
    const g = this.gains;
    const n = inL.length;
    const step = 1 / (0.03 * sr);
    const ramp = Math.max(n, 0.005 * sr);
    const change = this.change ??= new Float64Array(g.length);
    let moving = false;
    for (let i = 0; i < g.length; i++) {
      if (Math.abs(target[i] - g[i]) < 1e-8) g[i] = target[i];
      change[i] = (target[i] - g[i]) / ramp;
      if (change[i]) moving = true;
    }
    const bands = split || this.bandsMix;
    const lows = mono || this.bassMix;
    const stereo = target[5] || g[5];
    if (bands) {
      low.tune(p('band1Freq'), sr);
      middle.tune(p('band2Freq'), sr);
      high.tune(Math.sqrt(p('band3Freq') * Math.max(p('band3Freq'), p('band4Freq'))), sr);
    }
    if (lows) bass.tune(p('crossover'), sr);
    const neutral = !moving && !bands && !lows && !stereo && g[0] === 1 && g[4] === 1;

    for (let i = 0; i < n; i++) {
      const l = clean(inL[i]), r = clean(inR[i]);
      let L = l, R = r;
      if (!neutral) {
        if (moving) for (let j = 0; j < g.length; j++) g[j] += change[j];
        let mid = (l + r) * 0.5;
        const side = (l - r) * 0.5;
        let shaped = side * g[0];
        if (bands) {
          this.bandsMix = Math.max(0, Math.min(1, this.bandsMix + (split ? step : -step)));
          middle.run(side);
          // Each branch also needs the phase of the other branch's split.
          low.run(high.other.run(middle.low));
          high.run(low.other.run(middle.high));
          const sum = low.low * g[0] + low.high * g[1] + high.low * g[2] + high.high * g[3];
          shaped = blend(shaped, sum, this.bandsMix);
          mid = blend(mid, high.mid.run(low.mid.run(middle.mid.run(mid))), this.bandsMix);
        }
        if (stereo) {
          let extra = mid;
          for (let j = 0; j < spread.length; j++) extra = spread[j].run(extra);
          shaped += extra * g[5];
        }
        if (lows) {
          this.bassMix = Math.max(0, Math.min(1, this.bassMix + (mono ? step : -step)));
          bass.run(shaped);
          shaped = blend(shaped, bass.high + bass.low * (1 - g[6]), this.bassMix);
          mid = blend(mid, bass.mid.run(mid), this.bassMix);
        }
        L = mid * g[4] + shaped;
        R = mid * g[4] - shaped;
      }
      if (this.mix !== modern) this.mix = Math.max(0, Math.min(1, this.mix + (modern ? step : -step)));
      outL[i] = this.mix === 1 ? L : blend(outL[i], L, this.mix);
      outR[i] = this.mix === 1 ? R : blend(outR[i], R, this.mix);
    }
    if (bands && !this.bandsMix) {
      low.reset();
      middle.reset();
      high.reset();
    }
    if (lows && !this.bassMix) bass.reset();
    if (stereo && g[5] < 1e-8 && !target[5]) for (const filter of spread) filter.reset();
  }

  onePole(freq) {
    return 1 - Math.exp(-2 * Math.PI * Math.min(freq, this.sampleRate * 0.45) / this.sampleRate);
  }

  legacy(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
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
    const lowMono = this.lowMono || 0;
    const aMono = this.onePole(p('crossover'));
    const aStereoize = this.onePole(250);
    const wet = p('wet');
    const next = [g1, g2, g3, g4, g5, midGain, sideGain, stereoize, lowMono, wet];
    const gains = this.oldGains ??= next.slice();
    const delta = next.map((value, i) => (value - gains[i]) / inL.length);
    const moving = delta.some(x => x !== 0);

    const s = this.split;
    const m = this.mono;
    const delay = this.delay;
    const tapA = Math.round(this.sampleRate * 0.0113);
    const tapB = Math.round(this.sampleRate * 0.0171);

    for (let i = 0; i < inL.length; i++) {
      const l = clean(inL[i]);
      const r = clean(inR[i]);
      const mid = (l + r) * 0.5;
      let side = (l - r) * 0.5;

      if (moving) for (let j = 0; j < gains.length; j++) gains[j] += delta[j];
      // Decorrelated copy of the mid, low end excluded
      this.stereoizeLow += aStereoize * (mid - this.stereoizeLow);
      delay[this.delayPos] = mid - this.stereoizeLow;
      if (gains[7] > 0) {
        let ra = this.delayPos - tapA; if (ra < 0) ra += delay.length;
        let rb = this.delayPos - tapB; if (rb < 0) rb += delay.length;
        side += (delay[ra] - delay[rb]) * gains[7];
      }
      if (++this.delayPos >= delay.length) this.delayPos = 0;

      // Cumulative lowpasses; neighbouring differences are the bands
      s[0] += a1 * (side - s[0]); s[1] += a1 * (s[0] - s[1]);
      s[2] += a2 * (side - s[2]); s[3] += a2 * (s[2] - s[3]);
      s[4] += a3 * (side - s[4]); s[5] += a3 * (s[4] - s[5]);
      s[6] += a4 * (side - s[6]); s[7] += a4 * (s[6] - s[7]);
      let shaped = s[1] * gains[0] + (s[3] - s[1]) * gains[1] + (s[5] - s[3]) * gains[2]
        + (s[7] - s[5]) * gains[3] + (side - s[7]) * gains[4];

      m[0] += aMono * (shaped - m[0]);
      m[1] += aMono * (m[0] - m[1]);
      shaped -= m[1] * gains[8];

      const wetMid = mid * gains[5];
      const wetSide = shaped * gains[6];
      const L = l * (1 - gains[9]) + (wetMid + wetSide) * gains[9];
      const R = r * (1 - gains[9]) + (wetMid - wetSide) * gains[9];
      outL[i] = L;
      outR[i] = R;
    }

    this.oldGains = next;
    for (const state of [s, m]) {
      for (let k = 0; k < state.length; k++) if (Math.abs(state[k]) < 1e-20) state[k] = 0;
    }
    if (Math.abs(this.stereoizeLow) < 1e-20) this.stereoizeLow = 0;
  }
}

registerProcessor('imager-processor', gated(ImagerProcessor));
