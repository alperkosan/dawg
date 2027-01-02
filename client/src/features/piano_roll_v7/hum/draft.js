/** From what was sung to notes of the pattern. Everything here can be asked again with other wishes after the take. */
import { SCALES, NOTE_NAMES } from '@/lib/music/ScaleSystem';

/** How the seven notes of a key are used in songs, from its root on (Krumhansl and Kessler) */
const USE = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

/** @returns {{ root: number, scaleType: string } | null} the key a melody is probably in; null when it says too little */
export function keyOf(notes) {
  const time = Array(12).fill(0);
  for (const { start, end, pitch } of notes) time[((pitch % 12) + 12) % 12] += end - start;
  if (notes.length < 4 || time.filter(Boolean).length < 3) return null;
  const even = (list) => { const mean = list.reduce((a, b) => a + b, 0) / 12, off = list.map((x) => x - mean), size = Math.hypot(...off); return off.map((x) => x / size); };
  const heard = even(time);
  let best = null;
  for (const [scaleType, use] of Object.entries(USE)) {
    const wanted = even(use);
    for (let root = 0; root < 12; root++) {
      const fit = heard.reduce((sum, x, i) => sum + x * wanted[(i - root + 12) % 12], 0);
      if (!best || fit > best.fit) best = { root, scaleType, fit };
    }
  }
  return { root: best.root, scaleType: best.scaleType };
}

export const keyName = ({ root, scaleType }) => `${NOTE_NAMES[root]} ${SCALES[scaleType].name.replace('Natural ', '')}`;

export const isInKey = (pitch, key) => SCALES[key.scaleType].intervals.includes((((pitch - key.root) % 12) + 12) % 12);

/** The nearest note of the key; between two, the one that was sung closer to cannot be known: the lower one. */
const intoKey = (pitch, key) => [0, -1, 1, -2, 2].map((by) => pitch + by).find((p) => isInKey(p, key)) ?? pitch;

/** Whoever sings along is early or late as a whole. How much, in parts of the grid, or 0 when it is not the same for all. */
function habit(places) {
  let re = 0, im = 0;
  for (const p of places) { re += Math.cos(2 * Math.PI * p); im += Math.sin(2 * Math.PI * p); }
  return Math.hypot(re, im) > 0.5 * places.length ? Math.atan2(im, re) / (2 * Math.PI) : 0;
}

/**
 * @param {{ start: number, end: number, pitch: number, velocity: number }[]} sung seconds from the first beat on
 * @param {{ startStep?: number, bpm: number, grid: number, octave?: number, key?: object | null }} wish `grid` in steps, 0: as it was sung
 * @returns {{ id: string, startTime: number, length: number, pitch: number, velocity: number }[]}
 */
export function draftNotes(sung, { startStep = 0, bpm, grid, octave = 0, key = null }) {
  const step = 15 / bpm, off = grid ? habit(sung.map((n) => n.start / step / grid)) * grid : 0, notes = [];
  for (const [i, n] of sung.entries()) {
    const begins = n.start / step - off, ends = n.end / step - off, next = sung[i + 1];
    const pitch = (key ? intoKey(n.pitch, key) : n.pitch) + 12 * octave;
    if (pitch < 0 || pitch > 127) continue;
    let startTime = Math.max(0, begins), end = Math.max(startTime + 0.1, ends);
    if (grid) {
      startTime = Math.max(0, Math.round(begins / grid) * grid);
      const last = notes.at(-1);
      if (last && startTime <= last.at) { // two notes on one line of the grid: a real one moves on, a short one was an ornament
        if (ends - begins < 0.6 * grid) continue;
        startTime = last.at + grid;
      }
      // Sung on into the next note: they touch
      const held = next && next.start - n.end < 0.12 ? next.start / step - off : ends;
      end = Math.max(startTime + grid, Math.round(held / grid) * grid);
    }
    const last = notes.at(-1);
    if (last && last.at + last.length > startTime) last.length = startTime - last.at;
    notes.push({ id: `${Math.round(n.start * 100)}:${n.pitch}`, at: startTime, length: end - startTime, pitch, velocity: n.velocity });
  }
  const round = (x) => Math.round(x * 1000) / 1000;
  return notes.filter((n) => n.length > 0.02).map(({ id, at, length, pitch, velocity }) => ({ id, startTime: round(startStep + at), length: round(length), pitch, velocity }));
}

/** The octave in which a voice comes closest to what the instrument already plays; nobody can hum a bass line where it belongs. */
export function octaveFor(sung, written) {
  if (!sung.length || !written.length) return 0;
  const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
  return Math.round((middle(written) - middle(sung.map((n) => n.pitch))) / 12);
}
