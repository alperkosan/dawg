import { useSyncExternalStore } from 'react';

function screenQuery(query) {
  const media = globalThis.matchMedia?.(query);
  const matches = () => media?.matches ?? false;
  const subscribe = (notify) => {
    media?.addEventListener?.('change', notify);
    return () => media?.removeEventListener?.('change', notify);
  };
  return { matches, subscribe };
}

// Keep the same workspace when a phone is turned on its side.
const compact = screenQuery('(max-width: 900px), (max-width: 1024px) and (max-height: 500px)');
const short = screenQuery('(max-height: 500px)');
export const isCompactStudio = compact.matches;
export const useCompactStudio = () => useSyncExternalStore(compact.subscribe, compact.matches);
export const useShortScreen = () => useSyncExternalStore(short.subscribe, short.matches);
