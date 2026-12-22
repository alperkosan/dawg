/**
 * Macros: four dials that each move any number of other dials.
 * A macro stores where its dials end up when it is fully open: { name, value, targets: [{ path, to }] }.
 * Everything below works on the patch, so the engine, presets, packs and exports need to know nothing about macros.
 */
export const MACROS = 4;

const PATH = /^((oscillators|filter|filterEnvelope|amplitudeEnvelope|effects|fm|transient|lfos|modSlots)(\.\w+)+|portamento|masterVolume)$/;
// Dials that count in ratios: halfway from 200 Hz to 20 kHz is 2 kHz
const RATIO = /\.(cutoff|attack|decay|release|frequency|freq|timeLeft|timeRight|rate)$/;
const WHOLE = /\.(octave|semitone|unisonVoices)$/;
/** Layers that are off at zero */
const LAYERS = { 'fm.depth': 'fm', 'transient.level': 'transient' };

const get = (source, path) => path.split('.').reduce((x, key) => (x && Object.hasOwn(x, key) ? x[key] : undefined), source);
export function put(target, [key, ...rest], value) {
  const next = Array.isArray(target) ? [...target] : { ...target };
  next[key] = rest.length ? put(next[key] ?? {}, rest, value) : value;
  return next;
}

/** What a dial stands at before any macro, or undefined when no macro can move it. */
export function macroBase(patch, path) {
  if (!PATH.test(path)) return undefined;
  const value = get(patch, path);
  if (typeof value !== 'number') return undefined;
  return LAYERS[path] && !patch[LAYERS[path]].enabled ? 0 : value;
}

export const cleanMacros = (list) => Array.from({ length: MACROS }, (_, i) => {
  const m = Array.isArray(list) ? list[i] : null;
  return {
    name: typeof m?.name === 'string' ? m.name.slice(0, 16) : '',
    value: Number.isFinite(m?.value) ? Math.min(1, Math.max(0, m.value)) : 0,
    targets: (Array.isArray(m?.targets) ? m.targets : []).filter((t) => PATH.test(t?.path) && Number.isFinite(t.to)).map(({ path, to }) => ({ path, to })),
  };
});

/** The sections of a patch that these macros reach into. */
export const macroSections = (macros = []) => macros.flatMap((m) => m.targets.map((t) => t.path.split('.')[0]));

/** The patch as it sounds with the macros where they stand. */
export function applyMacros(patch) {
  const moves = new Map();
  for (const { value, targets } of patch.macros || []) {
    if (value > 0) for (const { path, to } of targets) moves.set(path, [...(moves.get(path) || []), [value, to]]);
  }
  let next = patch;
  for (const [path, list] of moves) {
    const base = macroBase(patch, path);
    if (base === undefined) continue;
    const ratio = RATIO.test(path) && base > 0 && list.every(([, to]) => to > 0);
    let x = list.reduce((sum, [value, to]) => (ratio ? sum * (to / base) ** value : sum + value * (to - base)), base);
    // Two macros on one dial never push it past where either of them would take it
    const ends = [base, ...list.map(([, to]) => to)];
    x = Math.min(Math.max(...ends), Math.max(Math.min(...ends), x));
    next = put(next, path.split('.'), WHOLE.test(path) ? Math.round(x) : x);
    if (LAYERS[path]) next = put(next, [LAYERS[path], 'enabled'], x > 0.005);
  }
  return next;
}

/** Only macro `index`, fully open: what the dials show while you choose what it moves. */
export const macroOpen = (patch, index) => applyMacros({ ...patch, macros: patch.macros.map((m, i) => ({ ...m, value: i === index ? 1 : 0 })) });

/** Let macro `index` take the dial at `path` to `to`. Taking it to where it already stands frees the dial. */
export function aimMacro(patch, index, path, to) {
  const { targets } = patch.macros[index];
  const others = targets.filter((t) => t.path !== path);
  const same = Math.abs(to - macroBase(patch, path)) < 1e-6;
  return put(patch, ['macros', index, 'targets'], same ? others : [...others, { path, to }]);
}

/** Remove a route; macros that move a later route keep hold of it. */
export function removeSlot(patch, index) {
  const shift = (t) => {
    const [, n, rest] = t.path.match(/^modSlots\.(\d+)\.(.+)$/) || [];
    if (n === undefined || n < index) return t;
    return +n === index ? null : { ...t, path: `modSlots.${n - 1}.${rest}` };
  };
  return {
    ...patch,
    modSlots: patch.modSlots.filter((_, i) => i !== index),
    macros: patch.macros.map((m) => ({ ...m, targets: m.targets.map(shift).filter(Boolean) })),
  };
}
