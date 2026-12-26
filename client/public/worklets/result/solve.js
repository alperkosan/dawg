import { render } from './offline.js';
import { fixedMakeup } from '../effects/compressor-processor.js';
import { SR, BLOCK, analyze, clamp, envelope, lufs, peak, power } from './measure.js';

function strongest([l, r]) {
  if (!r) return l;
  const x = new Float32Array(l.length);
  for (let i = 0; i < x.length; i++) x[i] = Math.abs(l[i]) > Math.abs(r[i]) ? l[i] : r[i];
  return x;
}

export function tail(x, hit, time) {
  const n = Math.round(0.04 * SR);
  const start = hit.k * BLOCK + Math.round((time - 0.02) * SR);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += x[(start + i + x.length) % x.length] ** 2;
  return 10 * Math.log10(sum / n + 1e-12);
}

export function listen(audio) {
  const x = strongest(audio.channels);
  const a = analyze(x, audio);
  const sorted = [...a.main].sort((u, v) => v.peakDb - u.peakDb);
  const first = sorted[0], bass = a.lowDb > -0.6;
  const peer = sorted.find(v => v !== first && v.kind === first.kind) || sorted[Math.floor(sorted.length / 2)];
  // Sustained sound: offer the note with the most room above its end, not one that is already full.
  const end = v => tail(x, v, Math.min(0.3, 0.75 * v.gap));
  const after = bass ? a.main.reduce((low, v) => (end(v) < end(low) ? v : low)) :
    a.main.find(v => v.kind === 'snare' && v.peakDb > first.peakDb - 12) || a.main[1] || first;
  const gap = first.peakDb - (bass ? sorted.at(-1) : peer).peakDb;
  const drop = bass ? Math.max(1.5, 0.65 * gap) : gap > 1.5 ? 0.6 * gap : 1.5;
  const time = Math.min(bass ? 0.3 : clamp(18 / a.bpm, 0.12, 0.2), 0.75 * after.gap);
  const fit = { hit: first.index, after: after.index, time,
    drop: Math.round(2 * Math.min(6, drop)) / 2, lift: 0 };
  return { audio, x, a, fit };
}

const STEEP = 0.6;
function timing(a, v, goal, kind) {
  const low = a.lowDb > -1.6, lift = goal.lift > 0;
  // Filling follows the sound down between hits. On bass it must stay slower than the wave itself.
  const release = lift ? clamp(0.4 * goal.time, low ? 0.16 : 0.03, 0.3) : clamp(0.6 * v.gap, low ? 0.12 : 0.05, 0.35);
  switch (kind) {
    case 'punch': return lift ? [0, 0.003, release, 1] : [0, 0.012, release, 0];
    case 'soft': return [1, lift ? 0.0005 : 0.004, lift ? release / 1.8 : clamp(release / 2, 0.05, 0.2), 3];
    case 'bite': return [2, 0.0008, lift ? release : clamp(release, 0.05, 0.2), 1];
    case 'breathe': return [0, lift ? 0.0007 : 0.003, 30 / a.bpm, 3];
    default: return [0, low && !lift ? 0.004 : 0.0007, release, low ? 5 : 3];
  }
}

export function measure(source, params, goal = source.fit, kind = null, channels = render(source.audio, params)) {
  const { a, x } = source, y = strongest(channels);
  const hit = a.hits[goal.hit], after = a.hits[goal.after];
  const peaks = a.hits.map(v => peak(y, v));
  const before = tail(x, after, goal.time);
  const lift = tail(y, after, goal.time) - before;
  const drop = kind === 'punch' && !goal.lift ? power(x, hit, 0.02, 0.2) - power(y, hit, 0.02, 0.2)
    : hit.peakDb - peaks[goal.hit];
  return { params, kind, goal, peaks, drop, lift, before: before + 3, level: lufs(...channels) - a.lufs,
    envelope: envelope(y, a.spread) };
}

// Solve in dB with the real engine. Pulling down turns down what is above the threshold. Pulling up turns up what
// is below it, so the hits keep their height and the sound does not fade.
export function* refine(source, settings, goal = source.fit, kind = 'clean') {
  const { audio, a, x } = source;
  const hit = a.hits[goal.hit], after = a.hits[goal.after];
  const [compressorModel, attack, release, lookahead] = timing(a, hit, goal, kind);
  const p = { ...settings, compressorModel, attack, release, lookahead, makeup: 1, autoMakeup: 0, ratio: 1,
    knee: kind === 'soft' ? 6 : 0, upwardDepth: 0, detectionMode: 0, scFilterType: settings.scEnable ? settings.scFilterType : 0 };
  const lift = goal.lift > 0, body = kind === 'punch' && !lift, pull = goal.drop >= 0.05;
  const top = hit.peakDb, target = top - goal.drop;
  const lows = a.main.map(v => v.peakDb);
  const even = a.lowDb > -0.6 && !lift && goal.drop >= 0.8 * (top - Math.min(...lows)) && goal.drop > 2;
  const floor = Math.max(target - 2, ...lows.filter(v => v < target - 0.3).map(v => v + 0.2));
  // The tail is measured as power. The boost follows its peaks, 3 dB higher on a steady tone.
  const start = tail(x, after, goal.time), quiet = start + 3;
  // Just under the quietest hit (ghost notes aside) nothing but the gaps moves. A steep boost would flood the quieter gaps, so go higher
  // when the pull needs the room.
  const room = clamp(Math.max(Math.min(...lows.filter(v => v > a.topDb - 12)) - 0.5, quiet + goal.lift / STEEP), -60, top);
  let cut = goal.drop, gain = 0, slope = lift ? goal.lift / Math.max(1, room - quiet) : 0, best;
  // A busy UI must never change the answer. In particular the second 808 pass sets its loudness.
  const passes = even ? 2 : 6;
  for (let i = 0; i < passes; i++) {
    if (i === 2) yield measure(source, best.params, goal, kind, best.channels);
    if (even) {
      // A note dragged onto the quietest one asks for equal bodies, including the decay.
      p.threshold = clamp(top - goal.drop - 7, -60, 0);
      p.release = clamp(0.24 * hit.gap, 0.12, 0.3);
      p.ratio = 20;
    } else if (pull) {
      const extra = !lift && (kind === 'breathe' || kind === 'soft' || body) ? 0.65 * cut : 0;
      p.threshold = clamp(Math.min(floor, top - cut * 1.06 - extra), -60, 0);
      p.ratio = clamp((top - p.threshold) / Math.max(0.001, top - p.threshold - cut), 1, 20);
    } else p.threshold = clamp(room, -60, 0);
    if (lift) {
      p.upwardRatio = 10;
      p.upwardDepth = clamp(slope, 0, 0.9) / 0.9;
    }
    const available = even ? fixedMakeup((p.scFilterType && compressorModel !== 2 ? -15 : -9) - p.threshold,
      p.knee * (compressorModel === 1 ? 1.2 : compressorModel === 2 ? 0.5 : 1), 1 / p.ratio, compressorModel, 0) : 0;
    p.autoMakeup = available > 0 ? clamp(gain / available, 0, 1) : 0;
    const channels = render(audio, p), y = strongest(channels);
    const delta = even ? lufs(...channels) - a.lufs + 1.4 : body ? power(y, hit, 0.02, 0.2) - power(x, hit, 0.02, 0.2) + goal.drop
      : pull ? peak(y, hit) - target : 0;
    const reached = lift ? tail(y, after, goal.time) - start : 0;
    const rise = lift && !pull ? Math.max(0, peak(y, hit) - top - 0.3) : 0;
    const missing = goal.lift - reached - 2 * rise;
    const error = Math.abs(delta) + (lift ? Math.abs(missing) + rise : 0);
    if (!best || error < best.error) best = { params: { ...p }, channels, error };
    if (error < 0.12) break;
    if (even) gain = clamp(gain - delta, 0, available);
    else cut = clamp(cut + delta * (body ? 1.45 : 1), 0, 44);
    if (lift) slope = clamp(slope + missing / Math.max(3, p.threshold - quiet), 0, 0.9);
  }
  return measure(source, best.params, goal, kind, best.channels);
}

export function solve(...args) {
  const steps = refine(...args);
  const first = steps.next();
  return first.done ? first.value : steps.next().value;
}
