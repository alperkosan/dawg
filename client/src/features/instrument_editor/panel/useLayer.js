import { useCallback, useEffect, useRef, useState } from 'react';
import { clamp } from '@/components/plugins/kit';
import { backId, backOf, recordingById, recordingOf } from '@/config/layers';
import { toMidi } from '@/lib/audio/noteExpression';
import { amountFor, EARLIEST, fit, LATEST, phraseCurves } from '@/lib/audio/instruments/layer/fit';
import { homeOf, measurePair, placeOf } from '@/lib/audio/instruments/layer/measure';
import { phraseOf, PHRASES, placed } from '@/lib/audio/instruments/layer/phrases';
import { SampleLoader } from '@/lib/audio/instruments/loaders/SampleLoader';
import { getPreviewManager } from '@/lib/audio/preview';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { fromFirstNote, PhrasePlayer } from './PhrasePlayer';

const ENVELOPE = ['envelopeEnabled', 'attack', 'decay', 'sustain', 'release'];
const BASS_BELOW = 48;
const LONGEST_WAIT = 6000; // ms until a sound is played even if it says it is not ready

const envelopeOf = (source) => Object.fromEntries(ENVELOPE.map((key) => [key, source[key]]));
/** How a recording is played when nobody has touched it. */
const untouched = ({ envelopeEnabled = false, attack = 0, decay = 0, sustain = 100, release = 50, releaseShape = 'straight', vibrato = null, legato = false, thickString = null }) => ({
  envelopeEnabled, attack, decay, sustain, release, releaseShape, vibrato, legato, thickString, // the hand of a guitar does not stay on a piano
});
const soundOf = ({ recording, presetName, voicing }) => (recording ? { recording } : { presetName, voicing });
/** Names the pair: what is in front and what is behind it. */
const pairOf = ({ multiSamples, back }) => `${multiSamples[0].url} ${backId(back)} ${back?.voicing ?? ''}`;

const preview = (id) => {
  const manager = getPreviewManager();
  return manager?.currentInstrument?.id === id && manager.isInstrumentReady ? manager.previewInstrument : null;
};
/** The engine's own copy and the one behind the preview keys. */
const players = (id) => [AudioEngineGlobal.get()?.instruments?.get(id), preview(id)].filter(Boolean);
const settling = (x) => !x || Boolean(x.settling);

/** The notes this channel plays: in the open pattern, else in the first one that has any. */
function notesOf(id) {
  const { patterns, activePatternId } = useArrangementStore.getState();
  return [patterns[activePatternId], ...Object.values(patterns)].map((pattern) => pattern?.data?.[id]).find((notes) => notes?.length) || [];
}
const phraseFor = (id, home) => phraseOf(notesOf(id), usePlaybackStore.getState().bpm, toMidi) || placed(home < BASS_BELOW ? PHRASES.bass : PHRASES.slow, home);

/** The channel's own melody on the preview keys. The song has the floor: while it plays this stays silent. */
function useAudition(id) {
  const [playing, setPlaying] = useState(false);
  const player = useRef(null);
  const stop = useCallback(() => player.current?.stop(), []);
  useEffect(() => {
    const unsubscribe = usePlaybackStore.subscribe((state) => state.isPlaying && stop());
    return () => { unsubscribe(); stop(); };
  }, [stop]);
  const play = useCallback((phrase) => {
    const context = AudioEngineGlobal.get()?.audioContext;
    if (!context || usePlaybackStore.getState().isPlaying) return;
    player.current ||= new PhrasePlayer({ context, instrument: () => preview(id), onEnd: () => setPlaying(false) });
    player.current.play(fromFirstNote(phrase));
    setPlaying(player.current.playing);
  }, [id]);
  return { playing, play, stop };
}

/**
 * Choosing the recording in front and the sound behind it, and fitting the two. Measures once per pair, then follows
 * the hand. Until a chosen sound is ready the one before it goes on, in what is heard and in what is drawn.
 */
export function useLayer(p, instrument) {
  const { id } = instrument;
  const [measured, setMeasured] = useState(null);
  const [pending, setPending] = useState(null); // { front, back }: what has been asked for and is not there yet
  const [failed, setFailed] = useState(false);
  const [alone, setAlone] = useState(false);
  const latest = useRef(p);
  latest.current = p;
  const wanted = useRef(null);
  const working = useRef(false);
  const gone = useRef(false);
  const { playing, play, stop } = useAudition(id);
  const { back } = p.v;

  const measure = useCallback(async (values, sound, place) => {
    const context = AudioEngineGlobal.get()?.audioContext;
    const data = { ...instrument, ...values, ...values.back?.front };
    const { multiSamples } = data;
    const loaded = players(id).map((x) => x.sampleBuffers).find((buffers) => multiSamples.every(({ url }) => buffers?.has(url)));
    const buffers = loaded || await SampleLoader.preloadInstrument({ name: instrument.name, multiSamples }, context);
    const home = place?.home ?? homeOf(multiSamples);
    const pair = await measurePair({ data, buffers, rate: context.sampleRate }, sound, place?.octave === undefined ? placeOf(sound, home) : place);
    const phrase = phraseFor(id, home);
    return { key: pairOf({ multiSamples, back: sound }), pair, phrase, curves: await phraseCurves(pair, phrase) };
  }, [instrument, id]);

  const change = useCallback(({ pair, curves, phrase }, sound, at, amount, more, recording) => {
    const { v, set } = latest.current;
    const { presetName, voicing, recording: played, ...rest } = v.back || {}; // eslint-disable-line no-unused-vars
    const { envelope, fit: found } = fit(pair, curves, phrase, at, amount);
    const own = recording && untouched(recording);
    const front = own ? envelopeOf(own) : v.back?.front || envelopeOf(v);
    set({
      ...(recording && { recording: recording.id, multiSamples: recording.multiSamples, ...own }),
      ...envelope, envelopeEnabled: true,
      ...((recording || !v.back) && !front.envelopeEnabled && { attack: 0, release: 200 }), // what a sampler does without an envelope
      back: { ...(sound ? { ...sound, ...rest } : v.back), at, amount, front, fit: found, ...more },
    });
  }, []);

  /** One step from what is to what is wanted. Returns false when that is not what is wanted any more. */
  const make = useCallback(async (target) => {
    const { v } = latest.current;
    const before = pairOf(v);
    const recording = target.front && target.front !== recordingOf(v) ? recordingById(target.front) : null;
    const sound = target.back ? backOf(target.back).sound : v.back && soundOf(v.back);
    const values = recording ? { ...v, back: null, ...untouched(recording), multiSamples: recording.multiSamples } : v;
    if (!sound) {
      await SampleLoader.preloadInstrument({ name: recording.name, multiSamples: recording.multiSamples }, AudioEngineGlobal.get()?.audioContext);
      if (gone.current || wanted.current !== target || pairOf(latest.current.v) !== before) return;
      latest.current.set({ ...untouched(recording), recording: recording.id, multiSamples: recording.multiSamples });
      return;
    }
    const next = await measure(values, sound, !recording && v.back ? { home: v.back.fit.home } : undefined);
    // Something else was asked for meanwhile, or undo or a preset brought another sound
    if (gone.current || wanted.current !== target || pairOf(latest.current.v) !== before) return;
    const { pair, curves, phrase } = next;
    const was = latest.current.v.back;
    const moved = was && (was.at !== was.start?.at || was.amount !== was.start?.amount);
    const at = was?.at ?? (pair.place.home < BASS_BELOW ? 0.12 : 0.25);
    const start = { at, amount: amountFor(pair, curves, phrase, at) };
    setMeasured(next);
    change(next, sound, at, moved ? was.amount : start.amount, { start }, recording);
  }, [measure, change]);

  /** Heard as soon as it can be; until then what was playing goes on. */
  const hear = useCallback(async (target) => {
    if (usePlaybackStore.getState().isPlaying) return;
    const since = performance.now();
    while (settling(preview(id)) && performance.now() - since < LONGEST_WAIT) {
      await new Promise((done) => { setTimeout(done, 25); });
      if (gone.current || wanted.current !== target) return;
    }
    const { multiSamples, back: behind } = latest.current.v;
    play(phraseFor(id, behind?.fit.home ?? homeOf(multiSamples)));
  }, [id, play]);

  const choose = useCallback(async (what) => {
    const { v } = latest.current;
    const target = { ...wanted.current, ...what };
    const here = (!target.front || target.front === recordingOf(v)) && (!target.back || target.back === backId(v.back));
    wanted.current = target;
    setFailed(false);
    setPending(here ? null : target);
    if (working.current) return;
    working.current = true;
    while (wanted.current && !gone.current) {
      const now = wanted.current;
      try {
        const { v: is } = latest.current;
        if ((now.front && now.front !== recordingOf(is)) || (now.back && now.back !== backId(is.back))) await make(now);
        if (wanted.current === now) await hear(now);
      } catch (error) {
        console.warn('The sounds could not be fitted:', error);
        if (wanted.current === now) setFailed(true);
      }
      if (wanted.current !== now) continue;
      wanted.current = null;
      setPending(null);
    }
    working.current = false;
  }, [make, hear]);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; wanted.current = null; };
  }, []);

  // The window was opened on a layered sound, or undo brought another one back: what is drawn has to be measured
  const key = back && pairOf(p.v);
  const known = Boolean(measured) && measured.key === key;
  useEffect(() => {
    if (!back || known) return undefined;
    let over = false;
    const { home, octave, cut, dark } = back.fit;
    measure(p.v, soundOf(back), { home, octave, cut, dark }).then((next) => !over && setMeasured(next)).catch(() => !over && setFailed(true));
    return () => { over = true; };
  }, [key, known]); // eslint-disable-line react-hooks/exhaustive-deps
  // Until then the picture before it stays
  const drawn = useRef(null);
  if (!back) drawn.current = null;
  else if (known) drawn.current = { measured, back, v: p.v };

  return {
    front: recordingOf(p.v),
    behind: backId(back),
    pending,
    failed,
    alone,
    drawn: drawn.current,
    ready: known,
    playing,
    /** One click: this sound, heard in the channel's own melody. The one that is there already starts and stops it. */
    choose: (what) => {
      const chosen = !wanted.current && Object.entries(what).every(([side, x]) => x === (side === 'front' ? recordingOf(p.v) : backId(back)));
      if (chosen && playing) stop();
      else choose(what);
    },
    move: (at, amount) => known && change(measured, null, clamp(at, EARLIEST, LATEST), clamp(amount, 0, 1)),
    remove: () => {
      wanted.current = null;
      setPending(null);
      latest.current.set({ ...latest.current.v.back.front, back: null });
    },
    /** Held down: the recording alone. Nothing of it reaches the project. */
    listenToFront: (on) => {
      players(id).forEach((x) => x.listenToFront?.(on));
      setAlone(on);
    },
    sounding: () => players(id).flatMap((x) => (x.soundingSince?.() || []).map((start) => x.audioContext.currentTime - (x.audioContext.outputLatency || 0) - start)),
  };
}
