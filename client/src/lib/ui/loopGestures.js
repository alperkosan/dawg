/**
 * Setting a loop on a ruler, the same in the arrangement and the piano roll. Times are in the ruler's own
 * unit; `at` is the place under the pointer, already on the grid.
 */

/** Which part of a loop lies under the pointer. `grip` is how near to an edge still counts, as a time. */
export function loopPart(loop, at, grip) {
  if (!loop) return null;
  const toStart = Math.abs(at - loop.start);
  const toEnd = Math.abs(at - loop.end);
  if (Math.min(toStart, toEnd) <= grip) return toStart < toEnd ? 'start' : 'end';
  return at > loop.start && at < loop.end ? 'body' : null;
}

/** Ctrl (as in FL Studio) or Alt: the hand is about the loop, not about the playhead. */
export const isLoopKey = (e) => e.ctrlKey || e.metaKey || e.altKey;

/**
 * What a press on the ruler takes hold of: an edge always, the loop itself or a new one with the loop key.
 * Null means the playhead.
 */
export function takeLoop(e, part, at, loop) {
  if (part === 'start' || part === 'end') return { part, from: at, loop };
  if (!isLoopKey(e)) return null;
  return part === 'body' ? { part: 'move', from: at, loop } : { part: 'new', from: at, loop: null };
}

/** The loop while it is dragged; null for a new one that has no length yet. */
export function draggedLoop({ part, from, loop }, at, min) {
  const place = Math.max(0, at);
  if (part === 'start') return { start: Math.min(place, loop.end - min), end: loop.end };
  if (part === 'end') return { start: loop.start, end: Math.max(place, loop.start + min) };
  if (part === 'move') {
    // Stops at the beginning instead of losing the gesture
    const shift = Math.max(-loop.start, at - from);
    return { start: loop.start + shift, end: loop.end + shift };
  }
  const start = Math.min(from, place);
  const end = Math.max(from, place);
  return end - start >= min ? { start, end } : null;
}

const EDGE_SPEED = 0.25;
const EDGE_MAX = 40;

/**
 * Scrolls while a drag is held past the left or right edge, the further the faster.
 * @param edges returns { left, right } on screen; @param scroll moves the view by pixels and repeats the drag
 */
export function edgeScroller(edges, scroll) {
  let x = null;
  let frame = 0;
  const run = () => {
    frame = 0;
    if (x === null) return;
    const { left, right } = edges();
    const past = x < left ? x - left : x > right ? x - right : 0;
    if (!past) return;
    scroll(Math.max(-EDGE_MAX, Math.min(EDGE_MAX, past * EDGE_SPEED)));
    frame = requestAnimationFrame(run);
  };
  return {
    follow: (clientX) => { x = clientX; frame ||= requestAnimationFrame(run); },
    stop: () => { x = null; cancelAnimationFrame(frame); frame = 0; },
  };
}
