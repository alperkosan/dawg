/**
 * How loud a whole mix is written to a file. Its highest peak is brought to 0 dB, unless a limiter on the master holds it
 * under a ceiling of its own: then that ceiling is where it belongs, or the file would undo what the limiter was set to.
 */
import { laneValueAt } from '@/lib/automation/songAutomation';
import { clean, factor, topOf } from './effects/limiter/rules.js';

const number = (v, or) => { const n = Number(v?.value ?? v); return Number.isFinite(n) && v !== null && v !== undefined ? n : or; };
const TOPS = {
  Limiter: (settings) => { const s = clean(settings); return { top: topOf(s), truePeak: s.truePeak >= 0.5 }; },
  Maximizer: (settings) => ({ top: number(settings?.ceiling, -0.5), truePeak: number(settings?.truePeak, 1) >= 0.5 }),
};

/**
 * The ceiling of the last limiter that is on: { level, truePeak }, or null without one. `level` is a factor of full scale and
 * never above it; `truePeak`: it holds what lies between the samples too. `plan`: the automation of the song. Where that moves
 * the ceiling, the highest place counts.
 */
export function ceilingOf(chain, plan = null) {
  const fx = (chain || []).findLast(({ type, bypass }) => TOPS[type] && !bypass);
  if (!fx) return null;
  const lanes = [...(plan?.values() || [])].filter(({ target }) => target.kind === 'effect' && target.channelId === 'master' && target.effectId === fx.id);
  // A curve is highest at a point, or where its clip begins or ends
  const beats = lanes.flatMap(({ clips }) => clips.flatMap(({ startTime, duration, offset = 0, points }) => [startTime, startTime + duration - 1e-4, ...points.map(({ time }) => startTime + time - offset).filter((at) => at > startTime && at < startTime + duration)]));
  const found = [0, ...beats].map((beat) => TOPS[fx.type]({ ...fx.settings, ...Object.fromEntries(lanes.map((lane) => [lane.target.key, laneValueAt(lane, beat) ?? fx.settings?.[lane.target.key]])) }));
  return { level: factor(Math.min(0, Math.max(...found.map(({ top }) => top)))), truePeak: found.some(({ truePeak }) => truePeak) };
}

const TAPS = 24;
// Three places between two samples. Like public/worklets/limiter/measure.js, which a page cannot import
const BETWEEN = [1, 2, 3].map((part) => Float64Array.from({ length: 2 * TAPS }, (_, i) => { const u = i - TAPS + 1 - part / 4; return (Math.sin(Math.PI * u) / (Math.PI * u)) * Math.cos((Math.PI * u) / 2 / TAPS) ** 2; }));
const SLICE = 1 << 17;
/** Lets the window draw. Not a timer: those come once a second while the window is hidden. */
const breathe = () => new Promise((resolve) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); resolve(); }; port2.postMessage(0); });

/** Highest peak of the sound as a converter plays it, also between the samples. Takes a breath now and then: the window stays alive. */
export async function truePeakOf(sides) {
  let top = 0;
  for (const x of sides) for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > top) top = v; }
  const near = 0.6 * top;
  if (near < 1e-6) return top;
  for (const x of sides) {
    for (let from = TAPS; from < x.length - TAPS; from += SLICE) {
      for (let i = from, end = Math.min(x.length - TAPS, from + SLICE); i < end; i++) {
        if (Math.abs(x[i]) <= near && Math.abs(x[i + 1]) <= near) continue;
        for (const taps of BETWEEN) { let v = 0; for (let j = 0; j < 2 * TAPS; j++) v += taps[j] * x[i - TAPS + 1 + j]; if (v < 0) v = -v; if (v > top) top = v; }
      }
      await breathe();
    }
  }
  return top;
}
