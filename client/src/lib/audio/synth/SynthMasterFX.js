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

const irCacheByContext = new WeakMap();

function getCachedImpulseResponse(ctx, roomType = 'hall') {
  let cache = irCacheByContext.get(ctx);
  if (!cache) {
    cache = new Map();
    irCacheByContext.set(ctx, cache);
  }
  if (cache.has(roomType)) return cache.get(roomType);

  const profiles = {
    room: { duration: 1.15, decay: 4.8, preDelayMs: 8, hfDamp: 0.25 },
    plate: { duration: 2.1, decay: 3.4, preDelayMs: 14, hfDamp: 0.14 },
    hall: { duration: 3.1, decay: 2.5, preDelayMs: 24, hfDamp: 0.22 },
    shimmer: { duration: 4.0, decay: 2.0, preDelayMs: 30, hfDamp: 0.10 },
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
  const samples = 1024;
  const curve = new Float32Array(samples);
  const drive = 1 + Math.max(0, Math.min(1, amount)) * 11;
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    // Slight even-harmonic asymmetry for analog tube warmth
    curve[i] = Math.tanh((x + 0.04 * amount * x * x) * drive) / norm;
  }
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
    this.chorusLfo.frequency.value = 0.65;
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
    this.delayL = context.createDelay(2.0);
    this.delayR = context.createDelay(2.0);
    this.delayL.delayTime.value = 0.25;
    this.delayR.delayTime.value = 0.375;
    this.delayFbL = context.createGain();
    this.delayFbR = context.createGain();
    this.delayFbL.gain.value = 0.32;
    this.delayFbR.gain.value = 0.32;
    this.delayFilter = context.createBiquadFilter();
    this.delayFilter.type = 'lowpass';
    this.delayFilter.frequency.value = 4200;
    this.delayPanL = context.createStereoPanner();
    this.delayPanR = context.createStereoPanner();
    this.delayPanL.pan.value = -0.68;
    this.delayPanR.pan.value = 0.68;
    this.delayDry.gain.value = 1;
    this.delayWet.gain.value = 0;

    // 6. Studio Lush Convolver Reverb (cached stereo IR)
    this.reverbDry = context.createGain();
    this.reverbWet = context.createGain();
    this.reverbSum = context.createGain();
    this.reverbConvolver = context.createConvolver();
    this.reverbConvolver.normalize = true;
    this.reverbConvolver.buffer = getCachedImpulseResponse(context, this.roomType);
    this.reverbDamp = context.createBiquadFilter();
    this.reverbDamp.type = 'lowpass';
    this.reverbDamp.frequency.value = 6800;
    this.reverbHp = context.createBiquadFilter();
    this.reverbHp.type = 'highpass';
    this.reverbHp.frequency.value = 140; // keeps reverb tail clean & mud-free!
    this.reverbDry.gain.value = 1;
    this.reverbWet.gain.value = 0;

    // 7. Safety Limiter (prevents chord clipping while preserving punch)
    this.limiter = context.createDynamicsCompressor();
    this.limiter.threshold.value = -2.5;
    this.limiter.knee.value = 10;
    this.limiter.ratio.value = 10;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.18;

    this._connectGraph();
  }

  _connectGraph() {
    // Input -> DC Blocker -> Drive
    this.input.connect(this.dcBlocker);
    this.dcBlocker.connect(this.driveDry);
    this.dcBlocker.connect(this.driveShaper);
    this.driveShaper.connect(this.driveWet);
    this.driveDry.connect(this.driveSum);
    this.driveWet.connect(this.driveSum);

    // Drive -> EQ
    this.driveSum.connect(this.eq.low);
    this.eq.low.connect(this.eq.mid);
    this.eq.mid.connect(this.eq.high);

    // EQ -> Stereo Dimension Chorus
    this.eq.high.connect(this.chorusDry);
    this.chorusDry.connect(this.chorusSum);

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
    this.chorusLfo.start();

    // Chorus -> Ping-Pong Delay
    this.chorusSum.connect(this.delayDry);
    this.delayDry.connect(this.delaySum);

    this.chorusSum.connect(this.delayFilter);
    this.delayFilter.connect(this.delayL);
    this.delayL.connect(this.delayPanL);
    this.delayPanL.connect(this.delayWet);
    this.delayL.connect(this.delayFbL);
    this.delayFbL.connect(this.delayR);
    this.delayR.connect(this.delayPanR);
    this.delayPanR.connect(this.delayWet);
    this.delayR.connect(this.delayFbR);
    this.delayFbR.connect(this.delayFilter);
    this.delayWet.connect(this.delaySum);

    // Delay -> Lush Convolver Reverb
    this.delaySum.connect(this.reverbDry);
    this.reverbDry.connect(this.reverbSum);

    this.delaySum.connect(this.reverbHp);
    this.reverbHp.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.reverbDamp);
    this.reverbDamp.connect(this.reverbWet);
    this.reverbWet.connect(this.reverbSum);

    // Reverb -> Safety Limiter -> Output
    this.reverbSum.connect(this.limiter);
    this.limiter.connect(this.output);
  }

  /**
   * Apply FX settings (compatible with preset.effects AND top-level eq/chorus/delay/reverb).
   */
  update(params) {
    if (!params || this._disposed) return;
    const now = this.context.currentTime;
    const fx = params.effects ? { ...params, ...params.effects } : params;

    // Warm Drive
    if (fx.drive !== undefined) {
      const driveAmt = typeof fx.drive === 'object' ? (fx.drive.amount ?? fx.drive.mix ?? 0) : Number(fx.drive);
      const clamped = Math.max(0, Math.min(1, driveAmt || 0));
      if (clamped > 0.01) {
        this.driveShaper.curve = createWarmDriveCurve(clamped);
      }
      this.driveWet.gain.setTargetAtTime(clamped * 0.75, now, 0.015);
      this.driveDry.gain.setTargetAtTime(1 - clamped * 0.35, now, 0.015);
    }

    // 3-Band EQ
    if (fx.eq) {
      if (fx.eq.low !== undefined) this.eq.low.gain.setTargetAtTime(fx.eq.low, now, 0.02);
      if (fx.eq.mid !== undefined) this.eq.mid.gain.setTargetAtTime(fx.eq.mid, now, 0.02);
      if (fx.eq.high !== undefined) this.eq.high.gain.setTargetAtTime(fx.eq.high, now, 0.02);
      if (fx.eq.lowFreq !== undefined) this.eq.low.frequency.setTargetAtTime(fx.eq.lowFreq, now, 0.02);
      if (fx.eq.midFreq !== undefined) this.eq.mid.frequency.setTargetAtTime(fx.eq.midFreq, now, 0.02);
      if (fx.eq.highFreq !== undefined) this.eq.high.frequency.setTargetAtTime(fx.eq.highFreq, now, 0.02);
    }

    // True Stereo Dimension Chorus
    if (fx.chorus) {
      const mix = Math.max(0, Math.min(1, fx.chorus.mix ?? fx.chorus.wet ?? 0));
      const rate = Math.max(0.1, Math.min(8, fx.chorus.rate ?? 0.65));
      const depth = Math.max(0, Math.min(0.008, fx.chorus.depth ?? 0.0028));
      this.chorusLfo.frequency.setTargetAtTime(rate, now, 0.02);
      this.chorusDepthL.gain.setTargetAtTime(depth, now, 0.02);
      this.chorusDepthR.gain.setTargetAtTime(-depth, now, 0.02);
      this.chorusWet.gain.setTargetAtTime(mix * 0.72, now, 0.02);
      this.chorusDry.gain.setTargetAtTime(1 - mix * 0.28, now, 0.02);
    }

    // Stereo Ping-Pong Delay
    if (fx.delay) {
      const wet = Math.max(0, Math.min(1, fx.delay.wet ?? fx.delay.mix ?? 0));
      const timeL = Math.max(0.04, Math.min(1.5, fx.delay.timeLeft ?? fx.delay.time ?? 0.25));
      const timeR = Math.max(0.04, Math.min(1.5, fx.delay.timeRight ?? timeL * 1.5));
      const fb = Math.max(0, Math.min(0.75, fx.delay.feedback ?? 0.32));
      const filterFreq = Math.max(400, Math.min(16000, fx.delay.filterFreq ?? 4200));

      this.delayL.delayTime.setTargetAtTime(timeL, now, 0.03);
      this.delayR.delayTime.setTargetAtTime(timeR, now, 0.03);
      this.delayFbL.gain.setTargetAtTime(fb, now, 0.02);
      this.delayFbR.gain.setTargetAtTime(fb, now, 0.02);
      this.delayFilter.frequency.setTargetAtTime(filterFreq, now, 0.02);
      this.delayWet.gain.setTargetAtTime(wet * 0.65, now, 0.02);
    }

    // Lush Convolver Reverb
    if (fx.reverb) {
      const wet = Math.max(0, Math.min(1, fx.reverb.wet ?? fx.reverb.mix ?? 0));
      const nextRoom = fx.reverb.roomType || this.roomType;
      if (nextRoom !== this.roomType) {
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
      this.reverbWet.gain.setTargetAtTime(wet * 0.78, now, 0.02);
      this.reverbDry.gain.setTargetAtTime(1 - wet * 0.18, now, 0.02);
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
      this.delayL, this.delayR, this.delayFbL, this.delayFbR,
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
