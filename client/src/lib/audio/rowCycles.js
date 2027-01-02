/**
 * Rows that repeat by themselves: a hat of 5 steps over a beat of 16 falls somewhere else in every bar and meets the beat
 * again after five of them. Only the length is kept. What is written after it stays there unheard, for when it goes away.
 *
 *   pattern.settings.cycles    { [channel]: steps }, on a drum kit { [channel]: { '*': steps, [pad note]: steps } }
 *
 * The notes are written out where swing moves them (swing.js), before it does: so playback, files, effects that study the
 * song and the rack hear the same, and a repeated hit swings by the place it is heard at. A clip begins the count anew.
 */
import { originalOf } from './effects/make-room/settings.js';
import { padAt } from './instruments/sample/pads.js';
import { toMidi } from './noteExpression.js';

const SHORTEST = 2;
/** The lengths to choose from, in steps: those that do not fit into a bar, and the ones that do */
export const CYCLES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20, 24];
/** Steps after which everything begins again at the latest, 96 bars: 5, 7 and 11 over 16 would take 385 */
const LONGEST = 1536;

const valid = (steps) => (Number.isInteger(steps) && steps >= SHORTEST && steps <= 256 ? steps : undefined);
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const startOf = (note) => Number(note.startTime ?? note.time ?? note.step ?? 0);

/** The length a row repeats after, `pad`: of a pad of a kit. Undefined: with the pattern */
export function cycleOf(pattern, instrumentId, pad = null) {
  const own = pattern?.settings?.cycles?.[originalOf(instrumentId)];
  return valid(own && typeof own === 'object' ? own[pad] ?? own['*'] : own);
}

/** For the settings of a pattern, whatever was saved. Undefined while no row has a length of its own. */
export function savedCycles(cycles) {
  const rows = Object.entries(cycles && typeof cycles === 'object' ? cycles : {}).map(([id, own]) => {
    if (!own || typeof own !== 'object') return [id, valid(own)];
    const pads = Object.entries(own).filter(([, steps]) => valid(steps));
    return [id, pads.length ? Object.fromEntries(pads) : undefined];
  }).filter(([, own]) => own);
  return rows.length ? Object.fromEntries(rows) : undefined;
}

/** The cycles of a pattern with this one changed. `steps` null: with the pattern. For a whole channel its pads follow. */
export function withCycle(cycles, instrumentId, steps, pad = null) {
  const own = cycles?.[instrumentId], next = pad === null ? steps : { ...(own && typeof own === 'object' ? own : own && { '*': own }), [pad]: steps };
  return savedCycles({ ...cycles, [instrumentId]: next });
}

const moved = (note, by) => {
  const next = { ...note, written: note.written ?? startOf(note), repeat: by };
  for (const key of ['startTime', 'time', 'step']) if (typeof note[key] === 'number') next[key] = note[key] + by;
  return next;
};

/** What decides over the repeats of this pattern, as a word. Empty: there are none. */
export const cycleWord = ({ settings } = {}) => (settings?.cycles ? `${settings.length || ''}${JSON.stringify(settings.cycles)}` : '');

/**
 * The pattern with its repeats written out, as long as it takes until all rows begin together again. `period` keeps the length
 * it has in the rack. A repeat knows how far it is from the note it comes from (`repeat`) and where that is written.
 * The pattern itself when nothing repeats.
 * @param {(id: string) => object} instrumentOf
 */
export function cycled(pattern, instrumentOf) {
  const period = pattern.settings?.length || pattern.length || 64;
  if (!pattern.settings?.cycles) return pattern;
  const steps = new Map(), rows = Object.entries(pattern.data).filter(([, notes]) => Array.isArray(notes));
  for (const [id, notes] of rows) {
    const pads = instrumentOf(id)?.pads;
    for (const note of notes) {
      const own = note && cycleOf(pattern, id, pads ? padAt(pads, Number(toMidi(note.pitch ?? note.note)))?.note : null);
      if (own && own < period) steps.set(note, own);
    }
  }
  if (!steps.size) return pattern;
  let full = period;
  for (const own of new Set(steps.values())) full = (full / gcd(full, own)) * own;
  if (full > LONGEST) full = Math.max(1, Math.floor(LONGEST / period)) * period;
  const data = { ...pattern.data };
  for (const [id, notes] of rows) data[id] = notes.flatMap((note) => {
    if (!note) return [];
    const every = steps.get(note) || period, out = [], at = startOf(note);
    if (at >= every) return steps.has(note) ? out : [note];
    for (let by = 0; at + by < full; by += every) out.push(by ? moved(note, by) : note);
    return out;
  });
  return { ...pattern, data, settings: { ...pattern.settings, length: full }, period };
}

const shown = new WeakMap();
/** The pattern with its repeats, to be drawn: the same object as long as nothing changed. */
export function withRepeats(pattern, instruments) {
  if (!pattern?.settings?.cycles) return pattern;
  const last = shown.get(pattern);
  if (last?.instruments === instruments) return last.whole;
  const whole = cycled(pattern, (id) => instruments.find((each) => each.id === id));
  shown.set(pattern, { instruments, whole });
  return whole;
}

/** One pass of a heard pattern, as long as the rack shows it: a file of the pattern alone. */
export function onePass(pattern) {
  if (!pattern?.period) return pattern;
  const { period, ...rest } = pattern;
  return { ...rest, data: Object.fromEntries(Object.entries(pattern.data).map(([id, notes]) => [id, Array.isArray(notes) ? notes.filter((note) => startOf(note) < period) : notes])), settings: { ...pattern.settings, length: period } };
}
