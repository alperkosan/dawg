/**
 * How a song differs from the one it should sound like, in the order in which it is heard: not only "too little treble" but on which
 * step, and which of my channels is at work there. Pure functions: the studio calls them in a worker, `scripts/studio` from Node.
 */
import { analyse, summarise } from '../../features/mixer/reference/mixMeasure.js';
import { differences } from '../../features/mixer/reference/mixCompare.js';
import { kWeight } from '../audio/dsp/kWeighting.js';
import { STEPS, beginnings, secondOf, stepSeconds } from './grid.js';
import { attacks } from './hits.js';
import { between, clamp, dB, mean, median, piece, powerOf, spread, toMono } from './numbers.js';
import { compareNotes, stepNotes } from './notes.js';
import { ROWS, rowOf, soundMap } from './soundMap.js';

export const RANGES = [[30, 60], [60, 120], [120, 250], [250, 500], [500, 1000], [1000, 2000], [2000, 4000], [4000, 7000], [7000, 11000], [11000, 16000]];
const HEARD = 3, AUDIBLE = 34; // dB: a difference, and how far below the loudest a range still counts
const EARLY = 0.006; // s before its step a hit may begin

/** A stretch of a song: { channels, rate, grid, bar, bars }. Everything below is about its steps. */
const secondsOf = ({ grid, bar, bars }) => [secondOf(grid, bar), secondOf(grid, bar + bars)];
const cutOut = (song, [from, to]) => song.channels.map((c) => piece(c, Math.round(from * song.rate), Math.round((to - from) * song.rate)));

/** dB of every range during every step: `levels[range][step]`. */
export function stepLevels(song, late = 0) {
  const { rate, grid, bars } = song, long = stepSeconds(grid), [from, to] = secondsOf(song), pad = 0.1;
  const x = cutOut(song, [from + late - pad, to + late + pad]);
  return RANGES.map(([low, high]) => {
    const powers = x.map((c) => powerOf(between(c, low, high, rate)));
    return Float32Array.from({ length: bars * STEPS }, (_, s) => { const a = (pad + s * long - EARLY) * rate; return dB(powers.reduce((sum, p) => sum + p(a, a + long * rate), 0) / powers.length); });
  });
}

/** Seconds by which `mine` is behind `theirs` as a whole, at most 60 ms: the two grids may not begin at quite the same place. */
export function shiftBetween(mine, theirs) {
  const read = (song) => { const [from, to] = secondsOf(song), x = beginnings(toMono(cutOut(song, [from - 0.1, to + 0.1])), song.rate); return { at: (second) => { const i = ((second + 0.1) * song.rate - 512) / 128, a = clamp(Math.floor(i), 0, x.all.length - 2); return Math.max(0, x.all[a] + (x.all[a + 1] - x.all[a]) * (i - a)); }, long: to - from }; };
  const a = read(mine), b = read(theirs), stretch = b.long / a.long;
  let best = [-1, 0];
  for (let ms = -60; ms <= 60; ms++) { let sum = 0; for (let t = 0; t < a.long; t += 0.003) sum += a.at(t + ms / 1000) * b.at(t * stretch); if (sum > best[0]) best = [sum, ms / 1000]; }
  return best[1];
}

/** How a stretch goes, coarsely: every semitone from C2 to C7, twice a step. Louder and quieter alike, what counts is what changes. */
function course(song, from, steps) {
  const long = stepSeconds(song.grid) / 2, begin = song.grid.start + (from + 0.25) * 2 * long, map = soundMap(song.channels, song.rate, { from: begin, to: begin + steps * 2 * long, step: long }), notes = Array.from({ length: 60 }, (_, i) => Math.round(rowOf(36 + i)));
  return { columns: map.columns, rows: notes.map((row) => Float32Array.from({ length: map.columns }, (_, c) => Math.max(-75, map.level[c * ROWS + row - 1], map.level[c * ROWS + row], map.level[c * ROWS + row + 1]))) };
}

/**
 * Which place of the reference my bars are: nobody counts bars the same way, and an intro may be missing. Looks half a bar at a time.
 * @returns {{ bar: number, step: number, fits: number, here: number }} `step` is 0 or 8. `fits` and `here`, 0 to 1: how well it goes
 *   together there, and at the place that `theirs` names
 */
export function findPlace(mine, theirs, { reach = 8 } = {}) {
  const steps = mine.bars * STEPS, own = course(mine, (mine.bar - 1) * STEPS, steps), wanted = (theirs.bar - 1) * STEPS;
  const last = Math.floor((theirs.channels[0].length / theirs.rate - theirs.grid.start) / stepSeconds(theirs.grid)) - steps, first = Math.min(wanted, Math.max(0, wanted - reach * STEPS)), end = Math.max(wanted, Math.min(last, wanted + reach * STEPS));
  const all = course(theirs, first, end - first + steps), like = (shift) => {
    let sum = 0, a2 = 0, b2 = 0;
    own.rows.forEach((row, r) => {
      const other = all.rows[r].subarray(shift, shift + own.columns), [ma, mb] = [mean(row), mean(other)];
      for (let i = 0; i < other.length; i++) { const a = row[i] - ma, b = other[i] - mb; sum += a * b; a2 += a * a; b2 += b * b; }
    });
    return sum / (Math.sqrt(a2 * b2) + 1e-9);
  };
  let best = [-1, wanted]; const here = like(2 * (wanted - first));
  for (let at = first; at <= end; at += 8) { const fits = like(2 * (at - first)); if (fits > best[0]) best = [fits, at]; }
  if (best[0] < here + 0.03) best = [here, wanted]; // a beat that repeats fits everywhere alike: then what was asked for is right
  return { bar: Math.floor(best[1] / STEPS) + 1, step: best[1] % STEPS, fits: best[0], here };
}

const perStep = (row) => Array.from({ length: STEPS }, (_, s) => { const all = []; for (let i = s; i < row.length; i += STEPS) all.push(row[i]); return 10 * Math.log10(median(all.map((v) => 10 ** (v / 10))) + 1e-12); });

/**
 * @param mine, theirs stretches of the same number of bars
 * @param {Map<string, object>} [own] my channels as they arrive at the master, by name: stretches like `mine`
 * @returns {{ gain, whole, late, matrix, ranges, timing, notes, width }}
 *   `gain`: dB that bring mine to their loudness, taken off everything below. `matrix.off[range][step]`: dB, above 0 is too much.
 *   `ranges`: the findings, each { kind, low, high, steps, amount, weight, by }. `timing`: [{ step, mine, theirs, late }] in ms.
 */
export function compareSongs(mine, theirs, own = null) {
  const sound = (song) => summarise(analyse(cutOut(song, secondsOf(song)), song.rate)), [a, b] = [sound(mine), sound(theirs)], gain = b.lufs - a.lufs;
  // A few hits that are late are not a song that is late: what most steps have in common is its place, the rest is their timing
  const begins = (song, shift) => { const mono = toMono(song.channels), all = attacks(mono, song.rate, Array.from({ length: song.bars * STEPS }, (_, s) => secondOf(song.grid, song.bar, s) + shift)); return Array.from({ length: STEPS }, (_, s) => all.filter((v, i) => i % STEPS === s && v !== null)); };
  const near = shiftBetween(mine, theirs), [ours, hers] = [begins(mine, near), begins(theirs, 0)], enough = Math.max(1, mine.bars * 0.6), timing = [];
  for (let s = 0; s < STEPS; s++) if (ours[s].length >= enough && hers[s].length >= enough && spread(ours[s]) < 8 && spread(hers[s]) < 8) timing.push({ step: s, mine: median(ours[s]), theirs: median(hers[s]), loose: spread(hers[s]) });
  const common = timing.length ? median(timing.map((t) => t.mine - t.theirs)) : 0, late = near + common / 1000;
  for (const t of timing) { t.mine -= common; t.late = t.mine - t.theirs; }

  const [levels, goal] = [stepLevels(mine, late), stepLevels(theirs)].map((rows) => rows.map(perStep));
  // How loud a range is for the ear, so that a large difference in what nobody hears does not come first
  const ear = RANGES.map(([low, high]) => 10 * Math.log10(kWeight(Math.sqrt(low * high), 44100)));
  const top = Math.max(...goal.flatMap((row, r) => row.map((v) => v + ear[r])));
  const loud = (r, s) => Math.max(goal[r][s], levels[r][s] + gain) + ear[r], beside = goal[0].map((_, s) => Math.max(...RANGES.map((_, r) => loud(r, s))));
  // Nor does anyone hear what is far below the rest of its own step
  const counts = (r, s) => clamp(Math.min(loud(r, s) - top + AUDIBLE, loud(r, s) - beside[s] + AUDIBLE - 6) / 20, 0, 1);
  const off = levels.map((row, r) => row.map((v, s) => clamp(v + gain - goal[r][s], -40, 40)));
  const matrix = { off, mine: levels.map((row) => row.map((v) => v + gain)), theirs: goal };

  const channels = own && [...own].map(([id, song]) => ({ id, levels: stepLevels(song, late).map(perStep) }));
  const by = (ranges, steps) => channels?.map(({ id, levels: l }) => ({ id, level: dB(mean(ranges.flatMap((r) => steps.map((s) => 10 ** (l[r][s] / 10))))) + gain }))
    .sort((x, y) => y.level - x.level).filter((c, _, all) => c.level > all[0].level - 12 && c.level > -90).slice(0, 3) || null;

  const ranges = [];
  // First what is so on every step, then what single steps have beyond that
  const always = off.map((row, r) => { const w = row.map((_, s) => counts(r, s)), all = w.reduce((x, y) => x + y, 0); return all > 1 ? row.reduce((sum, v, s) => sum + v * w[s], 0) / all : 0; });
  const steady = always.map((v, r) => { const heard = off[r].filter((_, s) => counts(r, s) > 0.2); return heard.length >= 8 && Math.abs(v) >= HEARD && spread(heard) < Math.abs(v) ? v : 0; });
  const add = (kind, rows, steps, amount, weight) => ranges.push({ kind, low: RANGES[rows[0]][0], high: RANGES[rows[rows.length - 1]][1], steps, amount, weight, by: by(rows, steps) });
  for (let r = 0; r < RANGES.length; r++) {
    if (!steady[r]) continue;
    const rows = [r]; while (r + 1 < RANGES.length && steady[r + 1] * steady[r] > 0) rows.push(++r);
    const amount = mean(rows.map((i) => steady[i])), steps = Array.from({ length: STEPS }, (_, s) => s).filter((s) => rows.some((i) => counts(i, s) > 0.2));
    add('always', rows, steps, amount, (Math.abs(amount) / HEARD) * mean(rows.map((i) => Math.max(...steps.map((s) => counts(i, s))))) * 1.5);
  }
  for (let s = 0; s < STEPS; s++) {
    for (let r = 0; r < RANGES.length; r++) {
      const rest = (i) => (counts(i, s) > 0.15 ? off[i][s] - steady[i] : 0);
      if (Math.abs(rest(r)) < HEARD * 1.3) continue;
      const rows = [r]; while (r + 1 < RANGES.length && rest(r + 1) * rest(r) > 0 && Math.abs(rest(r + 1)) >= HEARD * 1.3) rows.push(++r);
      const amount = mean(rows.map(rest));
      add('step', rows, [s], amount, (Math.abs(amount) / HEARD) * mean(rows.map((i) => counts(i, s))));
    }
  }
  // The same thing on several steps is one thing to do
  for (const f of [...ranges]) {
    if (f.kind !== 'step' || !ranges.includes(f)) continue;
    for (const g of [...ranges]) if (g !== f && g.kind === 'step' && g.low === f.low && g.high === f.high && g.amount * f.amount > 0 && Math.abs(g.amount - f.amount) < 4) {
      f.amount = (f.amount * f.steps.length + g.amount * g.steps.length) / (f.steps.length + g.steps.length); f.steps = [...f.steps, ...g.steps].sort((x, y) => x - y); f.weight = Math.max(f.weight, g.weight) + 0.2;
      ranges.splice(ranges.indexOf(g), 1);
    }
  }
  for (const f of ranges) f.by = by(RANGES.map((_, i) => i).filter((i) => RANGES[i][0] >= f.low && RANGES[i][1] <= f.high), f.steps);
  ranges.sort((x, y) => y.weight - x.weight);

  const map = (song, shift) => { const [from, to] = secondsOf(song); return stepNotes(soundMap(song.channels, song.rate, { from: from + shift, to: to + shift + 0.2, step: 0.01 }), { ...song.grid, start: song.grid.start + shift }, song.bar, song.bars); };
  return { gain, whole: { mine: a, theirs: b, off: differences(a, b) }, late: late * 1000, matrix, ranges, timing, notes: compareNotes(map(mine, late), map(theirs, 0), gain) };
}

/** One number for how near it is, in dB: the differences of all steps and ranges that are heard. */
export function farness({ matrix }) {
  const ear = RANGES.map(([low, high]) => 10 * Math.log10(kWeight(Math.sqrt(low * high), 44100))), top = Math.max(...matrix.theirs.flatMap((row, r) => row.map((v) => v + ear[r])));
  let sum = 0, all = 0;
  matrix.off.forEach((row, r) => row.forEach((v, s) => { const w = clamp((Math.max(matrix.theirs[r][s], matrix.mine[r][s]) + ear[r] - top + AUDIBLE) / 20, 0, 1); sum += w * v * v; all += w; }));
  return Math.sqrt(sum / (all || 1));
}
