import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { idleDetector } from '@/lib/utils/IdleDetector';
import { NativeTransportSystem } from '@/lib/core/NativeTransportSystem';
import { TempoMap } from '@/lib/automation/tempoMap';
import { TransportController } from '@/lib/core/TransportController';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useSessions } from '@/features/sessions/useSessions';
import { startRoomAudio, useRoomAudio } from '@/features/sessions/useRoomAudio';
import { driftMs, outputDelayMs, projectedStep, validClock } from '@/features/sessions/roomAudioClock';
import { watchTransfer } from '@/features/sessions/autoPass';

const session = { id: 'room', pilotId: 'pilot', epoch: 3, seq: 4 };
const packet = (n, changes) => ({
  n, epoch: 3, seq: 4, step: 8, bpm: 120, patternId: 'a', loop: { start: 0, end: 32 },
  mode: 'pattern', state: 'playing', ...changes,
});

describe('Sessions · room clock', () => {
  it('maps a scheduled first step to the device clock and rejects stale timestamps', () => {
    const ctx = { state: 'running', currentTime: 5, baseLatency: 0.02, outputLatency: 0.08,
      getOutputTimestamp: () => ({ contextTime: 4.9, performanceTime: 990 }) };
    const controller = { audioEngine: { audioContext: ctx }, isPlaying: true,
      transport: { getExactCurrentTick: () => 0, tickToAudioTime: () => 5.02 } };
    expect(outputDelayMs(controller, 1000)).toBeCloseTo(110);
    expect(outputDelayMs(controller, 1900)).toBeUndefined();
    ctx.getOutputTimestamp = () => ({ contextTime: 0, performanceTime: 0 });
    expect(outputDelayMs(controller, 100)).toBeUndefined();
    expect(validClock(packet(1, { outputDelayMs: -1 }))).toBe(false);
    expect(validClock(packet(1, { outputDelayMs: 1001 }))).toBe(false);
    expect(validClock(packet(1, { outputDelayMs: NaN }))).toBe(false);
  });

  it('allows a lead-in, and measures through a loop seam in both directions', () => {
    const data = packet(1, { loop: { start: 16, end: 32 } });
    expect(projectedStep(data, 250)).toBe(10);
    expect(projectedStep(data, 7250)).toBe(18);
    expect(driftMs(31.98, 16.02, data)).toBeCloseTo(5);
    expect(driftMs(16.02, 31.98, data)).toBeCloseTo(5);
    expect(driftMs(0, 16, data)).toBe(2000);
  });

  it('integrates tempo automation over as many rounds as elapsed during a project reload', () => {
    const tempo = new TempoMap(120, [{ beat: 1, bpm: 60 }]);
    const data = packet(1, { step: 2, loop: { start: 0, end: 8 } });
    expect(projectedStep(data, 750, tempo)).toBeCloseTo(6);
    expect(projectedStep(data, 3750, tempo)).toBeCloseTo(6);
    expect(driftMs(2, 6, data, tempo)).toBeCloseTo(750);
    expect(projectedStep({ ...data, state: 'paused' }, 750, tempo)).toBe(2);
    expect(projectedStep({ ...data, loop: null }, 3750, tempo)).toBeCloseTo(18);
  });

  it('agrees with NativeTransportSystem at fractional steps before and after tempo-changing loops', () => {
    const ctx = { currentTime: 1, sampleRate: 48000, state: 'running' };
    const native = new NativeTransportSystem(ctx);
    const data = packet(1, { step: 6, loop: { start: 4, end: 12 } });
    try {
      native.setBPM(data.bpm);
      native.setTempoMap(new TempoMap(120, [{ beat: 2, bpm: 60 }]));
      native.setLoopPoints(4, 12);
      native.setPosition(6);
      native.start(1);
      for (const ms of [0, 17, 250, 1000, 1340, 4873, 11011]) {
        ctx.currentTime = 1 + ms / 1000;
        expect(projectedStep(data, ms, native.tempoMap)).toBeCloseTo(native.getCurrentStep(), 5);
      }
    } finally { native.dispose(); }
  });

  it.each([{ n: Infinity }, { step: -1 }, { bpm: 1000 }, { mode: 'other' }, { state: 'record' },
    { patternId: '' }, { loop: {} }, { loop: { start: 4, end: 4.01 } }])('rejects %j', change => {
    expect(validClock(packet(9, change))).toBe(false);
  });
});

function makeEngine() {
  const transport = {
    isPlaying: false, isPaused: false, step: 0,
    on: vi.fn(), off: vi.fn(), getCurrentStep: () => transport.step, getVisualPosition: () => transport.step,
    setLoopEnabled: value => { transport.loop = value; },
    setLoopPoints: (start, end) => { transport.loopStartTick = start; transport.loopEndTick = end; },
    ticksToSteps: n => n,
    setBPM: value => { transport.bpm = value; },
    setPosition: step => { transport.step = step; },
  };
  const playbackFacade = {
    play: vi.fn(async step => { Object.assign(transport, { isPlaying: true, isPaused: false, step }); }),
    pause: vi.fn(() => { Object.assign(transport, { isPlaying: false, isPaused: true }); }),
    stop: vi.fn(async () => { Object.assign(transport, { isPlaying: false, isPaused: false, step: 0 }); }),
    jumpToStep: vi.fn(step => { transport.step = step; }),
    setPlaybackMode: vi.fn(),
  };
  return { transport, playbackFacade, audioContext: { state: 'running', currentTime: 0 } };
}

describe('Sessions · local TransportController', () => {
  let c, engine, clock, send, stopMirroring;
  const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const flags = data => useSessions.setState(data);
  const room = changes => flags({ session: { ...session, ...changes } });
  const open = (userId = 'guest') => {
    clock = startRoomAudio({ roomId: 'room', userId, send });
    return clock;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    engine = makeEngine();
    c = new TransportController().initialize(engine);
    usePlaybackStore.setState({ _controller: c, _isInitialized: true });
    stopMirroring = c.subscribe(s => usePlaybackStore.setState({
      isPlaying: s.isPlaying, playbackState: s.isPlaying ? 'playing' : s.isPaused ? 'paused' : 'stopped',
    }));
    send = vi.fn();
    useArrangementStore.setState({ activePatternId: 'a', patterns: { a: { id: 'a' }, b: { id: 'b' } } });
    flags({ session, ready: true, connected: true, blocked: false });
  });
  afterEach(() => {
    clock?.close();
    stopMirroring();
    c.dispose();
    for (const store of [useSessions, usePlaybackStore, useArrangementStore]) store.setState(store.getInitialState(), true);
    vi.useRealTimers();
  });

  it('sends the high precision motor position, limits seek bursts, and publishes play transitions immediately', async () => {
    open('pilot');
    expect(send.mock.lastCall[0]).toMatchObject({ state: 'stopped', step: 0, patternId: 'a' });
    for (let i = 1; i < 51; i++) c.jumpToStep(i);
    expect(send).toHaveBeenCalledOnce();
    await wait(135);
    expect(send.mock.lastCall[0].step).toBe(50);
    await c.play(1.125);
    expect(send.mock.lastCall[0]).toMatchObject({ state: 'playing', step: 1.125 });
    engine.transport.step = 9.375;
    await wait(1200);
    expect(send.mock.lastCall[0].step).toBe(9.375);
    await c.pause();
    expect(send.mock.lastCall[0].state).toBe('paused');
    await c.stop();
    expect(send.mock.lastCall[0]).toMatchObject({ state: 'stopped', step: 1.125 });
    const numbers = send.mock.calls.map(([frame]) => frame.n);
    expect(numbers.every((v, i) => i === 0 || v > numbers[i - 1])).toBe(true);
    flags({ blocked: true });
    await c.play(10);
    expect(send.mock.lastCall[0].state).toBe('stopped');
    flags({ blocked: false });
    expect(send.mock.lastCall[0].state).toBe('playing');
  });

  it('applies play, pause, live and stopped seeks without feeding local controller events back', async () => {
    const { receive } = open();
    receive(packet(1, { patternId: 'b', bpm: 90 }), 250);
    await wait();
    expect(c.getCurrentStep()).toBeCloseTo(9.5);
    expect(c.bpm).toBe(90);
    expect(c.loopEnd).toBe(32);
    expect(useArrangementStore.getState().activePatternId).toBe('b');
    receive(packet(2, { state: 'paused', step: 12.5, loop: null }), 1000);
    await wait();
    expect(c.isPaused).toBe(true);
    expect(c.loopEnabled).toBe(false);
    expect(c.getCurrentStep()).toBe(12.5);
    receive(packet(3, { step: 31 }), 500);
    await wait();
    expect(c.getCurrentStep()).toBe(3);
    receive(packet(4, { step: 20 }));
    await wait();
    expect(c.getCurrentStep()).toBe(20);
    receive(packet(5, { state: 'stopped', step: 5 }));
    await wait();
    expect(c.isPlaying || c.isPaused).toBe(false);
    expect(c.getCurrentStep()).toBe(5);
    expect(useRoomAudio.getState().status).toBe('idle');
    expect(send).not.toHaveBeenCalled();
  });

  it('waits for exactly the requested draft, then advances through load time and network delay', async () => {
    flags({ ready: false, blocked: true });
    const { receive } = open();
    receive(packet(2, { seq: 5, mode: 'song' }), 125);
    await wait(500);
    flags({ ready: true, blocked: false });
    expect(c.isPlaying).toBe(false);
    room({ seq: 5 });
    await wait();
    expect(engine.playbackFacade.setPlaybackMode).toHaveBeenCalledWith('song');
    expect(c.getCurrentStep()).toBeCloseTo(13);
    receive(packet(3, { seq: 4, step: 17 }));
    receive(packet(1, { seq: 5, step: 11 }));
    receive(packet(4, { seq: 5, epoch: 2 }));
    await wait();
    expect(c.getCurrentStep()).toBeCloseTo(13);
    flags({ blocked: true });
    await c.stop();
    receive(packet(5, { seq: 5, mode: 'song', step: 15 }));
    await wait(500);
    expect(c.isPlaying).toBe(false);
    flags({ blocked: false });
    await wait();
    expect(c.getCurrentStep()).toBeCloseTo(19);
    expect(send).not.toHaveBeenCalled();
  });

  it('avoids re-triggering on loop seams and jitter but corrects sustained drift', async () => {
    const { receive } = open();
    receive(packet(1, { step: 31.96 }));
    await wait();
    receive(packet(2, { step: 0.04 }));
    await wait();
    expect(engine.playbackFacade.jumpToStep).not.toHaveBeenCalled();
    receive(packet(3, { step: 0.5 }));
    await wait();
    expect(engine.playbackFacade.jumpToStep).not.toHaveBeenCalled();
    receive(packet(4, { step: 0.5 }));
    await wait();
    expect(engine.playbackFacade.jumpToStep).toHaveBeenCalledExactlyOnceWith(0.5);
    expect(engine.playbackFacade.play).toHaveBeenCalledOnce();
  });

  it('keeps listening through role and roster changes without republishing or restarting', async () => {
    const owner = { id: 'pilot', role: 'owner' };
    const listener = { id: 'guest', role: 'listener' };
    room({ members: [owner, listener] });
    const { receive } = open();
    receive(packet(1));
    await wait();
    room({ members: [owner, listener, { id: 'other', role: 'editor' }], rosterVersion: 2 });
    room({ members: [owner, { ...listener, role: 'editor' }], rosterVersion: 3 });
    room({ members: [owner, listener], rosterVersion: 4 });
    await wait(1200);
    expect(c.isPlaying).toBe(true);
    expect(engine.playbackFacade.play).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('retains a moving playhead across both handoffs and ignores the old pilot', async () => {
    const { receive } = open();
    receive(packet(1));
    await wait();
    flags({ blocked: true });
    engine.transport.step = 10;
    room({ pilotId: 'guest', epoch: 4 });
    expect(send).not.toHaveBeenCalled();
    flags({ blocked: false });
    expect(send.mock.lastCall[0]).toMatchObject({ epoch: 4, state: 'playing', step: 10 });
    room({ pilotId: 'pilot', epoch: 5 });
    receive(packet(8, { epoch: 4, state: 'stopped' }));
    receive(packet(1, { epoch: 5, step: 10.05 }));
    await wait(1500);
    expect(c.isPlaying).toBe(true);
    expect(engine.playbackFacade.play).toHaveBeenCalledOnce();
    expect(engine.playbackFacade.jumpToStep).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
  });

  it('projects a shared play command to the local output time, including pre-roll only on start', async () => {
    await wait(1000);
    engine.audioContext.currentTime = 2;
    engine.audioContext.getOutputTimestamp = () => ({ contextTime: 1.96, performanceTime: performance.now() });
    engine.playbackService = { getStartDelay: vi.fn(() => 0.020) };
    const { receive } = open();
    receive(packet(1, { outputDelayMs: 90 }), 130);
    await wait();
    // 130 ms in flight, 40 ms local queue, 20 ms pre-roll, 90 ms pilot queue.
    expect(engine.playbackFacade.play.mock.calls[0][0]).toBeCloseTo(8.8);
    receive(packet(2, { outputDelayMs: 90 }), 150);
    await wait();
    expect(engine.playbackService.getStartDelay).toHaveBeenCalledOnce();
    expect(engine.playbackFacade.jumpToStep).not.toHaveBeenCalled();
  });

  it('waits for a slower pilot output and cancels an obsolete pending start', async () => {
    await wait(1000);
    engine.audioContext.currentTime = 5;
    engine.audioContext.getOutputTimestamp = () => ({ contextTime: 4.98, performanceTime: performance.now() });
    const { receive } = open();
    receive(packet(1, { outputDelayMs: 120 }));
    await wait(50);
    expect(c.isPlaying).toBe(false);
    receive(packet(2, { state: 'stopped' }));
    await wait(200);
    expect(engine.playbackFacade.play).not.toHaveBeenCalled();
    receive(packet(3, { outputDelayMs: 120 }));
    await wait(110);
    expect(c.isPlaying).toBe(true);
    expect(c.getCurrentStep()).toBeCloseTo(8, 1);
  });

  it('wakes an idle listener on shared play and ignores a delayed wake after mute', async () => {
    const ctx = engine.audioContext;
    const events = new EventTarget();
    ctx.addEventListener = events.addEventListener.bind(events);
    ctx.removeEventListener = events.removeEventListener.bind(events);
    const { receive } = open();
    const wake = vi.spyOn(idleDetector, 'markActive').mockImplementation(() => { idleDetector.isIdle = false; });
    const wasIdle = idleDetector.isIdle;
    try {
      idleDetector.isIdle = true;
      ctx.state = 'suspended';
      receive(packet(1));
      await wait();
      expect(wake).toHaveBeenCalledOnce();
      expect(c.isPlaying).toBe(false);
      ctx.state = 'running';
      events.dispatchEvent(new Event('statechange'));
      await wait();
      expect(c.isPlaying).toBe(true);

      receive(packet(2, { state: 'stopped' }));
      await wait();
      ctx.state = 'suspended';
      idleDetector.isIdle = true;
      receive(packet(3));
      await wait();
      useRoomAudio.getState().setListening(false);
      ctx.state = 'running';
      events.dispatchEvent(new Event('statechange'));
      await wait();
      expect(c.isPlaying).toBe(false);
    } finally {
      idleDetector.isIdle = wasIdle;
      wake.mockRestore();
    }
  });

  it('keeps listening local, unlocks browser audio on a gesture and catches up when re-enabled', async () => {
    const ctx = engine.audioContext;
    ctx.state = 'suspended';
    ctx.resume = vi.fn(async () => { ctx.state = 'running'; });
    const { receive } = open();
    receive(packet(1));
    await wait(250);
    expect(useRoomAudio.getState().status).toBe('blocked');
    expect(ctx.resume).not.toHaveBeenCalled();
    useRoomAudio.getState().setListening(true);
    expect(ctx.resume).toHaveBeenCalledOnce();
    await wait();
    expect(c.getCurrentStep()).toBe(10);
    useRoomAudio.getState().setListening(false);
    await wait();
    expect(c.isPaused).toBe(true);
    receive(packet(2, { step: 18 }));
    await wait(250);
    expect(c.isPlaying).toBe(false);
    useRoomAudio.getState().setListening(true);
    await wait();
    expect(c.getCurrentStep()).toBe(20);
    expect(send).not.toHaveBeenCalled();
  });

  it('accepts only a validated pattern and never sounds a note for a late paused join', async () => {
    const { receive } = open();
    receive(packet(1, { patternId: 'constructor' }));
    await wait();
    expect(c.isPlaying).toBe(false);
    receive(packet(2, { state: 'paused', step: 14 }), 1400);
    await wait();
    expect(engine.playbackFacade.play).not.toHaveBeenCalled();
    expect(c.getCurrentStep()).toBe(14);
    expect(useRoomAudio.getState().status).toBe('paused');
    clock.close();
    receive(packet(3));
    await wait(1500);
    expect(engine.playbackFacade.play).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('never grants a stale play after a newer stop has arrived during a mode switch', async () => {
    const { receive } = open();
    await c.play(3);
    receive(packet(1, { mode: 'song' }));
    receive(packet(2, { mode: 'song', state: 'stopped', step: 9 }));
    await wait(20);
    expect(engine.playbackFacade.play).toHaveBeenCalledOnce();
    expect(c.getCurrentStep()).toBe(9);
    expect(c.isPlaying).toBe(false);
  });

  it('cancels an instrument warm-up immediately when the pilot hits Stop', async () => {
    let done;
    engine.playbackFacade.play.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    const { receive } = open();
    receive(packet(1));
    expect(engine.playbackFacade.play).toHaveBeenCalledOnce();
    receive(packet(2, { state: 'stopped', step: 3 }));
    expect(engine.playbackFacade.stop).toHaveBeenCalledOnce();
    done();
    await wait();
    expect(c.isPlaying).toBe(false);
    expect(c.getCurrentStep()).toBe(3);
  });

  it('pauses stale playback even while disconnected, then rejoins on a newer position', async () => {
    const { receive } = open();
    receive(packet(1), 500);
    await wait(7499);
    expect(c.isPlaying).toBe(true);
    flags({ connected: false });
    await wait(1);
    expect(c.isPaused).toBe(true);
    expect(useRoomAudio.getState().status).toBe('syncing');
    flags({ connected: true });
    receive(packet(1), 1);
    await wait();
    expect(c.isPlaying).toBe(false);
    receive(packet(2, { step: 14 }), 250);
    await wait();
    expect(c.isPlaying).toBe(true);
    expect(c.getCurrentStep()).toBe(16);
    expect(useRoomAudio.getState().status).toBe('playing');
  });

  it('never starts a stale playing packet on join, unmute or draft completion', async () => {
    const { receive } = open();
    receive(packet(1), 8010);
    await wait();
    expect(useRoomAudio.getState().status).toBe('syncing');
    useRoomAudio.getState().setListening(false);
    useRoomAudio.getState().setListening(true);
    flags({ blocked: true });
    receive(packet(2), 7600);
    await wait(450);
    flags({ blocked: false });
    await wait();
    expect(engine.playbackFacade.play).not.toHaveBeenCalled();
    receive(packet(3, { state: 'stopped', step: 5 }), 14000);
    await wait();
    expect(c.getCurrentStep()).toBe(5);
    expect(useRoomAudio.getState().status).toBe('idle');
  });

  it('renews the deadline on heartbeats and leaves the promoted pilot playing', async () => {
    const { receive } = open();
    for (let i = 1; i <= 11; i++) {
      receive(packet(i), 70);
      await wait(1200);
      expect(c.isPlaying).toBe(true);
    }
    room({ pilotId: 'guest', epoch: 4 });
    await wait(10000);
    expect(c.isPlaying).toBe(true);
    expect(engine.playbackFacade.pause).not.toHaveBeenCalled();
    room({ epoch: 5 });
    await wait(8000);
    expect(c.isPaused).toBe(true);
  });

  it('never holds up a pending pass for a chat keystroke', async () => {
    room({ freeControl: true });
    const pass = vi.fn();
    const stop = watchTransfer(useSessions, 'pilot', 'room', pass);
    const box = document.createElement('textarea');
    box.dataset.sessionChat = '';
    document.body.append(box);
    try {
      box.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 's' }));
      box.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      room({ freeControl: true, requestedBy: 'guest' });
      await wait(50);
      expect(pass).toHaveBeenCalledOnce();
    } finally { stop(); box.remove(); }
  });
});
