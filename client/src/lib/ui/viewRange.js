/**
 * What a timeline shows of its content, and the bar beside it that moves it: `{ from, to }` in pixels at zoom 1.
 * The bar has one scale from the first moment of a gesture to the last. Whatever is under the hand stays there.
 */

export const visibleRange = (scroll, zoom, visible) => ({ from: scroll / zoom, to: (scroll + visible) / zoom });

/** How wide the bar at the right is: the timeline ends where it begins */
export const BAR_WIDTH = 18;

/** What a bar shows behind the last clip (in beats) and the last note (in steps): 16 bars and 4 */
export const SONG_ROOM = 64;
export const PATTERN_ROOM = 64;

/** How much of an endless timeline the bar stands for: all there is, with room to go on */
export const roomFor = (end, room, least) => Math.max(least, Math.ceil(end) + room);

/** The bar and the zoom ask here, so that zoomed out as far as it goes the frame fills the bar exactly */
export const songSpan = (endBeat) => roomFor(endBeat, SONG_ROOM, 128);
export const patternSpan = (endStep) => roomFor(Math.ceil(endStep / 16) * 16, PATTERN_ROOM, 128);

/** The frame is this much longer than what it stands for, so that it can be held however little is on screen */
export const FRAME_LEAST = 18;

export const pixelsPer = (total, length) => Math.max(1, length - FRAME_LEAST) / Math.max(1, total);

/** The frame on a bar `length` pixels long. A view beyond the end of the bar rests against it. */
export function frameOf({ from, to }, total, length) {
  const per = pixelsPer(total, length);
  const start = Math.min(from, total) * per;
  return { start, end: Math.max(start, Math.min(to, total) * per) + FRAME_LEAST };
}

/** Over so many pixels a view from beyond the end of the bar comes back under the hand, instead of jumping there */
const RETURN = 40;

/**
 * The view after the hand has gone `by` pixels since it took hold of the frame (null), or of one of its ends.
 * The frame can be moved out of the bar until its start is at the end; an end can only be pulled along the bar.
 * @param {boolean} [inside] the whole frame stays on the bar: for one that only scrolls
 */
export function pullRange({ from, to }, edge, by, total, length, inside = false) {
  const per = pixelsPer(total, length);
  const go = by / per;
  const back = (place) => (place <= total ? place + go : total + go + (place - total) * Math.exp(Math.min(0, by) / RETURN));

  if (edge === 'start') return { from: Math.max(0, Math.min(to, back(from))), to };
  if (edge === 'end') {
    const last = Math.max(total, to);
    if (to <= total) return { from, to: Math.max(from, Math.min(last, to + go)) };
    // Only a sliver of the view is left on the bar: it is as long as the hand has room
    const room = (total - from) * per;
    if (room < RETURN) return { from, to: from + (to - from) * Math.max(0, Math.min(1, 1 + by / RETURN)) };
    return { from, to: Math.max(from, Math.min(last, back(to))) };
  }
  const last = inside ? total - (to - from) : Math.max(from, total);
  const start = Math.max(0, Math.min(last, back(from)));
  return { from: start, to: start + to - from };
}
