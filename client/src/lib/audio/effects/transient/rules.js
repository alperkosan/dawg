/**
 * What the numbers of a Transient mean: which settings bring a hit to where it was pulled, and what to say about it.
 * Pure functions. What was measured comes from public/worklets/transient/measure.js, the words are in components/plugins/transient/words.js.
 */
import { NONE, cleanSounds } from './sounds.js';

export const OPEN = 24; // dBFS: a top this high holds nothing back
/** A new Transient. What older projects leave out is in ../olderSettings.js. */
export const DEFAULTS = { engine: 1, ...NONE, mix: 1, output: 0, top: OPEN, sounds: {} };
/** What the engine plays where a project says nothing */
export const ENGINE = { engine: 0, ...NONE, sustain: 0, mix: 1, output: 0, top: OPEN, sounds: {}, frequencyTargeting: 0, lowAttack: 0, lowSustain: 0, midAttack: 0, midSustain: 0, highAttack: 0, highSustain: 0, lowCrossover: 200, highCrossover: 5000 };
/** The settings of the older engine, one band at a time: names of attack and sustain */
export const BANDS = [['attack', 'sustain'], ['lowAttack', 'lowSustain'], ['midAttack', 'midSustain'], ['highAttack', 'highSustain']];

const number = (v, or) => { const n = Number(v?.value ?? v); return Number.isFinite(n) && v !== null && v !== undefined && v !== '' ? n : or; };
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** Plain numbers for the engine, whatever a project or a broken file holds */
export function clean(settings) {
  const s = settings || {}, out = {};
  for (const [key, value] of Object.entries(ENGINE)) if (typeof value === 'number') out[key] = number(s[key], value);
  return { ...out, sounds: cleanSounds(s.sounds) || {} };
}
export const isOlder = (settings) => clean(settings).engine < 0.5;
export const isPlain = ({ attack, tail, ring }) => !attack && !tail && !ring;
/** Does it change anything at all? */
export function doesNothing(settings) {
  const s = clean(settings);
  if (isOlder(s)) { const [attack, sustain] = BANDS[clamp(Math.floor(s.frequencyTargeting), 0, 3)]; return s.mix <= 0 || (!s[attack] && !s[sustain]); }
  return isPlain(s) && Object.values(s.sounds).every(isPlain) && !s.output;
}

/** What one sound is set to; `sound` null: the channel */
export const ownOf = (settings, sound = null) => (sound && settings.sounds[sound]) || { attack: settings.attack, tail: settings.tail, ring: settings.ring };
/** Other values for one sound, or for the channel. A sound that ends where the channel stands needs no word of its own. */
export function withOwn(settings, sound, values) {
  const next = { ...ownOf(settings, sound), ...values };
  if (!sound) return next;
  const { [sound]: _, ...others } = settings.sounds;
  return { sounds: isPlain(next) && isPlain(settings) ? others : { ...others, [sound]: next } };
}

// ---- from where it was pulled to the settings that bring it there

/** Which settings are tried to learn how a sound answers */
export const TRIED = [...[-12, -9, -6, -3, 0, 3, 6, 9, 12].map((v) => ['attack', v]), ...[20, 40, 70, 115, 180, 280, 430, 700].map((v) => ['tail', v]), ...[0.15, 0.3, 0.5, 0.8].map((v) => ['ring', v])];

const rising = (list) => { const out = []; for (const pair of list) if (Number.isFinite(pair[0]) && (!out.length || pair[0] > out.at(-1)[0] + 1e-6)) out.push(pair); return out; };
const along = (list, v) => {
  for (let i = 1; i < list.length; i++) if (v <= list[i][0] || i === list.length - 1) { const [a, p] = list[i - 1], [b, q] = list[i]; return p + (q - p) * clamp((v - a) / (b - a || 1), 0, 1); }
  return list[0]?.[1] ?? 0;
};
/** `list`: [[setting, value, dB harder, ms its tail lasts]], `was`: ms it lasts by itself */
export function answerOf(list, was) {
  const of = (key, at) => list.filter((q) => q[0] === key).sort((a, b) => a[1] - b[1]).map((q) => [q[at], q[1]]);
  const attack = rising(of('attack', 2));
  // From some point on a shorter setting does not make it shorter, something else plays there: the longest that gets as far is enough
  const shorter = [];
  for (const [ms, tail] of of('tail', 3).reverse()) if (ms < was - 3 && (!shorter.length || ms < shorter[0][0] * 0.97)) shorter.unshift([ms, tail]);
  const tail = rising([...shorter, [was, 1200]]), ring = rising([[was, 0], ...of('ring', 3)]);
  return { was, attack, tail, ring, softest: attack[0]?.[0] ?? 0, hardest: attack.at(-1)?.[0] ?? 0, shortest: tail[0][0], longest: ring.at(-1)[0] };
}
export const attackFor = (answer, hard) => ({ attack: Math.abs(hard) < 0.25 ? 0 : Math.round(clamp(along(answer.attack, hard), -12, 12) * 10) / 10 });
export const hardFor = (answer, attack) => along(answer.attack.map(([hard, a]) => [a, hard]), attack);
/** ms after a hit at which its tail ends with this setting */
export function endsFor(answer, tail) {
  const list = (answer.heard || []).filter(([key]) => key === 'tail').map((q) => [q[1], q[3]]).sort((a, b) => a[0] - b[0]);
  return tail > 0 && list.length ? along([...list, [2000, answer.was]], tail) : answer.was;
}
export function tailFor(answer, ms) {
  if (Math.abs(ms - answer.was) < 0.025 * answer.was + 3) return { tail: 0, ring: 0 };
  return ms < answer.was ? { tail: Math.round(along(answer.tail, ms)), ring: 0 } : { tail: 0, ring: Math.round(along(answer.ring, ms) * 100) / 100 };
}
/** What was asked for and what came of it are brought together: the next tail to try, or null when it is there. `tried`: [[tail, ms]] */
export function closer(tried, ms) {
  const [tail, got] = tried.at(-1), before = tried.at(-2);
  if (Math.abs(got - ms) <= Math.max(6, 0.03 * ms)) return null;
  if (before && tail <= ms && tail < before[0] && got > before[1] - 2) return null; // it does not get shorter
  const low = Math.max(0, ...tried.filter(([, g]) => g < ms).map(([t]) => t)), high = Math.min(Infinity, ...tried.filter(([, g]) => g > ms).map(([t]) => t));
  return Math.round(low && high < Infinity ? (low + high) / 2 : clamp(tail * (ms / got), 15, 2000));
}

// ---- what may be called too long

const DRUM = /kick|snare|clap|hat|rim|tom|perc|bongo|conga|shaker|stick|trampet|zil/i;
/** Seconds a sound rings after one stroke, from its levels (public/worklets/transient/levels.js) */
export function lengthOf(levels) {
  if (!levels) return Infinity;
  const least = Math.max(...levels.tops) - 30;
  return (Math.max(...levels.bands.map((band) => band.findLastIndex((v) => v > least))) + 1) * levels.step;
}
/**
 * Is this a short hit, one that should be over before the next? A bass and a melody are there to last. What it plays and how long
 * it rings decide; between short and long its name has the last word. Where nobody can tell, it is none.
 */
export const isHit = ({ pitched, seconds, name }) => !pitched && (seconds <= 0.35 || (seconds <= 0.6 && DRUM.test(name)));

// ---- what happened

/** Changes that can be heard: { hard dB, tail ms } */
export const changeOf = (v) => ({ hard: Math.abs(v.hard) < 0.6 || !Number.isFinite(v.hard) ? 0 : v.hard, tail: Math.abs(v.ends - v.was) < Math.max(12, 0.07 * v.was) || !Number.isFinite(v.ends) ? 0 : v.ends - v.was });
export const halves = (v) => Math.round(Math.abs(v) * 2) / 2;
/** dB a song goes over full scale because of this effect, 0 when it does not. What was over before is not its doing. */
export const overBy = (now, before) => { const by = now === null || now === undefined || before === null ? 0 : now - Math.max(0, before); return by > 0.2 ? by : 0; };
/** ms at which a tail ends before the next hit, with a gap that can be heard */
export const beforeNext = (answer, runs) => Math.max(answer.shortest, runs.ms * 0.8);
