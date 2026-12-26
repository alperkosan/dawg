/**
 * What the hand does to the curve of an automation clip. Coordinates come in as { time, value } of the curve;
 * every change is worked out from the points as they were when the gesture began.
 */
import { bendThrough, curveAt } from './songAutomation';
import { clamp } from '@/components/plugins/kit/units';

const EPS = 1e-6;

/** A new point on the way, which keeps its shape on both sides as well as one bend each can. */
export function insertPoint(points, { time, value }) {
  const at = points.findIndex((p) => p.time > time + EPS);
  const index = at < 0 ? points.length : at;
  const before = points[index - 1];
  const point = { time: Math.max(0, time), value: clamp(value, 0, 1), ...(before?.hold && { hold: true }) };
  return { points: [...points.slice(0, index), point, ...points.slice(index)], index };
}

/** A point moves between its neighbours; it can stand right above one, which makes a jump. */
export function dragPoint(points, index, { time, value }, last = Infinity) {
  const low = points[index - 1]?.time ?? 0;
  const high = points[index + 1]?.time ?? last;
  return points.map((p, i) => (i === index ? { ...p, time: clamp(time, low, Math.max(low, high)), value: clamp(value, 0, 1) } : p));
}

/** The last point cannot be taken away: a clip without a curve would do nothing and not say so. */
export const dropPoint = (points, index) => (points.length > 1 ? points.filter((_, i) => i !== index) : points);

const change = (points, index, more) => points.map((p, i) => (i === index ? { ...p, ...more } : p));

/** The middle of a way is taken to a height; the way bends to pass there. */
export function bendTo(points, index, value) {
  const from = points[index];
  const to = points[index + 1];
  const span = to.value - from.value;
  if (Math.abs(span) < 0.01) return points;
  return change(points, index, { bend: bendThrough((value - from.value) / span), hold: false });
}

export const straighten = (points, index) => change(points, index, { bend: 0, hold: false });
export const toggleHold = (points, index) => change(points, index, { hold: !points[index].hold });

/**
 * Where a curve lies on screen. @param area { x, y, width, height } of the clip's body
 * @param offset the part of the curve that is cut off at the left, in beats
 */
export function curveView(area, pixelsPerBeat, offset = 0) {
  const pad = Math.min(8, area.height * 0.14);
  const inner = Math.max(1, area.height - pad * 2);
  return {
    x: (time) => area.x + (time - offset) * pixelsPerBeat,
    y: (value) => area.y + pad + (1 - value) * inner,
    time: (x) => (x - area.x) / pixelsPerBeat + offset,
    value: (y) => clamp(1 - (y - area.y - pad) / inner, 0, 1),
  };
}

/** Whether the way after a point has room for its handle: long enough on screen, and not flat. */
export function hasHandle(points, index, view) {
  const [from, to] = [points[index], points[index + 1]];
  return Boolean(to) && view.x(to.time) - view.x(from.time) > 26 && Math.abs(to.value - from.value) > 0.01;
}

export function handleOf(points, index, view) {
  const time = (points[index].time + points[index + 1].time) / 2;
  const middle = points[index].hold ? (points[index].value + points[index + 1].value) / 2 : curveAt(points, time);
  return { x: view.x(time), y: view.y(middle) };
}

const POINT_REACH = 9;
const HANDLE_REACH = 7;
const LINE_REACH = 7;

/** What is under the pointer: { kind: 'point' | 'bend' | 'line', index } or null for the bare clip. */
export function curveHit(points, view, x, y, area) {
  if (x < area.x - POINT_REACH || x > area.x + area.width + POINT_REACH || y < area.y || y > area.y + area.height) return null;
  let best = null;
  let near = POINT_REACH;
  points.forEach((p, index) => {
    const distance = Math.hypot(view.x(p.time) - x, view.y(p.value) - y);
    if (distance <= near) { near = distance; best = { kind: 'point', index }; }
  });
  if (best) return best;
  for (let index = 0; index < points.length - 1; index++) {
    if (!hasHandle(points, index, view)) continue;
    const handle = handleOf(points, index, view);
    if (Math.hypot(handle.x - x, handle.y - y) <= HANDLE_REACH) return { kind: 'bend', index };
  }
  // Measured across the line, so that a steep one can be taken as well
  for (let dx = -LINE_REACH; dx <= LINE_REACH; dx += 1.75) {
    const height = view.y(curveAt(points, view.time(x + dx)));
    if (Math.hypot(dx, height - y) <= LINE_REACH) return { kind: 'line' };
  }
  return null;
}
