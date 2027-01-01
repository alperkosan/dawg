import { useEffect } from 'react';
import { wheelTurn } from '@/lib/ui/viewMotion';

const HOLD = 700; // ms
const NOTCH = 40; // a mouse sends more at once, a trackpad little by little
const STILL = 6; // px

/**
 * Shift + wheel over the name of a channel moves it. The row leaves the pointer with the first notch, so it stays in the hand
 * until the wheel rests or the pointer goes elsewhere; else the next notch would move the channel that took its place.
 */
export function useRowWheel(listRef, move, active) {
  useEffect(() => {
    const list = listRef.current;
    if (!list || !active) return undefined;
    let held = null;
    const onWheel = (e) => {
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      const now = performance.now();
      if (!held || now - held.at > HOLD || Math.hypot(e.clientX - held.x, e.clientY - held.y) > STILL) {
        const id = e.target.closest?.('.instrument-row__plate')?.closest('[data-instrument-id]')?.dataset.instrumentId;
        held = id ? { id, x: e.clientX, y: e.clientY, turn: 0 } : null;
      }
      if (!held) return;
      e.preventDefault();
      e.stopPropagation(); // sideways the wheel would move the grid
      held.at = now;
      held.turn += wheelTurn(e) * (e.deltaMode ? NOTCH : 1);
      if (Math.abs(held.turn) < NOTCH) return;
      move(held.id, Math.sign(held.turn));
      held.turn = 0;
    };
    list.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => list.removeEventListener('wheel', onWheel, { capture: true });
  }, [listRef, move, active]);
}
