/**
 * Zooming and scrolling as every timeline does it: the same wheel notch, the same keys, the same easing.
 * A view is `{ scrollX, scrollY, zoomX, zoomY }` with a `target…` twin for each; content grows with its zoom.
 */

const GLIDE = 30; // ms in which about two thirds of the way are made, on a slow screen as on a fast one
const AXES = {
  x: { zoom: 'zoomX', scroll: 'scrollX', targetZoom: 'targetZoomX', targetScroll: 'targetScrollX' },
  y: { zoom: 'zoomY', scroll: 'scrollY', targetZoom: 'targetZoomY', targetScroll: 'targetScrollY' }
};
const clamp = (value, min, max) => Math.max(min, Math.min(Math.max(min, max), value));

/** How far the wheel was turned: with Shift held the browser reports it as sideways */
export const wheelTurn = ({ deltaX = 0, deltaY = 0 }) => deltaY || deltaX;

/** One notch in and one out lead back to where they began */
export const wheelZoom = (e) => Math.exp(-clamp(wheelTurn(e), -180, 180) * 0.0022);

/** Ctrl + wheel zooms the time, with Shift or Alt the height */
export const wheelAxis = (e) => (e.shiftKey || e.altKey ? 'y' : 'x');

/**
 * Starts towards a zoom; what lies under `at` (pixels from the edge of the content's window) stays there, unless
 * that would show what is before the start, or more of what is behind `all` than is on screen already.
 * @param {{min: number, max: number, size: number, visible: number, all?: number}} limits `size` of all content
 *   at zoom 1, `all` where it ends for the bar (zoomOutTo)
 */
export function zoomTo(view, axis, zoom, at, { min, max, size, visible, all = size }) {
  const a = AXES[axis];
  // The bar can show more than the wheel would: from there it goes on, it does not jump back
  const next = clamp(zoom, Math.min(min, view[a.zoom]), max);
  const point = (view[a.scroll] + at) / view[a.zoom];
  const last = Math.min(size, Math.max(all, (view[a.scroll] + visible) / view[a.zoom]));
  const from = clamp(point - at / next, 0, last - visible / next);
  view[a.targetZoom] = next;
  view[a.targetScroll] = from * next;
  view.held = { ...view.held, [axis]: { range: { from, to: from + visible / next }, visible } };
}

/**
 * The limits of a view that goes back until all of `all` (at zoom 1) is seen, and no further: beyond that the bar
 * beside it could not tell any more what is on screen.
 */
export const zoomOutTo = (all, limits) => ({ ...limits, all, min: Math.min(limits.max, limits.visible / Math.max(1, all)) });

/** Moves on by one frame. @returns {boolean} whether there is anything new to draw */
export function moveView(view, elapsed = 1000 / 60) {
  const ease = 1 - Math.exp(-Math.min(20, Math.max(1, elapsed)) / GLIDE);
  let moved = false;
  for (const [axis, a] of Object.entries(AXES)) {
    const before = view[a.zoom];
    const scrolled = view[a.scroll];
    const held = view.held?.[axis];
    if (held) {
      if (glide(view, axis, held, ease)) moved = true;
      continue;
    }
    const ratio = view[a.targetZoom] / before;
    // In equal ratios, as the eye reads sizes
    view[a.zoom] = Math.abs(ratio - 1) > 0.003 ? before * ratio ** ease : view[a.targetZoom];
    const left = view[a.targetScroll] - scrolled;
    view[a.scroll] = Math.abs(left) <= 0.5 ? view[a.targetScroll] : scrolled + left * ease;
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

/**
 * Glides to what lies between `from` and `to` (pixels at zoom 1). Both ends go there each by itself, so the one
 * that is not pulled stands still in every frame.
 * @param {'start'|'end'|null} edge the end being pulled; null moves on without zooming
 * @param {{min: number, max: number, size: number, visible: number}} limits as in `zoomTo`
 * @returns {{from: number, to: number}} where it can really go
 */
export function showRange(view, axis, { from, to }, edge, { min, max, size, visible }) {
  const a = AXES[axis];
  // Who is far out may see everything up to there
  const low = Math.min(min, visible / Math.max(1, to), view[a.zoom]);
  const zoom = edge ? clamp(visible / Math.max(1e-6, to - from), low, max) : view[a.targetZoom];
  const start = clamp(edge === 'start' ? to - visible / zoom : from, 0, size - visible / zoom);
  const range = { from: start, to: start + visible / zoom };
  view[a.targetZoom] = zoom;
  view[a.targetScroll] = start * zoom;
  view.held = { ...view.held, [axis]: { range, visible } };
  return range;
}

function glide(view, axis, { range, visible }, ease) {
  const a = AXES[axis];
  const [zoom, scroll] = [view[a.zoom], view[a.scroll]];
  const from = scroll / zoom;
  const to = (scroll + visible) / zoom;
  // The size goes in equal ratios, as the eye reads it; both ends keep to the way that takes them there together
  const size = to - from;
  const wanted = range.to - range.from;
  const grown = size * (wanted / size) ** ease - size;
  const share = Math.abs(wanted / size - 1) < 1e-3 ? ease : grown / (wanted - size);
  const next = { from: from + (range.from - from) * share, to: to + (range.to - to) * share };
  const left = Math.max(Math.abs(range.from - next.from), Math.abs(range.to - next.to));
  if (left * Math.max(zoom, view[a.targetZoom]) < 0.4) {
    view[a.zoom] = view[a.targetZoom];
    view[a.scroll] = view[a.targetScroll];
    delete view.held[axis];
  } else {
    // Without a zoom the size stays exactly as it is
    view[a.zoom] = zoom === view[a.targetZoom] ? zoom : visible / (next.to - next.from);
    view[a.scroll] = next.from * view[a.zoom];
  }
  return view[a.zoom] !== zoom || view[a.scroll] !== scroll;
}
