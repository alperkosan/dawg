/**
 * What the notes of a melody say: where something is struck, where a phrase begins and where the harmony changes.
 * Notes are { t, d, m, s }: beat, length in beats, MIDI number, strength 0..1. `beats` is the length of the pattern, which is
 * read as a loop: its first note follows its last.
 */
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

/** Notes that begin within 35 ms are one stroke. */
export function strokesOf(notes, bpm) {
  const near = (0.035 * bpm) / 60, strokes = [];
  for (const n of [...notes].sort((a, b) => a.t - b.t || a.m - b.m)) {
    const last = strokes.at(-1);
    if (last && n.t - last.t < near) { last.s = Math.max(last.s, n.s); last.notes.push(n); } else strokes.push({ t: n.t, s: n.s, notes: [n] });
  }
  return strokes;
}

/** Fast figures leave little room: fewer phrases, and what sounds under a breath steps back further. */
export function isDense(strokes, bpm, beats) {
  if (strokes.length < 2) return false;
  const gaps = strokes.map((v, i) => (i ? v.t - strokes[i - 1].t : v.t + beats - strokes.at(-1).t)).sort((a, b) => a - b);
  return (gaps[gaps.length >> 1] * 60) / bpm < 0.36;
}

/** A phrase begins after a rest, or on the bar when nothing else tells. At least 1.4 s apart, 3.4 s in a dense figure. */
export function phrasesOf(strokes, bpm, beats) {
  const n = strokes.length;
  if (!n) return [];
  const gaps = strokes.map((v, i) => (i ? v.t - strokes[i - 1].t : v.t + beats - strokes[n - 1].t));
  const middle = [...gaps].sort((a, b) => a - b)[n >> 1], dense = isDense(strokes, bpm, beats);
  const apart = dense ? Math.max(beats >= 32 ? 12 : 8, (3.4 * bpm) / 60) : Math.max(3, (1.4 * bpm) / 60);
  const lastEnd = (i) => Math.max(...strokes.slice(Math.max(0, i - 12), i).flatMap((v) => v.notes.map((q) => q.t + q.d)), i ? -9 : strokes[n - 1].t - beats + 0.5);
  const points = strokes.map((v, i) => {
    const bar = Math.abs(v.t / 4 - Math.round(v.t / 4)) < 0.03, second = bar && Math.round(v.t / 4) % 2 === 0, rest = v.t - lastEnd(i);
    return (rest > 0.25 ? Math.min(1.2, 0.4 + rest) : clamp((gaps[i] / Math.max(0.5, middle) - 1) * 0.35, 0, 0.6))
      + (bar ? 0.6 : 0) + (second ? 0.5 : 0) + (v.notes.length > 2 ? 0.4 : 0) + v.s * 0.3;
  });
  const chosen = [];
  for (const i of points.map((_, k) => k).sort((a, b) => points[b] - points[a] || a - b)) {
    if (chosen.length && (points[i] < 1.05 || (dense && chosen.length >= Math.max(2, Math.round(beats / 16))))) break;
    if (chosen.every((j) => { const d = Math.abs(strokes[i].t - strokes[j].t); return Math.min(d, beats - d) >= apart - 0.01; })) chosen.push(i);
  }
  return chosen.map((i) => strokes[i].t).sort((a, b) => a - b);
}

/** Beats on which other notes sound than in the two beats before, or on which the held bass moves. */
export function chordsOf(notes, beats) {
  const size = Math.max(2, Math.ceil(beats)), wrap = (b) => ((b % size) + size) % size;
  const chroma = Array.from({ length: size }, () => new Float64Array(12));
  for (const n of notes) {
    for (let b = Math.floor(n.t); b < Math.min(n.t + n.d, n.t + size); b++) {
      const share = Math.min(b + 1, n.t + n.d) - Math.max(b, n.t);
      if (share > 0.05) chroma[wrap(b)][((Math.round(n.m) % 12) + 12) % 12] += share * n.s * (n.m < 55 ? 1.8 : 1);
    }
  }
  const held = notes.filter((n) => n.d >= 1.9);
  const bass = Array.from({ length: size }, (_, b) => { const l = held.filter((n) => n.t <= b + 0.1 && n.t + n.d > b + 0.5); return l.length ? Math.min(...l.map((n) => n.m)) % 12 : null; });
  const two = (b) => chroma[wrap(b)].map((v, k) => v + chroma[wrap(b + 1)][k]);
  const likeness = (a, b) => { let s = 0, x = 1e-9, y = 1e-9; a.forEach((v, i) => { s += v * b[i]; x += v * v; y += b[i] * b[i]; }); return s / Math.sqrt(x * y); };
  const sounds = (b) => two(b).some((v) => v > 0), changes = [];
  /** The harmony before `b`, however long ago it was: a rest is not a new chord, and must not end the trace of the last one. */
  const earlier = (b, has) => { for (let k = 1; k <= size; k++) if (has(wrap(b - k))) return wrap(b - k); return null; };
  for (let b = 0; b < size; b += 2) {
    if (!sounds(b)) continue;
    const last = earlier(b - 1, (k) => sounds(k)), below = earlier(b, (k) => bass[k] !== null);
    if (last === null) continue;
    const other = 1 - likeness(two(b), two(last)), walks = bass[b] !== null && below !== null && bass[b] !== bass[below];
    if (walks ? other > 0.1 : other > (b % 4 ? 0.8 : 0.5)) changes.push(b);
  }
  return changes.length > 1 ? changes : [];
}

/** Everything at once, in beats of the pattern. */
export function read(notes, bpm, beats) {
  const strokes = strokesOf(notes.filter((n) => n.t >= 0 && n.t < beats), bpm);
  return { strokes: strokes.map((s) => s.t), phrases: phrasesOf(strokes, bpm, beats), chords: chordsOf(notes, beats), dense: isDense(strokes, bpm, beats) };
}

/** Where a beat of the song is heard when every turn of `cycle` beats is played at `rate`; null when it is lost. */
export function slowed(beat, { cycle, rate = 0.5 }) {
  const start = Math.floor(beat / cycle + 1e-9) * cycle, later = (beat - start) / rate;
  return later < cycle - 0.02 ? start + later : null;
}

/** The kind of melody, for the sound a new Buğu starts with. */
export function suits(notes, bpm, beats) {
  if (!notes.length) return 'street';
  const strokes = strokesOf(notes, bpm), length = notes.reduce((s, n) => s + n.d, 0) / notes.length, height = notes.reduce((s, n) => s + n.m, 0) / notes.length;
  const chords = strokes.filter((s) => s.notes.length > 2).length / strokes.length;
  if (isDense(strokes, bpm, beats)) return height > 74 ? 'shore' : 'ferry';
  if (height > 78) return 'frost';
  if (chords > 0.5) return length > 3 ? 'snow' : 'street';
  if (length > 3) return 'ferry';
  return height < 55 ? 'lake' : 'street';
}
