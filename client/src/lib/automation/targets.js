/** From a control on a panel to what an automation clip keeps of it, and back to text. */
import { U } from '@/components/plugins/kit/units';
import { valueOf } from './songAutomation';

const unitName = (unit) => Object.keys(U).find((name) => U[name] === unit);

/**
 * @param place which control it is: { kind, channelId | instrumentId, effectId?, key, owner }
 * @param control how it turns: { label, min, max, curve?, step?, unit? } or { label, options: [{ value, label }] }
 */
export function targetOf(place, { label, min, max, curve, step, unit, options }) {
  const target = { ...place, label };
  if (options) return { ...target, options: options.map((o) => o.value), names: options.map((o) => String(o.label)) };
  const name = unitName(unit);
  return { ...target, min, max, ...(curve && { curve }), ...(step && { step }), ...(name && { unit: name }) };
}

export function textOf(target, value) {
  if (target.options) return target.names?.[target.options.indexOf(value)] ?? String(value);
  return (U[target.unit] || U.num).show(value);
}

export const textAt = (target, position) => textOf(target, valueOf(target, position));

// These change how late an effect is, its wiring or its clock. The song would shift under them while it plays
const FIXED = new Set(['bypass', 'scSourceId', 'sidechainSource', 'lookahead', 'truePeak', 'oversample', 'oversampling', 'pitchAlgorithm', 'timing', 'tempoSync', 'bpm', 'engine']);
// What an instrument is built from, not how it is played
const BUILT = /^(pads$|back|slices|sampleStart|sampleEnd|loop|loopStart|loopEnd|reverse|timeStretchEnabled|voiceMode|legato)(\.|$)|roomType|unisonVoices|tempoSync|^modSlots\.\d+\.(source|destination|enabled)$/;

/** Can the song move this setting of an effect? `node` is the running effect, when there is one. */
export function movesInEffect(key, node) {
  if (FIXED.has(key)) return false;
  const params = (node?.workletNode || node)?.parameters;
  return !params?.has || params.has(key);
}

export const movesInInstrument = (key) => !BUILT.test(key);

/** The dry/wet of an effect goes by two names and two scales; null when it has none. */
export function mixOf(defaults = {}) {
  if (typeof defaults.wet === 'number') return { key: 'wet', max: 1 };
  if (typeof defaults.mix === 'number') return { key: 'mix', max: defaults.mix > 1 ? 100 : 1 };
  return null;
}
