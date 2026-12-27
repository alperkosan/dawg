/** Plain numbers about a take, for the picture: peaks, and what a kick looked like before it was changed. */
const kept = new WeakMap();

/** One value per ms: the largest in it. */
export function peaksOf(x, rate) {
  const step = rate / 1000, y = new Float32Array(Math.floor(x.length / step));
  for (let i = 0; i < y.length; i++) { let top = 0; for (let j = Math.floor(i * step), end = Math.min(x.length, Math.floor((i + 1) * step)); j < end; j++) { const v = Math.abs(x[j]); if (v > top) top = v; } y[i] = top; }
  return y;
}
export function kickPeaks(take) {
  if (!kept.has(take)) kept.set(take, peaksOf(take.kick, take.rate));
  return kept.get(take);
}
/** ms until a hit is no longer seen. */
export function endOf(peaks, { at, gap }) {
  const from = Math.round(at), hit = peaks.subarray(from, from + Math.min(600, Math.round(gap)));
  let top = 0, end = 0;
  for (const v of hit) if (v > top) top = v;
  hit.forEach((v, i) => { if (v > 0.06 * top) end = i; });
  return end;
}

/** Where a beat of what was listened to lies, in ms. */
export const msAt = ({ laid, bpm }, beat) => (laid?.tempo ? laid.tempo.secondsAt(beat) * 1000 : (beat * 60000) / bpm);

/** The same passages at the same speed (a moved tempo is in the key): a picture of one take fits another. */
export const signOf = (laid, bpm) => (laid ? `${bpm}|${laid.passages.map((p) => `${p.key}:${p.at}`).join()}` : '');

/** Is the start of the bass covered by the ring of the kick, not once but as a rule? */
export const isCovered = (heard) => { const meets = heard.hits.filter((h) => h.meets); return meets.filter((h) => h.covered).length > 0.3 * meets.length; };
