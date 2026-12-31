/**
 * TidalFilter: resonant filter with four characters, drive and a cutoff LFO.
 *
 * Every filter is solved without a feedback delay (trapezoidal integrators), so it stays stable with the
 * cutoff anywhere up to 20 kHz and the resonance peak sits exactly on the cutoff.
 *
 * filterModel 0 = clean, state variable: filterType morphs low pass 0 > band pass 0.33 > high pass 0.66 > notch 1
 *             1 = ladder, 24 dB per octave low pass
 *             2 = gritty, 12 dB low pass that clips inside its resonance
 *             3 = smooth, 12 dB low pass with a mild resonance
 *
 * Resonance: as the peak grows the whole output comes down a little, so it sings instead of jumping out (not for the notch).
 *
 * Drive runs at twice the sample rate, so it does not fold back. Latency: 31 samples, with drive or without.
 *
 * Posts { type: 'lfo', cutoff } about 90 times a second while the LFO runs.
 * TidalFilterUI_V2.jsx draws the same maths: change both together.
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { BlockDelay, Oversampler } from '../oversampler.js';
import { finite, glide, secondsBefore, Selector, SweepClock, sweptHz } from '../motion.js';

const STEP = 16;

class Driver {
  os = new Oversampler(2);
  line = new BlockDelay(31);
  source = new Float32Array(128);
  out = new Float32Array(128);

  process(input, drive, change) {
    const { source, line, os, out } = this;
    for (let i = 0; i < input.length; i++) source[i] = finite(input[i]);
    const clean = this.clean = line.push(source);
    if (drive === 1 && !change) {
      for (let i = 0; i < input.length; i++) out[i] = clean[i];
      return;
    }
    const high = os.up(source);
    if (change) {
      for (let i = 0; i < high.length; i++) {
        const d = drive + change * i * 0.5;
        high[i] = fastTanh(high[i] * d) / Math.sqrt(d);
      }
    } else {
      const makeup = 1 / Math.sqrt(drive);
      for (let i = 0; i < high.length; i++) high[i] = fastTanh(high[i] * drive) * makeup;
    }
    os.down(out);
    if (drive >= 1.5 && change >= 0) return;
    for (let i = 0; i < input.length; i++) {
      const amount = Math.min(1, (drive + change * i - 1) * 2);
      out[i] = clean[i] + (out[i] - clean[i]) * amount;
    }
  }
}

class Filter {
  state = [new Float64Array(4), new Float64Array(4)];

  reset(model) {
    this.model = model;
    this.g = null;
    for (const s of this.state) s.fill(0);
  }

  render(drivers, output, start, g, controls, fading) {
    const { model } = this;
    const { resonance, type, wet, fade, sweep } = controls;
    let low = 1, band = 0, high = 0;
    if (model === 0) {
      if (type < 0.33) { band = type * 3; low = 1 - band; }
      else if (type < 0.66) { high = (type - 0.33) * 3; band = 1 - high; low = 0; }
      else { low = Math.min(1, (type - 0.66) * 3); high = 1; }
    }
    const damping = model === 2 ? 1.6 - 1.56 * resonance : model === 3 ? 1.6 - 1.2 * resonance : 1 - 0.9801 * resonance;
    const feedback = 3.9 * resonance;
    const calm = model === 1 ? 1 : Math.min(1, Math.cbrt(damping));
    // Crossfade the output taps directly, including the notch's different resonance trim.
    if (this.type !== type) {
      this.type = type;
      this.remaining = 0.012 * sampleRate;
    }
    const mix = this.remaining > STEP ? STEP / this.remaining : 1;
    if (this.remaining > 0) this.remaining -= STEP;
    const notch = high === 1 ? low : 0;
    if (this.g !== null && mix < 1) {
      low = this.low + (low - this.low) * mix;
      band = this.band + (band - this.band) * mix;
      high = this.high + (high - this.high) * mix;
      this.notch += (notch - this.notch) * mix;
    } else this.notch = notch;
    const level = wet * (calm + (1 - calm) * this.notch);
    const grit = 48000 / sampleRate;
    const fadeStep = 1 / (0.012 * sampleRate);
    if (this.g === null) {
      this.g = g;
      this.low = low;
      this.band = band;
      this.high = high;
      this.level = level;
      this.wet = wet;
    }
    const lowPass = low === 1 && high === 0 && this.low === 1 && this.high === 0;
    if (lowPass && !fading && model !== 1 && output.length === 2 && wet === 1 && this.wet === 1 && this.level === level) {
      this.plain(drivers, output, start, sweep ? this.g : g, g, damping, model === 2 ? grit : 0);
      this.g = g;
      this.band = band;
      return;
    }
    for (let i = start; i < start + STEP; i++) {
      const t = (i - start + 1) / STEP;
      const dry = 1 - this.wet - (wet - this.wet) * t;
      const gain = this.level + (level - this.level) * t;
      const f = sweep ? this.g + (g - this.g) * t : g;
      const a = f / (1 + f);
      const solve = 1 / (1 + feedback * a * a * a * a);
      for (let ch = 0; ch < output.length; ch++) {
        const { clean, out } = drivers[ch];
        const to = output[ch];
        const s = this.state[ch];
        const v = out[i];
        let y;
        if (model === 1) {
          const held = (((s[0] * a + s[1]) * a + s[2]) * a + s[3]) * (1 - a);
          y = fastTanh((v * (1 + feedback * 0.5) - feedback * held) * solve);
          for (let k = 0; k < 4; k++) {
            const d = (y - s[k]) * a;
            y = d + s[k];
            s[k] = y + d;
          }
        } else {
          const v1 = (s[0] + f * (v - s[1])) / (1 + f * (f + damping));
          const v2 = s[1] + f * v1;
          s[0] = 2 * v1 - s[0];
          s[1] = 2 * v2 - s[1];
          if (model === 2) s[0] += (fastTanh(s[0]) - s[0]) * grit;
          y = lowPass ? v2 : (this.low + (low - this.low) * t) * v2 + (this.band + (band - this.band) * t) * v1
            + (this.high + (high - this.high) * t) * (v - damping * v1 - v2);
        }
        const value = dry * clean[i] + gain * y;
        if (fading) to[i] += (value - to[i]) * Math.min(1, fade + (i - start) * fadeStep);
        else to[i] = value;
      }
    }
    this.g = g;
    this.low = low;
    this.band = band;
    this.high = high;
    this.level = level;
    this.wet = wet;
  }

  /** A low pass and nothing else, which is what it mostly is: the same sums, both sides at once. */
  plain([left, right], [outL, outR], start, from, g, damping, grit) {
    const [s, t] = this.state, { level } = this, inL = left.out, inR = right.out, change = g - from;
    let s0 = s[0], s1 = s[1], t0 = t[0], t1 = t[1];
    for (let i = start; i < start + STEP; i++) {
      const f = from + change * ((i - start + 1) / STEP);
      const under = 1 + f * (f + damping);
      const v1 = (s0 + f * (inL[i] - s1)) / under, w1 = (t0 + f * (inR[i] - t1)) / under;
      const v2 = s1 + f * v1, w2 = t1 + f * w1;
      s0 = 2 * v1 - s0;
      s1 = 2 * v2 - s1;
      t0 = 2 * w1 - t0;
      t1 = 2 * w2 - t1;
      if (grit) {
        s0 += (fastTanh(s0) - s0) * grit;
        t0 += (fastTanh(t0) - t0) * grit;
      }
      outL[i] = level * v2;
      outR[i] = level * w2;
    }
    s[0] = s0;
    s[1] = s1;
    t[0] = t0;
    t[1] = t1;
  }
}

class TidalFilterProcessor extends AudioWorkletProcessor {
  g = 0;
  gAt = null;
  static get parameterDescriptors() {
    return [
      { name: 'sweep', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'cutoff', defaultValue: 1000, minValue: 20, maxValue: 20000 },
      { name: 'resonance', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'filterType', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'drive', defaultValue: 1.0, minValue: 1, maxValue: 10 },
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'filterModel', defaultValue: 0, minValue: 0, maxValue: 3 },
      { name: 'lfoEnabled', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'lfoRate', defaultValue: 1.0, minValue: 0.1, maxValue: 20 },
      { name: 'lfoDepth', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'lfoShape', defaultValue: 0, minValue: 0, maxValue: 3 }, // sine, triangle, square, saw
      { name: 'lfoTempoSync', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'lfoNoteDivision', defaultValue: 3, minValue: 0, maxValue: 9 }, // beat division
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 400 }
    ];
  }

  constructor(options) {
    super();
    this.clock = new SweepClock(options);
    this.model = new Selector();
    this.shape = new Selector();
    this.enabled = new Selector();
    this.range = new Selector(1);
    this.drivers = [new Driver(), new Driver()];
    this.filter = new Filter();
    this.previous = new Filter();
    this.fade = 1;
    this.phase = 0;
    this.before = secondsBefore(options);
    this.sincePost = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'sync' && !data.then) this.clock.sync = data; // the clock follows the tempo by itself
      if (data.type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
    };
  }

  lfo(shape) {
    const p = this.phase;
    if (shape === 1) return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    if (shape === 2) return p < 0.5 ? 1 : -1;
    if (shape === 3) return 2 * p - 1;
    return Math.sin(2 * Math.PI * p);
  }

  process([input], [output], p) {
    const n = input[0].length;
    const model = this.model.read(p.filterModel);
    if (this.filter.model === undefined) this.filter.reset(model);
    if (model !== this.filter.model && this.fade === 1) {
      const next = this.previous;
      this.previous = this.filter;
      this.filter = next;
      next.reset(model);
      this.fade = 0;
    }
    const syncRate = this.clock.advance(n, p.bpm[0], p.lfoTempoSync, p.lfoNoteDivision);
    if (this.rate === undefined && p.lfoEnabled[0]) this.phase = (p.lfoRate[0] * this.before) % 1;
    if (syncRate) this.phase = this.clock.phase;
    const shape = this.shape.read(p.lfoShape);
    const enabled = this.enabled.read(p.lfoEnabled);
    const depth = enabled * p.lfoDepth[0];
    const wet = this.bypassed ? 0 : p.wet[0];
    this.sweep = this.range.read(p.sweep);
    this.cutoff ??= p.cutoff[0];
    this.resonance ??= p.resonance[0];
    this.type = p.filterType[0];
    this.depth ??= depth;
    this.wet ??= wet;
    this.rate ??= p.lfoRate[0];
    this.drive ??= p.drive[0];
    const change = (p.drive[0] - this.drive) * glide(n);
    for (let ch = 0; ch < output.length; ch++) {
      this.drivers[ch].process(input[ch] || input[0], this.drive, change / n);
    }
    this.drive += change;
    if (Math.abs(this.drive - p.drive[0]) < 1e-6) this.drive = p.drive[0];

    const ease = glide(STEP);
    const limit = 2 * STEP / (0.006 * sampleRate);
    let swept;
    for (let start = 0; start < n; start += STEP) {
      this.cutoff += (p.cutoff[0] - this.cutoff) * ease;
      this.resonance += (p.resonance[0] - this.resonance) * ease;
      this.wet += (wet - this.wet) * ease;
      this.depth += (depth - this.depth) * ease;
      this.rate += (p.lfoRate[0] - this.rate) * ease;
      if (enabled || syncRate) this.phase = (this.phase + (syncRate || this.rate) * STEP / sampleRate) % 1;
      const goal = enabled || this.depth ? this.lfo(shape) : 0;
      const last = this.wave ?? goal;
      this.wave = this.sweep ? Math.max(last - limit, Math.min(last + limit, goal)) : goal;
      swept = this.depth ? sweptHz(this.cutoff, this.wave * this.depth, this.sweep) : this.cutoff;
      if (swept !== this.gAt) {
        this.gAt = swept;
        this.g = Math.tan(Math.PI * Math.min(swept, sampleRate / 2.2) / sampleRate);
      }
      const { g } = this;
      if (this.fade < 1) this.previous.render(this.drivers, output, start, g, this, false);
      this.filter.render(this.drivers, output, start, g, this, this.fade < 1);
      this.fade = Math.min(1, this.fade + STEP / (0.012 * sampleRate));
    }
    if (enabled && (this.sincePost += n) >= 512) {
      this.sincePost = 0;
      this.port.postMessage({ type: 'lfo', cutoff: swept });
    }
    return true;
  }
}

registerProcessor('tidal-filter-processor', gated(TidalFilterProcessor, { sleeps: false }));
