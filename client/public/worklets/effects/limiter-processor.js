/**
 * LIMITER PROCESSOR v2.0 - Professional Mastering-Grade
 *
 * Transparent peak limiting with advanced ISP detection
 * Inspired by FabFilter Pro-L 2, Waves L2, iZotope Ozone Maximizer
 *
 * Features:
 * - True Peak detection (inter-sample peak limiting)
 * - Lookahead buffer (artifact-free limiting)
 * - Brick wall / Soft knee
 * - Stereo linking (0-100%)
 * - Auto-gain compensation
 * - Multiple mode profiles (Transparent, Punchy, Aggressive, Modern, Vintage)
 * - Low latency (<10ms)
 * - Ultra-low distortion
 *
 * NEW IN v2.0:
 * Polyphase true peak detection across render blocks
 * ✅ TPDF Dither for mastering (16/24-bit)
 * ✅ Output trim control (-12 to +12dB)
 * ✅ Improved transient preservation algorithm
 */
import { Lookahead } from '../lookahead.js';
import { gated } from '../idle-gate.js';
import { TruePeak, PEAK_DELAY, PeakHold, peakLookahead } from '../true-peak.js';

class Average {
  constructor(size) {
    this.values = new Float64Array(size);
    this.reset();
  }

  reset() {
    this.values.fill(1);
    this.sum = this.total = this.index = 0;
  }

  push(gain) {
    const n = this.values.length;
    this.sum += gain - this.values[this.index];
    this.values[this.index] = gain;
    this.total += gain;
    if (++this.index === n) {
      this.index = 0;
      this.sum = this.total - n; // rebase each turn to bound drift
      this.total = 0;
    }
    return 1 + this.sum / n;
  }
}

class Ceiling {
  constructor(rate, capacity) {
    this.detector = new TruePeak();
    this.span = peakLookahead(rate) - PEAK_DELAY;
    this.width = Math.ceil(rate * 0.00105);
    this.step = 1 / this.span;
    this.pending = new Float64Array(this.span);
    this.hold = new PeakHold(capacity);
    this.slope = new PeakHold(this.span + 1);
    this.ramp = new Average(this.width);
    this.shape = new Average(this.width);
    this.caps = new Float64Array(capacity);
    this.reset();
  }

  reset() {
    this.detector.reset();
    this.hold.reset();
    this.slope.reset();
    this.ramp.reset();
    this.shape.reset();
    this.last = this.gainNow = this.previous = 1;
    this.caps.fill(1);
    this.pending.fill(1);
  }

  gain(needed, shaped, delay, pos, frame) {
    // Hold through the peak, leaving four samples either side for reconstruction.
    // Small changes use a shorter average to avoid dulling drum attacks.
    const lead = 4;
    const now = this.slope.time;
    this.pending[now % this.span] = needed;
    const target = this.pending[(now + this.width + lead) % this.span];
    const smooth = this.ramp.push(this.hold.push(target, this.width + 2 * lead + 1));

    // Large changes need the full 1.5 ms. At distance d the gain must already
    // be <= needed + d / span. Store the intercepts of those parallel ramps.
    const next = this.slope.push(Math.max(lead, needed * this.span) + now, this.span - lead + 1);
    const limit = (next - now + this.span - lead) / this.span;
    this.last = Math.min(this.last + this.step, limit, Math.max(this.last - this.step, smooth));

    // Store each cap alongside its audio. Both taps must be safe during a fade.
    let at = pos - PEAK_DELAY - this.span;
    if (at < 0) at += this.caps.length;
    this.caps[at] = this.last;
    at = pos - delay.delay;
    if (at < 0) at += this.caps.length;
    const musical = this.shape.push(shaped);
    if (frame < delay.remaining) {
      if (delay.remaining === delay.fade && frame === 0) this.previous = this.gainNow;
      let old = pos - delay.previous;
      if (old < 0) old += this.caps.length;
      this.previous = this.follow(this.previous, musical, this.caps[old]);
    }
    this.gainNow = this.follow(this.gainNow, musical, this.caps[at]);
    return this.gainNow;
  }

  follow(gain, target, cap) {
    return Math.min(cap, gain + this.step, Math.max(gain - this.step, target));
  }
}

const COLUMN = 1024;

class LimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'gain', defaultValue: 0, minValue: -12, maxValue: 18 }, // dB into the ceiling: this is what makes it loud
      { name: 'ceiling', defaultValue: -1, minValue: -10, maxValue: 0 },
      { name: 'release', defaultValue: 100, minValue: 10, maxValue: 1000 },
      // ms the gain stays down before it lets go. Without it the gain follows every half wave of a bass and
      // distorts it. 0 is how the limiter was before: projects that do not name it keep their sound
      { name: 'hold', defaultValue: 0, minValue: 0, maxValue: 50 },
      { name: 'attack', defaultValue: 0.1, minValue: 0.01, maxValue: 10 },
      { name: 'lookahead', defaultValue: 5, minValue: 0, maxValue: 10 },
      { name: 'knee', defaultValue: 0.2, minValue: 0, maxValue: 1 }, // 0=brick, 1=soft
      { name: 'stereoLink', defaultValue: 100, minValue: 0, maxValue: 100 },
      { name: 'autoGain', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'mode', defaultValue: 0, minValue: 0, maxValue: 4 }, // 0-4: mode profiles
      { name: 'truePeak', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'oversample', defaultValue: 4, minValue: 1, maxValue: 8 }, // 1, 2, 4, 8
      // 🎯 NEW v2.0: Advanced mastering controls
      { name: 'dither', defaultValue: 0, minValue: 0, maxValue: 2 }, // 0=Off, 1=16bit, 2=24bit
      { name: 'outputTrim', defaultValue: 0, minValue: -12, maxValue: 12 }, // Output trim in dB
      { name: 'transientPreserve', defaultValue: 0, minValue: 0, maxValue: 1 } // Transient sensitivity
    ];
  }

  constructor(options) {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.effectType = options?.processorOptions?.effectType || 'Limiter';
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;
    this.truePeak = false;

    // Lookahead buffer (max 10ms)
    this.lookahead = new Lookahead(this.sampleRate);
    this.left = new Ceiling(this.sampleRate, this.lookahead.size);
    this.right = new Ceiling(this.sampleRate, this.lookahead.size);
    this.lookaheadBuffer = {
      left: new Float32Array(this.lookahead.size),
      right: new Float32Array(this.lookahead.size),
      writeIndex: 0
    };

    // Envelope follower state (per channel)
    this.envelope = {
      left: 1.0,   // Current gain reduction (1.0 = no reduction)
      right: 1.0,
      peak: 0.0,   // Peak detector
      waitLeft: 0, // Samples left of the hold
      waitRight: 0
    };

    // Gain reduction history for metering
    this.grHistory = {
      peak: 0.0,
      average: 0.0,
      samples: []
    };

    // LUFS (Loudness Units relative to Full Scale) calculation
    // Zero-allocation fixed-size ring buffers + precomputed stereo K-weighting coefficients
    const rmsWindowSize = Math.max(128, Math.floor(this.sampleRate * 0.4)); // 400ms window
    // ITU-R BS.1770 K-weighting: high shelf, then high-pass
    const shelfK = Math.tan(Math.PI * 1681.974450955533 / this.sampleRate);
    const shelfQ = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20);
    const Vb = Math.pow(Vh, 0.4996667741545416);
    const shelfA0 = 1 + shelfK / shelfQ + shelfK * shelfK;
    const hpK = Math.tan(Math.PI * 38.13547087602444 / this.sampleRate);
    const hpQ = 0.5003270373238773;
    const hpA0 = 1 + hpK / hpQ + hpK * hpK;
    this.kCoeffs = {
      b0: (Vh + Vb * shelfK / shelfQ + shelfK * shelfK) / shelfA0,
      b1: 2 * (shelfK * shelfK - Vh) / shelfA0,
      b2: (Vh - Vb * shelfK / shelfQ + shelfK * shelfK) / shelfA0,
      a1: 2 * (shelfK * shelfK - 1) / shelfA0,
      a2: (1 - shelfK / shelfQ + shelfK * shelfK) / shelfA0,
      ha1: 2 * (hpK * hpK - 1) / hpA0,
      ha2: (1 - hpK / hpQ + hpK * hpK) / hpA0
    };
    this.kState = [new Float64Array(4), new Float64Array(4)]; // two transposed biquads per channel

    this.lufsState = {
      // Fixed-size O(1) ring buffer for 400ms momentary RMS
      rmsRing: new Float32Array(rmsWindowSize),
      rmsIndex: 0,
      rmsCount: 0,
      rmsSum: 0,
      rmsWindowSize,
      // Fixed-size LRA ring buffer sampled at metering rate (~15Hz -> 10s window = 150 entries)
      peak: -144,
      lra: 0,
      lraRing: new Float32Array(150),
      lraScratch: new Float32Array(150),
      lraIndex: 0,
      lraCount: 0
    };

    // Level history for the window
    this.column = { before: 0, after: 0, count: 0 };
    this.columns = new Float64Array(64);
    this.columnCount = 0;
    this.columnBatches = Array.from({ length: 33 }, (_, n) => new Array(2 * n).fill(0));
    this.meter = { type: 'metering', data: {
      grPeak: 0, grAverage: 0, envelopeLeft: 0, envelopeRight: 0, inputDb: 0, outputDb: 0,
      truePeakInDb: 0, truePeakOutDb: 0, lufs: 0, lra: 0, peak: 0, outPeakDb: 0, columns: this.columnBatches[0]
    } };
    this.outPeak = 0;

    // The clean song for a window that compares: `share` of it is heard, turned by `level`; `trim` turns both. See _compare
    this.clean = null;

    // Pre-allocated scratch buffers for mono-output fallback (zero per-block allocation)
    this._scratchRight = new Float32Array(128);

    // Metering interval (~15fps in 128-sample blocks)
    this.meteringIntervalBlocks = Math.max(1, Math.round(this.sampleRate / (128 * 15)));
    this.meteringCounter = 0;

    // Mode profiles (professional settings)
    this.modeProfiles = {
      0: { // TRANSPARENT - Pristine mastering
        attackMs: 0.1,
        releaseMs: 500,
        releaseScale: 1,
        knee: 0.3,
        lookaheadMs: 10,
        character: 'Transparent, no coloration'
      },
      1: { // PUNCHY - Drum-friendly
        attackMs: 1.0,
        releaseMs: 100,
        releaseScale: 0.7,
        knee: 0.0,
        lookaheadMs: 5,
        transientPreserve: 0.8,
        character: 'Fast, preserves punch'
      },
      2: { // AGGRESSIVE - Maximum loudness
        attackMs: 0.01,
        releaseMs: 50,
        releaseScale: 0.4,
        knee: 0.0,
        lookaheadMs: 2,
        character: 'Maximum loudness, fast recovery'
      },
      3: { // MODERN - Streaming optimized
        attackMs: 0.5,
        releaseMs: 200,
        releaseScale: 1.3,
        knee: 0.3,
        lookaheadMs: 8,
        truePeakTarget: -1.0,
        character: 'Streaming-ready, -1dB TP'
      },
      4: { // VINTAGE - Analog-style
        attackMs: 5.0,
        releaseMs: 300,
        releaseScale: 1.8,
        knee: 0.5,
        lookaheadMs: 0,
        saturation: 0.15,
        character: 'Analog-style soft limiting'
      }
    };

    // Oversampling state (simplified for performance)
    this.oversampleState = {
      enabled: false,
      factor: 1,
      upBuffer: new Float32Array(128 * 8), // Max 8x oversample
      downBuffer: new Float32Array(128 * 8)
    };

    // 🎯 NEW v2.0: TPDF Dither state (Triangular Probability Density Function)
    this.ditherState = {
      prev: [0, 0], // Previous random values for TPDF (per channel)
      seed: options?.processorOptions?.renderSeed ?? Math.floor(Math.random() * 0xFFFFFF)
    };

    // 🎯 NEW v2.0: Transient detection state
    this.transientDetector = {
      prevSample: [0, 0], // Previous sample for derivative calculation
      transientGain: [1, 1] // Transient boost amount
    };

    this.port.onmessage = (e) => {
      if (e.data.type === 'updateSettings') {
        Object.assign(this.settings, e.data.data);
      } else if (e.data.type === 'bypass') {
        this.bypassed = e.data.value;
      } else if (e.data.type === 'before') {
        // Only for the ears: nothing of it is a setting, and a render never hears of it
        const { on = false, gain = 0, trim = 0 } = e.data;
        this.clean ||= { share: 0, level: this.dbToLinear(gain), trim: 1 };
        Object.assign(this.clean, { to: on ? 1 : 0, levelTo: this.dbToLinear(gain), trimTo: this.dbToLinear(trim) });
      } else if (e.data.type === 'flush' || e.data.type === 'reset') {
        // Reset all buffers
        this.lookahead.reset();
        this.left.reset();
        this.right.reset();
        if (this.truePeak) {
          this.transientDetector.prevSample.fill(0);
          this.transientDetector.transientGain.fill(1);
        }
        this.lookaheadBuffer.left.fill(0);
        this.lookaheadBuffer.right.fill(0);
        this.envelope.left = 1.0;
        this.envelope.right = 1.0;
        this.envelope.waitLeft = this.envelope.waitRight = 0;
        const ls = this.lufsState;
        this.kState[0].fill(0);
        this.kState[1].fill(0);
        ls.rmsRing.fill(0);
        ls.rmsIndex = 0;
        ls.rmsCount = 0;
        ls.rmsSum = 0;
        ls.lraRing.fill(0);
        ls.lraIndex = 0;
        ls.lraCount = 0;
        ls.peak = -144;
      }
    };
  }

  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }

  // dB to linear conversion
  dbToLinear(db) {
    return Math.pow(10, db / 20);
  }

  // Linear to dB conversion
  linearToDb(linear) {
    return 20 * Math.log10(Math.max(linear, 0.00001));
  }

  /** Blends the clean song in, 15 ms from one to the other. `gain`: what the input was turned up by. */
  _compare(wet, delayed, gain, c) {
    return (wet + (delayed / gain * c.level - wet) * c.share) * c.trim;
  }

  kWeight(x, z) {
    const c = this.kCoeffs;
    const y = c.b0 * x + z[0];
    z[0] = c.b1 * x - c.a1 * y + z[1];
    z[1] = c.b2 * x - c.a2 * y;
    const out = y + z[2];
    z[2] = -2 * y - c.ha1 * out + z[3];
    z[3] = y - c.ha2 * out;
    return out;
  }

  // Calculate LRA (Loudness Range) using pre-allocated scratch buffer (O(150 log 150) at 15Hz)
  calculateLRA() {
    const state = this.lufsState;
    const count = state.lraCount;
    if (count < 10) return 0;

    const scratch = state.lraScratch;
    const ring = state.lraRing;
    for (let i = 0; i < count; i++) {
      scratch[i] = ring[i];
    }
    scratch.fill(Infinity, count);
    scratch.sort();
    const p10 = scratch[Math.floor(count * 0.1)];
    const p95 = scratch[Math.floor(count * 0.95)];

    return Math.max(0, p95 - p10);
  }

  // 🎯 NEW v2.0: TPDF Dither (Triangular Probability Density Function)
  // Professional mastering-grade dither for preventing quantization distortion
  applyDither(sample, channel, bitDepth) {
    if (bitDepth === 0) return sample; // Dither off

    // Determine quantization step size
    const bitsPerSample = bitDepth === 1 ? 16 : 24;
    const quantStep = 1.0 / Math.pow(2, bitsPerSample - 1);

    // Generate TPDF noise: uniform[0,1] + uniform[0,1] - 1 = triangular[-1,1]
    // Using Linear Congruential Generator for deterministic noise
    this.ditherState.seed = (this.ditherState.seed * 1664525 + 1013904223) & 0xFFFFFF;
    const r1 = (this.ditherState.seed / 0xFFFFFF);
    this.ditherState.seed = (this.ditherState.seed * 1664525 + 1013904223) & 0xFFFFFF;
    const r2 = (this.ditherState.seed / 0xFFFFFF);

    const tpdf = (r1 + r2 - 1.0) * quantStep;

    // Apply dither and quantize
    const dithered = sample + tpdf;
    const quantized = Math.round(dithered / quantStep) * quantStep;

    return quantized;
  }

  // 🎯 NEW v2.0: Transient Preservation
  // Detects transients and temporarily reduces limiting to preserve punch
  detectTransient(sample, channel, preserveAmount, releaseCoeff) {
    if (preserveAmount <= 0) return 1.0; // Disabled

    const prev = this.transientDetector.prevSample[channel];
    const derivative = Math.abs(sample - prev);
    this.transientDetector.prevSample[channel] = sample;

    // Transient threshold (higher derivative = transient)
    const transientThreshold = 0.1;
    const isTransient = derivative > transientThreshold;

    // Smooth transient gain (fast attack, slow decay)
    const attackCoeff = 0.01; // Very fast attack for transients

    if (isTransient) {
      // Boost gain during transient (reduce limiting)
      const targetGain = 1.0 + preserveAmount * 0.5; // Up to 50% gain boost
      this.transientDetector.transientGain[channel] =
        attackCoeff * targetGain + (1 - attackCoeff) * this.transientDetector.transientGain[channel];
    } else {
      // Decay back to unity
      this.transientDetector.transientGain[channel] =
        releaseCoeff * this.transientDetector.transientGain[channel] + (1 - releaseCoeff) * 1.0;
    }

    return this.transientDetector.transientGain[channel];
  }

  // Soft knee calculation
  applySoftKnee(inputDb, ceilingDb, kneeAmount) {
    if (kneeAmount <= 0) {
      return inputDb <= ceilingDb ? 0 : inputDb - ceilingDb;
    }

    const kneeWidth = 6.0 * kneeAmount; // 0-6dB knee width
    const kneeStart = ceilingDb - kneeWidth / 2;
    const kneeEnd = ceilingDb + kneeWidth / 2;

    if (inputDb < kneeStart) {
      return 0; // No reduction
    } else if (inputDb > kneeEnd) {
      return inputDb - ceilingDb; // Full reduction
    } else {
      // Soft knee curve (quadratic)
      const x = (inputDb - kneeStart) / kneeWidth;
      const reduction = x * x * kneeWidth / 2;
      return reduction;
    }
  }

  // Gain computer with fast linear bypass below knee threshold (avoids Math.log10/pow on quiet samples)
  computeGain(inputLevel, ceilingDb, kneeStartLinear, knee) {
    if (inputLevel <= kneeStartLinear) {
      return 1.0;
    }
    const inputDb = this.linearToDb(inputLevel);
    const reductionDb = this.applySoftKnee(inputDb, ceilingDb, knee);
    if (reductionDb <= 0) return 1.0;
    return this.dbToLinear(-reductionDb);
  }

  // Envelope follower (attack/release smoothing)
  updateEnvelope(targetGain, currentGain, attackCoeff, releaseCoeff) {
    if (targetGain < currentGain) {
      // Attack (gain reduction increasing)
      return targetGain + (currentGain - targetGain) * attackCoeff;
    } else {
      // Release (gain reduction decreasing)
      return targetGain + (currentGain - targetGain) * releaseCoeff;
    }
  }

  // Process limiter directly into output buffers (zero per-block or per-sample allocations)
  processLimiter(inputLeft, inputRight, outputLeft, outputRight, parameters) {
    const ceiling = this.getParam(parameters.ceiling, 0) ?? -0.1;
    const gain = this.dbToLinear(this.getParam(parameters.gain, 0) ?? 0);
    const release = this.getParam(parameters.release, 0) ?? 100;
    const attack = this.getParam(parameters.attack, 0) ?? 0.1;
    const hold = Math.round((this.getParam(parameters.hold, 0) ?? 0) * this.sampleRate / 1000);
    const lookahead = this.getParam(parameters.lookahead, 0) ?? 5;
    const knee = this.getParam(parameters.knee, 0) ?? 0;
    const stereoLink = this.getParam(parameters.stereoLink, 0) ?? 100;
    const autoGain = this.getParam(parameters.autoGain, 0) >= 0.5;
    const mode = Math.floor(this.getParam(parameters.mode, 0) || 0);
    const truePeak = this.getParam(parameters.truePeak, 0) >= 0.5;
    if (truePeak && !this.truePeak) {
      this.left.reset();
      this.right.reset();
    }
    this.truePeak = truePeak;
    const dither = Math.floor(this.getParam(parameters.dither, 0) || 0);
    const outputTrim = this.getParam(parameters.outputTrim, 0) || 0;
    const modeProfile = this.modeProfiles[mode] || this.modeProfiles[0];
    const transientPreserve = Math.max(this.getParam(parameters.transientPreserve, 0) || 0, modeProfile.transientPreserve || 0);

    const attackMs = parameters.attack ? attack : modeProfile.attackMs;
    // Mode shapes the recovery around the user's release setting
    const releaseMs = (parameters.release ? release : modeProfile.releaseMs) * (modeProfile.releaseScale ?? 1);
    const kneeAmount = parameters.knee !== undefined ? knee : modeProfile.knee;
    const lookaheadMs = parameters.lookahead !== undefined ? lookahead : modeProfile.lookaheadMs;

    const attackCoeff = Math.exp(-1 / (this.sampleRate * attackMs / 1000));
    const releaseCoeff = Math.exp(-1 / (this.sampleRate * releaseMs / 1000));

    const preserveRelease = truePeak ? releaseCoeff : 0.995;
    const kneeStartDb = kneeAmount > 0 ? ceiling - (3.0 * kneeAmount) : ceiling;
    const kneeStartLinear = this.dbToLinear(kneeStartDb);
    const linkAmount = stereoLink / 100;
    const ceilingLinear = this.dbToLinear(ceiling);
    // Allow 0.044 dB for gain modulation during limiting. Unity below the knee.
    const safe = truePeak ? 0.995 : 1;

    // Precompute constant block output gain multipliers once per block
    let outGainMult = 1.0;
    if (autoGain) outGainMult *= this.dbToLinear(-ceiling);
    if (outputTrim !== 0) outGainMult *= this.dbToLinear(outputTrim);

    const lb = this.lookaheadBuffer;
    const delay = this.lookahead;
    const lbSize = delay.size;
    delay.set(Math.max(truePeak ? peakLookahead(this.sampleRate) : 0, Math.floor((lookaheadMs / 1000) * this.sampleRate)));
    const lbLeft = lb.left;
    const lbRight = lb.right;
    let wIdx = lb.writeIndex;

    const ls = this.lufsState;
    const rmsRing = ls.rmsRing;
    const rmsWinSize = ls.rmsWindowSize;
    let rmsIdx = ls.rmsIndex;
    let rmsCount = ls.rmsCount;
    let rmsSum = ls.rmsSum;

    const kLeft = this.kState[0], kRight = this.kState[1];
    const col = this.column;

    let envL = this.envelope.left;
    let envR = this.envelope.right;
    let waitL = this.envelope.waitLeft;
    let waitR = this.envelope.waitRight;
    let minGrLinear = 1.0;
    const clean = this.clean;
    const pace = 1 / (0.015 * this.sampleRate);

    const blockSize = inputLeft.length;

    for (let i = 0; i < blockSize; i++) {
      const inL = Number.isFinite(inputLeft[i]) ? inputLeft[i] * gain : 0;
      const inR = Number.isFinite(inputRight[i]) ? inputRight[i] * gain : 0;

      lbLeft[wIdx] = inL;
      lbRight[wIdx] = inR;
      const delayedLeft = delay.read(lbLeft, wIdx, i);
      const delayedRight = delay.read(lbRight, wIdx, i);

      const peakLeft = Math.abs(inL);
      const peakRight = Math.abs(inR);

      // Stereo link: blend each channel's detector towards the louder channel
      const maxPeak = peakLeft > peakRight ? peakLeft : peakRight;
      const detLeft = peakLeft + (maxPeak - peakLeft) * linkAmount;
      const detRight = peakRight + (maxPeak - peakRight) * linkAmount;
      const targetGainLeft = detLeft <= kneeStartLinear
        ? 1.0
        : safe * this.computeGain(detLeft, ceiling, kneeStartLinear, kneeAmount);
      const targetGainRight = detRight === detLeft
        ? targetGainLeft
        : (detRight <= kneeStartLinear
          ? 1.0
          : safe * this.computeGain(detRight, ceiling, kneeStartLinear, kneeAmount));

      const transientGainL = transientPreserve > 0 ? this.detectTransient(delayedLeft, 0, transientPreserve, preserveRelease) : 1.0;
      const transientGainR = transientPreserve > 0 ? this.detectTransient(delayedRight, 1, transientPreserve, preserveRelease) : 1.0;

      if (targetGainLeft < envL) {
        envL = targetGainLeft + (envL - targetGainLeft) * attackCoeff;
        waitL = hold;
      } else if (waitL > 0) waitL--;
      else envL = targetGainLeft + (envL - targetGainLeft) * releaseCoeff;
      if (targetGainRight < envR) {
        envR = targetGainRight + (envR - targetGainRight) * attackCoeff;
        waitR = hold;
      } else if (waitR > 0) waitR--;
      else envR = targetGainRight + (envR - targetGainRight) * releaseCoeff;

      let appliedL = envL, appliedR = envR;
      if (truePeak) {
        const l = this.left.detector.push(inL, ceilingLinear);
        const r = this.right.detector.push(inR, ceilingLinear);
        const peak = Math.max(l, r);
        const linkedL = l + (peak - l) * linkAmount;
        const linkedR = r + (peak - r) * linkAmount;
        // Restore up to the requested fraction of gain on transients, never boost
        // above unity. Decay with the envelope so the tail keeps its punch.
        const shapedL = Math.min(1, envL + 2 * (transientGainL - 1));
        const shapedR = Math.min(1, envR + 2 * (transientGainR - 1));
        appliedL = this.left.gain(linkedL > ceilingLinear ? safe * ceilingLinear / linkedL : 1, shapedL, delay, wIdx, i);
        appliedR = this.right.gain(linkedR > ceilingLinear ? safe * ceilingLinear / linkedR : 1, shapedR, delay, wIdx, i);
      }
      let limitedLeft = truePeak ? delay.read(lbLeft, wIdx, i, appliedL, this.left.previous) : delayedLeft * envL * transientGainL;
      let limitedRight = truePeak ? delay.read(lbRight, wIdx, i, appliedR, this.right.previous) : delayedRight * envR * transientGainR;
      if (++wIdx >= lbSize) wIdx = 0;

      // Brick wall: catch whatever slips past the attack stage
      if (limitedLeft > ceilingLinear) limitedLeft = ceilingLinear;
      else if (limitedLeft < -ceilingLinear) limitedLeft = -ceilingLinear;
      if (limitedRight > ceilingLinear) limitedRight = ceilingLinear;
      else if (limitedRight < -ceilingLinear) limitedRight = -ceilingLinear;

      const grLinear = Math.min(appliedL, appliedR);
      if (grLinear < minGrLinear) minGrLinear = grLinear;

      // One picture column: loudest sample before and after limiting
      const inAbsL = delayedLeft < 0 ? -delayedLeft : delayedLeft;
      const inAbsR = delayedRight < 0 ? -delayedRight : delayedRight;
      const before = inAbsL > inAbsR ? inAbsL : inAbsR;
      const outAbsL = limitedLeft < 0 ? -limitedLeft : limitedLeft;
      const outAbsR = limitedRight < 0 ? -limitedRight : limitedRight;
      const after = outAbsL > outAbsR ? outAbsL : outAbsR;
      if (before > col.before) col.before = before;
      if (after > col.after) col.after = after;
      if (++col.count >= COLUMN) {
        if (this.columnCount < this.columns.length) {
          this.columns[this.columnCount++] = col.before;
          this.columns[this.columnCount++] = col.after;
        }
        col.before = col.after = col.count = 0;
      }

      if (outGainMult !== 1.0) {
        limitedLeft *= outGainMult;
        limitedRight *= outGainMult;
      }
      if (after * outGainMult > this.outPeak) this.outPeak = after * outGainMult;

      // K-weighted loudness of the output (both channels summed, BS.1770)
      const kWL = this.kWeight(limitedLeft, kLeft);
      const kWR = this.kWeight(limitedRight, kRight);
      const squared = kWL * kWL + kWR * kWR;

      if (rmsCount >= rmsWinSize) {
        rmsSum -= rmsRing[rmsIdx];
      } else {
        rmsCount++;
      }
      rmsRing[rmsIdx] = squared;
      rmsSum += squared;
      if (rmsSum < 0) rmsSum = 0;
      rmsIdx++;
      if (rmsIdx >= rmsWinSize) rmsIdx = 0;

      if (clean) {
        clean.share += Math.max(-pace, Math.min(pace, clean.to - clean.share));
        clean.level += (clean.levelTo - clean.level) * pace * 4;
        clean.trim += (clean.trimTo - clean.trim) * pace * 4;
        outputLeft[i] = this._compare(limitedLeft, delayedLeft, gain, clean);
        outputRight[i] = this._compare(limitedRight, delayedRight, gain, clean);
      } else if (dither !== 0) {
        outputLeft[i] = this.applyDither(limitedLeft, 0, dither);
        outputRight[i] = this.applyDither(limitedRight, 1, dither);
      } else {
        outputLeft[i] = limitedLeft;
        outputRight[i] = limitedRight;
      }
    }

    if (clean && !clean.to && clean.share === 0 && clean.trimTo === 1 && Math.abs(clean.trim - 1) < 1e-5) this.clean = null;
    delay.advance(blockSize);
    lb.writeIndex = wIdx;
    this.envelope.left = envL;
    this.envelope.right = envR;
    this.envelope.waitLeft = waitL;
    this.envelope.waitRight = waitR;
    for (let ch = 0; ch < 2; ch++) {
      const z = this.kState[ch];
      for (let k = 0; k < 4; k++) if (z[k] > -1e-20 && z[k] < 1e-20) z[k] = 0;
    }
    ls.rmsIndex = rmsIdx;
    ls.rmsCount = rmsCount;
    ls.rmsSum = rmsSum;

    const blockGrDb = minGrLinear < 1.0 ? this.linearToDb(minGrLinear) : 0.0;
    if (blockGrDb < this.grHistory.peak) {
      this.grHistory.peak = blockGrDb;
    }
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

    // Bypass mode (zero allocation)
    if (!input || !input.length || this.bypassed) {
      if (output && output.length) {
        for (let channel = 0; channel < output.length; channel++) {
          if (input && input[channel]) {
            output[channel].set(input[channel]);
          } else {
            output[channel].fill(0);
          }
        }
      }
      return true;
    }

    const inputLeft = input[0];
    const inputRight = input[1] || input[0]; // Mono fallback
    const outLeft = output[0];
    const outRight = output[1] || this._scratchRight;

    // Process limiter directly into output buffers
    this.processLimiter(inputLeft, inputRight, outLeft, outRight, parameters);

    // Send metering data periodically (~15fps)
    this.meteringCounter++;
    if (this.meteringCounter >= this.meteringIntervalBlocks) {
      this.meteringCounter = 0;

      let inputSumSq = 0;
      let outputSumSq = 0;
      let truePeakIn = 0;
      let truePeakOut = 0;
      const blockSize = inputLeft.length;

      for (let i = 0; i < blockSize; i++) {
        const inL = inputLeft[i];
        const inR = inputRight[i];
        const oL = outLeft[i];
        const oR = outRight[i];

        inputSumSq += inL * inL + inR * inR;
        outputSumSq += oL * oL + oR * oR;

        const aInL = inL < 0 ? -inL : inL;
        const aInR = inR < 0 ? -inR : inR;
        const aOutL = oL < 0 ? -oL : oL;
        const aOutR = oR < 0 ? -oR : oR;
        if (aInL > truePeakIn) truePeakIn = aInL;
        if (aInR > truePeakIn) truePeakIn = aInR;
        if (aOutL > truePeakOut) truePeakOut = aOutL;
        if (aOutR > truePeakOut) truePeakOut = aOutR;
      }

      const inputRms = Math.sqrt(inputSumSq / (blockSize * 2));
      const outputRms = Math.sqrt(outputSumSq / (blockSize * 2));
      const inputDb = this.linearToDb(inputRms);
      const outputDb = this.linearToDb(outputRms);
      const truePeakInDb = this.linearToDb(truePeakIn);
      const truePeakOutDb = this.linearToDb(truePeakOut);

      const avgGr = this.grHistory.peak;

      const ls = this.lufsState;
      const lufs = ls.rmsCount > 0
        ? 10 * Math.log10(Math.max(ls.rmsSum / ls.rmsCount, 1e-14)) - 0.691
        : -144;

      if (lufs > ls.peak) ls.peak = lufs;
      ls.lraRing[ls.lraIndex] = lufs;
      ls.lraIndex = (ls.lraIndex + 1) % ls.lraRing.length;
      if (ls.lraCount < ls.lraRing.length) ls.lraCount++;

      const lra = this.calculateLRA();

      const data = this.meter.data;
      data.grPeak = this.grHistory.peak;
      data.grAverage = avgGr;
      data.envelopeLeft = this.linearToDb(this.envelope.left);
      data.envelopeRight = this.linearToDb(this.envelope.right);
      data.inputDb = isFinite(inputDb) ? inputDb : -144;
      data.outputDb = isFinite(outputDb) ? outputDb : -144;
      data.truePeakInDb = isFinite(truePeakInDb) ? truePeakInDb : -144;
      data.truePeakOutDb = isFinite(truePeakOutDb) ? truePeakOutDb : -144;
      data.lufs = isFinite(lufs) ? lufs : -144;
      data.lra = isFinite(lra) ? lra : 0;
      data.peak = ls.peak;
      data.outPeakDb = this.linearToDb(this.outPeak);
      data.columns = this.columnBatches[this.columnCount / 2];
      for (let i = 0; i < this.columnCount; i++) data.columns[i] = this.columns[i];
      this.port.postMessage(this.meter);

      this.grHistory.peak = 0.0;
      this.outPeak = 0;
      this.columnCount = 0;
    }

    return true;
  }
}

registerProcessor('limiter-processor', gated(LimiterProcessor, { hold: 4 }));
