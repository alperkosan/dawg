/**
 * SynthMasterFX - Built-in Studio Stereo FX Rack for DAWG Nova & DAWG Volt.
 *
 * Why Nexus & Roland Zenology sound "mix-ready" immediately:
 * Every patch runs through a cohesive stereo finishing chain:
 *   Input -> DC Blocker -> Analog Tape/Tube Drive -> 3-Band Musical EQ
 *         -> True Stereo Dimension Chorus (dual L/R inverted-phase LFO)
 *         -> Stereo Ping-Pong Delay (filtered analog feedback)
 *         -> Studio Lush Convolver Reverb (cached procedural stereo IRs)
 *         -> Master Safety Limiter -> Output
 *
 * Impulse responses are cached per AudioContext so instantiating many synths
 * is instant with minimal CPU/RAM overhead.
 */
import { songBefore } from '../effects/songTempo.js';

const irCacheByContext = new WeakMap();
const DEFAULT_CHORUS_RATE = 0.65;

function getCachedImpulseResponse(ctx, roomType = 'hall') {
  let cache = irCacheByContext.get(ctx);
  if (!cache) {
    cache = new Map();
    irCacheByContext.set(ctx, cache);
  }
  if (cache.has(roomType)) return cache.get(roomType);

  const profiles = {
    room: { duration: 0.95, decay: 5.0, preDelayMs: 8, hfDamp: 0.25 },
    plate: { duration: 1.55, decay: 3.6, preDelayMs: 14, hfDamp: 0.14 },
    hall: { duration: 2.0, decay: 2.8, preDelayMs: 22, hfDamp: 0.22 },
    shimmer: { duration: 2.2, decay: 2.4, preDelayMs: 26, hfDamp: 0.12 },
  };
  const cfg = profiles[roomType] || profiles.hall;

  const sr = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sr * cfg.duration));
  const preDelaySamples = Math.floor((cfg.preDelayMs / 1000) * sr);
  const buffer = ctx.createBuffer(2, length, sr);
  const chL = buffer.getChannelData(0);
  const chR = buffer.getChannelData(1);

  // Smooth one-pole lowpass state for natural air absorption over time
  let lpL = 0;
  let lpR = 0;
  let peak = 0.0001;

  // Deterministic pseudo-random seed for silky, reproducible stereo diffusion
  let seed = roomType === 'plate' ? 1337 : roomType === 'room' ? 4242 : roomType === 'shimmer' ? 7777 : 2026;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < length; i++) {
    if (i < preDelaySamples) {
      chL[i] = 0;
      chR[i] = 0;
      continue;
    }
    const t = (i - preDelaySamples) / sr;
    const attack = Math.min(1, t / 0.018); // smooth onset prevents metallic slap
    const env = attack * Math.exp(-cfg.decay * t);

    const rawL = nextRand() * env;
    const rawR = nextRand() * env;

    // Progressive HF damping as tail decays
    const damp = Math.min(0.88, cfg.hfDamp + t * 0.14);
    lpL = lpL * damp + rawL * (1 - damp);
    lpR = lpR * damp + rawR * (1 - damp);

    chL[i] = lpL;
    chR[i] = lpR;

    const aL = Math.abs(lpL);
    const aR = Math.abs(lpR);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }

  // Add gentle early reflections for realistic stereo width
  const earlyTaps = [0.011, 0.017, 0.023, 0.031, 0.041, 0.053];
  earlyTaps.forEach((sec, idx) => {
    const sIdx = Math.floor(sec * sr);
    if (sIdx < length) {
      const gain = 0.32 * Math.pow(0.74, idx) * peak;
      chL[sIdx] += idx % 2 === 0 ? gain : gain * 0.45;
      chR[sIdx] += idx % 2 === 1 ? gain : gain * 0.45;
    }
  });

  // Normalize to comfortable convolver headroom
  const norm = 0.72 / peak;
  for (let i = 0; i < length; i++) {
    chL[i] *= norm;
    chR[i] *= norm;
  }

  cache.set(roomType, buffer);
  return buffer;
}

function createWarmDriveCurve(amount = 0.25) {
  // Odd curve length guarantees exact 0.0 input maps to center sample 512 (zero idle DC offset!)
  const samples = 1025;
  const curve = new Float32Array(samples);
  const drive = 1 + Math.max(0, Math.min(1, amount)) * 11;
  const norm = Math.tanh(drive);
  const mid = (samples - 1) >> 1;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    // Slight even-harmonic asymmetry for analog tube warmth
    curve[i] = Math.tanh((x + 0.04 * amount * x * x) * drive) / norm;
  }
  curve[mid] = 0;
  return curve;
}

export class SynthMasterFX {
  constructor(context) {
    this.context = context;
    this.roomType = 'hall';
    this._disposed = false;

    this.input = context.createGain();
    this.output = context.createGain();

    // 1. DC Blocker
    this.dcBlocker = context.createBiquadFilter();
    this.dcBlocker.type = 'highpass';
    this.dcBlocker.frequency.value = 28;

    // 2. Warm Analog Drive (parallel dry/wet for clean punch)
    this.driveDry = context.createGain();
    this.driveWet = context.createGain();
    this.driveShaper = context.createWaveShaper();
    this.driveShaper.curve = createWarmDriveCurve(0.2);
    this.driveShaper.oversample = '2x';
    this.driveSum = context.createGain();
    this.driveDry.gain.value = 1;
    this.driveWet.gain.value = 0;

    // 3. 3-Band Musical EQ
    this.eq = {
      low: context.createBiquadFilter(),
      mid: context.createBiquadFilter(),
      high: context.createBiquadFilter(),
    };
    this.eq.low.type = 'lowshelf';
    this.eq.low.frequency.value = 180;
    this.eq.low.gain.value = 0;
    this.eq.mid.type = 'peaking';
    this.eq.mid.frequency.value = 1100;
    this.eq.mid.Q.value = 0.9;
    this.eq.mid.gain.value = 0;
    this.eq.high.type = 'highshelf';
    this.eq.high.frequency.value = 6200;
    this.eq.high.gain.value = 0;

    // 4. True Stereo Dimension Chorus (dual L/R modulated delay lines)
    this.chorusDry = context.createGain();
    this.chorusWet = context.createGain();
    this.chorusSum = context.createGain();
    this.chorusDelayL = context.createDelay(0.1);
    this.chorusDelayR = context.createDelay(0.1);
    this.chorusDelayL.delayTime.value = 0.015;
    this.chorusDelayR.delayTime.value = 0.019;
    this.chorusPanL = context.createStereoPanner();
    this.chorusPanR = context.createStereoPanner();
    this.chorusPanL.pan.value = -0.82;
    this.chorusPanR.pan.value = 0.82;
    this.chorusLfo = context.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusRate = DEFAULT_CHORUS_RATE;
    this.chorusLfo.frequency.value = this.chorusRate;
    this.chorusDepthL = context.createGain();
    this.chorusDepthR = context.createGain();
    this.chorusDepthL.gain.value = 0.0028;
    this.chorusDepthR.gain.value = -0.0028; // inverted phase = wide Roland Dimension stereo!
    this.chorusDry.gain.value = 1;
    this.chorusWet.gain.value = 0;

    // 5. Stereo Ping-Pong Delay
    this.delayDry = context.createGain();
    this.delayWet = context.createGain();
    this.delaySum = context.createGain();
    // The right echo is made twice: `delayR` is heard, `delayBack` leads into the loop. With one for both, the sound left the
    // loop in two places. A browser cuts a loop where it enters it and holds back one block (128 samples) there, and which of
    // the two places it asked first was a matter of chance: the same song came out in two versions. Now everything that is
    // heard comes out of `delayL`, and nothing inside the loop is used outside of it.
    this.delayL = context.createDelay(2.0);
    this.delayR = context.createDelay(2.0);
    this.delayBack = context.createDelay(2.0);
    this.delayL.delayTime.value = 0.25;
    this.delayR.delayTime.value = 0.375;
    this.delayBack.delayTime.value = 0.375;
    this.delayFbL = context.createGain();
    this.delayFbR = context.createGain();
    this.delayToR = context.createGain(); // as loud as delayFbL, on the way out
    this.delayFbL.gain.value = 0.32;
    this.delayFbR.gain.value = 0.32;
    this.delayToR.gain.value = 0.32;
    this.delayFilter = context.createBiquadFilter();
    this.delayFilter.type = 'lowpass';
    this.delayFilter.frequency.value = 4200;
    this.delayPanL = context.createStereoPanner();
    this.delayPanR = context.createStereoPanner();
    this.delayPanL.pan.value = -0.68;
    this.delayPanR.pan.value = 0.68;
    this.delayDry.gain.value = 1;
    this.delayWet.gain.value = 0;

    // 6. Studio Lush Convolver Reverb (cached stereo IR - loaded lazily when wet > 0)
    this.reverbDry = context.createGain();
    this.reverbWet = context.createGain();
    this.reverbSum = context.createGain();
    this.reverbConvolver = context.createConvolver();
    this.reverbConvolver.normalize = true;
    this.reverbDamp = context.createBiquadFilter();
    this.reverbDamp.type = 'lowpass';
    this.reverbDamp.frequency.value = 6800;
    this.reverbHp = context.createBiquadFilter();
    this.reverbHp.type = 'highpass';
    this.reverbHp.frequency.value = 140; // keeps reverb tail clean & mud-free!
    this.reverbDry.gain.value = 1;
    this.reverbWet.gain.value = 0;

    // Track which wet branches are actively connected so zero-wet stages (especially
    // stereo FFT ConvolverNode & 2x WaveShaper) consume zero CPU when unused.
    this._driveConnected = false;
    this._chorusConnected = false;
    this._delayConnected = false;
    this._reverbConnected = false;
    this._chorusLfoStarted = false;
    this._lowLoadMode = false;
    this._lastParams = null;

    // 7. Safety Limiter (prevents chord clipping while preserving punch)
    this.limiter = context.createDynamicsCompressor();
    this.limiter.threshold.value = -2.5;
    this.limiter.knee.value = 10;
    this.limiter.ratio.value = 10;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.18;

    this._connectGraph();
  }

  _setDriveConnected(active) {
    if (active === this._driveConnected || this._disposed) return;
    if (active) {
      this.input.connect(this.driveShaper);
      this.driveShaper.connect(this.driveWet);
      this.driveWet.connect(this.driveSum);
      this._driveConnected = true;
    } else {
      try { this.input.disconnect(this.driveShaper); } catch {}
      try { this.driveShaper.disconnect(this.driveWet); } catch {}
      try { this.driveWet.disconnect(this.driveSum); } catch {}
      this._driveConnected = false;
    }
  }

  /** Match the oscillator that starts at frame zero in an offline render, including its rate ramp. */
  restartChorus(time) {
    if (this._disposed || !this._chorusConnected) return;
    this.chorusLfo.stop();
    this.chorusLfo.disconnect();
    const lfo = this.context.createOscillator();
    lfo.frequency.value = DEFAULT_CHORUS_RATE;
    lfo.frequency.setTargetAtTime(this.chorusRate, time, 0.02);
    lfo.connect(this.chorusDepthL);
    lfo.connect(this.chorusDepthR);
    lfo.start(time);
    this.chorusLfo = lfo;
  }

  _setChorusConnected(active) {
    if (active === this._chorusConnected || this._disposed) return;
    if (active) {
      this.eq.high.connect(this.chorusDelayL);
      this.eq.high.connect(this.chorusDelayR);
      this.chorusDelayL.connect(this.chorusPanL);
      this.chorusDelayR.connect(this.chorusPanR);
      this.chorusPanL.connect(this.chorusWet);
      this.chorusPanR.connect(this.chorusWet);
      this.chorusWet.connect(this.chorusSum);
      this.chorusLfo.connect(this.chorusDepthL);
      this.chorusLfo.connect(this.chorusDepthR);
      this.chorusDepthL.connect(this.chorusDelayL.delayTime);
      this.chorusDepthR.connect(this.chorusDelayR.delayTime);
      if (!this._chorusLfoStarted) {
        // It turns since the start of the song, also in a part of it that becomes a clip
        const turned = 2 * Math.PI * this.chorusRate * songBefore(this.context);
        if (turned) this.chorusLfo.setPeriodicWave(this.context.createPeriodicWave([0, Math.sin(turned)], [0, Math.cos(turned)], { disableNormalization: true }));
        this.chorusLfo.start();
        this._chorusLfoStarted = true;
      }
      this._chorusConnected = true;
    } else {
      try { this.eq.high.disconnect(this.chorusDelayL); } catch {}
      try { this.eq.high.disconnect(this.chorusDelayR); } catch {}
      try { this.chorusDelayL.disconnect(this.chorusPanL); } catch {}
      try { this.chorusDelayR.disconnect(this.chorusPanR); } catch {}
      try { this.chorusPanL.disconnect(this.chorusWet); } catch {}
      try { this.chorusPanR.disconnect(this.chorusWet); } catch {}
      try { this.chorusWet.disconnect(this.chorusSum); } catch {}
      try { this.chorusLfo.disconnect(this.chorusDepthL); } catch {}
      try { this.chorusLfo.disconnect(this.chorusDepthR); } catch {}
      try { this.chorusDepthL.disconnect(this.chorusDelayL.delayTime); } catch {}
      try { this.chorusDepthR.disconnect(this.chorusDelayR.delayTime); } catch {}
      this._chorusConnected = false;
    }
  }

  _setDelayConnected(active) {
    if (active === this._delayConnected || this._disposed) return;
    if (active) {
      this.chorusSum.connect(this.delayFilter);
      this.delayFilter.connect(this.delayL);
      this.delayL.connect(this.delayPanL);
      this.delayPanL.connect(this.delayWet);
      this.delayL.connect(this.delayFbL);
      this.delayFbL.connect(this.delayBack);
      this.delayBack.connect(this.delayFbR);
      this.delayL.connect(this.delayToR);
      this.delayToR.connect(this.delayR);
      this.delayR.connect(this.delayPanR);
      this.delayPanR.connect(this.delayWet);
      this.delayFbR.connect(this.delayFilter);
      this.delayWet.connect(this.delaySum);
      this._delayConnected = true;
    } else {
      try { this.chorusSum.disconnect(this.delayFilter); } catch {}
      try { this.delayFilter.disconnect(this.delayL); } catch {}
      try { this.delayL.disconnect(this.delayPanL); } catch {}
      try { this.delayPanL.disconnect(this.delayWet); } catch {}
      try { this.delayL.disconnect(this.delayFbL); } catch {}
      try { this.delayFbL.disconnect(this.delayBack); } catch { /* not connected */ }
      try { this.delayBack.disconnect(this.delayFbR); } catch { /* not connected */ }
      try { this.delayL.disconnect(this.delayToR); } catch { /* not connected */ }
      try { this.delayToR.disconnect(this.delayR); } catch { /* not connected */ }
      try { this.delayR.disconnect(this.delayPanR); } catch {}
      try { this.delayPanR.disconnect(this.delayWet); } catch {}
      try { this.delayFbR.disconnect(this.delayFilter); } catch {}
      try { this.delayWet.disconnect(this.delaySum); } catch {}
      this._delayConnected = false;
    }
  }

  _setReverbConnected(active) {
    if (active === this._reverbConnected || this._disposed) return;
    if (active) {
      if (!this.reverbConvolver.buffer) {
        this.reverbConvolver.buffer = getCachedImpulseResponse(this.context, this.roomType);
      }
      this.delaySum.connect(this.reverbHp);
      this.reverbHp.connect(this.reverbConvolver);
      this.reverbConvolver.connect(this.reverbDamp);
      this.reverbDamp.connect(this.reverbWet);
      this.reverbWet.connect(this.reverbSum);
      this._reverbConnected = true;
    } else {
      try { this.delaySum.disconnect(this.reverbHp); } catch {}
      try { this.reverbHp.disconnect(this.reverbConvolver); } catch {}
      try { this.reverbConvolver.disconnect(this.reverbDamp); } catch {}
      try { this.reverbDamp.disconnect(this.reverbWet); } catch {}
      try { this.reverbWet.disconnect(this.reverbSum); } catch {}
      this._reverbConnected = false;
    }
  }

  _connectGraph() {
    // Dry backbone always connected; DC blocker sits AFTER driveSum so any asymmetric tube
    // drive DC is removed before EQ, Chorus, Delay, Reverb, and Mixer metering.
    this.input.connect(this.driveDry);
    this.driveDry.connect(this.driveSum);
    this.driveSum.connect(this.dcBlocker);

    this.dcBlocker.connect(this.eq.low);
    this.eq.low.connect(this.eq.mid);
    this.eq.mid.connect(this.eq.high);

    this.eq.high.connect(this.chorusDry);
    this.chorusDry.connect(this.chorusSum);

    this.chorusSum.connect(this.delayDry);
    this.delayDry.connect(this.delaySum);

    this.delaySum.connect(this.reverbDry);
    this.reverbDry.connect(this.reverbSum);

    this.reverbSum.connect(this.limiter);
    this.limiter.connect(this.output);
  }

  /**
   * Toggle Low Load bypass for heavy built-in synth FX (stereo FFT Convolver reverb,
   * modulated chorus, ping-pong delay, 2x oversampled drive) while preserving 3-band EQ
   * and safety limiter. Seamlessly restores preset FX when returning to Balanced/Studio.
   */
  setLowLoadMode(enabled) {
    const next = Boolean(enabled);
    if (next === this._lowLoadMode || this._disposed) return;
    this._lowLoadMode = next;
    const now = this.context.currentTime;

    if (next) {
      this._setDriveConnected(false);
      this._setChorusConnected(false);
      this._setDelayConnected(false);
      this._setReverbConnected(false);
      this.driveWet.gain.setTargetAtTime(0, now, 0.015);
      this.driveDry.gain.setTargetAtTime(1, now, 0.015);
      this.chorusWet.gain.setTargetAtTime(0, now, 0.015);
      this.chorusDry.gain.setTargetAtTime(1, now, 0.015);
      this.delayWet.gain.setTargetAtTime(0, now, 0.015);
      this.reverbWet.gain.setTargetAtTime(0, now, 0.015);
      this.reverbDry.gain.setTargetAtTime(1, now, 0.015);
    } else if (this._lastParams) {
      this.update(this._lastParams);
    }
  }

  /**
   * Apply FX settings (compatible with preset.effects AND top-level eq/chorus/delay/reverb).
   */
  update(params) {
    if (!params || this._disposed) return;
    const first = !this._lastParams;
    this._lastParams = params;
    const now = this.context.currentTime;
    const fx = params.effects ? { ...params, ...params.effects } : params;

    // Level of a factory sound (dB), see presetTrims.js
    if (fx.trim !== undefined) {
      const level = 10 ** (Math.max(-24, Math.min(24, fx.trim)) / 20);
      if (first) this.output.gain.value = level;
      else this.output.gain.setTargetAtTime(level, now, 0.02);
    }

    // 3-Band EQ (always lightweight)
    if (fx.eq) {
      if (fx.eq.low !== undefined) this.eq.low.gain.setTargetAtTime(fx.eq.low, now, 0.02);
      if (fx.eq.mid !== undefined) this.eq.mid.gain.setTargetAtTime(fx.eq.mid, now, 0.02);
      if (fx.eq.high !== undefined) this.eq.high.gain.setTargetAtTime(fx.eq.high, now, 0.02);
      if (fx.eq.lowFreq !== undefined) this.eq.low.frequency.setTargetAtTime(fx.eq.lowFreq, now, 0.02);
      if (fx.eq.midFreq !== undefined) this.eq.mid.frequency.setTargetAtTime(fx.eq.midFreq, now, 0.02);
      if (fx.eq.highFreq !== undefined) this.eq.high.frequency.setTargetAtTime(fx.eq.highFreq, now, 0.02);
    }

    // In Low Load mode, keep heavy drive/chorus/delay/convolver disconnected (remembered in _lastParams)
    if (this._lowLoadMode) {
      this._setDriveConnected(false);
      this._setChorusConnected(false);
      this._setDelayConnected(false);
      this._setReverbConnected(false);
      this.driveWet.gain.setTargetAtTime(0, now, 0.015);
      this.driveDry.gain.setTargetAtTime(1, now, 0.015);
      this.chorusWet.gain.setTargetAtTime(0, now, 0.015);
      this.chorusDry.gain.setTargetAtTime(1, now, 0.015);
      this.delayWet.gain.setTargetAtTime(0, now, 0.015);
      this.reverbWet.gain.setTargetAtTime(0, now, 0.015);
      this.reverbDry.gain.setTargetAtTime(1, now, 0.015);
      return;
    }

    // Warm Drive (disconnect 2x WaveShaper when amount <= 0.005)
    if (fx.drive !== undefined) {
      const driveAmt = typeof fx.drive === 'object' ? (fx.drive.amount ?? fx.drive.mix ?? 0) : Number(fx.drive);
      const clamped = Math.max(0, Math.min(1, driveAmt || 0));
      const active = clamped > 0.005;
      this._setDriveConnected(active);
      if (active) {
        this.driveShaper.curve = createWarmDriveCurve(clamped);
      }
      this.driveWet.gain.setTargetAtTime(active ? clamped * 0.75 : 0, now, 0.015);
      this.driveDry.gain.setTargetAtTime(active ? 1 - clamped * 0.35 : 1, now, 0.015);
    }

    // True Stereo Dimension Chorus (disconnect delay lines + LFO when mix <= 0.001)
    if (fx.chorus) {
      const mix = Math.max(0, Math.min(1, fx.chorus.mix ?? fx.chorus.wet ?? 0));
      const active = mix > 0.001;
      const rate = Math.max(0.1, Math.min(8, fx.chorus.rate ?? DEFAULT_CHORUS_RATE));
      if (active) this.chorusRate = rate;
      this._setChorusConnected(active);
      if (active) {
        const depth = Math.max(0, Math.min(0.008, fx.chorus.depth ?? 0.0028));
        this.chorusLfo.frequency.setTargetAtTime(rate, now, 0.02);
        this.chorusDepthL.gain.setTargetAtTime(depth, now, 0.02);
        this.chorusDepthR.gain.setTargetAtTime(-depth, now, 0.02);
      }
      this.chorusWet.gain.setTargetAtTime(active ? mix * 0.72 : 0, now, 0.02);
      this.chorusDry.gain.setTargetAtTime(active ? 1 - mix * 0.28 : 1, now, 0.02);
    }

    // Stereo Ping-Pong Delay (disconnect feedback loop when wet <= 0.001)
    if (fx.delay) {
      const wet = Math.max(0, Math.min(1, fx.delay.wet ?? fx.delay.mix ?? 0));
      const active = wet > 0.001;
      this._setDelayConnected(active);
      if (active) {
        const timeL = Math.max(0.04, Math.min(1.5, fx.delay.timeLeft ?? fx.delay.time ?? 0.25));
        const timeR = Math.max(0.04, Math.min(1.5, fx.delay.timeRight ?? timeL * 1.5));
        const fb = Math.max(0, Math.min(0.75, fx.delay.feedback ?? 0.32));
        const filterFreq = Math.max(400, Math.min(16000, fx.delay.filterFreq ?? 4200));

        this.delayL.delayTime.setTargetAtTime(timeL, now, 0.03);
        this.delayR.delayTime.setTargetAtTime(timeR, now, 0.03);
        this.delayBack.delayTime.setTargetAtTime(timeR, now, 0.03);
        this.delayFbL.gain.setTargetAtTime(fb, now, 0.02);
        this.delayFbR.gain.setTargetAtTime(fb, now, 0.02);
        this.delayToR.gain.setTargetAtTime(fb, now, 0.02);
        this.delayFilter.frequency.setTargetAtTime(filterFreq, now, 0.02);
      }
      this.delayWet.gain.setTargetAtTime(active ? wet * 0.65 : 0, now, 0.02);
    }

    // Lush Convolver Reverb (disconnect stereo FFT ConvolverNode when wet <= 0.001!)
    if (fx.reverb) {
      const wet = Math.max(0, Math.min(1, fx.reverb.wet ?? fx.reverb.mix ?? 0));
      const active = wet > 0.001;
      if (active) {
        const nextRoom = fx.reverb.roomType || this.roomType;
        if (nextRoom !== this.roomType || !this.reverbConvolver.buffer) {
          this.roomType = nextRoom;
          this.reverbConvolver.buffer = getCachedImpulseResponse(this.context, nextRoom);
        }
        if (fx.reverb.damping !== undefined) {
          this.reverbDamp.frequency.setTargetAtTime(
            Math.max(1200, Math.min(16000, fx.reverb.damping)),
            now,
            0.02
          );
        }
      }
      this._setReverbConnected(active);
      this.reverbWet.gain.setTargetAtTime(active ? wet * 0.78 : 0, now, 0.02);
      this.reverbDry.gain.setTargetAtTime(active ? 1 - wet * 0.18 : 1, now, 0.02);
    }
  }

  /**
   * Immediately flush lingering Ping-Pong Delay & Convolver Reverb tails (called on Stop / Panic)
   * without losing any active preset parameters.
   */
  flushTails() {
    if (this._disposed || !this.context) return;

    // 0. Flush stereo dimension chorus short delay lines
    if (this._chorusConnected) {
      const oldCL = this.chorusDelayL;
      const oldCR = this.chorusDelayR;
      const timeCL = oldCL?.delayTime?.value ?? 0.015;
      const timeCR = oldCR?.delayTime?.value ?? 0.019;

      try { this.eq.high.disconnect(oldCL); } catch {}
      try { this.eq.high.disconnect(oldCR); } catch {}
      try { this.chorusDepthL.disconnect(oldCL.delayTime); } catch {}
      try { this.chorusDepthR.disconnect(oldCR.delayTime); } catch {}
      try { oldCL.disconnect(); } catch {}
      try { oldCR.disconnect(); } catch {}

      const newCL = this.context.createDelay(0.1);
      const newCR = this.context.createDelay(0.1);
      newCL.delayTime.value = timeCL;
      newCR.delayTime.value = timeCR;
      this.chorusDelayL = newCL;
      this.chorusDelayR = newCR;

      this.eq.high.connect(newCL);
      this.eq.high.connect(newCR);
      newCL.connect(this.chorusPanL);
      newCR.connect(this.chorusPanR);
      this.chorusDepthL.connect(newCL.delayTime);
      this.chorusDepthR.connect(newCR.delayTime);
    }

    // 1. Flush stereo ping-pong delay lines by replacing DelayNodes with clean zero-filled ones
    if (this._delayConnected) {
      const timeL = this.delayL?.delayTime?.value ?? 0.25;
      const timeR = this.delayR?.delayTime?.value ?? 0.375;
      const oldDelayL = this.delayL;
      const oldDelayR = this.delayR;
      const oldDelayBack = this.delayBack;

      try { this.delayFilter.disconnect(oldDelayL); } catch {}
      try { oldDelayL.disconnect(); } catch {}
      try { this.delayFbL.disconnect(oldDelayBack); } catch { /* not connected */ }
      try { oldDelayBack.disconnect(); } catch { /* not connected */ }
      try { this.delayToR.disconnect(oldDelayR); } catch { /* not connected */ }
      try { oldDelayR.disconnect(); } catch {}

      const newDelayL = this.context.createDelay(2.0);
      const newDelayR = this.context.createDelay(2.0);
      const newDelayBack = this.context.createDelay(2.0);
      newDelayL.delayTime.value = timeL;
      newDelayR.delayTime.value = timeR;
      newDelayBack.delayTime.value = timeR;
      this.delayL = newDelayL;
      this.delayR = newDelayR;
      this.delayBack = newDelayBack;

      this.delayFilter.connect(newDelayL);
      newDelayL.connect(this.delayPanL);
      newDelayL.connect(this.delayFbL);
      this.delayFbL.connect(newDelayBack);
      newDelayBack.connect(this.delayFbR);
      newDelayL.connect(this.delayToR);
      this.delayToR.connect(newDelayR);
      newDelayR.connect(this.delayPanR);
    }

    // 2. Flush ConvolverNode internal FFT history by swapping in a fresh ConvolverNode with cached IR
    if (this._reverbConnected) {
      const oldConvolver = this.reverbConvolver;
      const irBuffer = oldConvolver?.buffer || getCachedImpulseResponse(this.context, this.roomType);

      try { this.reverbHp.disconnect(oldConvolver); } catch {}
      try { oldConvolver.disconnect(); } catch {}

      const newConvolver = this.context.createConvolver();
      newConvolver.normalize = true;
      if (irBuffer) {
        newConvolver.buffer = irBuffer;
      }
      this.reverbConvolver = newConvolver;

      this.reverbHp.connect(newConvolver);
      newConvolver.connect(this.reverbDamp);
    }
  }

  /**
   * Reset all effects back to clean dry defaults before loading a new preset.
   */
  reset() {
    this.update({
      drive: 0,
      eq: { low: 0, mid: 0, high: 0 },
      chorus: { mix: 0, rate: 0.65, depth: 0.0025 },
      delay: { wet: 0, time: 0.25, feedback: 0.3, filterFreq: 4200 },
      reverb: { wet: 0, roomType: 'hall', damping: 6800 },
      trim: 0,
    });
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    try {
      this.chorusLfo.stop();
    } catch { /* ignore */ }

    const nodes = [
      this.input, this.output, this.dcBlocker,
      this.driveDry, this.driveWet, this.driveShaper, this.driveSum,
      this.eq.low, this.eq.mid, this.eq.high,
      this.chorusDry, this.chorusWet, this.chorusSum,
      this.chorusDelayL, this.chorusDelayR, this.chorusPanL, this.chorusPanR,
      this.chorusLfo, this.chorusDepthL, this.chorusDepthR,
      this.delayDry, this.delayWet, this.delaySum,
      this.delayL, this.delayR, this.delayBack, this.delayToR, this.delayFbL, this.delayFbR,
      this.delayFilter, this.delayPanL, this.delayPanR,
      this.reverbDry, this.reverbWet, this.reverbSum,
      this.reverbConvolver, this.reverbDamp, this.reverbHp,
      this.limiter,
    ];
    nodes.forEach((n) => {
      try { n.disconnect(); } catch { /* ignore */ }
    });
  }
}
