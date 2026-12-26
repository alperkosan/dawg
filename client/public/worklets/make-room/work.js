/** What takes more than a moment: listening to a song, measuring what is heard after every change, trying other kicks. */
import { kindOf, loopOf } from './kind.js';
import { BEFORE, PAD, SPAN, audible, kickLine, padded } from './picture.js';
import { backLine, pulled, render } from './room.js';
import { CLEAR, apart, atBest, clean, curve, findHits, listen, lows, middle, moments, pushes, solve } from './solve.js';
import { lufs, setRate } from '../result/measure.js';

const songs = new Map(); // who asked -> { rate, bass, kick, heard, found, lines }
const quarter = (list) => { const l = list.filter(Number.isFinite).sort((a, b) => a - b); return l[Math.floor(l.length * 0.25)]; };
const plus = (x, y) => { const z = new Float32Array(Math.min(x.length, y.length)); for (let i = 0; i < z.length; i++) z[i] = x[i] + y[i]; return z; };

function hear(rate, bass, kick, ear = null, like = null, answer = null) {
  const heard = listen([bass], [kick], rate, ear), found = answer || solve(heard);
  // Kept for as long as a window may ask: single precision is enough to measure, and a bass is kept once
  heard.K = Float32Array.from(heard.K);
  heard.B = like && like.bottom === heard.bottom ? like.B : Float32Array.from(heard.B);
  return { rate, heard, found, padded: padded(heard.k, rate), lines: new Map() };
}
const told = ({ heard: a, found }) => ({ found, hits: a.hits.map(({ at, gap, how, peak }) => ({ at, gap, how, peak })), both: a.both, low: a.bottom });

/** A bass and its kick, mono, as they meet: what is wrong and what to do. `like`: a song with the same bass, sent before; `found`: the answer, when it is known; `ear`: the kick as the effect hears it, when that is another sound. */
export function song({ id, rate, bass, kick, ear, like, found }) {
  const other = songs.get(like)?.heard, s = hear(rate, other?.b || bass, kick, ear, other, found);
  songs.set(id, s);
  return told(s);
}

/** Only the answer, for a sound that is being tried. */
export const tried = ({ rate, bass, kick, ear }) => told(hear(rate, bass, kick, ear));

export function forget({ id }) { songs.delete(id); return null; }

/** Hits between two samples of a recording, as a recording of their own. */
function part(a, from, to) {
  const inside = (i) => a.hits[i].at >= from && a.hits[i].at < to, list = a.hits.map((_, i) => i).filter(inside), place = new Map(list.map((i, k) => [i, k])), only = (l) => l.filter((i) => place.has(i)).map((i) => place.get(i));
  return { ...a, list, hits: list.map((i) => ({ ...a.hits[i], at: a.hits[i].at - from })), kick: list.map((i) => a.kick[i]), low: list.map((i) => a.low[i]), both: only(a.both), held: only(a.held), b: a.b.subarray(from, to), k: a.k.subarray(from, to), e: a.e === a.k ? null : a.e.subarray(from, to), K: a.K.subarray(from, to), B: a.B.subarray(from, to) };
}

/** How loud the bass has to be without the effect for the same loudness. */
function evenGain({ rate, heard: a }, out) {
  setRate(rate);
  const aim = lufs(plus(out, a.k)), dry = (g) => { const x = plus(a.k, a.k); for (let i = 0; i < x.length; i++) x[i] = a.k[i] + a.b[i] * g; return lufs(x); };
  let g0 = 1, v0 = dry(1), g = 1;
  if (out !== a.b && Math.abs(v0 - aim) > 0.02) for (let i = 0, g1 = 10 ** ((aim - v0) / 20); i < 4; i++) { const v1 = dry(g1), next = v1 === v0 ? g1 : g1 + ((aim - v1) * (g1 - g0)) / (v1 - v0); g = g1; if (Math.abs(aim - v1) < 0.02) break; g0 = g1; v0 = v1; g1 = Math.min(4, Math.max(0.1, next)); }
  return g;
}

/** The loudest sample of every ms: enough for a picture of a whole song. */
export function peaks(x, rate) {
  const y = new Float32Array(Math.floor((x.length * 1000) / rate));
  for (let i = 0, j = 0; i < y.length; i++) { let t = 0; for (const e = Math.min(x.length, Math.floor(((i + 1) * rate) / 1000)); j < e; j++) { const v = x[j] < 0 ? -x[j] : x[j]; if (v > t) t = v; } y[i] = t; }
  return y;
}

/**
 * The song with these settings, hit by hit, read from the sound the effect makes:
 * hits: [{ at, gap (ms), meets, counts, over, push, tail, covered, clear }]. meets: a bass sounds there too, counts: it is one of
 * `all`; over: dB the kick stands above the bass; push: dB the bass
 * adds to it, below 0 it eats it; tail: dB the ring of the kick stands above a held bass, else null; covered: ms after the hit
 * until which that hides the bass, 0 when it does not. over, tail: of the whole song. clear, eaten of all: hits; limits: where
 * a hit stops being clear.
 * bass: its peaks, see above. gain: for a fair comparison with `before`; null when `quick`.
 */
export function result({ id, settings, quick = false }) {
  const s = songs.get(id);
  if (!s) return null;
  const { rate, heard: a, found } = s, low0 = a.bottom || 28, on = settings.depth > 0 || settings.align > 0;
  let out = a.b;
  if (on && (settings.align || settings.bottom >= 10)) [out] = render([a.b], [a.e], { ...settings, level: 1, apart: apart(a) }, rate, { known: found.known }).out;
  else if (on) {
    const name = `${settings.hit} ${settings.back}`, lines = (s.pulls ||= new Map());
    if (!lines.has(name)) { if (lines.size > 12) lines.clear(); lines.set(name, backLine(a.e, settings, rate)); }
    out = pulled(a.b, lines.get(name), settings, rate);
  }
  const B = lows(out, rate, low0), low = moments(B, a.hits, rate), P = pushes(a, B), push = new Map(P.list.map((q) => [q.i, q.gain])), held = new Set(a.held), both = new Set(a.both), ms = 1000 / rate;
  const hits = a.hits.map(({ at, gap }, i) => {
    const over = a.kick[i].head - low[i].head, tail = held.has(i) ? a.kick[i].tail - low[i].tail : NaN;
    let covered = 0;
    if (tail > CLEAR.tail) {
      const kick = ((s.rings ||= [])[i] ||= curve(a.k, at, 0.42, rate, low0)), bass = curve(out, at, 0.42, rate, low0), end = Math.min(kick.length, gap * 1000 - 20);
      for (let t = 80; t < end; t++) if (kick[t] > bass[t] + 1) covered = t;
    }
    return { at: at * ms, gap: gap * 1000, meets: both.has(i), counts: push.has(i), over, push: push.get(i) ?? 0, tail: Number.isFinite(tail) ? tail : null, covered, clear: push.has(i) && over >= CLEAR.over && !(tail > CLEAR.tail) && push.get(i) >= CLEAR.push };
  });
  return {
    hits, over: quarter(a.both.map((i) => hits[i].over)), tail: middle(a.held.map((i) => hits[i].tail ?? NaN)), clear: hits.filter((q) => q.clear).length, all: P.list.length, eaten: P.list.filter((q) => q.gain < CLEAR.push).length,
    bass: peaks(out, rate), limits: CLEAR, gain: quick ? null : evenGain(s, out),
  };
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
  const on = settings.depth > 0 || settings.align > 0, r = on ? render([a.b], [a.e || a.k], { ...settings, apart: apart(heard) }, rate, { known: found.known }) : { out: [a.b], turns: [] };
  const [out] = r.out, B = lows(out, rate, heard.bottom || 28), low = moments(B, a.hits, rate), P = pushes(a, B), push = new Map(P.list.map((q) => [q.i, q.gain]));
  const seen = {
    hits: a.hits.map((_, i) => ({ over: a.kick[i].head - low[i].head, push: push.get(i) ?? 0 })),
    over: quarter(a.both.map((i) => a.kick[i].head - low[i].head)), tail: middle(a.held.map((i) => a.kick[i].tail - low[i].tail)),
    clear: Math.round(clean(a, low, P) * P.list.length), all: P.list.length, eaten: P.eaten,
  };
  if (from === null) return { ...seen, gain: evenGain(s, out) };
  const by = padded(out, rate), ky = padded(a.k, rate), sum = plus(by, ky), turn = (t) => { let d = 0; for (const [i, q] of r.turns) if (i <= t) d = q; return d; };
  seen.lines = a.list.map((i, k) => {
    const q = a.hits[k], at = (PAD - BEFORE) * rate + q.at, bass = curve(by, at, SPAN, rate, heard.bottom || 28);
    if (!s.lines.has(i)) s.lines.set(i, kickLine(s.padded, heard.hits[i].at, rate, heard.bottom));
    return { bass, kick: audible(s.lines.get(i), bass, curve(sum, at, SPAN, rate, heard.bottom || 28)), turn: turn(q.at - 0.62 * rate) };
  });
  return { ...seen, list: a.list };
}

export const kinds = ({ sounds }) => sounds.map(({ id, x, rate }) => ({ id, ...kindOf(x, rate) }));

/** Recordings of more than one hit. `ear`: only what is under 90 Hz. */
export const loops = ({ sounds }) => sounds.map(({ id, x, ear, rate }) => ({ id, ...loopOf(x, rate, findHits(ear, rate).list.map((q) => q.at), findHits(x, rate).list.map((q) => q.at)) }));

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
/** One sound at every hit; the next hit cuts the one before. */
function lay(shot, at, strength, n) {
  const y = new Float32Array(n);
  at.forEach((from, k) => { const end = Math.min(n, at[k + 1] ?? n); for (let i = 0; from + i < end && i < shot.length; i++) y[from + i] += shot[i] * strength[k] * Math.min(1, (end - from - i) / 60); });
  return y;
}

const searches = new Map(); // a search for kicks that suit a bass: several workers share one

/**
 * Begins one. `shots`: { id, x }, each one hit through the channel; `ownShot`, `own`: the same of the kick it has, and what
 * it plays; `rest`: the kicks that stay. Tells how the kick it has sounds, see `colour`.
 */
export function search({ id, rate, bass, shots, own, ownShot, rest }) {
  const at = findHits(own, rate).list, late = findHits(ownShot, rate).list[0]?.at ?? 0, top = Math.max(...at.map((q) => q.peak));
  setRate(rate);
  searches.set(id, { rate, bass, rest, n: own.length, shots: new Map(shots.map((shot) => [shot.id, shot.x])), loud: lufs(own), places: at.map((q) => Math.max(0, q.at - late)), strength: at.map((q) => q.peak / top) });
  return { colour: colour(own, rate), hits: at.length };
}
export function endSearch({ id }) { searches.delete(id); return null; }

/** That kick at every hit, as loud as the one it would replace: { x, gain }. */
function inPlace({ rate, n, shots, loud, places, strength }, id) {
  setRate(rate);
  const x = lay(shots.get(id), places, strength, n), gain = 10 ** ((loud - lufs(x)) / 20);
  if (Number.isFinite(gain)) for (let i = 0; i < n; i++) x[i] *= gain;
  return { x, gain };
}

/** Of these kicks: how much louder they have to be, and how they sound. */
export const rank = ({ id, kicks }) => kicks.map((kick) => { const s = searches.get(id), { x, gain } = inPlace(s, kick); return { id: kick, gain, colour: Number.isFinite(gain) ? colour(x, s.rate) : null }; });

/** The share of hits that are clear with this kick, by the real solver; 0 when it cannot reach `least`. */
export function judge({ id, kick, least }) {
  const s = searches.get(id), { x } = inPlace(s, kick), heard = listen([s.bass], [s.rest ? plus(x, s.rest) : x], s.rate);
  return atBest(heard) < least ? 0 : solve(heard).facts.cleanNow ?? 0;
}

/** Loudness of a mono sound, LUFS. */
export const loudness = ({ rate, sounds }) => { setRate(rate); return sounds.map((x) => lufs(x)); };
