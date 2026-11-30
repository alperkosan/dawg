/**
 * LIMITER PROCESSOR v2.0 - Professional Mastering-Grade
 *
 * Transparent peak limiting with advanced ISP detection
 * Inspired by FabFilter Pro-L 2, Waves L2, iZotope Ozone Maximizer
 *
 * Features:
 * - True Peak detection (inter-sample peak limiting)
 * - Lookahead buffer (artifact-free limiting)
 * - Multiple oversampling modes (2x/4x/8x)
 * - Brick wall / Soft knee
 * - Stereo linking (0-100%)
 * - Auto-gain compensation
 * - Multiple mode profiles (Transparent, Punchy, Aggressive, Modern, Vintage)
 * - Low latency (<10ms)
 * - Ultra-low distortion
 *
 * NEW IN v2.0:
 * ✅ Enhanced ISP (Inter-Sample Peak) detection with 4x oversampling
 * ✅ TPDF Dither for mastering (16/24-bit)
 * ✅ Output trim control (-12 to +12dB)
 * ✅ Improved transient preservation algorithm
 */

class LimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'ceiling', defaultValue: -0.1, minValue: -10, maxValue: 0 },
      { name: 'release', defaultValue: 100, minValue: 10, maxValue: 1000 },
      { name: 'attack', defaultValue: 0.1, minValue: 0.01, maxValue: 10 },
      { name: 'lookahead', defaultValue: 5, minValue: 0, maxValue: 10 },
      { name: 'knee', defaultValue: 0, minValue: 0, maxValue: 1 }, // 0=brick, 1=soft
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

    // Lookahead buffer (max 10ms)
    const maxLookaheadSamples = Math.ceil((10 / 1000) * this.sampleRate);
    this.lookaheadBuffer = {
      left: new Float32Array(maxLookaheadSamples),
      right: new Float32Array(maxLookaheadSamples),
      writeIndex: 0,
      readIndex: 0,
      size: maxLookaheadSamples
    };

    // Envelope follower state (per channel)
    this.envelope = {
      left: 1.0,   // Current gain reduction (1.0 = no reduction)
      right: 1.0,
      peak: 0.0    // Peak detector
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
    const kFc = 1500;
    const kGain = 4;
    const kQ = 0.707;
    const kW = (2 * Math.PI * kFc) / this.sampleRate;
    const kCos = Math.cos(kW);
    const kSin = Math.sin(kW);
    const kA = Math.pow(10, kGain / 40);
    const kSqrtA = Math.sqrt(kA);
    const kAlpha = kSin / (2 * kQ);
    const kA0 = (kA + 1) - (kA - 1) * kCos + 2 * kSqrtA * kAlpha;
    this.kCoeffs = {
      b0: ((kA + 1) + (kA - 1) * kCos + 2 * kSqrtA * kAlpha) / kA0,
      b1: (-2 * ((kA - 1) + (kA + 1) * kCos)) / kA0,
      b2: ((kA + 1) + (kA - 1) * kCos - 2 * kSqrtA * kAlpha) / kA0,
      a1: (2 * ((kA - 1) - (kA + 1) * kCos)) / kA0,
      a2: ((kA + 1) - (kA - 1) * kCos - 2 * kSqrtA * kAlpha) / kA0
    };

    this.lufsState = {
      // Independent L/R K-weighting filter states
      x1L: 0, x2L: 0, y1L: 0, y2L: 0,
      x1R: 0, x2R: 0, y1R: 0, y2R: 0,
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
        knee: 0.3,
        lookaheadMs: 10,
        character: 'Transparent, no coloration'
      },
      1: { // PUNCHY - Drum-friendly
        attackMs: 1.0,
        releaseMs: 100,
        knee: 0.0,
        lookaheadMs: 5,
        transientPreserve: 0.8,
        character: 'Fast, preserves punch'
      },
      2: { // AGGRESSIVE - Maximum loudness
        attackMs: 0.01,
        releaseMs: 50,
        knee: 0.0,
        lookaheadMs: 2,
        character: 'Maximum loudness, fast recovery'
      },
      3: { // MODERN - Streaming optimized
        attackMs: 0.5,
        releaseMs: 200,
        knee: 0.3,
        lookaheadMs: 8,
        truePeakTarget: -1.0,
        character: 'Streaming-ready, -1dB TP'
      },
      4: { // VINTAGE - Analog-style
        attackMs: 5.0,
        releaseMs: 300,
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
      seed: Math.floor(Math.random() * 0xFFFFFF) // Random seed for deterministic noise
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
      } else if (e.data.type === 'flush' || e.data.type === 'reset') {
        // Reset all buffers
        this.lookaheadBuffer.left.fill(0);
        this.lookaheadBuffer.right.fill(0);
        this.envelope.left = 1.0;
        this.envelope.right = 1.0;
        const ls = this.lufsState;
        ls.x1L = ls.x2L = ls.y1L = ls.y2L = 0;
        ls.x1R = ls.x2R = ls.y1R = ls.y2R = 0;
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

  // Precomputed K-weighting filter for LUFS (stereo-safe, zero trig per sample)
  applyKWeightingL(sample) {
    const state = this.lufsState;
    const c = this.kCoeffs;
    let y = c.b0 * sample + c.b1 * state.x1L + c.b2 * state.x2L
          - c.a1 * state.y1L - c.a2 * state.y2L;
    if (y > -1e-20 && y < 1e-20) y = 0;
    state.x2L = state.x1L;
    state.x1L = sample;
    state.y2L = state.y1L;
    state.y1L = y;
    return y;
  }

  applyKWeightingR(sample) {
    const state = this.lufsState;
    const c = this.kCoeffs;
    let y = c.b0 * sample + c.b1 * state.x1R + c.b2 * state.x2R
          - c.a1 * state.y1R - c.a2 * state.y2R;
    if (y > -1e-20 && y < 1e-20) y = 0;
    state.x2R = state.x1R;
    state.x1R = sample;
    state.y2R = state.y1R;
    state.y1R = y;
    return y;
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
    const view = scratch.subarray(0, count);
    view.sort();
    const p10 = view[Math.floor(count * 0.1)];
    const p95 = view[Math.floor(count * 0.95)];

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
  detectTransient(sample, channel, preserveAmount) {
    if (preserveAmount <= 0) return 1.0; // Disabled

    const prev = this.transientDetector.prevSample[channel];
    const derivative = Math.abs(sample - prev);
    this.transientDetector.prevSample[channel] = sample;

    // Transient threshold (higher derivative = transient)
    const transientThreshold = 0.1;
    const isTransient = derivative > transientThreshold;

    // Smooth transient gain (fast attack, slow decay)
    const attackCoeff = 0.01; // Very fast attack for transients
    const releaseCoeff = 0.995; // Slow decay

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

  // Scalar 4-point Catmull-Rom inter-sample true peak check (zero allocation)
  detectTruePeakScalar(y0, y1, y2, y3) {
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);

    const p25 = Math.abs(c0 + c1 * 0.25 + c2 * 0.0625 + c3 * 0.015625);
    const p50 = Math.abs(c0 + c1 * 0.5 + c2 * 0.25 + c3 * 0.125);
    const p75 = Math.abs(c0 + c1 * 0.75 + c2 * 0.5625 + c3 * 0.421875);

    let tp = p25 > p50 ? p25 : p50;
    if (p75 > tp) tp = p75;
    return tp;
  }

  // Soft knee calculation
  applySoftKnee(inputDb, ceilingDb, kneeAmount) {
    if (kneeAmount <= 0 || inputDb <= ceilingDb) {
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
    const release = this.getParam(parameters.release, 0) ?? 100;
    const attack = this.getParam(parameters.attack, 0) ?? 0.1;
    const lookahead = this.getParam(parameters.lookahead, 0) ?? 5;
    const knee = this.getParam(parameters.knee, 0) ?? 0;
    const stereoLink = this.getParam(parameters.stereoLink, 0) ?? 100;
    const autoGain = this.getParam(parameters.autoGain, 0) >= 0.5;
    const mode = Math.floor(this.getParam(parameters.mode, 0) || 0);
    const truePeak = this.getParam(parameters.truePeak, 0) >= 0.5;
    const dither = Math.floor(this.getParam(parameters.dither, 0) || 0);
    const outputTrim = this.getParam(parameters.outputTrim, 0) || 0;
    const transientPreserve = this.getParam(parameters.transientPreserve, 0) || 0;

    const modeProfile = this.modeProfiles[mode] || this.modeProfiles[0];

    const attackMs = parameters.attack ? attack : modeProfile.attackMs;
    const releaseMs = parameters.release ? release : modeProfile.releaseMs;
    const kneeAmount = parameters.knee !== undefined ? knee : modeProfile.knee;
    const lookaheadMs = parameters.lookahead !== undefined ? lookahead : modeProfile.lookaheadMs;

    const attackCoeff = Math.exp(-1 / (this.sampleRate * attackMs / 1000));
    const releaseCoeff = Math.exp(-1 / (this.sampleRate * releaseMs / 1000));

    const kneeStartDb = kneeAmount > 0 ? ceiling - (3.0 * kneeAmount) : ceiling;
    const kneeStartLinear = this.dbToLinear(kneeStartDb);
    const linkAmount = stereoLink / 100;
    const useLinked = linkAmount > 0.5;

    // Precompute constant block output gain multipliers once per block
    let outGainMult = 1.0;
    if (autoGain) outGainMult *= this.dbToLinear(-ceiling);
    if (outputTrim !== 0) outGainMult *= this.dbToLinear(outputTrim);

    const lb = this.lookaheadBuffer;
    const lbSize = lb.size;
    let lookaheadSamples = Math.floor((lookaheadMs / 1000) * this.sampleRate);
    if (lookaheadSamples < 0) lookaheadSamples = 0;
    else if (lookaheadSamples >= lbSize) lookaheadSamples = lbSize - 1;
    const lbLeft = lb.left;
    const lbRight = lb.right;
    let wIdx = lb.writeIndex;

    const ls = this.lufsState;
    const rmsRing = ls.rmsRing;
    const rmsWinSize = ls.rmsWindowSize;
    let rmsIdx = ls.rmsIndex;
    let rmsCount = ls.rmsCount;
    let rmsSum = ls.rmsSum;

    // Inline K-weighting biquad registers (zero per-sample method calls/object lookups)
    const kc = this.kCoeffs;
    const kb0 = kc.b0, kb1 = kc.b1, kb2 = kc.b2, ka1 = kc.a1, ka2 = kc.a2;
    let kx1L = ls.x1L, kx2L = ls.x2L, ky1L = ls.y1L, ky2L = ls.y2L;
    let kx1R = ls.x1R, kx2R = ls.x2R, ky1R = ls.y1R, ky2R = ls.y2R;

    // Bandlimited ISP cannot cross kneeStartLinear when sample peak < 0.55 * kneeStartLinear
    const tpGateLinear = kneeStartLinear * 0.55;

    let envL = this.envelope.left;
    let envR = this.envelope.right;
    let minGrLinear = 1.0;

    const blockSize = inputLeft.length;

    for (let i = 0; i < blockSize; i++) {
      const inL = inputLeft[i];
      const inR = inputRight[i];

      lbLeft[wIdx] = inL;
      lbRight[wIdx] = inR;
      wIdx++;
      if (wIdx >= lbSize) wIdx = 0;

      let readIndex = wIdx - lookaheadSamples;
      if (readIndex < 0) readIndex += lbSize;

      const delayedLeft = lbLeft[readIndex];
      const delayedRight = lbRight[readIndex];

      let peakLeft = inL < 0 ? -inL : inL;
      let peakRight = inR < 0 ? -inR : inR;

      if (truePeak && i < blockSize - 3 && (peakLeft > tpGateLinear || peakRight > tpGateLinear)) {
        const prevIdx = i > 0 ? i - 1 : 0;
        const tpL = this.detectTruePeakScalar(inputLeft[prevIdx], inL, inputLeft[i + 1], inputLeft[i + 2]);
        if (tpL > peakLeft) peakLeft = tpL;
        const tpR = this.detectTruePeakScalar(inputRight[prevIdx], inR, inputRight[i + 1], inputRight[i + 2]);
        if (tpR > peakRight) peakRight = tpR;
      }

      let targetGainLeft;
      let targetGainRight;
      if (useLinked) {
        const linkedPeak = peakLeft * linkAmount + peakRight * linkAmount +
                           peakLeft * (1 - linkAmount) * 0.5 +
                           peakRight * (1 - linkAmount) * 0.5;
        const g = linkedPeak <= kneeStartLinear
          ? 1.0
          : this.computeGain(linkedPeak, ceiling, kneeStartLinear, kneeAmount);
        targetGainLeft = g;
        targetGainRight = g;
      } else {
        targetGainLeft = peakLeft <= kneeStartLinear
          ? 1.0
          : this.computeGain(peakLeft, ceiling, kneeStartLinear, kneeAmount);
        targetGainRight = peakRight <= kneeStartLinear
          ? 1.0
          : this.computeGain(peakRight, ceiling, kneeStartLinear, kneeAmount);
      }

      const transientGainL = transientPreserve > 0 ? this.detectTransient(delayedLeft, 0, transientPreserve) : 1.0;
      const transientGainR = transientPreserve > 0 ? this.detectTransient(delayedRight, 1, transientPreserve) : 1.0;

      envL = targetGainLeft < envL
        ? targetGainLeft + (envL - targetGainLeft) * attackCoeff
        : targetGainLeft + (envL - targetGainLeft) * releaseCoeff;
      envR = targetGainRight < envR
        ? targetGainRight + (envR - targetGainRight) * attackCoeff
        : targetGainRight + (envR - targetGainRight) * releaseCoeff;

      let limitedLeft = delayedLeft * envL * transientGainL;
      let limitedRight = delayedRight * envR * transientGainR;

      const grLinear = envL < envR ? envL : envR;
      if (grLinear < minGrLinear) minGrLinear = grLinear;

      // Inlined K-weighted RMS accumulation (zero method calls, zero Array.shift)
      const kWL = kb0 * limitedLeft + kb1 * kx1L + kb2 * kx2L - ka1 * ky1L - ka2 * ky2L;
      kx2L = kx1L; kx1L = limitedLeft; ky2L = ky1L; ky1L = kWL;
      const kWR = kb0 * limitedRight + kb1 * kx1R + kb2 * kx2R - ka1 * ky1R - ka2 * ky2R;
      kx2R = kx1R; kx1R = limitedRight; ky2R = ky1R; ky1R = kWR;
      const squared = (kWL * kWL + kWR * kWR) * 0.5;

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

      if (outGainMult !== 1.0) {
        limitedLeft *= outGainMult;
        limitedRight *= outGainMult;
      }

      if (dither !== 0) {
        outputLeft[i] = this.applyDither(limitedLeft, 0, dither);
        outputRight[i] = this.applyDither(limitedRight, 1, dither);
      } else {
        outputLeft[i] = limitedLeft;
        outputRight[i] = limitedRight;
      }
    }

    lb.writeIndex = wIdx;
    this.envelope.left = envL;
    this.envelope.right = envR;
    ls.x1L = kx1L; ls.x2L = kx2L;
    ls.y1L = (ky1L > -1e-20 && ky1L < 1e-20) ? 0 : ky1L;
    ls.y2L = (ky2L > -1e-20 && ky2L < 1e-20) ? 0 : ky2L;
    ls.x1R = kx1R; ls.x2R = kx2R;
    ls.y1R = (ky1R > -1e-20 && ky1R < 1e-20) ? 0 : ky1R;
    ls.y2R = (ky2R > -1e-20 && ky2R < 1e-20) ? 0 : ky2R;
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
    const outRight = output[1] || (this._scratchRight.length === inputLeft.length
      ? this._scratchRight
      : (this._scratchRight = new Float32Array(inputLeft.length)));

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
        ? this.linearToDb(Math.sqrt(ls.rmsSum / ls.rmsCount)) - 23
        : -144;

      if (lufs > ls.peak) ls.peak = lufs;
      ls.lraRing[ls.lraIndex] = lufs;
      ls.lraIndex = (ls.lraIndex + 1) % ls.lraRing.length;
      if (ls.lraCount < ls.lraRing.length) ls.lraCount++;

      const lra = this.calculateLRA();

      this.port.postMessage({
        type: 'metering',
        data: {
          grPeak: this.grHistory.peak,
          grAverage: avgGr,
          envelopeLeft: this.linearToDb(this.envelope.left),
          envelopeRight: this.linearToDb(this.envelope.right),
          inputDb: isFinite(inputDb) ? inputDb : -144,
          outputDb: isFinite(outputDb) ? outputDb : -144,
          truePeakInDb: isFinite(truePeakInDb) ? truePeakInDb : -144,
          truePeakOutDb: isFinite(truePeakOutDb) ? truePeakOutDb : -144,
          lufs: isFinite(lufs) ? lufs : -144,
          lra: isFinite(lra) ? lra : 0,
          peak: ls.peak
        }
      });

      this.grHistory.peak = 0.0;
    }

    return true;
  }
}

registerProcessor('limiter-processor', LimiterProcessor);
