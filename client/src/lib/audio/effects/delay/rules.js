import { BEATS, MOST, countOf, mixOf, feedbackFor, stepOf } from '../../../../../public/worklets/delay/rules.js';
import { overBy } from '../transient/rules.js';
import { olderSettings } from '../olderSettings.js';

export { MOST, countOf, mixOf, OPEN, stepOf } from '../../../../../public/worklets/delay/rules.js';

export const fresh = (count, wet, extra = {}) => ({
  timing: 1, engine: 1, direct: 1, tempoSync: 1, noteDivision: 2, delayModel: 0, wet, feedbackLeft: feedbackFor(count, wet),
  lowCut: 200, filterFreq: 20000, duck: 0.3, ...extra,
});

export const DEFAULTS = {
  ...fresh(3, 0.35), timeLeft: 0.375, timeRight: 0.5, feedbackRight: 0.4, width: 1, pingPong: 0,
  saturation: 0, wobble: 0, flutter: 0, diffusion: 0, bpm: 120, only: null,
};
export const ENGINE = { ...DEFAULTS, ...olderSettings('ModernDelay') };
export const divisions = [1, 8, 2, 6, 3, 7, 4];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const closest = (v) => divisions.reduce((a, b) => Math.abs(BEATS[a] - v) <= Math.abs(BEATS[b] - v) ? a : b);
export const repeats = (n, a) => feedbackFor(clamp(n, 1, countOf({ ...a, feedbackLeft: MOST })), a.wet);
export const seconds = (a) => !a.engine && !a.tempoSync ? a.timeLeft : stepOf(a, a.bpm);
export const beats = (a) => seconds(a) * a.bpm / 60;
export function upgrade(a) {
  const { dry, wet } = mixOf(a);
  return {
    engine: 1, direct: dry ? 1 : 0, wet: dry ? Math.min(1, wet / dry) : 1,
    tempoSync: 1, lowCut: 200, duck: 0.3, delayModel: a.delayModel === 2 ? 3 : a.delayModel,
    noteDivision: a.tempoSync ? a.noteDivision : closest(beats(a)), feedbackLeft: Math.min(a.feedbackLeft, MOST),
  };
}

export function warning(m, a, send) {
  if (!m || !a.wet) return null;
  const less = ['less', { feedbackLeft: Math.min(a.feedbackLeft * 0.7, repeats(3, a)) }];
  const quieter = send && a.feedbackLeft ? less : ['quieter', { wet: a.wet * 0.7 }];
  if (overBy(m.peak, m.beforePeak)) return m.safeWet == null ? ['over'] : ['over', 'quieter', { wet: m.safeWet }];
  if (m.rise >= 5 && m.echo > -12) return ['build', ...less];
  if (m.bass >= 1.8 && a.engine) return ['bass', ...(a.lowCut < 1000 ? ['cut', { lowCut: clamp(a.lowCut * 2, 200, 1000) }] : quieter)];
  return null;
}

export function nudge(a, first, key) {
  const by = key === 'ArrowRight' || key === 'ArrowUp' ? 1 : -1;
  if (!first) return { feedbackLeft: repeats(countOf(a) + by, a) };
  if (key === 'ArrowUp' || key === 'ArrowDown') return { wet: clamp(a.wet + 0.01 * by, 0, 1) };
  if (!a.tempoSync) return { timeLeft: clamp(a.timeLeft + 0.005 * by, a.engine ? 0.02 : 0.001, 4) };
  return { noteDivision: divisions[clamp(divisions.indexOf(a.noteDivision) + by, 0, divisions.length - 1)] };
}
