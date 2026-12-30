/**
 * Listens to a bass and its kick and finds how much room the kick needs, and why.
 * Every number comes from the sound itself or from the engine in room.js; nothing is looked up by genre.
 */
import { DEFAULTS, Hits, Room, backLine, pulled, render, strength } from './room.js';

/** What a kick and a bass that sit well measured like. A starting point, not a rule. */
export const GOAL = {
  head: 6.5, // dB the first 80 ms of the kick stand above the bass
  tail: 1, // dB the ring of the kick (90-220 ms) may still stand above it
  quiet: 9, // a bass this far under the head of the kick is simply too quiet
  raise: 6, // dB. The most a fader is asked to move up in one step
  far: 12, // dB. More than this and the bass would be gone, not aside
};
/** What still counts as good: a hit may miss the goal by this much. */
export const CLEAR = { over: GOAL.head - 1, tail: GOAL.tail + 0.75, push: -1 };
const HEAD = [0, 0.08], TAIL = [0.09, 0.22], AFTER = [0.25, 0.42];
const db = (p) => 10 * Math.log10(p + 1e-14), pow = (d) => 10 ** (d / 10), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sorted = (l) => l.filter(Number.isFinite).sort((a, b) => a - b);
export const middle = (l) => { const s = sorted(l); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
const mono = (x) => (x[1] ? x[0].map((v, i) => (v + x[1][i]) / 2) : x[0]);

/** The part of a sound where kicks and basses meet: 28-160 Hz, steep above. */
export function lows(x, rate, from = 28) {
  const y = new Float64Array(x.length), filter = (f, low) => {
    const o = (2 * Math.PI * f) / rate, c = Math.cos(o), al = Math.sin(o) / Math.SQRT2, a = 1 + al, k = (low ? 1 - c : 1 + c) / 2 / a;
    return [k, (low ? 2 : -2) * k, (-2 * c) / a, (1 - al) / a];
  };
  const [k, b1, a1, a2] = filter(from, 0), [m, n1, p1, p2] = filter(Math.max(160, 1.5 * from), 1);
  let u = 0, v = 0, u1 = 0, v1 = 0, u2 = 0, v2 = 0;
  for (let i = 0; i < y.length; i++) {
    const s = x[i], q = k * s + u, r = m * q + u1, t = m * r + u2;
    u = b1 * s - a1 * q + v; v = k * s - a2 * q;
    u1 = n1 * q - p1 * r + v1; v1 = m * q - p2 * r;
    u2 = n1 * r - p1 * t + v2; v2 = m * r - p2 * t;
    y[i] = t;
  }
  return y;
}
const power = (x, a, b) => { a = Math.max(0, Math.round(a)); b = Math.min(x.length, Math.round(b)); if (b - a < 32) return NaN; let t = 0; for (let i = a; i < b; i++) t += x[i] * x[i]; return t / (b - a); };

/** Where the key hits, how hard, and what an ordinary hit reads. Notes that never sound like a hit are left out. */
export function findHits(key, rate) {
  const h = new Hits(rate), l = [];
  for (let i = 0; i < key.length; i++) {
    if (h.next(key[i], 1e-3)) l.push({ at: i, peak: 0 });
    if (l.length && h.since < h.wait) { const q = l[l.length - 1]; if (h.level > q.peak) q.peak = h.level; }
  }
  if (!l.length) return { list: [], level: DEFAULTS.hit };
  const top = 20 * Math.log10(Math.max(...l.map((q) => q.peak)));
  const loud = l.filter((q) => 20 * Math.log10(q.peak) > top - 12), level = 20 * Math.log10(middle(loud.map((q) => q.peak)));
  const list = l.filter((q) => strength(20 * Math.log10(q.peak) - level) > 0).map((q) => ({ ...q, how: strength(20 * Math.log10(q.peak) - level) }));
  list.forEach((q, i) => { q.gap = ((list[i + 1]?.at ?? key.length) - q.at) / rate; });
  return { list, level };
}

/** Power per hit in the three moments that matter. A moment that the next hit cuts short is measured up to there. */
export function moments(x, list, rate) {
  return list.map(({ at, gap }) => {
    const w = ([a, b]) => { const e = Math.min(b, gap - 0.004); return e - a < 0.4 * (b - a) ? NaN : power(x, at + a * rate, at + e * rate); };
    return { head: db(w(HEAD)), tail: db(w(TAIL)), after: db(w(AFTER)) };
  });
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let l = 2; l <= n; l <<= 1) {
    const a = (-2 * Math.PI) / l, h = l >> 1;
    for (let k = 0; k < h; k++) { const c = Math.cos(a * k), s = Math.sin(a * k); for (let i = k; i < n; i += l) { const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; } }
  }
}
/** Mean power spectrum of the first 120 ms of the hits. */
function spectrum(x, list, rate) {
  const n = 2 ** Math.ceil(Math.log2(rate * 0.18)), w = Math.round(0.12 * rate), g = new Float64Array(n / 2), re = new Float64Array(n), im = new Float64Array(n);
  for (const { at } of list) {
    re.fill(0); im.fill(0);
    for (let i = 0; i < w; i++) re[i] = (x[at + i] || 0) * (0.5 + 0.5 * Math.cos((Math.PI * i) / w));
    fft(re, im);
    for (let k = 0; k < n / 2; k++) g[k] += re[k] * re[k] + im[k] * im[k];
  }
  return { g, hz: rate / n };
}

/** The curve of loudness of the low part, wave by wave, without the ripple of the wave itself. One value per ms, dB. */
export function curve(x, from, seconds, rate, low = 28) {
  const thin = Math.max(1, Math.floor(rate / 2700)), hz = rate / thin, pad = 0.15, m = Math.ceil((seconds + 2 * pad) * hz), n = 2 ** Math.ceil(Math.log2(m));
  const re = new Float64Array(n), im = new Float64Array(n), start = Math.round(from - pad * rate);
  for (let i = 0; i < m; i++) {
    let t = 0;
    for (let j = 0, k = start + i * thin; j < thin; j++, k++) t += x[k] || 0;
    re[i] = (t / thin) * Math.min(1, i / (0.02 * hz), (m - i) / (0.02 * hz));
  }
  fft(re, im);
  const edge = (f) => { if (f < low / 2 || f > 230) return 0; if (f < low) return Math.sin((Math.PI / 2) * ((2 * f) / low - 1)) ** 2; return f <= 150 ? 1 : Math.cos((Math.PI / 2) * ((f - 150) / 80)) ** 2; };
  for (let k = 0; k < n; k++) { const q = k < n / 2 ? 2 * edge((k * hz) / n) : 0; re[k] *= q; im[k] *= -q; } // conjugate: a forward transform then runs backwards
  fft(re, im);
  // A bass note beats against its own second harmonic. Two runs over one wave of 70 Hz leave the loudness.
  let e = new Float64Array(m);
  for (let i = 0; i < m; i++) e[i] = (re[i] * re[i] + im[i] * im[i]) / (2 * n * n);
  const half = Math.round(0.007 * hz);
  for (let pass = 0; pass < 2; pass++) { const q = new Float64Array(m); let t = 0; for (let i = 0; i < m + half; i++) { if (i < m) t += e[i]; if (i > 2 * half) t -= e[i - 2 * half - 1]; if (i >= half) q[i - half] = Math.max(0, t) / (2 * half + 1); } e = q; }
  const out = new Float32Array(Math.round(seconds * 1000)), middleOf = (thin - 1) / 2 / rate;
  for (let t = 0; t < out.length; t++) { const p = (pad + t / 1000 - middleOf) * hz, i = Math.floor(p); out[t] = db(e[i] + (e[i + 1] - e[i]) * (p - i)); }
  return out;
}

/** Ends every hit of a kick after `length` seconds, the way a sampler's straight decay does. */
export function shorten(key, list, length, rate) {
  return key.map((x) => {
    const y = x.slice();
    list.forEach(({ at }, k) => {
      const from = Math.max(0, at - Math.round(0.002 * rate)), end = list[k + 1] ? list[k + 1].at - Math.round(0.002 * rate) : y.length;
      for (let i = from; i < end; i++) y[i] *= Math.max(0, 1 - (i - from) / (length * rate));
    });
    return y;
  });
}

/**
 * Everything the answer is made of. `bass` and `key` are lists of channels. `ear`: the key as the effect hears it, when that
 * is the kick in front of the effects of a channel it shares with others.
 */
export function listen(bass, key, rate, ear = null) {
  const b = mono(bass), k = mono(key || [new Float32Array(b.length)]), e = ear || k, { list, level } = findHits(e, rate);
  const a = { rate, bass, key, b, k, e, hits: list, level };
  Object.assign(a, region(a));
  // A bass that lives under the kick stays where it is, so it is not measured against the kick either.
  const B = (a.B = lows(b, rate, a.bottom || 28)), K = (a.K = lows(k, rate, a.bottom || 28));
  a.kick = moments(K, list, rate);
  a.low = moments(B, list, rate);
  const loudest = Math.max(-200, ...a.low.flatMap((q) => [q.head, q.tail, q.after]).filter(Number.isFinite));
  a.both = list.map((_, i) => i).filter((i) => Math.max(a.low[i].head, Number.isFinite(a.low[i].tail) ? a.low[i].tail : -200) > Math.max(-60, loudest - 20));
  // A note that has died away by then cannot be covered by the ring of the kick.
  const body = sorted(a.both.map((i) => Math.max(a.low[i].head, a.low[i].tail || -200))), ordinary = body[Math.floor(body.length * 0.6)] ?? 0;
  a.held = a.both.filter((i) => a.low[i].tail > ordinary - 8);
  return a;
}
const over = (a, x, y, part) => middle((part === 'tail' ? a.held : a.both).map((i) => x[i][part] - y[i][part]));
/** Share of the held notes that the ring of the kick covers. */
const covered = (a, x, y) => a.held.filter((i) => x[i].tail - y[i].tail > GOAL.tail + 0.75).length / Math.max(1, a.held.length);
/** Kicks often come in two sorts, with a new bass note and between two. The crowded sort decides, not the average of both. */
const stands = (a, x, y) => { const s = sorted(a.both.map((i) => x[i].head - y[i].head)); return s[Math.floor(s.length * 0.25)]; };

/** What the engine makes of the bass with these settings, in the same moments. */
export const heard = (a, settings) => moments(played(a, settings), a.hits, a.rate);
function played(a, settings) {
  if (settings.align || settings.bottom >= 10) return lows(render([a.b], [a.e], { ...settings, apart: apart(a) }, a.rate, { known: a.known }).out[0], a.rate, a.bottom || 28);
  const name = `${settings.hit} ${settings.back}`, lines = (a.lines ||= new Map());
  if (!lines.has(name)) lines.set(name, backLine(a.e, settings, a.rate));
  return lows(pulled(a.b, lines.get(name), settings, a.rate), a.rate, a.bottom || 28);
}

/** 1 when the effect hears the kick somewhere else than where it meets the bass. */
export const apart = (a) => Number(a.e !== a.k);

/** The hits as the effect remembers them, so that it knows them from the first one on. */
function remember(a, hit) {
  // Only the ears of the effect: what it would decide on the way changes nothing about what it hears
  const { hits, align } = new Room(a.rate), least = 10 ** ((hit - 20) / 20), n = a.b.length - (a.b.length % 128);
  for (let i = 0; i < n; i++) { const now = hits.next(a.e[i], least); align.listen(a.e[i], a.b[i], a.e === a.k ? undefined : a.k[i]); if (now) align.hit(); }
  return align.past;
}
/** Does the bass push with each kick? `gain`: dB of the sum over two strangers. eaten: share of hits that lose more than 1 dB. wobble: dB between a strong and a weak hit. */
export function pushes(a, B) {
  const n = Math.round(HEAD[1] * a.rate), l = a.both.filter((i) => a.hits[i].gap > 0.1).map((i) => { const at = a.hits[i].at; let kk = 0, bb = 0, kb = 0; for (let j = at; j < at + n; j++) { const k = a.K[j] || 0, b = B[j] || 0; kk += k * k; bb += b * b; kb += k * b; } return { i, gain: db((kk + bb + 2 * kb) / (kk + bb + 1e-14)), sum: db((kk + bb + 2 * kb) / n) }; });
  const at = (x, q) => { const y = sorted(x); return y.length ? y[Math.floor(q * (y.length - 1))] : 0; }, g = l.map((q) => q.gain), t = l.map((q) => q.sum);
  return { list: l, eaten: g.filter((v) => v < -1).length / Math.max(1, g.length), low: at(g, 0.1), wobble: at(t, 0.9) - at(t, 0.1) };
}
/** Turns the waves only where the effect itself, run over the same sound, makes the hits clearly steadier and spoils none. */
function turning(a, settings) {
  const before = pushes(a, settings.depth > 0 ? played(a, settings) : a.B), worth = (before.eaten >= 0.12 && before.eaten * before.list.length > 1.5) || before.wobble >= 3; // one weak hit in a good song is not a fault
  if (!worth) return { on: false, before, after: before };
  a.known = remember(a, settings.hit);
  const after = pushes(a, played(a, { ...settings, align: 1 })), spoiled = after.list.filter((q, i) => q.gain < -0.5 && q.gain < before.list[i].gain - 1).length / after.list.length;
  const on = (before.eaten - after.eaten >= 0.1 || before.wobble - after.wobble >= 1) && after.eaten <= before.eaten && after.low >= before.low && after.wobble <= before.wobble + 1 && spoiled <= 0.06;
  return { on, before, after: on ? after : before };
}

/** Adding up or eating each other? dB the sum has over two strangers of the same loudness. */
function phase(a) {
  const l = a.both.map((i) => { const s = a.hits[i].at, e = s + Math.min(0.15, a.hits[i].gap) * a.rate; let kk = 0, bb = 0, kb = 0; for (let j = s; j < e; j++) { kk += a.K[j] ** 2; bb += a.B[j] ** 2; kb += a.K[j] * a.B[j]; } return { sum: db((kk + bb + 2 * kb) / (kk + bb + 1e-20)), alike: kb / Math.sqrt(kk * bb + 1e-30) }; });
  return { sum: middle(l.map((q) => q.sum)), against: l.filter((q) => q.sum < -0.7).length / Math.max(1, l.length), alike: middle(l.map((q) => q.alike)) };
}

/** The part of the spectrum both of them use at the hit. */
function region(a) {
  const list = a.hits, K = spectrum(a.k, list, a.rate), B = spectrum(a.b, list, a.rate), hi = Math.floor(400 / K.hz), lo = Math.max(1, Math.round(25 / K.hz));
  let sum = 0, deep = 0, all = 0;
  const both = []; for (let i = lo; i <= hi; i++) { const v = Math.min(K.g[i], B.g[i]); both.push(v); sum += v; }
  const at = (share) => { let t = 0; for (let i = 0; i < both.length; i++) { t += both[i]; if (t >= share * sum) return (i + lo) * K.hz; } return hi * K.hz; };
  const top = clamp(at(0.9) * 1.25, 70, 170); let bottom = at(0.05) / 1.25;
  for (let i = lo; i <= hi; i++) { all += B.g[i]; if (i * K.hz < bottom) deep += B.g[i]; }
  if (bottom < 45 || deep < 0.25 * all) bottom = 0; // only when the bass really lives under the kick
  return { top: Math.round(top), bottom: Math.round(bottom) };
}

/** Seconds until the kick is over: it has sunk under the bass, or, under a louder bass, lost most of itself. The next hit is kept out. */
function sinks(a) {
  return middle(a.both.filter((_, i) => i < 40).map((i) => {
    const { at, gap } = a.hits[i], s = Math.min(0.5, gap), k = curve(a.k, at, s, a.rate, a.bottom || 28), b = curve(a.b, at, s, a.rate, a.bottom || 28), peak = Math.max(...k), body = peak - GOAL.head - 3;
    for (let t = k.length - 30; t > 20; t--) if (k[t] > Math.max(peak - 20, Math.min(b[t], body))) return t / 1000;
    return 0.02;
  }));
}

/** Finds depth and return for a bass as it is. */
function fit(a, want = GOAL.head) {
  const { top, bottom } = a, gaps = sorted(a.hits.map((q) => q.gap)), often = gaps[Math.floor(gaps.length * 0.1)] ?? 1, until = sinks(a);
  // Back in place when the kick has sunk under the bass, and in any case before the next hit.
  let back = clamp(Math.min(Math.max(1.1 * until, 0.12), 0.85 * often), 0.07, 0.22);
  const s = { ...DEFAULTS, top, bottom, hit: Math.round(a.level * 10) / 10 }, ring = over(a, a.kick, a.low, 'tail'), already = covered(a, a.kick, a.low);
  const need = want - stands(a, a.kick, a.low), tidy = (v) => Math.round(v * 1000) / 1000;
  if (need <= 1) return { settings: { ...s, back: tidy(back) }, need, until, reached: want - need, low: a.low };
  // A kick that rings on would cover a bass that is still coming back: then come back sooner and step back further.
  for (let best = null; ; back -= 0.03) {
    const t = { ...s, back: tidy(back) };
    let lo = 0, hi = GOAL.far * 1.5, low;
    for (let i = 0; i < 8; i++) { t.depth = (lo + hi) / 2; if (stands(a, a.kick, heard(a, t)) < want) lo = t.depth; else hi = t.depth; }
    t.depth = Math.round(Math.min(GOAL.far, t.depth) * 2) / 2;
    const reached = stands(a, a.kick, (low = heard(a, t))), rings = over(a, a.kick, low, 'tail') || -99, off = Math.max(0, want - reached) + Math.max(0, rings - Math.max(GOAL.tail, (ring || -99) + 0.5)) + 15 * Math.max(0, covered(a, a.kick, low) - already - 0.05);
    if (!best || off < best.off - 0.2) best = { off, settings: t, need, until, reached, low };
    if (off < 0.3 || back <= 0.09) return best;
  }
}

/** Share of the hits that are as they should be: kick above the bass, its ring not over it, nothing eaten. */
export function clean(a, low, gains, kick = a.kick) {
  const eaten = new Map(gains.list.map((q) => [q.i, q.gain])), l = a.both.filter((i) => eaten.has(i)), held = new Set(a.held);
  return l.filter((i) => kick[i].head - low[i].head >= CLEAR.over && !(held.has(i) && kick[i].tail - low[i].tail > CLEAR.tail) && eaten.get(i) >= CLEAR.push).length / Math.max(1, l.length);
}

/**
 * The share of clear hits no settings can go beyond, from one run at the most the solver would ever pull. A kick that fails
 * here does not have to be solved. Half a dB is left for what turning the waves does to a level.
 */
export function atBest(a) {
  if (!a.hits.length || !a.both.length) return 0;
  const low = heard(a, { ...DEFAULTS, top: a.top, bottom: a.bottom, hit: Math.round(a.level * 10) / 10, depth: GOAL.far, back: 0.22 }), l = a.both.filter((i) => a.hits[i].gap > 0.1), held = new Set(a.held);
  return l.filter((i) => a.kick[i].head - low[i].head >= GOAL.head - 1.5 && !(held.has(i) && a.kick[i].tail - a.low[i].tail > GOAL.tail + 1.25)).length / Math.max(1, l.length);
}

/** The longest kick whose ring lets the bass through, or null if none does. */
function length(a, bass, raise) {
  const up = bass.map((q) => ({ ...q, tail: q.tail + raise }));
  for (let l = 0.6; l >= 0.119; l -= 0.02) {
    const k = moments(lows(shorten([a.k], a.hits, l, a.rate)[0], a.rate, a.bottom || 28), a.hits, a.rate);
    if (over(a, k, up, 'tail') <= GOAL.tail && covered(a, k, up) <= 0.15) return { length: Math.round(l * 100) / 100, tail: over(a, k, up, 'tail') };
  }
  return { length: 0.12, tail: NaN };
}

/**
 * { settings, state, facts, advice, show }
 * state   what is wrong, the one thing to say first:
 *         silent | alone | same | apart | fine | room | fades | against | ring | quiet
 *         fades: the bass eats some hits and lifts others. against: it eats nearly all, and turning it did not help.
 * known   hits for Room.know, when settings.align is on
 * advice  what this effect cannot do by itself, each with its size: flip (kick), shorten (kick), raise (bass), lower (bass)
 * show    the hit that stands for the others
 */
export function solve(a) {
  const none = { ...DEFAULTS, hit: Math.round(a.level * 10) / 10 }, say = (state, facts = {}, settings = none, advice = {}, show = a.both[0] ?? 0) => ({ state, settings, facts, advice, show });
  if (db(power(a.B, 0, a.B.length)) < -70) return say('silent');
  if (!a.hits.length) return say('alone');
  if (a.both.length < Math.max(1, 0.1 * a.hits.length)) return say('apart', { hits: a.hits.length });
  const ph = phase(a);
  if (ph.alike > 0.97) return say('same', { alike: ph.alike });
  const head = stands(a, a.kick, a.low), ring = over(a, a.kick, a.low, 'tail'), level = middle(a.both.map((i) => a.kick[i].head - Math.max(a.low[i].head, a.low[i].tail || -200, a.low[i].after || -200)));
  const f = fit(a), facts = { hits: a.hits.length, both: a.both.length, head, ring, level, phase: ph.sum, until: f.until, reached: f.reached, need: f.need }, advice = {};
  const turn = turning(a, f.settings);
  f.settings.align = turn.on ? 1 : 0;
  Object.assign(facts, { eaten: turn.before.eaten, wobble: turn.before.wobble, eatenNow: turn.after.eaten, wobbleNow: turn.after.wobble, clean: clean(a, a.low, pushes(a, a.B)), cleanNow: clean(a, f.low, turn.after) });
  if (!turn.on && ph.sum < -1.2 && ph.against > 0.7) advice.flip = { lost: -ph.sum, back: db(2 - pow(ph.sum)) - ph.sum };
  if (f.settings.depth >= GOAL.far && facts.cleanNow < 0.8 && GOAL.head - f.reached >= 0.5) advice.lower = { by: Math.round(2 * clamp(GOAL.head - f.reached, 1, 6)) / 2 };
  if (level > GOAL.quiet) advice.raise = { by: Math.round(2 * clamp(level - GOAL.head, 1, GOAL.raise)) / 2 };
  const bass = f.low, raise = advice.raise?.by || 0, rings = over(a, a.kick, bass, 'tail');
  facts.rings = rings;
  if (rings - raise > GOAL.tail + 0.75 || covered(a, a.kick, bass.map((q) => ({ ...q, tail: q.tail + raise }))) > 0.3) advice.shorten = length(a, bass, raise);
  const quiet = advice.raise && level - GOAL.head > rings - GOAL.tail;
  const state = advice.flip ? 'against' : quiet ? 'quiet' : advice.shorten && (ring > GOAL.tail + 0.75 || f.settings.depth === 0) ? 'ring' : f.settings.depth > 0 ? 'room' : advice.raise ? 'quiet' : turn.on ? 'fades' : 'fine';
  // The hit to look at: the one closest to what is typical, in the first half if it can be.
  const off = (i) => Math.abs(a.kick[i].head - a.low[i].head - head) + Math.abs((a.kick[i].tail - a.low[i].tail || 0) - (ring || 0)) + (a.hits[i].gap < 0.42 ? 3 : 0);
  const show = a.both.reduce((m, i) => (off(i) < off(m) - 0.05 ? i : m), a.both[0]);
  return { state, settings: f.settings, facts, advice, show, known: turn.on ? a.known : null };
}
