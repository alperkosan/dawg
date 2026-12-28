import { useEffect, useMemo, useState } from 'react';
import { follow } from '../transient/live.js';
import { openWorkshop } from '../workshop.js';
import { pageAt, sample, scoreOf, waveform } from './listen.js';

export function useScore(at) {
  const [score, setScore] = useState(null);
  useEffect(() => at ? follow({ hear: (song) => setScore(scoreOf(song, at)), at }, true, true) : undefined, [at]);
  return score;
}

/** A recording follows the window. Measuring starts at the first chosen note so following playback never moves the reference. */
export function useStudy(score, at, page, settings, picked, analyze = sample, active = true) {
  const [result, setResult] = useState(null), [picture, setPicture] = useState(null);
  const waveAt = page?.record ? page.from : null;
  const from = useMemo(() => {
    if (!score || (!score.score.length && !score.audio.length)) return null;
    const note = picked.size && score.score.find((n) => picked.has(n.key));
    return note ? pageAt(note.beat) : score.first;
  }, [score, picked]);

  useEffect(() => {
    if (waveAt == null) return undefined;
    const worker = openWorkshop('/worklets/delay/delay.worker.js');
    let gone = false;
    const timer = setTimeout(async () => {
      try {
        const peaks = await waveform(score, waveAt, (task, data) => gone ? null : worker.run(task, data));
        if (!gone) setPicture({ score, waveAt, peaks });
      } catch (error) {
        if (!gone) console.warn('Insert could not read the recording', error);
      } finally { worker.stop(); }
    }, 80);
    return () => { gone = true; clearTimeout(timer); worker.stop(); };
  }, [score, waveAt]);

  useEffect(() => {
    if (!active || from == null || !settings) return undefined;
    const worker = openWorkshop('/worklets/delay/delay.worker.js');
    let gone = false;
    const listen = async () => {
      try {
        const data = await analyze(score, at, from, settings, worker.run, () => gone);
        if (!gone) setResult({ score, from, settings, ...data });
      } catch (error) {
        if (!gone) {
          console.warn('Insert could not listen to this excerpt', error);
          setResult({ score, from, settings, failed: true });
        }
      } finally { worker.stop(); }
    };
    const timer = setTimeout(listen, 250);
    return () => { gone = true; clearTimeout(timer); worker.stop(); };
  }, [score, at, from, settings, analyze, active]);

  return {
    peaks: picture?.score === score && picture?.waveAt === waveAt ? picture.peaks : null,
    measured: result && result.score === score && result.from === from && result.settings === settings ? result : null,
  };
}
