/** From what was sung to notes of the pattern. Everything here can be asked again with other wishes after the take. */
import { isInKey } from '@/lib/listening/key';
import { SCALES, NOTE_NAMES } from '@/lib/music/ScaleSystem';

export const keyName = ({ root, scaleType }) => `${NOTE_NAMES[root]} ${SCALES[scaleType].name.replace('Natural ', '')}`;

/** The note of the key that is closest to where the voice was */
const intoKey = ({ pitch, sung = pitch }, key) => [0, -1, 1, -2, 2].map((by) => pitch + by).filter((p) => isInKey(p, key))
  .reduce((best, p) => (Math.abs(p - sung) < Math.abs(best - sung) ? p : best));

/** Whoever sings along is early or late as a whole. How much, in parts of the grid, or 0 when it is not the same for all. */
function habit(places) {
  let re = 0, im = 0;
  for (const p of places) { re += Math.cos(2 * Math.PI * p); im += Math.sin(2 * Math.PI * p); }
  return Math.hypot(re, im) > 0.5 * places.length ? Math.atan2(im, re) / (2 * Math.PI) : 0;
}

/**
 * @param {{ start: number, end: number, pitch: number, sung?: number, velocity: number }[]} sung seconds from the first beat on
 * @param {{ startStep?: number, bpm: number, grid: number, octave?: number, key?: object | null }} wish `grid` in steps, 0: as it was sung
 * @returns {{ id: string, startTime: number, length: number, pitch: number, velocity: number }[]}
 */
export function draftNotes(sung, { startStep = 0, bpm, grid, octave = 0, key = null }) {
  const step = 15 / bpm, off = grid ? habit(sung.map((n) => n.start / step / grid)) * grid : 0, notes = [];
  for (const [i, n] of sung.entries()) {
    const begins = n.start / step - off, ends = n.end / step - off, next = sung[i + 1];
    const pitch = (key ? intoKey(n, key) : n.pitch) + 12 * octave;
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
