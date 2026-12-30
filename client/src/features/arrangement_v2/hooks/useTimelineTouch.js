import { useRef } from 'react';
import { contact, surfaceTouches, touchView } from '@/lib/ui/touchViewport';
export { touchView } from '@/lib/ui/touchViewport';

export function useTimelineTouch(viewport, eventHandlers, onScroll, minZoom, maxZoom) {
  const gesture = useRef(null);
  const begin = (event) => {
    const touches = surfaceTouches(event, event.currentTarget);
    const left = event.currentTarget.getBoundingClientRect().left;
    const view = gesture.current?.latest || viewport;
    gesture.current = touches.length ? { ...view, ...contact(touches, left), left } : null;
  };
  const move = (event) => {
    const start = gesture.current;
    const touches = surfaceTouches(event, event.currentTarget);
    if (!start || !touches.length) return;
    const next = contact(touches, start.left);
    const view = touchView(start, next, minZoom, maxZoom);
    start.latest = { ...view, zoomY: start.zoomY };
    onScroll();
    eventHandlers.onZoom(view.zoomX, start.zoomY);
    eventHandlers.updateViewport(view);
  };
  return { onTouchStart: begin, onTouchMove: move, onTouchEnd: begin, onTouchCancel: () => { gesture.current = null; } };
}
