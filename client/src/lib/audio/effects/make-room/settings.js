/**
 * What a project keeps of a Dalgakıran: plain values. `depth` and `back` are the solver's until the handle was moved (`own`);
 * `top`, `bottom`, `hit` and `align` are always the solver's. `kicks` are the kicks a person chose, `found` the ones it
 * found by itself: see `partsOf`. The hits it remembers are not kept: they are heard again when the project opens.
 */
export const DEFAULTS = { depth: 0, back: 0.16, own: false, flip: false, kicks: [], found: [], top: 120, bottom: 0, hit: -12, align: 0, version: 1 };
export const MOST = 18; // dB the handle reaches down

const number = (v, a, b, or) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : or);
const ids = (v) => (Array.isArray(v) ? v.filter((id) => typeof id === 'string') : []);

/** Settings of any version, or of a broken file, as numbers the engine can take. */
export function clean(settings) {
  const s = { ...DEFAULTS, ...(settings && typeof settings === 'object' ? settings : null) };
  return {
    ...s, own: Boolean(s.own), flip: Boolean(s.flip), kicks: ids(s.kicks), found: ids(s.found), align: s.align ? 1 : 0,
    depth: number(s.depth, 0, 24, 0), back: number(s.back, 0.05, 0.6, DEFAULTS.back), top: number(s.top, 40, 4000, DEFAULTS.top), bottom: number(s.bottom, 0, 2000, 0), hit: number(s.hit, -60, 12, DEFAULTS.hit),
  };
}

/**
 * A kick is a whole channel ('track'), one instrument of a channel ('track|instrument') or one pad of a kit
 * ('track|instrument|note'). In a render the last two are silent channels of their own, marked in front (see keyTracks.js).
 * A recording cannot be taken apart: of a whole drum loop only the part under `UNDER` Hz is listened to ('track|low').
 */
export const UNDER = 90;
export const kickId = (...parts) => parts.join('|');
export function partsOf(id) {
  if (id.endsWith('|low')) return { track: id.slice(0, -4), instrument: null, note: null, mark: null, low: true };
  const [, mark, rest] = /^(?:(key|own):)?(.*)$/s.exec(id), [track, instrument, note] = rest.split('|');
  return instrument === undefined ? { track: id, instrument: null, note: null, mark: null, low: false } : { track, instrument, note: note === undefined ? null : Number(note), mark: mark || null, low: false };
}

const whole = (id) => id.replace(/~.*$/s, '');
/** Whose copy or part this is: the id an instrument or pattern has in the project (see keyTracks.js and padRoutes.js). */
export const originalOf = (id) => whole(copyOf(id));
function copyOf(id) {
  const [, copy] = /^(?:own|key):(.*)$/s.exec(id) || [];
  if (copy === undefined || !copy.includes('|')) return copy ?? id;
  return copy.includes(':') ? copy.slice(copy.indexOf(':') + 1) : partsOf(copy).instrument;
}

/** The channels and kicks this effect listens to, if it is one that listens. */
export const keysOf = (fx) => (fx?.type !== 'MakeRoom' || fx.bypass ? [] : keysIn(clean(fx.settings || fx.parameters)));
export const keysIn = ({ kicks, found }) => (kicks.length ? kicks : found);
