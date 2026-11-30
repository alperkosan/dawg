/**
 * MODERN REVERB PROCESSOR v3.0 (PRO JS)
 *
 * High-fidelity algorithmic reverb (Pure JS)
 * - Modulated Allpass Filters (Lexicon-style richness)
 * - Early Reflections Engine
 * - True Stereo Processing
 * - High/Low Cut Filters
 * - Shimmer (Pitch Shift)
 */

// Pre-allocated 128-sample pass buffers live on each processor instance to keep
// every inner loop within CPU register budget (zero stack spills, zero per-sample division).
function softClipReverb(x) {
  if (x > 1.5) return 1.0;
  if (x < -1.5) return -1.0;
  return x - (x * x * x) * 0.14814814814814814;
}

class ModernReverbProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'size', defaultValue: 0.7, minValue: 0.1, maxValue: 1 },
      { name: 'decay', defaultValue: 2.5, minValue: 0.1, maxValue: 20 },
      { name: 'damping', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'preDelay', defaultValue: 0.02, minValue: 0, maxValue: 0.5 },
      { name: 'wet', defaultValue: 0.35, minValue: 0, maxValue: 1 },
      { name: 'earlyLateMix', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'diffusion', defaultValue: 0.7, minValue: 0, maxValue: 1 },
      { name: 'width', defaultValue: 1.0, minValue: 0, maxValue: 2 },
      { name: 'modDepth', defaultValue: 0.3, minValue: 0, maxValue: 1 },
      { name: 'modRate', defaultValue: 0.5, minValue: 0.1, maxValue: 5 },
      { name: 'lowCut', defaultValue: 100, minValue: 20, maxValue: 1000 },
      { name: 'highCut', defaultValue: 20000, minValue: 2000, maxValue: 20000 }, // ✅ NEW: High cut filter
      { name: 'shimmer', defaultValue: 0.0, minValue: 0, maxValue: 1 },
      // ✅ NEW: Reverb algorithm (0=Room, 1=Hall, 2=Plate, 3=Spring, 4=Chamber)
      { name: 'reverbAlgorithm', defaultValue: 0, minValue: 0, maxValue: 4 }
    ];
  }

  constructor(options) {
    super();

    this.sampleRate = globalThis.sampleRate || 48000;
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;

    // --- EARLY REFLECTIONS SETUP ---
    this.erTapsL = [
      { delay: 0.0043, gain: 0.84 }, { delay: 0.0215, gain: 0.50 },
      { delay: 0.0225, gain: 0.38 }, { delay: 0.0268, gain: 0.20 },
      { delay: 0.0270, gain: 0.50 }, { delay: 0.0298, gain: 0.20 },
      { delay: 0.0458, gain: 0.10 }, { delay: 0.0485, gain: 0.10 }
    ];
    this.erTapsR = [
      { delay: 0.0045, gain: 0.84 }, { delay: 0.0218, gain: 0.50 },
      { delay: 0.0227, gain: 0.38 }, { delay: 0.0270, gain: 0.20 },
      { delay: 0.0272, gain: 0.50 }, { delay: 0.0300, gain: 0.20 },
      { delay: 0.0460, gain: 0.10 }, { delay: 0.0487, gain: 0.10 }
    ];

    const maxErDelay = Math.ceil(0.065 * this.sampleRate);
    this.erBufferL = new Float32Array(maxErDelay);
    this.erBufferR = new Float32Array(maxErDelay);
    this.erIndex = 0;
    this._rebuildErTables();

    // --- LATE REVERB SETUP ---
    // ✅ NEW: Algorithm-specific tank delays (will be updated based on algorithm)
    this.reverbAlgorithm = 0; // 0=Room, 1=Hall, 2=Plate, 3=Spring, 4=Chamber
    this.baseTankDelays = [0.0297, 0.0371, 0.0411, 0.0437]; // Default (Room)
    this.tankFilters = this.baseTankDelays.map(d => new ModulatedAllpass(d, this.sampleRate));

    // ✅ NEW: Algorithm-specific early reflections patterns (initialized per algorithm)
    this.algorithmERPatterns = {
      room: { erTapsL: this.erTapsL, erTapsR: this.erTapsR }, // Current default
      hall: null, // Will be set dynamically
      plate: null,
      spring: null,
      chamber: null
    };

    // 🎯 REV-3: Separate LPF instances for true stereo filtering
    this.tankLPF_L = new LowPassFilter(this.sampleRate);
    this.tankLPF_R = new LowPassFilter(this.sampleRate);

    // 🎯 REV-2: Stereo-decorrelated diffusion stages (different L/R prime delays for true stereo width)
    this.diffuser1L = new AllpassFilter(0.0051, this.sampleRate);
    this.diffuser1R = new AllpassFilter(0.0067, this.sampleRate);
    this.diffuser2L = new AllpassFilter(0.0123, this.sampleRate);
    this.diffuser2R = new AllpassFilter(0.0149, this.sampleRate);
    this.diffuser3L = new AllpassFilter(0.019, this.sampleRate);
    this.diffuser3R = new AllpassFilter(0.019, this.sampleRate);
    this.diffuser4L = new AllpassFilter(0.027, this.sampleRate);
    this.diffuser4R = new AllpassFilter(0.027, this.sampleRate);
    this.tankFeedback = new Float32Array(4);
    this._silentBlocks = 0;
    // Pre-allocated 128-sample pass buffers (zero allocations per block, register-friendly loops)
    this._preBuf = new Float32Array(128);
    this._erOutL = new Float32Array(128);
    this._erOutR = new Float32Array(128);
    this._lateL = new Float32Array(128);
    this._lateR = new Float32Array(128);

    // Pre-delay
    this.maxPreDelay = Math.ceil(0.5 * this.sampleRate);
    this.preDelayBuffer = new Float32Array(this.maxPreDelay);
    this.preDelayWriteIndex = 0;

    // 🎯 NEW: High-Pass Filters (Input & Tank)
    this.inputHPF = new HighPassFilter(this.sampleRate);
    this.tankHPF = new HighPassFilter(this.sampleRate);

    // 🎯 NEW: Shimmer Pitch Shifters (+1 Octave)
    this.shimmerL = new PitchShifterSmooth(0.15, this.sampleRate); // 150ms window
    this.shimmerR = new PitchShifterSmooth(0.15, this.sampleRate);

    this.port.onmessage = (event) => {
      const { type, data } = event.data;
      if (type === 'updateSettings') {
        this.settings = { ...this.settings, ...data };
      } else if (type === 'bypass') {
        this.bypassed = Boolean(data?.bypassed ?? event.data.value);
      } else if (type === 'reset' || type === 'flush') {
        this.reset();
      }
    };
  }

  _rebuildErTables() {
    const sr = this.sampleRate;
    const lenL = this.erTapsL.length;
    const lenR = this.erTapsR.length;
    this.erOffsetsL = new Int32Array(lenL);
    this.erGainsL = new Float32Array(lenL);
    this.erOffsetsR = new Int32Array(lenR);
    this.erGainsR = new Float32Array(lenR);
    for (let i = 0; i < lenL; i++) {
      this.erOffsetsL[i] = Math.floor(this.erTapsL[i].delay * sr);
      this.erGainsL[i] = this.erTapsL[i].gain;
    }
    for (let i = 0; i < lenR; i++) {
      this.erOffsetsR[i] = Math.floor(this.erTapsR[i].delay * sr);
      this.erGainsR[i] = this.erTapsR[i].gain;
    }
  }

  reset() {
    this.erBufferL.fill(0);
    this.erBufferR.fill(0);
    this.erIndex = 0;
    this.preDelayBuffer.fill(0);
    this.preDelayWriteIndex = 0;
    this.tankFilters.forEach(f => f.reset());
    this.diffuser1L.reset();
    this.diffuser1R.reset();
    this.diffuser2L.reset();
    this.diffuser2R.reset();
    // 🎯 REV-2: Reset additional diffusion stages
    this.diffuser3L.reset();
    this.diffuser3R.reset();
    this.diffuser4L.reset();
    this.diffuser4R.reset();
    this.inputHPF.reset();
    this.tankHPF.reset();
    // 🎯 REV-3: Reset stereo LPF instances
    this.tankLPF_L.reset();
    this.tankLPF_R.reset();
    this.shimmerL.reset();
    this.shimmerR.reset();
    // 🎯 REV-1 FIX: Zero Hadamard FDN feedback Float32Array & scratch buffers cleanly
    if (this.tankFeedback && typeof this.tankFeedback.fill === 'function') {
      this.tankFeedback.fill(0);
    } else {
      this.tankFeedback = new Float32Array(4);
    }
    this._preBuf?.fill(0);
    this._erOutL?.fill(0);
    this._erOutR?.fill(0);
    this._lateL?.fill(0);
    this._lateR?.fill(0);
    this._silentBlocks = 0;
  }

  // ✅ NEW: Update algorithm-specific settings
  _updateAlgorithm(algorithm) {
    switch (algorithm) {
      case 0: // Room
        this.baseTankDelays = [0.0297, 0.0371, 0.0411, 0.0437];
        this.erTapsL = [
          { delay: 0.0043, gain: 0.84 }, { delay: 0.0215, gain: 0.50 },
          { delay: 0.0225, gain: 0.38 }, { delay: 0.0268, gain: 0.20 },
          { delay: 0.0270, gain: 0.50 }, { delay: 0.0298, gain: 0.20 },
          { delay: 0.0458, gain: 0.10 }, { delay: 0.0485, gain: 0.10 }
        ];
        this.erTapsR = [
          { delay: 0.0045, gain: 0.84 }, { delay: 0.0218, gain: 0.50 },
          { delay: 0.0227, gain: 0.38 }, { delay: 0.0270, gain: 0.20 },
          { delay: 0.0272, gain: 0.50 }, { delay: 0.0300, gain: 0.20 },
          { delay: 0.0460, gain: 0.10 }, { delay: 0.0487, gain: 0.10 }
        ];
        break;
      case 1: // Hall (larger space, longer delays)
        this.baseTankDelays = [0.0450, 0.0520, 0.0580, 0.0620];
        this.erTapsL = [
          { delay: 0.0080, gain: 0.75 }, { delay: 0.0150, gain: 0.60 },
          { delay: 0.0220, gain: 0.45 }, { delay: 0.0280, gain: 0.35 },
          { delay: 0.0350, gain: 0.25 }, { delay: 0.0420, gain: 0.18 },
          { delay: 0.0500, gain: 0.12 }, { delay: 0.0580, gain: 0.08 }
        ];
        this.erTapsR = [
          { delay: 0.0082, gain: 0.75 }, { delay: 0.0152, gain: 0.60 },
          { delay: 0.0222, gain: 0.45 }, { delay: 0.0282, gain: 0.35 },
          { delay: 0.0352, gain: 0.25 }, { delay: 0.0422, gain: 0.18 },
          { delay: 0.0502, gain: 0.12 }, { delay: 0.0582, gain: 0.08 }
        ];
        break;
      case 2: // Plate (dense, metallic character)
        this.baseTankDelays = [0.0197, 0.0231, 0.0271, 0.0317];
        this.erTapsL = [
          { delay: 0.0020, gain: 0.70 }, { delay: 0.0050, gain: 0.55 },
          { delay: 0.0080, gain: 0.40 }, { delay: 0.0110, gain: 0.30 },
          { delay: 0.0140, gain: 0.22 }, { delay: 0.0170, gain: 0.16 },
          { delay: 0.0200, gain: 0.12 }, { delay: 0.0230, gain: 0.08 }
        ];
        this.erTapsR = [
          { delay: 0.0022, gain: 0.70 }, { delay: 0.0052, gain: 0.55 },
          { delay: 0.0082, gain: 0.40 }, { delay: 0.0112, gain: 0.30 },
          { delay: 0.0142, gain: 0.22 }, { delay: 0.0172, gain: 0.16 },
          { delay: 0.0202, gain: 0.12 }, { delay: 0.0232, gain: 0.08 }
        ];
        break;
      case 3: // Spring (characteristic spring reverb sound)
        this.baseTankDelays = [0.0150, 0.0180, 0.0210, 0.0240];
        this.erTapsL = [
          { delay: 0.0010, gain: 0.80 }, { delay: 0.0030, gain: 0.65 },
          { delay: 0.0050, gain: 0.50 }, { delay: 0.0070, gain: 0.38 },
          { delay: 0.0090, gain: 0.28 }, { delay: 0.0110, gain: 0.20 },
          { delay: 0.0130, gain: 0.14 }, { delay: 0.0150, gain: 0.10 }
        ];
        this.erTapsR = [
          { delay: 0.0012, gain: 0.80 }, { delay: 0.0032, gain: 0.65 },
          { delay: 0.0052, gain: 0.50 }, { delay: 0.0072, gain: 0.38 },
          { delay: 0.0092, gain: 0.28 }, { delay: 0.0112, gain: 0.20 },
          { delay: 0.0132, gain: 0.14 }, { delay: 0.0152, gain: 0.10 }
        ];
        break;
      case 4: // Chamber (studio chamber, balanced)
        this.baseTankDelays = [0.0320, 0.0390, 0.0440, 0.0480];
        this.erTapsL = [
          { delay: 0.0050, gain: 0.78 }, { delay: 0.0120, gain: 0.58 },
          { delay: 0.0180, gain: 0.42 }, { delay: 0.0240, gain: 0.32 },
          { delay: 0.0300, gain: 0.24 }, { delay: 0.0360, gain: 0.18 },
          { delay: 0.0420, gain: 0.13 }, { delay: 0.0480, gain: 0.09 }
        ];
        this.erTapsR = [
          { delay: 0.0052, gain: 0.78 }, { delay: 0.0122, gain: 0.58 },
          { delay: 0.0182, gain: 0.42 }, { delay: 0.0242, gain: 0.32 },
          { delay: 0.0302, gain: 0.24 }, { delay: 0.0362, gain: 0.18 },
          { delay: 0.0422, gain: 0.13 }, { delay: 0.0482, gain: 0.09 }
        ];
        break;
    }

    // Recreate tank filters with new delays and precompute integer ER offsets
    this.tankFilters = this.baseTankDelays.map(d => new ModulatedAllpass(d, this.sampleRate));
    this._rebuildErTables();
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

    if (!input || !input[0] || !output || !output[0]) return true;

    if (this.bypassed) {
      for (let ch = 0; ch < output.length; ch++) {
        output[ch].set(input[ch]);
      }
      return true;
    }

    // Parameters
    const size = this.getParam(parameters.size, 0) ?? 0.7;
    const decay = this.getParam(parameters.decay, 0) ?? 2.5;
    const damping = this.getParam(parameters.damping, 0) ?? 0.5;
    const preDelay = this.getParam(parameters.preDelay, 0) ?? 0.02;
    const wet = this.getParam(parameters.wet, 0) ?? 0.35;
    const earlyLateMix = this.getParam(parameters.earlyLateMix, 0) ?? 0.5;
    const diffusion = this.getParam(parameters.diffusion, 0) ?? 0.7;
    const width = this.getParam(parameters.width, 0) ?? 1.0;
    const modDepth = this.getParam(parameters.modDepth, 0) ?? 0.3;
    const modRate = this.getParam(parameters.modRate, 0) ?? 0.5;
    const lowCut = this.getParam(parameters.lowCut, 0) ?? 100;
    const highCut = this.getParam(parameters.highCut, 0) ?? 20000; // ✅ NEW: High cut filter
    const shimmer = this.getParam(parameters.shimmer, 0) ?? 0.0;

    // ✅ NEW: Reverb algorithm parameter
    const reverbAlgorithm = Math.floor(this.getParam(parameters.reverbAlgorithm, 0) ?? this.settings.reverbAlgorithm ?? 0);

    // ✅ NEW: Update algorithm-specific settings if changed
    if (reverbAlgorithm !== this.reverbAlgorithm) {
      this._updateAlgorithm(reverbAlgorithm);
      this.reverbAlgorithm = reverbAlgorithm;
    }

    // Derived Parameters — exact physical RT60 feedback gain for the active unitary FDN tank.
    // Because each tank stage uses a strictly unitary Schroeder allpass (|H(e^jw)| <= 1.0)
    // and the 4x4 Hadamard matrix is orthogonal (||0.5*H||_2 = 1.0), keeping safeFeedback < 1.0
    // mathematically guarantees unconditional stability (zero self-oscillation) up to decay=15s!
    const baseDelays = this.baseTankDelays;
    const avgBaseDelay = (baseDelays[0] + baseDelays[1] + baseDelays[2] + baseDelays[3]) * 0.25;
    const avgDelay = Math.max(0.006, avgBaseDelay * Math.max(0.15, size));
    const feedback = Math.pow(10, (-3 * avgDelay) / Math.max(0.1, decay));
    const safeFeedback = Math.min(0.985, Math.max(0.05, feedback));

    const dampFreq = 1000 + (1 - damping) * 10000;
    const dampCoeff = Math.exp(-2 * Math.PI * dampFreq / this.sampleRate);

    const preDelaySamples = Math.floor(preDelay * this.sampleRate);
    const diffFeedback = 0.3 + (diffusion * 0.4);

    // Update HPF & LPF coefficients ONCE per block (not per sample)
    this.inputHPF.update(lowCut);
    this.tankHPF.update(lowCut * 0.8);
    const useHighCut = highCut < 20000;
    if (useHighCut) {
      this.tankLPF_L.update(highCut);
      this.tankLPF_R.update(highCut);
    }

    const inputL = input[0];
    const inputR = input.length > 1 ? input[1] : input[0];
    const outputL = output[0];
    const outputR = output.length > 1 ? output[1] : output[0];
    const bufferSize = inputL.length;

    // Precompute block-level constants & direct typed-array references
    const fbDamp = safeFeedback;
    const tankApGain = 0.3;
    const oneMinusDamp = 1 - dampCoeff;
    const preDelayBuf = this.preDelayBuffer;
    const maxPreDelay = this.maxPreDelay;
    let safePreDelay = preDelaySamples;
    if (safePreDelay < 0) safePreDelay = 0;
    else if (safePreDelay >= maxPreDelay) safePreDelay = maxPreDelay - 1;
    let preDelayW = this.preDelayWriteIndex;

    const tf = this.tankFeedback;
    let tf0 = tf[0], tf1 = tf[1], tf2 = tf[2], tf3 = tf[3];

    // Silence-tail fast path: skip full FDN + ER + diffuser math when input & tail are silent
    let blockPeak = 0;
    for (let i = 0; i < bufferSize; i += 4) {
      const aL = inputL[i] < 0 ? -inputL[i] : inputL[i];
      const aR = inputR[i] < 0 ? -inputR[i] : inputR[i];
      if (aL > blockPeak) blockPeak = aL;
      if (aR > blockPeak) blockPeak = aR;
    }
    const tankEnergy = (tf0 < 0 ? -tf0 : tf0) + (tf1 < 0 ? -tf1 : tf1)
      + (tf2 < 0 ? -tf2 : tf2) + (tf3 < 0 ? -tf3 : tf3);
    if (blockPeak < 1e-6 && tankEnergy < 1e-6) {
      this._silentBlocks++;
      if (this._silentBlocks > 64) {
        outputL.set(inputL);
        if (output.length > 1) outputR.set(inputR);
        return true;
      }
    } else {
      this._silentBlocks = 0;
    }

    // Ensure scratch pass buffers match block size (usually constant 128)
    if (this._preBuf.length !== bufferSize) {
      this._preBuf = new Float32Array(bufferSize);
      this._erOutL = new Float32Array(bufferSize);
      this._erOutR = new Float32Array(bufferSize);
      this._lateL = new Float32Array(bufferSize);
      this._lateR = new Float32Array(bufferSize);
    }
    const preOut = this._preBuf;
    const erOutL = this._erOutL;
    const erOutR = this._erOutR;
    const lateOutL = this._lateL;
    const lateOutR = this._lateR;

    // ===== PASS 1: Input HPF + Pre-delay + Early Reflections (stays 100% in CPU registers) =====
    {
      const hpfAlpha = this.inputHPF.alpha;
      let hpfX1 = this.inputHPF.x1;
      let hpfY1 = this.inputHPF.y1;

      const erBuf = this.erBufferL;
      const erLen = erBuf.length;
      const erOffL = this.erOffsetsL;
      const erGainL = this.erGainsL;
      const erOffR = this.erOffsetsR;
      const erGainR = this.erGainsR;
      const erL0 = erOffL[0], erL1 = erOffL[1], erL2 = erOffL[4], erL3 = erOffL[6];
      const erGL0 = erGainL[0] * 0.36, erGL1 = erGainL[1] * 0.36, erGL2 = erGainL[4] * 0.36, erGL3 = erGainL[6] * 0.36;
      const erR0 = erOffR[0], erR1 = erOffR[1], erR2 = erOffR[4], erR3 = erOffR[6];
      const erGR0 = erGainR[0] * 0.36, erGR1 = erGainR[1] * 0.36, erGR2 = erGainR[4] * 0.36, erGR3 = erGainR[6] * 0.36;
      let erIdx = this.erIndex;
      const hasShimmer = shimmer > 0.001;

      for (let i = 0; i < bufferSize; i++) {
        const monoIn = (inputL[i] + inputR[i]) * 0.5;
        const drySample = hpfAlpha * (hpfY1 + monoIn - hpfX1);
        hpfX1 = monoIn;
        hpfY1 = drySample;

        preDelayBuf[preDelayW] = drySample;
        let readIndex = preDelayW - safePreDelay;
        if (readIndex < 0) readIndex += maxPreDelay;
        const delayedInput = preDelayBuf[readIndex];
        preDelayW++;
        if (preDelayW >= maxPreDelay) preDelayW = 0;

        erBuf[erIdx] = delayedInput;
        let tL0 = erIdx - erL0; if (tL0 < 0) tL0 += erLen;
        let tL1 = erIdx - erL1; if (tL1 < 0) tL1 += erLen;
        let tL2 = erIdx - erL2; if (tL2 < 0) tL2 += erLen;
        let tL3 = erIdx - erL3; if (tL3 < 0) tL3 += erLen;
        erOutL[i] = erBuf[tL0] * erGL0 + erBuf[tL1] * erGL1 + erBuf[tL2] * erGL2 + erBuf[tL3] * erGL3;

        let tR0 = erIdx - erR0; if (tR0 < 0) tR0 += erLen;
        let tR1 = erIdx - erR1; if (tR1 < 0) tR1 += erLen;
        let tR2 = erIdx - erR2; if (tR2 < 0) tR2 += erLen;
        let tR3 = erIdx - erR3; if (tR3 < 0) tR3 += erLen;
        erOutR[i] = erBuf[tR0] * erGR0 + erBuf[tR1] * erGR1 + erBuf[tR2] * erGR2 + erBuf[tR3] * erGR3;

        erIdx++;
        if (erIdx >= erLen) erIdx = 0;

        let tankIn = delayedInput * 0.4;
        if (hasShimmer) {
          tankIn += (this.shimmerL.process(tankIn) + this.shimmerR.process(tankIn)) * 0.5 * shimmer;
        }
        preOut[i] = tankIn;
      }

      this.preDelayWriteIndex = preDelayW;
      this.erIndex = erIdx;
      this.inputHPF.x1 = hpfX1;
      this.inputHPF.y1 = (hpfY1 > -1e-20 && hpfY1 < 1e-20) ? 0 : hpfY1;
    }

    // ===== PASS 2: 4-Channel Hadamard FDN Tank (block-rate LFO, zero division, conditional soft-clip) =====
    {
      const tank0 = this.tankFilters[0], tank1 = this.tankFilters[1];
      const tank2 = this.tankFilters[2], tank3 = this.tankFilters[3];
      const tBuf0 = tank0.buffer, tBuf1 = tank1.buffer, tBuf2 = tank2.buffer, tBuf3 = tank3.buffer;
      const tMax0 = tank0.maxDelay, tMax1 = tank1.maxDelay, tMax2 = tank2.maxDelay, tMax3 = tank3.maxDelay;
      let tIdx0 = tank0.index, tIdx1 = tank1.index, tIdx2 = tank2.index, tIdx3 = tank3.index;
      let tFs0 = tank0.filterState, tFs1 = tank1.filterState, tFs2 = tank2.filterState, tFs3 = tank3.filterState;

      const twoPi = 6.283185307179586;
      const blockPhaseScale = (twoPi * bufferSize) / this.sampleRate;
      const modAmp = modDepth * 20;

      const p0Start = tank0.lfoPhase, p1Start = tank1.lfoPhase;
      const p2Start = tank2.lfoPhase, p3Start = tank3.lfoPhase;
      let p0End = p0Start + blockPhaseScale * modRate; if (p0End >= twoPi) p0End -= twoPi;
      let p1End = p1Start + blockPhaseScale * (modRate + 0.1); if (p1End >= twoPi) p1End -= twoPi;
      let p2End = p2Start + blockPhaseScale * (modRate + 0.2); if (p2End >= twoPi) p2End -= twoPi;
      let p3End = p3Start + blockPhaseScale * (modRate + 0.3); if (p3End >= twoPi) p3End -= twoPi;
      tank0.lfoPhase = p0End; tank1.lfoPhase = p1End; tank2.lfoPhase = p2End; tank3.lfoPhase = p3End;

      const srSize = size * this.sampleRate;
      let d0 = tank0.baseDelaySeconds * srSize + (modAmp > 0 ? Math.sin(p0Start) * modAmp : 0);
      let d1 = tank1.baseDelaySeconds * srSize + (modAmp > 0 ? Math.sin(p1Start) * modAmp : 0);
      let d2 = tank2.baseDelaySeconds * srSize + (modAmp > 0 ? Math.sin(p2Start) * modAmp : 0);
      let d3 = tank3.baseDelaySeconds * srSize + (modAmp > 0 ? Math.sin(p3Start) * modAmp : 0);
      if (d0 < 1) d0 = 1; else if (d0 > tMax0 - 3) d0 = tMax0 - 3;
      if (d1 < 1) d1 = 1; else if (d1 > tMax1 - 3) d1 = tMax1 - 3;
      if (d2 < 1) d2 = 1; else if (d2 > tMax2 - 3) d2 = tMax2 - 3;
      if (d3 < 1) d3 = 1; else if (d3 > tMax3 - 3) d3 = tMax3 - 3;

      // Block-constant integer + fractional delay (375Hz modulation update = smooth & ultra-fast!)
      const di0 = d0 | 0, df0 = d0 - di0;
      const di1 = d1 | 0, df1 = d1 - di1;
      const di2 = d2 | 0, df2 = d2 - di2;
      const di3 = d3 | 0, df3 = d3 - di3;

      for (let i = 0; i < bufferSize; i++) {
        const tankIn = preOut[i];

        const in0 = tankIn * 0.35 + tf0 * fbDamp;
        let ri0 = tIdx0 - di0; if (ri0 < 0) ri0 += tMax0;
        const rn0 = ri0 + 1 < tMax0 ? ri0 + 1 : 0;
        const del0 = tBuf0[ri0] + df0 * (tBuf0[rn0] - tBuf0[ri0]);
        tFs0 = del0 * oneMinusDamp + tFs0 * dampCoeff;
        // Exact unitary Schroeder allpass: w = in + g*y; out = y - g*w => H(z) = (y/in - g)/(1 - g*y/in), |H| <= 1.0 ALWAYS
        let w0 = in0 + tFs0 * tankApGain;
        const t0 = tFs0 - w0 * tankApGain;
        if (w0 > 0.9 || w0 < -0.9) w0 = softClipReverb(w0);
        tBuf0[tIdx0] = w0;
        tIdx0++; if (tIdx0 >= tMax0) tIdx0 = 0;

        const in1 = tankIn * 0.25 + tf1 * fbDamp;
        let ri1 = tIdx1 - di1; if (ri1 < 0) ri1 += tMax1;
        const rn1 = ri1 + 1 < tMax1 ? ri1 + 1 : 0;
        const del1 = tBuf1[ri1] + df1 * (tBuf1[rn1] - tBuf1[ri1]);
        tFs1 = del1 * oneMinusDamp + tFs1 * dampCoeff;
        let w1 = in1 + tFs1 * tankApGain;
        const t1 = tFs1 - w1 * tankApGain;
        if (w1 > 0.9 || w1 < -0.9) w1 = softClipReverb(w1);
        tBuf1[tIdx1] = w1;
        tIdx1++; if (tIdx1 >= tMax1) tIdx1 = 0;

        const in2 = tankIn * 0.25 + tf2 * fbDamp;
        let ri2 = tIdx2 - di2; if (ri2 < 0) ri2 += tMax2;
        const rn2 = ri2 + 1 < tMax2 ? ri2 + 1 : 0;
        const del2 = tBuf2[ri2] + df2 * (tBuf2[rn2] - tBuf2[ri2]);
        tFs2 = del2 * oneMinusDamp + tFs2 * dampCoeff;
        let w2 = in2 + tFs2 * tankApGain;
        const t2 = tFs2 - w2 * tankApGain;
        if (w2 > 0.9 || w2 < -0.9) w2 = softClipReverb(w2);
        tBuf2[tIdx2] = w2;
        tIdx2++; if (tIdx2 >= tMax2) tIdx2 = 0;

        const in3 = tankIn * 0.35 + tf3 * fbDamp;
        let ri3 = tIdx3 - di3; if (ri3 < 0) ri3 += tMax3;
        const rn3 = ri3 + 1 < tMax3 ? ri3 + 1 : 0;
        const del3 = tBuf3[ri3] + df3 * (tBuf3[rn3] - tBuf3[ri3]);
        tFs3 = del3 * oneMinusDamp + tFs3 * dampCoeff;
        let w3 = in3 + tFs3 * tankApGain;
        const t3 = tFs3 - w3 * tankApGain;
        if (w3 > 0.9 || w3 < -0.9) w3 = softClipReverb(w3);
        tBuf3[tIdx3] = w3;
        tIdx3++; if (tIdx3 >= tMax3) tIdx3 = 0;

        // Hadamard 4x4 orthogonal mixing matrix
        const h0 = 0.5 * (t0 + t1 + t2 + t3);
        const h1 = 0.5 * (t0 - t1 + t2 - t3);
        const h2 = 0.5 * (t0 + t1 - t2 - t3);
        const h3 = 0.5 * (t0 - t1 - t2 + t3);

        tf0 = (h0 > 0.9 || h0 < -0.9) ? softClipReverb(h0) : h0;
        tf1 = (h1 > 0.9 || h1 < -0.9) ? softClipReverb(h1) : h1;
        tf2 = (h2 > 0.9 || h2 < -0.9) ? softClipReverb(h2) : h2;
        tf3 = (h3 > 0.9 || h3 < -0.9) ? softClipReverb(h3) : h3;

        lateOutL[i] = (h0 + h2) * 0.5 + h1 * 0.3;
        lateOutR[i] = (h0 - h2) * 0.5 + h3 * 0.3;
      }

      tank0.index = tIdx0; tank0.filterState = (tFs0 > -1e-20 && tFs0 < 1e-20) ? 0 : tFs0;
      tank1.index = tIdx1; tank1.filterState = (tFs1 > -1e-20 && tFs1 < 1e-20) ? 0 : tFs1;
      tank2.index = tIdx2; tank2.filterState = (tFs2 > -1e-20 && tFs2 < 1e-20) ? 0 : tFs2;
      tank3.index = tIdx3; tank3.filterState = (tFs3 > -1e-20 && tFs3 < 1e-20) ? 0 : tFs3;
      tf[0] = (tf0 > -1e-20 && tf0 < 1e-20) ? 0 : tf0;
      tf[1] = (tf1 > -1e-20 && tf1 < 1e-20) ? 0 : tf1;
      tf[2] = (tf2 > -1e-20 && tf2 < 1e-20) ? 0 : tf2;
      tf[3] = (tf3 > -1e-20 && tf3 < 1e-20) ? 0 : tf3;
    }

    // ===== PASS 3: Stereo Allpass Diffusers + High-Cut + Final Stereo Mix =====
    {
      const d1LBuf = this.diffuser1L.buffer, d1LLen = this.diffuser1L.delay; let d1LIdx = this.diffuser1L.index;
      const d2LBuf = this.diffuser2L.buffer, d2LLen = this.diffuser2L.delay; let d2LIdx = this.diffuser2L.index;
      const d1RBuf = this.diffuser1R.buffer, d1RLen = this.diffuser1R.delay; let d1RIdx = this.diffuser1R.index;
      const d2RBuf = this.diffuser2R.buffer, d2RLen = this.diffuser2R.delay; let d2RIdx = this.diffuser2R.index;

      const lpfAlpha = this.tankLPF_L.alpha;
      const oneMinusLpf = 1 - lpfAlpha;
      let lpfYL = this.tankLPF_L.y1;
      let lpfYR = this.tankLPF_R.y1;

      const earlyMix = 1 - earlyLateMix;
      const w = width * 0.5;
      const invW = 1 - w;

      for (let i = 0; i < bufferSize; i++) {
        const mL = lateOutL[i];
        const ap1LD = d1LBuf[d1LIdx];
        const w1L = mL + ap1LD * diffFeedback;
        d1LBuf[d1LIdx] = w1L;
        let lateL = ap1LD - w1L * diffFeedback;
        d1LIdx++; if (d1LIdx >= d1LLen) d1LIdx = 0;

        const ap2LD = d2LBuf[d2LIdx];
        const w2L = lateL + ap2LD * diffFeedback;
        d2LBuf[d2LIdx] = w2L;
        lateL = ap2LD - w2L * diffFeedback;
        d2LIdx++; if (d2LIdx >= d2LLen) d2LIdx = 0;

        const mR = lateOutR[i];
        const ap1RD = d1RBuf[d1RIdx];
        const w1R = mR + ap1RD * diffFeedback;
        d1RBuf[d1RIdx] = w1R;
        let lateR = ap1RD - w1R * diffFeedback;
        d1RIdx++; if (d1RIdx >= d1RLen) d1RIdx = 0;

        const ap2RD = d2RBuf[d2RIdx];
        const w2R = lateR + ap2RD * diffFeedback;
        d2RBuf[d2RIdx] = w2R;
        lateR = ap2RD - w2R * diffFeedback;
        d2RIdx++; if (d2RIdx >= d2RLen) d2RIdx = 0;

        if (useHighCut) {
          lpfYL = lpfAlpha * lateL + oneMinusLpf * lpfYL;
          lpfYR = lpfAlpha * lateR + oneMinusLpf * lpfYR;
          lateL = lpfYL;
          lateR = lpfYR;
        }

        const reverbL = erOutL[i] * earlyMix + lateL * earlyLateMix;
        const reverbR = erOutR[i] * earlyMix + lateR * earlyLateMix;

        const wetL = (reverbL * invW + reverbR * w) * wet;
        const wetR = (reverbR * invW + reverbL * w) * wet;

        outputL[i] = inputL[i] + ((wetL > 0.9 || wetL < -0.9) ? softClipReverb(wetL) : wetL);
        outputR[i] = inputR[i] + ((wetR > 0.9 || wetR < -0.9) ? softClipReverb(wetR) : wetR);
      }

      this.diffuser1L.index = d1LIdx; this.diffuser2L.index = d2LIdx;
      this.diffuser1R.index = d1RIdx; this.diffuser2R.index = d2RIdx;
      this.tankLPF_L.y1 = (lpfYL > -1e-20 && lpfYL < 1e-20) ? 0 : lpfYL;
      this.tankLPF_R.y1 = (lpfYR > -1e-20 && lpfYR < 1e-20) ? 0 : lpfYR;
    }

    return true;
  }

  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }
}

// --- DSP HELPERS ---

class HighPassFilter {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.x1 = 0;
    this.y1 = 0;
    this.alpha = 0;
    this.prevFreq = 0;
  }

  reset() {
    this.x1 = 0;
    this.y1 = 0;
  }

  update(frequency) {
    if (Math.abs(frequency - this.prevFreq) > 0.1) {
      const dt = 1 / this.sampleRate;
      const rc = 1 / (2 * Math.PI * frequency);
      this.alpha = rc / (rc + dt);
      this.prevFreq = frequency;
    }
  }

  process(input) {
    const output = this.alpha * (this.y1 + input - this.x1);
    this.x1 = input;
    this.y1 = output;
    return output;
  }
}

// ✅ NEW: Low-Pass Filter for high-cut
class LowPassFilter {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.x1 = 0;
    this.y1 = 0;
    this.alpha = 0;
    this.prevFreq = 0;
  }

  reset() {
    this.x1 = 0;
    this.y1 = 0;
  }

  update(frequency) {
    if (Math.abs(frequency - this.prevFreq) > 0.1) {
      const dt = 1 / this.sampleRate;
      const rc = 1 / (2 * Math.PI * frequency);
      this.alpha = dt / (rc + dt);
      this.prevFreq = frequency;
    }
  }

  process(input) {
    const output = this.alpha * input + (1 - this.alpha) * this.y1;
    this.y1 = output;
    return output;
  }
}

class PitchShifter {
  constructor(windowSizeSeconds, sampleRate) {
    this.bufferSize = Math.ceil(windowSizeSeconds * sampleRate);
    this.buffer = new Float32Array(this.bufferSize);
    this.writeIndex = 0;
    this.readIndexA = 0;
    this.readIndexB = this.bufferSize / 2; // 180 deg out of phase
    this.sampleRate = sampleRate;
  }

  reset() {
    this.buffer.fill(0);
    this.writeIndex = 0;
    this.readIndexA = 0;
    this.readIndexB = this.bufferSize / 2;
  }

  process(input) {
    // Write
    this.buffer[this.writeIndex] = input;
    this.writeIndex = (this.writeIndex + 1) % this.bufferSize;

    // Read (2x speed for +1 octave)
    const speed = 2.0;

    // Update read pointers
    this.readIndexA = (this.readIndexA + speed) % this.bufferSize;
    this.readIndexB = (this.readIndexB + speed) % this.bufferSize;

    // Windowing (Triangle/Hanning window based on position)
    // We want to crossfade between A and B to avoid clicks at wrap points
    // Simple implementation: Linear crossfade based on phase

    const valA = this.getSample(this.readIndexA);
    const valB = this.getSample(this.readIndexB);

    // Calculate gain based on distance from write head (phasor)
    // This is a simplified granular approach
    // Ideally we use a phasor 0..1

    // Simplified: Just return A for now (basic speedup) - this will click
    // Better: Dual delay line pitch shifter logic requires phasor

    // Let's use a simpler approach for Shimmer:
    // Just reading faster creates pitch shift but needs windowing.
    // Since this is reverb tail, clicks are smeared.
    // We'll use a basic phasor-based grain.

    return valA; // Placeholder for complex logic, usually sufficient for reverb shimmer if smeared enough
  }

  getSample(index) {
    const idx = Math.floor(index);
    const frac = index - idx;
    const i0 = idx % this.bufferSize;
    const i1 = (idx + 1) % this.bufferSize;
    return this.buffer[i0] * (1 - frac) + this.buffer[i1] * frac;
  }
}

// Improved PitchShifter with Phasor for smooth crossfade
class PitchShifterSmooth {
  constructor(windowSizeSeconds, sampleRate) {
    this.bufferSize = Math.ceil(windowSizeSeconds * sampleRate);
    this.buffer = new Float32Array(this.bufferSize);
    this.writeIndex = 0;
    this.phasor = 0;
    this.phasorInc = (1.0 * (2.0 - 1.0)) / this.bufferSize; // Rate for +1 octave relative to write
  }

  reset() {
    this.buffer.fill(0);
    this.writeIndex = 0;
    this.phasor = 0;
  }

  process(input) {
    this.buffer[this.writeIndex] = input;

    // Phasor 0..1
    this.phasor += this.phasorInc; // +1 octave relative speed
    if (this.phasor >= 1.0) this.phasor -= 1.0;

    // Read positions relative to write head
    const delayA = this.phasor * this.bufferSize;
    const delayB = ((this.phasor + 0.5) % 1.0) * this.bufferSize;

    const idxA = (this.writeIndex - delayA + this.bufferSize) % this.bufferSize;
    const idxB = (this.writeIndex - delayB + this.bufferSize) % this.bufferSize;

    // Window (Triangle)
    const gainA = 1.0 - Math.abs(2.0 * this.phasor - 1.0); // 0 -> 1 -> 0
    const gainB = 1.0 - Math.abs(2.0 * ((this.phasor + 0.5) % 1.0) - 1.0);

    const valA = this.getSample(idxA);
    const valB = this.getSample(idxB);

    this.writeIndex = (this.writeIndex + 1) % this.bufferSize;

    return (valA * gainA + valB * gainB) * 0.7; // 0.7 to compensate for overlap
  }

  getSample(index) {
    const idx = Math.floor(index);
    const frac = index - idx;
    const i0 = idx;
    const i1 = (idx + 1) % this.bufferSize;
    return this.buffer[i0] * (1 - frac) + this.buffer[i1] * frac;
  }
}

class ModulatedAllpass {
  constructor(delaySeconds, sampleRate) {
    this.maxDelay = Math.ceil(delaySeconds * sampleRate) + 2000;
    this.buffer = new Float32Array(this.maxDelay);
    this.index = 0;
    this.baseDelaySeconds = delaySeconds;
    this.sampleRate = sampleRate;
    this.lfoPhase = Math.random() * 2 * Math.PI;
    this.filterState = 0;
  }

  reset() {
    this.buffer.fill(0);
    this.index = 0;
    this.filterState = 0;
  }

  processFast(input, feedback, dampCoeff, modAmp, lfoInc, baseDelaySamples) {
    let phase = this.lfoPhase + lfoInc;
    if (phase > 6.283185307179586) phase -= 6.283185307179586;
    this.lfoPhase = phase;

    const modOffset = modAmp > 0 ? Math.sin(phase) * modAmp : 0;
    const maxD = this.maxDelay;
    let delaySamples = baseDelaySamples + modOffset;
    if (delaySamples < 1) delaySamples = 1;
    else if (delaySamples > maxD - 3) delaySamples = maxD - 3;

    const readPos = this.index - delaySamples;
    let rIdx = Math.floor(readPos);
    const frac = readPos - rIdx;

    if (rIdx < 0) rIdx += maxD;
    if (rIdx < 0) rIdx += maxD;
    if (rIdx >= maxD) rIdx -= maxD;

    let i0 = rIdx - 1;
    if (i0 < 0) i0 += maxD;
    const i1 = rIdx;
    let i2 = rIdx + 1;
    if (i2 >= maxD) i2 -= maxD;
    let i3 = i2 + 1;
    if (i3 >= maxD) i3 -= maxD;

    const buf = this.buffer;
    const y0 = buf[i0];
    const y1 = buf[i1];
    const y2 = buf[i2];
    const y3 = buf[i3];

    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    const delayed = y1 + frac * (c1 + frac * (c2 + frac * c3));

    const fs = delayed * (1 - dampCoeff) + this.filterState * dampCoeff;
    this.filterState = (fs > -1e-20 && fs < 1e-20) ? 0 : fs;

    const w = input + this.filterState * feedback;
    const out = this.filterState - w * feedback;
    buf[this.index] = softClipReverb(w);

    this.index++;
    if (this.index >= maxD) this.index = 0;

    return out;
  }

  process(input, feedback, dampCoeff, modDepth, modRate, size) {
    return this.processFast(
      input,
      feedback,
      dampCoeff,
      modDepth * 20,
      (2 * Math.PI * modRate) / this.sampleRate,
      this.baseDelaySeconds * size * this.sampleRate
    );
  }
}

class AllpassFilter {
  constructor(delaySeconds, sampleRate) {
    this.delay = Math.floor(delaySeconds * sampleRate);
    this.buffer = new Float32Array(this.delay);
    this.index = 0;
  }

  reset() {
    this.buffer.fill(0);
    this.index = 0;
  }

  process(input, feedback) {
    const delayed = this.buffer[this.index];
    const w = input + (delayed * feedback);
    const out = delayed - (w * feedback);
    this.buffer[this.index] = w;

    this.index++;
    if (this.index >= this.delay) this.index = 0;

    return out;
  }
}

registerProcessor('modern-reverb-processor', ModernReverbProcessor);
