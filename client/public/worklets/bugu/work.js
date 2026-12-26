/** What the worker of Buğu does (bugu.worker.js). Plain functions, so tests and exports without a Worker can call them too. */
import { air } from './ambience.js';
import { Chain, latencyOf } from './chain.js';
import { lufs, pairs, render, rewind } from './measure.js';
import { makeSwell } from './swell.js';

const QUIET = -70;
/** A new one for every piece of work: dust and drift of an earlier one must not get into this. */
const chainAt = (rate) => { globalThis.sampleRate = rate; return new Chain(rate); };
const scaled = (x, gain) => x.map((ch) => ch.map((v) => v * gain));

/** On one speaker no more than 2.7 dB may get lost: how much of the difference between the sides may stay. */
function sideFor(layers, mix) {
  let middle = 1e-9, side = 1e-9;
  for (let i = 0; i < layers[0][0].length; i += 3) {
    let l = 0, r = 0;
    layers.forEach((layer, k) => { l += layer[0][i] * mix[k]; r += layer[1][i] * mix[k]; });
    middle += (l + r) ** 2;
    side += (l - r) ** 2;
  }
  return +Math.min(1, Math.sqrt((middle * (10 ** 0.27 - 1)) / side)).toFixed(3);
}

/** How loud a sound makes this melody: { loudness, pairs, side }, or null when there is nothing to hear. Beats count from the start of `x`. */
export function fit({ x, rate, bpm, recipe, mix, strokes = [], chords = [] }) {
  const loudness = lufs(x, rate);
  if (loudness === null || loudness < QUIET) return null;
  const perBeat = (rate * 60) / bpm, c = chainAt(rate), frames = (list) => list.map((b) => Math.round(b * perBeat));
  // A long room is not full at the first note, but it is when the melody comes round
  const lead = Math.min(x[0].length, Math.round(Math.min(5, (recipe.trace.room?.decay ?? 0) * 0.8) * rate)), from = x[0].length - lead;
  const led = x.map((ch) => { const y = new Float32Array(lead + ch.length); y.set(ch.subarray(from)); y.set(ch, lead); return y; });
  const round = (list) => { const all = frames(list); return [...all.filter((f) => f >= from).map((f) => f - from), ...all.map((f) => f + lead)]; };
  for (const _ of c.prepare(recipe, bpm)); // eslint-disable-line no-unused-vars
  rewind(c, -lead / perBeat, bpm);
  const layers = render(c, scaled(led, 10 ** ((-20 - loudness) / 20)), { strokes: round(strokes), chords: round(chords), beat: -lead / perBeat, perBeat }, latencyOf(rate)).map((l) => l.map((ch) => ch.subarray(lead)));
  const side = sideFor(layers, mix), none = new Float32Array(x[0].length);
  for (const [l, r] of layers) for (let i = 0; side < 1 && i < l.length; i++) { const m = (l[i] + r[i]) / 2, d = ((l[i] - r[i]) / 2) * side; l[i] = m + d; r[i] = m - d; }
  const table = pairs([...layers, [none, none]], mix, rate);
  return table && { loudness: +loudness.toFixed(2), pairs: table, side };
}

/** Breaths for the phrases whose raw sound is given, at the level the melody goes into the engines. */
export function swells({ phrases, recipe, rate, bpm, input }) {
  return phrases.map(({ id, x }) => ({ id, swell: makeSwell(scaled(x, input), recipe, { rate, bpm, chain: chainAt(rate) }) })).filter(({ swell }) => swell);
}

/** The air in 16 bit, half the memory: { 0: left, 1: right, scale }. */
export function place({ id, rate }) {
  globalThis.sampleRate = rate;
  const y = air(id, rate), top = y.reduce((m, ch) => ch.reduce((a, v) => Math.max(a, Math.abs(v)), m), 1e-9), scale = top / 32767;
  return { 0: Int16Array.from(y[0], (v) => Math.round(v / scale)), 1: Int16Array.from(y[1], (v) => Math.round(v / scale)), scale };
}
