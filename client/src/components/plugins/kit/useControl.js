/** How a control behaves, whatever it looks like: Dial, Fader and the knobs a plugin draws by itself. */
import { useEffect, useRef, useState } from 'react';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { clamp, fromPos, toPos } from './units';

/**
 * What the song can do with a control. `automate` comes from `bind` and says which one it is; without it nothing happens.
 * A right-click offers an automation clip, and while the song moves the control it shows where it stands.
 */
export function useAutomation(automate, control, value) {
  const target = automate ? targetOf(automate, control) : null;
  const heard = useHeard(target, value);
  return { heard, onContextMenu: target ? (e) => openAutomationMenu(e, target, value) : undefined };
}

/** Shared drag / wheel / keyboard / double-click behaviour for Dial and Fader. */
export function useValueDrag({ value, min, max, curve, step, defaultValue, onChange, horizontal, travel = 200, disabled }) {
  const ref = useRef(null);
  const state = useRef({});
  state.current = { ...state.current, value, onChange, disabled };
  const [active, setActive] = useState(false);

  const emit = (pos) => {
    let next = fromPos(pos, min, max, curve);
    if (step) next = clamp(Math.round(next / step) * step, min, max);
    if (next !== state.current.value) state.current.onChange?.(next);
  };
  const pos = () => toPos(state.current.value ?? min, min, max, curve);
  const nudge = (dir, fine) => {
    if (step) {
      const next = clamp((state.current.value ?? min) + dir * step, min, max);
      if (next !== state.current.value) state.current.onChange?.(next);
    } else emit(pos() + dir * (fine ? 0.002 : 0.01));
  };
  const nudgeRef = useRef(nudge);
  nudgeRef.current = nudge;

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const wheel = (e) => {
      if (state.current.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY || e.deltaX;
      if (delta) nudgeRef.current(delta < 0 ? 1 : -1, e.shiftKey);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  return {
    ref, active,
    handlers: disabled ? {} : {
      onPointerDown: (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        state.current.drag = { x: e.clientX, y: e.clientY, pos: pos() };
        setActive(true);
      },
      onPointerMove: (e) => {
        const d = state.current.drag;
        if (!d) return;
        const moved = horizontal ? e.clientX - d.x : d.y - e.clientY;
        d.x = e.clientX;
        d.y = e.clientY;
        d.pos = clamp(d.pos + (moved / travel) * (e.shiftKey ? 0.12 : 1), 0, 1);
        emit(d.pos);
      },
      onPointerUp: () => { state.current.drag = null; setActive(false); },
      onPointerCancel: () => { state.current.drag = null; setActive(false); },
      onDoubleClick: () => defaultValue !== undefined && state.current.onChange?.(defaultValue),
      onKeyDown: (e) => {
        const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
        if (dir) { e.preventDefault(); e.stopPropagation(); nudge(dir, e.shiftKey); }
      },
    },
  };
}
