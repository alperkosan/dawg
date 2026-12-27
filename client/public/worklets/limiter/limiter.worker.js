import { arrival, behind, near, notePeaks, onsets, point } from './measure.js';

const sounds = new Map(); // id -> { sound, rate, hits, before }

const tasks = {
  /** `find`: hits are looked for in the sound itself. The answer says how it arrives, to one worker of several. */
  open({ id, sound, rate, hits, find, notes, tell }) {
    const list = find ? onsets(sound, rate) : hits, kept = { sound, rate, hits: list, before: null };
    sounds.set(id, kept);
    return tell ? { ...arrival(sound, rate), hits: list, peaks: notes ? notePeaks(sound, list, rate) : null } : null;
  },
  point({ id, settings, before, notes, moves }) { const { sound, rate, hits } = sounds.get(id); return point(sound, hits, settings, rate, before, { notes, moves }); },
  near({ id, from, to, settings, moves }) { const { sound, rate } = sounds.get(id); return near(sound, from, to, settings, rate, moves); },
  behind({ id, settings, next }) { const { sound, rate } = sounds.get(id); return behind(sound, settings, next, rate); },
  close({ id }) { sounds.delete(id); },
};

globalThis.onmessage = ({ data: { no, task, data } }) => {
  try { globalThis.postMessage({ no, result: tasks[task](data) }); } catch (error) { globalThis.postMessage({ no, error: String(error?.stack || error) }); }
};
