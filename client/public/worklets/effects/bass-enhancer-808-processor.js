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

class BassEnhancer808Processor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'subBoost', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'saturation', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'punch', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'taste', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'texture', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1 }
    ];
  }

  constructor() {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.bypassed = false;
    this.lfoPhase = 0;
    this.channels = [0, 1].map(() => ({
      shelf: new Float64Array(2),
      low: new Float64Array(2),
      harmonicHp: new Float64Array(2),
      harmonicLp: 0,
      tasteLow: 0,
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

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    if (!input || !input.length || this.bypassed) {
      for (let ch = 0; ch < output.length; ch++) {
        if (input && input[ch]) output[ch].set(input[ch]);
        else output[ch].fill(0);
      }
      return true;
    }

    const sr = this.sampleRate;
    const subBoost = parameters.subBoost[0];
    const saturation = parameters.saturation[0];
    const punch = parameters.punch[0];
    const taste = parameters.taste[0];
    const texture = parameters.texture[0];
    const wet = parameters.wet[0];

    const [b0, b1, b2, a1, a2] = this.lowShelf(70, subBoost * 9);
    const aLow = this.onePole(180);
    const aHarmHp = this.onePole(160);
    const aHarmLp = this.onePole(3500);
    const aTaste = this.onePole(300);
    const aFast = this.onePole(120);
    const aSlow = this.onePole(8);
    const satDrive = 1 + saturation * 5;
    const texDrive = 2 + texture * 8;
    // Trim so the default setting stays close to the input level
    const trim = 1 / (1 + subBoost * 0.35 + saturation * 0.15 + punch * 0.1);

    const frames = input[0].length;
    const channels = Math.min(output.length, 2);
    const lfoInc = 2 * Math.PI * 0.6 / sr;

    for (let ch = 0; ch < channels; ch++) {
      const x = input[ch] || input[0];
      const y = output[ch];
      const st = this.channels[ch];
      const { shelf, low, harmonicHp, delay } = st;
      let phase = this.lfoPhase + ch * Math.PI * 0.5;

      for (let i = 0; i < frames; i++) {
        const dry = x[i];

        // Sub shelf
        const boosted = b0 * dry + shelf[0];
        shelf[0] = b1 * dry - a1 * boosted + shelf[1];
        shelf[1] = b2 * dry - a2 * boosted;

        low[0] += aLow * (boosted - low[0]);
        low[1] += aLow * (low[0] - low[1]);
        const bass = low[1];

        // Transient emphasis: how far the fast envelope runs ahead of the slow one
        const level = bass < 0 ? -bass : bass;
        st.fast += aFast * (level - st.fast);
        st.slow += aSlow * (level - st.slow);
        let hit = st.fast > st.slow ? (st.fast - st.slow) / (st.fast + 1e-4) : 0;
        if (hit > 1) hit = 1;
        const punched = bass * hit * punch * 1.2;

        // Warmth: difference between driven and clean bass
        const warm = (fastTanh(bass * satDrive) / satDrive - bass) * saturation
          + fastTanh(bass * satDrive) * saturation * 0.15;

        // Harmonics from an asymmetric shaper, with the original bass filtered out
        const shaped = fastTanh(bass * texDrive + 0.25) - 0.244919;
        harmonicHp[0] += aHarmHp * (shaped - harmonicHp[0]);
        const hp1 = shaped - harmonicHp[0];
        harmonicHp[1] += aHarmHp * (hp1 - harmonicHp[1]);
        st.harmonicLp += aHarmLp * (hp1 - harmonicHp[1] - st.harmonicLp);
        const harmonics = st.harmonicLp * texture * 0.3;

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

        const processed = (boosted + punched + warm + harmonics + space) * trim;
        y[i] = dry * (1 - wet) + processed * wet;
      }

      for (const state of [shelf, low, harmonicHp]) {
        for (let k = 0; k < 2; k++) if (Math.abs(state[k]) < 1e-20) state[k] = 0;
      }
      for (const key of ['harmonicLp', 'tasteLow', 'fast', 'slow']) {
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
