import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { getPreviewManager } from '@/lib/audio/preview';
import { contact, surfaceTouches, touchView } from '@/lib/ui/touchViewport';

export function useRollTouch(surfaceRef, options) {
  const latest = useRef(options);
  latest.current = options;
  const [held, setHeld] = useState([]);
  const { instrumentId, visible } = options;

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !visible) return;
    const keys = new Map();
    let gesture = null;
    const pointer = t => ({
      clientX: t.clientX, clientY: t.clientY, currentTarget: surface, target: surface,
      button: 0, buttons: 1, stopPropagation() {}, preventDefault() {},
    });
    const keyAt = t => {
      const { engine, top } = latest.current;
      const y = t.clientY - surface.getBoundingClientRect().top - top;
      const pitch = 127 - Math.floor((y + engine.viewport.scrollY) / engine.dimensions.keyHeight);
      return y >= 0 && y < surface.getBoundingClientRect().height - top && pitch >= 0 && pitch <= 127 ? pitch : null;
    };
    function updateKeys(touches) {
      const next = new Map();
      for (const t of touches) if (keys.has(t.identifier)) next.set(t.identifier, keyAt(t));
      const prevPitches = new Set(keys.values());
      const pitches = new Set(next.values());
      prevPitches.delete(null);
      pitches.delete(null);
      for (const p of prevPitches) if (!pitches.has(p)) getPreviewManager()?.stopNote(p);
      for (const p of pitches) if (!prevPitches.has(p)) getPreviewManager()?.previewNote(p, 100, null);
      keys.clear();
      next.forEach((pitch, id) => keys.set(id, pitch));
      if (pitches.size !== prevPitches.size || [...pitches].some(p => !prevPitches.has(p))) setHeld([...pitches]);
    }
    function startView(touches, previous) {
      const { engine, left, top } = latest.current;
      const rect = surface.getBoundingClientRect();
      const x = rect.left + left, y = rect.top + top;
      gesture = { type: 'view', ...(previous || engine.viewport), ...contact(touches, x, y), left: x, top: y };
    }
    // Defer edits until the gesture is unambiguous. The first finger of a pinch must not paint a note.
    function beginEdit(g) {
      flushSync(() => latest.current.notes.handleMouseDown(g.origin));
      g.type = 'edit';
    }
    function finish(cancelled) {
      if (gesture?.type === 'pending' && !cancelled) beginEdit(gesture);
      if (gesture?.type === 'edit') latest.current.notes.handleMouseUp();
      gesture = null;
    }
    function handle(e) {
      if (e.cancelable) e.preventDefault();
      const { engine, pan, left, top, ruler } = latest.current;
      const touches = surfaceTouches(e, surface);
      const rect = surface.getBoundingClientRect();
      if (e.type === 'touchstart' && !gesture && instrumentId) {
        for (const t of e.changedTouches) {
          if (t.clientX - rect.left < left && t.clientY - rect.top >= top) keys.set(t.identifier, null);
        }
      }
      if (keys.size) updateKeys(touches);
      const grid = touches.filter(t => !keys.has(t.identifier));
      if (e.type === 'touchcancel') { finish(true); return; }
      if (!grid.length) { finish(false); return; }
      const t = grid[0];
      if (e.type !== 'touchmove') {
        if (grid.length >= 2 || gesture?.type === 'view') {
          const previous = gesture?.latest;
          finish(true);
          startView(grid, previous);
        } else if (!gesture && e.type === 'touchstart') {
          if (t.clientY - rect.top < top) {
            gesture = { type: 'ruler' };
            ruler.press(pointer(t));
          } else if (pan) startView(grid);
          else gesture = { type: 'pending', origin: pointer(t) };
        }
        return;
      }
      const g = gesture;
      if (!g) return;
      if (g.type === 'ruler') return ruler.follow(pointer(t));
      if (g.type === 'view') {
        const { limitsOf, updateViewport } = engine.eventHandlers;
        const x = limitsOf('x');
        g.latest = touchView(g, contact(grid, g.left, g.top), x.min, x.max, limitsOf('y'));
        updateViewport({ ...g.latest, smooth: false });
        return;
      }
      if (g.type === 'pending') {
        if (Math.hypot(t.clientX - g.origin.clientX, t.clientY - g.origin.clientY) < 5) return;
        beginEdit(g);
      }
      latest.current.notes.handleMouseMove(pointer(t));
    }
    const clear = () => { finish(true); if (keys.size) updateKeys([]); };
    const events = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
    events.forEach(type => surface.addEventListener(type, handle, { passive: false }));
    window.addEventListener('blur', clear);
    return () => {
      events.forEach(type => surface.removeEventListener(type, handle));
      window.removeEventListener('blur', clear);
      clear();
    };
  }, [instrumentId, surfaceRef, visible]);
  return held;
}
