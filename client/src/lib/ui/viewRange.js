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

/** The smallest frame, in pixels: it can still be held, however little is on screen */
export const FRAME_LEAST = 18;

/**
 * The least of a timeline that is shown at once. It is where the frame gets to its smallest size and where the zoom
 * ends: one limit, so neither goes on when the other has stopped. At `closest` zoom or, where little content makes
 * the frame small later than that, when it is small.
 * @param {number} visible pixels on screen, which is also how long the bar beside it is
 */
export const leastShown = (total, visible, closest) => Math.min(visible / closest, (total * FRAME_LEAST) / Math.max(1, visible));

/** Pixels on the bar for one of the content; with `least` on screen the frame has its smallest size, with all of it the whole bar */
export const pixelsPer = (total, length, least = 0) => Math.max(1, length - FRAME_LEAST) / Math.max(1, total - least);

/** The frame on a bar `length` pixels long. A view beyond the end of the bar rests against it. */
export function frameOf({ from, to }, total, length, least = 0) {
  const per = pixelsPer(total, length, least);
  const start = Math.max(0, Math.min(length - FRAME_LEAST, from * per));
  const end = Math.min(length, (Math.min(to, total) - least) * per + FRAME_LEAST);
  return { start, end: Math.max(start + FRAME_LEAST, end) };
}

/** The place of the content's start on the bar: what is in the middle of the screen lies under the middle of the frame */
export const mapStart = (total, length, least = 0) => (FRAME_LEAST - least * pixelsPer(total, length, least)) / 2;

/** Over so many pixels a view from beyond the end of the bar comes back under the hand, instead of jumping there */
const RETURN = 40;

/**
 * The view after the hand has gone `by` pixels since it took hold of the frame (null), or of one of its ends.
 * The frame can be moved out of the bar until its smallest size is left; an end can only be pulled along the bar.
 * @param {{total: number, length: number, least?: number, inside?: boolean}} bar inside: the whole frame stays on
 *   the bar, for one that only scrolls
 */
export function pullRange({ from, to }, edge, by, { total, length, least = 0, inside = false }) {
  const per = pixelsPer(total, length, least);
  const go = by / per;
  const back = (place, last) => (place <= last ? place + go : last + go + (place - last) * Math.exp(Math.min(0, by) / RETURN));

  if (edge === 'start') return { from: Math.max(0, Math.min(to - least, back(from, total - least))), to };
  if (edge === 'end') {
    if (to <= total) return { from, to: Math.max(from + least, Math.min(total, to + go)) };
    // Only a sliver of the view is left on the bar: it is as long as the hand has room
    const room = (total - least - from) * per;
    if (room < RETURN) return { from, to: from + Math.max(least, (to - from) * Math.max(0, Math.min(1, 1 + by / RETURN))) };
    return { from, to: Math.max(from + least, Math.min(to, back(to, total))) };
  }
  const last = inside ? total - (to - from) : Math.max(from, total - least);
  const start = Math.max(0, Math.min(last, back(from, total - least)));
  return { from: start, to: start + to - from };
}
