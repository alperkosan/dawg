/**
 * How the layers of a sound are mixed at a distance, and how loud that is.
 * Order everywhere: near, far, echo, room, breath, air.
 */
const db = (x) => 10 ** (x / 20);

/** One number, 0 near to 1 far, carries every layer. */
export function shares({ recipe, off, distance: d, home, air }) {
  const { trace: T, colour: C, breath: B } = recipe;
  return [
    db(-17 * d ** 1.35 + (C.dry ?? 0) * Math.min(1, d * 1.6)),
    0.1 + 0.95 * Math.sin((Math.PI / 2) * d),
    (off.trace ? 0 : T.echoGain ?? 0.5) * (0.22 + 0.78 * d),
    (off.trace ? 0 : T.roomGain ?? 0.6) * (0.16 + 0.94 * d ** 1.1),
    (off.breath ? 0 : B.amount ?? 0.8) * (0.7 + 0.3 * d),
    off.trace || !air ? 0 : (T.air ?? 1) * db(Math.min(6, (d - home) * 13)), // 31 dB under the melody where the sound is at home
  ];
}

/** Loudness of a mix from the powers of its pairs of layers, see measure.js. */
export function mixLoudness(pairs, gains) {
  let power = 0, k = 0;
  for (let i = 0; i < 5; i++) for (let j = i; j < 5; j++) power += (i === j ? 1 : 2) * gains[i] * gains[j] * pairs[k++];
  return -0.691 + 10 * Math.log10(Math.max(power, 1e-12));
}

/**
 * The gains for the processor. Every melody goes into the engines at -20 LUFS, whatever level its channel has, and comes out
 * as loud as it went in. `pairs` was measured on this melody, or is the average of many (levels.js).
 */
export function levelsFor(sound, { loudness, pairs, side = 1 }) {
  const mix = shares(sound), into = db(Math.max(-24, Math.min(40, -20 - loudness)));
  const makeup = db(Math.max(-30, Math.min(30, -20 - mixLoudness(pairs, mix)))) / into;
  return { input: into, side, gains: mix.map((g, i) => (i === 5 ? g / into : g * makeup)) };
}
