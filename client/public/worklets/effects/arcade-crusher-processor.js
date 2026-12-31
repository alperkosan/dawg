/**
 * ArcadeCrusher Processor
 * Bit crusher: holds samples, drives, rounds to few bits, then the small speaker (low and high cut, 12 dB per octave).
 */
import { gated } from '../idle-gate.js';
import { crusherDrive, crushSample, finite, glide, holdSamples, secondsBefore, Selector } from '../motion.js';

// Butterworth, 12 dB/octave. Fade through bypass independently of cutoff movement.
class Cut {
  z1 = 0;
  z2 = 0;

  filter(x, hz, keepLow) {
    const on = keepLow ? hz < 19900 : hz > 20.5;
    this.mix ??= Number(on);
    if (!on && !this.mix) return;
    const target = Math.tan(Math.PI * Math.min(hz, sampleRate / 2.2) / sampleRate);
    this.g ??= target;
    const step = (target - this.g) * glide(x.length) / x.length;
    const fade = (on ? 1 : -1) / (0.012 * sampleRate);
    let { z1, z2, g, mix } = this;
    if (on && keepLow && mix === 1 && !step) {
      const under = 1 + g * (g + Math.SQRT2);
      for (let i = 0; i < x.length; i++) {
        const v1 = (z1 + g * (x[i] - z2)) / under;
        const v2 = z2 + g * v1;
        z1 = 2 * v1 - z1;
        z2 = 2 * v2 - z2;
        x[i] += v2 - x[i];
      }
      this.z1 = z1;
      this.z2 = z2;
      return;
    }
    for (let i = 0; i < x.length; i++) {
      g += step;
      mix = Math.min(1, Math.max(0, mix + fade));
      const v1 = (z1 + g * (x[i] - z2)) / (1 + g * (g + Math.SQRT2));
      const v2 = z2 + g * v1;
      z1 = 2 * v1 - z1;
      z2 = 2 * v2 - z2;
      x[i] += mix * (keepLow ? v2 - x[i] : -Math.SQRT2 * v1 - v2);
    }
    this.mix = mix;
    this.g = mix ? g : null;
    this.z1 = mix ? z1 : 0;
    this.z2 = mix ? z2 : 0;
  }
}

class ArcadeCrusherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      // 1 the steps go on counting while the channel is silent. 0: as before 31.12.2026
      { name: 'steady', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'level', defaultValue: 1, minValue: 0, maxValue: 1 },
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
    this.before = secondsBefore(options);
    this.level = new Selector(1);
    this.bits = new Selector(8);
    this.channels = [0, 1].map(() => ({
      held: 0, count: 0, low: new Cut(), high: new Cut()
    }));
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
    };
  }

  slept(seconds) {
    if (this.steady) for (const s of this.channels) s.count = (s.count + Math.round(seconds * sampleRate)) % this.hold;
  }

  process([input], [output], p) {
    this.steady = (p.steady?.[0] ?? 1) >= 0.5;
    const n = input[0].length;
    const level = this.level.read(p.level);
    const scale = 2 ** (this.bits.read(p.bitDepth) - 1);
    const hold = holdSamples(p.sampleRateReduction[0], sampleRate, level);
    const drive = crusherDrive(p.crush[0], scale, level);
    this.scale ??= scale;
    if (this.scale !== scale) {
      this.previous = this.scale;
      this.scale = scale;
      this.fade = 0;
    }
    const fadeStep = 1 / (0.012 * sampleRate);
    const gain = drive > 1 ? 0.25 / Math.tanh(0.25 * drive) : 1;
    const wet = this.bypassed ? 0 : p.wet[0];
    const ease = glide(n);
    this.fade ??= 1;
    this.drive ??= drive;
    this.shaped ??= Number(drive > 1);
    this.gain ??= gain;
    if (this.hold === undefined) {
      this.hold = hold;
      this.slept(this.before);
    }
    this.wet ??= wet;

    for (let ch = 0; ch < output.length; ch++) {
      const from = input[ch] || input[0];
      const to = output[ch];
      const s = this.channels[ch];
      const still = level && drive > 1 && this.shaped === 1 && this.fade === 1 && this.hold === hold && this.drive === drive && this.gain === gain;
      if (still) {
        let { count, held } = s;
        for (let i = 0; i < n; i++) {
          if (++count >= hold) {
            count -= hold;
            held = crushSample(finite(from[i]), scale, drive, gain, level);
          }
          to[i] = held;
        }
        s.count = count;
        s.held = held;
      } else for (let i = 0; i < n; i++) {
        const t = (i + 1) * ease / n;
        const period = this.hold + (hold - this.hold) * t;
        if (++s.count >= period) {
          s.count -= period;
          const push = this.drive + (drive - this.drive) * t;
          const makeup = this.gain + (gain - this.gain) * t;
          const x = finite(from[i]);
          const shaped = this.shaped + (Number(drive > 1) - this.shaped) * t;
          let value = crushSample(x, scale, push, makeup, level);
          if (shaped < 1) {
            const clean = crushSample(x, scale, 1, 1, level);
            value = clean + shaped * (value - clean);
          }
          if (this.fade < 1) {
            const old = crushSample(x, this.previous, push, makeup, level);
            value += (old - value) * Math.max(0, 1 - this.fade - i * fadeStep);
          }
          s.held = value;
        }
        to[i] = s.held;
      }
      s.low.filter(to, p.lowCut[0], false);
      s.high.filter(to, p.highCut[0], true);
      if (wet < 1 || this.wet < 1) {
        for (let i = 0; i < n; i++) {
          const x = finite(from[i]);
          to[i] = x + (to[i] - x) * (this.wet + (wet - this.wet) * (i + 1) * ease / n);
        }
      }
    }
    this.fade = Math.min(1, this.fade + n * fadeStep);
    this.shaped += (Number(drive > 1) - this.shaped) * ease;
    this.drive += (drive - this.drive) * ease;
    this.gain += (gain - this.gain) * ease;
    this.wet += (wet - this.wet) * ease;
    this.hold += (hold - this.hold) * ease;
    return true;
  }
}

registerProcessor('arcade-crusher-processor', gated(ArcadeCrusherProcessor));
