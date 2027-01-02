import { SCALES } from '@/lib/music/ScaleSystem';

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

export const isInKey = (pitch, key) => SCALES[key.scaleType].intervals.includes((((pitch - key.root) % 12) + 12) % 12);
