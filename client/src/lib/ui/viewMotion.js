/**
 * Zooming and scrolling as every timeline does it: the same wheel notch, the same keys, the same easing.
 * A view is `{ scrollX, scrollY, zoomX, zoomY }` with a `target…` twin for each; content grows with its zoom.
 */

const EASE = 0.32; // share of the way still to go, per frame
const AXES = {
  x: { zoom: 'zoomX', scroll: 'scrollX', targetZoom: 'targetZoomX', targetScroll: 'targetScrollX' },
  y: { zoom: 'zoomY', scroll: 'scrollY', targetZoom: 'targetZoomY', targetScroll: 'targetScrollY' }
};
const clamp = (value, min, max) => Math.max(min, Math.min(Math.max(min, max), value));

/** One notch in and one out lead back to where they began */
export const wheelZoom = ({ deltaX, deltaY }) => Math.exp(-clamp(deltaY || deltaX, -180, 180) * 0.0022);

/** Ctrl + wheel zooms the time, with Shift or Alt the height */
export const wheelAxis = (e) => (e.shiftKey || e.altKey ? 'y' : 'x');

/**
 * Starts towards a zoom; what lies under `at` (pixels from the edge of the content's window) stays there.
 * @param {{min: number, max: number, size: number, visible: number}} limits `size` of all content at zoom 1
 */
export function zoomTo(view, axis, zoom, at, { min, max, size, visible }) {
  const a = AXES[axis];
  const next = clamp(zoom, min, max);
  const point = (view[a.scroll] + at) / view[a.zoom];
  view[a.targetZoom] = next;
  view[a.targetScroll] = clamp(point * next - at, 0, size * next - visible);
  view.held = { ...view.held, [axis]: { point, at } };
}

/** Moves on by one frame. @returns {boolean} whether there is anything new to draw */
export function moveView(view) {
  let moved = false;
  for (const [axis, a] of Object.entries(AXES)) {
    const before = view[a.zoom];
    const scrolled = view[a.scroll];
    const ratio = view[a.targetZoom] / before;
    // In equal ratios, as the eye reads sizes
    view[a.zoom] = Math.abs(ratio - 1) > 0.003 ? before * ratio ** EASE : view[a.targetZoom];
    const held = view.held?.[axis];
    if (held && view[a.zoom] !== view[a.targetZoom]) {
      view[a.scroll] = Math.max(0, held.point * view[a.zoom] - held.at);
    } else {
      const left = view[a.targetScroll] - scrolled;
      view[a.scroll] = held || Math.abs(left) <= 0.5 ? view[a.targetScroll] : scrolled + left * EASE;
      if (held) delete view.held[axis];
    }
    if (view[a.zoom] !== before || view[a.scroll] !== scrolled) moved = true;
  }
  return moved;
}

/** Ends a running zoom at once, for whoever sets the scroll position themselves */
export function settleZoom(view) {
  view.zoomX = view.targetZoomX;
  view.zoomY = view.targetZoomY;
  delete view.held;
}

/** The fingers on a trackpad send a smooth stream already; only the coarse notches of a wheel need easing */
export const isTrackpad = (e) => e.deltaMode === 0 && e.wheelDeltaX === -3 * e.deltaX && e.wheelDeltaY === -3 * e.deltaY;
