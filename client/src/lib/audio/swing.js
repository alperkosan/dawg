/**
 * Swing: the hits between the beats come later. Notes keep the place they were written at; they are moved on their
 * way to the speakers, here and nowhere else, so playback, the exported file, the effects that read the song and
 * the channel rack agree to the sample.
 *
 *   pattern.settings.swing     { amount, grid }: amount 0 straight, 1/3 triplets, 0.5 the most; grid 1 for 16ths, 2 for 8ths
 *   instrument.swing           an amount of its own; a drum kit has one for each pad: { [pad note]: amount }
 * What has no amount of its own follows the pattern. The grid always comes from the pattern.
 */
import { padAt } from './instruments/sample/pads.js';
import { toMidi } from './noteExpression.js';
import { cycleWord, cycled } from './rowCycles.js';
import { noteSteps } from '../utils/clipNotes.js';

export const MOST = 0.5;
export const STRAIGHT = Object.freeze({ amount: 0, grid: 1 });

const amountOf = (value) => (Number.isFinite(value) ? Math.min(MOST, Math.max(0, value)) : undefined);
const round = (x) => Math.round(x * 1e9) / 1e9;

/** Shown like on every drum machine: how much of a pair of notes the first one takes, 50 to 75. */
export const toPercent = (amount) => 50 + amount * 50;
export const fromPercent = (percent) => (percent - 50) / 50;

/** What a pattern is set to, whatever was saved. */
export function swingOf(pattern) {
  const saved = pattern?.settings?.swing;
  return saved ? { amount: amountOf(saved.amount) ?? 0, grid: saved.grid === 2 ? 2 : 1 } : STRAIGHT;
}

/** For the settings of a pattern: nothing at all while it is as straight as every pattern starts out. */
export function savedSwing(swing) {
  const { amount, grid } = swingOf({ settings: { swing } });
  return amount || grid !== 1 ? { amount, grid } : undefined;
}

/** For the settings of a channel: its own amount, or those of its pads. */
export function savedOwnSwing(own) {
  if (!own || typeof own !== 'object') return amountOf(own);
  const pads = Object.entries(own).map(([note, amount]) => [note, amountOf(amount)]).filter(([, amount]) => amount !== undefined);
  return pads.length ? Object.fromEntries(pads) : undefined;
}

/** The amount a channel has for itself, on a kit the pad this key plays. Undefined: it follows the pattern. */
export function ownSwing(instrument, note) {
  const own = instrument?.swing;
  return amountOf(own && typeof own === 'object' ? own[padAt(instrument.pads, note)?.note ?? note] : own);
}

/**
 * Where a place in the pattern is heard, in steps. The beat stays; everything up to the off-beat is stretched and
 * the rest pressed together, so notes in between keep their order and small shifts played by hand survive.
 */
export function swung(step, amount, grid = 1) {
  if (!amount) return step;
  const pair = 2 * grid, start = Math.floor(step / pair) * pair, at = (step - start) / grid;
  return start + grid * (at < 1 ? at * (1 + amount) : 1 + amount + (at - 1) * (1 - amount));
}

/** The place that is heard at `step`: the other way round. */
export function unswung(step, amount, grid = 1) {
  if (!amount) return step;
  const pair = 2 * grid, start = Math.floor(step / pair) * pair, at = (step - start) / grid;
  return start + grid * (at < 1 + amount ? at / (1 + amount) : 1 + (at - 1 - amount) / (1 - amount));
}

const listed = (instruments, id) => (Array.isArray(instruments) ? instruments.find((x) => x?.id === id) : instruments?.[id]);
export const placeOf = (note) => Number(note.startTime ?? note.time ?? note.step ?? 0);

/** The amount for each note of a channel; null when all of them stay where they are. */
function amounts(instrument, amount) {
  const own = instrument?.swing;
  if (own && typeof own === 'object') {
    if (!amount && !Object.values(own).some((x) => amountOf(x))) return null;
    return (note) => ownSwing(instrument, Number(toMidi(note.pitch ?? note.note))) ?? amount;
  }
  const all = amountOf(own) ?? amount;
  return all ? () => all : null;
}

/** The swing of one note of a channel in a pattern. */
export const swingAt = (pattern, instrument, note) => amounts(instrument, swingOf(pattern).amount)?.(note) ?? 0;

/** A note at another place, `to`, which ends at `end`. */
export function moveNote(note, to, end) {
  const moved = { ...note, length: round(end - to) };
  if ('duration' in note) moved.duration = moved.length;
  if ('startTime' in note) moved.startTime = to;
  if ('step' in note) moved.step = to;
  if ('time' in note || !('startTime' in note || 'step' in note)) moved.time = to;
  if (note.visualLength > moved.length) moved.visualLength = moved.length;
  return moved;
}

const known = new WeakMap(); // pattern -> { instruments, key, heard }

/** Everything that decides where the notes of this pattern are heard, as a word. Empty: where they are written. */
function wordOf(pattern, instruments, { amount, grid }) {
  let moves = false;
  const words = Object.keys(pattern.data).map((id) => {
    const instrument = listed(instruments, id);
    if (amounts(instrument, amount)) moves = true;
    return `${id}:${JSON.stringify(instrument?.swing ?? null)}${typeof instrument?.swing === 'object' ? JSON.stringify(instrument.pads?.map((pad) => [pad.note, pad.keys])) : ''}`;
  });
  return moves ? `${amount}/${grid}|${words.join('|')}` : '';
}

/**
 * The pattern as it is heard: with the repeats of rows that have a length of their own (rowCycles.js) and with its swing.
 * Without any of both that is the pattern itself, and otherwise the same object as long as nothing changed. A note that
 * moved remembers the step it is written at in `written`.
 * @param {object|Array} instruments by id, or as a list
 */
export function heardPattern(pattern, instruments) {
  if (!pattern?.data || pattern.swung) return pattern;
  const last = known.get(pattern);
  if (last?.instruments === instruments) return last.heard;
  const swing = swingOf(pattern), swings = wordOf(pattern, instruments, swing), cycles = cycleWord(pattern);
  const key = cycles ? `${swings}|${cycles}|${Object.keys(pattern.data).map((id) => JSON.stringify(listed(instruments, id)?.pads?.map((pad) => [pad.note, pad.keys]))).join()}` : swings;
  let heard = last?.key === key ? last.heard : pattern;
  if (key && last?.key !== key) {
    const whole = cycled(pattern, (id) => listed(instruments, id)), data = {};
    for (const [id, notes] of Object.entries(whole.data)) {
      const amount = Array.isArray(notes) && amounts(listed(instruments, id), swing.amount);
      data[id] = !amount ? notes : notes.map((note) => {
        const by = note && amount(note);
        if (!by) return note;
        const from = placeOf(note), to = round(swung(from, by, swing.grid)), length = noteSteps(note), end = swung(from + length, by, swing.grid);
        return Math.abs(to - from) < 1e-9 && Math.abs(end - to - length) < 1e-9 ? note : { ...moveNote(note, to, end), written: note.written ?? from };
      });
    }
    heard = { ...whole, data, swung: true };
  }
  known.set(pattern, { instruments, key, heard });
  return heard;
}

let lastSong = null;
/** All patterns of a song as they are heard. */
export function heardPatterns(patterns, instruments) {
  if (lastSong?.patterns === patterns && lastSong.instruments === instruments) return lastSong.heard;
  let moved = false;
  const heard = Object.fromEntries(Object.entries(patterns || {}).map(([id, pattern]) => {
    const own = heardPattern(pattern, instruments);
    if (own !== pattern) moved = true;
    return [id, own];
  }));
  const before = lastSong?.heard, ids = Object.keys(heard);
  const same = before && ids.length === Object.keys(before).length && ids.every((id) => before[id] === heard[id]);
  lastSong = { patterns, instruments, heard: !moved ? patterns : same ? before : heard };
  return lastSong.heard;
}

/** Every setting that moves notes in these patterns, as a word to compare. */
export const swingWord = (patterns, instruments) => JSON.stringify([
  patterns.map((pattern) => [pattern?.settings?.swing || 0, cycleWord(pattern || {})]),
  instruments.filter((x) => x?.swing !== undefined).map((x) => [x.id, x.swing]),
]);
