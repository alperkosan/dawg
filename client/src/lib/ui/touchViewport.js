// Track contacts on the whole editing surface, even when fingers land on different canvas layers.
export function surfaceTouches(event, surface) {
  return Array.from(event.touches).filter(t => surface.contains(t.target));
}

export function contact(touches, left, top = 0) {
  const [a, b] = touches;
  if (!b) return { x: a.clientX - left, y: a.clientY - top, distance: 0 };
  return {
    x: (a.clientX + b.clientX) / 2 - left,
    y: (a.clientY + b.clientY) / 2 - top,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  };
}

// Compute from the initial view, not from the previous render or the last move event.
export function touchView(start, next, minZoom, maxZoom, vertical = null) {
  const ratio = start.distance && next.distance ? next.distance / start.distance : 1;
  const zoomX = ratio === 1 ? start.zoomX : Math.max(minZoom, Math.min(maxZoom, start.zoomX * ratio));
  const zoomY = vertical && ratio !== 1
    ? Math.max(vertical.min, Math.min(vertical.max, start.zoomY * ratio)) : start.zoomY;
  return {
    zoomX,
    ...(vertical && { zoomY }),
    scrollX: Math.max(0, (start.scrollX + start.x) * zoomX / start.zoomX - next.x),
    scrollY: Math.max(0, (start.scrollY + start.y) * (vertical ? zoomY / start.zoomY : 1) - next.y),
  };
}
