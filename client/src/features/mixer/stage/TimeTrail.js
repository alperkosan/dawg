/**
 * The last two bars of every sound: what it played at each moment and how much of that was covered.
 * Time runs in place like on a step sequencer, so a beat that comes back lands on the same spot.
 * Pure bookkeeping, no audio nodes.
 */
import { BANDS, partsOf, sizeOf } from './mixAnalysis';

export const BARS = 2;
const PER_STEP = 2;          // moments per sixteenth
const HIT_RISE = 0.12;       // of the common scale (about 6 dB): a sound starts anew
const HIT_FLOOR = 0.3;       // this far below the strongest moment it is an echo, not a hit
const HIT_LENGTH = 3;        // moments a hit is followed for: the stroke, then the body
const HIT_BODY = 0.25;       // of the common scale (12 dB): what is weaker than this is only its tail
const LASTING = 0.6;        // sounding for more of the time than this, it has no hits to count
const MATTERS = 0.15;
export const COVERED = 0.5;  // more than half of a hit lost: it does not come through

export class TimeTrail {
  constructor(stepsPerBar = 16) { this.setBar(stepsPerBar); }

  setBar(stepsPerBar) {
    if (this.stepsPerBar === stepsPerBar) return;
    this.stepsPerBar = stepsPerBar;
    this.perBar = stepsPerBar * PER_STEP;
    this.slots = this.perBar * BARS;
    this.clear();
  }

  clear() {
    this.sounds = new Map();               // id -> [{ power, bands, covered, by } | null]
    this.bars = new Array(BARS).fill(null); // the number of the bar that stands there
    this.older = null;                     // and the one it is just replacing, still there ahead of the pen
    this.at = null;                        // how far the pen has come, in moments; only ever grows
    this.last = null;
    this.half = null;
    this.version = (this.version || 0) + 1;
  }

  /** Moves the pen to a place in the song, in steps. False when it stands still. */
  goTo(step) {
    if (step === this.last) return false;
    const place = step * PER_STEP;
    const phase = ((place % this.perBar) + this.perBar) % this.perBar;
    if (this.at === null) this.at = phase;
    else {
      // A loop or a jump goes on in the next free place on the same beat, whatever bar it leads to
      let on = phase - (this.at % this.perBar);
      if (on < 0) on += this.perBar;
      // A clock that trembles backwards a little is not a new bar
      if (on > this.perBar - 1 && Math.abs(step - this.last) < 1) return false;
      const from = Math.floor(this.at);
      this.at += on;
      for (let i = from + 1; i <= Math.floor(this.at); i++) this.sounds.forEach((slots) => { slots[i % this.slots] = null; });
    }
    this.last = step;
    const half = Math.floor(this.at / this.perBar);
    if (half !== this.half) {
      this.half = half;
      this.older = this.bars[half % BARS];
    }
    this.bars[half % BARS] = Math.floor(place / this.perBar) + 1;
    return true;
  }

  get slot() { return this.at === null ? null : Math.floor(this.at) % this.slots; }

  /** @param sounds [{ id, power, live, covered, by }] everything that was measured at this moment */
  write(sounds) {
    const { slot } = this;
    if (slot === null) return;
    sounds.forEach((s) => {
      if (!this.sounds.has(s.id)) this.sounds.set(s.id, new Array(this.slots).fill(null));
      const slots = this.sounds.get(s.id);
      // The loudest reading speaks for the moment
      if (slots[slot] && slots[slot].power >= s.power) return;
      slots[slot] = { power: s.power, bands: Float32Array.from(s.live), covered: Float32Array.from(s.covered), by: s.by };
    });
    this.version++;
  }

  drop(id) { this.sounds.delete(id); }

  /**
   * The hits of a sound, oldest place first: [{ slot, bar, beat, lost, by }].
   * `lost` is the part of the hit that is not heard, 0..1; `by` the one that covers it.
   */
  hits(id, top) {
    const slots = this.sounds.get(id);
    if (!slots || !(top > 0)) return [];
    const levels = slots.map((s) => (s ? Math.max(...sizeOf(s.bands, top)) : 0));
    const loudest = Math.max(...levels);
    const found = [];
    const sounding = levels.filter((level) => level > 0 && level > loudest - HIT_FLOOR).length;
    if (sounding > slots.filter(Boolean).length * LASTING) return found;
    for (let i = 0; i < this.slots; i++) {
      const past = [1, 2].map((n) => (i - n + this.slots) % this.slots).find((k) => slots[k]);
      // The moment after the pen, or after a gap in the measuring, has no past to compare with
      const isSeam = (i - 1 + this.slots) % this.slots === this.slot;
      const before = isSeam || past === undefined ? levels[i] : levels[past];
      if (levels[i] - before < HIT_RISE) continue;
      // A hit may take a moment to rise: its strongest one tells how much came through
      const next = (i + 1) % this.slots;
      const peak = i !== this.slot && levels[next] > levels[i] ? next : i;
      if (levels[peak] < loudest - HIT_FLOOR) continue;
      if (found.length && found[found.length - 1].peak === i) continue;
      found.push({ slot: i, peak, ...this._where(i), ...this._hit(slots, levels, i, peak, top) });
    }
    return found;
  }

  /** For a lasting sound: how much of all it played was not heard, 0..1, and what covered it most. */
  whole(id, top) {
    const slots = (this.sounds.get(id) || []).filter((s) => s?.power > 0);
    if (!slots.length || !(top > 0)) return { lost: 0, by: null };
    const all = slots.map((s) => this._lost(s, top));
    return { lost: all.reduce((sum, m) => sum + m.lost, 0) / all.length, by: mainCover(all) };
  }

  /** The number of the bar a moment belongs to. */
  barAt(slot) {
    const half = Math.floor(slot / this.perBar);
    return this.at !== null && half === this.half % BARS && slot > this.slot ? this.older : this.bars[half];
  }

  _where(slot) {
    const beat = (slot % this.perBar) / (PER_STEP * 4);
    return { bar: this.barAt(slot), beat: Math.floor(beat) + 1, part: Math.floor((beat % 1) * 4) + 1 };
  }

  /**
   * A drum changes while it sounds, and it is heard if either its stroke or its body comes through. So the
   * whole hit is judged, not just its loudest moment.
   */
  _hit(slots, levels, start, peak, top) {
    const moments = [];
    for (let n = 0; n < HIT_LENGTH; n++) {
      const k = (start + n) % this.slots;
      // Past the pen stands an older bar, and past a new rise the next hit
      if (!slots[k] || (n > 0 && (start + n - 1) % this.slots === this.slot)) break;
      if (k !== peak && n > 0 && levels[k] - levels[(k - 1 + this.slots) % this.slots] >= HIT_RISE) break;
      if (levels[k] >= levels[peak] - HIT_BODY) moments.push(this._lost(slots[k], top));
    }
    const all = moments.reduce((sum, m) => sum + m.weight, 0);
    const lost = all > 0 ? moments.reduce((sum, m) => sum + m.lost * m.weight, 0) / all : 0;
    return { lost, by: mainCover(moments) };
  }

  /** Only the bands that make the sound what it is count. */
  _lost({ bands, covered, by }, top) {
    const size = sizeOf(bands, top);
    const parts = partsOf(bands);
    let all = 0;
    let lost = 0;
    for (let i = 0; i < BANDS; i++) {
      if ((parts[i - 1] || 0) + parts[i] + (parts[i + 1] || 0) < MATTERS) continue;
      all += size[i];
      lost += size[i] * covered[i];
    }
    return { lost: all > 0 ? lost / all : 0, weight: all, by };
  }
}

/** The one that covers most of these hits, or null. */
export function mainCover(hits) {
  const sums = new Map();
  hits.forEach((h) => { if (h.by && h.lost > 0.2) sums.set(h.by, (sums.get(h.by) || 0) + h.lost); });
  return [...sums].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}
