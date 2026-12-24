/**
 * MODERN DELAY PROCESSOR
 *
 * Multi-tap stereo delay with:
 * - Independent L/R delay lines
 * - Ping-pong cross-feedback
 * - Multi-mode filtering
 * - Tape-style saturation
 * - Diffusion (allpass)
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { Oversampler } from '../oversampler.js';

class ModernDelayProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'timeLeft', defaultValue: 0.375, minValue: 0.001, maxValue: 4 },
      { name: 'timeRight', defaultValue: 0.5, minValue: 0.001, maxValue: 4 },
      { name: 'feedbackLeft', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'feedbackRight', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'pingPong', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 0.35, minValue: 0, maxValue: 1 },
      { name: 'filterFreq', defaultValue: 8000, minValue: 100, maxValue: 20000 },
      { name: 'saturation', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'diffusion', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'wobble', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'flutter', defaultValue: 0, minValue: 0, maxValue: 1 },
      // ✅ NEW: Delay model (0=Digital, 1=Tape, 2=Analog, 3=BBD)
      { name: 'delayModel', defaultValue: 0, minValue: 0, maxValue: 3 },
      // Stereo width of the echoes: 0 = mono, 1 = as they are, 2 = twice the side signal
      { name: 'width', defaultValue: 1, minValue: 0, maxValue: 2 },
      // ✅ NEW: Tempo sync (0=off, 1=on)
      { name: 'tempoSync', defaultValue: 0, minValue: 0, maxValue: 1 },
      // ✅ NEW: Note division (0=1/32, 1=1/16, 2=1/8, 3=1/4, 4=1/2, 5=1/1, 6=1/8., 7=1/4., 8=1/8t, 9=1/4t)
      { name: 'noteDivision', defaultValue: 3, minValue: 0, maxValue: 9 },
      // ✅ NEW: BPM (for tempo sync calculation)
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 400 }
    ];
  }

  constructor(options) {
    super();

    this.sampleRate = globalThis.sampleRate || 48000;
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;

    // Delay buffers (4 seconds max)
    const maxDelay = this.sampleRate * 4;
    this.delayBufferLeft = new Float32Array(maxDelay);
    this.delayBufferRight = new Float32Array(maxDelay);
    this.writeIndex = 0;

    // Filter states (one-pole lowpass)
    this.filterStateLeft = 0;
    this.filterStateRight = 0;

    // Modulation states
    this.lfoPhase = 0;
    this.flutterPhase = 0;
    this.flutterTarget = 0;
    this.flutterCurrent = 0;

    // ✅ NEW: Delay model state
    this.delayModel = 0; // 0=Digital, 1=Tape, 2=Analog, 3=BBD
    this.tapePhase = 0; // For tape wow/flutter
    this.bbdNoise = 0; // For BBD noise simulation

    // 🎯 DLY-P1: Xorshift32 PRNG state (faster than Math.random)
    this.xorshiftState = 0x12345678 + (Date.now() & 0xFFFF);

    // Diffusion (allpass filters)
    const allpassSizes = [
      Math.floor(0.0073 * this.sampleRate),
      Math.floor(0.0113 * this.sampleRate),
      Math.floor(0.0079 * this.sampleRate),
      Math.floor(0.0119 * this.sampleRate)
    ];

    this.allpassFilters = allpassSizes.map(size => ({
      buffer: new Float32Array(size),
      index: 0,
      size: size
    }));

    // Echo saturation runs at twice the sample rate, so it does not fold back (echoes come 31 samples later)
    this.satOversamplers = [new Oversampler(2), new Oversampler(2)];
    this.echo = [new Float32Array(128), new Float32Array(128)];

    // Precompute constant model filter coefficients once (avoids per-sample Math.exp)
    this.tapeFilterCoeff = Math.exp(-2 * Math.PI * 5000 / this.sampleRate);
    this.analogFilterCoeff = Math.exp(-2 * Math.PI * 8000 / this.sampleRate);
    this.bbdFilterCoeff = Math.exp(-2 * Math.PI * 6000 / this.sampleRate);
    this._meterBlocks = 0;
    this._meterL = 0;
    this._meterR = 0;
    this._silentBlocks = 0;
    this._maxSilentBlocks = Math.ceil((this.sampleRate * 4.5) / 128);

    this.port.onmessage = (event) => {
      const { type, data } = event.data;
      if (type === 'updateSettings') {
        this.settings = { ...this.settings, ...data };
      } else if (type === 'bypass') {
        this.bypassed = Boolean(data?.bypassed ?? event.data.value);
      } else if (type === 'reset' || type === 'flush') {
        // Clear all delay buffers for clean stop
        this.delayBufferLeft.fill(0);
        this.delayBufferRight.fill(0);
        this.writeIndex = 0;
        this.filterStateLeft = 0;
        this.filterStateRight = 0;
        this.allpassFilters.forEach(ap => {
          ap.buffer.fill(0);
          ap.index = 0;
        });
        this._silentBlocks = 0;
      }
    };
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

    if (!input?.[0] || !output?.[0]) return true;

    const blockSize = input[0].length;

    // Get parameters
    const timeLeft = this.getParam(parameters.timeLeft, 0) ?? this.settings.timeLeft ?? 0.375;
    const timeRight = this.getParam(parameters.timeRight, 0) ?? this.settings.timeRight ?? 0.5;
    const feedbackLeft = this.getParam(parameters.feedbackLeft, 0) ?? this.settings.feedbackLeft ?? 0.4;
    const feedbackRight = this.getParam(parameters.feedbackRight, 0) ?? this.settings.feedbackRight ?? 0.4;
    const pingPong = this.getParam(parameters.pingPong, 0) ?? this.settings.pingPong ?? 0;
    const wet = this.getParam(parameters.wet, 0) ?? this.settings.wet ?? 0.35;
    const filterFreq = this.getParam(parameters.filterFreq, 0) ?? this.settings.filterFreq ?? 8000;
    const saturation = this.getParam(parameters.saturation, 0) ?? this.settings.saturation ?? 0;
    const diffusion = this.getParam(parameters.diffusion, 0) ?? this.settings.diffusion ?? 0;
    const width = this.getParam(parameters.width, 0) ?? this.settings.width ?? 1;
    const wobble = this.getParam(parameters.wobble, 0) ?? this.settings.wobble ?? 0;
    const flutter = this.getParam(parameters.flutter, 0) ?? this.settings.flutter ?? 0;

    // ✅ NEW: Delay model and tempo sync parameters
    const delayModel = Math.floor(this.getParam(parameters.delayModel, 0) ?? this.settings.delayModel ?? 0);
    const tempoSync = this.getParam(parameters.tempoSync, 0) ?? this.settings.tempoSync ?? 0;
    const noteDivision = Math.floor(this.getParam(parameters.noteDivision, 0) ?? this.settings.noteDivision ?? 3);
    const bpm = this.getParam(parameters.bpm, 0) ?? this.settings.bpm ?? 120;

    this.delayModel = delayModel;

    if (this.bypassed) {
      output[0].set(input[0]);
      if (output[1] && input[1]) output[1].set(input[1]);
      return true;
    }

    // 🎯 PROFESSIONAL DELAY CALCULATIONS

    // ✅ NEW: Calculate delay time from tempo sync if enabled
    let effectiveTimeLeft = timeLeft;
    let effectiveTimeRight = timeRight;

    if (tempoSync > 0.5) {
      // Tempo sync mode: calculate delay time from BPM and note division
      const beatDuration = 60 / bpm; // One quarter note in seconds
      const noteDivisions = [
        beatDuration / 8,    // 1/32
        beatDuration / 4,    // 1/16
        beatDuration / 2,    // 1/8
        beatDuration,        // 1/4
        beatDuration * 2,    // 1/2
        beatDuration * 4,    // 1/1
        beatDuration * 0.75, // 1/8. (dotted)
        beatDuration * 1.5,  // 1/4. (dotted)
        beatDuration / 3,    // 1/8t (triplet)
        beatDuration * 2 / 3 // 1/4t (triplet)
      ];

      const syncTime = noteDivisions[noteDivision] || beatDuration;
      effectiveTimeLeft = syncTime;
      effectiveTimeRight = syncTime;
    }

    // Base delay samples
    const baseDelaySamplesLeft = effectiveTimeLeft * this.sampleRate;
    const baseDelaySamplesRight = effectiveTimeRight * this.sampleRate;

    // Professional filter coefficient: Pre-warped bilinear transform
    const omega = 2 * Math.PI * filterFreq / this.sampleRate;
    const filterCoeff = Math.exp(-omega);

    // 🎯 PROFESSIONAL PING-PONG: Variable cross-feedback (like Valhalla Delay)
    const straightFB = 1 - pingPong;
    const crossFB = pingPong * 0.9; // Increased for more pronounced ping-pong

    // LFO Parameters (Wobble)
    // Slow, drifting LFO: 0.5Hz - 3Hz
    const lfoFreq = 0.5 + wobble * 2.5;
    const lfoInc = (2 * Math.PI * lfoFreq) / this.sampleRate;
    // Depth: up to 5ms modulation
    const lfoDepth = wobble * 0.005 * this.sampleRate;

    // Random Parameters (Flutter)
    // Fast, erratic modulation
    const flutterSpeed = 0.002; // Rate of change for random target

    const inL = input[0];
    const inR = input[1] || input[0];
    const outL = output[0];
    const outR = output[1] || null;
    const bufL = this.delayBufferLeft;
    const bufR = this.delayBufferRight;
    const bufLen = bufL.length;
    // Mix sets the balance only: the pair keeps the same power, so turning it up does not turn the track down
    const level = 1 / Math.hypot(1 - wet, wet);
    const dry = (1 - wet) * level;
    const echo = wet * level;
    let wIdx = this.writeIndex;
    let fsL = this.filterStateLeft;
    let fsR = this.filterStateRight;

    this.meter(inL, inR);

    // Ping-pong: the sound enters on the left only, so mono material bounces too
    const toLeft = 1 - pingPong / 2;
    const acrossIn = pingPong / 2;
    const toRight = 1 - pingPong;
    // Width: how much of each side ends up on its own side and on the other one
    const own = (1 + width) / 2;
    const across = (1 - width) / 2;

    // Fast static digital delay path (no wobble/flutter/diffusion/saturation/color model):
    // skips Math.sin, xorshift, Math.floor, cubicInterpolate and modulo every sample (~7x faster)
    const isFastDigital = delayModel === 0 && wobble <= 0.0001 && flutter <= 0.0001
      && diffusion <= 0.0001 && saturation <= 0.0001;

    if (isFastDigital) {
      let dL = Math.round(baseDelaySamplesLeft);
      if (dL < 1) dL = 1;
      else if (dL >= bufLen) dL = bufLen - 1;
      let dR = Math.round(baseDelaySamplesRight);
      if (dR < 1) dR = 1;
      else if (dR >= bufLen) dR = bufLen - 1;

      const fbLL = feedbackLeft * straightFB;
      const fbLR = feedbackRight * crossFB;
      const fbRR = feedbackRight * straightFB;
      const fbRL = feedbackLeft * crossFB;

      // Silence-tail fast path: skip once input & delay tail are completely silent
      let blockPeak = 0;
      for (let i = 0; i < blockSize; i++) {
        const aL = inL[i] < 0 ? -inL[i] : inL[i];
        const aR = inR[i] < 0 ? -inR[i] : inR[i];
        if (aL > blockPeak) blockPeak = aL;
        if (aR > blockPeak) blockPeak = aR;
      }
      if (blockPeak < 1e-6 && Math.abs(fsL) < 1e-6 && Math.abs(fsR) < 1e-6) {
        this._silentBlocks++;
        if (this._silentBlocks > this._maxSilentBlocks) {
          outL.fill(0);
          if (outR) outR.fill(0);
          return true;
        }
      } else {
        this._silentBlocks = 0;
      }

      for (let i = 0; i < blockSize; i++) {
        const inputLeft = inL[i];
        const inputRight = inR[i];

        let rL = wIdx - dL;
        if (rL < 0) rL += bufLen;
        let rR = wIdx - dR;
        if (rR < 0) rR += bufLen;

        const delayedLeft = bufL[rL];
        const delayedRight = bufR[rR];

        fsL = delayedLeft + filterCoeff * (fsL - delayedLeft);
        fsR = delayedRight + filterCoeff * (fsR - delayedRight);

        let fbLeft = fsL * fbLL + fsR * fbLR;
        let fbRight = fsR * fbRR + fsL * fbRL;
        if (fbLeft > 0.95) fbLeft = 0.95; else if (fbLeft < -0.95) fbLeft = -0.95;
        if (fbRight > 0.95) fbRight = 0.95; else if (fbRight < -0.95) fbRight = -0.95;

        bufL[wIdx] = inputLeft * toLeft + inputRight * acrossIn + fbLeft;
        bufR[wIdx] = inputRight * toRight + fbRight;
        wIdx++;
        if (wIdx >= bufLen) wIdx = 0;

        outL[i] = inputLeft * dry + (fsL * own + fsR * across) * echo;
        if (outR) outR[i] = inputRight * dry + (fsR * own + fsL * across) * echo;
      }

      this.writeIndex = wIdx;
      this.filterStateLeft = (fsL > -1e-20 && fsL < 1e-20) ? 0 : fsL;
      this.filterStateRight = (fsR > -1e-20 && fsR < 1e-20) ? 0 : fsR;
      return true;
    }

    // Hoisted saturation & model constants for modulated/vintage path
    const hasSat = saturation > 0.0001;
    const satDrive = hasSat ? (1 + saturation * 30) : 1;
    // Level-matched at -14 dBFS: saturation changes the tone, not how loud the echoes are
    const satLevel = hasSat ? 0.2 / Math.tanh(satDrive * 0.2) : 1;
    // Inside the loop the colour curve has gain 1, or tape and analog echoes would grow instead of fade.
    // The makeup for the level it takes is applied to what is heard, once.
    const colour = delayModel === 1 ? 1.5 : delayModel === 2 ? 1.2 : 0;
    const makeup = colour ? colour / Math.tanh(colour) : 1;
    // Each model has its own top end; the high cut can lower it further
    const tapeCoeff = Math.max(this.tapeFilterCoeff, filterCoeff);
    const analogCoeff = Math.max(this.analogFilterCoeff, filterCoeff);
    const bbdCoeff = Math.max(this.bbdFilterCoeff, filterCoeff);
    const tapeInc = (2 * Math.PI * 0.5) / this.sampleRate;
    const hasWobble = wobble > 0.0001;
    const hasFlutter = flutter > 0.0001;
    const flutterScale = 0.002 * this.sampleRate;
    const [echoL, echoR] = this.echo;

    for (let i = 0; i < blockSize; i++) {
      const inputLeft = inL[i];
      const inputRight = inR[i];

      let wobbleMod = 0;
      if (hasWobble) {
        this.lfoPhase += lfoInc;
        if (this.lfoPhase > 6.283185307179586) this.lfoPhase -= 6.283185307179586;
        wobbleMod = Math.sin(this.lfoPhase) * lfoDepth;
      }

      let flutterMod = 0;
      if (hasFlutter) {
        if (this.xorshift() < flutterSpeed) {
          this.flutterTarget = (this.xorshift() * 2 - 1) * flutter;
        }
        this.flutterCurrent += (this.flutterTarget - this.flutterCurrent) * 0.01;
        flutterMod = this.flutterCurrent * flutterScale;
      }

      let modDelayLeft = baseDelaySamplesLeft + wobbleMod + flutterMod;
      let modDelayRight = baseDelaySamplesRight - wobbleMod + flutterMod;
      if (modDelayLeft < 1) modDelayLeft = 1; else if (modDelayLeft > bufLen - 3) modDelayLeft = bufLen - 3;
      if (modDelayRight < 1) modDelayRight = 1; else if (modDelayRight > bufLen - 3) modDelayRight = bufLen - 3;

      const delayIntLeft = modDelayLeft | 0;
      const delayFracLeft = modDelayLeft - delayIntLeft;
      const delayIntRight = modDelayRight | 0;
      const delayFracRight = modDelayRight - delayIntRight;

      let readIdxLeftBase = wIdx - delayIntLeft;
      if (readIdxLeftBase < 0) readIdxLeftBase += bufLen;
      let readIdxRightBase = wIdx - delayIntRight;
      if (readIdxRightBase < 0) readIdxRightBase += bufLen;

      let delayedLeft = this.cubicInterpolate(bufL, readIdxLeftBase, delayFracLeft);
      let delayedRight = this.cubicInterpolate(bufR, readIdxRightBase, delayFracRight);

      if (diffusion > 0) {
        const diffusionAmount = 0.3 + diffusion * 0.3;
        delayedLeft = this.processAllpass(delayedLeft, this.allpassFilters[0], diffusionAmount);
        delayedLeft = this.processAllpass(delayedLeft, this.allpassFilters[1], diffusionAmount);
        delayedRight = this.processAllpass(delayedRight, this.allpassFilters[2], diffusionAmount);
        delayedRight = this.processAllpass(delayedRight, this.allpassFilters[3], diffusionAmount);
      }

      let modelProcessedLeft = delayedLeft;
      let modelProcessedRight = delayedRight;

      if (delayModel === 1) {
        this.tapePhase += tapeInc;
        if (this.tapePhase > 6.283185307179586) this.tapePhase -= 6.283185307179586;
        modelProcessedLeft = fastTanh(delayedLeft * 1.5) / 1.5;
        modelProcessedRight = fastTanh(delayedRight * 1.5) / 1.5;
        fsL = modelProcessedLeft + tapeCoeff * (fsL - modelProcessedLeft);
        fsR = modelProcessedRight + tapeCoeff * (fsR - modelProcessedRight);
        modelProcessedLeft = fsL;
        modelProcessedRight = fsR;
      } else if (delayModel === 2) {
        modelProcessedLeft = fastTanh(delayedLeft * 1.2) / 1.2;
        modelProcessedRight = fastTanh(delayedRight * 1.2) / 1.2;
        fsL = modelProcessedLeft + analogCoeff * (fsL - modelProcessedLeft);
        fsR = modelProcessedRight + analogCoeff * (fsR - modelProcessedRight);
        modelProcessedLeft = fsL;
        modelProcessedRight = fsR;
      } else if (delayModel === 3) {
        const noise = (this.xorshift() * 2 - 1) * 0.0001;
        modelProcessedLeft = delayedLeft + noise;
        modelProcessedRight = delayedRight + noise;
        fsL = modelProcessedLeft + bbdCoeff * (fsL - modelProcessedLeft);
        fsR = modelProcessedRight + bbdCoeff * (fsR - modelProcessedRight);
        modelProcessedLeft = fsL;
        modelProcessedRight = fsR;
      } else {
        fsL = delayedLeft + filterCoeff * (fsL - delayedLeft);
        fsR = delayedRight + filterCoeff * (fsR - delayedRight);
        modelProcessedLeft = fsL;
        modelProcessedRight = fsR;
      }

      echoL[i] = modelProcessedLeft * makeup;
      echoR[i] = modelProcessedRight * makeup;

      let fbLeft = modelProcessedLeft * feedbackLeft * straightFB + modelProcessedRight * feedbackRight * crossFB;
      let fbRight = modelProcessedRight * feedbackRight * straightFB + modelProcessedLeft * feedbackLeft * crossFB;
      if (fbLeft > 0.95) fbLeft = 0.95; else if (fbLeft < -0.95) fbLeft = -0.95;
      if (fbRight > 0.95) fbRight = 0.95; else if (fbRight < -0.95) fbRight = -0.95;

      bufL[wIdx] = inputLeft * toLeft + inputRight * acrossIn + fbLeft;
      bufR[wIdx] = inputRight * toRight + fbRight;
      wIdx++;
      if (wIdx >= bufLen) wIdx = 0;
    }

    if (hasSat) {
      for (let ch = 0; ch < 2; ch++) {
        const os = this.satOversamplers[ch];
        const high = os.up(this.echo[ch]);
        for (let i = 0; i < high.length; i++) high[i] = fastTanh(high[i] * satDrive) * satLevel;
        os.down(this.echo[ch]);
      }
    }
    for (let i = 0; i < blockSize; i++) {
      const l = inL[i];
      const r = inR[i];
      outL[i] = l * dry + (echoL[i] * own + echoR[i] * across) * echo;
      if (outR) outR[i] = r * dry + (echoR[i] * own + echoL[i] * across) * echo;
    }

    this.writeIndex = wIdx;
    this.filterStateLeft = (fsL > -1e-20 && fsL < 1e-20) ? 0 : fsL;
    this.filterStateRight = (fsR > -1e-20 && fsR < 1e-20) ? 0 : fsR;

    return true;
  }

  /** Input peaks for the window's display, about 47 times a second. */
  meter(inL, inR) {
    for (let i = 0; i < inL.length; i += 2) {
      const l = Math.abs(inL[i]);
      const r = Math.abs(inR[i]);
      if (l > this._meterL) this._meterL = l;
      if (r > this._meterR) this._meterR = r;
    }
    if (++this._meterBlocks < 8) return;
    this.port.postMessage({ type: 'input', left: this._meterL, right: this._meterR });
    this._meterBlocks = 0;
    this._meterL = 0;
    this._meterR = 0;
  }

  processAllpass(input, allpass, feedback) {
    const delayed = allpass.buffer[allpass.index];
    allpass.buffer[allpass.index] = input + delayed * feedback;
    const output = delayed - input * feedback;
    allpass.index = (allpass.index + 1) % allpass.size;
    return output;
  }

  // 🎯 CUBIC INTERPOLATION: Smooth fractional delay (industry standard)
  cubicInterpolate(buffer, baseIdx, frac) {
    const len = buffer.length;
    const idx0 = (baseIdx - 1 + len) % len;
    const idx1 = baseIdx;
    const idx2 = (baseIdx + 1) % len;
    const idx3 = (baseIdx + 2) % len;

    const y0 = buffer[idx0];
    const y1 = buffer[idx1];
    const y2 = buffer[idx2];
    const y3 = buffer[idx3];

    // Catmull-Rom spline interpolation
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);

    return c0 + c1 * frac + c2 * frac * frac + c3 * frac * frac * frac;
  }

  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }

  // 🎯 DLY-P1: Xorshift32 PRNG (faster than Math.random)
  // Returns value in [0, 1) range
  xorshift() {
    let x = this.xorshiftState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.xorshiftState = x >>> 0; // Ensure unsigned
    return (this.xorshiftState & 0x7FFFFFFF) / 0x80000000;
  }
}

registerProcessor('modern-delay-processor', gated(ModernDelayProcessor, { hold: 5 }));
