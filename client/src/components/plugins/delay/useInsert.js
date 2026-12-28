import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { bringBack, memory, put, step, takeBack } from '@/lib/audio/effects/transient/steps';
import { cleanOnly } from '@/lib/audio/effects/delay/notes';
import { PAGE, pageAt, pageOf } from '@/lib/audio/effects/delay/listen';
import { Listening } from '../make-room/Listening';

// Delay and Reverb read the same two bars and use the same note keys as the audio gate.
export function usePage(source, active = true) {
  const playing = usePlaybackStore((s) => active && s.isPlaying);
  const cursor = usePlaybackStore((s) => !active ? 0 : s.isPlaying && !source?.song.map.moves ? pageAt(s.currentStep / 4) : s.currentStep / 4);
  const [manual, show] = useState(null);
  const line = source?.song.line;
  useEffect(() => { show(null); }, [cursor, playing, line]);
  const start = pageAt(cursor);
  const here = useMemo(() => active && source ? pageOf(source, start) : null, [active, source, start]);
  const from = playing ? start : manual ?? (here?.empty ? source.first : start);
  const page = useMemo(() => active && source ? pageOf(source, from) : null, [active, source, from]);
  return { playing, cursor, page, from, show };
}

export function useAudition(effectNode, trackId, effectId, send, bypass, measured) {
  const ears = useRef(null);
  const [plain, setPlain] = useState(false), [alone, setAlone] = useState(false);
  useEffect(() => {
    const clear = () => { setPlain(false); setAlone(false); };
    const listening = ears.current = new Listening(effectNode, trackId, effectId, clear);
    return () => { listening.end(); clear(); };
  }, [effectNode, trackId, effectId]);
  // On a parallel return the original already plays elsewhere. Without the effect the return should be silent.
  const gain = send && !alone ? 0 : measured?.gain ?? 1;
  useEffect(() => { ears.current.before(plain && !bypass ? { gain, kicks: {} } : null); }, [plain, bypass, gain, effectNode]);
  useEffect(() => { ears.current.only(alone ? [trackId] : null); }, [alone, trackId, effectNode]);

  return { plain, setPlain, alone, setAlone };
}

export function useEdits(at, defaults) {
  const grab = useRef(null);
  const [, refresh] = useReducer((v) => v + 1, 0);
  const settle = useCallback(() => {
    const before = grab.current;
    grab.current = null;
    if (before && step(at, before, defaults)) refresh();
  }, [at, defaults]);
  useEffect(() => settle, [settle]);
  const begin = () => { settle(); grab.current = memory(at); };
  const change = (values) => {
    grab.current ||= memory(at);
    put(at, values, { clearPreset: true });
  };
  const once = (values) => { begin(); change(values); settle(); };
  const back = (redo) => { settle(); (redo ? bringBack : takeBack)(at[1]); refresh(); };
  return { grab, begin, change, settle, once, back };
}

export function toggleNotes(source, picked, keys) {
  const next = new Set(picked), remove = keys.every((k) => next.has(k));
  for (const k of keys) {
    if (remove) next.delete(k);
    else next.add(k);
  }
  const notes = [...next].map((k) => {
    const [patternId, instrumentId, noteId] = JSON.parse(k);
    return { patternId, instrumentId, noteId };
  });
  return { only: source.score.every((v) => next.has(v.key)) ? null : cleanOnly({ notes }) };
}
