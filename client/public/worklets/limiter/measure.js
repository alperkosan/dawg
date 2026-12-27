/**
 * What a limiter does to a whole song, measured on what the engine itself puts out: how loud it gets, how much of every
 * hit is lost, how much the rest of the sound pumps and how dirty it gets. Runs in a worker, see limiter.worker.js.
 *
 * A sound is [left, right]. `hits` are sample positions. Levels are in dB.
 */
import { processors } from './shim.js';
import '../effects/limiter-processor.js';
import '../effects/maximizer-processor.js';

export const COLUMNS = 1200; // of the picture of a song
const NEAR = 1000; // of the picture of a few bars
const BLOCK = 128;

const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const factor = (v) => 10 ** (v / 20);
const share = (list, part) => { const sorted = Float32Array.from(list).sort(); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] : 0; };

// ---- loudness, ITU-R BS.1770

function weigh(x, rate) {
  const k = Math.tan((Math.PI * 1681.974450955533) / rate), q = 0.7071752369554196, high = 10 ** (3.999843853973347 / 20), band = high ** 0.4996667741545416, a = 1 + k / q + k * k;
  const l = Math.tan((Math.PI * 38.13547087602444) / rate), p = 0.5003270373238773, b = 1 + l / p + l * l, y = new Float32Array(x.length);
  const [b0, b1, b2, a1, a2] = [(high + (band * k) / q + k * k) / a, (2 * (k * k - high)) / a, (high - (band * k) / q + k * k) / a, (2 * (k * k - 1)) / a, (1 - k / q + k * k) / a], c1 = (2 * (l * l - 1)) / b, c2 = (1 - l / p + l * l) / b;
  let s = 0, t = 0, u = 0, v = 0;
  for (let i = 0; i < x.length; i++) { const m = b0 * x[i] + s; s = b1 * x[i] - a1 * m + t; t = b2 * x[i] - a2 * m; const n = m + u; u = -2 * m - c1 * n + v; v = m - c2 * n; y[i] = n; }
  return y;
}
const lufs = (power) => -0.691 + 10 * Math.log10(power + 1e-12);
const mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);

export function loudness(sound, rate) {
  const size = Math.round(rate / 10), count = Math.max(1, Math.floor(sound[0].length / size)), slices = new Float64Array(count);
  for (const x of sound) { const y = weigh(x, rate); for (let i = 0; i < count; i++) { let sum = 0; for (let j = i * size, end = Math.min(y.length, j + size); j < end; j++) sum += y[j] * y[j]; slices[i] += sum / size; } }
  const blocks = [];
  if (count < 4) blocks.push(mean([...slices])); // shorter than one block of the standard
  for (let i = 0; i + 3 < count; i++) blocks.push((slices[i] + slices[i + 1] + slices[i + 2] + slices[i + 3]) / 4);
  const heard = blocks.filter((v) => lufs(v) > -70);
  return heard.length ? lufs(mean(heard.filter((v) => lufs(v) > lufs(mean(heard)) - 10))) : -70;
}

export function peak(sound) { let top = 0; for (const x of sound) for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > top) top = v; } return top; }

// Between the samples, a quarter apart
const TAPS = 24;
const BETWEEN = [1, 2, 3].map((part) => Float64Array.from({ length: 2 * TAPS }, (_, i) => { const u = i - TAPS + 1 - part / 4; return (Math.sin(Math.PI * u) / (Math.PI * u)) * Math.cos((Math.PI * u) / 2 / TAPS) ** 2; }));
export function truePeak(sound) {
  const near = 0.6 * peak(sound);
  let top = near / 0.6;
  if (near > 1e-6) for (const x of sound) for (let i = TAPS; i < x.length - TAPS; i++) if (Math.abs(x[i]) > near || Math.abs(x[i + 1]) > near) for (const taps of BETWEEN) { let v = 0; for (let j = 0; j < 2 * TAPS; j++) v += taps[j] * x[i - TAPS + 1 + j]; if (v < 0) v = -v; if (v > top) top = v; }
  return db(top);
}

// ---- the engine

const number = (v) => Math.fround(Number(v?.value ?? v));
/** As EffectFactory.getLatencySamples() */
const latencyOf = ({ truePeak: tp = 1, lookahead = 5 }, rate) => Math.max(number(tp) >= 0.5 ? 64 + Math.ceil(rate * 0.0015) : 0, Math.floor((Math.fround(Math.min(10, number(lookahead))) / 1000) * rate));

/**
 * The sound behind the limiter, without its latency; `out.gain` is what it was turned by. `moves`: { [setting]: { every, values } },
 * where the song moves a setting: one value every so many samples.
 */
export function limit(sound, settings, rate, moves = null) {
  globalThis.sampleRate = rate;
  const Limiter = processors['limiter-processor'], node = new Limiter(), length = sound[0].length, late = latencyOf(settings, rate);
  const values = Object.fromEntries(Limiter.parameterDescriptors.map(({ name, defaultValue, minValue, maxValue }) => [name, [Math.min(maxValue, Math.max(minValue, Number.isFinite(number(settings[name])) ? number(settings[name]) : defaultValue))]]));
  const out = [new Float32Array(length), new Float32Array(length)], ins = [new Float32Array(BLOCK), new Float32Array(BLOCK)], outs = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  node.meteringIntervalBlocks = Infinity;
  out.gain = [new Float32Array(length).fill(1), new Float32Array(length).fill(1)];
  let at = 0;
  const watched = number(settings.truePeak ?? 1) >= 0.5;
  if (watched) [node.left, node.right].forEach((side, c) => {
    const own = side.gain;
    side.gain = (...args) => { const gain = own.apply(side, args), i = at + args[4] - late; if (i >= 0 && i < length) out.gain[c][i] = gain; return gain; };
  });
  for (at = 0; at < length + late; at += BLOCK) {
    if (moves) for (const name in moves) { const { every, values: list } = moves[name]; if (values[name]) values[name][0] = list[Math.min(list.length - 1, Math.floor(at / every))]; }
    for (let c = 0; c < 2; c++) { ins[c].fill(0); if (at < length) ins[c].set(sound[c].subarray(at, Math.min(length, at + BLOCK))); }
    node.process([ins], [outs], values);
    for (let c = 0; c < 2; c++) for (let i = Math.max(0, late - at); i < BLOCK && at + i - late < length; i++) out[c][at + i - late] = outs[c][i];
  }
  if (!watched) {
    const gain = factor(values.gain[0] + values.outputTrim[0]) * (values.autoGain[0] >= 0.5 ? factor(-values.ceiling[0]) : 1);
    out.forEach((y, c) => { for (let i = 0; i < length; i++) { const x = Math.abs(sound[c][i] * gain); if (x > 1e-4) out.gain[c][i] = Math.min(1, Math.abs(y[i]) / x); } });
  }
  return out;
}

// ---- what it did

/** The same mean twice over `half` samples on both sides: what is slow in a gain */
function slow(gain, half) {
  let y = gain;
  for (let round = 0; round < 2; round++) {
    const n = y.length, z = new Float32Array(n);
    let sum = 0;
    for (let i = 0; i < Math.min(half, n); i++) sum += y[i];
    for (let i = 0; i < n; i++) { if (i + half < n) sum += y[i + half]; if (i - half - 1 >= 0) sum -= y[i - half - 1]; z[i] = sum / (Math.min(n - 1, i + half) - Math.max(0, i - half) + 1); }
    y = z;
  }
  return y;
}

function columns(length, count, each) { const list = new Float32Array(count); for (let c = 0; c < count; c++) list[c] = each(Math.floor((c * length) / count), Math.max(Math.floor((c * length) / count) + 1, Math.floor(((c + 1) * length) / count))); return list; }
const tops = ([l, r], count = COLUMNS, from = 0, length = l.length - from) => columns(length, count, (a, b) => { let top = 0; for (let i = from + a; i < Math.min(l.length, from + b); i++) { const v = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (v > top) top = v; } return top; });
const cuts = ([l, r], count = COLUMNS, from = 0, length = l.length - from) => columns(length, count, (a, b) => { let least = 1; for (let i = from + a; i < Math.min(l.length, from + b); i++) { const v = Math.min(l[i], r[i]); if (v < least) least = v; } return -db(least); });

/** How it arrives */
export const arrival = (sound, rate) => ({ length: sound[0].length, loudness: loudness(sound, rate), peak: db(peak(sound)), truePeak: truePeak(sound), tops: tops(sound) });

/** Where something begins to sound, for music without drum notes. */
export function onsets(sound, rate, apart = 0.12) {
  const size = Math.round(rate / 200), count = Math.floor(sound[0].length / size), power = new Float64Array(count), found = [];
  for (const x of sound) for (let i = 0; i < count; i++) for (let j = i * size; j < (i + 1) * size; j++) power[i] += x[j] * x[j];
  const most = power.reduce((a, b) => Math.max(a, b), 0);
  let last = -Infinity;
  for (let i = 0; i < count; i++) { const before = i > 1 ? power[i - 2] : 0; if (power[i] > 0.04 * most && power[i] > 4 * (before + 1e-9) && (i - last) * size > apart * rate) { last = i; found.push(Math.max(0, i - 1) * size); } }
  return found;
}
/** The top of every note: the first `NOTE` seconds, or until the next one. */
const NOTE = 0.12;
const endOf = (hits, i, rate, length) => Math.min(length, hits[i] + NOTE * rate, hits[i + 1] ?? length);
export const notePeaks = (sound, hits, rate) => hits.map((at, i) => { let top = 0; for (const x of sound) for (let j = at, end = endOf(hits, i, rate, x.length); j < end; j++) top = Math.max(top, Math.abs(x[j])); return db(top); });

/**
 * One setting of the limiter. lost: dB every hit gives away in its first 25 ms, compared at the same loudness; with `notes`
 * instead how far its top was turned down. dirt: what the gain adds by moving as fast as the sound itself, between the hits.
 * pumping: how far the slow gain goes up and down within 0.4 s.
 */
export function point(sound, hits, settings, rate, before, { notes = false, moves = null } = {}) {
  const out = limit(sound, settings, rate, moves), length = sound[0].length, now = loudness(out, rate), long = Math.round(0.025 * rate);
  // Where the song moves the gain, a hit is compared with itself as it was pushed there, not with how it arrived
  const pushed = moves ? out.map((y, c) => y.map((v, i) => (out.gain[c][i] > 0 ? v / out.gain[c][i] : 0))) : sound, change = now - (moves ? loudness(pushed, rate) : before.loudness);
  const lost = Float32Array.from(hits, (at, i) => {
    if (notes) { let least = 1; for (let j = Math.max(0, at - 50), end = endOf(hits, i, rate, length); j < end; j++) least = Math.min(least, out.gain[0][j], out.gain[1][j]); return -db(least); }
    let a = 1e-12, b = 1e-12;
    for (let c = 0; c < 2; c++) for (let j = at; j < Math.min(length, at + long); j++) { a += pushed[c][j] ** 2; b += out[c][j] ** 2; }
    return Math.max(0, 10 * Math.log10(a / b) + change);
  });
  const calm = slow(out.gain[0], long), quiet = new Uint8Array(length).fill(1);
  for (const at of hits) quiet.fill(0, Math.max(0, at - Math.round(0.006 * rate)), Math.min(length, at + Math.round(0.06 * rate)));
  let added = 0, own = 0;
  for (let c = 0; c < 2; c++) {
    const extra = new Float32Array(length), gain = out.gain[c];
    for (let i = 0; i < length; i++) extra[i] = gain[i] > 0 ? (out[c][i] / gain[i]) * (gain[i] - calm[i]) : 0;
    const e = weigh(extra, rate), o = weigh(out[c], rate);
    for (let i = 0; i < length; i++) if (quiet[i]) { added += e[i] * e[i]; own += o[i] * o[i]; }
  }
  const step = Math.round(0.2 * rate), swings = [];
  for (let i = 0; i + 2 * step < length; i += step) { let low = 9, high = 0; for (let j = i; j < i + 2 * step; j += 48) { if (calm[j] < low) low = calm[j]; if (calm[j] > high) high = calm[j]; } swings.push(db(high / low)); }
  return { gain: number(settings.gain ?? 0), loudness: now, truePeak: truePeak(out), lost, dirt: 10 * Math.log10(added / (own + 1e-12) + 1e-12), pumping: share(swings, 0.95), tops: tops(out), cut: cuts(out.gain) };
}

/** A few bars from near, as they come out: from sample `from` to `to` */
export function near(sound, from, to, settings, rate, moves = null) {
  const lead = Math.min(from, Math.round(1.5 * rate)), part = sound.map((x) => x.slice(from - lead, to));
  const shifted = moves && Object.fromEntries(Object.entries(moves).map(([name, { every, values }]) => [name, { every, values: values.slice(Math.floor((from - lead) / every)) }]));
  const out = limit(part, settings, rate, shifted);
  return { arriving: tops(part, NEAR, lead), tops: tops(out, NEAR, lead), cut: cuts(out.gain, NEAR, lead) };
}

/** How many dB louder the song gets by another Limiter or a Maximizer behind this one */
export function behind(sound, settings, next, rate) {
  const out = limit(sound, settings, rate);
  if (next.type === 'Limiter') return loudness(limit(out, next.settings, rate), rate) - loudness(out, rate);
  globalThis.sampleRate = rate;
  const Maximizer = processors['maximizer-processor'], node = new Maximizer(), values = Object.fromEntries(Maximizer.parameterDescriptors.map(({ name, defaultValue }) => [name, [Number.isFinite(number(next.settings?.[name])) ? number(next.settings[name]) : defaultValue]])), y = out.map((x) => new Float32Array(x.length));
  for (let at = 0; at + BLOCK <= y[0].length; at += BLOCK) node.process([out.map((x) => x.subarray(at, at + BLOCK))], [y.map((x) => x.subarray(at, at + BLOCK))], values);
  return loudness(y, rate) - loudness(out, rate);
}
