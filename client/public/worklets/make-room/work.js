/** What takes more than a moment: listening to a song, measuring what is heard after every change, trying other kicks. */
import { kindOf } from './kind.js';
import { BEFORE, PAD, SPAN, audible, kickLine, padded } from './picture.js';
import { render } from './room.js';
import { clean, curve, findHits, listen, lows, middle, moments, pushes, solve } from './solve.js';
import { lufs, setRate } from '../result/measure.js';

const songs = new Map(); // who asked -> { rate, bass, kick, heard, found, lines }
const quarter = (list) => { const l = list.filter(Number.isFinite).sort((a, b) => a - b); return l[Math.floor(l.length * 0.25)]; };
const plus = (x, y) => { const z = new Float32Array(Math.min(x.length, y.length)); for (let i = 0; i < z.length; i++) z[i] = x[i] + y[i]; return z; };

function hear(rate, bass, kick, like = null, answer = null) {
  const heard = listen([bass], [kick], rate), found = answer || solve(heard);
  // Kept for as long as a window may ask: single precision is enough to measure, and a bass is kept once
  heard.K = Float32Array.from(heard.K);
  heard.B = like && like.bottom === heard.bottom ? like.B : Float32Array.from(heard.B);
  return { rate, heard, found, padded: padded(heard.k, rate), lines: new Map() };
}
const told = ({ heard: a, found }) => ({ found, hits: a.hits.map(({ at, gap, how, peak }) => ({ at, gap, how, peak })), both: a.both, low: a.bottom });

/** A bass and its kick, mono, as they meet: what is wrong and what to do. `like`: a song with the same bass, sent before; `found`: the answer, when it is known. */
export function song({ id, rate, bass, kick, like, found }) {
  const other = songs.get(like)?.heard, s = hear(rate, other?.b || bass, kick, other, found);
  songs.set(id, s);
  return told(s);
}

/** Only the answer, for a sound that is being tried. */
export const tried = ({ rate, bass, kick }) => told(hear(rate, bass, kick));

export function forget({ id }) { songs.delete(id); return null; }

/** Hits between two samples of a recording, as a recording of their own. */
function part(a, from, to) {
  const inside = (i) => a.hits[i].at >= from && a.hits[i].at < to, list = a.hits.map((_, i) => i).filter(inside), place = new Map(list.map((i, k) => [i, k])), only = (l) => l.filter((i) => place.has(i)).map((i) => place.get(i));
  return { ...a, list, hits: list.map((i) => ({ ...a.hits[i], at: a.hits[i].at - from })), kick: list.map((i) => a.kick[i]), low: list.map((i) => a.low[i]), both: only(a.both), held: only(a.held), b: a.b.subarray(from, to), k: a.k.subarray(from, to), K: a.K.subarray(from, to), B: a.B.subarray(from, to) };
}

/**
 * What these settings make of the song, or of the hits between `from` and `to`; those also get their lines.
 * low, tail: dB the kick stands above the bass at the hit and in its ring. hits: { over, push }. gain: how loud the bass has
 * to be without the effect for the same loudness.
 */
export function measure({ id, settings, from = null, to = null }) {
  const s = songs.get(id);
  if (!s) return null;
  const { rate, heard, found } = s, lead = from === null ? 0 : Math.min(from, Math.round(0.7 * rate)), a = from === null ? heard : part(heard, from - lead, to);
  const on = settings.depth > 0 || settings.align > 0, r = on ? render([a.b], [a.k], settings, rate, { known: found.known }) : { out: [a.b], turns: [] };
  const [out] = r.out, B = lows(out, rate, heard.bottom || 28), low = moments(B, a.hits, rate), P = pushes(a, B), push = new Map(P.list.map((q) => [q.i, q.gain]));
  const result = {
    hits: a.hits.map((_, i) => ({ over: a.kick[i].head - low[i].head, push: push.get(i) ?? 0 })),
    over: quarter(a.both.map((i) => a.kick[i].head - low[i].head)), tail: middle(a.held.map((i) => a.kick[i].tail - low[i].tail)),
    clear: Math.round(clean(a, low, P) * P.list.length), all: P.list.length, eaten: P.eaten,
  };
  if (from === null) {
    setRate(rate);
    const aim = lufs(plus(out, a.k)), dry = (g) => { const x = plus(a.k, a.k); for (let i = 0; i < x.length; i++) x[i] = a.k[i] + a.b[i] * g; return lufs(x); };
    let g0 = 1, v0 = dry(1), g = 1;
    if (on && Math.abs(v0 - aim) > 0.02) for (let i = 0, g1 = 10 ** ((aim - v0) / 20); i < 4; i++) { const v1 = dry(g1), next = v1 === v0 ? g1 : g1 + ((aim - v1) * (g1 - g0)) / (v1 - v0); g = g1; if (Math.abs(aim - v1) < 0.02) break; g0 = g1; v0 = v1; g1 = Math.min(4, Math.max(0.1, next)); }
    return { ...result, gain: g };
  }
  const by = padded(out, rate), ky = padded(a.k, rate), sum = plus(by, ky), turn = (t) => { let d = 0; for (const [i, q] of r.turns) if (i <= t) d = q; return d; };
  result.lines = a.list.map((i, k) => {
    const q = a.hits[k], at = (PAD - BEFORE) * rate + q.at, bass = curve(by, at, SPAN, rate, heard.bottom || 28);
    if (!s.lines.has(i)) s.lines.set(i, kickLine(s.padded, heard.hits[i].at, rate, heard.bottom));
    return { bass, kick: audible(s.lines.get(i), bass, curve(sum, at, SPAN, rate, heard.bottom || 28)), turn: turn(q.at - 0.62 * rate) };
  });
  return { ...result, list: a.list };
}

export const kinds = ({ sounds }) => sounds.map(({ id, x, rate }) => ({ id, ...kindOf(x, rate) }));

// ---- other kicks for this bass

const BANDS = [[30, 80], [80, 160], [160, 400], [400, 1200], [1200, 4000], [4000, 12000]];
const power = (x) => { let t = 0; for (const v of x) t += v * v; return t / x.length; };
function colour(x, rate) {
  return BANDS.map(([lo, hi]) => {
    const y = Float64Array.from(x);
    for (const [f, low] of [[lo, 0], [hi, 1]]) {
      const o = (2 * Math.PI * f) / rate, c = Math.cos(o), al = Math.sin(o) / Math.SQRT2, a = 1 + al, k = (low ? 1 - c : 1 + c) / 2 / a;
      let u = 0, v = 0;
      for (let i = 0; i < y.length; i++) { const s = y[i], q = k * s + u; u = (low ? 2 : -2) * k * s + ((2 * c) / a) * q + v; v = k * s - ((1 - al) / a) * q; y[i] = q; }
    }
    return 10 * Math.log10(power(y) + 1e-14);
  });
}
const apart = (a, b) => { const d = a.map((v, i) => v - b[i]), m = d.reduce((t, v) => t + v, 0) / d.length; return Math.sqrt(d.reduce((t, v) => t + (v - m) ** 2, 0) / d.length); };
/** One sound at every hit; the next hit cuts the one before. */
function lay(shot, at, strength, n) {
  const y = new Float32Array(n);
  at.forEach((from, k) => { const end = Math.min(n, at[k + 1] ?? n); for (let i = 0; from + i < end && i < shot.length; i++) y[from + i] += shot[i] * strength[k] * Math.min(1, (end - from - i) / 60); });
  return y;
}

/**
 * Up to three kicks that suit this bass, closest in colour to the one it has. `shots`: { id, x }, each one hit through the
 * channel; `ownShot`, `own`: the same of the kick it has, and what it plays; `rest`: the kicks that stay. Equal loudness,
 * the real solver. `clear`: the share of clear hits it has to beat.
 */
export function suiting({ rate, bass, shots, own, ownShot, rest, clear = 0 }) {
  const n = own.length, at = findHits(own, rate).list;
  if (!at.length) return [];
  const late = findHits(ownShot, rate).list[0]?.at ?? 0, top = Math.max(...at.map((q) => q.peak)), places = at.map((q) => Math.max(0, q.at - late)), strength = at.map((q) => q.peak / top);
  setRate(rate);
  const loud = lufs(own), like = colour(own, rate), least = Math.max(0.8, clear + 0.1), list = [];
  for (const shot of shots) {
    const x = lay(shot.x, places, strength, n), gain = 10 ** ((loud - lufs(x)) / 20);
    if (!Number.isFinite(gain)) continue;
    for (let i = 0; i < n; i++) x[i] *= gain;
    const tone = colour(x, rate);
    list.push({ id: shot.id, gain, x, tone, far: apart(tone, like) });
  }
  list.sort((a, b) => a.far - b.far);
  const chosen = [];
  for (const one of list) { // the closest first, so that most of them never have to be solved
    if (chosen.length === 3) break;
    if (!chosen.every((other) => apart(other.tone, one.tone) > 1.5)) continue;
    const answer = solve(listen([bass], [rest ? plus(one.x, rest) : one.x], rate));
    if ((answer.facts.cleanNow ?? 0) >= least) chosen.push({ id: one.id, gain: one.gain, tone: one.tone, clear: answer.facts.cleanNow });
  }
  return chosen.map(({ id: name, gain, clear }) => ({ id: name, gain, clear }));
}

/** Loudness of a mono sound, LUFS. */
export const loudness = ({ rate, sounds }) => { setRate(rate); return sounds.map((x) => lufs(x)); };
