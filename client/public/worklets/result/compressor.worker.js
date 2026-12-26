import { setRate } from './measure.js';
import { listen, measure, refine } from './solve.js';

let source, preview;
globalThis.onmessage = ({ data }) => {
  const { audio = data.restore, settings, action, goal, kind } = data;
  if (audio) {
    setRate(audio.rate);
    const [l, r] = audio.channels;
    if (!audio.channels.some(x => x.some(v => Math.abs(v) > 0.00017))) return globalThis.postMessage(null);
    if (!audio.key && r && l.every((x, i) => x === r[i])) audio.channels.pop();
    const next = listen(audio);
    if (next.a.topDb < -75) return globalThis.postMessage(null);
    source = next;
    preview = null;
  }
  const saved = data.gesture;
  const fit = source.fit;
  const sameStart = saved && (saved.beats == null || Math.abs(saved.beats - source.audio.clock.beats) < 0.01);
  const anchored = sameStart && source.a.hits[saved.goal.hit] && source.a.hits[saved.goal.after];
  let result;
  if (action === 'read') {
    result = measure(source, settings, anchored ? saved.goal : fit, saved?.kind);
    preview = null;
  } else {
    // On release continue the last render instead of repeating its first two passes.
    const key = JSON.stringify([settings, goal, kind]);
    if (key !== preview?.key) {
      const steps = refine(source, settings, goal, kind);
      preview = { key, steps, current: steps.next() };
    }
    if (!preview.current.done && action !== 'preview' && action !== 'card') preview.current = preview.steps.next();
    result = preview.current.value;
  }
  if (action === 'read' && !anchored) {
    result.goal = { ...fit, drop: Math.max(0, result.drop), lift: result.lift >= 0.25 ? result.lift : 0 };
    result.kind = saved?.kind || ['clean', 'soft', 'bite'][settings.compressorModel ?? 0];
  }
  globalThis.postMessage({ ...result, a: source.a, clock: source.audio.clock });
};
