/**
 * StardustChorus Processor
 * Lush chorus effect with multiple modulated delay lines
 */

class StardustChorusProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rate', defaultValue: 1.5, minValue: 0.1, maxValue: 10 },
      { name: 'delayTime', defaultValue: 3.5, minValue: 1, maxValue: 20 },
      { name: 'depth', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'voices', defaultValue: 3, minValue: 1, maxValue: 5 },
      { name: 'stereoWidth', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 0.5, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.effectType = options?.processorOptions?.effectType || 'StardustChorus';
    this.settings = options?.processorOptions?.settings || {};
    this.bypassed = false;

    const maxDelayMs = 50;
    const bufferSize = Math.ceil((maxDelayMs / 1000) * this.sampleRate);

    this.channelState = [
      {
        buffer: new Float32Array(bufferSize),
        writeIndex: 0,
        lfoPhases: [0, 0.2, 0.4, 0.6, 0.8] // Offset phases for 5 voices
      },
      {
        buffer: new Float32Array(bufferSize),
        writeIndex: 0,
        lfoPhases: [0.1, 0.3, 0.5, 0.7, 0.9] // Different offsets for stereo width
      }
    ];

    // Pre-allocated per-voice pan gain & block-ramped delay tables (zero per-sample Math.sin!)
    this._voiceGainL = new Float32Array(5);
    this._voiceGainR = new Float32Array(5);
    this._voiceOffsetsMs = new Float32Array(5);
    this._voiceDelay = new Float32Array(5);
    this._voiceDelayStep = new Float32Array(5);
    this._silentBlocks = 0;

    this.port.onmessage = (e) => {
      if (e.data.type === 'updateSettings') {
        Object.assign(this.settings, e.data.data);
      } else if (e.data.type === 'bypass') {
        this.bypassed = Boolean(e.data.data?.bypassed ?? e.data.value);
      } else if (e.data.type === 'reset' || e.data.type === 'flush') {
        this.channelState.forEach(state => {
          state.buffer.fill(0);
          state.writeIndex = 0;
        });
        this._silentBlocks = 0;
      }
    };
  }

  getParam(param, index) {
    if (!param) return undefined;
    return param.length > 1 ? param[index] : param[0];
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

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

    // Hoist ALL block-constant parameters & equal-power panning trig ONCE per 128-sample block
    const wetParam = this.getParam(parameters.wet, 0);
    const wet = wetParam !== undefined ? wetParam :
                (this.settings.wet !== undefined ? this.settings.wet : 0.5);
    const dry = 1 - wet;

    const rate = this.getParam(parameters.rate, 0) || 1.5;
    const delayTimeParam = this.getParam(parameters.delayTime, 0);
    const baseDelayMs = delayTimeParam !== undefined
      ? delayTimeParam
      : (this.settings.delayTime !== undefined ? this.settings.delayTime : 20);
    const depth = this.getParam(parameters.depth, 0) || 0.5;
    const voices = Math.max(1, Math.min(5, Math.floor(this.getParam(parameters.voices, 0) || 3)));
    const stereoWidth = this.getParam(parameters.stereoWidth, 0) || 0.5;

    const TWO_PI = 2 * Math.PI;
    const INV_TWO_PI = 1 / TWO_PI;
    const lfoIncrement = (rate / this.sampleRate) * TWO_PI;
    const modulationMs = 15;
    const modDepthMs = modulationMs * depth;
    const msToSamples = this.sampleRate * 0.001;
    const voiceSpacing = 1.0 / voices;
    const voiceNorm = 1.0 / Math.sqrt(voices);
    const panDenom = Math.max(voices - 1, 1);

    const voiceGainL = this._voiceGainL;
    const voiceGainR = this._voiceGainR;
    const voiceOffsetsMs = this._voiceOffsetsMs;
    for (let v = 0; v < voices; v++) {
      const pan = (v / panDenom) - 0.5;
      const panAngle = (pan * stereoWidth + 1) * (Math.PI * 0.25);
      voiceGainL[v] = Math.cos(panAngle) * voiceNorm;
      voiceGainR[v] = Math.sin(panAngle) * voiceNorm;
      voiceOffsetsMs[v] = baseDelayMs + v * voiceSpacing * modulationMs * 0.2;
    }

    const channelCount = Math.min(input.length, output.length, this.channelState.length);
    const blockSize = input[0].length;

    // Silence-block fast path (skips chorus delay lines once 50ms buffer drains)
    let blockPeak = 0;
    for (let ch = 0; ch < channelCount; ch++) {
      const inCh = input[ch];
      for (let i = 0; i < blockSize; i += 4) {
        const a = inCh[i] < 0 ? -inCh[i] : inCh[i];
        if (a > blockPeak) blockPeak = a;
      }
    }
    if (blockPeak < 1e-6) {
      this._silentBlocks++;
      if (this._silentBlocks > 30) {
        for (let ch = 0; ch < channelCount; ch++) output[ch].fill(0);
        return true;
      }
    } else {
      this._silentBlocks = 0;
    }

    const blockLfoDelta = lfoIncrement * blockSize;
    const invBlockSize = 1 / blockSize;
    const vDelay = this._voiceDelay;
    const vDelayStep = this._voiceDelayStep;

    for (let channel = 0; channel < channelCount; channel++) {
      const inputChannel = input[channel];
      const outputChannel = output[channel];
      const state = this.channelState[channel];
      const buffer = state.buffer;
      const bufferLength = buffer.length;
      const maxDelayLimit = bufferLength - 3;
      const phases = state.lfoPhases;
      const vGains = channel === 0 ? voiceGainL : voiceGainR;
      let writeIdx = state.writeIndex;

      // Compute LFO delay start & end ONCE per 128-sample block (375Hz control rate for ~0.65Hz LFO -> zero Math.sin per sample!)
      for (let v = 0; v < voices; v++) {
        const ph0 = phases[v];
        let ph1 = ph0 + blockLfoDelta;
        if (ph1 >= TWO_PI) ph1 -= TWO_PI;
        phases[v] = ph1;

        const t0 = ph0 * INV_TWO_PI;
        const tri0 = t0 < 0.25 ? 4 * t0 : (t0 < 0.75 ? 2 - 4 * t0 : 4 * t0 - 4);
        const lfo0 = Math.sin(ph0) * 0.7 + tri0 * 0.3;

        const t1 = ph1 * INV_TWO_PI;
        const tri1 = t1 < 0.25 ? 4 * t1 : (t1 < 0.75 ? 2 - 4 * t1 : 4 * t1 - 4);
        const lfo1 = Math.sin(ph1) * 0.7 + tri1 * 0.3;

        let d0 = (voiceOffsetsMs[v] + lfo0 * modDepthMs) * msToSamples;
        let d1 = (voiceOffsetsMs[v] + lfo1 * modDepthMs) * msToSamples;
        if (d0 < 1) d0 = 1; else if (d0 > maxDelayLimit) d0 = maxDelayLimit;
        if (d1 < 1) d1 = 1; else if (d1 > maxDelayLimit) d1 = maxDelayLimit;

        vDelay[v] = d0;
        vDelayStep[v] = (d1 - d0) * invBlockSize;
      }

      for (let i = 0; i < blockSize; i++) {
        const inputSample = inputChannel[i];
        buffer[writeIdx] = inputSample;
        writeIdx++;
        if (writeIdx >= bufferLength) writeIdx = 0;

        let chorusSum = 0;
        for (let v = 0; v < voices; v++) {
          const delaySamples = vDelay[v];
          vDelay[v] = delaySamples + vDelayStep[v];

          let readPos = writeIdx - delaySamples;
          if (readPos < 0) readPos += bufferLength;
          else if (readPos >= bufferLength) readPos -= bufferLength;

          const idx1 = readPos | 0;
          const frac = readPos - idx1;
          const idx2 = idx1 + 1 < bufferLength ? idx1 + 1 : 0;

          const y1 = buffer[idx1];
          const delayedSample = y1 + frac * (buffer[idx2] - y1);
          chorusSum += delayedSample * vGains[v];
        }

        outputChannel[i] = dry * inputSample + wet * chorusSum;
      }

      state.writeIndex = writeIdx;
    }

    return true;
  }
}

registerProcessor('stardust-chorus-processor', StardustChorusProcessor);
