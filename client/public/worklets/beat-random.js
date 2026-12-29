// Address each decision independently so a seek needs no earlier draws.
export function beatRandom(index, salt = 0) {
  let h = Math.imul(index ^ Math.imul(salt + 1, 7919), 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

// Granular effects keep their live randomness. An export starts the same
// independent sequence for this insert every time.
export function renderRandom(seed) {
  if (seed === undefined) return Math.random;
  let step = 0;
  return () => beatRandom(step++, seed);
}
