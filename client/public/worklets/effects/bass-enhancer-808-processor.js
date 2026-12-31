/**
 * Subforge 808 (BassEnhancer808) Processor
 *
 * Every stage adds to the untouched full-band signal, so highs always pass:
 * - subBoost:   low shelf at 70 Hz, up to +9 dB
 * - punch:      transient emphasis on the low band
 * - saturation: warm drive on the low band
 * - texture:    upper harmonics of the bass, audible on small speakers
 * - taste:      stereo modulated ambience above the low end (bass stays mono-safe)
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { secondsBefore } from '../motion.js';

const CONTROLS = ['subBoost', 'saturation', 'punch', 'taste', 'texture', 'wet'];

class BassEnhancer808Processor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      // 1 its sweep goes on while the channel is silent. 0: as before 31.12.2026
      { name: 'steady', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'subBoost', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'saturation', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'punch', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'taste', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'texture', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();
    this.before = secondsBefore(options);
    this.sampleRate = globalThis.sampleRate || 48000;
    this.bypassed = false;
    this.lfoPhase = 0;
    this.start = new Float64Array(CONTROLS.length);
    this.end = new Float64Array(CONTROLS.length);
    this.delta = new Float64Array(CONTROLS.length);
    this.channels = [0, 1].map(() => ({
      shelf: new Float64Array(2),
      low: new Float64Array(2),
      harmonicHp: new Float64Array(2),
      harmonicLp: 0,
      tasteLow: 0,
      peak: 0, hold: 0, hit: 0, density: 0, average: 0,
      fast: 0,
      slow: 0,
      delay: new Float32Array(Math.ceil(this.sampleRate * 0.06)),
      pos: 0
    }));

    this.port.onmessage = (e) => {
      if (e.data.type === 'bypass') this.bypassed = Boolean(e.data.value);
    };
  }

  lowShelf(freq, gainDb) {
    const A = Math.pow(10, gainDb / 40);
    const w = 2 * Math.PI * freq / this.sampleRate;
    const cos = Math.cos(w);
    const k = 2 * Math.sqrt(A) * Math.sin(w) / 2 * Math.SQRT2;
    const a0 = (A + 1) + (A - 1) * cos + k;
    return [
      A * ((A + 1) - (A - 1) * cos + k) / a0,
      2 * A * ((A - 1) - (A + 1) * cos) / a0,
      A * ((A + 1) - (A - 1) * cos - k) / a0,
      -2 * ((A - 1) + (A + 1) * cos) / a0,
      ((A + 1) + (A - 1) * cos - k) / a0
    ];
  }

  onePole(freq) {
    return 1 - Math.exp(-2 * Math.PI * freq / this.sampleRate);
  }

  slept(seconds) {
    if (this.steady) this.lfoPhase = (this.lfoPhase + 2 * Math.PI * 0.6 * seconds) % (2 * Math.PI);
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    if (!input || !input.length || this.bypassed) {
      for (let ch = 0; ch < output.length; ch++) {
        const src = input?.[ch];
        if (!src) output[ch].fill(0);
        else for (let i = 0; i < src.length; i++) output[ch][i] = Number.isFinite(src[i]) ? src[i] : 0;
      }
      return true;
    }

    this.steady = (parameters.steady?.[0] ?? 1) >= 0.5;
    if (!this.ready) this.slept(this.before);
    const sr = this.sampleRate;
    const frames = input[0].length;
    const { start, delta, end } = this;
    const amount = 1 - Math.exp(-frames / (0.01 * sr));
    for (let k = 0; k < CONTROLS.length; k++) {
      const target = parameters[CONTROLS[k]][0];
      start[k] = this.ready ? end[k] : target;
      const diff = target - start[k];
      end[k] = Math.abs(diff) < 1e-7 ? target : start[k] + amount * diff;
      delta[k] = (end[k] - start[k]) / frames;
    }
    this.ready = true;
    const shelfStart = this.shelf || this.lowShelf(70, start[0] * 9);
    const shelfEnd = this.shelf = delta[0] ? this.lowShelf(70, end[0] * 9) : shelfStart;
    const aLow = this.onePole(180);
    const aHarmHp = this.onePole(160);
    const aHarmLp = this.onePole(3500);
    const aTaste = this.onePole(300);
    const release = Math.exp(-1 / (0.08 * sr));
    const smooth = this.onePole(60), lag = this.onePole(9);
    const attack = this.onePole(150), fall = this.onePole(12);
    const channels = Math.min(output.length, 2);
    const lfoInc = 2 * Math.PI * 0.6 / sr;

    for (let ch = 0; ch < channels; ch++) {
      const x = input[ch] || input[0];
      const y = output[ch];
      const st = this.channels[ch];
      const { shelf, low, harmonicHp, delay } = st;
      let phase = this.lfoPhase + ch * Math.PI * 0.5;
      let [b0, b1, b2, a1, a2] = shelfStart;
      for (let i = 0; i < frames; i++) {
        const dry = Number.isFinite(x[i]) ? x[i] : 0;
        const sub = start[0] + delta[0] * i;
        const saturation = start[1] + delta[1] * i;
        const punch = start[2] + delta[2] * i;
        const taste = start[3] + delta[3] * i;
        const texture = start[4] + delta[4] * i;
        const wet = start[5] + delta[5] * i;
        const trim = 1 / (1 + sub * 0.35 + saturation * 0.15);
        if (delta[0]) {
          const t = i / frames;
          b0 = shelfStart[0] + t * (shelfEnd[0] - shelfStart[0]);
          b1 = shelfStart[1] + t * (shelfEnd[1] - shelfStart[1]);
          b2 = shelfStart[2] + t * (shelfEnd[2] - shelfStart[2]);
          a1 = shelfStart[3] + t * (shelfEnd[3] - shelfStart[3]);
          a2 = shelfStart[4] + t * (shelfEnd[4] - shelfStart[4]);
        }
        const boosted = b0 * dry + shelf[0];
        shelf[0] = b1 * dry - a1 * boosted + shelf[1];
        shelf[1] = b2 * dry - a2 * boosted;
        low[0] += aLow * (boosted - low[0]);
        low[1] += aLow * (low[0] - low[1]);
        const bass = low[1];

        // A peak holds across zero crossings. Compare its rise with a slower copy.
        if (Math.abs(bass) >= st.peak) {
          st.peak = Math.abs(bass);
          st.hold = 0.012 * sr;
        } else if (st.hold > 0) st.hold--;
        else st.peak *= release;
        st.fast += smooth * (st.peak - st.fast);
        st.slow += lag * (st.fast - st.slow);
        const ratio = st.fast / Math.max(0.0001, st.slow);
        const hit = Math.min(1, Math.max(0, (ratio - 1.25) / 0.45));
        st.hit += (hit > st.hit ? attack : fall) * (hit - st.hit);
        const punched = bass * st.hit * punch * 0.7;

        const drive = 1 + saturation * (1 + saturation * 4);
        const warm = (fastTanh(bass * drive) * (1 / drive + 0.15) - bass) * saturation;

        // Equal weights on T2 and T4 cancel their constants, so a stopped note leaves no envelope tail.
        const u = bass / Math.max(st.peak, 1e-12);
        const q = u * u;
        const even = u * (8 * q - 6);
        const odd = (3 - 4 * q) + 0.55 * (16 * q * q - 20 * q + 5);
        // Beating notes have less sustained energy per peak. Back off before adding sum and difference tones.
        st.density += lag * (q - st.density);
        st.average += lag * (st.density - st.average);
        const tone = Math.min(1, Math.max(0, (st.average - 0.32) * 10), st.peak * 3000);
        const shaped = bass * tone * (-0.12 * even + 0.27 * odd);
        harmonicHp[0] += aHarmHp * (shaped - harmonicHp[0]);
        const hp1 = shaped - harmonicHp[0];
        harmonicHp[1] += aHarmHp * (hp1 - harmonicHp[1]);
        st.harmonicLp += aHarmLp * (hp1 - harmonicHp[1] - st.harmonicLp);
        const harmonics = st.harmonicLp * texture;

        // Modulated ambience, low end excluded
        st.tasteLow += aTaste * (dry - st.tasteLow);
        const air = dry - st.tasteLow + harmonics;
        const mod = Math.sin(phase);
        phase += lfoInc;
        const d1 = this.readDelay(delay, st.pos, (0.014 + 0.003 * mod) * sr);
        const d2 = this.readDelay(delay, st.pos, (0.037 + ch * 0.006 - 0.003 * mod) * sr);
        delay[st.pos] = air + d2 * 0.35;
        if (++st.pos >= delay.length) st.pos = 0;
        const space = (d1 * 0.6 + d2 * 0.4) * taste * 0.6;

        const processed = boosted + space + (warm + harmonics + punched) * trim + bass * (trim - 1);
        y[i] = dry * (1 - wet) + processed * wet;
      }

      for (const state of [shelf, low, harmonicHp]) {
        for (let k = 0; k < 2; k++) if (Math.abs(state[k]) < 1e-20) state[k] = 0;
      }
      for (const key of ['harmonicLp', 'tasteLow', 'peak', 'hit', 'density', 'average', 'fast', 'slow']) {
        if (Math.abs(st[key]) < 1e-20) st[key] = 0;
      }
    }

    this.lfoPhase = (this.lfoPhase + lfoInc * frames) % (2 * Math.PI);
    return true;
  }

  readDelay(buffer, pos, samples) {
    let read = pos - samples;
    if (read < 0) read += buffer.length;
    const i0 = read | 0;
    const frac = read - i0;
    const i1 = i0 + 1 < buffer.length ? i0 + 1 : 0;
    return buffer[i0] + (buffer[i1] - buffer[i0]) * frac;
  }
}

registerProcessor('bass-enhancer-808-processor', gated(BassEnhancer808Processor));
