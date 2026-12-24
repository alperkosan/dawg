/**
 * COMPRESSOR PROCESSOR v2.0
 *
 * Professional dynamic range compressor with advanced detection modes
 * - Peak/RMS detection modes (SSL G-Comp / 1176 style)
 * - Lookahead for transient-perfect compression
 * - Sidechain filter with HPF/LPF
 * - Upward compression (OTT/Multiband style)
 * - Program-dependent release
 * - Stereo link with independent or linked processing
 *
 * NEW IN v2.0:
 * ✅ RMS detection mode (window-based averaging like SSL/API)
 * ✅ Detection mode parameter (0=Peak, 1=RMS)
 * ✅ RMS window size control (1-50ms)
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';

const FET_REST = fastTanh(0.2);
const FET_SLOPE = 0.9 * (1 - FET_REST * FET_REST);
const MAKEUP_SECONDS = 4; // of sound the auto makeup looks back over

class CompressorProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -24, minValue: -60, maxValue: 0 },
      { name: 'ratio', defaultValue: 4, minValue: 1, maxValue: 20 },
      { name: 'attack', defaultValue: 0.003, minValue: 0.0001, maxValue: 1 },
      { name: 'release', defaultValue: 0.25, minValue: 0.001, maxValue: 3 },
      { name: 'knee', defaultValue: 30, minValue: 0, maxValue: 40 },
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'upwardRatio', defaultValue: 2, minValue: 1, maxValue: 20 },
      { name: 'upwardDepth', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'autoMakeup', defaultValue: 0, minValue: 0, maxValue: 1 },
      // Lookahead and stereo link
      { name: 'lookahead', defaultValue: 3, minValue: 0, maxValue: 10 },
      { name: 'stereoLink', defaultValue: 100, minValue: 0, maxValue: 100 },
      // 🎯 NEW v2.0: Detection mode (0=Peak, 1=RMS)
      { name: 'detectionMode', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'rmsWindow', defaultValue: 10, minValue: 1, maxValue: 50 }, // RMS window in ms
      // 🎯 NEW: Compressor model (0=Clean/VCA, 1=Opto, 2=FET)
      { name: 'compressorModel', defaultValue: 0, minValue: 0, maxValue: 2 },
      // 🎯 NEW: Mix/Blend control for parallel compression (0-100% wet)
      { name: 'mix', defaultValue: 100, minValue: 0, maxValue: 100 },
      // Sidechain parameters
      { name: 'scEnable', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'scGain', defaultValue: 0, minValue: -24, maxValue: 24 },
      { name: 'scFilterType', defaultValue: 1, minValue: 0, maxValue: 2 }, // 0:none 1:HPF 2:LPF
      { name: 'scFreq', defaultValue: 150, minValue: 20, maxValue: 2000 },
      { name: 'scListen', defaultValue: 0, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();

    this.sampleRate = globalThis.sampleRate || 48000;
    this.effectType = options?.processorOptions?.effectType || 'Compressor';
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;

    this.resetMakeup();

    // Per-channel state
    this.channelState = [
      {
        envelope: 0,  // Current envelope follower value
        gainReduction: 0  // Current gain reduction in dB
      },
      {
        envelope: 0,
        gainReduction: 0
      }
    ];

    // Metering (~15Hz instead of ~94Hz to minimize AudioWorklet -> Main Thread IPC pressure)
    this.meteringCounter = 0;
    this.meteringInterval = Math.max(512, Math.round(this.sampleRate / 15));

    // 3-band frequency analysis for visual metering
    // Low: 0-250Hz, Mid: 250Hz-2.5kHz, High: 2.5kHz+
    this.initBandFilters();
    this.bandLevels = { low: 0, mid: 0, high: 0 };

    this.port.onmessage = (event) => {
      this.handleMessage(event.data);
    };

    // Lookahead delay per channel
    this.delayBuf = [new Float32Array(1), new Float32Array(1)];
    this.delayIdx = [0, 0];
    this.delaySamples = 0;

    // 🎯 COMP-3: Upgraded sidechain filter state (biquad 12dB/oct)
    this.scBiquadState = [
      { x1: 0, x2: 0, y1: 0, y2: 0 },
      { x1: 0, x2: 0, y1: 0, y2: 0 }
    ];
    this.scBiquadCoeffs = null; // Cached coefficients
    this.lastScFreq = -1;
    this.lastScFilterType = -1;

    // 🎯 NEW v2.0: RMS detection buffers (circular buffer per channel)
    // Max window = 50ms at 48kHz = 2400 samples
    const maxRmsSize = Math.ceil(0.05 * this.sampleRate); // 50ms
    this.rmsBuf = [new Float32Array(maxRmsSize), new Float32Array(maxRmsSize)];
    this.rmsIdx = [0, 0];
    this.rmsSumSq = [0, 0]; // Running sum of squares
    this.rmsSize = Math.ceil(0.01 * this.sampleRate); // Default 10ms
  }

  initBandFilters() {
    const sr = this.sampleRate;

    // Simple one-pole filters for band splitting (visual only)
    this.lowpassCoeff = Math.exp(-2 * Math.PI * 250 / sr);
    this.highpassCoeff = Math.exp(-2 * Math.PI * 2500 / sr);

    // Filter states per channel
    this.filterStates = [
      { lowState: 0, highState: 0 },
      { lowState: 0, highState: 0 }
    ];
  }

  handleMessage(message) {
    const { type, data } = message;
    switch (type) {
      case 'updateSettings':
        this.settings = { ...this.settings, ...data };
        break;
      case 'bypass':
        this.bypassed = Boolean(data?.bypassed ?? message.value);
        break;
      case 'reset':
        this.resetState();
        break;
    }
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const scInput = inputs[1]; // optional sidechain

    if (!input || !input[0] || !output || !output[0]) return true;

    const blockSize = input[0].length;
    const channelCount = Math.min(input.length, output.length);

    const wetParam = this.getParam(parameters.wet, 0);
    const wet = wetParam !== undefined ? wetParam : (this.settings.wet !== undefined ? this.settings.wet : 1.0);
    // Sidechain config
    const scEnable = (this.getParam(parameters.scEnable, 0) ?? this.settings.scEnable ?? 0) >= 0.5;
    const scGainDb = this.getParam(parameters.scGain, 0) ?? (this.settings.scGain ?? 0);
    const scFilterType = Math.round(this.getParam(parameters.scFilterType, 0) ?? (this.settings.scFilterType ?? 1));
    const scFreq = this.getParam(parameters.scFreq, 0) ?? (this.settings.scFreq ?? 150);
    const scListen = (this.getParam(parameters.scListen, 0) ?? this.settings.scListen ?? 0) >= 0.5;
    const scGain = this.dbToGain(scGainDb);

    // 🎯 COMP-3: Update biquad coefficients if frequency or type changed
    if (scFreq !== this.lastScFreq || scFilterType !== this.lastScFilterType) {
      this.scBiquadCoeffs = this.calculateScBiquadCoeffs(scFreq, scFilterType);
      this.lastScFreq = scFreq;
      this.lastScFilterType = scFilterType;
    }

    if (this.bypassed) {
      for (let channel = 0; channel < channelCount; channel++) {
        output[channel].set(input[channel]);
      }
      return true;
    }

    // Accumulate band levels for metering
    let lowLevel = 0, midLevel = 0, highLevel = 0;

    // Update lookahead buffer size once per block
    const lookaheadMs = this.getParam(parameters.lookahead, 0) ?? (this.settings.lookahead ?? 3);
    const targetDelay = Math.max(0, Math.round((lookaheadMs / 1000) * this.sampleRate));
    if (targetDelay !== this.delaySamples) {
      this.delaySamples = targetDelay;
      const size = Math.max(1, targetDelay + 8);
      this.delayBuf = [new Float32Array(size), new Float32Array(size)];
      this.delayIdx = [0, 0];
    }

    const stereoLink = (this.getParam(parameters.stereoLink, 0) ?? (this.settings.stereoLink ?? 100)) / 100;

    // Hoist block-constant compressor parameters & Math.exp coefficients ONCE per 128-sample block
    const mixParam = this.getParam(parameters.mix, 0) ?? (this.settings.mix ?? 100);
    const mix = Math.max(0, Math.min(100, mixParam)) / 100 * wet; // rack mix (wet) scales the plugin mix
    const dryMix = 1 - mix;

    const threshold = this.getParam(parameters.threshold, 0) ?? this.settings.threshold ?? -24;
    const ratio = this.getParam(parameters.ratio, 0) || this.settings.ratio || 4;
    let attack = this.getParam(parameters.attack, 0) || this.settings.attack || 0.003;
    let release = this.getParam(parameters.release, 0) || this.settings.release || 0.25;
    let knee = this.getParam(parameters.knee, 0) ?? this.settings.knee ?? 30;
    const upwardRatio = this.getParam(parameters.upwardRatio, 0) || this.settings.upwardRatio || 2;
    const upwardDepth = this.getParam(parameters.upwardDepth, 0) ?? this.settings.upwardDepth ?? 0;
    const autoMakeup = this.getParam(parameters.autoMakeup, 0) ?? this.settings.autoMakeup ?? 0;
    const detectionMode = Math.round(this.getParam(parameters.detectionMode, 0) ?? this.settings.detectionMode ?? 0);
    const rmsWindowMs = this.getParam(parameters.rmsWindow, 0) ?? this.settings.rmsWindow ?? 10;
    const compressorModel = Math.round(this.getParam(parameters.compressorModel, 0) ?? this.settings.compressorModel ?? 0);

    if (compressorModel === 1) {
      attack *= 1.5;
      release *= 1.8;
      knee *= 1.2;
    } else if (compressorModel === 2) {
      attack *= 0.3;
      release *= 0.6;
      knee *= 0.5;
    }

    const targetRmsSize = Math.max(1, Math.ceil((rmsWindowMs / 1000) * this.sampleRate));
    if (targetRmsSize !== this.rmsSize) {
      this.rmsSize = Math.min(targetRmsSize, this.rmsBuf[0].length);
      this.rmsSumSq[0] = 0;
      this.rmsSumSq[1] = 0;
    }

    // Silence-block fast path (skips log10/pow/biquad on idle tracks like Kick between hits)
    let blockPeak = 0;
    for (let ch = 0; ch < channelCount; ch++) {
      const inCh = input[ch];
      for (let i = 0; i < blockSize; i++) {
        const a = inCh[i] < 0 ? -inCh[i] : inCh[i];
        if (a > blockPeak) blockPeak = a;
      }
    }
    if (blockPeak < 1e-6 && !scEnable) {
      this._silentBlocks = (this._silentBlocks || 0) + 1;
      // Only once the gain has recovered: sleeping earlier froze the reduction and squashed the next hit
      const settled = this.channelState.every((state) => !(state.gainReduction > 0.01));
      if (this._silentBlocks > 24 && settled) {
        for (let ch = 0; ch < channelCount; ch++) output[ch].fill(0);
        return true;
      }
    } else {
      this._silentBlocks = 0;
    }

    // 4-sample control-rate envelope coefficients (12kHz detector rate = 0.083ms resolution,
    // >100x faster than compressor attack times, cuts Math.log10/Math.pow calls by 4x!)
    const ctrlRate = this.sampleRate * 0.25;
    const attackCoeff = Math.exp(-1 / (attack * ctrlRate));
    const fastRel = Math.max(0.02, release * 0.25);
    const slowRel = Math.max(0.05, release * 1.5);
    const fastCoeff = Math.exp(-1 / (fastRel * ctrlRate));
    const slowCoeff = Math.exp(-1 / (slowRel * ctrlRate));
    const invRatio = 1 / ratio;
    const invUpwardRatio = 1 / upwardRatio;
    const halfKnee = knee * 0.5;
    // Auto makeup gives back the power the compression has been taking, whatever the threshold and ratio are.
    // An average over the last seconds, so the levelling between words or hits stays.
    const makeupFrom = this.makeup;
    const lost = Math.min(24, Math.max(-24, 10 * Math.log10(this.powerIn / this.powerOut)));
    this.makeup = autoMakeup > 0 ? Math.pow(10, (lost * autoMakeup) / 20) : 1;
    const makeupStep = (this.makeup - makeupFrom) / blockSize;
    let powerIn = 0;
    let powerOut = 0;
    const hasUpward = upwardDepth > 0;
    const useScBiquad = scFilterType !== 0 && Boolean(this.scBiquadCoeffs);
    const scC = this.scBiquadCoeffs;
    const scB0 = useScBiquad ? scC.b0 : 1, scB1 = useScBiquad ? scC.b1 : 0, scB2 = useScBiquad ? scC.b2 : 0;
    const scA1 = useScBiquad ? scC.a1 : 0, scA2 = useScBiquad ? scC.a2 : 0;
    const lpCoeff = this.lowpassCoeff;
    const oneMinusLp = 1 - lpCoeff;
    const hpCoeff = this.highpassCoeff;
    const oneMinusHp = 1 - hpCoeff;

    for (let channel = 0; channel < channelCount; channel++) {
      const inputChannel = input[channel];
      const outputChannel = output[channel];
      const filterState = this.filterStates[channel] || this.filterStates[0];
      const state = this.channelState[channel] || this.channelState[0];
      const otherState = this.channelState[channel ^ 1];
      const scState = this.scBiquadState[channel] || this.scBiquadState[0];
      let scX1 = scState.x1, scX2 = scState.x2, scY1 = scState.y1, scY2 = scState.y2;
      let env = state.envelope;
      let lastGainLin = state.lastGainLin !== undefined ? state.lastGainLin : 1.0;
      let lowSt = filterState.lowState;
      let highSt = filterState.highState;
      const dBuf = this.delayBuf[channel];
      const dSize = dBuf.length;
      const delaySamps = this.delaySamples;
      let di = this.delayIdx[channel] | 0;
      const scCh = (scEnable && scInput && scInput[channel]) ? scInput[channel] : null;
      // Unlinked reduction of the other channel (linked values would feed back and latch)
      const otherGr = otherState ? (otherState.ownGainReduction || 0) : 0;
      const rmsBuf = detectionMode === 1 ? this.rmsBuf[channel] : null;
      let rmsIdx = detectionMode === 1 ? this.rmsIdx[channel] : 0;
      let sumSq = detectionMode === 1 ? this.rmsSumSq[channel] : 0;
      const rmsSize = this.rmsSize;

      let ctrlPeak = 0;
      let curGain = lastGainLin;
      let gainStep = 0;

      for (let i = 0; i < blockSize; i++) {
        const drySample = inputChannel[i];

        // Sidechain detection sample (inlined Direct Form I biquad)
        let detect = (scCh && scCh.length > i) ? scCh[i] * scGain : drySample;
        if (useScBiquad) {
          const y = scB0 * detect + scB1 * scX1 + scB2 * scX2 - scA1 * scY1 - scA2 * scY2;
          scX2 = scX1; scX1 = detect; scY2 = scY1; scY1 = y;
          detect = y;
        }

        // Write to lookahead buffer and read delayed sample
        dBuf[di] = drySample;
        let readIndex = di - delaySamps;
        if (readIndex < 0) readIndex += dSize;
        const delayedSample = dBuf[readIndex];
        di++;
        if (di >= dSize) di = 0;

        if (scListen) {
          outputChannel[i] = detect;
          continue;
        }

        if (detectionMode === 1) {
          const oldSample = rmsBuf[rmsIdx];
          sumSq += (detect * detect) - (oldSample * oldSample);
          if (sumSq < 0) sumSq = 0;
          rmsBuf[rmsIdx] = detect;
          rmsIdx++;
          if (rmsIdx >= rmsSize) rmsIdx = 0;
        } else {
          const absDet = detect < 0 ? -detect : detect;
          if (absDet > ctrlPeak) ctrlPeak = absDet;
        }

        // Compute envelope & gain reduction once every 4 samples (12kHz control rate)
        if ((i & 3) === 0) {
          let inputLevel;
          if (detectionMode === 1) {
            const rmsValue = Math.sqrt(sumSq / rmsSize);
            inputLevel = rmsValue > 0.00001 ? 20 * Math.log10(rmsValue) : -100;
          } else {
            inputLevel = ctrlPeak > 0.00001 ? 20 * Math.log10(ctrlPeak) : -100;
            ctrlPeak = 0;
          }

          if (inputLevel > env) {
            env = attackCoeff * env + (1 - attackCoeff) * inputLevel;
          } else {
            const delta = env - inputLevel;
            const weight = delta > 20 ? 1 : (delta < 0 ? 0 : delta * 0.05);
            const relCoeff = slowCoeff * (1 - weight) + fastCoeff * weight;
            env = relCoeff * env + (1 - relCoeff) * inputLevel;
          }

          let gainChange = 0;
          if (knee > 0 && env > (threshold - halfKnee) && env < (threshold + halfKnee)) {
            const kneeRange = env - threshold + halfKnee;
            gainChange = (kneeRange * kneeRange) / (2 * knee) * (invRatio - 1);
          } else if (env > threshold) {
            gainChange = (threshold - env) * (1 - invRatio);
          }

          if (upwardDepth > 0 && env < threshold) {
            gainChange += (threshold - env) * (1 - invUpwardRatio) * upwardDepth;
          }

          // Stereo link: pull this channel towards the louder channel's reduction
          const ownGr = gainChange < 0 ? -gainChange : 0;
          state.ownGainReduction = ownGr;
          const linkExtra = otherGr > ownGr ? (otherGr - ownGr) * stereoLink : 0;
          state.gainReduction = ownGr + linkExtra;

          const totalDb = gainChange - linkExtra;
          const targetGainLin = (!hasUpward && totalDb > -0.001 && totalDb < 0.001)
            ? 1.0
            : Math.pow(10, totalDb * 0.05);
          gainStep = (targetGainLin - curGain) * 0.25;

          // Subsample 3-band visual meter (every 4th sample is plenty for 15Hz UI bars)
          const absSample = drySample < 0 ? -drySample : drySample;
          lowSt = lpCoeff * lowSt + oneMinusLp * absSample;
          lowLevel += lowSt;
          const highpassInput = absSample - highSt;
          highSt = hpCoeff * highSt + oneMinusHp * absSample;
          const absHp = highpassInput < 0 ? -highpassInput : highpassInput;
          highLevel += absHp;
          const midVal = absSample - lowSt * 0.5 - absHp * 0.5;
          if (midVal > 0) midLevel += midVal;
        }

        curGain += gainStep;
        const pressed = delayedSample * curGain;
        powerIn += delayedSample * delayedSample;
        powerOut += pressed * pressed;
        let wetSample = pressed * (makeupFrom + makeupStep * i);
        if (compressorModel !== 0) {
          wetSample = this.applyModelSaturation(wetSample, compressorModel);
        }

        // Dry path uses the lookahead-delayed sample so parallel mix stays phase aligned
        outputChannel[i] = delayedSample * dryMix + wetSample * mix;
      }

      this.delayIdx[channel] = di;
      state.envelope = Number.isFinite(env) ? env : -100;
      state.lastGainLin = Number.isFinite(curGain) ? curGain : 1.0;
      filterState.lowState = lowSt;
      filterState.highState = highSt;
      if (useScBiquad) {
        if (!Number.isFinite(scY1)) { scX1 = scX2 = scY1 = scY2 = 0; }
        scState.x1 = scX1; scState.x2 = scX2;
        scState.y1 = (scY1 > -1e-20 && scY1 < 1e-20) ? 0 : scY1;
        scState.y2 = (scY2 > -1e-20 && scY2 < 1e-20) ? 0 : scY2;
      }
      if (detectionMode === 1) {
        this.rmsIdx[channel] = rmsIdx;
        this.rmsSumSq[channel] = sumSq;
      }
    }

    // The average grows to MAKEUP_SECONDS, so the makeup is right soon after the sound starts; silence is not counted
    if (powerIn > 1e-7 * blockSize) {
      this.powerTime = Math.min(MAKEUP_SECONDS, this.powerTime + blockSize / this.sampleRate);
      const keep = 1 - blockSize / this.sampleRate / this.powerTime;
      this.powerIn = this.powerIn * keep + powerIn;
      this.powerOut = this.powerOut * keep + powerOut;
    }

    // Average band levels (accumulated every 4th sample)
    const sampleCount = (blockSize >> 2) * channelCount;
    this.bandLevels.low = lowLevel / sampleCount;
    this.bandLevels.mid = midLevel / sampleCount;
    this.bandLevels.high = highLevel / sampleCount;

    // Send GR metering data periodically
    this.meteringCounter += blockSize;
    if (this.meteringCounter >= this.meteringInterval) {
      this.meteringCounter = 0;

      // Send average GR from both channels
      const avgGR = (this.channelState[0].gainReduction + (this.channelState[1]?.gainReduction || 0)) / channelCount;

      // Convert band levels to dB for display
      const lowDb = this.gainToDb(this.bandLevels.low);
      const midDb = this.gainToDb(this.bandLevels.mid);
      const highDb = this.gainToDb(this.bandLevels.high);

      // Calculate sidechain signal level for visualization
      let scLevelDb = -Infinity;
      if (scEnable && scInput && scInput[0] && scInput[0].length > 0) {
        let scSumSq = 0;
        const scChannel = scInput[0];
        for (let i = 0; i < Math.min(blockSize, scChannel.length); i++) {
          scSumSq += scChannel[i] * scChannel[i];
        }
        const scRms = Math.sqrt(scSumSq / blockSize);
        scLevelDb = scRms > 0 ? 20 * Math.log10(scRms * Math.pow(10, scGainDb / 20)) : -Infinity;
      }

      this.port.postMessage({
        type: 'metering',
        gr: Math.abs(avgGR), // Overall GR (positive value)
        scLevel: isFinite(scLevelDb) ? scLevelDb : null, // Sidechain signal level in dB
        bands: {
          low: Math.max(0, lowDb + 60), // Normalize to 0-60 range
          mid: Math.max(0, midDb + 60),
          high: Math.max(0, highDb + 60)
        }
      });
    }

    return true;
  }

  processEffect(sample, channel, parameters, stereoLink = 1, detectorSample = undefined) {
    const threshold = this.getParam(parameters.threshold, 0) || this.settings.threshold || -24;
    const ratio = this.getParam(parameters.ratio, 0) || this.settings.ratio || 4;
    let attack = this.getParam(parameters.attack, 0) || this.settings.attack || 0.003;
    let release = this.getParam(parameters.release, 0) || this.settings.release || 0.25;
    let knee = this.getParam(parameters.knee, 0) || this.settings.knee || 30;
    const upwardRatio = this.getParam(parameters.upwardRatio, 0) || this.settings.upwardRatio || 2;
    const upwardDepth = this.getParam(parameters.upwardDepth, 0) || this.settings.upwardDepth || 0;
    const autoMakeup = this.getParam(parameters.autoMakeup, 0) || this.settings.autoMakeup || 0;

    // 🎯 NEW v2.0: Detection mode (Peak vs RMS)
    const detectionMode = Math.round(this.getParam(parameters.detectionMode, 0) ?? this.settings.detectionMode ?? 0);
    const rmsWindowMs = this.getParam(parameters.rmsWindow, 0) ?? this.settings.rmsWindow ?? 10;

    // 🎯 NEW: Compressor model (0=Clean/VCA, 1=Opto, 2=FET)
    const compressorModel = Math.round(this.getParam(parameters.compressorModel, 0) ?? this.settings.compressorModel ?? 0);

    // Apply model characteristics (modify attack/release/knee based on model)
    if (compressorModel === 1) {
      // OPTO (LA-2A style): Smooth, musical, slower attack/release
      attack = attack * 1.5; // Slower attack (photocell response)
      release = release * 1.8; // Slower, more musical release
      knee = knee * 1.2; // Softer knee for transparency
    } else if (compressorModel === 2) {
      // FET (1176 style): Aggressive, fast, punchy
      attack = attack * 0.3; // Much faster attack (FET transistors)
      release = release * 0.6; // Faster release
      knee = knee * 0.5; // Harder knee (more aggressive)
    }
    // Model 0 (Clean/VCA): Use parameters as-is (transparent, precise)

    const state = this.channelState[channel] || this.channelState[0];

    // Update RMS window size if changed
    const targetRmsSize = Math.max(1, Math.ceil((rmsWindowMs / 1000) * this.sampleRate));
    if (targetRmsSize !== this.rmsSize) {
      this.rmsSize = Math.min(targetRmsSize, this.rmsBuf[0].length); // Clamp to max buffer
      // Reset RMS calculation when window size changes
      this.rmsSumSq[0] = 0;
      this.rmsSumSq[1] = 0;
    }

    // 🎯 NEW v2.0: Calculate detection level (Peak or RMS)
    const levelSample = (detectorSample !== undefined) ? detectorSample : sample;
    let inputLevel;

    if (detectionMode === 1) {
      // RMS DETECTION (SSL G-Comp / API style)
      // Use circular buffer to maintain running RMS window
      const rmsBuf = this.rmsBuf[channel];
      const rmsIdx = this.rmsIdx[channel];
      const oldSample = rmsBuf[rmsIdx];
      const newSample = levelSample;

      // Update running sum: remove old sample, add new sample
      this.rmsSumSq[channel] += (newSample * newSample) - (oldSample * oldSample);
      this.rmsSumSq[channel] = Math.max(0, this.rmsSumSq[channel]); // Prevent negative drift

      // Store new sample
      rmsBuf[rmsIdx] = newSample;
      this.rmsIdx[channel] = (rmsIdx + 1) % this.rmsSize;

      // Calculate RMS and convert to dB
      const rmsValue = Math.sqrt(this.rmsSumSq[channel] / this.rmsSize);
      inputLevel = this.gainToDb(Math.max(rmsValue, 0.00001));
    } else {
      // PEAK DETECTION (1176 / FET style)
      inputLevel = this.gainToDb(Math.abs(levelSample));
    }

    // Envelope follower with program-dependent release
    const attackCoeff = Math.exp(-1 / (attack * this.sampleRate));
    // Two-release model: fast for transients, slow for sustained
    const fastRel = Math.max(0.02, release * 0.25);
    const slowRel = Math.max(0.05, release * 1.5);
    const fastCoeff = Math.exp(-1 / (fastRel * this.sampleRate));
    const slowCoeff = Math.exp(-1 / (slowRel * this.sampleRate));

    if (inputLevel > state.envelope) {
      state.envelope = attackCoeff * state.envelope + (1 - attackCoeff) * inputLevel;
    } else {
      // Blend fast/slow based on how far below envelope we are
      const delta = (state.envelope - inputLevel);
      const weight = Math.max(0, Math.min(1, delta / 20)); // 0..1 over ~20dB
      const relCoeff = slowCoeff * (1 - weight) + fastCoeff * weight;
      state.envelope = relCoeff * state.envelope + (1 - relCoeff) * inputLevel;
    }

    // Calculate gain changes (both up and down)
    let gainChange = 0;

    // DOWNWARD COMPRESSION (normal) - reduces signals ABOVE threshold
    if (knee > 0 && state.envelope > (threshold - knee / 2) && state.envelope < (threshold + knee / 2)) {
      // Soft knee
      const kneeRange = state.envelope - threshold + knee / 2;
      gainChange = (kneeRange * kneeRange) / (2 * knee) * (1 / ratio - 1);
    } else if (state.envelope > threshold) {
      // Above threshold - reduce
      gainChange = (threshold - state.envelope) * (1 - 1 / ratio);
    }

    // UPWARD COMPRESSION (OTT style) - boosts signals BELOW threshold
    if (upwardDepth > 0 && state.envelope < threshold) {
      const belowThreshold = threshold - state.envelope;
      const upwardGain = belowThreshold * (1 - 1 / upwardRatio) * upwardDepth;
      gainChange += upwardGain; // Add upward gain
    }

    // Stereo link (average GR across channels if enabled)
    let grDb = Math.abs(gainChange);
    if (stereoLink > 0 && this.channelState.length >= 2) {
      const other = this.channelState[(channel ^ 1)]?.gainReduction || grDb;
      grDb = grDb * stereoLink + other * (1 - stereoLink);
    }
    state.gainReduction = grDb; // For metering

    // Auto-makeup gain: compensate for average gain reduction
    // Simple formula: makeup = threshold / ratio (approximate)
    let makeupGain = 0;
    if (autoMakeup > 0) {
      makeupGain = Math.abs(threshold / ratio) * autoMakeup;
      gainChange += makeupGain;
    }

    // Apply total gain change
    const gain = this.dbToGain(gainChange - (grDb - Math.abs(gainChange))); // apply linked GR if any
    let output = sample * gain;

    // 🎯 COMP-1: Apply model-specific saturation for analog character
    output = this.applyModelSaturation(output, compressorModel);

    return output;
  }

  // Utility functions
  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }

  gainToDb(gain) {
    return 20 * Math.log10(Math.max(gain, 0.00001));
  }

  dbToGain(db) {
    return Math.pow(10, db / 20);
  }

  // 🎯 COMP-3: Calculate biquad coefficients for 12dB/oct HPF or LPF
  calculateScBiquadCoeffs(freq, filterType) {
    const clampedFreq = Math.max(20, Math.min(2000, freq));
    const omega = 2 * Math.PI * clampedFreq / this.sampleRate;
    const cosOmega = Math.cos(omega);
    const sinOmega = Math.sin(omega);
    const Q = 0.707; // Butterworth Q for flat response
    const alpha = sinOmega / (2 * Q);

    let b0, b1, b2, a0, a1, a2;

    if (filterType === 1) {
      // HPF (High-pass filter)
      b0 = (1 + cosOmega) / 2;
      b1 = -(1 + cosOmega);
      b2 = (1 + cosOmega) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosOmega;
      a2 = 1 - alpha;
    } else if (filterType === 2) {
      // LPF (Low-pass filter)
      b0 = (1 - cosOmega) / 2;
      b1 = 1 - cosOmega;
      b2 = (1 - cosOmega) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosOmega;
      a2 = 1 - alpha;
    } else {
      // Passthrough
      return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };
    }

    // Pre-normalize by a0
    return {
      b0: b0 / a0,
      b1: b1 / a0,
      b2: b2 / a0,
      a1: a1 / a0,
      a2: a2 / a0
    };
  }

  // 🎯 COMP-3: Apply biquad filter to sidechain signal
  applyScBiquad(sample, channel) {
    const c = this.scBiquadCoeffs;
    const s = this.scBiquadState[channel];

    // Direct Form I
    const y = c.b0 * sample + c.b1 * s.x1 + c.b2 * s.x2
      - c.a1 * s.y1 - c.a2 * s.y2;

    // Update state
    s.x2 = s.x1;
    s.x1 = sample;
    s.y2 = s.y1;
    s.y1 = y;

    // Safety clamp
    if (!isFinite(y)) {
      s.x1 = s.x2 = s.y1 = s.y2 = 0;
      return sample;
    }

    return y;
  }

  // 🎯 NEW COMP-1: Model-specific saturation for authentic analog character
  // VCA (0): No saturation - clean, transparent
  // Opto (1): Soft photocell saturation (LA-2A style) - smooth, musical
  // FET (2): Aggressive transistor saturation (1176 style) - punchy, colored
  /**
   * What the circuit adds: nothing at low level, more as it gets louder. Both curves pass quiet sound
   * unchanged and bend without a corner at zero, which would be heard as grit on fades.
   */
  applyModelSaturation(sample, model) {
    if (model === 1) return fastTanh(sample * 0.6) / 0.6; // opto: soft, symmetric tubes
    if (model === 2) return (fastTanh(sample * 0.9 + 0.2) - FET_REST) / FET_SLOPE; // FET: leans to one side
    return sample; // VCA: clean
  }

  resetMakeup() {
    this.makeup = 1;
    // Starts as if a little uncompressed sound had passed, so the first hit does not swing it
    this.powerTime = 0.1;
    this.powerIn = this.powerOut = 0.01 * 0.1 * this.sampleRate;
  }

  resetState() {
    this.resetMakeup();
    this.channelState.forEach(state => {
      state.envelope = 0;
      state.gainReduction = 0;
    });
  }
}

registerProcessor('compressor-processor', gated(CompressorProcessor, { hold: 4 }));
