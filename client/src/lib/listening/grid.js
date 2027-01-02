/**
 * Where the beats of a recording are: its tempo to a thousandth, and the second at which its first bar begins.
 * Nobody has to know the song. What is heard less surely is said so: see `sure`.
 */
import { createFft } from '../audio/dsp/fft.js';
import { between, clamp, dB, mean, median, powerOf, spread, toMono } from './numbers.js';
import { noteOf } from './pitch.js';

export const STEPS = 16;
export const stepSeconds = (grid) => 15 / grid.bpm;
/** Second of a place in the song. Bars count from 1, steps from 0. */
export const secondOf = (grid, bar, step = 0) => grid.start + ((bar - 1) * STEPS + step) * stepSeconds(grid);
/** @returns {{ bar: number, step: number }} */
export function placeOf(grid, second) {
  const steps = (second - grid.start) / stepSeconds(grid), bar = Math.floor(steps / STEPS + 1e-9);
  return { bar: bar + 1, step: steps - bar * STEPS };
}
export const barsIn = (grid, seconds) => Math.max(1, Math.round((seconds - grid.start) / (STEPS * stepSeconds(grid))));

const SIZE = 1024, HOP = 128;
const RANGES = [[35, 130], [200, 4000], [5000, 16000]];

/** How much begins at every moment, low, middle and high, each on its own scale. */
export function beginnings(x, rate) {
  const count = Math.max(2, Math.floor((x.length - SIZE) / HOP)), fft = createFft(SIZE), re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  const hann = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const edges = RANGES.map(([a, b]) => [Math.max(1, Math.ceil((a * SIZE) / rate)), Math.min(SIZE / 2, Math.ceil((b * SIZE) / rate))]);
  const level = RANGES.map(() => new Float64Array(count));
  for (let frame = 0; frame < count; frame += 2) { // two at a time, one as the real and one as the imaginary part
    for (let i = 0; i < SIZE; i++) { re[i] = (x[frame * HOP + i] || 0) * hann[i]; im[i] = (x[(frame + 1) * HOP + i] || 0) * hann[i]; }
    fft(re, im);
    edges.forEach(([a, b], range) => {
      let one = 0, two = 0;
      for (let k = a; k < b; k++) {
        const m = SIZE - k;
        one += Math.log1p((200 * Math.hypot(re[k] + re[m], im[k] - im[m])) / 2 / SIZE);
        two += Math.log1p((200 * Math.hypot(im[k] + im[m], re[m] - re[k])) / 2 / SIZE);
      }
      level[range][frame] = one / (b - a);
      if (frame + 1 < count) level[range][frame + 1] = two / (b - a);
    });
  }
  const rises = level.map((list) => {
    const rise = Float64Array.from(list, (v, i) => (i ? Math.max(0, v - list[i - 1]) : 0)), middle = mean(rise);
    const scale = Math.sqrt(mean(rise.map((v) => (v - middle) ** 2))) + 1e-9;
    return rise.map((v) => (v - middle) / scale);
  });
  return { rises, all: rises[0].map((_, i) => rises[0][i] + rises[1][i] + rises[2][i]), seconds: (i) => (i * HOP + SIZE / 2) / rate, frameOf: (second) => clamp(Math.round((second * rate - SIZE / 2) / HOP), 0, count - 1), frame: HOP / rate };
}

/** How strongly it beats `perMinute` times a minute, and where in that beat: a complex number. */
function pulse(begins, perMinute, from = 0, to = begins.all.length) {
  const angle = (-2 * Math.PI * perMinute) / 60, turn = angle * begins.frame, cos = Math.cos(turn), sin = Math.sin(turn);
  let c = Math.cos(angle * begins.seconds(from)), s = Math.sin(angle * begins.seconds(from)), re = 0, im = 0;
  for (let i = from; i < to; i++) { re += begins.all[i] * c; im += begins.all[i] * s; [c, s] = [c * cos - s * sin, c * sin + s * cos]; }
  return [re / (to - from), im / (to - from)];
}
const strength = (...at) => Math.hypot(...pulse(...at));

/** A straight line through points that do not all count the same. What lies far off it, an intro without drums, is left out. */
function lineThrough(points) {
  let used = points, slope = 0, mx = 0, my = 0;
  for (let round = 0; round < 3; round++) {
    const sum = (of) => used.reduce((total, p) => total + p.strong ** 2 * of(p), 0), all = sum(() => 1);
    mx = sum((p) => p.at) / all; my = sum((p) => p.angle) / all;
    slope = sum((p) => (p.at - mx) * (p.angle - my)) / (sum((p) => (p.at - mx) ** 2) + 1e-12);
    const off = (p) => Math.abs(p.angle - my - slope * (p.at - mx)), most = Math.max(0.1, 3 * median(used.map(off))), near = used.filter((p) => off(p) <= most);
    if (near.length < 4 || near.length === used.length) break;
    used = near;
  }
  return { slope, middle: my, used };
}

/** Where in its sixteenth the song is, stretch by stretch: shows whether the tempo holds. */
function phases(begins, bpm, stretches = 24) {
  const found = Array.from({ length: stretches }, (_, i) => {
    const from = Math.floor((i * begins.all.length) / stretches), to = Math.floor(((i + 1) * begins.all.length) / stretches), [re, im] = pulse(begins, bpm * 4, from, to);
    return { at: begins.seconds((from + to) / 2), strong: Math.hypot(re, im), angle: Math.atan2(im, re) };
  });
  const least = 0.35 * median(found.map((f) => f.strong)), heard = found.filter((f) => f.strong > least);
  for (let i = 1; i < heard.length; i++) heard[i].angle += 2 * Math.PI * Math.round((heard[i - 1].angle - heard[i].angle) / (2 * Math.PI));
  return heard;
}

/**
 * @param {{ slowest?: number, fastest?: number, bpm?: number }} known `bpm` when the tempo is known: then only the place is looked for
 * @returns {{ bpm: number, start: number, drift: number, sure: { tempo: number, bar: number }, others: number[] }}
 *   `drift`: ms at most between the song and this grid. `sure.tempo`: how far snares on 2 and 4 stand out, below 0.3 it may be
 *   half or double. `sure.bar`: below 1.2 the bar may begin two beats later.
 */
export function findGrid(channels, rate, { slowest = 70, fastest = 180, bpm: known = null } = {}) {
  const x = toMono(channels), seconds = x.length / rate, begins = beginnings(x, rate), { all } = begins;
  const windows = Math.max(1, Math.floor((all.length * begins.frame) / 20)), size = Math.floor(all.length / windows);
  const tempos = known ? [known] : Array.from({ length: Math.floor((fastest - slowest) * 4) }, (_, i) => slowest + i / 4);
  const votes = tempos.map((bpm) => { let sum = 0; for (let w = 0; w < windows; w++) for (const times of [1, 2, 4]) sum += strength(begins, bpm * times, w * size, (w + 1) * size); return sum; });
  const others = [];
  for (const i of tempos.map((_, i) => i).sort((a, b) => votes[b] - votes[a])) { if (others.every((bpm) => Math.abs(bpm - tempos[i]) > 2)) others.push(tempos[i]); if (others.length === 4) break; }

  let bpm = others[0];
  if (!known) for (const [reach, by] of [[0.3, 0.01], [0.02, 0.0005]]) {
    let best = [-1, bpm];
    for (let b = bpm - reach; b <= bpm + reach; b += by) { const now = strength(begins, b * 4); if (now > best[0]) best = [now, b]; }
    [, bpm] = best;
  }
  if (!known) for (let i = 0; i < 3; i++) bpm += (lineThrough(phases(begins, bpm)).slope * 15) / (2 * Math.PI);

  // A tempo written at half or double its speed is told by its snares: they belong on 2 and 4
  const fold = (tempo) => {
    const step = 15 / tempo, [re, im] = pulse(begins, tempo * 4), first = (((-Math.atan2(im, re) / (2 * Math.PI)) % 1) + 1) % 1 * step, count = Math.floor((seconds - 1 - first) / step);
    const hits = Float64Array.from({ length: Math.max(0, count) }, (_, i) => { let most = -Infinity; for (let f = begins.frameOf(first + i * step - 0.012), end = begins.frameOf(first + i * step + 0.012); f <= end; f++) most = Math.max(most, begins.rises[1][f]); return most; });
    const each = Array.from({ length: STEPS }, (_, s) => mean(hits.filter((_, i) => i % STEPS === s)));
    const back = each.map((_, r) => Math.min(each[(r + 4) % STEPS], each[(r + 12) % STEPS]) - 0.15 * (each[r] + each[(r + 8) % STEPS])), best = Math.max(...back);
    // Of two that fit, the one nearer to where most songs are
    return { tempo, step, first, count, best, fits: best * Math.exp(-((Math.log2(tempo / 105) / 0.7) ** 2) / 2), turn: back.indexOf(best) };
  };
  const folded = (known ? [1] : [0.5, 1, 2]).map((times) => bpm * times).filter((b) => known || (b >= 60 && b <= 180)).map(fold).reduce((a, b) => (b.fits > a.fits ? b : a));
  bpm = folded.tempo;
  let turn = folded.turn % 8;

  // Which half comes first: harmony changes at the beginning of a bar more than in its middle
  const chords = [], half = 8 * folded.step, n = 2 ** Math.round(Math.log2(rate * 0.37)), fft = createFft(n), re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < Math.floor((seconds - folded.first - turn * folded.step) / half) - 1; i++) {
    const keys = new Float64Array(24);
    for (const share of [0.3, 0.6]) {
      const from = Math.round((folded.first + turn * folded.step + (i + share) * half) * rate) - n / 2;
      for (let k = 0; k < n; k++) { re[k] = (x[from + k] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * k) / n)); im[k] = 0; }
      fft(re, im);
      for (let k = Math.ceil((55 * n) / rate); k < (1000 * n) / rate; k++) { const note = Math.round(noteOf((k * rate) / n)); keys[(note % 12) + (note < 48 ? 12 : 0)] += Math.hypot(re[k], im[k]); }
    }
    const length = Math.hypot(...keys) + 1e-9;
    chords.push(keys.map((v) => v / length));
  }
  const change = chords.slice(1).map((keys, i) => 1 - keys.reduce((sum, v, k) => sum + v * chords[i][k], 0));
  const [here, later] = [mean(change.filter((_, i) => i % 2)), mean(change.filter((_, i) => !(i % 2)))]; // change[0] is in front of half 1
  if (later > here) turn += 8;

  // The rise of the hit itself: the spectrum sees it some ms off
  const power = powerOf(between(x, 1500, 7000, rate)), hop = 0.001 * rate, wide = 0.004 * rate, off = [];
  for (let i = 0; i < folded.count; i++) {
    if ((i - turn + 2 * STEPS) % 8 !== 4) continue;
    const a = (folded.first + i * folded.step - 0.03) * rate;
    if (a < 0) continue;
    let best = [8, 0];
    for (let j = 0; j < 66; j++) { const rise = dB(power(a + (j + 4) * hop, a + (j + 4) * hop + wide)) - dB(power(a + j * hop, a + j * hop + wide)); if (rise > best[0]) best = [rise, (a + (j + 2) * hop + wide / 2) / rate - (folded.first + i * folded.step)]; }
    if (best[0] > 8) off.push(best[1]);
  }
  const bar = STEPS * folded.step, { used, middle } = lineThrough(phases(begins, bpm));
  let start = (((folded.first + (off.length > 8 ? median(off) : 0) + turn * folded.step) % bar) + bar) % bar;
  if (start > bar - 0.1) start -= bar;
  return {
    bpm, start, others,
    drift: Math.max(0, ...used.map((h) => (Math.abs(h.angle - middle) / (2 * Math.PI)) * 15000 / bpm)),
    hand: off.length > 8 ? spread(off) * 1000 : null, // ms the snares stray from the grid
    sure: { tempo: folded.best, bar: Math.max(here, later) / (Math.min(here, later) + 1e-9) },
  };
}
