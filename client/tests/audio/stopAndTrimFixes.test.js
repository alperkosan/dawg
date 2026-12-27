import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { SynthMasterFX } from '@/lib/audio/synth/SynthMasterFX.js';
import { SupersawOscillator } from '@/lib/audio/synth/SupersawOscillator.js';
import { ZenithSynth } from '@/lib/audio/synth/ZenithSynth.js';
import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument.js';
import { getZenithPreset } from '@/lib/audio/synth/zenithPresets.js';
import { PlaybackService } from '@/lib/core/services/PlaybackService.js';
import { PlaybackFacade } from '@/lib/core/PlaybackFacade.js';
import { SchedulerService, ScheduledEventType } from '@/lib/core/services/SchedulerService.js';
import { ContinuousScheduler } from '@/lib/core/scheduling/ContinuousScheduler.js';
import { AudioClipScheduler } from '@/lib/core/playback/AudioClipScheduler.js';
import { NativeTransportSystem } from '@/lib/core/NativeTransportSystem.js';
import { MixerInsert } from '@/lib/core/MixerInsert.js';
import { renderPatternClip } from '@/features/arrangement_v2/renderers/patternClipRenderer.js';
import { clipNotes } from '@/features/arrangement_v2/clipNotes.js';
import { localAudioCache } from '@/lib/audio/LocalAudioCache.js';

vi.setConfig({ testTimeout: 20000 }); // seconds of sound are computed: next to other work that takes longer

function createMockAudioParam(initial = 0) {
  return {
    value: initial,
    setValueAtTime: vi.fn(function (v) { this.value = v; }),
    setTargetAtTime: vi.fn(function (v) { this.value = v; }),
    linearRampToValueAtTime: vi.fn(function (v) { this.value = v; }),
    exponentialRampToValueAtTime: vi.fn(function (v) { this.value = v; }),
    cancelScheduledValues: vi.fn(),
    cancelAndHoldAtTime: vi.fn()
  };
}

function createMockAudioContext() {
  const mkNode = (extra = {}) => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    ...extra
  });

  return {
    sampleRate: 44100,
    currentTime: 1.0,
    state: 'running',
    resume: vi.fn().mockResolvedValue(undefined),
    createGain: vi.fn(() => mkNode({ gain: createMockAudioParam(1) })),
    createBiquadFilter: vi.fn(() => mkNode({
      type: 'lowpass',
      frequency: createMockAudioParam(1000),
      Q: createMockAudioParam(1),
      gain: createMockAudioParam(0)
    })),
    createWaveShaper: vi.fn(() => mkNode({ curve: null, oversample: 'none' })),
    createDelay: vi.fn(() => mkNode({ delayTime: createMockAudioParam(0) })),
    createStereoPanner: vi.fn(() => mkNode({ pan: createMockAudioParam(0) })),
    createConstantSource: vi.fn(() => mkNode({ offset: createMockAudioParam(1), start: vi.fn(), stop: vi.fn() })),
    createOscillator: vi.fn(() => mkNode({
      type: 'sine',
      frequency: createMockAudioParam(440),
      detune: createMockAudioParam(0),
      setPeriodicWave: vi.fn(),
      start: vi.fn(),
      stop: vi.fn()
    })),
    createBufferSource: vi.fn(() => mkNode({
      buffer: null,
      loop: false,
      playbackRate: createMockAudioParam(1),
      start: vi.fn(),
      stop: vi.fn()
    })),
    createPeriodicWave: vi.fn(() => ({})),
    createConvolver: vi.fn(() => mkNode({ buffer: null, normalize: true })),
    createDynamicsCompressor: vi.fn(() => mkNode({
      threshold: createMockAudioParam(-2.5),
      knee: createMockAudioParam(10),
      ratio: createMockAudioParam(10),
      attack: createMockAudioParam(0.003),
      release: createMockAudioParam(0.18)
    })),
    createBuffer: vi.fn((channels, length, sampleRate) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (c) => data[c]
      };
    })
  };
}

describe('WaveShaper DC Fix & SynthMasterFX.flushTails()', () => {
  it('uses an odd-length drive curve with exact 0.0 center sample (zero idle DC offset)', () => {
    const ctx = createMockAudioContext();
    const fx = new SynthMasterFX(ctx);
    fx.update({ drive: 0.48, delay: { wet: 0.3, timeLeft: 0.42, timeRight: 0.63, feedback: 0.46 }, reverb: { wet: 0.6, roomType: 'hall' } });

    const curve = fx.driveShaper.curve;
    expect(curve).toBeInstanceOf(Float32Array);
    expect(curve.length % 2).toBe(1);
    const mid = (curve.length - 1) >> 1;
    expect(curve[mid]).toBe(0);
  });

  it('flushTails() swaps active DelayNodes and ConvolverNode while preserving delayTime and IR buffer', () => {
    const ctx = createMockAudioContext();
    const fx = new SynthMasterFX(ctx);
    fx.update({
      delay: { wet: 0.35, timeLeft: 0.32, timeRight: 0.48, feedback: 0.5 },
      reverb: { wet: 0.5, roomType: 'hall' }
    });

    const oldDelayL = fx.delayL;
    const oldDelayR = fx.delayR;
    const oldConvolver = fx.reverbConvolver;
    const origIr = oldConvolver.buffer;
    expect(origIr).toBeTruthy();

    fx.flushTails();

    expect(fx.delayL).not.toBe(oldDelayL);
    expect(fx.delayR).not.toBe(oldDelayR);
    expect(fx.reverbConvolver).not.toBe(oldConvolver);
    expect(fx.reverbConvolver.buffer).toBe(origIr);
    expect(oldConvolver.disconnect).toHaveBeenCalled();
  });
});

describe('PlaybackService.stop() & MixerInsert.flushEffects()', () => {
  it('calls instrument.stopAll(), flushes SynthMasterFX and posts reset to mixer insert worklets even on double-Stop at step 0', () => {
    const ctx = createMockAudioContext();
    const insert = new MixerInsert(ctx, 'track-7', 'Sub Impact');
    const postMessage = vi.fn();
    const mockWorkletNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      port: { postMessage }
    };
    insert.addEffect('fx-rev', mockWorkletNode, { decay: 4.4, wet: 0.38 }, false, 'ModernReverb');

    const instStopAll = vi.fn();
    const instFlushTails = vi.fn();
    const instAllNotesOff = vi.fn();

    const mockEngine = {
      audioContext: ctx,
      masterGain: ctx.createGain(),
      transport: {
        isPlaying: true,
        isPaused: false,
        currentTick: 96,
        stop: vi.fn(),
        off: vi.fn(),
        getCurrentStep: () => 4
      },
      instruments: new Map([
        ['impact-1', { stopAll: instStopAll, allNotesOff: instAllNotesOff, effects: { flushTails: instFlushTails } }]
      ]),
      mixerInserts: new Map([['track-7', insert]])
    };

    const service = new PlaybackService(mockEngine);
    service._fallbackIsPlaying = true;
    service._currentPosition = 4;

    // 1. Stop while playing: nothing is taken apart until the master has faded
    vi.useFakeTimers();
    service.stop();
    expect(instStopAll).not.toHaveBeenCalled();
    ctx.currentTime += 1;
    vi.runAllTimers();
    expect(instStopAll).toHaveBeenCalledTimes(1);
    expect(instFlushTails).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'reset' });
    expect(instAllNotesOff).not.toHaveBeenCalled();

    // 2. Second Stop while already stopped at step 0 (FL-style double-Stop Panic)
    mockEngine.transport.isPlaying = false;
    mockEngine.transport.getCurrentStep = () => 0;
    service.stop();
    ctx.currentTime += 1;
    vi.runAllTimers();
    vi.useRealTimers();
    expect(instStopAll).toHaveBeenCalledTimes(2);
    expect(instFlushTails).toHaveBeenCalledTimes(2);
    expect(postMessage.mock.calls.filter(([msg]) => msg?.type === 'reset').length).toBeGreaterThanOrEqual(2);
  });

  it('pause() stops voices & flushes FX tails while preserving position for resume()', () => {
    const ctx = createMockAudioContext();
    const insert = new MixerInsert(ctx, 'track-5', 'Haunted Choir');
    const postMessage = vi.fn();
    insert.addEffect('fx-rev', { connect: vi.fn(), disconnect: vi.fn(), port: { postMessage } }, { decay: 4.8, wet: 0.48 }, false, 'ModernReverb');

    const instStopAll = vi.fn();
    const instFlushTails = vi.fn();
    const onPlayPause = vi.fn();
    const transportPause = vi.fn();

    const mockEngine = {
      audioContext: ctx,
      masterGain: ctx.createGain(),
      transport: {
        isPlaying: true,
        isPaused: false,
        currentTick: 512 * 24,
        pause: transportPause,
        getCurrentStep: () => 512
      },
      instruments: new Map([
        ['choir-1', { stopAll: instStopAll, effects: { flushTails: instFlushTails } }]
      ]),
      mixerInserts: new Map([['track-5', insert]])
    };

    const service = new PlaybackService(mockEngine);
    service._fallbackIsPlaying = true;
    service._currentPosition = 512;
    service.schedulerAdapter = { useContinuousScheduler: true, onPlayPause };

    vi.useFakeTimers();
    service.pause();
    ctx.currentTime += 1;
    vi.runAllTimers();
    vi.useRealTimers();

    expect(onPlayPause).toHaveBeenCalledTimes(1);
    expect(transportPause).toHaveBeenCalledTimes(1);
    expect(instStopAll).toHaveBeenCalledTimes(1);
    expect(instFlushTails).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'reset' });
    expect(service._currentPosition).toBe(512);
  });
});

describe('ModernReverbProcessor Unitary Allpass Stability (No Self-Oscillation)', () => {
  it('decays monotonically without self-oscillating even at decay=4.8s and extreme decay=15s', () => {
    const workletPath = path.resolve(process.cwd(), 'public/worklets/effects/modern-reverb-processor.js');
    // The bare processor, without its idle gate (that has its own tests)
    const src = fs.readFileSync(workletPath, 'utf8').replace(/^import .*$/gm, '');
    let ProcessorClass;
    const sandbox = {
      sampleRate: 44100,
      Float32Array, Int32Array, Math, Array, Object, Number, Boolean, console,
      AudioWorkletProcessor: class { constructor() { this.port = { onmessage: null, postMessage() {} }; } },
      gated: (cls) => cls,
      registerProcessor: (_name, cls) => { ProcessorClass = cls; }
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(src, sandbox);

    const runImpulse = (decay, damping) => {
      const proc = new ProcessorClass({ processorOptions: {} });
      const sr = 44100;
      const blockSize = 128;
      const inL = new Float32Array(blockSize);
      const inR = new Float32Array(blockSize);
      const outL = new Float32Array(blockSize);
      const outR = new Float32Array(blockSize);
      const params = {
        size: new Float32Array([0.92]),
        decay: new Float32Array([decay]),
        damping: new Float32Array([damping]),
        width: new Float32Array([1]),
        preDelay: new Float32Array([0.02]),
        wet: new Float32Array([0.48]),
        earlyLateMix: new Float32Array([0.5]),
        diffusion: new Float32Array([0.7]),
        modDepth: new Float32Array([0.3]),
        modRate: new Float32Array([0.5]),
        lowCut: new Float32Array([100]),
        highCut: new Float32Array([20000]),
        shimmer: new Float32Array([0]),
        reverbAlgorithm: new Float32Array([0])
      };

      const rmsAt = {};
      const totalBlocks = Math.ceil((6.0 * sr) / blockSize);
      for (let b = 0; b < totalBlocks; b++) {
        inL.fill(0);
        inR.fill(0);
        if (b * blockSize < 0.05 * sr) {
          for (let i = 0; i < blockSize; i++) {
            const n = b * blockSize + i;
            const s = 0.4 * Math.sin((2 * Math.PI * 100 * n) / sr);
            inL[i] = s;
            inR[i] = s;
          }
        }
        proc.process([[inL, inR]], [[outL, outR]], params);
        const t = (b * blockSize) / sr;
        for (const cp of [0.25, 2.0, 5.5]) {
          if (rmsAt[cp] === undefined && t >= cp) {
            let sum = 0;
            for (let i = 0; i < blockSize; i++) sum += outL[i] * outL[i] + outR[i] * outR[i];
            rmsAt[cp] = Math.sqrt(sum / (2 * blockSize));
          }
        }
      }
      return rmsAt;
    };

    const choir = runImpulse(4.8, 0.5);
    expect(choir[0.25]).toBeGreaterThan(0);
    expect(choir[2.0]).toBeLessThan(choir[0.25]);
    expect(choir[5.5]).toBeLessThan(choir[2.0]);
    expect(choir[5.5]).toBeLessThan(0.0005);

    const extreme = runImpulse(15.0, 0.0);
    expect(extreme[5.5]).toBeLessThan(extreme[0.25]);
  });
});

describe('Pattern clip drawing', () => {
  /** The rectangles and texts a clip puts below its header */
  function draw(notes, { width, height = 80, ...clip }) {
    const rects = [];
    const texts = [];
    const ctx = new Proxy({}, {
      get: (own, key) => own[key] ?? ({
        fillRect: (x, y, w, h) => rects.push({ x, y, w, h, fill: own.fillStyle }),
        fillText: (text) => texts.push(text),
        getTransform: () => ({ a: 1 }),
        measureText: () => ({ width: 10 })
      }[key] ?? (() => {}))
    });
    const shown = { ...clip, name: 'Test', startTime: 4, duration: clip.duration ?? 8 };
    const pattern = { data: { keys: notes.map(({ time, note, duration }) => ({ startTime: time * 4, pitch: note, visualLength: duration * 4 })) } };
    renderPatternClip(ctx, clipNotes(pattern), 8, shown, { x: 0, y: 0, width, height }, { pixelsPerBeat: width / shown.duration, visibleWidth: 2000, emptyLabel: 'Empty' });
    // Notes are the only thing under the header that is neither as wide nor as high as the clip
    return { texts, notes: rects.filter((r) => r.y > 18 && r.h < height - 18) };
  }

  const melody = [
    { time: 0, note: 62, duration: 1 },
    { time: 2, note: 72, duration: 1 },
    { time: 4, note: 67, duration: 2 }
  ];

  it('leaves out notes trimmed off the left edge, also when zoomed far out', () => {
    // The only note is on beat 0..1; the clip starts at beat 4 of the pattern
    const trimmed = { duration: 4, patternOffset: 16 };
    for (const width of [400, 40, 8]) expect(draw(melody.slice(0, 1), { width, ...trimmed }).notes).toEqual([]);
  });

  it('shows the same notes at every zoom', () => {
    const near = draw(melody, { width: 800 }).notes;
    expect(near).toHaveLength(3);
    for (const width of [160, 40, 12]) {
      const far = draw(melody, { width }).notes;
      expect(far.map((n) => [n.y, n.h])).toEqual(near.map((n) => [n.y, n.h]));
      far.forEach((n, i) => expect(n.x / width).toBeCloseTo(near[i].x / 800, 1));
    }
  });

  it('calls a clip empty only when it has no notes', () => {
    expect(draw(melody, { width: 200, height: 26 }).texts).not.toContain('Empty');
    expect(draw([], { width: 200 }).texts).toContain('Empty');
  });
});

describe('LocalAudioCache graceful non-browser behavior', () => {
  it('returns null / false safely when indexedDB is unavailable', async () => {
    const saved = await localAudioCache.saveAudioAsset('test_asset', new ArrayBuffer(16));
    const loaded = await localAudioCache.loadAudioAsset('test_asset');
    expect(saved).toBe(false);
    expect(loaded).toBeNull();
  });
});

describe('Act Transition & Synth Performance Optimizations', () => {
  it('SupersawOscillator uses at most 2 shared StereoPanners and 0 per-oscillator GainNodes', () => {
    const ctx = createMockAudioContext();
    const ss = new SupersawOscillator(ctx, 220, { voices: 5, detune: 24, spread: 88, waveform: 'choir_ah' });
    ss.start(1.0);

    expect(ss.oscillators.length).toBe(5);
    expect(ss.panners.length).toBe(2);
    expect(ss.gains.length).toBe(0);
    expect(ctx.createStereoPanner).toHaveBeenCalledTimes(2);
    expect(ctx.createGain).toHaveBeenCalledTimes(1); // Only the shared output node

    ss.setSpread(50);
    expect(ss._leftPanner.pan.value).toBeCloseTo(-0.39, 2);
    expect(ss._rightPanner.pan.value).toBeCloseTo(0.39, 2);
  });

  it('ZenithSynth lazily defers LFO and modulation allocation for sounds without routes', () => {
    const ctx = createMockAudioContext();
    const synth = new ZenithSynth(ctx);
    synth.loadPreset({ ...getZenithPreset('Angelic Choir Pad'), modulation: [] });
    synth.noteOn(60, 90, 1.0);

    // Zero LFO / modulation allocations during normal polyphonic playback
    expect(synth._lfos).toBeNull();
    expect(synth._modulation).toBeNull();
    // The subtle drive of this sound folded its overtones back; only old projects still do without oversampling
    expect(synth.filterDrive?.oversample).toBe('2x');
    const old = new ZenithSynth(ctx);
    old.loadPreset(getZenithPreset('Angelic Choir Pad', 0));
    old.noteOn(60, 90, 1.0);
    expect(old.filterDrive?.oversample).toBe('none');
    old.dispose();

    // Accessing getters transparently initializes on demand when needed (e.g. preset editor/export)
    expect(synth.lfos.length).toBe(4);
    synth.dispose();
  });

  it('ZenithSynthInstrument crossfades releasing heavy-pad voices on chord transition & steals releasing voices before held notes', async () => {
    const ctx = createMockAudioContext();
    const choir = new ZenithSynthInstrument({ id: 'choir-1', name: 'Haunted Choir', presetName: 'Angelic Choir Pad' }, ctx);
    await choir.initialize();

    // Act IV ending 4-note chord
    [43, 50, 59, 68].forEach((n) => choir.noteOn(n, 80, 1.0));
    expect(choir.voices.size).toBe(4);

    // Release Act IV chord slightly before boundary
    [43, 50, 59, 68].forEach((n) => choir.noteOff(n, 2.0));
    expect(choir._releasedAt.size).toBe(4);

    // Act V Beat 1 chord triggers -> already-releasing Act IV voices smoothly crossfade into _releasingVoices
    [48, 55, 63].forEach((n) => choir.noteOn(n, 70, 2.4));
    expect(choir.voices.size).toBe(3);
    expect(choir._releasingVoices.size).toBe(4);
    choir.stopAll();

    // Release-priority voice stealing test on Low Load polyphony cap (maxVoices = 6)
    const felt = new ZenithSynthInstrument({ id: 'felt-1', name: 'Felt Shadow', presetName: 'Felt Lo-Fi Piano' }, ctx);
    await felt.initialize();
    felt.setLowLoadMode(true);
    expect(felt.maxVoices).toBe(6);

    // Play held bass note 36 FIRST, then 5 higher notes and release note 65
    felt.noteOn(36, 90, 1.0);
    [48, 52, 55, 60, 65].forEach((n) => felt.noteOn(n, 80, 1.2));
    felt.noteOff(65, 1.5); // Only note 65 is releasing

    // Triggering 7th note MUST steal releasing note 65, NOT held oldest note 36!
    felt.noteOn(67, 85, 1.6);
    expect(felt.voices.has(36)).toBe(true);
    expect(felt.voices.has(65)).toBe(false);
    expect(felt.voices.has(67)).toBe(true);
    felt.stopAll();
  });

  it('SchedulerService._tick() executes NOTE_OFF before NOTE_ON on equal timestamps regardless of insertion order', () => {
    const order = [];
    const mockInst = {
      triggerNote: vi.fn((pitch, _vel, time) => order.push(`ON:${pitch}@${time}`)),
      releaseNote: vi.fn((pitch, time) => order.push(`OFF:${pitch}@${time}`))
    };
    const mockEngine = {
      audioContext: { currentTime: 9.95 },
      instruments: new Map([['piano-1', mockInst]])
    };
    const scheduler = new SchedulerService(mockEngine);

    // Deliberately insert NOTE_ON BEFORE NOTE_OFF at identical timestamp 10.0
    scheduler.scheduledEvents.set('ev-on', {
      id: 'ev-on',
      type: ScheduledEventType.NOTE_ON,
      time: 10.0,
      data: { instrumentId: 'piano-1', note: { id: 'n2', pitch: 59, velocity: 90 } },
      executed: false,
      cancelled: false
    });
    scheduler.scheduledEvents.set('ev-off', {
      id: 'ev-off',
      type: ScheduledEventType.NOTE_OFF,
      time: 10.0,
      data: { instrumentId: 'piano-1', noteId: 'n1', pitch: 59 },
      executed: false,
      cancelled: false
    });

    scheduler._tick();
    expect(order).toEqual(['OFF:59@10', 'ON:59@10']);
  });
});

describe('Phase 6: Live Seek, Stuck Notes, Mid-Clip Audio & Transport Guards', () => {
  it('SchedulerService.cancelAll() releases sustained notes > 1s old immediately at currentTime (even after _cleanup GC)', () => {
    const released = [];
    const mockInst = {
      triggerNote: vi.fn(),
      releaseNote: vi.fn((pitch, time) => released.push({ pitch, time }))
    };
    const mockCtx = { currentTime: 1.0 };
    const scheduler = new SchedulerService({
      audioContext: mockCtx,
      instruments: new Map([['choir-1', mockInst]])
    });

    // Schedule a 6-second sustained choir note starting at t=1.0 (NOTE_OFF at t=7.0)
    scheduler.scheduleNote('choir-1', { id: 'choir-n1', pitch: 60, velocity: 0.8 }, 1.0, 6.0);
    scheduler._tick(); // Executes NOTE_ON at t=1.0
    expect(mockInst.triggerNote).toHaveBeenCalledTimes(1);

    // Advance 2.5 seconds -> _tick() runs _cleanup(2.5), deleting the executed NOTE_ON event!
    mockCtx.currentTime = 3.5;
    scheduler._tick();
    expect(scheduler.scheduledEvents.size).toBe(1); // Only the future NOTE_OFF @ 7.0 remains

    // Seek to Act 3 at t=3.5 -> cancelAll MUST release pitch 60 at t=3.5 (NOT t=7.0 and NOT silently dropped!)
    scheduler.cancelAll(true, true);
    expect(released).toEqual([{ pitch: 60, time: 3.5 }]);
    expect(scheduler.activeNotes.size).toBe(0);
  });

  it('ContinuousScheduler triggers mid-clip Audio Clip on start/seek (isInitialWindow preserved before mutation)', () => {
    const ctx = createMockAudioContext();
    const dest = ctx.createGain();
    const audioBuf = ctx.createBuffer(2, 44100 * 30, 44100);
    const clip = {
      id: 'audio-act-1',
      type: 'audio',
      trackId: 'track-1',
      startTime: 0,
      duration: 32, // Beats 0..32 (Steps 0..128)
      audioBuffer: audioBuf,
      sampleOffset: 0,
      gain: 0,
      muted: false
    };

    const transport = {
      isPlaying: true,
      bpm: 120,
      ppq: 96,
      ticksPerStep: 24,
      loop: true,
      loopStartTick: 0,
      loopEndTick: 768 * 24,
      loopEpoch: 0,
      currentTick: 64 * 24, // Mid-clip: Beat 16 (Step 64)
      audioContext: ctx,
      getExactCurrentTick: () => 64 * 24,
      tickToAudioTime: () => ctx.currentTime + 0.015
    };
    const mockEngine = { audioContext: ctx, masterGain: dest, instruments: new Map(), mixerInserts: new Map() };
    const schedulerService = new SchedulerService(mockEngine);
    const cs = new ContinuousScheduler(transport, { patterns: {} }, ctx, mockEngine, schedulerService);
    cs._getPlaybackMode = () => 'song';
    cs._getArrangementState = () => ({
      arrangementClips: [clip],
      arrangementTracks: [{ id: 'track-1', muted: false, solo: false }],
      patterns: {}
    });

    const spy = vi.spyOn(cs.audioClipScheduler, 'scheduleAudioClipAtTime');
    cs.isRunning = true;
    cs.lastScheduledTick = -1; // Initial / post-seek state
    cs.tick();

    expect(spy).toHaveBeenCalledTimes(1);
    const [calledClip, scheduledTime, offsetSec, remainingSec] = spy.mock.calls[0];
    expect(calledClip.id).toBe('audio-act-1');
    expect(scheduledTime).toBeCloseTo(ctx.currentTime + 0.015, 4);
    expect(offsetSec).toBeCloseTo(8.0, 2); // Beat 16 @ 120 BPM = 8.0s
    expect(remainingSec).toBeCloseTo(8.0, 2); // 16 beats left @ 120 BPM = 8.0s
  });

  it('PlaybackService.jumpToStep() during playback stops voices, flushes FX, fades masterGain once for rapid scrubs, and anchors where the last one leads', async () => {
    const ctx = createMockAudioContext();
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.8;
    const insert = new MixerInsert(ctx, 'track-5', 'Haunted Choir');
    const postMessage = vi.fn();
    insert.addEffect('fx-rev', { connect: vi.fn(), disconnect: vi.fn(), port: { postMessage } }, { decay: 4.8, wet: 0.48 }, false, 'ModernReverb');

    const instStopAll = vi.fn();
    const setPosition = vi.fn();
    const onSeek = vi.fn();
    const audioStopAll = vi.fn();
    const cancelAll = vi.fn();

    const mockEngine = {
      isInitialized: true,
      audioContext: ctx,
      masterGain,
      transport: {
        isPlaying: true,
        isPaused: false,
        currentTick: 384 * 24,
        setPosition,
        getCurrentStep: () => 384,
        formatPosition: () => '17:1:1'
      },
      instruments: new Map([['choir-1', { stopAll: instStopAll }]]),
      mixerInserts: new Map([['track-5', insert]])
    };

    const service = new PlaybackService(mockEngine);
    service.schedulerService = { cancelAll };
    service.schedulerAdapter = {
      useContinuousScheduler: true,
      onSeek,
      continuousScheduler: { audioClipScheduler: { stopAll: audioStopAll } }
    };

    // Rapid double scrub: simulates dragging ruler while playing
    vi.useFakeTimers();
    service.jumpToStep(256);
    expect(instStopAll).not.toHaveBeenCalled();
    // The master is on its way down when the second one comes
    masterGain.gain.value = 0.0001;
    ctx.currentTime = 1.005;
    const landed = service.jumpToStep(128);
    ctx.currentTime = 1.05;
    vi.advanceTimersByTime(50);
    await landed;
    vi.useRealTimers();

    expect(cancelAll).toHaveBeenCalledWith(true, true);
    expect(audioStopAll).toHaveBeenCalledTimes(1);
    expect(instStopAll).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'reset' });
    // The playhead follows at once; the time it goes on is known when everything is cleared
    expect(setPosition.mock.calls.map(([step]) => step)).toEqual([256, 128, 128]);
    expect(setPosition.mock.lastCall[1]).toBeCloseTo(1.068, 4);
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(128, 'jumpToStep');
    // Saved masterGain MUST remain original 0.8 (never latched to dipped 0.0001!)
    const rampCalls = masterGain.gain.linearRampToValueAtTime.mock.calls;
    expect(rampCalls[rampCalls.length - 1][0]).toBeCloseTo(0.8, 4);
  });

  it('PlaybackFacade.reschedule("active-pattern-change") ignores Song mode and cleanly seeks in Pattern mode', () => {
    const ctx = createMockAudioContext();
    const mockEngine = {
      isInitialized: true,
      audioContext: ctx,
      masterGain: ctx.createGain(),
      transport: {
        isPlaying: true,
        isPaused: false,
        currentTick: 256 * 24,
        setPosition: vi.fn(),
        getCurrentStep: () => 256,
        setLoopPoints: vi.fn(),
        formatPosition: () => '17:1:1'
      },
      instruments: new Map(),
      mixerInserts: new Map()
    };

    const facade = new PlaybackFacade(mockEngine);
    const jumpSpy = vi.spyOn(facade._playbackService, 'jumpToStep');

    // In Song mode: active-pattern-change must be a complete no-op
    facade._playbackService.playbackMode = 'song';
    facade.reschedule('active-pattern-change');
    expect(jumpSpy).not.toHaveBeenCalled();

    // In Pattern mode: active-pattern-change delegates to clean jumpToStep()
    facade._playbackService.playbackMode = 'pattern';
    facade._playbackService.loopSettings = { start: 0, end: 64, length: 64, enabled: true, auto: false };
    facade.reschedule('active-pattern-change');
    expect(jumpSpy).toHaveBeenCalledWith(0); // Clamped from 256 to pattern loopStart 0
  });

  it('AudioClipScheduler.stopAll() fades clip gain over 5ms before stopping BufferSource', () => {
    const ctx = createMockAudioContext();
    const sched = new AudioClipScheduler({ audioContext: ctx }, { audioContext: ctx });
    const gainNode = ctx.createGain();
    const source = ctx.createBufferSource();
    source._clipGainNode = gainNode;
    sched.activeAudioSources.push(source);

    sched.stopAll();
    expect(gainNode.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.0001, ctx.currentTime + 0.005);
    expect(source.stop).toHaveBeenCalledTimes(1);
    expect(source.stop.mock.calls[0][0]).toBeCloseTo(ctx.currentTime + 0.006, 5);
    expect(sched.activeAudioSources.length).toBe(0);
  });

  it('NativeTransportSystem.setLoopPoints() does not teleport playhead when loop is disabled and setPosition honors startAnchor', () => {
    const ctx = createMockAudioContext();
    const transport = new NativeTransportSystem(ctx);
    transport.setLoopEnabled(false);
    transport.setPosition(400);
    transport.setLoopPoints(0, 64);
    expect(transport.getCurrentStep()).toBe(400);

    transport.isPlaying = true;
    transport.setPosition(256, 1.015);
    expect(transport._playbackStartTime).toBeCloseTo(1.015, 4);
    expect(transport._playbackStartTick).toBe(256 * transport.ticksPerStep);
  });
});
