import { afterEach, expect, it, vi } from 'vitest';
import * as core from '@/lib/core/index.js';
import { NativeAudioEngine, NativeSynthInstrument, NativeEffect, PatternData, PlaybackManager } from '@/lib/core/NativeAudioEngine.js';
import { NativeAudioEngineFacade } from '@/lib/core/NativeAudioEngineFacade.js';
import { PlaybackFacade } from '@/lib/core/PlaybackFacade.js';
import EventBus from '@/lib/core/EventBus';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useArrangementWorkspaceStore } from '@/store/useArrangementWorkspaceStore';

const owned = [];
function makeEngine() {
  const engine = core.createAudioEngine();
  owned.push(engine);
  engine.audioContext = { sampleRate: 48000, currentTime: 0, close: vi.fn() };
  engine.transport = new core.NativeTransportSystem(engine.audioContext);
  return engine;
}
afterEach(() => {
  for (const engine of owned.splice(0)) engine.dispose();
  vi.restoreAllMocks();
});

it('resolves both legacy module paths to the same engine and keeps the public helpers', () => {
  expect(NativeAudioEngine).toBe(NativeAudioEngineFacade);
  expect(core.NativeAudioEngine).toBe(NativeAudioEngineFacade);
  expect(core.NativeAudioEngineFacade).toBe(NativeAudioEngineFacade);
  expect(core.PlaybackManager).toBe(PlaybackManager);
  expect(core.EventBus).toBe(EventBus);
  expect(new PatternData('p','pattern').length).toBe(16);
  expect(new NativeEffect('id','test',{}).id).toBe('id');
  expect(new NativeSynthInstrument({ id: 'synth' }).id).toBe('synth');
});

it.each([true, false])('uses one pair of services and releases every event handler (early read %s)', early => {
  const listeners = () => Object.entries(EventBus.events).filter(([, items]) => items.length)
    .map(([name, items]) => [name, items.length]);
  const before = listeners();
  const engine = makeEngine();
  const service = early ? engine.playbackService : null;
  const scheduler = early ? engine.schedulerService : null;
  const playback = engine.playbackFacade = new PlaybackFacade(engine);
  expect(engine.playbackManager).toBe(playback);
  expect(engine.playbackService).toBe(playback.getPlaybackService());
  expect(engine.schedulerService).toBe(playback.getSchedulerService());
  if (early) {
    expect(engine.playbackService).toBe(service);
    expect(engine.schedulerService).toBe(scheduler);
  }
  expect(engine.playbackService.schedulerAdapter.continuousScheduler.schedulerService).toBe(engine.schedulerService);
  engine.playbackService.playbackMode = 'song';
  expect(playback.getCurrentMode()).toBe('song');
  engine.transport.setPosition(23);
  expect(playback.currentPosition).toBeCloseTo(23);
  expect(playback.getPlaybackStatus().playbackMode).toBe('song');
  const dirty = vi.spyOn(engine.playbackService.schedulerAdapter.continuousScheduler,'markDirty');
  EventBus.emit('arrangement:changed', {});
  expect(dirty).toHaveBeenCalledExactlyOnceWith('__song__');
  owned.pop().dispose();
  EventBus.emit('arrangement:changed', {});
  expect(dirty).toHaveBeenCalledTimes(1);
  expect(listeners()).toEqual(before);
  expect(window.schedulerDiag).toBeUndefined();
});

it('routes arrangement edits through one song refresh, leaving Pattern mode alone', () => {
  const previous = AudioEngineGlobal.get();
  const engine = makeEngine();
  const playback = engine.playbackFacade = new PlaybackFacade(engine);
  const refresh = vi.spyOn(playback, 'reschedule').mockImplementation(() => {});
  const clear = vi.spyOn(playback, 'clearSchedule').mockImplementation(() => {});
  const notify = useArrangementWorkspaceStore.getState()._notifyPlaybackScheduleChange;
  try {
    AudioEngineGlobal.set(engine);
    notify('clip-added');
    expect(clear).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    engine.playbackService.playbackMode = 'song';
    notify('clip-updated');
    expect(clear).toHaveBeenCalledTimes(1);
    engine.transport.isPlaying = true;
    notify('clip-deleted');
    expect(refresh).toHaveBeenCalledExactlyOnceWith('clip-deleted');
    expect(clear).toHaveBeenCalledTimes(1);
  } finally {
    engine.transport.isPlaying = false;
    AudioEngineGlobal.set(previous);
  }
});

it('delegates tempo, pattern and FX-output changes to the active engine', () => {
  const engine = makeEngine();
  const playback = engine.playbackFacade = new PlaybackFacade(engine);
  const refresh = vi.spyOn(playback, 'reschedule');
  engine.transportService.setBPM(98);
  expect(engine.transportService.getBPM()).toBe(98);
  engine.transportService.setActivePattern('p');
  expect(engine.playbackService.activePatternId).toBe('p');
  expect(refresh).not.toHaveBeenCalled();
  engine.transport.isPlaying = true;
  try {
    engine.setActivePattern('p', { reschedule: false });
    expect(refresh).not.toHaveBeenCalled();
    refresh.mockImplementation(() => {});
    engine.setActivePattern('p2');
    engine.playbackService.playbackMode = 'song';
    engine.setActivePattern('p3');
    expect(refresh).toHaveBeenCalledExactlyOnceWith('active-pattern-change');
  } finally {
    engine.transport.isPlaying = false;
  }
  const route = vi.spyOn(engine.mixerService, 'routeInstrumentToInsert').mockReturnValue(true);
  expect(engine.reconnectInstrumentToTrack('snare', 'drums')).toBe(true);
  expect(route).toHaveBeenCalledExactlyOnceWith('snare', 'drums');
});

it('keeps the legacy synth helper connected to its configured gain', async () => {
  const gain = { gain: { value: 0 } };
  const node = { connect: vi.fn(), parameters: new Map() };
  const synth = new NativeSynthInstrument({ id: 's', synthParams: {} },
    { createWorkletNode: async () => ({ node }) }, { createGain: () => gain });
  await synth.initialize();
  expect(node.connect).toHaveBeenCalledWith(gain);
  expect(gain.gain.value).toBeGreaterThan(0);
});

it('releases lazy services when boot stops before an audio context exists', () => {
  const engine = core.createAudioEngine();
  const before = EventBus.events.NOTE_ADDED?.length ?? 0;
  expect(engine.playbackService).toBeDefined();
  expect(EventBus.events.NOTE_ADDED.length).toBe(before + 1);
  engine.dispose();
  expect(EventBus.events.NOTE_ADDED.length).toBe(before);
});
