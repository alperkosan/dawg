import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { findNotes, trackPitch } from '@/lib/listening/melody';
import { PhrasePlayer } from '@/features/instrument_editor/panel/PhrasePlayer';
import { workspaceSignal } from '@/lib/project/workspaceLifetime';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { speakers } from '@/lib/audio/speakers';
import { idleDetector } from '@/lib/utils/IdleDetector';
import { isInKey, keyOf } from '@/lib/listening/key';
import { draftNotes, octaveFor } from './draft';
import { micError, startTake } from './take';

/** Heard in a worker, so that the studio keeps moving. */
function listen(samples, rate) {
  if (typeof Worker === 'undefined') return Promise.resolve(trackPitch(samples, rate));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./hum.worker.js', import.meta.url), { type: 'module' });
    const done = (settle) => (value) => { worker.terminate(); settle(value); };
    worker.onmessage = done(({ data }) => resolve(data));
    worker.onerror = done((event) => reject(new Error(event.message || 'Listening failed')));
    worker.postMessage({ samples, rate });
  });
}

const WISH = { detail: 0.5, grid: 1, key: 'off', octave: 0 };
const now = () => AudioContextService.getAudioContext()?.currentTime ?? 0;

/**
 * A melody from the voice into the notes of one instrument.
 * closed -> ready -> starting -> singing (counts in first) -> listening -> draft -> ready | closed
 * Nothing is written before `take` is called: until then the notes are a draft over the grid.
 */
export function useHum({ instrumentId, patternId, bpm, startStep, written, rollKey, onTake, onDraft }) {
  const [phase, setPhase] = useState('closed');
  const [problem, setProblem] = useState(null);
  const [voice, setVoice] = useState(null); // { samples, rate, from, track, bpm, startStep, tuned }
  const [wish, setWish] = useState(WISH);
  const [left, setLeft] = useState(() => new Set()); // notes the user took out of the draft
  const [playing, setPlaying] = useState(null); // 'notes' | 'voice' | 'both'
  const [beat, setBeat] = useState(false);
  const live = useRef({ take: null, trace: [], level: -120, run: 0, voice: null, begun: 0 }).current;

  const stopPreview = useCallback(() => {
    live.player?.stop();
    const sounding = live.voice;
    live.voice = null;
    if (sounding) { sounding.onended = null; try { sounding.stop(); } catch { /* it is over */ } sounding.disconnect(); }
    setPlaying(null);
  }, [live]);

  const drop = useCallback(() => {
    live.run++;
    live.take?.cancel();
    live.take = null;
    live.trace = [];
    stopPreview();
    setVoice(null);
  }, [live, stopPreview]);

  const close = useCallback(() => { drop(); setProblem(null); setPhase('closed'); }, [drop]);
  const open = useCallback(() => { setProblem(null); setPhase((p) => (p === 'closed' ? 'ready' : p)); }, []);

  // A take belongs to the notes it was sung for
  useEffect(() => close, [instrumentId, patternId, close]);
  useEffect(() => {
    if (phase === 'closed') return undefined;
    const signal = workspaceSignal();
    signal.addEventListener('abort', close, { once: true });
    return () => signal.removeEventListener('abort', close);
  }, [phase, close]);

  // Whoever sings touches neither mouse nor keys, and the studio would put its sound to sleep
  const sounds = phase === 'starting' || phase === 'singing' || Boolean(playing);
  useEffect(() => {
    if (!sounds) return undefined;
    const release = idleDetector.keepAwake(() => true);
    return () => { release(); };
  }, [sounds]);

  const fail = useCallback((kind) => { drop(); setProblem(kind); setPhase('ready'); }, [drop]);

  const finish = useCallback(async () => {
    const take = live.take, run = live.run;
    if (!take) return;
    live.take = null;
    if (take.now() < 0) { take.cancel(); live.trace = []; setPhase('ready'); return; } // stopped during the count-in
    setPhase('listening');
    try {
      const sung = await take.finish(), track = await listen(sung.samples, sung.rate);
      if (run !== live.run) return;
      const notes = findNotes(track, WISH);
      if (!notes.length) { fail(Math.max(-120, ...track.level) < -50 ? 'quiet' : 'noPitch'); return; }
      setWish((w) => ({ ...w, octave: octaveFor(notes, written), key: 'off' }));
      setLeft(new Set());
      setVoice({ ...sung, track, bpm: take.bpm, startStep: take.startStep });
      setPhase('draft');
      live.fresh = true;
    } catch (error) {
      console.error('Hum to notes failed', error);
      if (run === live.run) fail(error.message === 'emptyRecording' ? 'quiet' : 'failed');
    }
  }, [live, fail, written]);

  const sing = useCallback(async () => {
    drop();
    const run = live.run;
    setProblem(null);
    setPhase('starting');
    try {
      const take = await startTake({
        bpm, startStep, beat,
        onPitch: (points, level) => { live.trace.push(...points.filter((p) => p.at >= 0)); live.level = level; },
        onEnd: () => live.finish(),
        onError: fail,
      });
      if (run !== live.run) { take.cancel(); return; }
      live.take = take;
      setPhase('singing');
    } catch (error) {
      console.warn('Hum to notes: no microphone', error);
      if (run === live.run) fail(micError(error));
    }
  }, [drop, live, bpm, startStep, beat, fail]);
  live.finish = finish;

  const sung = useMemo(() => voice && findNotes(voice.track, { detail: wish.detail })
    .map((n) => ({ ...n, start: n.start + voice.from, end: n.end + voice.from })), [voice, wish.detail]);
  const found = useMemo(() => (sung ? keyOf(sung) : null), [sung]);
  const key = wish.key === 'found' ? found : wish.key === 'roll' ? rollKey : null;
  const notes = useMemo(() => {
    if (!sung) return [];
    const judge = key || found;
    return draftNotes(sung, { startStep: voice.startStep, bpm: voice.bpm, grid: wish.grid, octave: wish.octave, key })
      .map((n) => ({ ...n, out: left.has(n.id), odd: Boolean(judge) && !isInKey(n.pitch, judge) }));
  }, [sung, found, key, voice, wish.grid, wish.octave, left]);
  const kept = useMemo(() => notes.filter((n) => !n.out), [notes]);

  const preview = useCallback((what) => {
    stopPreview();
    const context = AudioContextService.getAudioContext();
    if (!context || !voice || !kept.length) return;
    const step = 15 / voice.bpm, zero = voice.startStep * step;
    // Without the rest before the first note; voice and notes from the same moment on
    const skip = Math.max(voice.from, Math.min(kept[0].startTime * step - zero, sung[0].start) - 0.05);
    const end = Math.max(...kept.map((n) => (n.startTime + n.length) * step - zero), sung.at(-1).end);
    live.begun = now() + 0.05 - skip;
    setPlaying(what);
    const over = () => { if (!live.voice && !live.player?.playing) setPlaying(null); };
    if (what !== 'voice') {
      live.player ||= new PhrasePlayer({ context, instrument: () => AudioContextService.getAudioEngine()?.instruments.get(live.instrumentId) ?? null, onEnd: () => live.over?.() });
      live.over = over;
      live.player.play({ seconds: end - skip + 0.3, notes: kept.map((n) => ({ t: n.startTime * step - zero - skip, d: n.length * step * 0.98, n: n.pitch, v: n.velocity })) });
    }
    if (what !== 'notes') {
      const buffer = context.createBuffer(1, voice.samples.length, voice.rate), source = context.createBufferSource(), gain = context.createGain();
      buffer.copyToChannel(voice.samples, 0);
      let peak = 0;
      for (const x of voice.samples) peak = Math.max(peak, Math.abs(x));
      gain.gain.value = Math.min(12, (what === 'both' ? 0.3 : 0.5) / (peak || 1)); // microphones differ by 30 dB
      source.buffer = buffer;
      source.connect(gain).connect(speakers(context));
      source.onended = () => { gain.disconnect(); if (live.voice === source) { live.voice = null; over(); } };
      source.start(now() + 0.05, skip - voice.from);
      live.voice = source;
    }
  }, [live, voice, kept, sung, stopPreview]);
  live.instrumentId = instrumentId;

  // The draft plays once by itself: the quickest answer to "did it get me?"
  useEffect(() => {
    if (phase !== 'draft' || !live.fresh) return;
    live.fresh = false;
    requestAnimationFrame(() => requestAnimationFrame(() => onDraft?.(notes))); // once the strip has taken its room
    preview('notes');
  }, [phase, live, notes, onDraft, preview]);
  // A wish changed while it plays is heard at once
  const heard = JSON.stringify(kept), before = useRef(heard);
  useEffect(() => {
    if (before.current === heard) return;
    before.current = heard;
    if (live.player?.playing) preview(live.voice ? 'both' : 'notes');
  }, [heard, live, preview]);

  const take = useCallback(() => {
    if (!kept.length) return;
    onTake(kept.map(({ startTime, length, pitch, velocity }) => ({ startTime, length, pitch, velocity })));
    close();
  }, [kept, onTake, close]);

  return {
    phase, problem, open, close, sing, finish, take, notes, kept, found, playing, preview, stopPreview, wish, beat, setBeat, voice,
    change: useCallback((next) => setWish((w) => ({ ...w, ...next })), []),
    toggle: useCallback((id) => setLeft((set) => { const next = new Set(set); if (!next.delete(id)) next.add(id); return next; }), []),
    again: useCallback(() => { drop(); setPhase('ready'); }, [drop]),
    timing: voice || { bpm, startStep: live.take?.startStep ?? startStep },
    /** Read while it moves, without a render: the line of the voice, its loudness, and the place in steps */
    trace: () => live.trace,
    level: () => live.level,
    clock: () => live.take?.now() ?? null,
    place: () => {
      if (live.take) return live.take.startStep + Math.max(0, live.take.now()) / (15 / live.take.bpm);
      return live.voice || live.player?.playing ? voice.startStep + (now() - live.begun) / (15 / voice.bpm) : null;
    },
  };
}
