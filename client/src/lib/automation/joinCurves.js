import { curveAt, laneAt } from './songAutomation';

const end = clip => clip.startTime + clip.duration;

// A cropped exponential segment is still exponential, with bend proportional to the part kept.
function slice(points, from, to, at) {
  const times = new Set([from, ...points.filter(p => p.time > from && p.time < to).map(p => p.time), to]);
  const out = [];
  let i = 0;
  for (const time of times) {
    while (i < points.length && points[i].time < time) i++;
    const right = points[i];
    const pos = at + (time - from);
    // Both sides of a vertical jump matter, including one right at the clip end.
    if (time !== from && right?.time === time && points[i + 1]?.time === time) {
      out.push({ ...right, time: pos });
    }
    while (i < points.length && points[i].time === time) i++;
    const prev = points[i - 1], next = points[i];
    const p = { time: pos, value: curveAt(points, time) };
    if (prev?.hold || !prev || !next || time === to) p.hold = true;
    else if (prev.bend) p.bend = prev.bend * (Math.min(next.time, to) - time) / (next.time - prev.time);
    out.push(p);
  }
  return out;
}

/** Split only where ownership can change. The last active clip wins, even when an older one resumes. */
export function joinCurves(clips) {
  const start = clips[0].startTime;
  const bounds = [...new Set(clips.flatMap(c => [c.startTime, end(c)]))].sort((a, b) => a - b);
  const points = [];
  for (let i = 1; i < bounds.length; i++) {
    const a = bounds[i - 1], b = bounds[i];
    const current = clips.findLast(c => c.startTime <= a && end(c) > a);
    if (!current) continue; // last point holds up to the next clip
    const from = (current.offset || 0) + (a - current.startTime);
    for (const p of slice(current.points, from, from + (b - a), a - start)) {
      if (points.at(-1)?.time === p.time && points.at(-1).value === p.value) points.pop();
      points.push(p);
    }
  }
  const last = bounds.at(-1);
  const value = laneAt({ clips }, last);
  if (points.at(-1)?.value !== value) points.push({ time: last - start, value });
  return points;
}
