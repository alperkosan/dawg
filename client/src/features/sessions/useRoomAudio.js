import { create } from 'zustand';
import { idleDetector } from '@/lib/utils/IdleDetector';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useSessions } from './useSessions';
import { isSessionPilot } from './sessionRoles';
import { driftMs, outputDelayMs, projectedStep, validClock } from './roomAudioClock';

const playback = () => usePlaybackStore.getState();
const arrangement = () => useArrangementStore.getState();
const room = () => useSessions.getState();
const stateOf = c => c.isPlaying ? 'playing' : c.isPaused ? 'paused' : 'stopped';
const statusOf = state => state === 'stopped' ? 'idle' : state;
const MAX_SILENCE_MS = 8000;
const stale = frame => frame.packet.state === 'playing' && performance.now() - frame.at >= MAX_SILENCE_MS;
let changeListening;

export const useRoomAudio = create(set => ({
  listening: true,
  status: 'idle',
  setListening(value) {
    set({ listening: !!value });
    // Keep AudioContext.resume() on the user gesture, even when the toggle was already on.
    changeListening?.(!!value);
  },
}));

function matchSettings(c, packet) {
  if (c.bpm !== packet.bpm) c.setBPM(packet.bpm);
  const loop = packet.loop;
  if (loop && (c.loopStart !== loop.start || c.loopEnd !== loop.end)) c.setLoopRange(loop.start, loop.end);
  if (c.loopEnabled !== !!loop) c.setLoopEnabled(!!loop);
}

export function startRoomAudio({ roomId, userId, send }) {
  let closed = false, applying = false, pending = false;
  let latest, lastSent, unsubscribeController, throttle, starting, expiry, delayedStart;
  let lastAt = -Infinity, n = 0, moderateDrift = false;
  const session = () => room().session;
  const here = () => !closed && session()?.id === roomId;
  const ready = () => here() && room().ready && room().connected && !room().blocked;
  const pilot = () => isSessionPilot(session(), userId);
  const listening = () => useRoomAudio.getState().listening;
  const status = value => {
    if (!closed && useRoomAudio.getState().status !== value) useRoomAudio.setState({ status: value });
  };

  // The controller has the audio clock. Store ticks are just a 10 Hz UI mirror.
  function publish() {
    const c = playback()._controller;
    if (!ready() || !pilot() || !c || applying) return;
    const { epoch, seq } = session();
    const state = stateOf(c);
    const now = performance.now();
    const wait = 135 - (now - lastAt);
    if (wait > 0 && lastSent?.epoch === epoch && lastSent.seq === seq && lastSent.state === state) {
      throttle ??= setTimeout(() => { throttle = null; publish(); }, wait);
      return;
    }
    clearTimeout(throttle);
    throttle = null;
    n = Math.max(n + 1, Date.now() * 100);
    const packet = {
      epoch, seq, n, state, step: c.getCurrentStep(), bpm: c.bpm, mode: playback().playbackMode,
      patternId: arrangement().activePatternId ?? null,
      loop: c.loopEnabled ? { start: c.loopStart, end: c.loopEnd } : null,
    };
    if (state === 'playing') {
      const delay = outputDelayMs(c);
      if (delay !== undefined) packet.outputDelayMs = delay;
    }
    if (!validClock(packet)) return;
    lastSent = packet;
    lastAt = now;
    status(statusOf(state));
    send(packet);
  }

  async function apply(frame) {
    const { packet } = frame;
    const current = () => ready() && !pilot() && listening() && frame === latest && !stale(frame)
      && packet.epoch === session().epoch && packet.seq === session().seq;
    if (!current()) return;
    const c = playback()._controller;
    if (!c) return status('syncing');
    const { patternId, mode, state } = packet;
    if (patternId && !Object.hasOwn(arrangement().patterns, patternId) && mode === 'pattern') return status('syncing');
    if (patternId && patternId !== arrangement().activePatternId && Object.hasOwn(arrangement().patterns, patternId)) {
      arrangement().setActivePatternId(patternId);
    }
    if (mode !== playback().playbackMode) {
      await playback().setPlaybackMode(mode);
      if (!current()) return;
    }
    matchSettings(c, packet);
    const elapsed = (starting = false) => {
      const now = performance.now();
      const age = now - frame.at;
      if (packet.outputDelayMs === undefined) return age;
      const local = outputDelayMs(c, now);
      if (local === undefined) return age;
      const preRoll = starting ? (c.audioEngine.playbackService?.getStartDelay?.() ?? 0) * 1000 : 0;
      return age + local + preRoll - packet.outputDelayMs;
    };
    const position = ms => projectedStep(packet, ms, c.transport?.tempoMap);
    if (state !== 'playing') {
      moderateDrift = false;
      if (state === 'stopped' && (c.isPlaying || c.isPaused)) await c.stop();
      else if (c.isPlaying) await c.pause();
      if (!current()) return;
      // A late join into a paused room must never briefly play a note.
      if (Math.abs(c.getCurrentStep() - packet.step) > 0.001) await c.jumpToStep(packet.step);
    } else {
      const ctx = c.audioEngine?.audioContext;
      // A remote play command is activity too. Wake the local idle manager
      // without repeatedly trying to unlock a browser-blocked AudioContext.
      if (ctx?.state === 'suspended' && idleDetector.isIdle) idleDetector.markActive();
      if (ctx && ctx.state !== 'running') return status(ctx.state === 'closed' ? 'error' : 'blocked');
      if (!c.isPlaying) {
        status('syncing');
        const start = elapsed(true);
        // A faster device may need to wait for the pilot's first audible frame.
        // Re-evaluate the latest packet on wake so stop, mute and handoff win.
        if (start < -3) {
          delayedStart = setTimeout(sync, -start);
          return;
        }
        starting = c;
        try { await c.play(position(start)); } finally { starting = null; }
        if (!current()) return;
        if (!c.isPlaying) return status('error');
        // The playback service recalculates its automatic range when starting.
        matchSettings(c, packet);
      }
      const target = position(elapsed());
      const distance = driftMs(c.getCurrentStep(), target, packet, c.transport?.tempoMap);
      if (distance > 110 || (distance > 50 && moderateDrift)) {
        await c.jumpToStep(target);
        moderateDrift = false;
      } else moderateDrift = distance > 50;
    }
    if (current()) status(statusOf(state));
  }

  // PlaybackService can still be preparing instruments while isPlaying is false.
  function cancelStart() {
    if (!starting) return;
    const controller = starting;
    starting = null;
    controller.stop().catch(() => status('error'));
  }

  function pauseFollower(nextStatus) {
    if (!here() || pilot()) return;
    status(nextStatus);
    const c = playback()._controller;
    if (starting) cancelStart();
    else if (c?.isPlaying) c.pause().catch(() => status('error'));
  }

  // A transport can remain open after the pilot has gone offline. Only a fresh
  // playhead extends this deadline. Account polling and duplicate frames do not.
  function watchPlayback(frame) {
    clearTimeout(expiry);
    if (frame && frame.packet.state !== 'playing') return;
    const remaining = MAX_SILENCE_MS - (frame ? performance.now() - frame.at : 0);
    const expire = () => {
      if (frame === latest && listening()) pauseFollower('syncing');
    };
    if (remaining > 0) expiry = setTimeout(expire, Math.ceil(remaining));
    else expire();
  }

  // Only the newest frame survives a slow mode switch, instrument warm-up or live seek.
  async function sync() {
    clearTimeout(delayedStart);
    if (!here()) return;
    if (applying) { pending = true; return; }
    if (!ready()) return status('syncing');
    if (pilot()) return publish();
    if (!listening()) return pauseFollower('idle');
    if (!latest || latest.packet.epoch !== session().epoch || latest.packet.seq !== session().seq) return status('syncing');
    if (stale(latest)) return pauseFollower('syncing');
    applying = true;
    try { await apply(latest); }
    catch (error) { status(error.name === 'NotAllowedError' ? 'blocked' : 'error'); }
    finally {
      applying = false;
      if (pending) { pending = false; sync(); }
    }
  }

  function receive(packet, ageMs = 0) {
    if (!here() || pilot() || !validClock(packet) || !Number.isFinite(ageMs)
        || packet.epoch !== session().epoch || packet.seq < session().seq) return;
    const prev = latest?.packet;
    if (prev?.epoch === packet.epoch && (packet.n <= prev.n || packet.seq < prev.seq)) return;
    latest = { packet, at: performance.now() - Math.max(0, ageMs) };
    watchPlayback(latest);
    if (packet.state !== 'playing' && ready() && packet.seq === session().seq) cancelStart();
    sync();
  }

  function listen(enabled) {
    if (!here() || pilot()) return;
    if (!enabled) return pauseFollower('idle');
    const ctx = playback()._controller?.audioEngine?.audioContext;
    if (ctx && ctx.state !== 'running') {
      status('syncing');
      ctx.resume().then(sync, () => status('blocked'));
    } else sync();
  }

  function bindController() {
    unsubscribeController?.();
    const controller = playback()._controller;
    const unsubscribe = controller?.subscribe(publish);
    const ctx = controller?.audioEngine?.audioContext;
    const resume = () => {
      if (ctx.state === 'running' && useRoomAudio.getState().status === 'blocked' && !pilot()) sync();
    };
    ctx?.addEventListener?.('statechange', resume);
    unsubscribeController = () => {
      unsubscribe?.();
      ctx?.removeEventListener?.('statechange', resume);
    };
    sync();
  }
  changeListening = listen;
  const stopPlayback = usePlaybackStore.subscribe((s, prev) => {
    if (s._controller !== prev._controller) bindController();
    else if (s.playbackMode !== prev.playbackMode) publish();
  });
  const stopPattern = useArrangementStore.subscribe((s, prev) => {
    if (s.activePatternId !== prev.activePatternId) publish();
  });
  const stopRoom = useSessions.subscribe((s, prev) => {
    if (s.blocked || !s.ready || !s.connected || s.session?.seq !== prev.session?.seq) cancelStart();
    if (s.session?.epoch !== prev.session?.epoch || s.session?.id !== prev.session?.id) {
      latest = lastSent = null;
      clearTimeout(expiry);
      // During a handoff the old pilot's clock may still be running locally.
      if (here() && !pilot() && playback()._controller?.isPlaying) watchPlayback(null);
      moderateDrift = false;
      clearTimeout(throttle);
      throttle = null;
    }
    if (s.ready !== prev.ready || s.blocked !== prev.blocked || s.connected !== prev.connected
        || s.session?.epoch !== prev.session?.epoch || s.session?.seq !== prev.session?.seq
        || s.session?.pilotId !== prev.session?.pilotId) sync();
  });
  const heartbeat = setInterval(() => {
    if (ready() && pilot() && (playback()._controller?.isPlaying || lastSent?.state === 'playing')) publish();
  }, 1200);
  bindController();

  return {
    receive,
    close() {
      closed = true;
      clearTimeout(delayedStart);
      clearInterval(heartbeat);
      clearTimeout(expiry);
      clearTimeout(throttle);
      unsubscribeController?.();
      stopPlayback();
      stopPattern();
      stopRoom();
      cancelStart();
      if (changeListening === listen) {
        changeListening = null;
        useRoomAudio.setState({ listening: true, status: 'idle' });
      }
    },
  };
}
