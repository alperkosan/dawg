/**
 * MultiBandEQ Processor V2 - Dynamic Bands
 * Supports N-band parametric EQ with real-time parameter updates
 *
 * Architecture:
 * - Message-based band updates (not AudioParam)
 * - Any number of bands
 * - Per-band type support (peaking, lowshelf, highshelf, notch, lowpass, highpass)
 * - Cached coefficient calculation
 * - Dynamic bands (bell and shelves): when the sound around the band rises above its threshold, the
 *   band's gain moves by ratio, down (`dynamicMode: 'down'`, default) or up ('up'), by at most `range` dB (24).
 *   The detector hears the band's own input (`key: 'self'`) or the second input ('side'), the channel chosen
 *   in the effect's `scSourceId`. Posts { type: 'dynamics', reduction: { [bandId]: dB }, level: { [bandId]: dB }, key }
 *   where a lifted band has a negative reduction.
 * - Cuts can be 12, 24 or 48 dB/oct (`slope`), bands can work on the middle or the sides only (`place`).
 * - { type: 'listen', band: id | null } lets only that band's range through, to find a tone by ear.
 * Bands saved without these fields sound exactly as before them.
 */
import { matchedEQ } from '../matched-eq.js';
import { bandSections, listenSections, placeOf, sectionCount } from '../eq-bands.js';
import { gated } from '../idle-gate.js';

const SUM = 0, DIFF = 1, KEY = 2; // what a detector hears: left and right together, their difference, the key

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
    const po = options?.processorOptions;
    const saved = po?.settings?.bands;
    this.bands = Array.isArray(saved) ? saved : [
      { id: 'band-1', type: 'lowshelf', frequency: 100, gain: 0, q: 0.71, active: true, dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 },
      { id: 'band-2', type: 'peaking', frequency: 1000, gain: 0, q: 1.5, active: true, dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 },
      { id: 'band-3', type: 'highshelf', frequency: 8000, gain: 0, q: 0.71, active: true, dynamicEnabled: false, threshold: -12, ratio: 2, attack: 10, release: 100 }
    ];

    // Filter state per channel: the biquads of each band (one, or more for a steep cut)
    this.channelState = [
      { filters: this.bands.map(() => [this.createFilter()]) },
      { filters: this.bands.map(() => [this.createFilter()]) }
    ];
    this.detectors = this.bands.map(() => this.createDetector());
    this._sincePost = 0;

    // Coefficient cache (dirty flag pattern)
    this.coeffsDirty = true;
    this._activeBands = []; // Pre-filtered active bands for zero-branch hot loop
    this._chains = [[], []]; // biquads each channel passes, in order: with bands in the middle or sides, mid and side
    this._hasDynamicBand = false;
    this._placed = false; // some band works on the middle or the sides only
    this._ms = false; // the filters hold mid and side instead of left and right
    this._keyed = false; // some dynamic band listens to the key
    this._scratchBuf = new Float32Array(128);
    this._mid = new Float32Array(128);
    this._side = new Float32Array(128);
    this._silentBlocks = 0;

    // A key is chosen when the node is made with one; the mixer confirms with a 'sidechain' message
    this._keyConnected = Boolean(po?.keyed ?? po?.settings?.scSourceId);
    this._listen = null; // { id, dirty, filters: [[...], [...]] } while a band is heard alone

    // Message handler for band updates
    this.port.onmessage = (e) => {
      if (e.data.type === 'updateBands' || (e.data.type === 'updateSettings' && Array.isArray(e.data.settings?.bands))) {
        const next = e.data.bands || e.data.settings?.bands || this.bands;
        this.coeffsDirty = true;
        if (this._listen) this._listen.dirty = true;

        // Each band keeps its own filter memory when others are added, removed or reordered (no clicks)
        const taken = new Set();
        const from = next.map((band, i) => {
          const old = band.id === undefined ? i : this.bands.findIndex((b, j) => b.id === band.id && !taken.has(j));
          if (old < 0 || old >= this.bands.length || taken.has(old)) return -1;
          taken.add(old);
          return old;
        });
        for (const state of this.channelState) {
          state.filters = from.map((i) => (i < 0 ? [this.createFilter()] : state.filters[i]));
        }
        this.detectors = from.map((i) => (i < 0 ? this.createDetector() : this.detectors[i]));
        this.bands = next;
      } else if (e.data.type === 'bypass') {
        this.bypassed = Boolean(e.data.data?.bypassed ?? e.data.value);
      } else if (e.data.type === 'sidechain') {
        this._keyConnected = Boolean(e.data.connected);
      } else if (e.data.type === 'listen') {
        const id = e.data.band;
        this._listen = id === null || id === undefined ? null
          : this._listen?.id === id ? this._listen : { id, dirty: true, filters: null };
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
    return { on: false, s1: 0, s2: 0, envelope: 0, reduction: 0, applied: 0, level: -120 };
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
    return matchedEQ(band.type, band.frequency, band.gain, band.q, this.sampleRate, reduction);
  }

  /**
   * Update all filter coefficients (only when dirty)
   * @returns {boolean} whether the chains were rebuilt
   */
  updateCoefficients() {
    if (!this.coeffsDirty) return false;

    const activeBands = [];
    let hasDynamic = false;
    let placed = false;
    let keyed = false;

    for (let i = 0; i < this.bands.length; i++) {
      const band = this.bands[i];
      const hasGain = band.type === 'peaking' || band.type === 'lowshelf' || band.type === 'highshelf';
      const isGainNeutral = hasGain && Math.abs(band.gain || 0) < 0.005;
      const dynamic = Boolean(hasGain && band.dynamicEnabled);

      // A steep cut needs more biquads; the ones it keeps keep their memory
      const count = sectionCount(band);
      for (const state of this.channelState) {
        const own = state.filters[i];
        while (own.length < count) own.push(this.createFilter());
        own.length = count;
      }

      if (!band.active || (isGainNeutral && !dynamic)) {
        for (let ch = 0; ch < this.channelState.length; ch++) {
          for (const filter of this.channelState[ch].filters[i]) {
            filter.b0 = 1; filter.b1 = 0; filter.b2 = 0; filter.a1 = 0; filter.a2 = 0;
            filter.s1 = 0; filter.s2 = 0;
          }
        }
        this.detectors[i].on = false;
        this.detectors[i].reduction = 0;
        continue;
      }

      const detector = this.detectors[i];
      if (dynamic) this.setDetector(detector, band);
      else { detector.on = false; detector.reduction = 0; }
      if (dynamic && detector.source === KEY && !this._keyConnected) detector.reduction = 0;
      detector.applied = detector.reduction;

      const sections = count === 1 ? [this.calculateCoefficients(band, detector.reduction)] : bandSections(band, this.sampleRate);
      for (let ch = 0; ch < this.channelState.length; ch++) {
        const own = this.channelState[ch].filters[i];
        for (let k = 0; k < count; k++) {
          const filter = own[k], coeffs = sections[k];
          filter.b0 = coeffs.b0;
          filter.b1 = coeffs.b1;
          filter.b2 = coeffs.b2;
          filter.a1 = coeffs.a1;
          filter.a2 = coeffs.a2;
        }
      }
      activeBands.push(i);
      if (dynamic) hasDynamic = true;
      if (dynamic && detector.source === KEY) keyed = true;
      if (placeOf(band) !== 'stereo') placed = true;
    }

    // What each channel passes. With bands in the middle or the sides, channel 0 is the middle and 1 the sides.
    const chains = [[], []];
    for (const i of activeBands) {
      const place = placeOf(this.bands[i]);
      if (place !== 'side') chains[0].push(...this.channelState[0].filters[i]);
      if (place !== 'mid') chains[1].push(...this.channelState[1].filters[i]);
    }

    this._activeBands = activeBands;
    this._chains = chains;
    this._hasDynamicBand = hasDynamic;
    this._placed = placed;
    this._keyed = keyed;
    this.coeffsDirty = false;
    return true;
  }

  /**
   * Filters hold left and right, or mid and side. Switching between them carries the memory over, and a
   * filter that no channel passes any more forgets, so that nothing old rings out when it comes back.
   */
  settleStates(ms, rebuilt) {
    if (ms !== this._ms) {
      const [a, b] = this.channelState;
      for (let i = 0; i < a.filters.length; i++) {
        for (let k = 0; k < a.filters[i].length; k++) {
          const x = a.filters[i][k], y = b.filters[i][k];
          if (!y) continue;
          const k1 = ms ? 0.5 : 1, s1 = x.s1, s2 = x.s2;
          x.s1 = (s1 + y.s1) * k1; x.s2 = (s2 + y.s2) * k1;
          y.s1 = (s1 - y.s1) * k1; y.s2 = (s2 - y.s2) * k1;
        }
      }
      this._ms = ms;
      rebuilt = true;
    }
    if (!rebuilt || !this._placed) return;
    for (let ch = 0; ch < 2; ch++) {
      const heard = new Set(this._chains[ch]);
      for (const own of this.channelState[ch].filters) for (const f of own) if (!heard.has(f)) { f.s1 = 0; f.s2 = 0; }
    }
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
    const range = Number(band.range ?? 24);
    d.range = Number.isFinite(range) ? Math.max(0, Math.min(24, range)) : 24;
    d.up = band.dynamicMode === 'up';
    d.source = band.key === 'side' ? KEY : placeOf(band) === 'side' ? DIFF : SUM;
    d.place = placeOf(band);
  }

  /** Follows one dynamic band over a few samples and moves its gain. Channels are linked. */
  followBand(index, input, key, channelCount, start, end) {
    const d = this.detectors[index];
    if (d.source === KEY && !this._keyConnected) {
      // Nothing to listen to: the band stays where it is set, it does not fall back to its own sound
      d.envelope = 0; d.s1 = 0; d.s2 = 0; d.reduction = 0; d.level = null;
      if (d.applied !== 0) this.moveBand(index, d);
      return;
    }
    const from = d.source === KEY ? key : input;
    const count = d.source === KEY ? (from ? from.length : 0) : channelCount;
    const a = count > 0 ? from[0] : null;
    const b = count > 1 ? from[1] : null;
    const mode = d.source === DIFF ? 1 : 0;
    let { s1, s2, envelope } = d;
    for (let i = start; i < end; i++) {
      // A key without channels is a quiet key
      const x = a === null ? 0 : mode === 0 ? (b !== null ? (a[i] + b[i]) * 0.5 : a[i]) : (b !== null ? (a[i] - b[i]) * 0.5 : 0);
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

    d.level = envelope > 1e-6 ? 20 * Math.log10(envelope) : -120;
    const over = d.level - d.threshold;
    const moved = over > 0 ? Math.min(d.range, over * d.slope) : 0;
    d.reduction = d.up ? -moved : moved;
    if (Math.abs(d.reduction - d.applied) < 0.02) return;
    this.moveBand(index, d);
  }

  moveBand(index, d) {
    d.applied = d.reduction;
    const c = this.calculateCoefficients(this.bands[index], d.reduction);
    for (let ch = 0; ch < this.channelState.length; ch++) {
      const f = this.channelState[ch].filters[index][0];
      f.b0 = c.b0; f.b1 = c.b1; f.b2 = c.b2; f.a1 = c.a1; f.a2 = c.a2;
    }
  }

  process(inputs, outputs, parameters) {
    this.render(inputs, outputs, parameters);
    if (this._listen && outputs[0]?.length) this.listen(inputs[0], outputs[0]);
    return true;
  }

  /**
   * Only the range of the band being heard goes out: of the sound that comes in, so that what a cut takes
   * away can be heard too. The EQ keeps running underneath, so ending it leaves no trace.
   */
  listen(input, output) {
    const l = this._listen;
    const band = this.bands.find((b) => b.id === l.id);
    if (!band || !input?.length) { for (const ch of output) ch.fill(0); return; }
    if (l.dirty) {
      const sections = listenSections(band, this.sampleRate);
      l.filters = [0, 1].map((ch) => sections.map((c, k) => ({ ...(l.filters?.[ch]?.[k] || this.createFilter()), ...c })));
      l.dirty = false;
    }
    for (let ch = 0; ch < output.length && ch < 2; ch++) {
      const buf = output[ch];
      buf.set(input[Math.min(ch, input.length - 1)]);
      for (const f of l.filters[ch]) {
        let s1 = f.s1, s2 = f.s2;
        for (let i = 0; i < buf.length; i++) {
          const x = buf[i];
          const y = f.b0 * x + s1;
          s1 = f.b1 * x - f.a1 * y + s2;
          s2 = f.b2 * x - f.a2 * y;
          buf[i] = y;
        }
        f.s1 = Number.isFinite(s1) && Math.abs(s1) > 1e-20 ? s1 : 0;
        f.s2 = Number.isFinite(s2) && Math.abs(s2) > 1e-20 ? s2 : 0;
      }
    }
  }

  render(inputs, outputs, parameters) {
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
    const rebuilt = this.updateCoefficients();

    // Get wet/dry mix and output gain
    const wet = parameters.wet[0] !== undefined ? parameters.wet[0] : 1.0;
    const dry = 1 - wet;
    const outputGain = parameters.output[0] !== undefined ? parameters.output[0] : 1.0;

    const channelCount = Math.min(input.length, output.length);
    const activeBands = this._activeBands;
    const activeCount = activeBands.length;
    const blockSize = input[0].length;
    const key = inputs[1];

    const ms = this._placed && channelCount > 1;
    if (rebuilt || ms !== this._ms) this.settleStates(ms, rebuilt);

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

    // Silence-block fast path (skips 4-8 biquads on idle tracks once filter states decay). Not while a band
    // follows the key: that one has to keep hearing it.
    let blockPeak = 0;
    for (let ch = 0; ch < channelCount; ch++) {
      const inCh = input[ch];
      for (let i = 0; i < blockSize; i++) { // every sample: a stride goes blind to tones at its own rate
        const a = inCh[i] < 0 ? -inCh[i] : inCh[i];
        if (a > blockPeak) blockPeak = a;
      }
    }
    if (blockPeak < 1e-6 && !(this._keyed && this._keyConnected)) {
      this._silentBlocks++;
      let ringing = false;
      for (let ch = 0; ch < channelCount && !ringing; ch++) {
        for (const f of this._chains[ch]) {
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
      if (ms) {
        this.renderMidSide(input, output, blockSize, wet, dry, outputGain);
        return true;
      }
      const isFullWet = wet >= 0.9999;
      let workBuf = this._scratchBuf;
      if (!isFullWet && workBuf.length !== blockSize) {
        workBuf = new Float32Array(blockSize);
        this._scratchBuf = workBuf;
      }

      for (let channel = 0; channel < channelCount; channel++) {
        const inputChannel = input[channel];
        const outputChannel = output[channel];
        const chain = this._chains[channel];
        const buf = isFullWet ? outputChannel : workBuf;
        if (!chain.length) { // a mono sound with bands on the sides only
          buf.set(inputChannel);
        } else {
          // First active band reads directly from inputChannel into buf
          const firstFilter = chain[0];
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
        this.runChain(chain, buf, 1, blockSize);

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
    const [chain0, chain1] = this._chains;
    for (let start = 0; start < blockSize; start += 16) {
      const end = Math.min(blockSize, start + 16);
      for (let bi = 0; bi < activeCount; bi++) {
        const d = this.detectors[activeBands[bi]];
        if (d.on && !(d.place === 'side' && channelCount < 2)) this.followBand(activeBands[bi], input, key, channelCount, start, end);
      }
      if (ms) {
        const L = input[0], R = input[1], outL = output[0], outR = output[1];
        for (let i = start; i < end; i++) {
          const l = L[i], r = R[i];
          let m = (l + r) * 0.5, s = (l - r) * 0.5;
          for (let k = 0; k < chain0.length; k++) {
            const f = chain0[k], x = m;
            m = f.b0 * x + f.s1;
            f.s1 = f.b1 * x - f.a1 * m + f.s2;
            f.s2 = f.b2 * x - f.a2 * m;
          }
          for (let k = 0; k < chain1.length; k++) {
            const f = chain1[k], x = s;
            s = f.b0 * x + f.s1;
            f.s1 = f.b1 * x - f.a1 * s + f.s2;
            f.s2 = f.b2 * x - f.a2 * s;
          }
          outL[i] = (dry * l + wet * (m + s)) * outputGain;
          outR[i] = (dry * r + wet * (m - s)) * outputGain;
        }
        continue;
      }
      for (let channel = 0; channel < channelCount; channel++) {
        const inputChannel = input[channel];
        const outputChannel = output[channel];
        const chain = this._chains[channel];
        const length = chain.length;
        for (let i = start; i < end; i++) {
          let y = inputChannel[i];
          for (let bi = 0; bi < length; bi++) {
            const f = chain[bi];
            const x = y;
            y = f.b0 * x + f.s1;
            f.s1 = f.b1 * x - f.a1 * y + f.s2;
            f.s2 = f.b2 * x - f.a2 * y;
          }
          outputChannel[i] = (dry * inputChannel[i] + wet * y) * outputGain;
        }
      }
    }
    for (let channel = 0; channel < 2; channel++) {
      for (const f of this._chains[channel]) {
        if (!Number.isFinite(f.s1) || Math.abs(f.s1) < 1e-20) f.s1 = 0;
        if (!Number.isFinite(f.s2) || Math.abs(f.s2) < 1e-20) f.s2 = 0;
      }
    }

    this._sincePost += blockSize;
    if (this._sincePost >= 768) {
      this._sincePost = 0;
      const reduction = {};
      const level = {};
      for (const b of activeBands) {
        const d = this.detectors[b];
        if (!d.on) continue;
        const id = this.bands[b].id ?? b;
        reduction[id] = d.reduction;
        if (d.level !== null) level[id] = d.level;
      }
      this.port.postMessage({ type: 'dynamics', reduction, level, key: this._keyConnected });
    }

    return true;
  }

  /** Biquads `from` on of a chain, in place on buf (band-outer, sample-inner) */
  runChain(chain, buf, from, blockSize) {
    for (let bi = from; bi < chain.length; bi++) {
      const filter = chain[bi];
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
  }

  /** Static bands with some on the middle or the sides: filter mid and side, then back to left and right. */
  renderMidSide(input, output, blockSize, wet, dry, outputGain) {
    if (this._mid.length !== blockSize) { this._mid = new Float32Array(blockSize); this._side = new Float32Array(blockSize); }
    const mid = this._mid, side = this._side;
    const L = input[0], R = input[1];
    for (let i = 0; i < blockSize; i++) {
      mid[i] = (L[i] + R[i]) * 0.5;
      side[i] = (L[i] - R[i]) * 0.5;
    }
    this.runChain(this._chains[0], mid, 0, blockSize);
    this.runChain(this._chains[1], side, 0, blockSize);
    const outL = output[0], outR = output[1];
    for (let i = 0; i < blockSize; i++) {
      outL[i] = (dry * L[i] + wet * (mid[i] + side[i])) * outputGain;
      outR[i] = (dry * R[i] + wet * (mid[i] - side[i])) * outputGain;
    }
  }
}

registerProcessor('multiband-eq-processor-v2', gated(MultiBandEQProcessorV2, { hold: 3 }));
