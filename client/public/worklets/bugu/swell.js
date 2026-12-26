/**
 * The breath: the first sound of a phrase, in the colour of the sound, sent through a room and turned round, so that it
 * grows out of nothing and is there exactly when the note begins.
 */
import { Chain, Cut, db, ease, latencyOf } from './chain.js';
import { BLOCK, Unit } from './engines.js';
import { render, rewind } from './measure.js';

export const breathFrames = (breath, perBeat) => Math.round((breath.beats ?? 0.5) * perBeat);

function finish(chain, recipe, bpm) { for (const _ of chain.prepare(recipe, bpm)); return chain; } // eslint-disable-line no-unused-vars

/**
 * `raw`: the channel as it reaches Buğu, from the first note of the phrase on, at the level the chain works at.
 * Returns { data: [left, right], note, tail }: the last frame of `data` is the one before the note. `note` is the level of the
 * note itself and `tail` that of the last 150 ms of the breath (both rms).
 */
export function makeSwell(raw, recipe, { rate, bpm, chain = new Chain(rate) }) {
  const F = recipe.breath, perBeat = (rate * 60) / bpm, length = breathFrames(F, perBeat), take = Math.min(raw[0].length, Math.round(0.6 * rate));
  if (length < rate * 0.04 || take < rate * 0.05) return null;
  const quiet = { ...recipe, trace: { ...recipe.trace, echo: null, room: null } };
  finish(chain, quiet, bpm);
  rewind(chain, 0, bpm);
  const [near, far] = render(chain, raw.map((ch) => ch.subarray(0, Math.max(take, Math.round(0.15 * rate)))), { strokes: [0], perBeat }, latencyOf(rate));

  const frames = Math.ceil((length + 0.1 * rate) / BLOCK) * BLOCK, wet = [new Float32Array(frames), new Float32Array(frames)], fade = Math.round(0.045 * rate);
  for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.min(frames, take); i++) wet[ch][i] = (near[ch][i] + far[ch][i]) * 0.6 * Math.min(1, (take - i) / fade);
  const low = new Cut(rate), high = new Cut(rate);
  low.set(F.low ?? 260);
  low.run(wet);
  if (F.high) { high.set(F.high, true); high.run(wet); }
  const room = new Unit('modern-reverb', {
    wet: 0.72, size: 0.7, decay: F.decay ?? 1.6, damping: 0.25, preDelay: 0, width: 1, lowCut: F.low ?? 260, highCut: 14000, shimmer: F.shimmer ?? 0, reverbAlgorithm: 2, diffusion: 1,
  });
  for (let at = 0; at < frames; at += BLOCK) { const block = wet.map((ch) => ch.subarray(at, at + BLOCK)), out = room.run(block); block.forEach((ch, i) => ch.set(out[i])); }

  const both = (x, i) => Math.abs(x[0][i]) + Math.abs(x[1][i]);
  let top = 0, peak = 0;
  for (let i = 0; i < Math.min(frames, 0.06 * rate); i++) if (both(wet, i) > top) { top = both(wet, i); peak = i; }
  const u = Math.round(0.12 * rate);
  let note = 1e-9, body = 1e-9;
  for (let i = 0; i < u; i++) {
    note += (near[0][i] || 0) ** 2 + (near[1][i] || 0) ** 2;
    body += wet[0][Math.min(frames - 1, peak + i)] ** 2 + wet[1][Math.min(frames - 1, peak + i)] ** 2;
  }
  const gain = Math.min(9, Math.sqrt((note * db(2 * Math.min(-1.5, F.level ?? -5))) / body));

  // Turned round it may only grow: parts of the room that swell later are held down to the line
  const STEP = Math.round(rate * 0.005), count = Math.ceil(length / STEP) + 1, tops = new Float64Array(count);
  for (let q = 0; q < count; q++) { let m = 1e-9; for (let i = peak + q * STEP; i < Math.min(frames, peak + (q + 1) * STEP); i++) m = Math.max(m, both(wet, i)); tops[q] = m; }
  const lid = Array.from(tops, (v, q) => (q ? Math.min(1, (tops[0] * (0.85 - 0.3 * (q / count))) / v) : 1));
  const hold = lid.map((v, q) => (q ? Math.min(v, lid[q + 1] ?? v, q > 1 ? lid[q - 1] : v) : 1));
  const back = [new Float32Array(length + 1), new Float32Array(length + 1)]; // back[d]: d frames before the note
  for (let d = 1; d <= length; d++) {
    const at = (d - 1) / STEP, q = Math.floor(at), z = (1 - d / length) ** (F.curve ?? 1.7) * Math.min(1, d / 26) * gain * (hold[q] + ((hold[q + 1] ?? hold[q]) - hold[q]) * (at - q));
    for (let ch = 0; ch < 2; ch++) back[ch][d] = (wet[ch][Math.min(frames - 1, peak + d - 1)] || 0) * z;
  }
  // Last check: the loudest moment lies within the last 4 ms
  const H = Math.round(rate * 0.002), n = Math.ceil((length + 1) / H), crest = new Float64Array(n + 1);
  for (let d = 1; d <= length; d++) { const q = Math.floor(d / H); crest[q] = Math.max(crest[q], both(back, d)); }
  crest[n] = crest[n - 1];
  const goal = Math.max(crest[0], crest[1] * 0.999);
  const press = Array.from(crest, (v, q) => (q < 1 ? 1 : Math.min(1, (goal * (q < 2 ? 0.97 : 0.8 - 0.6 * (q / n))) / (v + 1e-9))));
  const line = press.map((v, q) => (q < 2 ? v : Math.min(v, press[q + 1] ?? v, q > 2 ? press[q - 1] : v)));
  if (crest[0] < goal * 0.98) for (let d = 1; d < H; d++) { const v = 1 + (goal / Math.max(crest[0], goal / 4) - 1) * (1 - d / H); back[0][d] *= v; back[1][d] *= v; }
  const data = [new Float32Array(length), new Float32Array(length)], w = Math.min(length, Math.round(0.15 * rate));
  let tail = 0;
  for (let d = 1; d <= length; d++) {
    const at = Math.max(0, d / H - 0.5), q = Math.floor(at), v = line[q] + (line[Math.min(n, q + 1)] - line[q]) * (at - q);
    for (let ch = 0; ch < 2; ch++) { const y = back[ch][d] * v; data[ch][length - d] = y; if (d <= w) tail += y * y; }
  }
  return { data, note: Math.sqrt(note / u), tail: Math.sqrt(tail / w) };
}

/** 1 .. 0.45: what sounds under a breath makes room for it, most just before the note. `d` frames before the note. */
export const inhale = (d, length) => (d < 1 || d > length ? 1 : 1 - 0.55 * ease((1 - d / length) * 1.6) * Math.min(1, d / 400));
