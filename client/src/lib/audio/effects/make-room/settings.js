/**
 * What a project keeps of a Yer aç: plain values. `depth` and `back` are the solver's until the handle was moved (`own`);
 * `top`, `bottom`, `hit` and `align` are always the solver's. `kicks` are the channels a person chose, `found` the ones it
 * found by itself. The hits it remembers are not kept: they are heard again when the project opens.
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

/** The channels this effect listens to, if it is one that listens. */
export function keysOf(fx) {
  if (fx?.type !== 'MakeRoom' || fx.bypass) return [];
  const { kicks, found } = clean(fx.settings || fx.parameters);
  return kicks.length ? kicks : found;
}
