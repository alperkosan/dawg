/**
 * Turns the low waves of a bass so that they push with the kick and not against it, hit by hit.
 *
 * The turn is an all-pass: every frequency keeps its loudness, lows are shifted, highs stay. It changes only in the first
 * waves of a hit, under the kick, and then stays: an all-pass that does not move cannot be heard.
 *
 * Which turn is right depends on waves that have not been played yet. Music repeats, so they are remembered: the solver
 * hands over the hits it has heard, and the effect keeps the hits it plays. A hit that is not recognised is left alone.
 */
const CORNERS = [14, 21, 31, 46, 68, 100, 148, 220]; // Hz. For any bass note some corner gives any turn, 45 degrees apart
export const TURNS = CORNERS.length + 1; // 0 = as it is
const BEFORE = 0.06, AFTER = 0.1; // seconds around a hit that are remembered
const COUNTS = 0.085; // seconds of a kick that must not be eaten
const READ = 0.045; // seconds of bass that recognise a hit
const SLIP = 0.008; // seconds a note may come earlier or later against its kick than last time
const ALIKE = 0.995, SAME = 0.998, KEEP = 192;
export const DECIDE = 0.022, FADE = 0.012; // seconds after the hit: the turn is chosen, seconds it takes to fade in
export const WORTH = 0.7; // dB. Less than this is not worth a change

const thinOf = (rate) => Math.max(1, Math.round(rate / 1400));
/** Remembered hits for another sample rate: a file is often made at another one than is heard. */
export function retune(hits, from, to) {
  if (from === to) return hits;
  const a = from / thinOf(from), b = to / thinOf(to), here = Math.round(BEFORE * b), n = here + Math.round(AFTER * b), at = Math.round(BEFORE * a);
  const move = (x) => Float32Array.from({ length: n }, (_, i) => {
    const p = at + ((i - here) * a) / b, q = Math.floor(p), f = p - q, [v0, v1, v2, v3] = [-1, 0, 1, 2].map((j) => x[Math.min(x.length - 1, Math.max(0, q + j))]);
    return v1 + 0.5 * f * (v2 - v0 + f * (2 * v0 - 5 * v1 + 4 * v2 - v3 + f * (3 * (v1 - v2) + v3 - v0)));
  });
  return hits.map((h) => ({ b: move(h.b), k: move(h.k), ...(h.t && { t: move(h.t) }) }));
}

/** Second order all-pass, both poles real: a wide and gentle turn. */
function turn(hz, rate) {
  const w = (2 * Math.PI * hz) / rate, c = Math.cos(w), s = Math.sin(w), a = 1 + s;
  return [(1 - s) / a, (-2 * c) / a, 1, (-2 * c) / a, (1 - s) / a];
}
function pass(hz, rate, low) {
  const w = (2 * Math.PI * hz) / rate, c = Math.cos(w), s = Math.sin(w) / Math.SQRT2, a = 1 + s, k = (low ? 1 - c : 1 + c) / 2 / a;
  return [k, (low ? 2 : -2) * k, k, (-2 * c) / a, (1 - s) / a];
}
const step = (f, s, x) => { const y = f[0] * x + s[0]; s[0] = f[1] * x - f[3] * y + s[1]; s[1] = f[2] * x - f[4] * y; return y; };
const likeAt = (x, y, l) => { let a = 0, b = 0, c = 0; for (let i = 1; i < x.length - 1; i++) { const u = x[i], v = y[i + l]; a += u * u; b += v * v; c += u * v; } return c / Math.sqrt(a * b + 1e-30); };
/** The song does not fall on the same thin samples each time it plays, so what is the same may lie up to half a sample beside it. */
const like = (x, y) => summit(likeAt(x, y, -1), likeAt(x, y, 0), likeAt(x, y, 1))[1];
/** Between three neighbours, the middle one the highest: where the top is, -0.5 to 0.5, and how high. */
function summit(before, here, after) {
  const bend = before - 2 * here + after;
  if (!(bend < 0) || before > here || after > here) return [0, here];
  const off = Math.min(0.5, Math.max(-0.5, (0.5 * (before - after)) / bend));
  return [off, Math.min(1, here - 0.25 * (before - after) * off)];
}
/** A remembered line between two of its points. */
const between = (x, p) => { const i = Math.floor(p), f = p - i, a = x[i] ?? 0; return f ? a + ((x[i + 1] ?? 0) - a) * f : a; };
const pairs = (n) => Array.from({ length: n }, () => new Float64Array(2));

export class Align {
  constructor(rate) {
    this.rate = rate;
    this.thin = thinOf(rate);
    this.hz = rate / this.thin;
    this.lows = [pass(28, rate, false), pass(160, rate, true), pass(160, rate, true)];
    this.turns = CORNERS.map((f) => turn(f, rate));
    this.slow = CORNERS.map((f) => turn(f, this.hz));
    this.at = Math.round(BEFORE * this.hz);
    this.span = this.at + Math.round(AFTER * this.hz);
    this.ring = 2 ** Math.ceil(Math.log2(this.span + 8));
    this.size = Math.ceil(0.08 * rate); // of input kept, to bring a new turn up to date
    this.old = [new Float32Array(this.size), new Float32Array(this.size)];
    // Hits the solver has heard: { b, k, t }, low waves of bass and kick. `t`: the kick as it meets the bass, when that is not
    // what is listened to: it is heard in front of its channel's effects, where no other drum is mixed into it
    this.taught = [];
    this.past = []; // hits it has played itself and was not taught
    this.reset();
  }

  reset() {
    this.sk = pairs(3); this.sb = pairs(3); this.sq = pairs(3);
    this.b = new Float64Array(this.ring); this.k = new Float64Array(this.ring); this.q = null;
    this.w = this.count = this.pos = 0;
    this.now = this.next = 0;
    this.mix = 1;
    this.st = [pairs(2), pairs(2)]; // per channel: the turn in use, the one coming
    this.from = -1; // thin sample of the last hit
    this.stored = true;
    for (const o of this.old) o.fill(0);
  }

  /** Once per input sample, before `turnOver`. All mono. `met`: the kick as it meets the bass, if the key is not that. */
  listen(key, bass, met) {
    let k = key, b = bass;
    for (let i = 0; i < 3; i++) { k = step(this.lows[i], this.sk[i], k); b = step(this.lows[i], this.sb[i], b); }
    let q = met;
    if (met !== undefined) { this.q ||= new Float64Array(this.ring); for (let i = 0; i < 3; i++) q = step(this.lows[i], this.sq[i], q); }
    if (++this.count < this.thin) return;
    this.count = 0;
    const i = this.w++ & (this.ring - 1);
    this.b[i] = b; this.k[i] = k;
    if (this.q) this.q[i] = q;
    if (!this.stored && this.w - this.from >= this.span - this.at) this.store();
  }

  hit() { this.from = this.w; this.stored = false; }

  store() {
    this.stored = true;
    if (this.deaf) return; // it does not hear how this kick meets the bass
    const n = this.span, s = this.from - this.at, cut = (x) => Float32Array.from({ length: n }, (_, i) => (s + i < 0 ? 0 : x[(s + i) & (this.ring - 1)])), b = cut(this.b), k = cut(this.k);
    const same = (p) => like(p.b, b) > SAME && like(p.k, k) > SAME;
    if (this.taught.some(same)) return; // a song it knows is decided the same way however long it has been playing
    const twin = this.past.findIndex(same);
    if (twin >= 0) this.past.splice(twin, 1); // once is enough, and the latest is the best guess
    this.past.push({ b, k, ...(this.q && { t: cut(this.q) }) });
    if (this.past.length > KEEP) this.past.shift();
  }

  /** Earlier hits that sounded like this one up to now, each with how far it lies beside it. */
  known() {
    const n = Math.round(READ * this.hz), slip = Math.round(SLIP * this.hz), since = this.w - this.from, x = new Float64Array(n), y = new Float64Array(since), found = [];
    let xx = 0, yy = 0;
    for (let i = 0; i < n; i++) { const v = this.b[(this.w - n + i) & (this.ring - 1)]; x[i] = v; xx += v * v; }
    for (let i = 0; i < since; i++) { const v = this.k[(this.from + i) & (this.ring - 1)]; y[i] = v; yy += v * v; }
    if (xx < 1e-9 * n || yy < 1e-9) return found;
    const { past, taught } = this;
    for (let m = past.length + taught.length - 1; m >= 0 && found.length < 6; m--) {
      const p = m < taught.length ? taught[m] : past[m - taught.length];
      let best = 0, g = 0, slipped = 0, kk = 0, ky = 0, kc = 0;
      const kicks = [0, 0, 0, 0, 0];
      for (let l = -2; l <= 2; l++) { let t = 0, e = 0; for (let i = 0; i < since; i++) { const v = p.k[this.at + i + l]; t += y[i] * v; e += v * v; } const c = kicks[l + 2] = t / Math.sqrt(yy * e + 1e-30); if (c > kc) { kc = c; ky = t / (e + 1e-30); kk = l; } }
      if (kc < 0.95) continue;
      if (Math.abs(kk) < 2) kk += summit(...kicks.slice(kk + 1, kk + 4))[0];
      const lay = (l) => {
        const s = this.at + since + l - n;
        let t = 0, e = 0;
        for (let i = 0; i < n; i++) { const v = p.b[s + i]; t += x[i] * v; e += v * v; }
        const c = t / Math.sqrt(xx * e + 1e-30);
        if (c > best) { best = c; g = t / (e + 1e-30); slipped = l; }
        return c;
      };
      for (let l = -slip; l <= slip; l += 3) lay(l);
      if (best < 0.8) continue;
      const near = slipped;
      for (let l = near - 2; l <= near + 2; l++) if (l !== near) lay(l);
      const top = slipped, [off, alike] = summit(lay(top - 1), best, lay(top + 1));
      if (alike >= ALIKE) found.push({ p, g, l: top + off, kg: ky, kl: kk });
    }
    return found;
  }

  /** dB the kick gains (or loses, below 0) with each turn. null for a hit that is not known. `line(t)`: what the room leaves of the bass, as a factor. */
  weigh(line) {
    const list = this.known();
    if (!list.length) return null;
    const since = this.w - this.from, end = Math.round(COUNTS * this.hz), out = new Float64Array(TURNS).fill(99);
    for (const { p, g, l, kg, kl } of list) {
      for (let t = 0; t < TURNS; t++) {
        const s = [0, 0], f = this.slow[t - 1], met = p.t || p.k;
        let kk = 0, bb = 0, kb = 0;
        for (let i = 0; i < this.at + end; i++) {
          let y = between(p.b, i + l);
          if (t) y = step(f, s, y);
          if (i < this.at + since) continue;
          const j = i - this.at, k = kg * between(met, i + kl);
          y *= g * line(j / this.hz);
          kk += k * k; bb += y * y; kb += k * y;
        }
        // Two hits that began alike and went on differently: a turn has to be right for both.
        out[t] = Math.min(out[t], 10 * Math.log10(Math.max(1e-3, (kk + bb + 2 * kb) / (kk + bb + 1e-20))));
      }
    }
    return out;
  }

  /** Chooses for the hit that began DECIDE seconds ago. */
  decide(line) {
    const g = this.weigh(line);
    if (!g) return this.go(0); // not known: as it was played
    let best = 0;
    for (let t = 1; t < TURNS; t++) if (g[t] > g[best]) best = t;
    this.go(g[best] - g[0] >= WORTH ? best : 0); // never depends on the hit before: a song sounds the same from wherever it starts
  }

  go(t) {
    if (t === this.next) return;
    if (this.mix > 0.5) { this.now = this.next; for (const s of this.st) s[0].set(s[1]); }
    this.next = t;
    this.mix = 0;
    if (t) for (let c = 0; c < 2; c++) { const s = this.st[c][1], o = this.old[c]; s.fill(0); for (let i = 0; i < this.size; i++) step(this.turns[t - 1], s, o[(this.pos + i) % this.size]); }
  }

  /** One sample of channel `c`. Call `tick` after the last channel. */
  turnOver(x, c) {
    this.old[c][this.pos] = x;
    const b = this.next ? step(this.turns[this.next - 1], this.st[c][1], x) : x;
    if (this.mix >= 1) return b;
    const a = this.now ? step(this.turns[this.now - 1], this.st[c][0], x) : x;
    return a + (b - a) * this.mix * this.mix * (3 - 2 * this.mix);
  }

  tick() {
    if (++this.pos === this.size) this.pos = 0;
    if (this.mix < 1 && (this.mix += 1 / (FADE * this.rate)) > 1) this.mix = 1;
  }
}
