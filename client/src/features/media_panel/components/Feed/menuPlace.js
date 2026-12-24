const GAP = 6;
const EDGE = 8;

/** Top of a menu: below its button, above it where there is no room, always inside the window. */
export function menuPlace(button, menuHeight, viewHeight) {
  const lowest = viewHeight - menuHeight - EDGE;
  const below = button.bottom + GAP;
  if (below <= lowest) return below;
  const above = button.top - GAP - menuHeight;
  return above >= EDGE ? above : Math.max(EDGE, lowest);
}
