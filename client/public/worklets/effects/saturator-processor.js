/**
 * SATURATOR PROCESSOR v2.0
 *
 * Professional multi-stage tube saturation with multiband capability
 * Inspired by FabFilter Saturn, Decapitator, UAD Studer
 *
 * NEW IN v2.0:
 * ✅ Multiband saturation (3-band processing)
 * ✅ Independent drive per band
 * ✅ Crossover filters (Linkwitz-Riley 4th order)
 * ✅ Per-band saturation type selection
 * ✅ Harmonic analyzer output
 *
 * The curve runs at 2, 4 or 8 times the sample rate, so its harmonics do not fold back into the audible range.
 * `oversampling` changes only that, never level or tone. Latency: oversamplingLatency(oversampling).
 */
import { gated } from '../idle-gate.js';
import { LevelMatch } from '../level-match.js';
import { BlockDelay, Oversampler, oversamplingFactor } from '../oversampler.js';

const SATURATION_CONFIGS = {
  toasty: { threshold: 0.7, softness: 0.3, harmonicType: 'even' },
  crunchy: { threshold: 0.5, softness: 0.15, harmonicType: 'odd' },
  distress: { threshold: 0.3, softness: 0.4, harmonicType: 'mixed' }
};

// Level where the tube curve starts to bend
const TUBE_KNEE = { wide: 0.33, transformer: 0.28, tape: 0.38 };

class SaturatorProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'distortion', defaultValue: 0.25, minValue: 0, maxValue: 1.5 },
      { name: 'wet', defaultValue: 0.7, minValue: 0, maxValue: 1 },
      // v2.0 parameters
      { name: 'autoGain', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'lowCutFreq', defaultValue: 20, minValue: 0, maxValue: 500 },
      { name: 'highCutFreq', defaultValue: 20000, minValue: 2000, maxValue: 20000 },
      { name: 'tone', defaultValue: 0, minValue: -12, maxValue: 12 },
      { name: 'headroom', defaultValue: 0, minValue: -12, maxValue: 12 },
      // 🎯 NEW v2.0: Multiband parameters
      { name: 'multiband', defaultValue: 0, minValue: 0, maxValue: 1 }, // 0=off, 1=on
      { name: 'lowMidCrossover', defaultValue: 250, minValue: 50, maxValue: 500 },
      { name: 'midHighCrossover', defaultValue: 2500, minValue: 1000, maxValue: 8000 },
      { name: 'lowDrive', defaultValue: 1.0, minValue: 0, maxValue: 2.0 },
      { name: 'midDrive', defaultValue: 1.0, minValue: 0, maxValue: 2.0 },
      { name: 'highDrive', defaultValue: 1.0, minValue: 0, maxValue: 2.0 },
      { name: 'lowMix', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'midMix', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'highMix', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      // ✅ NEW: Oversampling (1=off, 2=2x, 4=4x, 8=8x)
      { name: 'oversampling', defaultValue: 2, minValue: 1, maxValue: 8 },
      // ✅ NEW: Drive curve mode (0=Soft, 1=Medium, 2=Hard, 3=Tube, 4=Tape)
      { name: 'driveCurve', defaultValue: 3, minValue: 0, maxValue: 4 },
      // ✅ NEW: Tape modeling parameters (only active when driveCurve=4)
      { name: 'tapeBias', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'tapeWow', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'tapeFlutter', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'tapeSpeed', defaultValue: 1.0, minValue: 0.5, maxValue: 2.0 }
    ];
  }

  constructor(options) {
    super();

    this.sampleRate = globalThis.sampleRate || 48000;
    this.effectType = options?.processorOptions?.effectType || 'Saturator';
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;
    this.match = new LevelMatch(this.sampleRate);

    // Per-channel state
    this.channelState = [
      {
        history: new Float32Array(4),
        dcBlocker: { x1: 0, y1: 0 },
        // Tape transport: a short delay whose length wobbles (wow and flutter)
        tape: { buffer: new Float32Array(Math.ceil(this.sampleRate * 0.008)), pos: 0, wow: 0, flutter: 0, wowPhase: 0, flutterPhase: 0 }
      },
      {
        history: new Float32Array(4),
        dcBlocker: { x1: 0, y1: 0 },
        // Tape transport: a short delay whose length wobbles (wow and flutter)
        tape: { buffer: new Float32Array(Math.ceil(this.sampleRate * 0.008)), pos: 0, wow: 0, flutter: 0, wowPhase: 0, flutterPhase: 0 }
      }
    ];

    // v2.0 mode switches
    this.saturationMode = 'toasty'; // 'toasty' | 'crunchy' | 'distress'
    this.frequencyMode = 'wide'; // 'transformer' | 'wide' | 'tape'

    // Cached filter coefficients
    this.cachedLowCutCoeffs = null;
    this.cachedHighCutCoeffs = null;
    this.cachedTiltCoeffs = null;
    this.lastLowCutFreq = -1;
    this.lastHighCutFreq = -1;
    this.lastTone = 0;

    // Biquad filter state (per channel) - Direct Form II Transposed
    this.channelState.forEach(state => {
      state.lowCutFilter = { x1: 0, x2: 0 };
      state.highCutFilter = { x1: 0, x2: 0 };
      state.tiltFilter = { x1: 0, x2: 0 };

      // 🎯 NEW v2.0: Multiband crossover filters (Linkwitz-Riley 4th order = 2x Butterworth 2nd order)
      // Low band: Lowpass @ lowMidCrossover
      state.lowBandLP1 = { x1: 0, x2: 0 }; // First stage
      state.lowBandLP2 = { x1: 0, x2: 0 }; // Second stage (cascade for LR4)

      // Mid band: Highpass @ lowMidCrossover + Lowpass @ midHighCrossover
      state.midBandHP1 = { x1: 0, x2: 0 };
      state.midBandHP2 = { x1: 0, x2: 0 };
      state.midBandLP1 = { x1: 0, x2: 0 };
      state.midBandLP2 = { x1: 0, x2: 0 };

      // High band: Highpass @ midHighCrossover
      state.highBandHP1 = { x1: 0, x2: 0 };
      state.highBandHP2 = { x1: 0, x2: 0 };
    });

    // Cached crossover coefficients
    this.cachedCrossoverCoeffs = {
      lowMid: { lp: null, hp: null, freq: -1 },
      midHigh: { lp: null, hp: null, freq: -1 }
    };

    // Pre-allocated block parameter cache (zero per-sample allocations or lookups)
    this._blockParams = {
      drive: 4.6,
      headroomMult: 1.0,
      driveCurveMode: 3,
      tapeBias: 0.5,
      tapeWow: 0,
      tapeFlutter: 0,
      tapeSpeed: 1.0,
      harmonicType: 'even'
    };

    this.port.onmessage = (event) => {
      this.handleMessage(event.data);
    };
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
      case 'setSaturationMode':
        this.saturationMode = data.mode || 'toasty';
        break;
      case 'setFrequencyMode':
        this.frequencyMode = data.mode || 'wide';
        break;
    }
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

    if (!input || !input[0] || !output || !output[0]) return true;

    const blockSize = input[0].length;
    const channelCount = Math.min(input.length, output.length);

    const wetParam = this.getParam(parameters.wet, 0);
    const wet = wetParam !== undefined ? wetParam : (this.settings.wet !== undefined ? this.settings.wet : 1.0);

    if (this.bypassed) {
      for (let channel = 0; channel < channelCount; channel++) {
        output[channel].set(input[channel]);
      }
      return true;
    }

    // Hoist all block-constant parameters & filter coefficient updates ONCE per 128-sample block
    const multiband = (this.getParam(parameters.multiband, 0) ?? 0) >= 0.5;
    const distortion = this.getParam(parameters.distortion, 0) ?? 0.4;
    const autoGainParam = this.getParam(parameters.autoGain, 0);
    const autoGain = autoGainParam !== undefined ? autoGainParam : 1;
    const lowCutFreq = this.getParam(parameters.lowCutFreq, 0) || 0;
    const highCutFreq = this.getParam(parameters.highCutFreq, 0) || 20000;
    const tone = this.getParam(parameters.tone, 0) || 0;
    const headroom = this.getParam(parameters.headroom, 0) || 0;

    const oversampleParam = this.getParam(parameters.oversampling, 0);
    const oversampleFactor = oversampleParam !== undefined ? Math.max(1, Math.floor(oversampleParam)) : 2;

    const driveCurveParam = this.getParam(parameters.driveCurve, 0);
    const driveCurveMode = driveCurveParam !== undefined ? Math.floor(driveCurveParam) : 3;

    const tapeBias = this.getParam(parameters.tapeBias, 0) ?? 0.5;
    const tapeWow = this.getParam(parameters.tapeWow, 0) || 0;
    const tapeFlutter = this.getParam(parameters.tapeFlutter, 0) || 0;
    const tapeSpeed = this.getParam(parameters.tapeSpeed, 0) || 1.0;

    const drive = 1 + distortion * 9;
    let autoGainMult = 0.7;
    if (autoGain > 0.5) {
      const driveDb = 20 * Math.log10(drive);
      autoGainMult = Math.pow(10, (-driveDb * 0.4) / 20) * 0.85;
    }

    if (lowCutFreq !== this.lastLowCutFreq) {
      this.cachedLowCutCoeffs = lowCutFreq > 20 ? this.calculateHighpass(lowCutFreq) : null;
      this.lastLowCutFreq = lowCutFreq;
    }
    if (highCutFreq !== this.lastHighCutFreq) {
      this.cachedHighCutCoeffs = highCutFreq < 19000 ? this.calculateLowpass(highCutFreq) : null;
      this.lastHighCutFreq = highCutFreq;
    }
    if (tone !== this.lastTone) {
      this.cachedTiltCoeffs = Math.abs(tone) > 0.1 ? this.calculateTilt(tone) : null;
      this.lastTone = tone;
    }

    const bp = this._blockParams;
    bp.drive = drive;
    bp.headroomMult = drive * (1 + headroom / 12);
    bp.driveCurveMode = driveCurveMode;
    bp.tapeBias = tapeBias;
    bp.tapeWow = tapeWow;
    bp.tapeFlutter = tapeFlutter;
    bp.tapeSpeed = tapeSpeed;
    bp.harmonicType = (SATURATION_CONFIGS[this.saturationMode] || SATURATION_CONFIGS.toasty).harmonicType;
    // Numeric mode IDs avoid per-sample string comparisons inside the hot loop
    bp.harmonicModeId = bp.harmonicType === 'even' ? 0 : (bp.harmonicType === 'odd' ? 1 : (bp.harmonicType === 'mixed' ? 2 : 3));
    bp.t1 = TUBE_KNEE[this.frequencyMode] ?? TUBE_KNEE.wide;

    const dry = 1 - wet;

    // Silence-block fast path (skips Tube curve, biquads & harmonics on idle tracks)
    let blockPeak = 0;
    for (let ch = 0; ch < channelCount; ch++) {
      const inCh = input[ch];
      for (let i = 0; i < blockSize; i++) {
        const a = inCh[i] < 0 ? -inCh[i] : inCh[i];
        if (a > blockPeak) blockPeak = a;
      }
    }
    if (blockPeak < 1e-6) {
      this._silentBlocks = (this._silentBlocks || 0) + 1;
      if (this._silentBlocks > 12) {
        for (let ch = 0; ch < channelCount; ch++) output[ch].fill(0);
        return true;
      }
    } else {
      this._silentBlocks = 0;
    }

    this.setup(oversampleFactor, blockSize);
    // "Match level": the driven sound comes out as loud as it went in (after the input filters)
    const matchFrom = this.match.gain;
    const matchStep = this.match.next(autoGain > 0.5 ? 1 : 0) / blockSize;
    this.powerIn = 0;
    let powerOut = 0;
    for (let channel = 0; channel < channelCount; channel++) {
      const inputChannel = input[channel];
      const outputChannel = output[channel];
      const state = this.channelState[channel] || this.channelState[0];

      // Everything linear first; `shaped` gets the curve's output, back at the normal rate
      const shaped = this.shaped;
      const clean = multiband
        ? this.renderMultiband(inputChannel, shaped, state, parameters, distortion, autoGain)
        : this.renderWide(inputChannel, shaped, state);

      const delayed = state.dryDelay.push(multiband ? this.whole : inputChannel);
      const dcState = state.dcBlocker;
      let dcX1 = dcState.x1, dcY1 = dcState.y1;
      const level = multiband ? 1 : autoGainMult;
      for (let i = 0; i < blockSize; i++) {
        const x = shaped[i];
        const dcOut = x - dcX1 + 0.995 * dcY1;
        dcX1 = x;
        dcY1 = dcOut;
        const driven = dcOut * level + (clean ? clean[i] : 0);
        powerOut += driven * driven;
        outputChannel[i] = delayed[i] * dry + driven * (matchFrom + matchStep * i) * wet;
      }
      dcState.x1 = Number.isFinite(dcX1) ? dcX1 : 0;
      dcState.y1 = Number.isFinite(dcY1) && Math.abs(dcY1) > 1e-20 ? dcY1 : 0;
    }
    this.match.add(this.powerIn, powerOut, blockSize);

    return true;
  }

  /** Oversamplers and delays, made anew when the factor changes */
  setup(value, frames) {
    const factor = oversamplingFactor(value);
    if (factor === this.factor && frames === this.frames) return;
    this.factor = factor;
    this.frames = frames;
    this.shaped = new Float32Array(frames);
    this.linear = new Float32Array(frames);
    this.whole = new Float32Array(frames);
    this.bands = [0, 1, 2].map(() => new Float32Array(frames));
    for (const state of this.channelState) {
      state.oversamplers = [0, 1, 2].map(() => new Oversampler(factor, frames));
      state.dryDelay = new BlockDelay(state.oversamplers[0].latency, frames);
      state.cleanDelay = new BlockDelay(state.oversamplers[0].latency, frames);
    }
  }

  countIn(x) {
    for (let i = 0; i < x.length; i++) this.powerIn += x[i] * x[i];
  }

  /** Input filters, pre-emphasis and tape at the normal rate, then curve and harmonics at the high rate. */
  renderWide(input, shaped, state) {
    const bp = this._blockParams;
    const frames = input.length;
    const { linear } = this;
    const tape = bp.driveCurveMode === 4;
    const lowCut = this.cachedLowCutCoeffs, highCut = this.cachedHighCutCoeffs, tilt = this.cachedTiltCoeffs;
    linear.set(input);
    if (lowCut) this.filterBlock(linear, state.lowCutFilter, lowCut);
    if (highCut) this.filterBlock(linear, state.highCutFilter, highCut);
    if (tilt) this.filterBlock(linear, state.tiltFilter, tilt);

    this.countIn(linear);
    let previous = state.history[0];
    for (let i = 0; i < frames; i++) {
      let x = linear[i] + previous * 0.15;
      previous = input[i];
      if (tape) x = this.tapeTransport(x, state.tape, bp) * bp.tapeSpeed + (bp.tapeBias - 0.5) * 0.1;
      linear[i] = x * bp.headroomMult;
    }
    state.history[0] = previous;

    const os = state.oversamplers[0];
    const high = os.up(linear);
    this.curveBlock(high, frames * os.factor, 2);
    this.harmonicsBlock(high, frames * os.factor, bp.drive);
    os.down(shaped);
    return null;
  }

  /**
   * Three bands, each with its own drive. The curves run at the high rate and share one way back.
   * Returns the unprocessed part of the bands (what the band mixes leave dry), equally late.
   */
  renderMultiband(input, shaped, state, parameters, distortion, autoGain) {
    const P = (name, fallback) => this.getParam(parameters[name], 0) ?? fallback;
    const bp = this._blockParams;
    const cross = this.cachedCrossoverCoeffs;
    const frames = input.length;
    const { linear, bands } = this;
    const tape = bp.driveCurveMode === 4;

    for (const [pair, freq] of [[cross.lowMid, P('lowMidCrossover', 250)], [cross.midHigh, P('midHighCrossover', 2500)]]) {
      if (freq === pair.freq) continue;
      pair.lp = this.calculateLowpass(freq);
      pair.hp = this.calculateHighpass(freq);
      pair.freq = freq;
    }

    // Same input filters as the single-band path
    linear.set(input);
    if (this.cachedLowCutCoeffs) this.filterBlock(linear, state.lowCutFilter, this.cachedLowCutCoeffs);
    if (this.cachedHighCutCoeffs) this.filterBlock(linear, state.highCutFilter, this.cachedHighCutCoeffs);
    if (this.cachedTiltCoeffs) this.filterBlock(linear, state.tiltFilter, this.cachedTiltCoeffs);
    this.countIn(linear);
    if (tape) for (let i = 0; i < frames; i++) linear[i] = this.tapeTransport(linear[i], state.tape, bp);

    // Linkwitz-Riley crossovers: each side is two Butterworth filters in a row
    const [low, mid, top] = bands;
    low.set(linear);
    this.filterBlock(low, state.lowBandLP1, cross.lowMid.lp);
    this.filterBlock(low, state.lowBandLP2, cross.lowMid.lp);
    mid.set(linear);
    this.filterBlock(mid, state.midBandHP1, cross.lowMid.hp);
    this.filterBlock(mid, state.midBandHP2, cross.lowMid.hp);
    this.filterBlock(mid, state.midBandLP1, cross.midHigh.lp);
    this.filterBlock(mid, state.midBandLP2, cross.midHigh.lp);
    top.set(linear);
    this.filterBlock(top, state.highBandHP1, cross.midHigh.hp);
    this.filterBlock(top, state.highBandHP2, cross.midHigh.hp);

    const mixes = [P('lowMix', 1), P('midMix', 1), P('highMix', 1)];
    const drives = [P('lowDrive', 1), P('midDrive', 1), P('highDrive', 1)];
    linear.fill(0);
    // The crossovers turn the phase, so the clean part of the mix is made of the same bands: the raw input would cancel
    for (let i = 0; i < frames; i++) this.whole[i] = low[i] + mid[i] + top[i];
    let sum = null;
    for (let b = 0; b < 3; b++) {
      const band = bands[b];
      const mix = mixes[b];
      const drive = Math.max(0.001, (1 + distortion * 9) * drives[b]); // the level match below is undefined at 0
      if (mix < 1) for (let i = 0; i < frames; i++) linear[i] += band[i] * (1 - mix);

      const into = drive * (bp.headroomMult / bp.drive);
      const scale = tape ? bp.tapeSpeed * into : into;
      const offset = tape ? (bp.tapeBias - 0.5) * 0.1 * into : 0;
      for (let i = 0; i < frames; i++) band[i] = band[i] * scale + offset;

      const os = state.oversamplers[b];
      const high = os.up(band);
      const n = frames * os.factor;
      this.curveBlock(high, n, 1);
      this.harmonicsBlock(high, n, drive);
      const gain = mix * (autoGain > 0.5 ? Math.pow(drive, -0.4) * 0.85 : 0.7);
      if (b === 0) {
        sum = high;
        for (let i = 0; i < n; i++) sum[i] *= gain;
      } else {
        for (let i = 0; i < n; i++) sum[i] += high[i] * gain;
      }
    }
    state.oversamplers[0].down(shaped);
    return state.cleanDelay.push(linear);
  }

  /** The drive curve, `passes` times, at half level */
  curveBlock(x, n, passes) {
    const mode = this._blockParams.driveCurveMode;
    if (mode >= 0 && mode < 3 || mode === 4) {
      for (let i = 0; i < n; i++) {
        let y = x[i];
        for (let p = 0; p < passes; p++) y = this.applyDriveCurve(y, mode);
        x[i] = y * 0.5;
      }
      return;
    }
    // Tube: straight up to the knee, then one smooth bend towards 0.95 (tanh as a fast ratio)
    const knee = this._blockParams.t1;
    const room = 0.95 - knee;
    const perRoom = 1 / room;
    for (let i = 0; i < n; i++) {
      let y = x[i];
      for (let p = 0; p < passes; p++) {
        const a = y < 0 ? -y : y;
        if (a <= knee) break;
        let z = (a - knee) * perRoom;
        z = z >= 3 ? 1 : (z * (27 + z * z)) / (27 + 9 * z * z);
        y = (y < 0 ? -1 : 1) * (knee + room * z);
      }
      x[i] = y * 0.5;
    }
  }

  /** Harmonics on top of the curve: 0 even (warm), 1 odd (edgy), 2 mixed */
  harmonicsBlock(x, n, drive) {
    const mode = this._blockParams.harmonicModeId;
    const h2 = 0.08 * drive * (mode === 0 ? 1.3 : mode === 1 ? 0.2 : mode === 2 ? 0.9 : 1);
    const h3 = 0.05 * drive * (mode === 0 ? 0.1 : mode === 1 ? 1.4 : mode === 2 ? 0.9 : 0.5);
    const h4 = 0.02 * drive * (mode === 0 ? 0.15 : mode === 2 ? 0.1 : 0);
    const h5 = 0.01 * drive * (mode === 1 ? 0.2 : mode === 2 ? 0.05 : 0);
    for (let i = 0; i < n; i++) {
      const y = x[i];
      const a = y < 0 ? -y : y;
      const s = y * y;
      x[i] = y + a * (y * h2 + s * h3 + s * y * h4 + s * s * h5);
    }
  }

  /** Biquad over a whole block, in place (Direct Form II Transposed) */
  filterBlock(x, state, { b0, b1, b2, a1, a2 }) {
    let { x1, x2 } = state;
    for (let i = 0; i < x.length; i++) {
      const input = x[i];
      const y = b0 * input + x1;
      x1 = b1 * input - a1 * y + x2;
      x2 = b2 * input - a2 * y;
      x[i] = y;
    }
    state.x1 = Number.isFinite(x1) && Math.abs(x1) > 1e-20 ? x1 : 0;
    state.x2 = Number.isFinite(x2) && Math.abs(x2) > 1e-20 ? x2 : 0;
  }

  // Wow (slow) and flutter (fast) pitch drift. Exact pass-through when both are 0.
  tapeTransport(sample, tape, bp) {
    const { buffer } = tape;
    const size = buffer.length;
    const inc = 2 * Math.PI / this.sampleRate;
    tape.wow += (bp.tapeWow - tape.wow) * 0.0005;
    tape.flutter += (bp.tapeFlutter - tape.flutter) * 0.0005;
    if (tape.wow < 1e-5) tape.wow = 0;
    if (tape.flutter < 1e-5) tape.flutter = 0;
    tape.wowPhase += 0.8 * inc;
    if (tape.wowPhase > 6.283185307179586) tape.wowPhase -= 6.283185307179586;
    tape.flutterPhase += 9 * inc;
    if (tape.flutterPhase > 6.283185307179586) tape.flutterPhase -= 6.283185307179586;

    buffer[tape.pos] = sample;
    // Swing in seconds: 2.4 ms at 0.8 Hz is 1.2% pitch drift, 0.1 ms at 9 Hz is 0.6%
    const delay = ((1 + Math.sin(tape.wowPhase)) * tape.wow * 0.0024
      + (1 + Math.sin(tape.flutterPhase)) * tape.flutter * 0.0001) * this.sampleRate;
    const whole = Math.floor(delay);
    const frac = delay - whole;
    const i0 = (tape.pos - whole + size) % size;
    const i1 = (i0 - 1 + size) % size;
    if (++tape.pos >= size) tape.pos = 0;
    return buffer[i0] + (buffer[i1] - buffer[i0]) * frac;
  }

  // ✅ NEW: Apply drive curve based on mode
  applyDriveCurve(x, mode) {
    const abs = Math.abs(x);
    const sign = Math.sign(x);
    
    switch (mode) {
      case 0: // Soft - gentle saturation
        return sign * (abs < 0.7 ? abs : 0.7 + (abs - 0.7) * 0.1);
      case 1: // Medium - balanced
        return sign * (abs < 0.5 ? abs : 0.5 + (abs - 0.5) * 0.3);
      case 2: // Hard - aggressive clipping
        return sign * Math.min(0.95, abs * 0.8);
      case 3: // Tube - existing tube saturation
        return this.tubeSaturate(x, this.frequencyMode);
      case 4: // Tape - tape saturation curve
        return this.tapeSaturate(x);
      default:
        return this.tubeSaturate(x, this.frequencyMode);
    }
  }
  
  // Tape: bends early and gently, one smooth curve towards 0.95
  tapeSaturate(x) {
    const abs = Math.abs(x);
    return abs <= 0.3 ? x : Math.sign(x) * (0.3 + 0.65 * (1 - Math.exp(-(abs - 0.3) / 0.65)));
  }

  // Tube: the same curve as the inlined one in process()
  tubeSaturate(x, frequencyMode = 'wide') {
    const knee = TUBE_KNEE[frequencyMode] ?? TUBE_KNEE.wide;
    const abs = Math.abs(x);
    return abs <= knee ? x : Math.sign(x) * (knee + (0.95 - knee) * Math.tanh((abs - knee) / (0.95 - knee)));
  }

  // Utility functions
  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }

  // Biquad filter calculations
  calculateHighpass(freq) {
    const omega = 2 * Math.PI * freq / this.sampleRate;
    const sn = Math.sin(omega);
    const cs = Math.cos(omega);
    const Q = 0.707; // Butterworth response
    const alpha = sn / (2 * Q);

    const b0 = (1 + cs) / 2;
    const b1 = -(1 + cs);
    const b2 = (1 + cs) / 2;
    const a0 = 1 + alpha;
    const a1 = -2 * cs;
    const a2 = 1 - alpha;

    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  calculateLowpass(freq) {
    const omega = 2 * Math.PI * freq / this.sampleRate;
    const sn = Math.sin(omega);
    const cs = Math.cos(omega);
    const Q = 0.707;
    const alpha = sn / (2 * Q);

    const b0 = (1 - cs) / 2;
    const b1 = 1 - cs;
    const b2 = (1 - cs) / 2;
    const a0 = 1 + alpha;
    const a1 = -2 * cs;
    const a2 = 1 - alpha;

    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  calculateTilt(gain) {
    // Tilt EQ: Pivots around 1kHz
    // Positive gain: boost highs, cut lows (brighten)
    // Negative gain: cut highs, boost lows (darken)

    const pivotFreq = 1000; // Pivot point at 1kHz
    const omega = 2 * Math.PI * pivotFreq / this.sampleRate;
    const sn = Math.sin(omega);
    const cs = Math.cos(omega);

    // Use low-shelf formula but invert for tilt behavior
    const A = Math.pow(10, Math.abs(gain) / 40);
    const Q = 0.707; // Butterworth Q
    const alpha = sn / (2 * Q);

    let b0, b1, b2, a0, a1, a2;

    if (gain >= 0) {
      // Positive: High-shelf boost (brighten)
      b0 = A * ((A + 1) + (A - 1) * cs + 2 * Math.sqrt(A) * alpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cs);
      b2 = A * ((A + 1) + (A - 1) * cs - 2 * Math.sqrt(A) * alpha);
      a0 = (A + 1) - (A - 1) * cs + 2 * Math.sqrt(A) * alpha;
      a1 = 2 * ((A - 1) - (A + 1) * cs);
      a2 = (A + 1) - (A - 1) * cs - 2 * Math.sqrt(A) * alpha;
    } else {
      // Negative: Low-shelf boost (darken)
      b0 = A * ((A + 1) - (A - 1) * cs + 2 * Math.sqrt(A) * alpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cs);
      b2 = A * ((A + 1) - (A - 1) * cs - 2 * Math.sqrt(A) * alpha);
      a0 = (A + 1) + (A - 1) * cs + 2 * Math.sqrt(A) * alpha;
      a1 = -2 * ((A - 1) + (A + 1) * cs);
      a2 = (A + 1) + (A - 1) * cs - 2 * Math.sqrt(A) * alpha;
    }

    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  resetState() {
    this.match.reset();
    this.channelState.forEach(state => {
      state.history.fill(0);
      state.dcBlocker.x1 = 0;
      state.dcBlocker.y1 = 0;
      state.oversamplers?.forEach((os) => os.reset());
      state.dryDelay?.reset();
      state.cleanDelay?.reset();
      state.tape.buffer.fill(0);

      // Reset filters
      if (state.lowCutFilter) {
        state.lowCutFilter.x1 = state.lowCutFilter.x2 = 0;
      }
      if (state.highCutFilter) {
        state.highCutFilter.x1 = state.highCutFilter.x2 = 0;
      }
      if (state.tiltFilter) {
        state.tiltFilter.x1 = state.tiltFilter.x2 = 0;
      }
    });
  }
}

registerProcessor('saturator-processor', gated(SaturatorProcessor));
