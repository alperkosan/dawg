/**
 * What a Transient makes of a stretch of a channel: how hard its hits are, where their tails end, what else changes, and one
 * hit as a picture. Every number and every line comes from the engine that is heard, run over the sound that arrives there.
 *
 * With several sounds, each of them is also there by itself (a stem). The gains the engine finds on the whole channel are laid
 * on a stem: that is exactly its part of what comes out.
 */
import { processors } from '../limiter/shim.js';
import '../effects/transient-designer-processor.js';
import { Shaper, latencyOf } from './shaper.js';

export const ENDS = -30; // dB below its own top: there a tail is over
const { abs, ceil, floor, log10, max, min, round } = Math;
const WARM = 2; // seconds the engine runs in before what is looked at
const COVERED = 5; // times its energy: a sound that is this far below the rest of the channel is not heard
const RUNS_ON = -22; // dB below its own top a sound still has when the next one comes: they run into each other

const db = (energy) => 10 * log10(energy + 1e-20);
const middle = (list) => { const s = list.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
const biquad = (x, [b0, b1, b2, a1, a2]) => { const y = new Float32Array(x.length); let p = 0, q = 0, r = 0, s = 0; for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * p + b2 * q - a1 * r - a2 * s; q = p; p = x[i]; s = r; r = v; y[i] = v; } return y; };
/** As the ear weighs it (ITU-R BS.1770), at any rate */
export function weigh(x, rate) {
  const shelf = () => { const K = Math.tan((Math.PI * 1681.974450955533) / rate), Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** 0.4996667741545416, Q = 0.7071752369554196, a0 = 1 + K / Q + K * K; return [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]; };
  const high = () => { const K = Math.tan((Math.PI * 38.13547087602444) / rate), Q = 0.5003270373238773, a0 = 1 + K / Q + K * K; return [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]; };
  return x.map((side) => biquad(biquad(side, shelf()), high()));
}

/** The engine, with the gains it finds written down */
class Writer extends Shaper {
  constructor(rate) { super(rate); this.gains = []; this.onHit = null; }
  think(settings) { super.think(settings); this.gains.push(this.out, ...this.bands.map((b) => b.gain)); if (this.onHit && this.bands.some((b) => b.fresh > 0.5)) this.onHit(); }
}
/** The same gains once more, on another sound */
class Reader extends Shaper {
  constructor(rate, gains) { super(rate); this.gains = gains; this.k = 0; }
  think() { this.now ||= {}; const { gains, k } = this; this.k += 4; this.outFrom = this.out; this.out = gains[k]; this.bands.forEach((b, i) => { b.from = b.gain; b.gain = gains[k + 1 + i]; }); }
}

/** Runs `engine` over x[from..to), after `warm` samples of what is before it. Outside of x there is silence. */
function through(engine, x, settings, from, to, warm, late, notes = null) {
  const length = to - from, total = warm + length + late, y = x.map(() => new Float32Array(length)), into = x.map(() => new Float32Array(128)), out = x.map(() => new Float32Array(128)), start = from - warm;
  let n = notes ? notes.findIndex((note) => note.t >= start) : -1;
  for (let i = 0; i < total; i += 128) {
    engine.place = start + i;
    if (n >= 0) for (; n < notes.length && notes[n].t < start + i + 128; n++) engine.note(notes[n].sound, notes[n].louder, notes[n].t - start - i);
    for (let c = 0; c < x.length; c++) for (let j = 0; j < 128; j++) into[c][j] = x[c][start + i + j] || 0;
    engine.process(into, out, settings);
    for (let c = 0; c < x.length; c++) for (let j = max(0, warm + late - i); j < 128; j++) { const k = i + j - warm - late; if (k < length) y[c][k] = out[c][j]; }
  }
  return y;
}

const plain = (s) => ({ attack: s.attack || 0, tail: (s.tail || 0) / 1000, ring: s.ring || 0, mix: s.mix ?? 1, output: s.output || 0, top: s.top ?? 24 });
const touched = (s) => Object.keys(s.sounds || {}).length > 0;

export class Channel {
  /**
   * x: [left, right], from..to: the samples that are looked at. sounds: [{ id, name, levels, ends }], notes: [{ t, sound: index, louder }]
   * marks: [{ t, name }] hits of the song that come next, also of other channels. apart: every sound by itself; else hit by hit.
   */
  constructor({ x, rate, from, to, sounds = [], notes = [], marks = [], apart = false, strangers = false }) {
    Object.assign(this, { x, rate, from, to, sounds, notes, marks, apart, strangers });
    this.late = latencyOf(rate);
    this.warm = round(WARM * rate);
    this.stems = new Map();
    this.groups = new Map(); // who -> { hits, … }
    this.rest = null;
    this.heard = weigh(x, rate);
    this.loudness = db(this.sum(this.heard, from, to) / (to - from));
    this.peak = this.top(x);
    if (!apart) this.byHits(sounds.length === 1 ? notes.map((n) => n.t) : null);
  }

  ms(value) { return round((value * this.rate) / 1000); }
  sum(x, a, b) { let e = 0; for (const c of x) for (let i = max(0, round(a)); i < b && i < c.length; i++) e += c[i] * c[i]; return e; }
  top(x, a = this.from, b = this.to) { let t = 0; for (const c of x) for (let i = max(0, a); i < b && i < c.length; i++) t = max(t, abs(c[i])); return t; }
  level(x, t) { let e = 0; const w = this.ms(10); for (let i = -this.ms(1); i < this.ms(23); i += this.ms(1)) e = max(e, this.sum(x, t + i, t + i + w)); return db(e / w); }
  front(x, t) { return db(this.sum(x, t - this.ms(0.7), t + this.ms(12)) / this.ms(12.7)); }

  /** dB below which a beginning is no hit: far under what the sound comes to later, as where a pad fades in */
  least(x) { let most = 0; const w = this.ms(20); for (let i = this.from; i + w <= x[0].length; i += w) most = max(most, this.sum(x, i, i + w)); return max(-75, db(most / w) - 26); }

  /** Hits the engine finds by itself */
  find(x) {
    const engine = new Writer(this.rate), list = [];
    engine.onHit = () => list.push(engine.place);
    through(engine, x, plain({}), this.from, x[0].length, min(this.warm, this.from), 0);
    return list.filter((t) => t >= this.from);
  }

  /** Where the main force of a hit begins: a hi-hat just before a kick is not the kick */
  begins(x, t) { const w = this.ms(2), list = Array.from({ length: 24 }, (_, i) => db(this.sum(x, t + i * w, t + (i + 1) * w))), most = max(...list); return t + max(0, list.findIndex((v) => v > most - 9)) * w; }

  /** A recording, a master, older settings: every strong hit is looked at by itself. `times`: from the notes, when they are known */
  byHits(times) {
    const x = this.x, seen = this.find(x), list = [];
    for (const t of seen) if (!list.length || t - list.at(-1) > this.ms(90)) list.push(this.begins(x, t));
    const least = this.least(x), levels = list.map((t) => this.level(x, t)), most = max(...levels.filter((_, i) => list[i] < this.to)), all = list.filter((_, i) => levels[i] > most - (times ? 14 : 11) && levels[i] > least), strong = all.filter((t) => t < this.to);
    if (times) { if (strong.length > 1 || (strong.length && times.length === 1)) this.group('one', all, x, all); } else strong.forEach((t, i) => this.group(String(i + 1), [t], x, all));
  }

  /** One sound of several, by itself. Null when it has no hits: it begins too softly. */
  stem(index, x) {
    const { id } = this.sounds[index], times = this.notes.filter((n) => n.sound === index && n.t >= this.from - this.ms(5)).map((n) => this.begins(x, n.t)), seen = this.find(x), here = times.filter((t) => t < this.to);
    const hits = times.filter((t) => seen.some((s) => abs(s - t) < this.ms(60))), heard = hits.filter((t) => t < this.to);
    this.stems.set(id, x);
    if (heard.length < max(1, 0.3 * here.length) || !heard.some((t) => this.level(x, t) > this.least(x))) return null;
    this.group(id, hits, x, null);
    return this.facts(id);
  }

  /** What there is to say about the hits of one sound, before anything is done to them. `times`: also those after the stretch, a tail ends there */
  group(who, times, x, all) {
    const own = [...times].sort((a, b) => a - b), last = this.to, marks = !all ? this.marks : [...all.map((t) => ({ t, name: '' })), ...(who === 'one' ? this.marks.filter((m) => m.name !== this.sounds[0].name) : [])].sort((a, b) => a.t - b.t), recording = !this.apart && who !== 'one', gap = recording ? this.ms(35) : 0;
    let hits = own.map((t, i) => {
      const next = marks.find((m) => m.t > t + this.ms(90)), until = min((own[i + 1] ?? this.x[0].length) - t - this.ms(6), this.ms(1600), this.x[0].length - t, recording && next ? next.t - t - gap : Infinity);
      return { t, until, next: next && next.t < last + this.ms(1200) ? { after: next.t - t, name: next.name } : null, level: this.level(x, t) };
    });
    hits = hits.filter((h) => h.t < last);
    const most = max(...hits.map((h) => h.level));
    hits = hits.filter((h) => h.level > most - 14);
    const weighed = x === this.x ? this.heard : weigh(x, this.rate), every = hits;
    for (const h of hits) { h.front = this.front(weighed, h.t); h.ends = this.ends(x, h, x === this.x ? null : this.x); }
    // Numbers come from hits that nothing else falls together with, as far as there are any: the picture shows one of those
    const alone = this.apart ? hits.filter((h) => ![...this.groups, ...this.others(who)].some(([other, g]) => other !== who && (g.times || g).some((t) => abs(t - h.t) < this.ms(50)))) : hits;
    if (alone.length > 2) hits = alone;
    const was = middle(hits.map((h) => h.ends)), loud = middle(hits.map((h) => h.level)), runs = this.runsOn(x, every, gap);
    const fits = runs ? hits.filter((h) => h.next?.name === runs.name && this.toMs(h.next.after) < runs.ms * 1.5) : hits, score = (h) => abs(h.ends - was) / 20 + abs(h.level - loud) + this.bulge(x, h) / 3;
    this.groups.set(who, { times: own, hits, every, x, was, runs, gap, shown: [...(fits.length ? fits : hits)].sort((a, b) => score(a) - score(b))[0] });
  }
  /** Notes of sounds whose stem has not arrived yet */
  others(who) { return this.sounds.map(({ id }, i) => [id, this.notes.filter((n) => n.sound === i).map((n) => n.t)]).filter(([id]) => id !== who && !this.groups.has(id)); }
  toMs(samples) { return (samples / this.rate) * 1000; }
  facts(who) { const g = this.groups.get(who); return g && { who, was: g.was, runs: g.runs, count: g.every.length, shown: g.shown }; }

  /** ms after a hit until its tail is gone for good. What another sound covers is not heard and does not count. */
  ends(x, { t, until, level }, whole = null) { const w = this.ms(5); let end = 0; for (let i = 0; i + w <= until; i += w) { const e = this.sum(x, t + i, t + i + w); if (db(e / w) > level + ENDS && !(whole && this.sum(whole, t + i, t + i + w) > COVERED * e)) end = i + w; } return this.toMs(end); }
  /** dB a tail rises again on its way down: another hit has come in between */
  bulge(x, h) { let low = 1e9, most = 0; const w = this.ms(15); for (let i = this.ms(60); i + w <= min(h.until, (h.next?.after ?? 1e9) - this.ms(20)); i += w) { const d = max(ENDS, db(this.sum(x, h.t + i, h.t + i + w) / w) - h.level); low = min(low, d); most = max(most, d - low); } return most; }
  /** Does it still sound when the next one comes? { name, ms, db }, or null */
  runsOn(x, hits, gap) {
    const late = hits.map((h) => h.next && [db(this.sum(x, h.t + h.next.after - this.ms(20) - gap, h.t + h.next.after - this.ms(3) - gap) / this.ms(17)) - h.level, h.next.after, h.next.name]).filter((q) => q && q[0] > RUNS_ON);
    if (late.length < 0.3 * hits.length) return null;
    const count = {};
    late.forEach(([, , name]) => { count[name] = (count[name] || 0) + 1; });
    const name = Object.entries(count).sort((a, b) => b[1] - a[1])[0][0], same = late.filter((q) => q[2] === name);
    return { name, ms: min(...same.map((q) => this.toMs(q[1]))), db: middle(same.map((q) => q[0])) };
  }

  /** The engine with these settings: an older project keeps the one it was made with */
  engine(settings, Kind = Writer) {
    if (!((settings.engine ?? 0) >= 0.5)) return null;
    const engine = new Kind(this.rate);
    if (this.apart && touched(settings)) engine.know(this.sounds.map(({ id, levels, ends }) => { const own = settings.sounds[id]; return own ? { id, levels, ends, attack: own.attack || 0, tail: (own.tail || 0) / 1000, ring: own.ring || 0 } : { id, levels, ends, follows: true }; }), this.strangers);
    return engine;
  }
  old(settings, x, from, to) {
    globalThis.sampleRate = this.rate;
    const Kind = processors['transient-designer-processor'], node = new Kind(), params = Object.fromEntries(Kind.parameterDescriptors.map((d) => [d.name, Float32Array.of(Number(settings[d.name] ?? d.defaultValue))]));
    return through({ process: (a, b) => node.process([a], [b], params) }, x, null, from, to, min(this.warm, from), 0);
  }
  /** x[from..to) with these settings, and the gains that did it */
  run(settings, from, to) {
    const engine = this.engine(settings);
    if (!engine) return { y: this.old(settings, this.x, from, to), gains: null };
    const y = through(engine, this.x, plain(settings), from, to, min(this.warm, from), this.late, engine.sounds.length ? this.notes : null);
    return { y, gains: engine.gains };
  }
  part(who, run, settings, from, to) { const x = this.stems.get(who); return x && run.gains ? through(new Reader(this.rate, run.gains), x, plain(settings), from, to, min(this.warm, from), this.late) : run.y; }

  /** A few hits close together that are like all of them: enough to learn from */
  some({ hits, was }) { const like = [...hits].sort((a, b) => abs(a.ends - was) - abs(b.ends - was)).slice(0, max(3, ceil(hits.length * 0.7))).sort((a, b) => a.t - b.t); let best = like.slice(0, 1); for (let i = 0; i < like.length; i++) { const run = like.slice(i, i + 5).filter((h) => h.t - like[i].t < 5 * this.rate); if (run.length > best.length) best = run; } return best; }

  /** What these settings make of everybody. `only`: of one sound, for its curve */
  look(settings, only = null) {
    const some = only && this.some(this.groups.get(only)), from = max(0, (some ? some[0].t : this.from) - this.ms(50)), to = some ? min(this.x[0].length, some.at(-1).t + some.at(-1).until + this.ms(10)) : this.x[0].length, run = this.run(settings, from, to), move = (list) => { const y = list.map((side) => { const z = new Float32Array(this.x[0].length); z.set(side, from); return z; }); return y; }, whole = move(run.y), all = {};
    const weighed = this.apart ? null : weigh(whole, this.rate);
    for (const [who, g] of this.groups) {
      if (only && who !== only) continue;
      const y = this.apart ? move(this.part(who, run, settings, from, to)) : whole, heard = weighed || weigh(y, this.rate), hits = some || g.hits, each = (some || g.every).map((h) => this.front(heard, h.t) - h.front);
      all[who] = { hard: middle(some ? each : each.filter((_, i) => g.hits.includes(g.every[i]))), ends: middle(hits.map((h) => this.ends(y, h, this.apart ? whole : null))), was: g.was, runs: some ? null : this.runsOn(y, g.every, g.gap), each };
    }
    if (only) return { all };
    const out = { all, louder: db(this.sum(weigh(whole, this.rate), this.from, this.to) / (this.to - this.from)) - this.loudness, peak: this.top(whole), over: this.over(whole) };
    if (this.apart && touched(settings)) out.leaks = this.leaks(settings, all);
    return out;
  }

  /** Sounds that are not set themselves, but change where they fall together with one that is: [{ who, with, db }] */
  leaks(settings, all) {
    const list = [];
    for (const [who, g] of this.groups) {
      if ((settings.sounds[who] || settings).attack) continue;
      for (const [other, own] of Object.entries(settings.sounds)) {
        const by = this.groups.get(other);
        if (other === who || !own.attack || !by) continue;
        const both = g.every.map((h, i) => [h, all[who].each[i]]).filter(([h]) => 10 ** (h.front / 10) * this.ms(12.7) > 0.2 * this.sum(this.heard, h.t - this.ms(0.7), h.t + this.ms(12)) && by.times.some((t) => abs(t - h.t) < this.ms(12)));
        if (both.length > 1) list.push({ who, with: other, db: middle(both.map((p) => p[1])) });
      }
    }
    return list.filter((l) => abs(l.db) >= 1).sort((a, b) => abs(b.db) - abs(a.db));
  }

  /** `alone`: this is the whole song. Else the whole song at the master with this effect switched off. How this channel gets there is read from the two. */
  among(mix, volume, alone = false) {
    if (alone) { const nothing = new Float32Array(this.x[0].length); this.rest = { x: [nothing, nothing], gains: [volume, volume] }; this.before = this.over(this.x); return this.before; }
    const gains = mix.map((side, c) => { let xy = 0, xx = 1e-12; for (let i = this.from; i < this.to && i < side.length; i++) { xy += side[i] * this.x[c][i]; xx += this.x[c][i] ** 2; } return xy / xx; });
    this.rest = { x: mix.map((side, c) => side.map((v, i) => (v - gains[c] * (this.x[c][i] || 0)) * volume)), gains: gains.map((g) => g * volume) };
    this.before = this.over(this.x);
    return this.before;
  }
  /** dBFS the top of the song reaches with this sound in it, or null while nobody knows */
  over(y) { const { rest } = this; if (!rest) return null; let t = 0; for (let c = 0; c < 2; c++) for (let i = this.from; i < this.to; i++) t = max(t, abs(rest.x[c][i] + rest.gains[c] * y[c][i])); return 20 * log10(t + 1e-9); }

  /**
   * dBFS where pushed hits have to end so that the song does not go over because of them: as high as that can be, for the hits
   * to stay hard. Where nobody knows the song, or something at its end holds it anyway: as high as this channel was before.
   */
  hold(settings) {
    const peak = 20 * log10(max(1e-4, this.peak)), most = max(0, this.before ?? 0) + 0.05;
    let low = peak, high = min(24, peak + 24);
    if (this.rest) for (let i = 0; i < 7; i++) {
      const top = (low + high) / 2, y = this.x.map(() => new Float32Array(this.to)), { y: part } = this.run({ ...settings, top }, this.from, this.to);
      part.forEach((side, c) => y[c].set(side, this.from));
      if (this.over(y) <= most) low = top; else high = top;
    }
    return floor(low * 10) / 10;
  }

  /** One hit in columns: { was, now, others } as tops, seconds before it and after it */
  picture(who, settings, before, after, columns) {
    const g = this.groups.get(who), from = g.shown.t - round(before * this.rate), length = round((before + after) * this.rate), start = max(0, from), run = this.run(settings, start, from + length), own = this.apart ? this.part(who, run, settings, start, from + length) : run.y, skip = start - from;
    const tops = (get) => { const out = new Float32Array(columns), wide = max(length / columns, 0.0012 * this.rate); for (let k = 0; k < columns; k++) { let t = 0; const a = floor((k * length) / columns), b = min(length, ceil(a + wide)); for (let c = 0; c < 2; c++) for (let j = a; j < b; j++) t = max(t, abs(get(c, j))); out[k] = t; } return out; };
    return { who, seconds: after, was: tops((c, j) => g.x[c][from + j] || 0), now: tops((c, j) => own[c][j - skip] || 0), others: this.apart ? tops((c, j) => (run.y[c][j - skip] || 0) - (own[c][j - skip] || 0)) : null };
  }

  /** The stretch as it arrives, for a sound without hits */
  outline(columns) { const width = (this.to - this.from) / columns; return Float32Array.from({ length: columns }, (_, k) => this.top(this.x, floor(this.from + k * width), ceil(this.from + (k + 1) * width))); }
}
