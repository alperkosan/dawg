/**
 * StardustChorus Processor
 * Lush chorus effect with multiple modulated delay lines
 */
import { gated } from '../idle-gate.js';

class StardustChorusProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rate', defaultValue: 0.6, minValue: 0.1, maxValue: 10 },
      { name: 'delayTime', defaultValue: 8, minValue: 1, maxValue: 20 },
      { name: 'depth', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'voices', defaultValue: 3, minValue: 1, maxValue: 5 },
      { name: 'stereoWidth', defaultValue: 0.8, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 0.4, minValue: 0, maxValue: 1 }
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
        lastDelay: new Float32Array(5).fill(-1)
      },
      {
        buffer: new Float32Array(bufferSize),
        writeIndex: 0,
        lastDelay: new Float32Array(5).fill(-1)
      }
    ];

    // One LFO in cycles (0..1). Voice v runs v/voices of a cycle ahead; the right channel
    // runs up to a quarter cycle ahead of the left, depending on stereoWidth.
    this.phase = 0;
    this._untilPost = 0;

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
                (this.settings.wet !== undefined ? this.settings.wet : 0.4);
    // Mix sets the balance only. The copies carry half the power of the dry sound, so a plain crossfade
    // made the track quieter; `level` puts back what it loses.
    const level = 1 / Math.sqrt((1 - wet) * (1 - wet) + 0.5 * wet * wet);
    const dry = (1 - wet) * level;
    const copies = wet * level;
    // Deep bass stays put: moving copies of it cancel each other and the note loses its weight.
    // From 50 % up it joins the copies little by little, so at 100 % everything moves (vibrato).
    const anchor = Math.min(1, 2 * (1 - wet));
    const bassCoeff = 1 - Math.exp((-2 * Math.PI * 150) / this.sampleRate);

    const rate = this.getParam(parameters.rate, 0) || 0.6;
    const baseDelayMs = this.getParam(parameters.delayTime, 0) ?? 8;
    const depth = this.getParam(parameters.depth, 0) ?? 0.4;
    const voices = Math.max(1, Math.min(5, Math.floor(this.getParam(parameters.voices, 0) || 3)));
    const stereoWidth = this.getParam(parameters.stereoWidth, 0) ?? 0.8;

    // The swing never reaches zero delay: there the sweep would flatten out and sound like a flanger
    const modDepthMs = depth * Math.min(15, Math.max(0, baseDelayMs - 0.5));
    const msToSamples = this.sampleRate * 0.001;
    const voiceSpacing = 1.0 / voices;
    const voiceNorm = 1.0 / Math.sqrt(voices);

    const voiceGainL = this._voiceGainL;
    const voiceGainR = this._voiceGainR;
    const voiceOffsetsMs = this._voiceOffsetsMs;
    for (let v = 0; v < voices; v++) {
      const pan = voices > 1 ? v / (voices - 1) - 0.5 : 0;
      const panAngle = (pan * stereoWidth + 1) * (Math.PI * 0.25);
      voiceGainL[v] = Math.cos(panAngle) * voiceNorm;
      voiceGainR[v] = Math.sin(panAngle) * voiceNorm;
      voiceOffsetsMs[v] = baseDelayMs + v * voiceSpacing * 3;
    }

    const channelCount = Math.min(input.length, output.length, this.channelState.length);
    const blockSize = input[0].length;

    // Advance the LFO (also through silence) and tell the window where it is, about 23 times a second
    const phaseEnd = (this.phase + (rate * blockSize) / this.sampleRate) % 1;
    this.phase = phaseEnd;
    if ((this._untilPost -= blockSize) <= 0) {
      this._untilPost = 2048;
      this.port.postMessage({ type: 'lfo', phase: phaseEnd, time: globalThis.currentTime });
    }

    // Silence-block fast path (skips chorus delay lines once 50ms buffer drains)
    let blockPeak = 0;
    for (let ch = 0; ch < channelCount; ch++) {
      const inCh = input[ch];
      for (let i = 0; i < blockSize; i++) {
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
      const lastDelay = state.lastDelay;
      const channelPhase = phaseEnd + channel * 0.25 * stereoWidth;
      const vGains = channel === 0 ? voiceGainL : voiceGainR;
      let writeIdx = state.writeIndex;
      let bass = state.bass || 0;

      // One LFO value per block; the delay ramps to it from where the last block ended
      for (let v = 0; v < voices; v++) {
        const t = (channelPhase + v * voiceSpacing) % 1;
        const tri = t < 0.25 ? 4 * t : (t < 0.75 ? 2 - 4 * t : 4 * t - 4);
        const lfo = Math.sin(t * 2 * Math.PI) * 0.7 + tri * 0.3;
        const end = Math.max(1, Math.min(maxDelayLimit, (voiceOffsetsMs[v] + lfo * modDepthMs) * msToSamples));
        const start = lastDelay[v] < 0 ? end : lastDelay[v];
        vDelay[v] = start;
        vDelayStep[v] = (end - start) * invBlockSize;
        lastDelay[v] = end;
      }
      for (let v = voices; v < 5; v++) lastDelay[v] = -1;

      for (let i = 0; i < blockSize; i++) {
        bass += (inputChannel[i] - bass) * bassCoeff;
        const still = bass * anchor;
        const inputSample = inputChannel[i] - still;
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

        outputChannel[i] = still + dry * inputSample + copies * chorusSum;
      }

      state.writeIndex = writeIdx;
      state.bass = Math.abs(bass) > 1e-20 ? bass : 0;
    }

    return true;
  }
}

registerProcessor('stardust-chorus-processor', gated(StardustChorusProcessor));
