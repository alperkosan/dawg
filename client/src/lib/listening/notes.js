/** Which notes sound on which step, and what one recording has that another has not. */
import { clamp, dB } from './numbers.js';
import { HIGH, LOW, PER_NOTE, ROWS, SILENT } from './soundMap.js';
import { STEPS, secondOf, stepSeconds } from './grid.js';

const OVERTONES = [12, 19, 24, 28, 31, 34, 36]; // semitones above the note they belong to
const TO = 96; // above C7 there are hardly notes, only what makes them bright

/** Power of every semitone during every step: `rows[step][note - LOW]` in dB. Steps count from the first of these bars. */
export function stepNotes(map, grid, bar, bars) {
  const column = (second) => Math.round((second - map.from) / map.step);
  return Array.from({ length: bars * STEPS }, (_, step) => {
    const begin = secondOf(grid, bar, step), a = clamp(column(begin + 0.15 * stepSeconds(grid)), 0, map.columns - 1), b = clamp(column(begin + 1.05 * stepSeconds(grid)), a + 1, map.columns);
    return Float32Array.from({ length: TO - LOW + 1 }, (_, n) => {
      let most = SILENT;
      for (let row = Math.max(0, n * PER_NOTE - 1); row <= Math.min(ROWS - 1, n * PER_NOTE + 1); row++) {
        let sum = 0;
        for (let c = a; c < b; c++) sum += 10 ** (map.level[c * ROWS + row] / 10);
        most = Math.max(most, dB(sum / (b - a)));
      }
      return most;
    });
  });
}

/** The notes of one step, the strongest first: [{ note, level, over }]. `over`: the lower note it is probably an overtone of. */
export function notesOf(levels, { floor, near = 24 } = {}) {
  const top = Math.max(...levels), least = Math.max(floor ?? SILENT, top - near), found = [];
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] < least || levels[i] < (levels[i - 1] ?? SILENT) || levels[i] <= (levels[i + 1] ?? SILENT)) continue;
    const note = LOW + i, of = found.find((low) => OVERTONES.includes(note - low.note) && low.level > levels[i] - 6);
    found.push({ note, level: levels[i], over: of ? of.note : null });
  }
  return found.sort((a, b) => b.level - a.level);
}

/**
 * Notes that one has and the other has not, step after step. Both are brought to the same loudness first: `gain` is added to `mine`.
 * @returns {{ step: number, note: number, amount: number, over: number | null, steps: number }[]} `amount` below 0: missing in mine.
 *   A note that is held is one finding, `steps` long. The clearest first.
 */
export function compareNotes(mine, theirs, gain = 0, { least = 10 } = {}) {
  const loud = (list) => list.reduce((most, step) => Math.max(most, ...step), SILENT), floor = loud(theirs) - 26, open = new Map(), found = [];
  const near = (levels, i) => Math.max(levels[i - 1] ?? SILENT, levels[i], levels[i + 1] ?? SILENT);
  for (let step = 0; step < Math.min(mine.length, theirs.length); step++) {
    const own = mine[step].map((v) => v + gain), now = new Map();
    for (const [has, other, sign] of [[theirs[step], own, -1], [own, theirs[step], 1]]) {
      for (const { note, level, over } of notesOf(has, { floor, near: 12 })) {
        const amount = level - near(other, note - LOW);
        if (amount >= least) now.set(sign * note, { step, note, amount: sign * Math.min(amount, 40), level, over, steps: 1 });
      }
    }
    for (const [key, entry] of now) {
      const before = open.get(key);
      if (before) { before.steps++; if (Math.abs(entry.amount) > Math.abs(before.amount)) before.amount = entry.amount; before.level = Math.max(before.level, entry.level); now.set(key, before); } else found.push(entry);
    }
    open.clear(); for (const [key, entry] of now) open.set(key, entry);
  }
  const clear = (f) => (Math.abs(f.amount) + f.level - floor) * (f.over === null ? 1 : 0.5) + Math.min(8, 2 * f.steps);
  return found.sort((a, b) => clear(b) - clear(a));
}

export const NOTES_TO = Math.min(TO, HIGH);
