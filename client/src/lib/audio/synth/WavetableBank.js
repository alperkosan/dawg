/**
 * WavetableBank - Cached Fourier-series PeriodicWave & transient buffer library.
 *
 * Gives DAWG Nova & DAWG Volt lush, Nexus / Roland Zenology-caliber harmonic sources
 * (Rhodes tines, DX7 FM keys, crystal bells, Hammond drawbars, choir formants,
 * analog brass, orchestral strings, warm tape sub, true PWM) using native Web Audio
 * PeriodicWave — zero network downloads, zero aliasing, cached per AudioContext.
 */

import { noteRandom } from './noteRandom.js';

const STANDARD_WAVEFORMS = new Set(['sine', 'square', 'sawtooth', 'triangle']);

// Per-AudioContext caches (WeakMap prevents memory leaks when contexts close)
const waveCacheByContext = new WeakMap();
const noiseCacheByContext = new WeakMap();

const HARMONIC_COUNT = 64;

// A wave of 63 harmonics ends at 2 kHz on a low C, however far the filter is open. The saws and pulses now run on
// to the top of hearing: `full` counts that far, and from the 32nd harmonic on they fall like a plain saw. The
// first 32 are the recipe itself. Old projects (voicing 0, see synthPatch.js) keep the short waves.
const FULL_COUNT = 1024;
const count = (full, short = HARMONIC_COUNT) => (full ? FULL_COUNT : short);
const fade = (k, rate, full) => Math.exp(-(full ? Math.min(k, 32) : k) * rate);

/**
 * Harmonic recipe generators returning { real: Float32Array, imag: Float32Array }.
 * Index 0 is DC offset (always 0). Index k is the k-th harmonic.
 */
const WAVETABLE_BUILDERS = {
  warm_saw: (full) => {
    const real = new Float32Array(count(full));
    const imag = new Float32Array(count(full));
    for (let k = 1; k < count(full); k++) {
      // Analog rolled-off sawtooth (gentler highs than raw digital saw)
      const rolloff = fade(k, 0.055, full);
      imag[k] = (1 / k) * rolloff * (k % 2 === 0 ? -1 : 1);
    }
    return { real, imag };
  },

  supersaw_bright: (full) => {
    const real = new Float32Array(count(full));
    const imag = new Float32Array(count(full));
    for (let k = 1; k < count(full); k++) {
      const presence = k >= 4 && k <= 16 ? 1.18 : 1.0;
      const rolloff = fade(k, 0.025, full);
      imag[k] = (1 / Math.pow(k, 0.92)) * presence * rolloff;
    }
    return { real, imag };
  },

  juno_pulse: (full) => buildPulseCoefficients(0.36, 0.045, full),

  pwm_thin: (full) => buildPulseCoefficients(0.18, 0.04, full),

  rhodes_tine: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Warm fundamental + classic Rhodes bell harmonics (2, 3, 4, 7, 11, 14)
    imag[1] = 1.0;
    imag[2] = 0.28;
    imag[3] = 0.16;
    imag[4] = 0.09;
    imag[5] = 0.045;
    imag[6] = 0.025;
    imag[7] = 0.085; // signature tine sparkle
    imag[9] = 0.032;
    imag[11] = 0.042;
    imag[14] = 0.028;
    real[2] = 0.08;
    real[7] = 0.04;
    return { real, imag };
  },

  fm_epiano: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // DX7 / Nexus glassy electric piano spectrum
    const weights = {
      1: 1.0, 2: 0.35, 3: 0.22, 4: 0.14, 5: 0.11,
      7: 0.16, 8: 0.09, 10: 0.075, 13: 0.065, 15: 0.055,
      19: 0.038, 23: 0.024,
    };
    Object.entries(weights).forEach(([k, v]) => {
      const idx = Number(k);
      imag[idx] = v;
      if (idx % 2 === 1) real[idx] = v * 0.25;
    });
    return { real, imag };
  },

  crystal_bell: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Sparkling crystalline bell partials
    const weights = {
      1: 0.85, 2: 0.42, 3: 0.34, 5: 0.28, 7: 0.24,
      9: 0.19, 11: 0.16, 14: 0.14, 17: 0.11, 21: 0.08,
      25: 0.06, 30: 0.04,
    };
    Object.entries(weights).forEach(([k, v]) => {
      const idx = Number(k);
      imag[idx] = v;
      real[idx] = (idx % 3 === 0 ? 1 : -1) * v * 0.35;
    });
    return { real, imag };
  },

  organ_drawbar: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Hammond B3 classic jazz/gospel drawbars (16', 5-1/3', 8', 4', 2-2/3', 2', 1-3/5', 1-1/3', 1')
    imag[1] = 0.85;
    imag[2] = 0.9;
    imag[3] = 0.65;
    imag[4] = 0.72;
    imag[6] = 0.36;
    imag[8] = 0.42;
    imag[10] = 0.18;
    imag[12] = 0.22;
    imag[16] = 0.16;
    return { real, imag };
  },

  choir_ah: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Vocal formant envelope peaks around harmonics 1-3, 6-9, 14-18
    for (let k = 1; k < HARMONIC_COUNT; k++) {
      const f1 = Math.exp(-Math.pow((k - 2.2) / 1.8, 2));
      const f2 = 0.55 * Math.exp(-Math.pow((k - 7.5) / 2.2, 2));
      const f3 = 0.28 * Math.exp(-Math.pow((k - 15.5) / 2.8, 2));
      const amp = (f1 + f2 + f3) / Math.pow(k, 0.35);
      imag[k] = amp;
      real[k] = amp * 0.15 * Math.sin(k * 0.7);
    }
    return { real, imag };
  },

  brass_ens: (full) => {
    const real = new Float32Array(count(full));
    const imag = new Float32Array(count(full));
    // Jupiter-8 / OB-Xa warm brassy curve (strong 2nd-7th harmonics, smooth upper edge)
    for (let k = 1; k < count(full, 40); k++) {
      const belly = 1 + 0.55 * Math.exp(-Math.pow((k - 4) / 2.6, 2));
      const rolloff = fade(k, 0.065, full);
      imag[k] = (1 / Math.pow(k, 0.8)) * belly * rolloff;
    }
    return { real, imag };
  },

  strings_ens: (full) => {
    const real = new Float32Array(count(full));
    const imag = new Float32Array(count(full));
    // Bowed string formant: lush fundamental, dip around 4th, silky shimmer 6-18
    for (let k = 1; k < count(full, 48); k++) {
      const dip = 1 - 0.3 * Math.exp(-Math.pow((k - 4) / 1.5, 2));
      const silk = 1 + 0.35 * Math.exp(-Math.pow((k - 10) / 4.5, 2));
      const rolloff = fade(k, 0.05, full);
      imag[k] = (1 / k) * dip * silk * rolloff;
      real[k] = imag[k] * 0.2 * (k % 2 === 0 ? 1 : -1);
    }
    return { real, imag };
  },

  nylon_pluck: (full) => {
    const real = new Float32Array(count(full));
    const imag = new Float32Array(count(full));
    // Acoustic nylon string plucked at ~1/5 bridge position (sin(k*pi/5))
    for (let k = 1; k < count(full, 36); k++) {
      const pluckPos = Math.abs(Math.sin((k * Math.PI) / 5.2)) + 0.22;
      const warmth = fade(k, 0.085, full);
      imag[k] = (1 / Math.pow(k, 1.05)) * pluckPos * warmth;
    }
    return { real, imag };
  },

  glass_pad: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Ethereal airy digital wavetable pad
    const weights = {
      1: 0.9, 2: 0.28, 3: 0.45, 5: 0.3, 6: 0.16,
      8: 0.24, 10: 0.12, 12: 0.18, 16: 0.14, 20: 0.09, 24: 0.06,
    };
    Object.entries(weights).forEach(([k, v]) => {
      const idx = Number(k);
      imag[idx] = v;
      real[idx] = v * 0.2 * (idx % 2 === 0 ? -1 : 1);
    });
    return { real, imag };
  },

  hollow_wood: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Kalimba / Marimba woody resonant harmonics
    imag[1] = 1.0;
    imag[2] = 0.08;
    imag[3] = 0.12;
    imag[4] = 0.34; // marimba 2-octave overtone
    imag[6] = 0.05;
    imag[9] = 0.14;
    imag[10] = 0.1;
    imag[15] = 0.04;
    return { real, imag };
  },

  reese_grit: (full) => {
    const real = new Float32Array(count(full));
    const imag = new Float32Array(count(full));
    // Neuro / Reese bass harmonic profile: huge sub + snarling 2nd-12th harmonics
    for (let k = 1; k < count(full, 36); k++) {
      const subBoost = k === 1 ? 1.35 : 1.0;
      const snarl = k >= 3 && k <= 11 ? 1.25 : 0.85;
      const rolloff = fade(k, 0.06, full);
      imag[k] = (1 / Math.pow(k, 0.88)) * subBoost * snarl * rolloff;
      real[k] = imag[k] * 0.3 * (k % 2 === 0 ? 1 : -1);
    }
    return { real, imag };
  },

  acid_303: (full) => {
    const real = new Float32Array(count(full));
    const imag = new Float32Array(count(full));
    // TB-303 squelchy saw/square hybrid
    for (let k = 1; k < count(full, 44); k++) {
      const oddAccent = k % 2 === 1 ? 1.25 : 0.72;
      const rolloff = fade(k, 0.04, full);
      imag[k] = (1 / k) * oddAccent * rolloff;
    }
    return { real, imag };
  },

  sub_warm: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Warm analog 808 / sub: pure weight + gentle 2nd/3rd harmonics so it translates on any speaker
    imag[1] = 1.0;
    imag[2] = 0.16;
    imag[3] = 0.085;
    imag[4] = 0.03;
    imag[5] = 0.015;
    return { real, imag };
  },

  lofi_tape: () => {
    const real = new Float32Array(HARMONIC_COUNT);
    const imag = new Float32Array(HARMONIC_COUNT);
    // Mellow felt/tape key harmonics
    imag[1] = 1.0;
    imag[2] = 0.42;
    imag[3] = 0.2;
    imag[4] = 0.09;
    imag[5] = 0.04;
    imag[6] = 0.018;
    real[2] = 0.06;
    return { real, imag };
  },
};

function buildPulseCoefficients(dutyCycle, rolloffFactor, full) {
  const duty = Math.max(0.05, Math.min(0.95, dutyCycle));
  const real = new Float32Array(count(full));
  const imag = new Float32Array(count(full));
  for (let k = 1; k < count(full); k++) {
    const rolloff = fade(k, rolloffFactor, full);
    const scale = (2 / (k * Math.PI)) * rolloff;
    real[k] = scale * Math.sin(k * Math.PI * duty);
    imag[k] = scale * (1 - Math.cos(k * Math.PI * duty));
  }
  return { real, imag };
}

function getContextCache(audioContext) {
  let cache = waveCacheByContext.get(audioContext);
  if (!cache) {
    cache = new Map();
    waveCacheByContext.set(audioContext, cache);
  }
  return cache;
}

/**
 * List of available custom wavetable waveform identifiers.
 */
export const WAVETABLE_NAMES = Object.keys(WAVETABLE_BUILDERS);

/**
 * Returns true if the waveform name is a custom PeriodicWave wavetable.
 */
export function isCustomWavetable(waveform) {
  return isUserWave(waveform) || Boolean(waveform && Object.prototype.hasOwnProperty.call(WAVETABLE_BUILDERS, waveform));
}

/**
 * A wave made from the user's own sound. Its 63 harmonics are written into the waveform name itself
 * ("user:Name:base64"), so it is saved, shared, rendered and undone wherever a waveform name goes.
 */
export const isUserWave = (waveform) => typeof waveform === 'string' && waveform.startsWith('user:');
export const userWaveName = (waveform) => decodeURIComponent(waveform.split(':')[1] || '');

function decodeUserWave(waveform) {
  const real = new Float32Array(HARMONIC_COUNT);
  const imag = new Float32Array(HARMONIC_COUNT);
  try {
    const bytes = Uint8Array.from(atob(waveform.split(':')[2]), (c) => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    for (let k = 1; k < HARMONIC_COUNT; k++) {
      real[k] = view.getInt16((k - 1) * 4, true) / 32767;
      imag[k] = view.getInt16((k - 1) * 4 + 2, true) / 32767;
    }
  } catch {
    imag[1] = 1; // damaged text: a plain sine instead of silence
  }
  return { real, imag };
}

/** One period of the sound: the whole file if it is a single-cycle wave, else a cycle from its loudest part. */
function findCycle(samples, sampleRate) {
  const n = samples.length;
  if (n <= 4096) return [0, n];
  if (n % 2048 === 0 && n <= 2048 * 256) return [Math.floor(n / 4096) * 2048, 2048]; // Serum-style table: its middle frame

  const size = Math.min(4096, n >> 1);
  let start = 0;
  let loudest = -1;
  for (let i = 0; i + size * 2 <= n; i += size) {
    let sum = 0;
    for (let j = 0; j < size; j++) sum += samples[i + j] ** 2;
    if (sum > loudest) { loudest = sum; start = i; }
  }
  const from = Math.floor(sampleRate / 1000);
  const to = Math.min(size, Math.floor(sampleRate / 40));
  const scores = [];
  let best = 0;
  for (let lag = from; lag <= to; lag++) {
    let sum = 0;
    let a = 1e-9;
    let b = 1e-9;
    for (let j = 0; j < size; j += 2) {
      const x = samples[start + j];
      const y = samples[start + j + lag] || 0;
      sum += x * y;
      a += x * x;
      b += y * y;
    }
    scores.push(sum / Math.sqrt(a * b));
    best = Math.max(best, scores[scores.length - 1]);
  }
  // The shortest lag that repeats almost as well as the best one: later peaks are whole multiples of it
  let i = scores.findIndex((s) => s > best * 0.9);
  while (i + 1 < scores.length && scores[i + 1] > scores[i]) i++;
  return [start, from + Math.max(0, i)];
}

/** Turn recorded samples into a waveform name every oscillator can play. Returns null for silence. */
export function makeUserWave(samples, sampleRate, name) {
  const [start, length] = findCycle(samples, sampleRate);
  const values = new Float64Array((HARMONIC_COUNT - 1) * 2);
  let peak = 0;
  for (let k = 1; k < HARMONIC_COUNT && k <= length / 2; k++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < length; i++) {
      const phase = (2 * Math.PI * k * i) / length;
      re += samples[start + i] * Math.cos(phase);
      im += samples[start + i] * Math.sin(phase);
    }
    values[(k - 1) * 2] = re / length;
    values[(k - 1) * 2 + 1] = im / length;
    peak = Math.max(peak, Math.abs(re / length), Math.abs(im / length));
  }
  if (peak < 1e-5) return null;
  const view = new DataView(new ArrayBuffer(values.length * 2));
  values.forEach((x, i) => view.setInt16(i * 2, Math.round((x / peak) * 32767), true));
  const text = btoa(String.fromCharCode(...new Uint8Array(view.buffer)));
  return `user:${encodeURIComponent(String(name).slice(0, 40))}:${text}`;
}

/** Harmonics of a bank or user wave: { real, imag }. The short ones are enough to draw it. */
export const waveHarmonics = (name, full = false) => (isUserWave(name) ? decodeUserWave(name) : WAVETABLE_BUILDERS[name](full));

/**
 * Get (or create & cache) a PeriodicWave for a named wavetable on the given AudioContext.
 */
export function getWavetable(audioContext, name, voicing) {
  if (!audioContext || !isCustomWavetable(name)) return null;
  const cache = getContextCache(audioContext);
  const full = voicing !== 0;
  const key = full ? name : `old ${name}`;
  if (cache.has(key)) return cache.get(key);

  const { real, imag } = waveHarmonics(name, full);
  const wave = audioContext.createPeriodicWave(real, imag, { disableNormalization: false });
  cache.set(key, wave);
  return wave;
}

/**
 * Get (or create & cache) an exact Fourier pulse wave for a given duty cycle (0.05 - 0.95).
 */
export function getPulseWave(audioContext, dutyCycle = 0.5, voicing = 1) {
  if (!audioContext) return null;
  const quantized = Math.round(Math.max(0.05, Math.min(0.95, dutyCycle)) * 50) / 50;
  const full = voicing !== 0;
  const key = `__pwm_${quantized.toFixed(2)}${full ? '' : ' old'}`;
  const cache = getContextCache(audioContext);
  if (cache.has(key)) return cache.get(key);

  const { real, imag } = buildPulseCoefficients(quantized, 0.035, full);
  const wave = audioContext.createPeriodicWave(real, imag, { disableNormalization: false });
  cache.set(key, wave);
  return wave;
}

/**
 * Configure an OscillatorNode to play either a standard waveform, custom wavetable,
 * or true pulse-width modulated square wave.
 */
export function applyWaveformToOscillator(oscillator, audioContext, waveform = 'sawtooth', pulseWidth = 0.5, voicing = 1) {
  if (!oscillator) return;

  if (waveform === 'square' && typeof pulseWidth === 'number' && Math.abs(pulseWidth - 0.5) > 0.02) {
    const pwmWave = getPulseWave(audioContext, pulseWidth, voicing);
    if (pwmWave) {
      oscillator.setPeriodicWave(pwmWave);
      return;
    }
  }

  if (isCustomWavetable(waveform)) {
    const wave = getWavetable(audioContext, waveform, voicing);
    if (wave) {
      oscillator.setPeriodicWave(wave);
      return;
    }
  }

  oscillator.type = STANDARD_WAVEFORMS.has(waveform) ? waveform : 'sawtooth';
}

/**
 * Pitch of an oscillator that starts at `time`. Set outright as well: in the block it starts in, the browser
 * steps through the first samples at the pitch from before `time` (440 Hz), so every note began at another phase.
 */
export function startPitch(oscillator, frequency, time) {
  oscillator.frequency.value = frequency;
  oscillator.frequency.setValueAtTime(frequency, time);
}

/**
 * Get a cached stereo white/pink noise AudioBuffer for the given AudioContext
 * so transient & noise layers never reallocate buffers on noteOn.
 */
export function getCachedNoiseBuffer(audioContext, type = 'white') {
  if (!audioContext) return null;
  let cache = noiseCacheByContext.get(audioContext);
  if (!cache) {
    cache = new Map();
    noiseCacheByContext.set(audioContext, cache);
  }
  if (cache.has(type)) return cache.get(type);

  const length = Math.floor(audioContext.sampleRate * 2);
  const buffer = audioContext.createBuffer(2, length, audioContext.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch), random = noteRandom(type === 'pink' ? 2 : 1, ch); // the same hiss in every render, and live
    if (type === 'pink') {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    } else {
      for (let i = 0; i < length; i++) {
        data[i] = random() * 2 - 1;
      }
    }
  }

  cache.set(type, buffer);
  return buffer;
}
