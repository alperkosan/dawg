/**
 * Finds the settings that let a recording turn into the sound behind it, from what `measurePair` heard.
 * Pure arithmetic, quick enough to follow a hand.
 */
import { backStrength } from './back.js';
import { FRAME, TOUCHED } from './measure.js';

export const EARLIEST = 0.02;
export const LATEST = 1.5;

const MOST = 0.8; // found by itself: past that little is left of the recording, and it is still the instrument

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const dB = (gain) => 20 * Math.log10(Math.max(1e-9, gain));

/** The level of a back over a note, for any attack: between the two measured ones, with its ramp. */
export function backLevel({ bodies }, attack) {
  let i = 0;
  while (i < bodies.length - 2 && bodies[i + 1].attack < attack) i++;
  const [a, b] = [bodies[i], bodies[i + 1]];
  const k = clamp(Math.log(attack / a.attack) / Math.log(b.attack / a.attack), 0, 1);
  return (f) => (a.level[f] * (1 - k) + b.level[f] * k) * Math.min(1, ((f + 0.5) * FRAME) / attack);
}

/** What is left of a recording `t` seconds into its note. */
const frontShare = ({ decay, sustain }, t) => 1 - (1 - sustain) * Math.min(1, t / decay);

const CHECKED = Array.from({ length: 72 }, (_, i) => Math.round((0.01 * 380 ** (i / 71)) / FRAME));

/**
 * The recording's decay and sustain, the back's attack and level.
 *
 * Two straight ramps do not cross evenly by themselves: the sum swells or sinks. So decay and attack are searched on
 * the measured curves until both together never fall below the recording alone and never rise again once they fell.
 */
export function crossing(pair, at, amount) {
  const { front } = pair;
  const sustain = Math.sqrt(Math.max(0, 1 - amount * amount));
  const met = Math.min(front.length - 1, Math.round(at / FRAME));
  const target = amount * front[met];
  const levelled = new Map();
  const behind = (attack) => {
    if (levelled.has(attack)) return levelled.get(attack);
    const level = backLevel(pair, attack);
    const from = Math.round((attack * 1.1) / FRAME);
    let power = 0;
    let n = 0;
    for (let f = from; f < Math.min(front.length - 1, from + 60); f += 4, n++) power += level(f) ** 2;
    const found = { level, gain: target / Math.sqrt(power / n + 1e-18) };
    levelled.set(attack, found);
    return found;
  };
  const cost = ({ attack, decay, less }) => {
    const { level, gain } = behind(attack);
    let [low, lowAlone, swell, dip] = [Infinity, Infinity, 0, 0];
    for (const f of CHECKED) {
      if (f >= front.length) break;
      const t = f * FRAME;
      const alone = dB(front[f]);
      const both = 10 * Math.log10((front[f] * frontShare({ decay, sustain }, t)) ** 2 + (gain * less * level(f)) ** 2 + 1e-18);
      low = Math.min(low, both);
      lowAlone = Math.min(lowAlone, alone);
      if (t <= 0.03) continue;
      swell = Math.max(swell, both - low - (alone - lowAlone));
      if (t < 2 * at + 0.3) dip = Math.max(dip, alone - both);
    }
    const missed = amount > 0.001 ? dB((gain * less * level(met)) / target) + 3 : 0; // equal power where they meet
    return swell ** 2 + 1.3 * dip ** 2 + 0.6 * missed ** 2 + 0.25 * dB(less) ** 2;
  };

  let best = null;
  const attempt = (attack, decay, less = 1) => {
    const x = { attack: clamp(attack, 0.004, 2.2), decay: clamp(decay, 1.2 * at, 3.4 * at), less: clamp(less, 0.7, 1.12) };
    x.cost = cost(x);
    if (!best || x.cost < best.cost) best = x;
  };
  for (let a = 0; a < 9; a++) for (let d = 0; d < 9; d++) attempt(at * 0.7 * 3.6 ** (a / 8), at * 1.2 * 2.84 ** (d / 8));
  for (let step = 0.16; step > 0.008; step /= 2) {
    let before;
    do {
      before = best.cost;
      for (const k of [1 + step, 1 / (1 + step)]) {
        attempt(best.attack * k, best.decay, best.less);
        attempt(best.attack, best.decay * k, best.less);
        attempt(best.attack, best.decay, best.less * k);
        attempt(best.attack * k, best.decay, best.less * k);
      }
    } while (best.cost < before - 1e-6);
  }
  return { decay: best.decay, sustain, attack: best.attack, gain: behind(best.attack).gain * best.less };
}

/** Gated loudness (BS.1770) of a power curve with `step` seconds between its points. */
export function loudness(power, step) {
  const block = Math.round(0.4 / step);
  const hop = Math.round(0.1 / step);
  const lufs = (p) => -0.691 + 10 * Math.log10(p + 1e-15);
  const mean = (list) => list.reduce((a, x) => a + x, 0) / Math.max(1, list.length);
  const total = new Float64Array(power.length + 1);
  power.forEach((p, i) => { total[i + 1] = total[i] + p; });
  const blocks = [];
  for (let i = 0; i + block <= power.length; i += hop) blocks.push((total[i + block] - total[i]) / block);
  const audible = blocks.filter((p) => lufs(p) > -70);
  const gate = lufs(mean(audible)) - 10;
  return lufs(mean(audible.filter((p) => lufs(p) > gate)));
}

const STEP = 4 * FRAME;

/** How loud the recording alone, the back alone and both together are in a phrase that repeats. */
export function phraseLoudness(pair, curves, phrase, x) {
  const frames = Math.max(25, Math.round(phrase.seconds / STEP));
  const [alone, behind, both] = [new Float64Array(frames), new Float64Array(frames), new Float64Array(frames)];
  const level = backLevel(pair, x.attack);
  const last = pair.front.length - 1;
  const [low, home, high] = pair.notes;
  const share = (note) => {
    const n = clamp(note, low, high);
    const [a, b, k] = n < home ? [0, 1, (n - low) / (home - low)] : [1, 2, (n - home) / (high - home)];
    return pair.shares[a] + (pair.shares[b] - pair.shares[a]) * k;
  };
  for (const { t, d, n, v } of phrase.notes) {
    const recorded = curves.get(n);
    const touch = (v / TOUCHED) ** 2;
    const strength = (backStrength(v) / backStrength(TOUCHED)) ** 2 * share(n);
    const start = Math.round(t / STEP);
    const end = Math.round(d / STEP);
    for (let i = 0; i < end + 1.5 / STEP; i++) {
      const at = (start + i) % frames;
      const f = i * 4 + 1;
      const after = Math.max(0, i - end);
      if (f < recorded.length) {
        const power = recorded[f] * touch * Math.max(0, 1 - (after * STEP) / pair.release) ** 2;
        alone[at] += power;
        both[at] += power * frontShare(x, i * STEP) ** 2;
      }
      const synth = (level(Math.min(last, Math.min(i, end) * 4 + 1)) * x.gain) ** 2 * strength * (after ? pair.tail[Math.min(pair.tail.length - 1, after * 4)] : 1);
      behind[at] += synth;
      both[at] += synth;
    }
  }
  // Around the seam of the loop too
  const around = (power) => loudness(Float64Array.from({ length: frames + 20 }, (_, i) => power[i % frames]), STEP);
  return { alone: around(alone), behind: around(behind), both: around(both) };
}

/** The recordings a phrase plays, measured. */
export async function phraseCurves(pair, phrase) {
  const notes = [...new Set(phrase.notes.map(({ n }) => n))];
  return new Map(await Promise.all(notes.map(async (n) => [n, await pair.note(n)])));
}

const round = (x, digits) => Number(x.toFixed(digits));

/** The settings of an instrument whose back catches up `at` seconds into a note, `amount` far. */
export function fit(pair, curves, phrase, at, amount) {
  const x = crossing(pair, at, amount);
  const { alone, both } = phraseLoudness(pair, curves, phrase, x);
  return {
    envelope: { decay: amount > 0.02 ? Math.round(x.decay * 1000) : 0, sustain: round(x.sustain * 100, 1) },
    fit: { ...pair.place, attack: round(x.attack, 3), level: round(dB(x.gain), 1), gain: round(clamp(alone - both, -12, 12), 2) },
  };
}

/** Many notes at once carry less behind them: a held pad adds up where a plucked string is long gone. */
export function backUnder(phrase) {
  const held = phrase.notes.reduce((a, { d }) => a + d, 0);
  const times = phrase.notes.flatMap(({ t, d }) => [[t, 1], [t + d, -1]]).sort((a, b) => a[0] - b[0]);
  let [sounding, covered, since] = [0, 0, 0];
  for (const [t, change] of times) {
    if (sounding) covered += t - since;
    sounding += change;
    since = t;
  }
  return -clamp(4 + 1.6 * (held / (covered || 1) - 1), 4, 9);
}

/** The amount that leaves the back `under` dB below the recording in this phrase. */
export function amountFor(pair, curves, phrase, at, under = backUnder(phrase)) {
  let [low, high] = [0.02, MOST];
  for (let i = 0; i < 9; i++) {
    const amount = (low + high) / 2;
    const { alone, behind } = phraseLoudness(pair, curves, phrase, crossing(pair, at, amount));
    if (behind - alone < under) low = amount; else high = amount;
  }
  return round((low + high) / 2, 2);
}
