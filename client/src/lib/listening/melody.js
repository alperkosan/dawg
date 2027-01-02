/**
 * The notes of a melody that one voice hums, sings or whistles.
 *
 * Two steps, so that the second can be asked again with other wishes while the voice is only heard once:
 * `trackPitch` follows the pitch of the voice, `findNotes` reads notes from it. Nothing is decided while
 * somebody still sings: a slide into a note and a second note look the same until it is known what follows.
 */
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

const HOP = 0.01; // seconds between two looks
const LOOK = 0.032; // how long the voice is compared with itself
const BLINK = 0.016; // how long its loudness is taken over: a "d" is shorter than a look
const LOWEST = 65, HIGHEST = 2100; // Hz: a deep hum, a high whistle
const SPEECH_RATE = 16000; // all that is needed to hear a pitch
const UNVOICED = 0.32; // how unlike itself a sound may be from one wave to the next and still have a pitch
const LONGER = 0.04; // what every octave further down costs
const SILENT = -120;

const noteOfHz = (hz) => 69 + 12 * Math.log2(hz / 440);
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

/** Every `by`th sample, without what would fold back. */
function thin(x, by) {
  if (by === 1) return x;
  const reach = by * 4, taps = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => {
    const t = (i - reach) / by, w = (Math.PI * (i - reach)) / (reach + 1);
    return (t ? Math.sin(Math.PI * t * 0.9) / (Math.PI * t) : 0.9) * (0.5 + 0.5 * Math.cos(w));
  });
  const all = taps.reduce((a, b) => a + b, 0), out = new Float32Array(Math.floor(x.length / by));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += (x[i * by + k] || 0) * taps[k + reach];
    out[i] = sum / all;
  }
  return out;
}

/** The pitches that one moment may have, each with its price: how unlike the sound is to itself one wave later (YIN). */
function candidates(x, at, size, least, most, diff) {
  let sum = 0;
  diff[0] = 1;
  for (let lag = 1; lag <= most; lag++) {
    let d = 0;
    for (let i = at, end = at + size; i < end; i++) { const e = x[i] - x[i + lag]; d += e * e; }
    sum += d;
    diff[lag] = sum > 0 ? (d * lag) / sum : 1;
  }
  const found = [];
  for (let lag = least; lag < most; lag++) {
    if (diff[lag] > 0.6 || diff[lag] > diff[lag - 1] || diff[lag] >= diff[lag + 1]) continue;
    const a = diff[lag - 1], b = diff[lag], c = diff[lag + 1], off = (a - c) / (2 * (a - 2 * b + c) || 1);
    const place = lag + off;
    // Two waves, or three, are as like the next two as one is: the shortest is the pitch
    found.push({ lag: place, price: Math.max(0, b - ((a - c) * off) / 4) + LONGER * Math.log2(place / least) });
  }
  return found.sort((a, b) => a.price - b.price).slice(0, 6);
}

/**
 * @param {Float32Array} samples one channel
 * @returns {{ step: number, pitch: Float32Array, level: Float32Array, pulse: Float32Array }} every `step` seconds: the
 *   note as a MIDI number between the keys (NaN where there is none), the level in dB, and the same of a shorter moment
 */
export function trackPitch(samples, rate) {
  const by = Math.max(1, Math.round(rate / SPEECH_RATE)), x = thin(samples, by), slow = rate / by;
  const size = Math.round(LOOK * slow), most = Math.ceil(slow / LOWEST), least = Math.max(2, Math.floor(slow / HIGHEST));
  const hop = HOP * slow, count = Math.max(0, Math.floor((x.length - size - most - 2) / hop) + 1);
  const pitch = new Float32Array(count).fill(NaN), level = new Float32Array(count), pulse = new Float32Array(count);
  const loudness = (at, n) => {
    let sum = 0;
    for (let i = at; i < at + n; i++) sum += x[i] * x[i];
    return sum > 0 ? Math.max(SILENT, 10 * Math.log10(sum / n)) : SILENT;
  };
  const blink = Math.round(BLINK * slow);
  for (let f = 0; f < count; f++) {
    const at = Math.round(f * hop);
    level[f] = loudness(at, size);
    pulse[f] = loudness(at + ((size - blink) >> 1), blink);
  }
  const ordered = Float32Array.from(level).sort(), loud = ordered[Math.floor(count * 0.95)] ?? SILENT, quiet = ordered[Math.floor(count * 0.05)] ?? SILENT;
  // The room counts as silence, unless somebody sang through to the end
  const floor = Math.max(loud - 38, Math.min(quiet + 8, loud - 24), -70);

  // The likeliest way through all moments: a voice does not jump an octave for a hundredth of a second
  const diff = new Float32Array(most + 2), ways = [];
  let before = [{ cost: 0, note: null }];
  for (let f = 0; f < count; f++) {
    const now = [{ note: null, own: level[f] < floor ? 0 : UNVOICED }];
    if (level[f] >= floor) {
      for (const { lag, price } of candidates(x, Math.round(f * hop), size, least, most, diff)) now.push({ note: noteOfHz(slow / lag), own: price });
    }
    for (const state of now) {
      state.cost = Infinity;
      before.forEach((from, i) => {
        const change = state.note === null && from.note === null ? 0
          : state.note === null || from.note === null ? 0.25
            : Math.min(1.2, 0.12 * Math.abs(state.note - from.note));
        if (from.cost + change < state.cost) { state.cost = from.cost + change; state.from = i; }
      });
      state.cost += state.own;
    }
    const cheapest = Math.min(...now.map((s) => s.cost));
    now.forEach((s) => { s.cost -= cheapest; });
    ways.push(now);
    before = now;
  }
  for (let f = count - 1, i = before.findIndex((s) => s.cost === 0); f >= 0; f--) {
    const state = ways[f][i];
    if (state.note !== null) pitch[f] = state.note;
    i = state.from;
  }
  return { step: HOP, pitch, level, pulse };
}

/** How far the voice as a whole lies beside the keys of a piano, -0.5 to 0.5. Nobody hums to a tuning fork. */
export function tuningOf(pitch, from = 0, to = pitch.length) {
  let re = 0, im = 0;
  for (let f = Math.max(1, from); f < to; f++) {
    const p = pitch[f];
    if (!(Math.abs(p - pitch[f - 1]) < 0.15)) continue; // only where the voice rests
    re += Math.cos(2 * Math.PI * p); im += Math.sin(2 * Math.PI * p);
  }
  return re || im ? Math.atan2(im, re) / (2 * Math.PI) : 0;
}

/** Stretches with a pitch; a hole that is too short to be a breath does not end one. */
function voiced(pitch, hole = 3) {
  const parts = [];
  for (let f = 0; f < pitch.length; f++) {
    if (Number.isNaN(pitch[f])) continue;
    const last = parts.at(-1);
    if (last && f - last.to <= hole && Math.abs(pitch[f] - pitch[last.to - 1]) < 1) last.to = f + 1;
    else parts.push({ from: f, to: f + 1 });
  }
  return parts;
}

/** The keys a stretch rests on: every key costs something, so a slide or a vibrato does not earn one of its own. */
function keysOf(pitch, { from, to }, price) {
  const sung = [];
  for (let f = from; f < to; f++) if (!Number.isNaN(pitch[f])) sung.push(pitch[f]);
  const low = Math.floor(Math.min(...sung)) - 1, keys = Math.ceil(Math.max(...sung)) + 2 - low;
  let cost = new Float64Array(keys).fill(price);
  const came = [];
  for (let f = from; f < to; f++) {
    const best = cost.reduce((b, c, i) => (c < cost[b] ? i : b), 0), next = new Float64Array(keys), source = new Int16Array(keys);
    for (let k = 0; k < keys; k++) {
      const change = f > from && cost[best] + price < cost[k];
      source[k] = change ? best : k;
      const off = pitch[f] - (low + k);
      next[k] = (change ? cost[best] + price : cost[k]) + (Number.isNaN(off) ? 0 : Math.min(3, 4 * off * off));
    }
    came.push(source); cost = next;
  }
  const notes = [];
  for (let f = to - 1, k = cost.reduce((b, c, i) => (c < cost[b] ? i : b), 0); f >= from; f--) {
    if (notes[0]?.key === low + k) notes[0].from = f; else notes.unshift({ key: low + k, from: f, to: f + 1 });
    k = came[f - from][k];
  }
  return notes;
}

/**
 * Where "da da da" on one key begins again: the voice gets quieter for a moment and is back at once. Choirs and
 * trembling voices get quieter too, but take their time to come back.
 */
function repeats(level, { from, to }, dip) {
  const cuts = [], near = 12, back = 6;
  const most = (a, b) => { let m = SILENT; for (let i = Math.max(from, a); i <= Math.min(to - 1, b); i++) m = Math.max(m, level[i]); return m; };
  for (let f = from + 4; f < to - 4; f++) {
    let lowest = true;
    for (let i = Math.max(from, f - back); i <= Math.min(to - 1, f + back) && lowest; i++) lowest = i < f ? level[i] > level[f] : level[i] >= level[f];
    if (lowest && most(f - near, f - 1) - level[f] >= dip && most(f + 1, f + back) - level[f] >= dip) cuts.push(f);
  }
  return cuts;
}

/**
 * @param {ReturnType<typeof trackPitch>} track
 * @param {{ detail?: number }} wish 0: only what is surely a note, 1: every little one
 * @returns {{ start: number, end: number, pitch: number, velocity: number }[]} seconds and MIDI numbers, one after the other
 */
export function findNotes({ step, pitch, level, pulse }, { detail = 0.5 } = {}) {
  const shortest = 0.16 - 0.1 * detail, price = 26 - 18 * detail, dip = 9 - 6 * detail;
  const tuned = new Float32Array(pitch.length), reach = Math.round(5 / step);
  // A voice without an instrument sinks slowly: what counts is how it lies around this moment
  for (let f = 0, tuning = 0; f < pitch.length; f++) {
    if (f % 25 === 0) { const now = tuningOf(pitch, f - reach, f + reach); tuning = f ? tuning + wrap(now - tuning) : now; }
    tuned[f] = pitch[f] - tuning;
  }
  let notes = voiced(tuned).flatMap((part) => keysOf(tuned, part, price).map((n, i, all) => ({ ...n, joined: i > 0, goes: i < all.length - 1 })));

  // Too short to be meant: the way into the next note, or out of the last one
  const most = Math.round(shortest / step);
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.to - n.from >= most) continue;
    if (n.goes) { notes[i + 1].from = n.from; notes[i + 1].joined = n.joined; } else if (n.joined) { notes[i - 1].to = n.to; notes[i - 1].goes = false; }
    notes.splice(i, 1); i = Math.max(-1, i - 2);
  }
  notes = notes.reduce((list, n) => { // one key again, without a pause: it was never left
    const last = list.at(-1);
    if (last && n.joined && last.key === n.key && last.to === n.from) last.to = n.to; else list.push({ ...n });
    return list;
  }, []);
  notes = notes.flatMap((n) => {
    const edges = [n.from, ...repeats(pulse, n, dip).filter((f, i, all) => f - (all[i - 1] ?? n.from) >= most && n.to - f >= most), n.to];
    return edges.slice(1).map((to, i) => ({ ...n, from: edges[i], to }));
  });

  const loudness = notes.map((n) => level.slice(n.from, n.to).reduce((a, b) => Math.max(a, b), SILENT)), usual = median(loudness);
  const middle = LOOK / 2; // a look begins before the moment it tells about
  return notes.map((n, i) => ({
    start: n.from * step + middle, end: n.to * step + middle, pitch: clamp(n.key, 0, 127),
    velocity: Math.round(clamp(96 + 2 * (loudness[i] - usual), 60, 120)),
  }));
}

const wrap = (x) => x - Math.round(x);
