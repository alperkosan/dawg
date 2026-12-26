import { useEffect, useId, useRef } from 'react';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';

/**
 * The arrangement takes undo and Delete before any window sees them, so claim them for keys pressed in here.
 * Below SYSTEM, so a plugin can still give Delete its own meaning.
 * onEscape() closes; it may return false to leave the key alone. onKey(e) sees every other key first and returns true when it took it.
 */
export function usePlateKeys(plate, p, { onEscape, onKey } = {}) {
  const latest = useRef();
  latest.current = { p, onEscape, onKey };
  const id = useId();
  useEffect(() => {
    ShortcutManager.registerContext(`Plugin_${id}`, SHORTCUT_PRIORITY.SYSTEM - 1, {
      onKeyDown: (e) => {
        if (!plate.current?.contains(e.target) || e.target.tagName === 'SELECT') return false;
        const now = latest.current;
        if (now.onKey?.(e)) return true;
        if (e.key === 'Delete' || e.key === 'Backspace') return true;
        if (e.key === 'Escape' && now.p.cancel?.()) return true;
        if (e.key === 'Escape') return now.onEscape?.() !== false;
        if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return false;
        e.preventDefault();
        now.p[e.shiftKey ? 'redo' : 'undo']();
        return true;
      }
    });
    return () => ShortcutManager.unregisterContext(`Plugin_${id}`);
  }, [id, plate]);
}
