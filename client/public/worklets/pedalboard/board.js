/**
 * The chain of the Pedalboard. The order comes from the `At` values; a pedal that is off, or in its box, lets the sound by.
 * The delay through the board is always LATENCY: every pedal that clips takes LATE samples, on or off.
 *
 * A footswitch cross-fades in 6 ms. A new order cannot be cross-faded (the pedals have one state each), so the sound dips for
 * 20 ms around the change.
 */
import { BlockDelay } from '../oversampler.js';
import { CLIPS, LATE, MAKERS, RINGS } from './pedals.js';
import { KINDS, PEDALS } from './params.js';
import { gainOf } from './parts.js';

export const LATENCY = LATE * CLIPS.size;
const BLOCK = 128;
const WHOLE = new Set(['ampVoice', 'ampCab', 'tremNote', 'delayNote']);
export const WATCH = 128; // points of the picture of one cable: 8 blocks

export class Board {
  constructor(rate) {
    this.rate = rate;
    this.slots = Object.fromEntries(KINDS.map((kind) => [kind, {
      kind, on: null, pedal: null, clips: CLIPS.has(kind), knobs: {},
      wait: CLIPS.has(kind) ? [new BlockDelay(LATE), new BlockDelay(LATE)] : null,
      dry: [new Float32Array(BLOCK), new Float32Array(BLOCK)],
    }]));
    this.order = null; this.next = null; this.dip = 1; this.rest = 0;
    this.gains = {}; this.places = {};
    this.watch = null; // kind -> { wave, peak, light }: what leaves each pedal
  }

  /** The order the places ask for, or null while they are still moving. */
  wanted(values) {
    const stands = [];
    let still = true;
    for (const kind of KINDS) {
      const at = values[`${kind}At`], whole = Math.round(at);
      if (Math.abs(at - whole) > 0.01 || Math.abs(at - (this.places[kind] ?? at)) > 0.002) still = false; // passing by
      this.places[kind] = at;
      if (whole > 0) stands.push([whole, kind]);
    }
    if (!still) return null;
    const placed = stands.sort((a, b) => a[0] - b[0]).map(([, kind]) => kind);
    return [...placed, '|', ...KINDS.filter((kind) => !placed.includes(kind))];
  }

  glide(from, goal, n) { const next = from + (goal - from) * (1 - Math.exp(-n / (0.012 * this.rate))); return Math.abs(goal - next) < 1e-5 ? goal : next; }

  process(input, output, values, song, n = output[0].length) {
    const [l, r] = [output[0], output[1] || output[0]], wanted = this.wanted(values);
    this.order ??= wanted || [...KINDS];
    this.next = wanted && wanted.join() !== this.order.join() ? wanted : wanted ? null : this.next;
    if (this.next && this.dip === 0) { this.order = this.next; this.next = null; this.rest = 0.008 * this.rate; }

    this.level(input[0], l, 'input', values, n);
    if (r !== l) this.level(input[1] || input[0], r, 'input', values, n);
    this.gains.input = this.gains.inputNext;
    this.see('input', l, n);

    let placed = true;
    for (const kind of this.order) {
      if (kind === '|') { placed = false; continue; }
      this.step(this.slots[kind], l, r, values, song, n, placed && values[`${kind}On`] >= 0.5);
      if (placed) this.see(kind, l, n);
    }

    this.level(l, l, 'output', values, n);
    if (r !== l) this.level(r, r, 'output', values, n);
    this.gains.output = this.gains.outputNext;

    const goal = this.next || this.rest > 0 ? 0 : 1, step = (goal ? 1 : -1) / (0.005 * this.rate);
    this.rest = Math.max(0, this.rest - n);
    if (this.dip !== goal || !goal) {
      for (let i = 0; i < n; i++) { this.dip = Math.min(1, Math.max(0, this.dip + step)); const g = this.dip * this.dip * (3 - 2 * this.dip); l[i] *= g; if (r !== l) r[i] *= g; }
    }
  }

  level(from, to, name, values, n) {
    const goal = gainOf(values[name]), last = this.gains[name] ?? goal, next = this.gains[`${name}Next`] = this.glide(last, goal, n), step = (next - last) / n;
    for (let i = 0; i < n; i++) to[i] = from[i] * (last + step * i);
  }

  step(slot, l, r, values, song, n, on) {
    const { kind, dry, wait } = slot, goal = on ? 1 : 0;
    const starts = slot.on === null;
    if (starts) slot.on = goal;
    if (wait) {
      dry[0].set(wait[0].push(l).subarray(0, n)); dry[1].set(wait[1].push(r).subarray(0, n));
    } else if (slot.on !== 1 || goal !== 1 || RINGS.has(kind)) { dry[0].set(l); dry[1].set(r); }
    const rings = RINGS.has(kind) && slot.pedal && slot.quiet < 6 * this.rate;
    if (!slot.on && !goal && !rings) {
      if (wait) { l.set(dry[0]); r.set(dry[1]); }
      if (slot.pedal && !RINGS.has(kind)) slot.pedal = null; // starts afresh, without what it last held
      return;
    }
    slot.pedal ??= new MAKERS[kind](this.rate);
    slot.quiet = goal ? 0 : (slot.quiet || 0) + n;
    for (const [name] of PEDALS[kind]) {
      const key = `${kind}${name}`, value = WHOLE.has(key) ? Math.round(values[key]) : values[key];
      slot.knobs[name] = WHOLE.has(key) || slot.knobs[name] === undefined ? value : this.glide(slot.knobs[name], value, n);
    }
    const knob = (name) => slot.knobs[name], step = 1 / (0.006 * this.rate);
    if (RINGS.has(kind)) { // the foot closes the way in, not the way out
      for (let i = 0; i < n; i++) { slot.on = goal ? Math.min(1, slot.on + step) : Math.max(0, slot.on - step); l[i] = dry[0][i] * slot.on; r[i] = dry[1][i] * slot.on; }
      const held = slot.hold ||= [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      held[0].set(l); held[1].set(r);
      slot.pedal.process(l, r, n, knob, song);
      if (slot.on < 1) for (let i = 0; i < n; i++) { l[i] += dry[0][i] - held[0][i]; r[i] += dry[1][i] - held[1][i]; }
      return;
    }
    slot.pedal.process(l, r, n, knob, song);
    if (slot.on === goal && goal === 1) return;
    for (let i = 0; i < n; i++) {
      slot.on = goal ? Math.min(1, slot.on + step) : Math.max(0, slot.on - step);
      l[i] = dry[0][i] + (l[i] - dry[0][i]) * slot.on; r[i] = dry[1][i] + (r[i] - dry[1][i]) * slot.on;
    }
  }

  see(kind, x, n) {
    if (!this.watch) return;
    let most = 0;
    for (let i = 0; i < n; i++) { const v = Math.abs(x[i]); if (v > most) most = v; }
    const w = this.watch[kind] ||= { wave: new Float32Array(WATCH), peak: 0 };
    w.peak = Math.max(w.peak, most);
    w.light = this.slots[kind]?.pedal?.light ?? 1;
    const every = n / 16, last = WATCH - 16;
    w.wave.copyWithin(0, 16);
    for (let i = 0; i < 16; i++) w.wave[last + i] = x[Math.floor(i * every)];
  }

  slept(seconds) { for (const slot of Object.values(this.slots)) slot.pedal?.slept?.(seconds, (name) => slot.knobs[name]); }
}
