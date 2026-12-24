/**
 * Who cannot be heard, and because of whom. A loud sound hides quieter ones in its own band and,
 * more weakly, in the bands above it; far less so when they stand apart in the stereo picture.
 * Pure bookkeeping, no audio nodes.
 */
import { BANDS, bandFreq } from './mixAnalysis';

const MEMORY_S = 4;
const SILENCE = 1e-9;
const UPWARD = 10 ** -0.8;     // what is left of a masker one band higher (-8 dB)
const DOWNWARD = 10 ** -2;     // and one band lower (-20 dB)
const APART_DB = 14;           // help from standing one full pan step apart
const FREE_DB = 3;             // this much louder than everything around it: nothing is lost
const LOST_DB = -9;            // this much quieter: gone
const MATTERS = 0.15;          // nobody misses the rumble of a piano: a loss counts where a good part of the sound is

const zeros = () => new Float64Array(BANDS);

/** The reach of a sound: its own bands plus what spills over to the neighbours. */
export function reach(bands, out = zeros()) {
  for (let i = 0; i < BANDS; i++) out[i] = Math.max(bands[i], i ? out[i - 1] * UPWARD : 0);
  for (let i = BANDS - 2; i >= 0; i--) out[i] = Math.max(out[i], out[i + 1] * DOWNWARD);
  return out;
}

export class MaskMeter {
  constructor() {
    this.heard = new Map(); // id -> { total, lost, by: Map(other id -> lost to that one), reach }
  }

  /** @param sounds [{ id, pan, live, power }] everything that plays at this moment */
  update(sounds, seconds) {
    const playing = sounds.filter((s) => s.power > SILENCE);
    const keep = Math.exp(-seconds / MEMORY_S);
    playing.forEach((s) => {
      if (!this.heard.has(s.id)) this.heard.set(s.id, { total: zeros(), lost: zeros(), by: new Map(), reach: zeros(), now: new Float32Array(BANDS), nowBy: null });
      reach(s.live, this.heard.get(s.id).reach);
    });
    playing.forEach((s) => {
      const me = this.heard.get(s.id);
      // Loud moments count most; while a sound rests, what is known of it stays
      const others = playing.filter((o) => o.id !== s.id).map((o) => {
        if (!me.by.has(o.id)) me.by.set(o.id, zeros());
        return { id: o.id, taken: 0, lost: me.by.get(o.id), reach: this.heard.get(o.id).reach, near: 10 ** ((-APART_DB * Math.abs(o.pan - s.pan)) / 10) };
      });
      for (const lost of me.by.values()) for (let i = 0; i < BANDS; i++) lost[i] *= keep;
      for (let i = 0; i < BANDS; i++) {
        me.total[i] = me.total[i] * keep + s.live[i] * seconds;
        me.lost[i] *= keep;
        me.now[i] = 0;
        let around = 0;
        for (const o of others) around += o.reach[i] * o.near;
        if (!(around > 0) || !(s.live[i] > 0)) continue;
        const above = 10 * Math.log10(s.live[i] / around);
        const covered = Math.max(0, Math.min(1, (FREE_DB - above) / (FREE_DB - LOST_DB)));
        if (!covered) continue;
        me.now[i] = covered;
        const lost = s.live[i] * covered * seconds;
        me.lost[i] += lost;
        for (const o of others) {
          const taken = (lost * o.reach[i] * o.near) / around;
          o.lost[i] += taken;
          o.taken += taken;
        }
      }
      me.nowBy = others.reduce((most, o) => (o.taken > (most?.taken || 0) ? o : most), null)?.id || null;
    });
  }

  /** The same for this very moment, with the one that covers it. Null for a sound that was never heard. */
  moment(id) {
    const me = this.heard.get(id);
    return me ? { covered: me.now, by: me.nowBy } : null;
  }

  /** Per band, 0 (heard) to 1 (covered). */
  covered(id, out = new Float32Array(BANDS)) {
    const me = this.heard.get(id);
    for (let i = 0; i < BANDS; i++) out[i] = me && me.total[i] > 0 ? me.lost[i] / me.total[i] : 0;
    return out;
  }

  /** The one that covers a band most, with how much of it. */
  worstAt(id, band) {
    const me = this.heard.get(id);
    let worst = null;
    if (me) for (const other of me.by.keys()) {
      const amount = this.coveredBy(id, other, band);
      if (amount > (worst?.amount || 0)) worst = { id: other, amount };
    }
    return worst;
  }

  /** The mix was changed: what was heard before counts for less, so the picture answers soon. */
  forget(keep = 0.4) {
    for (const me of this.heard.values()) {
      [me.total, me.lost, ...me.by.values()].forEach((list) => { for (let i = 0; i < BANDS; i++) list[i] *= keep; });
    }
  }

  coveredBy(id, other, band) {
    const me = this.heard.get(id);
    return me && me.total[band] > 0 ? (me.by.get(other)?.[band] || 0) / me.total[band] : 0;
  }

  drop(id) {
    this.heard.delete(id);
    for (const me of this.heard.values()) me.by.delete(id);
  }
}

/** How much of a sound is lost in the mix, 0..1. `size` is its body on the stage, band by band. */
export function lostShare(size, covered) {
  let all = 0;
  let lost = 0;
  for (let i = 0; i < BANDS; i++) { all += size[i]; lost += size[i] * covered[i]; }
  return all > 0 ? lost / all : 0;
}

/**
 * The sounds that lose the most, each with the one that covers it and where.
 * @param sounds [{ id, size, parts }] band by band: the body on the stage, and what part of the sound it is
 * @param only look at this sound alone
 * @param shown keys that are on the list already: they leave it only when they are clearly better
 */
export function findCovered(sounds, meter, { limit = 3, threshold = 0.3, only = null, shown = null } = {}) {
  const found = [];
  sounds.forEach((s) => {
    if (only && s.id !== only) return;
    let best = null;
    sounds.forEach((o) => {
      if (o.id === s.id) return;
      for (let i = 1; i < BANDS - 1; i++) {
        if (s.parts[i - 1] + s.parts[i] + s.parts[i + 1] < MATTERS) continue;
        let score = 0;
        for (let k = i - 1; k <= i + 1; k++) score += (s.size[k] * meter.coveredBy(s.id, o.id, k)) / 3;
        if (!best || score > best.score) best = { key: `${s.id}>${o.id}`, a: s.id, b: o.id, score, band: i, freq: bandFreq(i) };
      }
    });
    // A quiet sound can be gone altogether without losing one strong band
    const share = lostShare(s.size, meter.covered(s.id));
    if (best && share >= 0.5) best.score = Math.max(best.score, share * 0.6);
    if (best && best.score >= (shown?.has(best.key) ? threshold * 0.7 : threshold)) found.push(best);
  });
  return found.sort((x, y) => y.score - x.score).slice(0, limit);
}
