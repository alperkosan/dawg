/**
 * The ten records of the Crate, and how what somebody chose becomes the settings of the engine.
 *
 * A project keeps the settings of the engine as plain values, so every version of DAWG plays it the same. Beside them it
 * keeps what was chosen, from which a new choice starts:
 *   disc   which record; without one the settings are somebody's own, as in projects from before the records
 *   age    where the record stands on the way from new to very old, 0 to 1
 *   hand   parts moved by hand { tone, drift, dust }, `fine` single settings: -1 nothing of it, 0 as the record is, 1 all there is
 *   off    parts that are switched off
 *   fit    how loud and how bright the channel was when the record was chosen, see level.js
 *   from   without a record: the settings the age started from
 *   spared the channel whose dust made this one open without
 *
 * All numbers of a record are in DISCS. `at`: its own age, `own`: how it is then, `old`: at the far end;
 * [wear, dark], [wow, flutter], [crackle, hiss]. rpm belongs to the record and does not change with the years.
 */
import { CURVES } from './curves.js';
import { levelFor } from './level.js';

export const DISCS = [
  { id: 'kept', at: 0.2, rpm: 0, own: [[0.31, 0], [0.26, 0.08], [0.18, 0.14]], old: [[0.72, 0], [0.75, 0.4], [0.42, 0.34]] },
  { id: 'scratched', at: 0.32, rpm: 1, own: [[0.2, 0], [0.14, 0.05], [0.6, 0.08]], old: [[0.5, 0], [0.6, 0.3], [0.95, 0.28]] },
  { id: 'dusty', at: 0.38, rpm: 0, onlyDust: true, own: [[0, 0], [0, 0], [0.5, 0.31]], old: [[0.4, 0], [0.35, 0.15], [0.72, 0.46]] },
  { id: 'loved', at: 0.5, rpm: 0, own: [[0.44, 0], [0.46, 0.18], [0.4, 0.24]], old: [[0.75, 0], [0.85, 0.55], [0.66, 0.42]] },
  { id: 'rain', at: 0.6, rpm: 0, own: [[0.45, 0], [0.26, 0.3], [0.1, 0.42]], old: [[0.75, 0], [0.6, 0.55], [0.3, 0.58]] },
  { id: 'battery', at: 0.55, rpm: 0, own: [[0.36, 0], [0.08, 0.98], [0.16, 0.18]], old: [[0.6, 0], [0.4, 1], [0.34, 0.3]] },
  { id: 'sun', at: 0.44, rpm: 0, own: [[0.27, 0], [0.92, 0.1], [0.2, 0.12]], old: [[0.5, 0], [1, 0.6], [0.46, 0.34]] },
  { id: 'sunken', at: 0.66, rpm: 0, own: [[0.7, 0.75], [0.14, 0.05], [0, 0.05]], old: [[0.85, 1], [0.55, 0.4], [0.12, 0.16]] },
  { id: 'market', at: 0.82, rpm: 1, own: [[0.62, 0], [0.9, 0.8], [0.5, 0.36]], old: [[0.8, 0], [1, 0.95], [0.75, 0.48]] },
  { id: 'shellac', at: 0.92, rpm: 2, own: [[0.93, 0], [0.4, 0.4], [0.54, 0.49]], old: [[1, 0], [0.6, 0.6], [0.72, 0.57]] },
];
export const FIRST = 'loved';
export const discOf = (id) => DISCS.find((d) => d.id === id) || null;

/** The three parts of a record, and what each of them turns. */
export const PARTS = { tone: ['wear', 'dark'], drift: ['wow', 'flutter'], dust: ['crackle', 'hiss'] };
const NAMES = Object.keys(PARTS);
export const RAW = ['wear', 'wow', 'flutter', 'crackle', 'hiss', 'follow', 'rpm', 'wet', 'dark', 'level', 'steady'];
export const RAW_DEFAULTS = { wear: 0.35, wow: 0.3, flutter: 0.2, crackle: 0.4, hiss: 0.3, follow: 0, rpm: 0, wet: 1, dark: 0, level: 0, steady: 1 };
/** Everything else a project may keep of a Crate. */
export const CHOICE = ['disc', 'age', 'hand', 'fine', 'off', 'fit', 'from', 'spared'];

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const round = (v) => Math.round(v * 1e4) / 1e4;

/** "47 years old" */
export const yearsOf = (age) => Math.round(5 + 95 * age);

// ---- how much of a part there is, as one number

const TONE = 0.8; // of the way of the tone is wear; from there on it gets dark
export const amountOf = (part, [a, b]) => (part === 'tone' ? TONE * a + (1 - TONE) * b : Math.max(a, b));
const EMPTY = { drift: [1, 0.35], dust: [1, 0.7] }; // what comes in where a record has nothing of a part

/** The two settings of a part when there is `amount` of it: its own mixture as long as that goes. */
function withAmount(part, pair, amount) {
  const now = amountOf(part, pair);
  if (Math.abs(amount - now) < 1e-9) return pair;
  if (part === 'tone' && amount > now) {
    const wear = Math.min(1, pair[0] + (amount - now) / TONE);
    return [wear, clamp((amount - TONE * wear) / (1 - TONE))];
  }
  if (part !== 'tone' && now <= 0.02) return EMPTY[part].map((v) => v * amount);
  return now > 0 ? pair.map((v) => clamp((v * amount) / now)) : pair;
}

/** Moved by hand is a share of the way, down to nothing or up to all of it, so it stays in proportion when the age moves. */
const moved = (own, by) => (by > 0 ? own + (1 - own) * by : own * (1 + (by || 0)));
export const shareOf = (own, to) => (to >= own ? (own < 1 ? (to - own) / (1 - own) : 0) : to / own - 1);

// ---- the years

// The years bring the parts forward one after the other: first the tone softens, then the pitch drifts, dust comes last
const YEARS = { tone: 0.55, drift: 1.15, dust: 2.1 };
/** Equal steps of the control are equal steps to the ear, see curves.js. */
function within(curve, age) {
  if (!curve) return age;
  const x = clamp(age) * (curve.length - 1), i = Math.min(curve.length - 2, Math.floor(x));
  return curve[i] + (curve[i + 1] - curve[i]) * (x - i);
}
const homes = new Map();
/** Where a record stands on the control at its own age. */
export function homeOf(disc) {
  if (!homes.has(disc.id)) {
    let a = 0, b = 1;
    for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (within(CURVES[disc.id], m) < disc.at) a = m; else b = m; }
    homes.set(disc.id, Math.round(50 * (a + b)) / 100);
  }
  return homes.get(disc.id);
}

const raws = (settings) => Object.fromEntries(RAW.map((key) => [key, Number(settings?.[key]?.value ?? settings?.[key] ?? RAW_DEFAULTS[key])]));

/** What the age and the three parts start from: a record, or settings somebody made without one. */
export function startOf(settings) {
  const disc = discOf(settings?.disc);
  if (disc) return { disc, home: homeOf(disc), at: disc.at, own: disc.own, old: disc.old, curve: CURVES[disc.id] };
  const r = raws(settings?.from ? { ...settings, ...settings.from } : settings), own = Object.values(PARTS).map((keys) => keys.map((key) => r[key]));
  const home = Math.round(100 * clamp(0.1 + 0.4 * r.wear + 0.25 * Math.max(r.wow, r.flutter) + 0.2 * Math.max(r.crackle, r.hiss), 0.1, 0.9)) / 100;
  const further = (pair, by) => pair.map((v) => v + (1 - v) * by);
  return { disc: null, home, at: home, own, old: [[own[0][0] + (1 - own[0][0]) * 0.6, own[0][1]], further(own[1], 0.55), further(own[2], 0.45)], curve: null };
}

function agedTo({ home, at, own, old, curve }, age) {
  const t = Math.abs(age - home) < 0.004 ? at : within(curve, age);
  return Object.fromEntries(NAMES.map((part, i) => {
    const f = (x) => x ** YEARS[part];
    return [part, t <= at ? own[i].map((v) => (v * f(t)) / f(at)) : own[i].map((v, j) => v + ((old[i][j] - v) * (f(t) - f(at))) / (1 - f(at)))];
  }));
}

// ---- dust against the music

// The dust of the engine has a level of its own: on a quiet channel it would bury the melody. A click is short, so it also
// minds how high the channel peaks; strings and guitars have no peaks to hide it.
const USUAL = { loudness: -23, peak: -6.1 }; // the piano the table was made on
const strength = (crackle) => crackle ** 1.2 * (1 + 0.3 * crackle); // as in vinyl-processor.js, sprinkle()
function crackleOf(wanted) {
  let a = 0, b = 1;
  for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (strength(m) < wanted) a = m; else b = m; }
  return (a + b) / 2;
}
export function dustFor([crackle, hiss], fit) {
  if (!fit) return [crackle, hiss];
  const by = fit.loudness - USUAL.loudness, clicks = Math.min(by, (by + fit.peak - USUAL.peak) / 2), gain = (x) => 10 ** (clamp(x, -20, 6) / 20);
  return [crackle ? crackleOf(strength(crackle) * gain(clicks)) : 0, Math.min(1, hiss * Math.sqrt(gain(by)))];
}

// ---- all of it

/**
 * What is heard: { raw: settings of the engine, parts: how much of each part, own: how much it would be untouched, age, start }.
 * `dials`: { age, tone, drift, dust } where the song moves them.
 */
export function resolve(settings, dials = null) {
  const start = startOf(settings), age = clamp(dials?.age ?? settings?.age ?? start.home), aged = agedTo(start, age), raw = raws(settings), parts = {}, own = {};
  if (start.disc) aged.dust = dustFor(aged.dust, settings.fit);
  for (const part of NAMES) {
    const pair = aged[part].map((v, j) => clamp(moved(v, settings?.fine?.[PARTS[part][j]]))), amount = clamp(dials?.[part] ?? moved(amountOf(part, pair), settings?.hand?.[part])), heard = settings?.off?.[part] ? [0, 0] : withAmount(part, pair, amount);
    parts[part] = amount;
    own[part] = amountOf(part, aged[part]);
    PARTS[part].forEach((key, j) => { raw[key] = round(heard[j]); });
  }
  if (start.disc) raw.level = levelFor(raw, settings.fit);
  return { raw, parts, own, age, start };
}

/** Untouched settings without a record are exactly what the project says, whatever the way back and forth would make of them. */
export const untouched = (settings) => !discOf(settings?.disc) && !settings?.from;
export function heardOf(settings, dials = null) {
  const all = resolve(settings, dials);
  return untouched(settings) && !dials ? { ...all, raw: raws(settings) } : all;
}

// ---- choices. Each of them returns the values that change, `undefined` for those that go

const settled = (settings, news) => ({ ...news, ...resolve({ ...settings, ...news }).raw });
/** Settings without a record keep where they started from, so that the age can go back there. */
const rooted = (settings) => (untouched(settings) ? { from: Object.fromEntries(Object.values(PARTS).flat().map((key) => [key, raws(settings)[key]])) } : {});
const some = (object) => (Object.values(object).some(Boolean) ? object : undefined);

export function pick(settings, id, { fit = settings?.fit, drums = false } = {}) {
  const disc = discOf(id), off = { ...settings?.off, ...(disc.onlyDust && { dust: false }) };
  return settled(settings, {
    disc: id, age: homeOf(disc), hand: undefined, fine: undefined, from: undefined, spared: disc.onlyDust ? undefined : settings?.spared, off: some(off), fit,
    follow: drums ? 0 : 0.6, rpm: disc.rpm, wet: 1, // on drums dust that follows would jump with every hit
  });
}
export const toAge = (settings, age) => settled(settings, { ...rooted(settings), age: round(clamp(age)) });
export function toPart(settings, part, amount) {
  const root = rooted(settings), own = resolve({ ...settings, ...root, hand: { ...settings?.hand, [part]: 0 } }).parts[part];
  return settled(settings, { ...root, hand: some({ ...settings?.hand, [part]: round(shareOf(own, clamp(amount))) }), off: some({ ...settings?.off, [part]: false }), ...(part === 'dust' && { spared: undefined }) });
}
export const flip = (settings, part) => settled(settings, { ...rooted(settings), off: some({ ...settings?.off, [part]: !settings?.off?.[part] }), ...(part === 'dust' && { spared: undefined }) });
/** One setting of the engine. The other one of its part stays where it is. */
export function toRaw(settings, key, value) {
  const part = NAMES.find((name) => PARTS[name].includes(key));
  if (!discOf(settings?.disc)) return { ...raws(settings), [key]: value, from: undefined, age: undefined, hand: undefined, fine: undefined, off: undefined };
  if (!part) return settled(settings, { [key]: value });
  const cleared = { ...settings, hand: { ...settings.hand, [part]: 0 }, fine: { ...settings.fine, ...Object.fromEntries(PARTS[part].map((k) => [k, 0])) }, off: { ...settings.off, [part]: false } };
  const now = resolve({ ...settings, off: { ...settings.off, [part]: false } }).raw, own = resolve(cleared).raw;
  const fine = { ...cleared.fine, ...Object.fromEntries(PARTS[part].map((k) => [k, round(shareOf(own[k], k === key ? value : now[k]))])) };
  return settled(settings, { fine: some(fine), hand: some(cleared.hand), off: some(cleared.off), ...(part === 'dust' && { spared: undefined }) });
}
/** The channel has been listened to. Null when it changes nothing. */
export function fitted(settings, fit) {
  if (!discOf(settings?.disc) || !fit || JSON.stringify(settings.fit) === JSON.stringify(fit)) return null;
  return settled(settings, { fit });
}
