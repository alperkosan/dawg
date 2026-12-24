/**
 * What the hand does to the points of a lane. Every gesture is worked out from the points
 * as they were when it began, so a point dragged over others does not swallow them.
 * Points are { time, value }, sorted by time.
 */
import { NEUTRAL, valueOf } from './automationValues.js';

const EPS = 1e-6;
const clean = ({ time, value }) => ({ time: Math.max(0, time), value });

/** @returns {{ points, index }} `index` is where the new point is */
export function putPoint(points, at) {
  const point = clean(at);
  const next = [...points.filter((p) => Math.abs(p.time - point.time) > EPS), point].sort((a, b) => a.time - b.time);
  return { points: next, index: next.indexOf(point) };
}

export const removePoint = (points, index) => points.filter((_, i) => i !== index);

export const movePoint = (points, index, at) => putPoint(removePoint(points, index), at);

export const erase = (points, from, to) => points.filter((p) => p.time < Math.min(from, to) || p.time > Math.max(from, to));

/**
 * A freehand line. The mouse reports only now and then, so the way between is filled in.
 * @param {Array} path where the hand has been, in order
 * @param {number} grid distance between two points, in steps
 */
export function drawStroke(points, path, grid) {
  const drawn = new Map(); // grid position -> value; a later pass overwrites
  const slot = (time) => Math.round(Math.max(0, time) / grid);
  path.forEach((to, i) => {
    const from = path[i - 1];
    const end = slot(to.time);
    const start = from ? slot(from.time) : end;
    const way = Math.sign(end - start);
    for (let s = start + way; way && s !== end; s += way) {
      drawn.set(s, from.value + ((to.value - from.value) * (s - start)) / (end - start));
    }
    drawn.set(end, to.value);
  });
  if (!drawn.size) return points;
  const line = [...drawn].sort(([a], [b]) => a - b).map(([s, value]) => ({ time: s * grid, value }));
  return [...erase(points, line[0].time - EPS, line.at(-1).time + EPS), ...line].sort((a, b) => a.time - b.time);
}

/** The value as a musician reads it. */
export function readout(ccNumber, value) {
  const out = valueOf(ccNumber, value) || NEUTRAL;
  switch (ccNumber) {
    case 10: {
      const side = Math.round(Math.abs(out.pan) * 100);
      return side ? `${out.pan < 0 ? 'L' : 'R'}${side}` : 'C';
    }
    case 'pitchBend': return `${out.bend > 0 ? '+' : ''}${(out.bend / 100).toFixed(2)} st`;
    case 74: return out.cutoff >= 1000 ? `${(out.cutoff / 1000).toFixed(1)} kHz` : `${Math.round(out.cutoff)} Hz`;
    default: return `${Math.round((value / 127) * 100)}%`;
  }
}
