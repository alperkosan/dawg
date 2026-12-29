/**
 * Scratcher: Physical Turntable & Battle-Mixer Crossfader DSP Processor.
 *
 * Unlike granular pitch shifters, real vinyl scratching is bidirectional variable-speed
 * groove scrubbing where pitch and direction are the exact derivative v(t) = dx/dt:
 *   - 4-point Catmull-Rom / Hermite cubic interpolation (clean forward & reverse playback)
 *   - 2-pole critically damped platter/hand inertia filter (audio-rate, zero polygon corners)
 *   - Magnetic phono cartridge velocity transducer (natural amplitude dip as |v| -> 0)
 *   - Independent razor-sharp battle-mixer crossfader gate (1..20 ms cut)
 *   - Built-in royalty-free DSP vinyl vocal platters (Fresh, Chirp, Ahh) + Live track capture
 *   - 7 modes: Manual (a-rate position+fader automation / mouse platter) + 6 classic hip-hop routines
 *
 * With settings.gestures, notes and clock replace the amplitude gate and pattern.
 * Messages in:  sync { beats, time }, scratch { position, fader, active }, bypass, reset/flush
 * Messages out: platter { pos, vel, fader, peak }
 */
import { ScratchGestures } from './scratch-gestures.js';
import { Coming, Selector, finite } from '../motion.js';
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';

const MANUAL = 0, BABY = 1, CHIRP = 2, HOOK = 3, TRANSFORMER = 4, FLARE = 5, TEAR = 6;
const SRC_LIVE = 0, SRC_FRESH = 1, SRC_CHIRP = 2, SRC_AHH = 3;

// Deterministic PRNG for built-in DSP vinyl vocal platters (identical across live & offline renders)
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function biquadBP(src, fc, q, sr) {
  const n = src.length;
  const out = new Float32Array(n);
  const w0 = (2 * Math.PI * Math.min(sr * 0.45, Math.max(20, fc))) / sr;
  const al = Math.sin(w0) / (2 * q);
  const inv = 1 / (1 + al);
  const b0 = al * inv, b2 = -al * inv;
  const a1 = -2 * Math.cos(w0) * inv, a2 = (1 - al) * inv;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < n; i++) {
    const x0 = src[i];
    const y0 = b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    out[i] = y0;
  }
  return out;
}

function biquadHP(src, fc, q, sr) {
  const n = src.length;
  const out = new Float32Array(n);
  const w0 = (2 * Math.PI * fc) / sr;
  const c = Math.cos(w0), al = Math.sin(w0) / (2 * q);
  const inv = 1 / (1 + al);
  const b0 = ((1 + c) * 0.5) * inv, b1 = -(1 + c) * inv, b2 = b0;
  const a1 = -2 * c * inv, a2 = (1 - al) * inv;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < n; i++) {
    const x0 = src[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    out[i] = y0;
  }
  return out;
}

function biquadLP(src, fc, q, sr) {
  const n = src.length;
  const out = new Float32Array(n);
  const w0 = (2 * Math.PI * Math.min(sr * 0.45, fc)) / sr;
  const c = Math.cos(w0), al = Math.sin(w0) / (2 * q);
  const inv = 1 / (1 + al);
  const b0 = ((1 - c) * 0.5) * inv, b1 = (1 - c) * inv, b2 = b0;
  const a1 = -2 * c * inv, a2 = (1 - al) * inv;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < n; i++) {
    const x0 = src[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    out[i] = y0;
  }
  return out;
}

/** Synthesize a royalty-free vinyl vocal scratch slice ('fresh', 'chirp', or 'ahh'). */
function buildVinylBuffer(sr, style) {
  const dur = 0.68;
  const n = Math.floor(dur * sr);
  const rng = makeRng(style === 'fresh' ? 42 : style === 'chirp' ? 99 : 137);
  const f0 = style === 'fresh' ? 176 : style === 'chirp' ? 212 : 154;

  // 1) Rich glottal harmonic pulse with natural vocal pitch bend
  const glottal = new Float32Array(n);
  let phase = 0;
  let gMax = 1e-6;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const ft = f0 * (1 + 0.065 * Math.exp(-t / 0.075) - 0.08 * (t / dur));
    phase += (2 * Math.PI * ft) / sr;
    let sum = 0;
    for (let k = 1; k <= 20; k++) sum += Math.sin(k * phase + 0.14 * k) / Math.pow(k, 1.15);
    glottal[i] = sum;
    const a = Math.abs(sum);
    if (a > gMax) gMax = a;
  }
  for (let i = 0; i < n; i++) glottal[i] /= gMax;

  // 2) Parallel morphing vocal formants + unvoiced fricative consonant burst ('Fff/Chhh/Hhh')
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) noise[i] = (rng() + rng() + rng() - 1.5) * 1.15;

  let f1a, f2a, f3a, f1b, f2b, f3b, cFreq1, cFreq2, cPeak;
  if (style === 'fresh') {
    [f1a, f2a, f3a] = [520, 1850, 2750];
    [f1b, f2b, f3b] = [720, 1180, 2550];
    [cFreq1, cFreq2, cPeak] = [3100, 5400, 1.35];
  } else if (style === 'chirp') {
    [f1a, f2a, f3a] = [360, 2260, 3100];
    [f1b, f2b, f3b] = [680, 1320, 2700];
    [cFreq1, cFreq2, cPeak] = [4200, 2100, 1.45];
  } else {
    [f1a, f2a, f3a] = [760, 1280, 2650];
    [f1b, f2b, f3b] = [540, 960, 2450];
    [cFreq1, cFreq2, cPeak] = [2400, 4100, 0.72];
  }

  const a1 = biquadBP(glottal, f1a, 6.5, sr);
  const a2 = biquadBP(glottal, f2a, 8.5, sr);
  const a3 = biquadBP(glottal, f3a, 10.0, sr);
  const b1 = biquadBP(glottal, f1b, 6.0, sr);
  const b2 = biquadBP(glottal, f2b, 7.5, sr);
  const b3 = biquadBP(glottal, f3b, 9.5, sr);
  const c1 = biquadBP(noise, cFreq1, 1.8, sr);
  const c2 = biquadBP(noise, cFreq2, 2.2, sr);
  const br = biquadBP(noise, 2400, 1.4, sr);

  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const m = Math.max(0, Math.min(1, (t - 0.04) / 0.28));
    const v1 = a1[i] * 1.1 + a2[i] * 0.95 + a3[i] * 0.55;
    const v2 = b1[i] * 1.2 + b2[i] * 0.95 + b3[i] * 0.45;
    const vocal = v1 * (1 - m) + v2 * m;
    const dt = (t - 0.014) / 0.016;
    const cEnv = Math.exp(-dt * dt) * cPeak + Math.exp(-t / 0.055) * 0.22;
    const vEnv = Math.max(0, Math.min(1, (t - 0.015) / 0.018)) * Math.exp(-Math.max(0, t - 0.36) / 0.22);
    raw[i] = fastTanh(((c1[i] * 0.8 + c2[i] * 0.5) * cEnv + vocal * vEnv * 1.38 + br[i] * 0.14 * vEnv) * 1.9);
  }

  let out = biquadLP(biquadHP(raw, 250, 0.71, sr), 6200, 0.71, sr);
  let pk = 1e-6;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(out[i]);
    if (a > pk) pk = a;
  }
  const scale = 0.9 / pk;
  for (let i = 0; i < n; i++) {
    const crack = rng() > 0.9992 ? (rng() * 2 - 1) * 0.06 : 0;
    out[i] = out[i] * scale + crack;
  }
  return out;
}

/**
 * Normalized pattern routines over u in [0, 1), strictly quantized to 1/4 and 1/8
 * musical grid subdivisions so every chirp, cut, and pull-back locks dead-on to the beat
 * at any cycle length (1, 2, or 4 beats).
 */
const PATTERNS = {
  // 1: Classic Baby / Whip scratch (razor 1-cycle forward-back whip — locks to 0.25, 0.5, 1, or 2 beats!)
  [BABY]: {
    pos: [[0.00, 0.005], [0.46, 0.42], [0.96, 0.01], [1.00, 0.005]],
    fad: [[0.00, 1], [0.94, 1], [0.98, 0], [1.00, 0]],
  },
  // 2: Chirp ('FİK! FİK! FİK! FİK!' — strict 1/4-cycle grid: 4 exact 16th/8th chirps)
  [CHIRP]: {
    pos: [
      [0.000, 0.005], [0.125, 0.38], [0.245, 0.005],
      [0.250, 0.005], [0.375, 0.42], [0.495, 0.005],
      [0.500, 0.005], [0.625, 0.40], [0.745, 0.005],
      [0.750, 0.005], [0.875, 0.44], [0.995, 0.005],
    ],
    fad: [
      [0.000, 1], [0.115, 1], [0.125, 0], [0.245, 0],
      [0.250, 1], [0.365, 1], [0.375, 0], [0.495, 0],
      [0.500, 1], [0.615, 1], [0.625, 0], [0.745, 0],
      [0.750, 1], [0.865, 1], [0.875, 0], [0.995, 0],
    ],
  },
  // 3: Boom-Bap Hook ('FİK-FİK-FİK-UUU-OOĞVVV!' — 3 tight rapid chirps + continuous decelerating reverse pull-back!)
  [HOOK]: {
    pos: [
      [0.000, 0.005], [0.145, 0.34], [0.185, 0.005],
      [0.188, 0.005], [0.335, 0.38], [0.372, 0.005],
      [0.375, 0.005], [0.585, 0.76], [0.720, 0.40], [0.855, 0.15], [0.975, 0.01], [1.000, 0.005],
    ],
    fad: [
      [0.000, 1], [0.132, 1], [0.145, 0], [0.184, 0],
      [0.188, 1], [0.322, 1], [0.335, 0], [0.371, 0],
      [0.375, 1], [0.968, 1], [0.985, 0], [1.000, 0],
    ],
  },
  // 4: Battle Transformer (strict 1/8-cycle grid: 4 sharp fader stabs on 0, 1/8, 2/8, 3/8 + long pull on 1/2->1)
  [TRANSFORMER]: {
    pos: [[0.0, 0.005], [0.500, 0.72], [0.980, 0.015], [1.0, 0.005]],
    fad: [
      [0.000, 1], [0.080, 1], [0.090, 0], [0.120, 0],
      [0.125, 1], [0.205, 1], [0.215, 0], [0.245, 0],
      [0.250, 1], [0.330, 1], [0.340, 0], [0.370, 0],
      [0.375, 1], [0.455, 1], [0.465, 0], [0.495, 0],
      [0.500, 1], [0.970, 1], [0.990, 0], [1.000, 0],
    ],
  },
  // 5: Flare / Crab (strict 1/8-cycle grid: 3 fwd clicks on 0..1/2 + 2 rev clicks on 1/2..1)
  [FLARE]: {
    pos: [[0.0, 0.005], [0.500, 0.70], [0.980, 0.015], [1.0, 0.005]],
    fad: [
      [0.000, 1], [0.125, 1], [0.135, 0], [0.160, 0],
      [0.165, 1], [0.295, 1], [0.305, 0], [0.330, 0],
      [0.335, 1], [0.485, 1], [0.495, 0],
      [0.500, 1], [0.720, 1], [0.730, 0], [0.750, 0],
      [0.755, 1], [0.970, 1], [0.990, 0], [1.000, 0],
    ],
  },
  // 6: Tear & Drag (strict 1/4-cycle grid: two-stage fwd tear 0..1/2 + heavy drag-back 1/2..1)
  [TEAR]: {
    pos: [[0.0, 0.005], [0.250, 0.36], [0.3125, 0.30], [0.500, 0.74], [0.750, 0.44], [0.980, 0.01], [1.0, 0.005]],
    fad: [[0.0, 1], [0.975, 1], [0.990, 0], [1.0, 0]],
  },
};

function evalCurve(keys, u, cosine) {
  const len = keys.length;
  if (u <= keys[0][0]) return keys[0][1];
  if (u >= keys[len - 1][0]) return keys[len - 1][1];
  for (let i = 0; i < len - 1; i++) {
    const t0 = keys[i][0], t1 = keys[i + 1][0];
    if (u >= t0 && u <= t1) {
      const span = t1 - t0;
      if (span <= 1e-7) return keys[i + 1][1];
      const f = (u - t0) / span;
      const s = cosine ? 0.5 - 0.5 * Math.cos(Math.PI * f) : f;
      return keys[i][1] + (keys[i + 1][1] - keys[i][1]) * s;
    }
  }
  return keys[len - 1][1];
}

class ScratcherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'mode', defaultValue: 3, minValue: 0, maxValue: 6, automationRate: 'k-rate' },
      { name: 'source', defaultValue: 1, minValue: 0, maxValue: 3, automationRate: 'k-rate' },
      { name: 'position', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'fader', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'triggerMode', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'cycle', defaultValue: 2, minValue: 0.25, maxValue: 8, automationRate: 'k-rate' },
      { name: 'range', defaultValue: 550, minValue: 150, maxValue: 1500, automationRate: 'k-rate' },
      { name: 'inertia', defaultValue: 4.5, minValue: 1, maxValue: 15, automationRate: 'k-rate' },
      { name: 'faderCut', defaultValue: 1.8, minValue: 0.8, maxValue: 20, automationRate: 'k-rate' },
      { name: 'stylus', defaultValue: 85, minValue: 0, maxValue: 100, automationRate: 'k-rate' },
      { name: 'pitch', defaultValue: 0, minValue: -12, maxValue: 12, automationRate: 'k-rate' },
      { name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'bpm', defaultValue: 95, minValue: 20, maxValue: 300, automationRate: 'k-rate' },
      { name: 'tempoSync', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super();
    this.sr = globalThis.sampleRate || 44100;
    this.liveSize = 1 << Math.ceil(Math.log2(this.sr * 4 + 16));
    this.liveMask = this.liveSize - 1;
    this.liveL = new Float32Array(this.liveSize);
    this.liveR = new Float32Array(this.liveSize);

    // Pre-build deterministic fallback vinyl vocal platters; replace immediately with real recorded FLAC platters if preloaded
    this.platters = {
      [SRC_FRESH]: buildVinylBuffer(this.sr, 'fresh'),
      [SRC_CHIRP]: buildVinylBuffer(this.sr, 'chirp'),
      [SRC_AHH]: buildVinylBuffer(this.sr, 'ahh'),
    };
    this._applyExternalPlatters(options?.processorOptions?.platters);

    this.gestures = new ScratchGestures(this.sr, options?.processorOptions?.settings?.gestures);
    this.sync = options?.processorOptions?.sync || null;
    this.coming = new Coming(options);
    this.modeSel = new Selector(HOOK);
    this.srcSel = new Selector(SRC_FRESH);
    this.trigSel = new Selector(0);
    this.bypassed = false;

    // Interactive mouse platter override from ScratcherUI_V2
    this.uiActive = false;
    this.uiPos = 0;
    this.uiFader = 1;

    this.reset();

    // Precompute gentle stylus output bandpass (320..6000 Hz)
    this._initStylusFilters();

    this.port.onmessage = ({ data: m }) => {
      if (!m) return;
      const d = m.data || m;
      switch (m.type) {
        case 'sync': if (!this.coming.hear(m)) this.sync = m; break;
        case 'gestures': this.gestures.configure(m.gestures); break;
        case 'clock': this.gestures.clock(m.clock, m.tempo, globalThis.currentFrame || 0); break;
        case 'notes':
          this.gestures.notes = m.turns || [];
          this.gestures.plan();
          this.port.postMessage({ type: 'heard' });
          break;
        case 'scratch':
          this.uiActive = Boolean(d.active);
          if (Number.isFinite(d.position)) this.uiPos = Math.max(0, Math.min(1, d.position));
          if (Number.isFinite(d.fader)) this.uiFader = Math.max(0, Math.min(1, d.fader));
          break;
        case 'platters':
          this._applyExternalPlatters(d.platters || m.platters);
          break;
        case 'bypass': this.bypassed = Boolean(d.bypassed ?? d.value); break;
        case 'reset':
        case 'flush': this.reset(); this.gestures.clock(null, undefined, globalThis.currentFrame || 0); break;
        default: break;
      }
    };
  }

  _applyExternalPlatters(map) {
    if (!map || typeof map !== 'object') return;
    for (const slot of [SRC_FRESH, SRC_CHIRP, SRC_AHH, 4, 5]) {
      const pcm = map[slot] || map[String(slot)];
      if (pcm && pcm.length >= 64) {
        this.platters[slot] = pcm instanceof Float32Array ? pcm : new Float32Array(pcm);
      }
    }
  }

  _initStylusFilters() {
    // 1-pole HP at 250 Hz & 1-pole LP at 4300 Hz for authentic 1995 hip-hop DJ mixer / phono cartridge tone
    this.hpCoeff = Math.exp((-2 * Math.PI * 250) / this.sr);
    this.lpCoeff = 1 - Math.exp((-2 * Math.PI * 4300) / this.sr);
    this.hpX1L = this.hpY1L = this.lpY1L = 0;
    this.hpX1R = this.hpY1R = this.lpY1R = 0;
  }

  reset() {
    this.gestures.clear();
    this.liveL.fill(0);
    this.liveR.fill(0);
    this.w = 0;
    this.liveAnchor = 0;
    this.liveCaptured = 0;
    this.x1 = 0;
    this.x2 = 0;
    this.xPrev = 0;
    this.fSmooth = 0;
    this.beats = 0;
    this.phraseStartBeat = 0;
    this.phraseActive = false;
    this.prevGate = 0;
    this.inEnv = 0;
    this.meterFrames = 0;
    this.meterPeak = 0;
    this.hpX1L = this.hpY1L = this.lpY1L = 0;
    this.hpX1R = this.hpY1R = this.lpY1R = 0;
  }

  _readHermite(buf, pos, len) {
    const p = Math.max(1, Math.min(len - 3.0001, pos));
    const idx = p | 0;
    const fr = p - idx;
    const ym1 = buf[idx - 1];
    const y0 = buf[idx];
    const y1 = buf[idx + 1];
    const y2 = buf[idx + 2];
    const c1 = 0.5 * (y1 - ym1);
    const c2 = ym1 - 2.5 * y0 + 2 * y1 - 0.5 * y2;
    const c3 = 0.5 * (y2 - ym1) + 1.5 * (y0 - y1);
    return ((c3 * fr + c2) * fr + c1) * fr + y0;
  }

  _readRingHermite(buf, samplePos) {
    const idx = Math.floor(samplePos);
    const fr = samplePos - idx;
    const m = this.liveMask;
    const ym1 = buf[(idx - 1) & m];
    const y0 = buf[idx & m];
    const y1 = buf[(idx + 1) & m];
    const y2 = buf[(idx + 2) & m];
    const c1 = 0.5 * (y1 - ym1);
    const c2 = ym1 - 2.5 * y0 + 2 * y1 - 0.5 * y2;
    const c3 = 0.5 * (y2 - ym1) + 1.5 * (y0 - y1);
    return ((c3 * fr + c2) * fr + c1) * fr + y0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output?.length) return true;
    const outL = output[0];
    const outR = output[1];
    const frames = outL.length;
    const inL = input?.[0];
    const inR = input?.[1] || inL;

    if (this.bypassed) {
      for (let i = 0; i < frames; i++) {
        const xl = inL ? finite(inL[i]) : 0;
        const xr = inR ? finite(inR[i]) : xl;
        outL[i] = xl;
        if (outR) outR[i] = xr;
      }
      return true;
    }

    if (this.gestures.list.length && !this.uiActive) {
      return this.gestures.process(this, inL, inR, outL, outR, parameters, globalThis.currentFrame || 0);
    }

    this.sync = this.coming.take() || this.sync;
    const bpm = Math.max(20, Math.min(300, parameters.bpm[0]));
    const bps = bpm / 60;
    if (this.sync) {
      this.beats = this.sync.beats + (globalThis.currentTime - this.sync.time) * bps;
      this.sync = null;
    }

    const mode = this.modeSel.read(parameters.mode);
    const source = this.srcSel.read(parameters.source);
    const triggerMode = this.trigSel.read(parameters.triggerMode);
    const cycleBeats = Math.max(0.25, parameters.cycle[0]);
    const rangeSec = Math.max(0.15, parameters.range[0] / 1000);
    const pitchRatio = Math.pow(2, parameters.pitch[0] / 12);
    const inertiaMs = Math.max(1, parameters.inertia[0]);
    const faderMs = Math.max(0.8, parameters.faderCut[0]);
    const stylusAmt = Math.max(0, Math.min(1, parameters.stylus[0] / 100));
    const wet = Math.max(0, Math.min(1, parameters.wet[0]));

    const posArr = parameters.position;
    const fadArr = parameters.fader;
    const posIsA = posArr.length > 1;
    const fadIsA = fadArr.length > 1;

    const aPlatter = 1 - Math.exp(-1 / Math.max(1, (inertiaMs / 1000) * this.sr));
    const aFader = 1 - Math.exp(-1 / Math.max(1, (faderMs / 1000) * this.sr));
    const aEnvAtk = 1 - Math.exp(-1 / (0.0008 * this.sr));
    const aEnvRel = 1 - Math.exp(-1 / (0.003 * this.sr));
    const dBeat = bps / this.sr;

    const builtin = source > 0 ? (this.platters[source] || this.platters[SRC_FRESH]) : null;
    const maxPosSamples = builtin
      ? Math.min(builtin.length - 4, rangeSec * this.sr * pitchRatio)
      : Math.min(this.liveSize - 64, rangeSec * this.sr * pitchRatio);

    const pat = PATTERNS[mode] || null;
    let lastVel = 0;

    for (let i = 0; i < frames; i++) {
      const xl = inL ? finite(inL[i]) : 0;
      const xr = inR ? finite(inR[i]) : xl;

      // Record incoming audio into live ring buffer
      this.liveL[this.w & this.liveMask] = xl;
      this.liveR[this.w & this.liveMask] = xr;
      const absIn = Math.max(Math.abs(xl), Math.abs(xr));
      this.inEnv += (absIn > this.inEnv ? aEnvAtk : aEnvRel) * (absIn - this.inEnv);
      this.w++;

      // Determine gate / trigger signal
      const fadParam = fadIsA ? fadArr[i] : fadArr[0];
      const posParam = posIsA ? posArr[i] : posArr[0];
      const extGate = this.uiActive
        ? this.uiFader
        : (triggerMode === 1 ? (this.inEnv > 0.006 ? 1 : 0) * fadParam : fadParam);

      // Rising edge of gate starts a clean scratch phrase from phase 0 and captures live anchor!
      const gateHigh = extGate > 0.08 ? 1 : 0;
      if (gateHigh && !this.prevGate) {
        this.phraseStartBeat = this.beats;
        this.phraseActive = true;
        // Anchor live capture behind the current write head
        const avail = Math.min(this.w, Math.floor(maxPosSamples));
        this.liveAnchor = this.w - Math.max(16, avail);
        this.liveCaptured = avail;
      } else if (!gateHigh) {
        this.phraseActive = false;
      }
      this.prevGate = gateHigh;

      // Target platter position (samples) & crossfader level (0..1)
      let targetNorm = 0;
      let targetFad = 0;

      if (this.uiActive || mode === MANUAL || !pat) {
        targetNorm = this.uiActive ? this.uiPos : posParam;
        targetFad = this.uiActive ? this.uiFader : fadParam;
      } else if (gateHigh) {
        // Sync to phrase start when triggered via fader/input gate, or song bar when held open continuously
        const elapsed = this.beats - this.phraseStartBeat;
        const u = ((elapsed / cycleBeats) % 1 + 1) % 1;
        targetNorm = evalCurve(pat.pos, u, true);
        targetFad = evalCurve(pat.fad, u, false) * extGate;
      } else {
        targetNorm = 0.01;
        targetFad = 0;
      }

      const xTgt = targetNorm * maxPosSamples;
      // 2-pole critically damped physical platter inertia
      this.x1 += aPlatter * (xTgt - this.x1);
      this.x2 += aPlatter * (this.x1 - this.x2);
      const v = this.x2 - this.xPrev; // instantaneous stylus velocity (+1 = 1x fwd, -1 = 1x rev, 0 = stopped)
      this.xPrev = this.x2;
      lastVel = v;

      // Razor-sharp crossfader envelope
      this.fSmooth += aFader * (targetFad - this.fSmooth);

      // Hermite cubic read from built-in vinyl platter or live ring buffer
      let sL = 0, sR = 0;
      if (this.fSmooth > 1e-5) {
        if (builtin) {
          sL = this._readHermite(builtin, this.x2, builtin.length);
          sR = sL;
        } else {
          const span = Math.max(16, this.liveCaptured || Math.min(this.w - 4, maxPosSamples));
          const pRing = this.liveAnchor + Math.max(0, Math.min(span - 3, this.x2));
          sL = this._readRingHermite(this.liveL, pRing);
          sR = this._readRingHermite(this.liveR, pRing);
        }

        // Magnetic phono cartridge velocity-gain physics (v -> 0 naturally mutes stylus!)
        const av = Math.abs(v);
        const velGain = 1 - stylusAmt + stylusAmt * Math.min(1, Math.pow(av / 0.16, 0.65));
        sL *= velGain * this.fSmooth;
        sR *= velGain * this.fSmooth;

        // Warm DJ mixer / RIAA cartridge coloration
        if (stylusAmt > 0.01) {
          const drv = 1 + stylusAmt * 0.55;
          const dL = fastTanh(sL * drv);
          const dR = fastTanh(sR * drv);
          // 1-pole HP 310 Hz
          const hL = this.hpCoeff * (this.hpY1L + dL - this.hpX1L);
          this.hpX1L = dL; this.hpY1L = hL;
          const hR = this.hpCoeff * (this.hpY1R + dR - this.hpX1R);
          this.hpX1R = dR; this.hpY1R = hR;
          // 1-pole LP 5800 Hz
          this.lpY1L += this.lpCoeff * (hL - this.lpY1L);
          this.lpY1R += this.lpCoeff * (hR - this.lpY1R);
          sL = sL + (this.lpY1L - sL) * stylusAmt;
          sR = sR + (this.lpY1R - sR) * stylusAmt;
        }
      }

      // In builtin vinyl mode, dry input is only a trigger (when triggerMode=1) so wet=1 outputs pure scratch!
      const dryL = (source > 0 && triggerMode === 1) ? 0 : xl;
      const dryR = (source > 0 && triggerMode === 1) ? 0 : xr;
      const yL = dryL * (1 - wet) + sL * wet;
      const yR = dryR * (1 - wet) + sR * wet;
      outL[i] = yL;
      if (outR) outR[i] = yR;

      const pk = Math.max(Math.abs(sL), Math.abs(sR));
      if (pk > this.meterPeak) this.meterPeak = pk;
      this.beats += dBeat;
    }

    // Throttle UI telemetry (~30 fps)
    this.meterFrames += frames;
    if (this.meterFrames >= this.sr / 30) {
      this.port.postMessage({
        type: 'platter',
        pos: maxPosSamples > 0 ? this.x2 / maxPosSamples : 0,
        vel: lastVel,
        fader: this.fSmooth,
        peak: this.meterPeak,
      });
      this.meterFrames = 0;
      this.meterPeak = 0;
    }

    return true;
  }
}

registerProcessor('scratcher-processor', gated(ScratcherProcessor, { sleeps: false }));
