import { useEffect, useRef } from 'react';
import { clearGlobalCursor } from '@/lib/ui/cursorSystem';

/**
 * While `panning` is set, the mouse is followed over the whole window: a hand that pulls the view leaves the panel.
 * @param {{current: boolean}} panning set by whoever starts it, cleared here once the button is up
 */
export function usePan(panning, onMove) {
  const move = useRef(onMove);
  move.current = onMove;
  useEffect(() => {
    const stop = () => {
      if (!panning.current) return;
      panning.current = false;
      clearGlobalCursor();
    };
    // The button may have come up where no window could tell
    const follow = (e) => { if (panning.current) (e.buttons ? move.current(e) : stop()); };
    window.addEventListener('mousemove', follow);
    window.addEventListener('mouseup', stop);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      window.removeEventListener('mousemove', follow);
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('blur', stop);
    };
  }, [panning]);
}
