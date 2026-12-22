/** Loudness helpers shared by Limiter, Clipper and Maximizer. */
import { useMemo } from 'react';

/** Loudness over the last three seconds, from the 400 ms values a processor posts 15 times a second. */
export function useShortTerm() {
  return useMemo(() => {
    const recent = [];
    return {
      add(lufs) {
        recent.push(lufs > -70 ? 10 ** (lufs / 10) : 0);
        if (recent.length > 45) recent.shift();
      },
      value() {
        const sum = recent.reduce((a, b) => a + b, 0);
        return sum > 0 ? Math.max(-70, 10 * Math.log10(sum / recent.length)) : -70;
      },
    };
  }, []);
}

export const showLufs = (x) => (x > -60 ? x.toFixed(1) : '–');
export const showCut = (db) => (db < 0.05 ? '0.0' : `-${db.toFixed(1)}`);
