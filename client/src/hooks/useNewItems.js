import { useCallback, useState } from 'react';

const KEY = 'dawg-tried-new';
const DAYS = 30;

const tried = () => {
  try { return JSON.parse(window.localStorage.getItem(KEY)) || []; } catch { return []; }
};

/**
 * What to call new in a list of sounds or effects: added in the last month and not tried yet.
 * An entry says when it came with `added: 'YYYY-MM-DD'`; the ones without a date are never new.
 */
export function useNewItems() {
  const [seen, setSeen] = useState(tried);
  const isNew = useCallback((key, added) => {
    const age = added ? Date.now() - Date.parse(added) : NaN;
    return age < DAYS * 864e5 && !seen.includes(key);
  }, [seen]);
  const markTried = useCallback((key) => {
    const now = tried(); // the other list may have written meanwhile
    if (now.includes(key)) return;
    const next = [...now, key];
    try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* it stays new */ }
    setSeen(next);
  }, []);
  return { isNew, markTried };
}
