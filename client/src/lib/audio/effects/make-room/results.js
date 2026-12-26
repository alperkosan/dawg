/**
 * What a listener gets, for any place of the one control, any kick that is proposed, and without the effect: numbers per hit
 * and the peaks of the bass, read from the sound the engine makes (`result` in public/worklets/make-room/work.js).
 *
 * const r = resultsOf(status.take)                      // or status.shorter.take, status.suits[0].take
 * r.before                                              // Promise: without the effect
 * await r.at(settingsAt(t, take))                       // measured; null when it was overtaken by a later question
 * r.quick(t)                                            // at once, between places measured before; null until they are
 * r.close()                                             // nobody looks any more
 */
import { workshop } from './MakeRoomEffect.js';

export const FRONT = 16; // dB: the end of the axis at which the kick is in front
const PLACES = 8; // steps along the axis that are measured before a hand asks for them
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), round = (v, k) => Math.round(v * k) / k;

/** Seconds between two close hits. */
export function oftenIn({ hits }) { const gaps = hits.map((h) => h.gap).sort((a, b) => a - b); return gaps[Math.floor(gaps.length * 0.1)] || 1; }

/**
 * One control for both settings. t: 0 the bass in front, never pulled; 1 the kick in front. The depth goes evenly along it, for
 * the ear too; how fast the bass is back follows from what the solver found: a small pull is over sooner, a deep one takes a
 * little longer, always before the next hit. The place of the solver itself gives exactly its settings.
 */
export function settingsAt(t, take) {
  const { settings } = take.found, depth = round(FRONT * clamp(t, 0, 1), 10), { depth: d0, back: b0 } = settings;
  if (depth === round(d0, 10)) return { ...settings };
  const back = depth < d0 ? b0 * (0.8 + (0.2 * depth) / d0) : Math.max(b0, Math.min(0.85 * oftenIn(take), b0 * (1 + (0.4 * (depth - d0)) / Math.max(1, FRONT - d0))));
  return { ...settings, depth, back: round(clamp(back, 0.05, 0.6), 1000) };
}
export const placeOf = ({ depth }) => clamp(depth / FRONT, 0, 1);

const between = (a, b, f) => a + (b - a) * f;
/** Between two measured places. */
function blend(a, b, f) {
  const near = f < 0.5 ? a : b, { limits } = a, line = (x, y) => (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y) ? (f < 0.5 ? x : y) : between(x, y, f));
  const hits = near.hits.map((hit, i) => {
    const [over, push, tail] = ['over', 'push', 'tail'].map((name) => line(a.hits[i][name], b.hits[i][name]));
    return { ...hit, over, push, tail, clear: hit.counts && over >= limits.over && !(tail > limits.tail) && push >= limits.push };
  });
  return {
    ...near, hits, over: line(a.over, b.over), tail: line(a.tail, b.tail), bass: a.bass.map((v, i) => between(v, b.bass[i], f)),
    clear: hits.filter((h) => h.clear).length, eaten: hits.filter((h) => h.counts && h.push < limits.push).length,
  };
}

const open = new WeakMap();

class Results {
  constructor(take) {
    this.take = take;
    this.places = new Map(); // step -> what was measured there
    this.exact = new Map(); // depth and return -> Promise
    this.line = [];
  }

  /** One question at a time, a hand first, so that nothing piles up while it moves. */
  _ask(settings, quick) {
    return new Promise((resolve, reject) => {
      const job = { data: { id: this.take.id, settings, quick }, resolve, reject };
      if (quick) this.line.push(job); else {
        this.line.filter((other) => !other.data.quick).forEach((old) => old.resolve(null));
        this.line = [job, ...this.line.filter((other) => other.data.quick)];
      }
      this._next();
    });
  }

  async _next() {
    if (this.busy) return;
    this.busy = true;
    while (this.line.length && !this.closed) { const { data, resolve, reject } = this.line.shift(); try { resolve(await workshop.run('result', data)); } catch (error) { reject(error); } }
    this.busy = false;
  }

  _measured({ depth, back, align }) {
    const settings = { ...this.take.found.settings, depth, back, ...(align !== undefined && { align }) }, name = `${depth} ${back} ${settings.align}`;
    if (!this.exact.has(name)) {
      const asked = this._ask(settings, false);
      this.exact.set(name, asked);
      asked.then((found) => { if (!found) this.exact.delete(name); }, () => this.exact.delete(name));
      if (this.exact.size > 24) this.exact.delete(this.exact.keys().next().value);
    }
    return this.exact.get(name);
  }

  get before() { return (this.dry ||= this._ask({ ...this.take.found.settings, depth: 0, align: 0 }, true)); }

  at(settings) { return this._measured(settings); }

  /** Measures the places along the axis, those around `t` first. Resolves when all are there. */
  prepare(t = placeOf(this.take.found.settings)) {
    return (this.ready ||= Promise.all(Array.from({ length: PLACES + 1 }, (_, i) => i).sort((a, b) => Math.abs(a / PLACES - t) - Math.abs(b / PLACES - t))
      .map(async (i) => { const found = await this._ask(settingsAt(i / PLACES, this.take), true); if (found) this.places.set(i, found); })).then(() => this.places.size === PLACES + 1));
  }

  quick(t) {
    this.prepare(t).catch(() => { this.ready = null; });
    const p = clamp(t, 0, 1) * PLACES, i = Math.min(PLACES - 1, Math.floor(p)), a = this.places.get(i), b = this.places.get(i + 1);
    return a && b ? blend(a, b, p - i) : null;
  }

  close() { this.closed = true; this.line.forEach(({ resolve }) => resolve(null)); this.line = []; open.delete(this.take); }
}

/** One for every take, made when it is first asked for. */
export function resultsOf(take) {
  if (!open.has(take)) open.set(take, new Results(take));
  return open.get(take);
}
