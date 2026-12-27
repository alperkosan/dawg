/**
 * What the numbers of a Limiter mean: how far it can go before it is heard, where it should stand, and what to say about it.
 * Pure functions; the numbers come from public/worklets/limiter/measure.js, the words are in components/plugins/limiter/words.js.
 */

/** A new Limiter. Measured together at equal loudness on four mixes; what older projects leave out is in ../olderSettings.js. */
export const TONE = { hold: 12, attack: 1, release: 65, lookahead: 1.5, knee: 0.2, stereoLink: 100, autoGain: 0, mode: 0, truePeak: 1, oversample: 4 };
/** `placed`: it stands where it was found or put. A new one is placed once, when it has heard the song. */
export const DEFAULTS = { gain: 0, ceiling: -1, outputTrim: 0, ...TONE, placed: false };
/** What the engine plays where a project says nothing */
export const ENGINE = { ...DEFAULTS, hold: 0, attack: 0.1, release: 100, lookahead: 5, transientPreserve: 0, dither: 0, placed: true };
/** Settings a person can turn by hand */
export const FINE = ['ceiling', 'truePeak', 'attack', 'hold', 'release'];
/** What the engine still plays for older projects and presets, but no window offers */
const HIDDEN = { lookahead: 1.5, knee: 0.2, stereoLink: 100, autoGain: 0, mode: 0, transientPreserve: 0, dither: 0 };

export const MOST = 18, LEAST = -12; // dB the engine turns a sound up and down
/** From here on it is heard: the hit that loses most loses 2 dB, hits make the rest go up and down by 2 dB, or what the gain adds between them is less than 30 dB below the music. */
export const LIMIT = { hit: 2, pumping: 2, dirt: -30 };
/** A hit called crushed: beyond the limit by more than lies between two measured points */
export const CRUSHED = LIMIT.hit + 0.1;
/** dB a channel has to free when it is turned down by 3 dB, or it is not worth a word */
export const WORTH = 1;
/** Spotify plays songs at this loudness (support.spotify.com, Loudness normalization). LUFS */
export const STREAMING = -14;
/** The master bends what comes above this so that speakers do not clip, see MixerService. dBFS */
const BENDS = -1.1;

const number = (v, or) => { const n = Number(v?.value ?? v); return Number.isFinite(n) && v !== null && v !== undefined ? n : or; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const factor = (db) => 10 ** (db / 20);

/** Plain numbers for the engine, whatever a project or a broken file holds */
export function clean(settings) {
  const s = settings || {}, out = { ...s };
  for (const [key, value] of Object.entries(ENGINE)) if (typeof value === 'number') out[key] = number(s[key], value);
  return out;
}
/** Does it sound the way limiters did before they could hold, or as a preset made it? Then no window changes that by itself. */
export const isOlder = (settings) => { const s = clean(settings); return s.hold === 0 || Object.entries(HIDDEN).some(([key, value]) => Math.abs(s[key] - value) > 1e-6); };
/** Everything but how far it is pushed: a change here means the song has to be measured again */
export const toneOf = (settings, notes) => { const { gain, ceiling, outputTrim, placed, ...tone } = clean(settings); return JSON.stringify([notes ? null : ceiling, notes ? null : outputTrim, Object.entries(tone).sort()]); }; // eslint-disable-line no-unused-vars

const lift = ({ ceiling, outputTrim, autoGain }) => outputTrim + (autoGain >= 0.5 ? -ceiling : 0);
/** Where the highest top comes out, dB */
export const topOf = (settings) => { const s = clean(settings); return s.ceiling + lift(s); };

/**
 * Place of the one control. On the master it is how far the song is pushed up, on a channel how low the ceiling comes down to
 * its sound, `cutAt`: the level of the channel above which it is cut.
 */
export const cutAt = (settings) => { const s = clean(settings); return s.ceiling - s.gain; };
/** Settings that cut a channel at `level` and leave it as loud as it was. The engine's own ceiling ends at -10 dB; gain and trim do the rest. */
export function cutTo(settings, level) {
  const s = clean(settings), louder = s.gain + lift(s), ceiling = clamp(level + louder, -10, 0), gain = clamp(ceiling - level, LEAST, MOST), round = (v) => Math.round(v * 100) / 100;
  return { ceiling: round(ceiling), gain: round(gain), outputTrim: round(clamp(louder - gain, -12, 12)), ...(s.autoGain && { autoGain: 0 }) };
}

// ---- which points are measured

/** Gains for the master: from just below the ceiling to far too much. `now`: where it stands is among them. */
export function gainsFor(before, settings) {
  const { ceiling, gain } = clean(settings), first = ceiling - before.truePeak, list = first > 0 ? [0] : [];
  for (const more of [-1, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 9]) { const g = Math.round((first + more) * 10) / 10; if (g >= LEAST && g <= MOST && (first < 0 || g > 0.4)) list.push(g); }
  if (gain < list[0] - 0.05 || gain > list.at(-1) + 0.05) list.push(gain);
  return [...new Set(list)].sort((a, b) => a - b);
}
/** Too quiet: pushed as far as the engine goes it does not reach the ceiling */
export const isQuiet = (before, settings) => clean(settings).ceiling - before.truePeak > MOST - 2;

/** Notes that stick out of a channel: the loudest quarter, when they are really louder. { level, top, middle } or null */
export function stickingOut(peaks) {
  const sorted = [...(peaks || [])].sort((a, b) => a - b), at = (part) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
  if (sorted.length < 4 || at(1) - at(0.75) < 2) return null;
  return { level: Math.round(at(0.75) * 10) / 10, top: at(1), middle: at(0.5) };
}
export function levelsFor(before, peaks, settings) {
  const out = stickingOut(peaks), from = before.peak + 0.2, to = (out?.middle ?? before.peak - 9) - 1, list = [0, 1.3, 2.3, 3.3, 4.3, 5.3, 6.3, 7.8, 9.3].map((d) => Math.round(10 * (from + ((to - from) * d) / 9.3)) / 10), now = cutAt(settings);
  if (now < list.at(-1) - 0.05) list.push(now);
  return list;
}

// ---- where it should stand

export const harmOf = ({ lost, worst = Math.max(0, ...lost), pumping, dirt }) => ({ hit: worst / LIMIT.hit, pumping: pumping / LIMIT.pumping, dirt: 10 ** ((dirt - LIMIT.dirt) / 20) });
const most = (point) => Object.entries(harmOf(point)).sort((a, b) => b[1] - a[1])[0];
/** The loudest place without harm: { gain, loudness, reason }. reason: what comes first behind it, null when nothing does. */
export function advise(points) {
  const harm = points.map((p) => most(p)[1]), i = harm.findIndex((v) => v > 1);
  if (i === 0) return { gain: points[0].gain, loudness: points[0].loudness, reason: most(points[0])[0] };
  if (i < 0) return { gain: points.at(-1).gain, loudness: points.at(-1).loudness, reason: null };
  const t = (1 - harm[i - 1]) / (harm[i] - harm[i - 1]), between = (key) => points[i - 1][key] + t * (points[i][key] - points[i - 1][key]);
  return { gain: Math.round(between('gain') * 100) / 100, loudness: between('loudness'), reason: most(points[i])[0] };
}

const mix = (a, b, t) => a + (b - a) * t;
/** What was measured at a place between two points. `axis`: 'gain' or 'level', points in its order */
export function pointAt(points, axis, value) {
  if (points.length === 1) return { ...points[0] };
  const up = points.at(-1)[axis] > points[0][axis], v = up ? value : -value, x = points.map((p) => (up ? p[axis] : -p[axis]));
  let i = x.findIndex((q) => q >= v - 1e-9);
  i = i < 0 ? x.length - 1 : Math.max(1, i);
  const a = points[i - 1], b = points[i], t = clamp((v - x[i - 1]) / (x[i] - x[i - 1] || 1), 0, 1), out = {};
  for (const key of ['gain', 'level', 'loudness', 'truePeak', 'pumping', 'dirt']) if (a[key] !== undefined) out[key] = mix(a[key], b[key], t);
  for (const key of ['lost', 'tops', 'cut']) out[key] = Float32Array.from(a[key], (q, j) => mix(q, b[key][j], t));
  return out;
}
/** The gain that gives a loudness */
export function gainFor(points, loudness) {
  const i = Math.max(1, points.findIndex((p) => p.loudness >= loudness)), a = points[i - 1], b = points[i] || points.at(-1), t = clamp((loudness - a.loudness) / (b.loudness - a.loudness || 1), 0, 1);
  return Math.round(mix(a.gain, b.gain, t) * 100) / 100;
}

export const isHarmed = (point) => Math.max(...Object.values(harmOf(point))) > 1.05;
const isOften = (peaks, level) => sticking(peaks, level) > 0.25 * peaks.length;
/** How many notes are cut at this level */
export const sticking = (peaks, level) => peaks.filter((top) => top > level + 0.5).length;

/** Hits that are crushed, most of them first: [[kind, count]]. `within`: only between these samples */
export function crushed(point, hits, within = null) {
  const count = {};
  hits.forEach(({ at, kind }, i) => { if (point.lost[i] > CRUSHED && (!within || (at >= within[0] && at < within[1]))) count[kind] = (count[kind] || 0) + 1; });
  return Object.entries(count).sort((a, b) => b[1] - a[1]);
}
/** The kind of hit that turns the song down most */
export function hardest(point, hits) { const sum = {}; hits.forEach(({ kind }, i) => { sum[kind] = (sum[kind] || 0) + point.lost[i]; }); return Object.entries(sum).sort((a, b) => b[1] - a[1])[0]?.[0] || 'hit'; }

/** The two bars that are turned down most: index of the first. `bars`: their beginnings in samples, with the end of the song */
export function hardestBars(point, hits, bars) {
  let best = 0, most = -1;
  const width = bars.at(-1) / point.cut.length, points = hits.map(({ at }, i) => [at, point.lost[i] ** 2 + 1e-4 * point.cut[Math.min(point.cut.length - 1, Math.floor(at / width))] ** 2]);
  for (let i = 0; i + 1 < bars.length; i += 1) { const to = bars[Math.min(bars.length - 1, i + 2)], sum = points.reduce((s, [at, p]) => (at >= bars[i] - 400 && at < to - 400 ? s + p : s), 0); if (sum > most) { most = sum; best = i; } if (i + 2 >= bars.length - 1) break; }
  return best;
}

/**
 * What to say. `it`: { notes, settings, point, before, advice, hits, peaks, plain, other: loudness of the reference, moved, near, outside }.
 * outside: { next: { id, type, louder }, volume, after }: what comes behind it. Returns { mark, say, kinds, … }: keys for words.js.
 * mark: 'ready' | 'crushed' | 'quiet' | 'watch' | 'own' | 'plain' | 'moved' | 'little' | 'needless'.
 */
export function judge({ notes, settings, point, before, advice, hits, peaks, plain, other = null, moved = false, within = null, more = null, outside = {} }) {
  if (plain) return { mark: 'plain', say: !notes && point.loudness - before.loudness + before.peak > 0 ? 'plainOver' : 'plain' };
  if (notes) {
    const level = cutAt(settings), out = stickingOut(peaks), count = sticking(peaks, level);
    if (moved) return { mark: 'moved', say: 'moved' };
    if (!out) return { mark: 'needless', say: 'needless', more: 'removeIt' };
    if (isOften(peaks, level)) return { mark: 'crushed', say: 'notesMany', count, go: 'back' };
    if (level > out.level + 0.3) return { mark: 'little', say: count ? 'notesSome' : 'notesNone', go: 'there' };
    return { mark: 'ready', say: 'notesReady', count, more: 'sameLevel' };
  }
  const gained = point.loudness - before.loudness, over = before.truePeak - clean(settings).ceiling, enough = point.loudness >= STREAMING - 0.05, missing = STREAMING - point.loudness;
  if (outside.next && !outside.next.off) return { mark: 'watch', say: 'behind', next: outside.next, more: outside.next.louder > 0.05 ? 'behindOff' : 'behindOffSame', go: 'behindOff' };
  if (outside.volume > 0 && topOf(settings) + outside.volume > 0) return { mark: 'watch', say: 'fader', volume: outside.volume, more: 'faderZero', go: 'faderZero' };
  if (moved) return { mark: 'moved', say: isHarmed(point) ? 'movedHarm' : 'moved' };
  if (isHarmed(point)) {
    const harm = harmOf(point), kinds = crushed(point, hits, within);
    const say = harm.pumping > Math.max(harm.hit, harm.dirt) ? 'pumping' : harm.hit > 1 ? (kinds.length ? (within ? 'crushedHere' : 'crushed') : 'crushedElsewhere') : 'dirt';
    return { mark: 'crushed', say, kinds, on: hardest(point, hits), here: Boolean(within), more: point.loudness > STREAMING ? 'noLouder' : null, go: point.gain > advice.gain + 0.1 ? 'back' : null };
  }
  const hot = over > 1 && gained < 1, r = { mark: enough ? 'ready' : 'quiet', say: hot ? 'hot' : gained >= 0.3 ? 'raised' : gained <= -0.3 ? 'lowered' : 'same', gained, over, enough, missing };
  const apart = other === null ? 0 : other - point.loudness, room = advice.loudness - point.loudness;
  if (other !== null && Math.abs(apart) < 0.3) r.more = 'otherSame';
  else if (other !== null && enough && other >= STREAMING) Object.assign(r, { more: apart > 0 ? 'otherLouderFine' : 'otherQuieterFine', apart: Math.abs(apart) });
  else if (other !== null && apart < 0) Object.assign(r, { more: 'otherQuieter', apart: -apart });
  else if (other !== null && other <= advice.loudness + 0.12) Object.assign(r, { more: 'otherReach', apart, go: 'other' });
  else if (room > 0.3) Object.assign(r, { more: 'room', room, go: 'there' });
  else if (more?.freed >= WORTH) Object.assign(r, { more: 'channel', channel: more, go: 'channel' });
  else if (!enough) Object.assign(r, { more: advice.reason === 'pumping' ? 'whyPumping' : 'whyHits', on: hardest(point, hits) });
  else if (outside.next?.off) Object.assign(r, { more: 'behindIsOff', next: outside.next, go: 'behindOn' });
  else if (outside.after) Object.assign(r, { more: 'after', after: outside.after });
  else if (hot) r.more = 'nothingToDo';
  return r;
}

/** To compare at the same loudness: dB the clean song is turned up, and dB both are turned down so that its tops still fit. */
export function evenly({ notes, point, before, volume = 0 }) {
  const gain = point.loudness - before.loudness, over = notes ? 0 : before.peak + gain + volume - BENDS;
  return { gain, trim: Math.min(0, -Math.ceil(Math.max(0, over) * 10) / 10) };
}
