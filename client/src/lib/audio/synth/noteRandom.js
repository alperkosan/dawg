/**
 * The small differences between notes, 0..1. They follow from the note and its number in the song, so a song
 * rendered twice, or as stems, drifts the same way every time.
 */
export function noteRandom(number, midiNote) {
  let state = (number * 128 + midiNote) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
