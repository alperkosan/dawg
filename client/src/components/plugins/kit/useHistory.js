import { useCallback, useEffect, useRef, useState } from 'react';

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Undo, redo and A/B for one window. `v` is all of its values, `set` puts a whole set of values back. */
export function useHistory(v, set) {
  const latest = useRef(v);
  latest.current = v;

  // Undo: every settled change (knob, handle or preset) becomes one step
  const history = useRef({ undo: [], redo: [], settled: v });
  const [, bump] = useState(0);
  // A worker can finish two distinct gestures inside the normal knob debounce.
  const checkpoint = useCallback((next) => {
    const h = history.current;
    if (same(h.settled, next)) return;
    h.undo.push(h.settled);
    if (h.undo.length > 60) h.undo.shift();
    h.redo = [];
    h.settled = next;
    bump((n) => n + 1);
  }, []);
  useEffect(() => {
    const h = history.current;
    if (same(h.settled, v)) return undefined;
    const timer = setTimeout(() => checkpoint(v), 350);
    return () => clearTimeout(timer);
  }, [v, checkpoint]);
  const step = useCallback((from, to) => {
    const h = history.current;
    // A change that has not settled yet counts as the newest step
    if (from === 'undo' && !same(h.settled, latest.current)) {
      h.undo.push(h.settled);
      h.settled = latest.current;
    }
    if (!h[from].length) return;
    h[to].push(h.settled);
    h.settled = h[from].pop();
    set(h.settled);
    bump((n) => n + 1);
  }, [set]);

  // A/B
  const slots = useRef({ A: null, B: null });
  const [slot, setSlot] = useState('A');
  const compare = useCallback((next) => {
    if (next === slot) return;
    slots.current[slot] = latest.current;
    if (slots.current[next]) set(slots.current[next]);
    setSlot(next);
  }, [slot, set]);
  const copySlot = useCallback(() => {
    slots.current[slot === 'A' ? 'B' : 'A'] = latest.current;
  }, [slot]);

  return {
    checkpoint,
    undo: () => step('undo', 'redo'),
    redo: () => step('redo', 'undo'),
    canUndo: history.current.undo.length > 0,
    canRedo: history.current.redo.length > 0,
    slot, compare, copySlot,
  };
}
