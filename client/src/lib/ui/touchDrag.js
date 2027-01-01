/**
 * Fingers and pens on a control that is turned by dragging. The mouse keeps its own events; a browser sends those once more
 * after a tap, which a control must not take for a click of the mouse.
 *
 * The control says with `touch-action` which way the page may still be swiped. When the browser takes the finger for that,
 * it cancels, and the control goes back to where it was.
 */
let lastTouch = -Infinity;
const ECHO = 800; // ms

/** Is this mouse event the echo of a tap? */
export const isTouchEcho = () => performance.now() - lastTouch < ECHO;

/** Call it on pointerdown. Returns false for the mouse and for a second finger. */
export function followTouch(e, { move, end, cancel }) {
  if (e.pointerType === 'mouse' || e.isPrimary === false) return false;
  const { pointerId } = e;
  lastTouch = performance.now();
  const moved = (event) => { if (event.pointerId === pointerId) move(event); };
  const finish = (event) => {
    if (event.pointerId !== pointerId) return;
    lastTouch = performance.now();
    window.removeEventListener('pointermove', moved);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    if (event.type === 'pointercancel') cancel(event); else end(event);
  };
  window.addEventListener('pointermove', moved);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  return true;
}

/** How many steps a key turns a slider that has the focus, or where it jumps: { by } | { to: 'min' | 'max' } | null. */
export function sliderKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 6, PageDown: -6 }[e.key];
  if (by) return { by };
  return { Home: { to: 'min' }, End: { to: 'max' } }[e.key] || null;
}
