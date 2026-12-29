/**
 * COMPRESSOR PROCESSOR v2.0
 *
 * Professional dynamic range compressor with advanced detection modes
 * - Peak/RMS detection modes (SSL G-Comp / 1176 style)
 * - Lookahead for transient-perfect compression
 * - Sidechain filter with HPF/LPF
 * - Upward compression (OTT/Multiband style)
 * - Linear VCA gain, optical cell or two-stage FET reduction
 * - Stereo link with independent or linked processing
 *
 * NEW IN v2.0:
 * ✅ RMS detection mode (window-based averaging like SSL/API)
 * ✅ Detection mode parameter (0=Peak, 1=RMS)
 * ✅ RMS window size control (1-50ms)
 */
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { Lookahead } from '../lookahead.js';
import { LevelMatch } from '../level-match.js';

const SILENCE = new Float32Array(128);
import { InputTap } from '../result/tap.js';

const FET_BIAS = 0.06;
const FET_REST = fastTanh(FET_BIAS);
const FET_SLOPE = 0.9 * (1 - FET_REST * FET_REST);

// At -18 LUFS, unfiltered bass and the fast FET catch higher peaks. Return a share of
// static reduction minus upward lift on the wet path, so the dry blend scales it too.
export function fixedMakeup(over, knee, invRatio, model, lift) {
  const half = knee * 0.5;
  const excess = over <= -half ? 0 : over >= half ? over : (over + half) ** 2 / (2 * knee);
  const share = model === 2 ? 0.75 : model === 1 ? 0.68 : 2 / 3;
  const db = excess * (1 - invRatio) * share - Math.max(0, -over) * lift;
  return Math.max(-12, Math.min(12, db));
}

function glide(from, target, amount) {
  return Math.abs(target - from) < 1e-7 ? target : from + (target - from) * amount;
}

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
      { name: 'makeup', defaultValue: 1, minValue: 0, maxValue: 1 },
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
    this.monitorDry = this.dryTarget = 0;
    this.monitorGain = this.gainTarget = 1;

    this.match = new LevelMatch(this.sampleRate);
    this.makeupGain = this.lastMix = null;

    // Per-channel state
    this.peakDecay = Math.exp(-1 / (0.0007 * this.sampleRate));
    this.channelState = Array.from({ length: 2 }, () => ({
      envelope: 0, // Legacy level follower for upward compression
      heldPeak: 0,
      ctrlPeak: 0,
      gain: 1, // Independent downward gain, before linking
      model: -1,
      fast: 0, slow: 0, // Opto cell conductance or FET reduction in dB
      lastGainLin: 1, // Interpolated output gain
      gainReduction: 0
    }));
    this.meter = { type: 'metering', gr: 0, scLevel: null, bands: { low: 0, mid: 0, high: 0 } };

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
    this.lookahead = new Lookahead(this.sampleRate);
    const capacity = this.lookahead.size;
    this.delayBuf = [new Float32Array(capacity), new Float32Array(capacity)];
    this.delayIdx = [0, 0];
    this._silentBlocks = 0;

    // 🎯 COMP-3: Upgraded sidechain filter state (biquad 12dB/oct)
    this.scBiquadState = [
      { x1: 0, x2: 0, y1: 0, y2: 0 },
      { x1: 0, x2: 0, y1: 0, y2: 0 }
    ];
    this.scBiquadCoeffs = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 }; // Cached coefficients
    this.lastScFreq = -1;
    this.lastScFilterType = -1;

    // 🎯 NEW v2.0: RMS detection buffers (circular buffer per channel)
    // Max window = 50ms at 48kHz = 2400 samples
    const maxRmsSize = Math.ceil(0.05 * this.sampleRate); // 50ms
    this.rmsBuf = [new Float64Array(maxRmsSize), new Float64Array(maxRmsSize)];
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
      case 'listenInput':
        this.tap?.flush();
        this.tap = message.on ? new InputTap(this.port) : null;
        if (message.drain) this.port.postMessage({ type: 'insertEnd' });
        break;
      case 'audition':
        this.preview = message.params && Object.fromEntries(Object.entries(message.params).map(([k, v]) => [k, [v]]));
        this.dryTarget = message.before ? 1 : 0;
        this.gainTarget = message.gain ?? 1;
        break;
      case 'sidechain':
        this.keyed = Boolean(message.connected);
        break;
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
    if (this.tap) this.tap.push(input, scInput, globalThis.currentFrame);
    if (this.preview) parameters = this.preview;

    const blockSize = input[0].length;
    const channelCount = Math.min(input.length, output.length);
    // Monitor only. Fade against the already delayed dry signal to avoid a time jump.
    const monitor = this.monitorDry || this.dryTarget || this.monitorGain !== 1 || this.gainTarget !== 1;
    const dry = this.monitorDry, gainFrom = this.monitorGain;
    if (monitor) {
      const fade = 1 - Math.exp(-blockSize / (0.005 * this.sampleRate));
      this.monitorDry = glide(dry, this.dryTarget, fade);
      this.monitorGain = glide(gainFrom, this.gainTarget, fade);
    }
    const dryStep = (this.monitorDry - dry) / blockSize;
    const monitorStep = (this.monitorGain - gainFrom) / blockSize;

    const wetParam = this.getParam(parameters.wet, 0);
    const wet = wetParam !== undefined ? wetParam : (this.settings.wet !== undefined ? this.settings.wet : 1.0);
    // Sidechain config
    const scEnable = (this.getParam(parameters.scEnable, 0) ?? this.settings.scEnable ?? 0) >= 0.5;
    const scGainDb = this.getParam(parameters.scGain, 0) ?? (this.settings.scGain ?? 0);
    const scFilterType = Math.round(this.getParam(parameters.scFilterType, 0) ?? (this.settings.scFilterType ?? 1));
    const scFreq = this.getParam(parameters.scFreq, 0) ?? (this.settings.scFreq ?? 150);
    const scListen = (this.getParam(parameters.scListen, 0) ?? this.settings.scListen ?? 0) >= 0.5;
    const scGain = scEnable && scGainDb !== 0 ? this.dbToGain(scGainDb) : 1;

    // 🎯 COMP-3: Update biquad coefficients if frequency or type changed
    if (scFreq !== this.lastScFreq || scFilterType !== this.lastScFilterType) {
      this.calculateScBiquadCoeffs(scFreq, scFilterType);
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

    const lookaheadMs = this.getParam(parameters.lookahead, 0) ?? (this.settings.lookahead ?? 3);
    const lookahead = this.lookahead;
    lookahead.set(Math.max(0, Math.round((lookaheadMs / 1000) * this.sampleRate)));

    const stereoLink = (this.getParam(parameters.stereoLink, 0) ?? (this.settings.stereoLink ?? 100)) / 100;

    // Hoist block-constant compressor parameters & Math.exp coefficients ONCE per 128-sample block
    const mixParam = this.getParam(parameters.mix, 0) ?? (this.settings.mix ?? 100);
    const mix = Math.max(0, Math.min(100, mixParam)) / 100 * wet; // rack mix (wet) scales the plugin mix

    const threshold = this.getParam(parameters.threshold, 0) ?? this.settings.threshold ?? -24;
    const ratio = this.getParam(parameters.ratio, 0) || this.settings.ratio || 4;
    const attack = this.getParam(parameters.attack, 0) || this.settings.attack || 0.003;
    const release = this.getParam(parameters.release, 0) || this.settings.release || 0.25;
    let knee = this.getParam(parameters.knee, 0) ?? this.settings.knee ?? 30;
    const upwardRatio = this.getParam(parameters.upwardRatio, 0) || this.settings.upwardRatio || 2;
    const upwardDepth = this.getParam(parameters.upwardDepth, 0) ?? this.settings.upwardDepth ?? 0;
    const autoMakeup = this.getParam(parameters.autoMakeup, 0) ?? this.settings.autoMakeup ?? 0;
    const detectionMode = Math.round(this.getParam(parameters.detectionMode, 0) ?? this.settings.detectionMode ?? 0);
    const rmsWindowMs = this.getParam(parameters.rmsWindow, 0) ?? this.settings.rmsWindow ?? 10;
    const compressorModel = Math.round(this.getParam(parameters.compressorModel, 0) ?? this.settings.compressorModel ?? 0);

    const opto = compressorModel === 1;
    const fet = compressorModel === 2;
    if (opto) knee *= 1.2;
    if (fet) knee *= 0.5;

    const capacity = this.rmsBuf[0].length;
    const targetRmsSize = Math.min(capacity, Math.max(1, Math.ceil((rmsWindowMs / 1000) * this.sampleRate)));
    if (detectionMode === 1 && targetRmsSize !== this.rmsSize) {
      this.rmsSize = targetRmsSize;
      for (let ch = 0; ch < 2; ch++) {
        const buf = this.rmsBuf[ch];
        let pos = this.rmsIdx[ch], sum = 0;
        for (let i = 0; i < targetRmsSize; i++) {
          if (--pos < 0) pos = capacity - 1;
          sum += buf[pos];
        }
        this.rmsSumSq[ch] = sum;
      }
    }

    const legacy = (parameters.makeup?.[0] ?? this.settings.makeup ?? 1) < 0.5;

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
      this._silentBlocks++;
      // Only once the gain has recovered: sleeping earlier froze the reduction and squashed the next hit
      const settled = this.channelState[0].gain === 1 &&
        (channelCount === 1 || this.channelState[1].gain === 1);
      // Drain the full history before sleeping, even if the selected window is short.
      if (this._silentBlocks > 24 && (this._silentBlocks - 1) * blockSize >= capacity && settled) {
        if (!legacy) this.makeupGain = this.lastMix = null;
        lookahead.advance(blockSize);
        for (let ch = 0; ch < channelCount; ch++) output[ch].fill(0);
        return true;
      }
    } else {
      this._silentBlocks = 0;
    }

    // One control step per four samples. VCA and FET attack cover 90% of the step.
    const ctrlRate = this.sampleRate * 0.25;
    let attackCoeff, releaseCoeff, quadratic = 0, tailCoeff = 0, fill = 0;
    if (opto) {
      const scale = release / 0.12;
      attackCoeff = Math.exp(-1 / (2.8 * attack * ctrlRate));
      releaseCoeff = Math.exp(-1 / (0.322 * scale * ctrlRate));
      // Exact decay for dc/dt = -c/T1 - c^2/T2, even at large c and short releases.
      quadratic = (1 - releaseCoeff) * (0.322 / 0.296);
      tailCoeff = Math.exp(-1 / (2.86 * scale * ctrlRate));
      fill = 1 - Math.exp(-1 / (0.218 * scale * ctrlRate));
    } else if (fet) {
      attackCoeff = Math.exp(-Math.LN10 / (0.3 * attack * ctrlRate));
      releaseCoeff = Math.exp(-1 / (0.327 * release * ctrlRate));
      tailCoeff = Math.exp(-1 / (1.384 * release * ctrlRate));
      fill = 1 - Math.exp(-1 / (0.175 * release * ctrlRate));
    } else {
      attackCoeff = Math.exp(-Math.LN10 / (attack * ctrlRate));
      releaseCoeff = Math.exp(-Math.LN10 / (release * ctrlRate));
    }
    const peakDecay = this.peakDecay;
    const upSlope = (1 - 1 / upwardRatio) * upwardDepth;
    // A boost that is being switched off still has to fade.
    const hasUpward = upwardDepth > 0 || this.channelState.some(s => s.upSlope > 0);
    const upGlide = 1 - Math.exp(-1 / (0.01 * ctrlRate));
    // Keep the original upward follower's timing independent of the new downward envelopes.
    const upAttack = opto ? attack * 1.5 : fet ? attack * 0.3 : attack;
    const upRelease = opto ? release * 1.8 : fet ? release * 0.6 : release;
    const envAttack = hasUpward ? Math.exp(-1 / (upAttack * ctrlRate)) : 0;
    const fastCoeff = hasUpward ? Math.exp(-1 / (Math.max(0.02, upRelease * 0.25) * ctrlRate)) : 0;
    const slowCoeff = hasUpward ? Math.exp(-1 / (Math.max(0.05, upRelease * 1.5) * ctrlRate)) : 0;
    const invRatio = 1 / ratio;
    const halfKnee = knee * 0.5;
    let makeupFrom = this.makeupGain, mixFrom = mix;
    if (legacy) {
      makeupFrom ??= this.match.gain;
      this.match.next(autoMakeup);
      this.makeupGain = this.match.gain;
      this.lastMix = mix;
    } else {
      const reference = detectionMode === 1 ? -20 : fet || scFilterType === 0 ? -9 : -15;
      const target = autoMakeup > 0
        ? this.dbToGain(autoMakeup * fixedMakeup(reference - threshold, knee, invRatio, compressorModel, upSlope)) : 1;
      makeupFrom ??= target;
      if (autoMakeup > 0) mixFrom = this.lastMix ?? mix;
      const amount = 1 - Math.exp(-blockSize / (0.01 * this.sampleRate));
      this.makeupGain = glide(makeupFrom, target, amount);
      this.lastMix = glide(mixFrom, mix, amount);
    }
    const makeupStep = (this.makeupGain - makeupFrom) / blockSize;
    const mixStep = (this.lastMix - mixFrom) / blockSize;
    let powerIn = 0;
    let powerOut = 0;
    const kneeStart = threshold - halfKnee;
    const onset = Math.exp(kneeStart * Math.LN10 / 20);
    const useScBiquad = scFilterType === 1 || scFilterType === 2;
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
      const link = channel === 1 && stereoLink > 0;
      const scState = this.scBiquadState[channel] || this.scBiquadState[0];
      let scX1 = scState.x1, scX2 = scState.x2, scY1 = scState.y1, scY2 = scState.y2;
      let env = state.envelope;
      // The boost has no attack of its own, so a moved threshold or amount glides. The first block starts settled.
      let slope = state.upSlope ?? upSlope, upThreshold = slope > 0 ? state.upThreshold ?? threshold : threshold;
      if (slope === 0 && upSlope > 0) env = Math.max(env, threshold);
      let gain = state.gain;
      let fast = state.fast, slow = state.slow;
      if (state.model !== compressorModel) {
        fast = opto ? 1 / gain - 1 : fet ? -20 * Math.log10(gain) : 0;
        slow = 0;
      }
      let heldPeak = detectionMode === 1 ? 0 : state.heldPeak;
      let ctrlPeak = detectionMode === 1 ? 0 : state.ctrlPeak;
      let rawPeak = 0;
      let lowSt = filterState.lowState;
      let highSt = filterState.highState;
      // A key that has gone quiet arrives with no channels. It is still the key: hear its silence, not ourselves.
      const scCh = scEnable ? (scInput?.[channel] || (this.keyed ? SILENCE : null)) : null;
      const rmsBuf = detectionMode === 1 ? this.rmsBuf[channel] : null;
      let rmsIdx = detectionMode === 1 ? this.rmsIdx[channel] : 0;
      let sumSq = detectionMode === 1 ? this.rmsSumSq[channel] : 0;
      const rmsSize = this.rmsSize;
      let oldest = rmsIdx - rmsSize;
      if (oldest < 0) oldest += capacity;

      for (let i = 0; i < blockSize; i++) {
        const drySample = Number.isFinite(inputChannel[i]) ? inputChannel[i] : 0;

        // Sidechain detection sample (inlined Direct Form I biquad)
        let detect = (scCh && scCh.length > i) ? scCh[i] * scGain : drySample;
        if (!Number.isFinite(detect)) detect = 0;
        if (useScBiquad) {
          const y = scB0 * detect + scB1 * scX1 + scB2 * scX2 - scA1 * scY1 - scA2 * scY2;
          scX2 = scX1; scX1 = detect; scY2 = scY1; scY1 = y;
          detect = y;
        }

        if (rmsBuf) {
          const power = detect * detect;
          sumSq = Math.max(0, sumSq + (power - rmsBuf[oldest]));
          rmsBuf[rmsIdx] = power;
          if (++rmsIdx === capacity) rmsIdx = 0;
          if (++oldest === capacity) oldest = 0;
        }
        if (scListen) {
          outputChannel[i] = detect;
          continue;
        }

        if (!rmsBuf) {
          const absDet = detect < 0 ? -detect : detect;
          heldPeak = Math.max(absDet, heldPeak * peakDecay);
          if (heldPeak > ctrlPeak) ctrlPeak = heldPeak;
          if (hasUpward && absDet > rawPeak) rawPeak = absDet;
        }

        if ((i & 3) === 0) {
          const level = rmsBuf ? Math.sqrt(sumSq / rmsSize) : ctrlPeak;
          ctrlPeak = 0;
          let target = 1, reduction = 0;
          if (level > onset) {
            const db = 20 * Math.log10(level);
            const over = db - kneeStart;
            const excess = over < knee ? over * over / (2 * knee) : db - threshold;
            if (fet) reduction = excess * (1 - invRatio);
            else target = Math.pow(10, excess * (invRatio - 1) * 0.05);
          }
          if (opto || fet) {
            if (opto) reduction = 1 / target - 1;
            if (reduction >= fast + slow) {
              fast += (reduction - (fast + slow)) * (1 - attackCoeff);
            } else {
              slow *= tailCoeff;
              fast *= opto ? releaseCoeff / (1 + fast * quadratic) : releaseCoeff;
              fast = Math.max(fast, reduction - slow);
            }
            const total = fast + slow;
            // Only charge while the target still drives the fast part. Transfer, never pull back.
            if (reduction > slow) {
              const limit = opto ? 0.21 * total / (1 + total) : 0.75 * total;
              const transfer = Math.max(0, limit - slow) * fill;
              slow += transfer;
              fast -= transfer;
            }
            gain = opto ? 1 / (1 + total) : Math.exp(-total * (Math.LN10 / 20));
            if (reduction === 0 && gain > 0.999999) {
              fast = slow = 0;
              gain = 1;
            }
          } else if (target !== gain) {
            gain = target + (gain - target) * (target < gain ? attackCoeff : releaseCoeff);
            if (target === 1 && gain > 0.999999) gain = 1;
          }

          let applied = gain;
          if (hasUpward) {
            // Preserve the original unheld detector and adaptive level follower for boosts.
            const inputLevel = this.gainToDb(rmsBuf ? level : rawPeak);
            rawPeak = 0;
            const delta = env - inputLevel;
            const weight = Math.min(1, delta * 0.05);
            const coeff = delta < 0 ? envAttack : slowCoeff * (1 - weight) + fastCoeff * weight;
            env = coeff * env + (1 - coeff) * inputLevel;
            if (slope !== upSlope || upThreshold !== threshold) {
              slope += (upSlope - slope) * upGlide;
              upThreshold += (threshold - upThreshold) * upGlide;
              if (Math.abs(upSlope - slope) < 1e-4 && Math.abs(threshold - upThreshold) < 1e-3) {
                slope = upSlope;
                upThreshold = threshold;
              }
            }
            if (env < upThreshold) applied *= this.dbToGain((upThreshold - env) * slope);
          }

          // Stage control points in the output until both channels are ready. Interpolating
          // reduction in dB is a geometric blend in linear gain. Never feed it back into gain.
          outputChannel[i] = applied;
          if (link) {
            const left = Math.min(1, output[0][i]);
            const right = Math.min(1, outputChannel[i]);
            if (left !== right) {
              const quieter = left > right ? 0 : 1;
              const factor = Math.min(left, right) / Math.max(left, right);
              output[quieter][i] *= stereoLink === 1 ? factor : Math.pow(factor, stereoLink);
            }
          }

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
      }

      state.envelope = Number.isFinite(env) ? env : -100;
      state.upSlope = hasUpward ? slope : upSlope;
      state.upThreshold = upThreshold;
      state.gain = Number.isFinite(gain) ? gain : 1;
      state.fast = fast;
      state.slow = slow;
      state.heldPeak = heldPeak;
      state.ctrlPeak = ctrlPeak;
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

    for (let channel = 0; channel < channelCount; channel++) {
      const state = this.channelState[channel];
      const inputChannel = input[channel];
      const outputChannel = output[channel];
      const dBuf = this.delayBuf[channel];
      let di = this.delayIdx[channel];
      const previous = state.model;
      const fade = previous !== compressorModel && previous >= 0;
      state.model = compressorModel;
      let curGain = state.lastGainLin;
      let gainStep = 0;
      for (let i = 0; i < blockSize; i++) {
        dBuf[di] = Number.isFinite(inputChannel[i]) ? inputChannel[i] : 0;
        const delayedSample = lookahead.read(dBuf, di, i);
        if (++di >= dBuf.length) di = 0;
        if (scListen) continue;

        if ((i & 3) === 0) gainStep = (outputChannel[i] - curGain) * 0.25;
        curGain += gainStep;
        const pressed = delayedSample * curGain;
        if (legacy) {
          powerIn += delayedSample * delayedSample;
          powerOut += pressed * pressed;
        }
        const sample = pressed * (makeupFrom + makeupStep * i);
        let wetSample = compressorModel === 0 ? sample : this.applyModelSaturation(sample, compressorModel);
        // Fade the change in colour too, even when the gain is unity.
        if (fade) {
          wetSample += (this.applyModelSaturation(sample, previous) - wetSample) * (1 - i / blockSize);
        }
        const blend = mixFrom + mixStep * i;
        const processed = delayedSample * (1 - blend) + wetSample * blend;
        outputChannel[i] = monitor
          ? (processed + (delayedSample - processed) * (dry + dryStep * i)) * (gainFrom + monitorStep * i)
          : processed;
      }
      this.delayIdx[channel] = di;
      state.lastGainLin = Number.isFinite(curGain) ? curGain : 1;
      state.gainReduction = curGain < 1 ? -this.gainToDb(curGain) : 0;
    }

    lookahead.advance(blockSize);
    if (legacy) this.match.add(powerIn, powerOut, blockSize);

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
        scLevelDb = scRms > 0 ? 20 * Math.log10(scRms * scGain) : -Infinity;
      }

      const meter = this.meter;
      meter.gr = Math.abs(avgGR);
      meter.scLevel = Number.isFinite(scLevelDb) ? scLevelDb : null;
      meter.bands.low = Math.max(0, lowDb + 60);
      meter.bands.mid = Math.max(0, midDb + 60);
      meter.bands.high = Math.max(0, highDb + 60);
      this.port.postMessage(meter);
    }

    return true;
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
      return; // Filter bypassed
    }

    const c = this.scBiquadCoeffs;
    c.b0 = b0 / a0;
    c.b1 = b1 / a0;
    c.b2 = b2 / a0;
    c.a1 = a1 / a0;
    c.a2 = a2 / a0;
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
    if (model === 2) return (fastTanh(sample * 0.9 + FET_BIAS) - FET_REST) / FET_SLOPE; // FET: leans to one side
    return sample; // VCA: clean
  }

  resetState() {
    this.match.reset();
    this.makeupGain = this.lastMix = null;
    this.lookahead.reset();
    this._silentBlocks = 0;
    this.channelState.forEach((state, ch) => {
      state.heldPeak = state.ctrlPeak = 0;
      state.gain = state.lastGainLin = 1;
      state.model = -1;
      state.fast = state.slow = 0;
      this.rmsBuf[ch].fill(0);
      this.delayBuf[ch].fill(0);
      this.rmsIdx[ch] = this.rmsSumSq[ch] = this.delayIdx[ch] = 0;
      const sc = this.scBiquadState[ch];
      sc.x1 = sc.x2 = sc.y1 = sc.y2 = 0;
      state.envelope = 0;
      state.gainReduction = 0;
    });
  }
}

// At 3 s release the slow cell needs up to 71.5 * ln(0.21 / 1e-6) = 876 s.
// The inner silence path skips processing as soon as both gains reach unity.
registerProcessor('compressor-processor', gated(CompressorProcessor, { hold: 900 }));
