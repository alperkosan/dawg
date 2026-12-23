/**
 * MultiBandEQ Processor V2 - Dynamic Bands
 * Supports N-band parametric EQ with real-time parameter updates
 *
 * Architecture:
 * - Message-based band updates (not AudioParam)
 * - Any number of bands
 * - Per-band type support (peaking, lowshelf, highshelf, notch, lowpass, highpass)
 * - Cached coefficient calculation
 * - Dynamic bands (bell and shelves): when the input around the band rises above its threshold, the
 *   band's gain is turned down by ratio. Posts { type: 'dynamics', reduction: { [bandId]: dB } }.
 */
import { gated } from '../idle-gate.js';

class MultiBandEQProcessorV2 extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'wet', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'output', defaultValue: 1.0, minValue: 0, maxValue: 2 }
    ];
  }

  constructor(options) {
    super(options);
    this.sampleRate = globalThis.sampleRate || 48000;

    // Bands given at creation, else a flat 3-band EQ
    const saved = options?.processorOptions?.settings?.bands;
    this.bands = Array.isArray(saved) ? saved : [
      { id: 'band-1', type: 'lowshelf', frequency: 100, gain: 0, q: 0.71, active: true, dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 },
      { id: 'band-2', type: 'peaking', frequency: 1000, gain: 0, q: 1.5, active: true, dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 },
      { id: 'band-3', type: 'highshelf', frequency: 8000, gain: 0, q: 0.71, active: true, dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 }
    ];

    // Filter state per channel, one filter per band
    this.channelState = [
      { filters: this.createFilters(this.bands.length) },
      { filters: this.createFilters(this.bands.length) }
    ];
    this.detectors = this.bands.map(() => this.createDetector());
    this._sincePost = 0;

    // Coefficient cache (dirty flag pattern)
    this.coeffsDirty = true;
    this._activeBands = []; // Pre-filtered active bands for zero-branch hot loop
    this._hasDynamicBand = false;
    this._scratchBuf = new Float32Array(128);
    this._silentBlocks = 0;

    // Message handler for band updates
    this.port.onmessage = (e) => {
      if (e.data.type === 'updateBands' || (e.data.type === 'updateSettings' && Array.isArray(e.data.settings?.bands))) {
        const next = e.data.bands || e.data.settings?.bands || this.bands;
        this.coeffsDirty = true;

        // Each band keeps its own filter memory when others are added, removed or reordered (no clicks)
        const taken = new Set();
        const from = next.map((band, i) => {
          const old = band.id === undefined ? i : this.bands.findIndex((b, j) => b.id === band.id && !taken.has(j));
          if (old < 0 || old >= this.bands.length || taken.has(old)) return -1;
          taken.add(old);
          return old;
        });
        for (const state of this.channelState) {
          state.filters = from.map((i) => (i < 0 ? this.createFilter() : state.filters[i]));
        }
        this.detectors = from.map((i) => (i < 0 ? this.createDetector() : this.detectors[i]));
        this.bands = next;
      } else if (e.data.type === 'bypass') {
        this.bypassed = Boolean(e.data.data?.bypassed ?? e.data.value);
      }
    };

    this.bypassed = false;

    console.log('[MultiBandEQV2] Initialized with', this.bands.length, 'bands');
  }

  createFilter() {
    return {
      // Coefficients (pre-normalized)
      b0: 1, b1: 0, b2: 0, a1: 0, a2: 0,
      // 🎯 EQ-1: Transposed Direct Form II state (more stable than DF-I)
      s1: 0, s2: 0
    };
  }

  createDetector() {
    return { on: false, s1: 0, s2: 0, envelope: 0, reduction: 0, applied: 0 };
  }

  createFilters(count) {
    const filters = [];
    for (let i = 0; i < count; i++) {
      filters.push(this.createFilter());
    }
    return filters;
  }

  /**
   * Calculate biquad coefficients for different filter types
   */
  calculateCoefficients(band, reduction = 0) {
    const freq = Math.max(20, Math.min(20000, band.frequency));
    const gain = Math.max(-24, Math.min(24, band.gain)) - reduction;
    const q = Math.max(0.1, Math.min(18, band.q));

    const w0 = 2 * Math.PI * freq / this.sampleRate;
    const cosw0 = Math.cos(w0);
    const sinw0 = Math.sin(w0);
    const alpha = sinw0 / (2 * q);
    const A = Math.pow(10, gain / 40); // dB to linear

    const sqrtA = Math.sqrt(A);

    let b0, b1, b2, a0, a1, a2;

    switch (band.type) {
      case 'peaking':
        b0 = 1 + alpha * A;
        b1 = -2 * cosw0;
        b2 = 1 - alpha * A;
        a0 = 1 + alpha / A;
        a1 = -2 * cosw0;
        a2 = 1 - alpha / A;
        break;

      case 'lowshelf':
        b0 = A * ((A + 1) - (A - 1) * cosw0 + 2 * sqrtA * alpha);
        b1 = 2 * A * ((A - 1) - (A + 1) * cosw0);
        b2 = A * ((A + 1) - (A - 1) * cosw0 - 2 * sqrtA * alpha);
        a0 = (A + 1) + (A - 1) * cosw0 + 2 * sqrtA * alpha;
        a1 = -2 * ((A - 1) + (A + 1) * cosw0);
        a2 = (A + 1) + (A - 1) * cosw0 - 2 * sqrtA * alpha;
        break;

      case 'highshelf':
        b0 = A * ((A + 1) + (A - 1) * cosw0 + 2 * sqrtA * alpha);
        b1 = -2 * A * ((A - 1) + (A + 1) * cosw0);
        b2 = A * ((A + 1) + (A - 1) * cosw0 - 2 * sqrtA * alpha);
        a0 = (A + 1) - (A - 1) * cosw0 + 2 * sqrtA * alpha;
        a1 = 2 * ((A - 1) - (A + 1) * cosw0);
        a2 = (A + 1) - (A - 1) * cosw0 - 2 * sqrtA * alpha;
        break;

      case 'notch':
        b0 = 1;
        b1 = -2 * cosw0;
        b2 = 1;
        a0 = 1 + alpha;
        a1 = -2 * cosw0;
        a2 = 1 - alpha;
        break;

      case 'lowpass':
        b0 = (1 - cosw0) / 2;
        b1 = 1 - cosw0;
        b2 = (1 - cosw0) / 2;
        a0 = 1 + alpha;
        a1 = -2 * cosw0;
        a2 = 1 - alpha;
        break;

      case 'highpass':
        b0 = (1 + cosw0) / 2;
        b1 = -(1 + cosw0);
        b2 = (1 + cosw0) / 2;
        a0 = 1 + alpha;
        a1 = -2 * cosw0;
        a2 = 1 - alpha;
        break;

      default:
        // Passthrough
        return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };
    }

    // Pre-normalize (divide by a0)
    return {
      b0: b0 / a0,
      b1: b1 / a0,
      b2: b2 / a0,
      a1: a1 / a0,
      a2: a2 / a0
    };
  }

  /**
   * Update all filter coefficients (only when dirty)
   */
  updateCoefficients() {
    if (!this.coeffsDirty) return;

    const activeBands = [];
    let hasDynamic = false;

    for (let i = 0; i < this.bands.length; i++) {
      const band = this.bands[i];
      const hasGain = band.type === 'peaking' || band.type === 'lowshelf' || band.type === 'highshelf';
      const isGainNeutral = hasGain && Math.abs(band.gain || 0) < 0.005;
      const dynamic = Boolean(hasGain && band.dynamicEnabled);

      if (!band.active || (isGainNeutral && !dynamic)) {
        for (let ch = 0; ch < this.channelState.length; ch++) {
          const filter = this.channelState[ch].filters[i];
          filter.b0 = 1; filter.b1 = 0; filter.b2 = 0; filter.a1 = 0; filter.a2 = 0;
          filter.s1 = 0; filter.s2 = 0;
        }
        this.detectors[i].on = false;
        this.detectors[i].reduction = 0;
        continue;
      }

      const detector = this.detectors[i];
      if (dynamic) this.setDetector(detector, band);
      else { detector.on = false; detector.reduction = 0; }
      detector.applied = detector.reduction;

      const coeffs = this.calculateCoefficients(band, detector.reduction);
      for (let ch = 0; ch < this.channelState.length; ch++) {
        const filter = this.channelState[ch].filters[i];
        filter.b0 = coeffs.b0;
        filter.b1 = coeffs.b1;
        filter.b2 = coeffs.b2;
        filter.a1 = coeffs.a1;
        filter.a2 = coeffs.a2;
      }
      activeBands.push(i);
      if (dynamic) hasDynamic = true;
    }

    this._activeBands = activeBands;
    this._hasDynamicBand = hasDynamic;
    this.coeffsDirty = false;
  }

  /** What a dynamic band listens to: the input below, around or above its frequency. */
  setDetector(d, band) {
    const f = Math.max(20, Math.min(20000, band.frequency));
    const g = Math.tan((Math.PI * Math.min(f, this.sampleRate * 0.45)) / this.sampleRate);
    d.on = true;
    d.type = band.type;
    d.k = band.type === 'peaking' ? 1 / Math.max(0.4, Math.min(8, band.q)) : 1.41;
    d.a1 = 1 / (1 + g * (g + d.k));
    d.a2 = g * d.a1;
    d.a3 = g * d.a2;
    d.threshold = band.threshold ?? -12;
    d.slope = 1 - 1 / Math.max(1, band.ratio ?? 2);
    d.attack = Math.exp(-1000 / (Math.max(0.1, band.attack ?? 10) * this.sampleRate));
    d.release = Math.exp(-1000 / (Math.max(1, band.release ?? 100) * this.sampleRate));
  }

  /** Follows one dynamic band over a few samples and moves its gain. Channels are linked. */
  followBand(index, input, channelCount, start, end) {
    const d = this.detectors[index];
    let { s1, s2, envelope } = d;
    for (let i = start; i < end; i++) {
      const x = channelCount > 1 ? (input[0][i] + input[1][i]) * 0.5 : input[0][i];
      const v3 = x - s2;
      const v1 = d.a1 * s1 + d.a2 * v3;
      const v2 = s2 + d.a2 * s1 + d.a3 * v3;
      s1 = 2 * v1 - s1;
      s2 = 2 * v2 - s2;
      const y = Math.abs(d.type === 'peaking' ? d.k * v1 : d.type === 'lowshelf' ? v2 : x - d.k * v1 - v2);
      envelope = y + (envelope - y) * (y > envelope ? d.attack : d.release);
    }
    if (!Number.isFinite(s1) || !Number.isFinite(s2)) { s1 = 0; s2 = 0; envelope = 0; }
    d.s1 = Math.abs(s1) < 1e-15 ? 0 : s1;
    d.s2 = Math.abs(s2) < 1e-15 ? 0 : s2;
    d.envelope = envelope < 1e-15 ? 0 : envelope;

    const over = (envelope > 1e-6 ? 20 * Math.log10(envelope) : -120) - d.threshold;
    d.reduction = over > 0 ? Math.min(24, over * d.slope) : 0;
    if (Math.abs(d.reduction - d.applied) < 0.02) return;
    d.applied = d.reduction;
    const c = this.calculateCoefficients(this.bands[index], d.reduction);
    for (let ch = 0; ch < channelCount; ch++) {
      const f = this.channelState[ch].filters[index];
      f.b0 = c.b0; f.b1 = c.b1; f.b2 = c.b2; f.a1 = c.a1; f.a2 = c.a2;
    }
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];

    // Bypass or no input (zero allocation)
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

    // Update coefficients if needed (once per block)
    this.updateCoefficients();

    // Get wet/dry mix and output gain
    const wet = parameters.wet[0] !== undefined ? parameters.wet[0] : 1.0;
    const dry = 1 - wet;
    const outputGain = parameters.output[0] !== undefined ? parameters.output[0] : 1.0;

    const channelCount = Math.min(input.length, output.length);
    const activeBands = this._activeBands;
    const activeCount = activeBands.length;
    const blockSize = input[0].length;

    // Fast passthrough when no active bands need filtering
    if (activeCount === 0 || wet <= 0.0001) {
      if (outputGain === 1.0) {
        for (let ch = 0; ch < channelCount; ch++) output[ch].set(input[ch]);
      } else {
        for (let ch = 0; ch < channelCount; ch++) {
          const inCh = input[ch], outCh = output[ch];
          for (let i = 0; i < blockSize; i++) outCh[i] = inCh[i] * outputGain;
        }
      }
      return true;
    }

    // Silence-block fast path (skips 4-8 biquads on idle tracks once filter states decay)
    let blockPeak = 0;
    for (let ch = 0; ch < channelCount; ch++) {
      const inCh = input[ch];
      for (let i = 0; i < blockSize; i++) { // every sample: a stride goes blind to tones at its own rate
        const a = inCh[i] < 0 ? -inCh[i] : inCh[i];
        if (a > blockPeak) blockPeak = a;
      }
    }
    if (blockPeak < 1e-6) {
      this._silentBlocks++;
      let ringing = false;
      for (let ch = 0; ch < channelCount && !ringing; ch++) {
        for (const b of activeBands) {
          const f = this.channelState[ch].filters[b];
          if (Math.abs(f.s1) + Math.abs(f.s2) > 1e-6) { ringing = true; break; }
        }
      }
      if (this._silentBlocks > 8 && !ringing) {
        for (let ch = 0; ch < channelCount; ch++) output[ch].fill(0);
        return true;
      }
    } else {
      this._silentBlocks = 0;
    }

    // Fast register-flattened static EQ path (band-outer, sample-inner loop: ~10x faster in V8)
    if (!this._hasDynamicBand) {
      const isFullWet = wet >= 0.9999;
      let workBuf = this._scratchBuf;
      if (!isFullWet && workBuf.length !== blockSize) {
        workBuf = new Float32Array(blockSize);
        this._scratchBuf = workBuf;
      }

      for (let channel = 0; channel < channelCount; channel++) {
        const inputChannel = input[channel];
        const outputChannel = output[channel];
        const filters = this.channelState[channel].filters;
        const buf = isFullWet ? outputChannel : workBuf;

        // First active band reads directly from inputChannel into buf
        const firstFilter = filters[activeBands[0]];
        {
          const b0 = firstFilter.b0, b1 = firstFilter.b1, b2 = firstFilter.b2;
          const a1 = firstFilter.a1, a2 = firstFilter.a2;
          let s1 = firstFilter.s1, s2 = firstFilter.s2;
          for (let i = 0; i < blockSize; i++) {
            const x = inputChannel[i];
            const y = b0 * x + s1;
            s1 = b1 * x - a1 * y + s2;
            s2 = b2 * x - a2 * y;
            buf[i] = y;
          }
          if (!Number.isFinite(s1) || !Number.isFinite(s2)) {
            firstFilter.s1 = 0; firstFilter.s2 = 0;
            buf.set(inputChannel);
          } else {
            firstFilter.s1 = (s1 > -1e-20 && s1 < 1e-20) ? 0 : s1;
            firstFilter.s2 = (s2 > -1e-20 && s2 < 1e-20) ? 0 : s2;
          }
        }

        // Remaining active bands process in-place on buf
        for (let bi = 1; bi < activeCount; bi++) {
          const filter = filters[activeBands[bi]];
          const b0 = filter.b0, b1 = filter.b1, b2 = filter.b2;
          const a1 = filter.a1, a2 = filter.a2;
          let s1 = filter.s1, s2 = filter.s2;
          for (let i = 0; i < blockSize; i++) {
            const x = buf[i];
            const y = b0 * x + s1;
            s1 = b1 * x - a1 * y + s2;
            s2 = b2 * x - a2 * y;
            buf[i] = y;
          }
          if (!Number.isFinite(s1) || !Number.isFinite(s2)) {
            filter.s1 = 0; filter.s2 = 0;
          } else {
            filter.s1 = (s1 > -1e-20 && s1 < 1e-20) ? 0 : s1;
            filter.s2 = (s2 > -1e-20 && s2 < 1e-20) ? 0 : s2;
          }
        }

        // Apply dry/wet & outputGain if non-unity
        if (!isFullWet) {
          for (let i = 0; i < blockSize; i++) {
            outputChannel[i] = (dry * inputChannel[i] + wet * buf[i]) * outputGain;
          }
        } else if (outputGain !== 1.0) {
          for (let i = 0; i < blockSize; i++) {
            outputChannel[i] *= outputGain;
          }
        }
      }
      return true;
    }

    // Dynamic path: band gains move every 16 samples
    for (let start = 0; start < blockSize; start += 16) {
      const end = Math.min(blockSize, start + 16);
      for (let bi = 0; bi < activeCount; bi++) {
        if (this.detectors[activeBands[bi]].on) this.followBand(activeBands[bi], input, channelCount, start, end);
      }
      for (let channel = 0; channel < channelCount; channel++) {
        const inputChannel = input[channel];
        const outputChannel = output[channel];
        const filters = this.channelState[channel].filters;
        for (let i = start; i < end; i++) {
          let y = inputChannel[i];
          for (let bi = 0; bi < activeCount; bi++) {
            const f = filters[activeBands[bi]];
            const x = y;
            y = f.b0 * x + f.s1;
            f.s1 = f.b1 * x - f.a1 * y + f.s2;
            f.s2 = f.b2 * x - f.a2 * y;
          }
          outputChannel[i] = (dry * inputChannel[i] + wet * y) * outputGain;
        }
      }
    }
    for (let bi = 0; bi < activeCount; bi++) {
      for (let channel = 0; channel < channelCount; channel++) {
        const f = this.channelState[channel].filters[activeBands[bi]];
        if (!Number.isFinite(f.s1) || Math.abs(f.s1) < 1e-20) f.s1 = 0;
        if (!Number.isFinite(f.s2) || Math.abs(f.s2) < 1e-20) f.s2 = 0;
      }
    }

    this._sincePost += blockSize;
    if (this._sincePost >= 768) {
      this._sincePost = 0;
      const reduction = {};
      for (const b of activeBands) if (this.detectors[b].on) reduction[this.bands[b].id ?? b] = this.detectors[b].reduction;
      this.port.postMessage({ type: 'dynamics', reduction });
    }

    return true;
  }
}

registerProcessor('multiband-eq-processor-v2', gated(MultiBandEQProcessorV2, { hold: 3 }));
