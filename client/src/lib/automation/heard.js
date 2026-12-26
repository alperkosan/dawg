/** Where the automation stands right now, for the dials that show it. */
import { useSyncExternalStore } from 'react';
import { targetId } from './songAutomation';

let values = new Map(); // target id -> value of the control
const listeners = new Map();

const EMPTY = new Map();

/** @param {Map|null} next what is heard now; null when the song stops */
export function showHeard(next) {
  const before = values;
  values = next || EMPTY;
  if (!before.size && !values.size) return;
  for (const [id, set] of listeners) if (before.get(id) !== values.get(id)) set.forEach((listener) => listener());
}

/** The value a control has at this moment: where the automation takes it, or else the value it was set to. */
export function useHeard(target, own) {
  const id = target ? targetId(target) : null;
  const heard = useSyncExternalStore(
    (listener) => {
      if (!id) return () => {};
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id).add(listener);
      return () => {
        const set = listeners.get(id);
        set?.delete(listener);
        if (!set?.size) listeners.delete(id);
      };
    },
    () => (id ? values.get(id) : undefined)
  );
  return heard === undefined ? own : heard;
}
