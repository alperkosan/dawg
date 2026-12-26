import { useCallback, useEffect, useRef, useState } from 'react';
import { clamp } from '@/components/plugins/kit';
import { LAYERED_PRESETS } from '@/config/layeredPresets';
import { presetLabel } from '@/config/instrumentNames';
import { toMidi } from '@/lib/audio/noteExpression';
import { amountFor, EARLIEST, fit, LATEST, phraseCurves } from '@/lib/audio/instruments/layer/fit';
import { homeOf, measurePair, placeOf } from '@/lib/audio/instruments/layer/measure';
import { phraseOf, PHRASES, placed } from '@/lib/audio/instruments/layer/phrases';
import { SampleLoader } from '@/lib/audio/instruments/loaders/SampleLoader';
import { getPreviewManager } from '@/lib/audio/preview';
import { getZenithPresetsByCategory } from '@/lib/audio/synth/zenithPresets';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

const SUGGESTED = [
  'Juno Dream Pad', 'Angelic Choir Pad', 'Ethereal Glass Pad', 'Glass Tide', 'Lush Horizon Strings', 'Solar Drift Pad', 'Airline Pad',
  'Dark Noir Atmos', 'Obsidian Tension Pad', 'Prism Vocal Cloud', 'Phantom Notch Pad', 'Spinz 808 Sub',
];
const { Pad, Lead } = getZenithPresetsByCategory();
export const BACKS = [['', SUGGESTED], ['Pad', Pad], ['Lead', Lead]].flatMap(([group, names], i) => names
  .filter((name) => !i || !SUGGESTED.includes(name)).map((value) => ({ value, group, label: presetLabel(value) })));

const ENVELOPE = ['envelopeEnabled', 'attack', 'decay', 'sustain', 'release'];
const BASS_BELOW = 48;

/** The engine's own copy and the one behind the preview keys. */
const players = (id) => {
  const preview = getPreviewManager();
  return [AudioEngineGlobal.get()?.instruments?.get(id), preview?.currentInstrument?.id === id ? preview.previewInstrument : null].filter(Boolean);
};

/** The notes this channel plays: in the open pattern, else in the first one that has any. */
function notesOf(id) {
  const { patterns, activePatternId } = useArrangementStore.getState();
  return [patterns[activePatternId], ...Object.values(patterns)].map((pattern) => pattern?.data?.[id]).find((notes) => notes?.length) || [];
}

/** Choosing and fitting the sound behind a recording. Measures once per sound, then follows the hand. */
export function useLayer(p, instrument) {
  const [measured, setMeasured] = useState(null);
  const [state, setState] = useState(null); // 'fitting' | 'failed'
  const [alone, setAlone] = useState(false);
  const latest = useRef(p);
  latest.current = p;
  const run = useRef(0);
  const { back } = p.v;

  const measure = useCallback(async (sound, place) => {
    const { v } = latest.current;
    const context = AudioEngineGlobal.get()?.audioContext;
    const data = { ...instrument, ...v, ...v.back?.front };
    const buffers = players(instrument.id).find((x) => x.sampleBuffers?.size)?.sampleBuffers || await SampleLoader.preloadInstrument(instrument, context);
    const home = place?.home ?? homeOf(instrument.multiSamples);
    const pair = await measurePair({ data, buffers, rate: context.sampleRate }, sound, place?.octave === undefined ? placeOf(sound, home) : place);
    const phrase = phraseOf(notesOf(instrument.id), usePlaybackStore.getState().bpm, toMidi) || placed(home < BASS_BELOW ? PHRASES.bass : PHRASES.slow, home);
    return { sound: sound.presetName, pair, phrase, curves: await phraseCurves(pair, phrase) };
  }, [instrument]);

  const change = useCallback(({ pair, curves, phrase }, sound, at, amount, more) => {
    const { v, set } = latest.current;
    const { envelope, fit: found } = fit(pair, curves, phrase, at, amount);
    const front = v.back?.front || Object.fromEntries(ENVELOPE.map((key) => [key, v[key]]));
    set({
      ...envelope, envelopeEnabled: true,
      ...(!v.back && !front.envelopeEnabled && { attack: 0, release: 200 }), // what a sampler does without an envelope
      back: { ...v.back, ...sound, at, amount, front, fit: found, ...more },
    });
  }, []);

  const choose = useCallback(async (presetName) => {
    const own = ++run.current;
    const before = latest.current.v.back;
    setState('fitting');
    try {
      const sound = { presetName, voicing: 1 };
      const next = await measure(sound, before && { home: before.fit.home });
      if (own !== run.current) return;
      const { pair, curves, phrase } = next;
      const moved = before && (before.at !== before.start?.at || before.amount !== before.start?.amount);
      const at = before?.at ?? (pair.place.home < BASS_BELOW ? 0.12 : 0.25);
      const start = { at, amount: amountFor(pair, curves, phrase, at) };
      setMeasured(next);
      change(next, sound, at, moved ? before.amount : start.amount, { start });
      setState(null);
    } catch (error) {
      console.warn('Sound behind could not be fitted:', error);
      if (own === run.current) setState('failed');
    }
  }, [measure, change]);

  // The window was opened on a layered sound, or undo brought another one back: what is drawn has to be measured
  const known = measured?.sound === back?.presetName;
  useEffect(() => {
    if (!back || known || state) return;
    const own = run.current;
    const { presetName, voicing } = back;
    const { home, octave, cut, dark } = back.fit;
    measure({ presetName, voicing }, { home, octave, cut, dark }).then((next) => own === run.current && setMeasured(next)).catch(() => setState('failed'));
  }, [back?.presetName, known, state]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    state,
    alone,
    measured: known ? measured : null,
    choose,
    add: () => choose(LAYERED_PRESETS.find((x) => x.multiSamples[0].url === instrument.multiSamples[0].url)?.presetName || (homeOf(instrument.multiSamples) < BASS_BELOW ? 'Spinz 808 Sub' : 'Juno Dream Pad')),
    step: (dir) => {
      const i = BACKS.findIndex((x) => x.value === latest.current.v.back.presetName);
      choose(BACKS[(i + dir + BACKS.length) % BACKS.length].value);
    },
    move: (at, amount) => known && change(measured, null, clamp(at, EARLIEST, LATEST), clamp(amount, 0, 1)),
    remove: () => {
      run.current++;
      setState(null);
      latest.current.set({ ...latest.current.v.back.front, back: null });
    },
    /** Held down: the recording alone. Nothing of it reaches the project. */
    listenToFront: (on) => {
      players(instrument.id).forEach((x) => x.listenToFront?.(on));
      setAlone(on);
    },
    sounding: () => players(instrument.id).flatMap((x) => (x.soundingSince?.() || []).map((start) => x.audioContext.currentTime - (x.audioContext.outputLatency || 0) - start)),
  };
}
