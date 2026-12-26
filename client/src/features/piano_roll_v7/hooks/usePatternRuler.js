import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { draggedLoop, edgeScroller, isLoopKey, loopPart, takeLoop } from '@/lib/ui/loopGestures';

const KEYBOARD_WIDTH = 80;
const RULER_HEIGHT = 30;
const MIN_LOOP = 1; // steps
const GRIP = 7; // px around the edge of the loop

/**
 * The ruler of the piano roll. Click or drag moves the playhead (Shift: off the grid). With Ctrl or Alt a drag
 * sets the loop, or moves it when it starts inside; its edges can always be dragged. Double or right click on
 * the loop removes it. The arrangement's ruler works the same.
 *
 * @param snap grid in steps, 0 for none
 * @param onLoop while it changes; @param onLoopEnd when a change is complete, with the loop as it was before
 */
export function usePatternRuler({ containerRef, engine, snap, loop, onLoop, onLoopEnd, onSeek }) {
  const [drag, setDrag] = useState(null); // { hold } for a loop, {} for the playhead
  const [cursor, setCursor] = useState(null); // while the pointer is on the ruler
  const lastRef = useRef(null);

  const { viewport, dimensions } = engine;
  const rawStepAt = (e) =>
    (viewport.scrollX + e.clientX - containerRef.current.getBoundingClientRect().left - KEYBOARD_WIDTH) / dimensions.stepWidth;
  const stepAt = (e) => {
    const raw = rawStepAt(e);
    return Math.max(0, snap > 0 && !e.shiftKey ? Math.round(raw / snap) * snap : raw);
  };
  const partAt = (e) => loopPart(loop, rawStepAt(e), GRIP / dimensions.stepWidth);
  const seek = (e) => {
    const step = stepAt(e);
    if (step !== lastRef.current) onSeek(step);
    lastRef.current = step;
  };

  /** Whether the pointer is on the ruler; the corner above the keys belongs to nothing. */
  const isOnRuler = useCallback((e) => {
    const rect = containerRef.current.getBoundingClientRect();
    return e.clientY - rect.top <= RULER_HEIGHT;
  }, [containerRef]);
  const isOnCorner = (e) => e.clientX - containerRef.current.getBoundingClientRect().left < KEYBOARD_WIDTH;

  const press = (e) => {
    if (e.button !== 0 || isOnCorner(e)) return;
    lastRef.current = null;
    const hold = takeLoop(e, partAt(e), stepAt(e), loop);
    if (!hold) seek(e);
    setDrag(hold ? { hold, before: loop } : {});
  };

  const follow = (e) => {
    if (!drag?.hold) {
      seek(e);
      return;
    }
    const next = draggedLoop(drag.hold, stepAt(e), MIN_LOOP);
    if (next && (next.start !== loop?.start || next.end !== loop?.end)) onLoop(next);
  };

  const hover = (e) => {
    if (drag) return;
    if (!isOnRuler(e)) {
      setCursor(null);
      return;
    }
    const part = isOnCorner(e) ? null : partAt(e);
    if (isOnCorner(e)) setCursor(CURSORS.default);
    else if (part === 'start') setCursor(CURSORS.resizeW);
    else if (part === 'end') setCursor(CURSORS.resizeE);
    else setCursor(part === 'body' && isLoopKey(e) ? CURSORS.grab : CURSORS.pointer);
  };

  /** Double or right click */
  const act = (e) => {
    if (isOnCorner(e) || !partAt(e)) return;
    onLoop(null);
    onLoopEnd(loop);
  };

  const handlers = useRef({});
  const finish = () => {
    if (drag?.hold) onLoopEnd(drag.before);
    setDrag(null);
  };
  useLayoutEffect(() => { handlers.current = { follow, finish, engine }; });
  const isDragging = Boolean(drag);
  useEffect(() => {
    if (!isDragging) return;
    let last = null;
    const scroller = edgeScroller(
      () => {
        const { left, right } = containerRef.current.getBoundingClientRect();
        return { left: left + KEYBOARD_WIDTH, right };
      },
      (pixels) => {
        const { viewport: vp, eventHandlers } = handlers.current.engine;
        eventHandlers.updateViewport({ scrollX: Math.max(0, vp.scrollX + pixels), smooth: false });
        handlers.current.follow(last);
      }
    );
    // Captured: the canvas keeps the events of the ruler to itself
    const move = (e) => { last = e; handlers.current.follow(e); scroller.follow(e.clientX); };
    const end = () => handlers.current.finish();
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', end, true);
    window.addEventListener('touchend', end);
    window.addEventListener('blur', end);
    return () => {
      scroller.stop();
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', end, true);
      window.removeEventListener('touchend', end);
      window.removeEventListener('blur', end);
    };
  }, [isDragging, containerRef]);

  const part = drag?.hold?.part;
  const dragCursor = !drag ? null : !part ? CURSORS.pointer : part === 'move' ? CURSORS.grabbing : CURSORS.resizeCol;
  return { isOnRuler, press, hover, act, follow, isDragging, cursor: dragCursor || cursor };
}
