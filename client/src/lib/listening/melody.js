import { isInKey, keyOf } from './key';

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
const RUMBLE = 75; // Hz: what lies below is a fan, the mains or a kick, not a voice
const UNVOICED = 0.44; // how unlike itself a sound may be from one wave to the next and still have a pitch
const LONGER = 0.04; // what every octave further down costs
const FINE = 0.2, APART = 0.6; // semitones: how finely a voice is placed, and how far the next note is at least
const TUNING = 20; // seconds to both sides that tell how a voice lies beside the keys
const STRANGE = 0.3; // what a key costs that does not belong to the song: it is heard within 0.35 of a semitone
const FAR = 14, SLIP = 0.25; // semitones and seconds: a short sound that far from the melody is an "s" or a breath
const TAIL = 10, BREAK = 0.12; // dB and seconds: what comes back that much quieter and that soon is the end of the same note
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

/** Without what rumbles below the voice */
function clear(x, rate) {
  const keep = Math.exp((-2 * Math.PI * RUMBLE) / rate), out = new Float32Array(x.length);
  for (let i = 0, was = 0, once = 0, twice = 0; i < x.length; i++) {
    const first = keep * (once + x[i] - was);
    twice = keep * (twice + first - once);
    was = x[i]; once = first; out[i] = twice;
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
  const by = Math.max(1, Math.round(rate / SPEECH_RATE)), slow = rate / by, x = clear(thin(samples, by), slow);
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

/**
 * How far a voice lies beside the keys of a piano, -0.5 to 0.5, by the notes around one moment: nobody hums to a tuning
 * fork, and without an instrument a voice sinks slowly.
 */
function tuningAt(notes, at, reach) {
  let re = 0, im = 0;
  for (const { from, to, sung } of notes) {
    if (Math.abs((from + to) / 2 - at) > reach) continue;
    re += (to - from) * Math.cos(2 * Math.PI * sung); im += (to - from) * Math.sin(2 * Math.PI * sung);
  }
  return Math.atan2(im, re) / (2 * Math.PI);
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

/**
 * The places a stretch rests on. They lie closer together than the keys, because people do: whoever sings between two
 * keys stays there, and would go back and forth if only keys were known. Every place costs something, so a slide or a
 * vibrato does not earn one of its own, and it is never next to the one before it.
 */
function restsOf(pitch, { from, to }, price) {
  let low = Infinity, high = -Infinity;
  for (let f = from; f < to; f++) if (!Number.isNaN(pitch[f])) { low = Math.min(low, pitch[f]); high = Math.max(high, pitch[f]); }
  const places = Math.round((high - low) / FINE) + 1, apart = Math.round(APART / FINE), came = [];
  let cost = new Float64Array(places);
  const under = new Int16Array(places), over = new Int16Array(places); // the cheapest place up to here, and from here on
  for (let f = from; f < to; f++) {
    for (let k = 0; k < places; k++) under[k] = k && cost[under[k - 1]] <= cost[k] ? under[k - 1] : k;
    for (let k = places - 1; k >= 0; k--) over[k] = k < places - 1 && cost[over[k + 1]] <= cost[k] ? over[k + 1] : k;
    const next = new Float64Array(places), source = new Int16Array(places);
    for (let k = 0; k < places; k++) {
      source[k] = k; next[k] = cost[k];
      for (const other of f > from ? [under[k - apart], over[k + apart]] : []) {
        if (cost[other] + price < next[k]) { source[k] = other; next[k] = cost[other] + price; }
      }
      const off = pitch[f] - low - k * FINE;
      if (!Number.isNaN(off)) next[k] += Math.min(1.5, off * off);
    }
    came.push(source); cost = next;
  }
  const notes = [];
  for (let f = to - 1, k = cost.indexOf(Math.min(...cost)), last = -1; f >= from; f--) {
    if (k === last) notes[0].from = f; else notes.unshift({ sung: low + k * FINE, from: f, to: f + 1 });
    last = k; k = came[f - from][k];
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
 * @returns {{ start: number, end: number, pitch: number, sung: number, velocity: number }[]} seconds and MIDI numbers, one
 *   after the other; `sung` is where the voice was, between the keys
 */
export function findNotes({ step, pitch, level, pulse }, { detail = 0.5 } = {}) {
  // Untrained voices, low ones above all, slide into a note, sink at its end and falter within it. No single moment tells
  // that from a note that is meant; a price this high does for most, and who sings fast asks for more detail
  const shortest = Math.round((0.1 - 0.06 * detail) / step), price = 22 / 4 ** detail, dip = 11 - 6 * detail;
  let notes = voiced(pitch).flatMap((part) => {
    const rests = restsOf(pitch, part, price);
    for (let i = 0; i < rests.length && rests.length > 1; i++) { // too short to be meant: the way into a note, or out of one
      const { from, to, sung } = rests[i], before = rests[i - 1], after = rests[i + 1];
      if (to - from >= shortest) continue;
      if (after && !(Math.abs(before?.sung - sung) < Math.abs(after.sung - sung))) after.from = from; else before.to = to;
      rests.splice(i, 1); i = Math.max(-1, i - 2);
    }
    return rests.filter((n) => n.to - n.from >= shortest);
  }).flatMap((n) => {
    const edges = [n.from, ...repeats(pulse, n, dip).filter((f, i, all) => f - (all[i - 1] ?? n.from) >= shortest && n.to - f >= shortest), n.to];
    return edges.slice(1).map((to, i) => ({ sung: n.sung, from: edges[i], to }));
  });

  // A note that dies away in an echo, or that a headset cuts into pieces, is still one note
  notes = notes.reduce((list, n) => {
    const last = list.at(-1), loud = level.slice(n.from, n.to).reduce((a, b) => Math.max(a, b), SILENT);
    if (last && (n.from - last.to) * step <= BREAK && Math.abs(n.sung - last.sung) < 0.8 && loud < last.loud - TAIL) last.to = n.to;
    else list.push({ ...n, loud });
    return list;
  }, []);
  const centre = median(notes.map((n) => n.sung));
  notes = notes.filter((n) => Math.abs(n.sung - centre) <= FAR || (n.to - n.from) * step > SLIP);

  const reach = TUNING / step;
  let beside = 0;
  notes = notes.map((n) => {
    beside += wrap(tuningAt(notes, (n.from + n.to) / 2, reach) - beside);
    return { ...n, sung: n.sung - beside };
  });

  const usual = median(notes.map((n) => n.loud));
  const middle = LOOK / 2; // a look begins before the moment it tells about
  const found = notes.map((n) => ({
    start: n.from * step + middle, end: n.to * step + middle, pitch: clamp(Math.round(n.sung), 0, 127), sung: n.sung,
    velocity: Math.round(clamp(96 + 2 * (n.loud - usual), 60, 120)),
  }));
  // Who sings between two keys more likely means the one that belongs to the song. Who sings a strange key clearly means it
  const key = keyOf(found);
  for (const n of key ? found : []) {
    const price = (p) => (n.sung - p) ** 2 + (isInKey(p, key) ? 0 : STRANGE), low = Math.floor(n.sung);
    n.pitch = clamp(price(low) <= price(low + 1) ? low : low + 1, 0, 127);
  }
  return found;
}

const wrap = (x) => x - Math.round(x);
