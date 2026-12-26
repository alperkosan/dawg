/**
 * Make room: on every hit of the key, the low part of the bass steps back and returns. Nothing else moves.
 * No globals: the same files run in the worklet, in a worker and in tests.
 *
 * Before that, where it helps, the low waves are turned to push with the kick (align.js). Then
 * out = in + u * (shelf(in) - in). At rest u is 0, so the output is the input, sample for sample, and there is no
 * crossover whose phase could be heard. No look-ahead: the detector answers inside the first wave of the hit.
 */
import { Align, DECIDE } from './align.js';

export const DEFAULTS = {
  depth: 0, // dB the low part steps back at a full hit
  back: 0.16, // seconds from the hit until it has fully returned
  top: 120, // Hz: below this it moves, above it stays
  bottom: 0, // Hz: below this it stays too. 0 = moves all the way down
  hit: -12, // dB: how loud an ordinary hit of the key is, as the detector reads it
  align: 0, // 1 = the low waves of the bass are turned to push with the kick
  level: 1, // what the bass still passes before it meets the kick: its fader, its groups
  apart: 0, // 1 = the key is the kick in front of its channel's effects: only the solver knows how it meets the bass
};
export const RANGES = { depth: [0, 24], back: [0.05, 0.6], top: [40, 4000], bottom: [0, 2000], hit: [-60, 12] };
export const LATENCY = 0;
export const ATTACK = 0.006;
export const STEP = 4; // samples per control step
const GLIDE = 16; // samples between two updates of moving settings
const FULL = 6, NONE = 20; // dB below an ordinary hit: still the whole way, not at all
const REST = 0.035; // seconds in which one hit cannot be two
const NEAR = 0.25, SECOND = 0.45; // seconds after a hit in which another has to be at least this share as loud: the tails of two kicks beat against each other and look like a weak one

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (x) => x * x * (3 - 2 * x);

/** The line one hit draws: 0 = in place, 1 = all the way back. `t` in seconds after the hit. */
export function dip(t, back) {
  if (t <= 0 || t >= back) return 0;
  if (t < ATTACK) return ease(t / ATTACK);
  const c = Math.cos((Math.PI / 2) * ((t - ATTACK) / (back - ATTACK)));
  return c * c;
}
/** Share of the depth a hit of `db` (relative to an ordinary one) asks for. */
export const strength = (db) => clamp((db + NONE) / (NONE - FULL), 0, 1);

/** Finds the hits of the key. Reads the bright side of the sound, where a new kick shows even inside the tail of the last. */
export class Hits {
  constructor(rate) {
    this.rate = rate;
    this.a = Math.exp((-2 * Math.PI * 150) / rate);
    this.hold = Math.round(0.026 * rate); // a whole wave of the lowest kick
    this.fall = Math.exp(-1 / (0.02 * rate));
    this.rise = 1 - Math.exp(-1 / (0.03 * rate));
    this.wait = Math.round(REST * rate);
    this.near = Math.round(NEAR * rate);
    this.ratio = 2; // how much louder than what is still ringing
    this.reset();
  }

  reset() { this.x1 = this.y1 = this.level = this.floor = this.last = 0; this.age = 0; this.since = 1e9; }

  /** One sample. True on the sample where a hit begins. `level` keeps growing to its peak afterwards. */
  next(x, least) {
    const y = this.a * (this.y1 + x - this.x1);
    this.x1 = x;
    this.y1 = y > -1e-18 && y < 1e-18 ? 0 : y;
    const e = y < 0 ? -y : y;
    if (e >= this.level) { this.level = e; this.age = 0; } else if (++this.age > this.hold) this.level *= this.fall;
    this.since++;
    if (this.since < this.wait) { this.floor = this.level; if (this.level > this.last) this.last = this.level; return false; }
    if (this.level > least && this.level > this.ratio * this.floor && (this.since > this.near || this.level > SECOND * this.last)) { this.since = 0; this.last = this.level; return true; }
    this.floor = this.level < this.floor ? this.level : this.floor + (this.level - this.floor) * this.rise;
    return false;
  }
}

/** Low shelf as a state variable filter: `cut` dB below `hz`, nothing above. */
function shelf(hz, cut, rate, to) {
  const A = 10 ** (-cut / 40), g = Math.tan((Math.PI * Math.min(hz, rate * 0.45)) / rate) / Math.sqrt(A), k = Math.SQRT2;
  to[0] = 1 / (1 + g * (g + k));
  to[1] = g * to[0];
  to[2] = g * to[1];
  to[3] = k * (A - 1);
  to[4] = A * A - 1;
}

const VOICES = 12;

export class Room {
  constructor(rate) {
    this.rate = rate;
    this.hits = new Hits(rate);
    this.align = new Align(rate);
    this.at = new Float64Array(VOICES);
    this.how = new Float64Array(VOICES);
    this.hi = new Float64Array(5);
    this.lo = new Float64Array(5);
    this.state = [new Float64Array(4), new Float64Array(4)];
    this.p = null; // the settings as they are right now
    this.reset();
  }

  /** The hits the solver has heard: { b, k, t } low waves of bass and kick around each. */
  know(hits) { this.align.taught = hits.slice(); }

  reset() {
    this.hits.reset();
    this.align.reset();
    this.late = -1; // samples since a hit whose turn is not chosen yet
    this.at.fill(-1e9);
    this.how.fill(0);
    this.voice = 0;
    this.frame = 0;
    this.w = new Float64Array(5); // how much of each filter output is taken now: u, and the two of each shelf
    this.dw = new Float64Array(5);
    this.cut = 0; // dB the low part is back right now
    this.count = 0; // hits so far
    for (const s of this.state) s.fill(0);
  }

  /** Settings glide, so that a dragged handle is heard as movement and not as steps. */
  settle(want, frames) {
    const p = (this.p ??= { ...want });
    const k = 1 - Math.exp(-frames / (0.015 * this.rate));
    let moved = !this.made;
    for (const name of ['depth', 'back', 'top', 'bottom', 'hit']) {
      const d = want[name] - p[name];
      if (d === 0) continue;
      p[name] = Math.abs(d) < 1e-4 * (1 + Math.abs(want[name])) ? want[name] : p[name] + d * k;
      moved = true;
    }
    if (!moved) return;
    this.made = true;
    shelf(p.top, p.depth, this.rate, this.hi);
    shelf(Math.max(5, p.bottom), p.bottom < 10 ? 0 : -p.depth, this.rate, this.lo);
    this.least = 10 ** ((p.hit - NONE) / 20);
    this.full = p.depth > 0 ? 1 / (1 - 10 ** (-p.depth / 20)) : 0;
  }

  /** How far back the bass is `frame` samples into the run, in dB. */
  line(frame) {
    const { back, depth } = this.p;
    let r = 0;
    for (let v = 0; v < VOICES; v++) {
      const t = (frame - this.at[v]) / this.rate;
      if (t < back && this.how[v] > 0) { const q = this.how[v] * dip(t, back); if (q > r) r = q; }
    }
    return r * depth;
  }

  /**
   * bass, key, out: one array per channel (`key` may be empty). `settings` = DEFAULTS' names.
   * `trace` receives the reduction in dB, one value per STEP samples.
   */
  process(bass, key, out, settings, frames = bass[0].length, trace = null) {
    if (!this.p) this.settle(settings, GLIDE);
    const { hits, state, hi, lo, how, at, align } = this, turning = settings.align >= 0.5, level = 0.5 * (settings.level ?? 1);
    const leaves = (t) => 10 ** ((-this.p.depth * dip(t, this.p.back)) / 20), decide = Math.round(DECIDE * this.rate);
    if (!turning) align.go(0);
    align.deaf = settings.apart > 0;
    const k0 = key?.[0], k1 = key?.[1] || k0;
    const x0 = bass[0], x1 = bass[1], y0 = out[0], y1 = x1 && out[1], s0 = state[0], s1 = state[1];
    const { w, dw } = this;
    for (let i = 0; i < frames; i++) {
      const k = k0 ? (k0[i] + k1[i]) * 0.5 : 0;
      let l = clean(x0[i]), r = x1 ? clean(x1[i]) : l;
      const hit = hits.next(Number.isFinite(k) ? k : 0, this.least);
      if (turning) align.listen(Number.isFinite(k) ? k : 0, (l + r) * level);
      if (hit) {
        if (turning) { align.hit(); this.late = 0; }
        this.voice = (this.voice + 1) % VOICES;
        at[this.voice] = this.frame;
        how[this.voice] = 0;
        this.count++;
      }
      if (this.late >= 0 && this.late++ === decide) { this.late = -1; if (turning) align.decide(leaves); }
      l = align.turnOver(l, 0);
      if (y1) r = align.turnOver(r, 1);
      align.tick();
      if ((this.frame & (STEP - 1)) === 0) {
        if ((this.frame & (GLIDE - 1)) === 0) this.settle(settings, GLIDE);
        // A hit is as strong as its peak, which arrives a few samples after its start.
        if (hits.since < hits.wait) {
          const s = strength(20 * Math.log10(hits.level + 1e-9) - this.p.hit);
          if (s > how[this.voice]) how[this.voice] = s;
        }
        this.cut = this.line(this.frame);
        const to = this.cut > 0 ? (1 - 10 ** (-this.cut / 20)) * this.full : 0;
        if (to === 0 && w[0] < 1e-7) w[0] = dw[0] = 0; else dw[0] = (to - w[0]) / STEP;
        dw[1] = (hi[3] - w[1]) / STEP; dw[2] = (hi[4] - w[2]) / STEP; dw[3] = (lo[3] - w[3]) / STEP; dw[4] = (lo[4] - w[4]) / STEP;
        if (trace) trace[(this.frame / STEP) | 0] = this.cut;
      }
      for (let j = 0; j < 5; j++) w[j] += dw[j];
      this.frame++;
      y0[i] = pass(l, s0, hi, lo, w);
      if (y1) y1[i] = pass(r, s1, hi, lo, w);
    }
    for (const s of state) for (let i = 0; i < 4; i++) if (!(Math.abs(s[i]) > 1e-18)) s[i] = 0;
  }
}

const clean = (x) => (x > -1e6 && x < 1e6 ? x : 0);

function pass(x, s, hi, lo, w) {
  let v3 = x - s[1], v1 = hi[0] * s[0] + hi[1] * v3, v2 = s[1] + hi[1] * s[0] + hi[2] * v3;
  s[0] = 2 * v1 - s[0];
  s[1] = 2 * v2 - s[1];
  let y = x + w[1] * v1 + w[2] * v2;
  v3 = y - s[3]; v1 = lo[0] * s[2] + lo[1] * v3; v2 = s[3] + lo[1] * s[2] + lo[2] * v3;
  s[2] = 2 * v1 - s[2];
  s[3] = 2 * v2 - s[3];
  y += w[3] * v1 + w[4] * v2;
  return w[0] === 0 ? x : x + w[0] * (y - x);
}

/**
 * The short road for a solver that asks for the same hits again and again: how far the line is back, 0 to 1, one value per
 * STEP samples. It does not depend on the depth.
 */
export function backLine(key, { hit, back }, rate) {
  const hits = new Hits(rate), least = 10 ** ((hit - NONE) / 20), line = new Float64Array(Math.ceil(key.length / STEP)), found = [];
  let last = null;
  for (let i = 0; i < key.length; i++) {
    if (hits.next(key[i], least)) { last = { at: i, how: 0, steps: [], first: Math.ceil(i / STEP) }; found.push(last); }
    if (last && i % STEP === 0 && hits.since < hits.wait) { last.how = Math.max(last.how, strength(20 * Math.log10(hits.level + 1e-9) - hit)); last.steps.push(last.how); }
  }
  for (const { at, how, steps, first } of found) for (let s = first; s < line.length; s++) {
    const t = (s * STEP - at) / rate;
    if (t >= back) break;
    const q = (steps[s - first] ?? how) * dip(t, back);
    if (q > line[s]) line[s] = q;
  }
  return line;
}

/** The bass pulled back along such a line: `render` without turning, to the last bit. Only for `bottom` 0. */
export function pulled(bass, line, { depth, top }, rate) {
  const out = new Float32Array(bass.length), hi = new Float64Array(5), full = depth > 0 ? 1 / (1 - 10 ** (-depth / 20)) : 0;
  shelf(top, depth, rate, hi);
  const [h0, h1, h2, h3, h4] = hi, silent = (v) => !(Math.abs(v) > 1e-18);
  let s0 = 0, s1 = 0, w0 = 0, w1 = 0, w2 = 0, d0 = 0, d1 = 0, d2 = 0;
  for (let i = 0; i < bass.length; i++) {
    if ((i & 127) === 0) { if (silent(s0)) s0 = 0; if (silent(s1)) s1 = 0; }
    if ((i & (STEP - 1)) === 0) {
      const cut = line[i / STEP] * depth, to = cut > 0 ? (1 - 10 ** (-cut / 20)) * full : 0;
      if (to === 0 && w0 < 1e-7) w0 = d0 = 0; else d0 = (to - w0) / STEP;
      d1 = (h3 - w1) / STEP; d2 = (h4 - w2) / STEP;
    }
    w0 += d0; w1 += d1; w2 += d2;
    const x = bass[i], v3 = x - s1, v1 = h0 * s0 + h1 * v3, v2 = s1 + h1 * s0 + h2 * v3;
    s0 = 2 * v1 - s0;
    s1 = 2 * v2 - s1;
    out[i] = w0 === 0 ? x : x + w0 * (x + w1 * v1 + w2 * v2 - x);
  }
  return out;
}

/** A whole recording at once: { out, trace, hits, turns }. `turns`: [sample, turn] whenever the turn of the low waves changes; `turn`: the one to begin with. The live effect fed the same sound gives the same samples. */
export function render(bass, key, settings, rate, { warm = 0, known = null, turn = 0 } = {}) {
  const room = new Room(rate), turns = [];
  if (known) room.know(known);
  if (turn) { room.align.go(turn); room.align.mix = 1; }
  const n = bass[0].length, out = bass.map(() => new Float32Array(n)), trace = new Float32Array(Math.ceil(n / STEP)), found = [];
  const B = 128;
  if (warm) { // run the end of a loop first, so that its start is already in motion
    const from = n - Math.min(n, Math.ceil(warm / B) * B), dump = bass.map(() => new Float32Array(B));
    for (let i = from; i + B <= n; i += B) room.process(bass.map((x) => x.subarray(i, i + B)), key.map((x) => x.subarray(i, i + B)), dump, settings, B);
    room.at.forEach((v, i) => { room.at[i] = v - room.frame; });
    room.frame = 0;
  }
  for (let i = 0; i < n; i += B) {
    const e = Math.min(n, i + B), before = room.count;
    room.process(bass.map((x) => x.subarray(i, e)), key.map((x) => x.subarray(i, e)), out.map((x) => x.subarray(i, e)), settings, e - i, trace);
    if (room.count !== before) found.push(room.at[room.voice]);
    if (room.align.next !== (turns.length ? turns[turns.length - 1][1] : -1)) turns.push([i, room.align.next]);
  }
  return { out, trace, hits: found, turns };
}
