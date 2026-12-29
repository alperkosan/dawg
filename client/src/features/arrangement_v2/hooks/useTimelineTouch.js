import { useRef } from 'react';

function contact(touches, left) {
  const [a, b] = touches;
  if (!b) return { x: a.clientX - left, y: a.clientY, distance: 0 };
  return {
    x: (a.clientX + b.clientX) / 2 - left,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
  };
}

// Keep the beat between the fingers under their midpoint, including while they travel.
export function touchView(start, next, minZoom, maxZoom) {
  const zoomX = start.distance && next.distance
    ? Math.max(minZoom, Math.min(maxZoom, start.zoomX * next.distance / start.distance))
    : start.zoomX;
  return {
    zoomX,
    scrollX: Math.max(0, (start.scrollX + start.x) * zoomX / start.zoomX - next.x),
    scrollY: Math.max(0, start.scrollY + start.y - next.y)
  };
}

export function useTimelineTouch(viewport, eventHandlers, onScroll, minZoom, maxZoom) {
  const gesture = useRef(null);
  const begin = (event) => {
    const touches = event.targetTouches;
    const left = event.currentTarget.getBoundingClientRect().left;
    gesture.current = touches.length ? { ...viewport, ...contact(touches, left), left } : null;
  };
  const move = (event) => {
    const start = gesture.current;
    if (!start || !event.targetTouches.length) return;
    const next = contact(event.targetTouches, start.left);
    const { zoomX, scrollX, scrollY } = touchView(start, next, minZoom, maxZoom);
    onScroll();
    eventHandlers.onZoom(zoomX, start.zoomY);
    eventHandlers.updateViewport({ scrollX, scrollY });
  };
  return { onTouchStart: begin, onTouchMove: move, onTouchEnd: begin, onTouchCancel: () => { gesture.current = null; } };
}
