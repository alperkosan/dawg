import React, { useEffect, useRef, useState } from 'react';
import { clamp } from '../kit';

/**
 * Drag anywhere on a Screen to set one or two parameters. Put it inside <Screen>.
 * x, y: current position 0..1 (y grows upwards). Omit x for a vertical-only pad.
 * onMove({ x, y }); onNudge(dx, dy) for wheel and arrow keys (-1, 0 or 1).
 * tag: { left, top } in %, where the value label appears; dot: draw a grab point there.
 */
export function ScreenPad({ label, text, x, y, tag, dot, onMove, onNudge, onReset }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const nudge = useRef(onNudge);
  nudge.current = onNudge;
  const [active, setActive] = useState(false);

  useEffect(() => {
    const el = ref.current;
    const wheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY || e.deltaX;
      if (delta) nudge.current(e.shiftKey ? Math.sign(-delta) : 0, e.shiftKey ? 0 : Math.sign(-delta));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const end = () => { drag.current = null; setActive(false); };
  return (
    <div
      ref={ref} role="slider" tabIndex={0} aria-label={label} aria-valuetext={text} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(y * 100)} className="fp-pad"
      style={{ position: 'absolute', inset: 0, touchAction: 'none', outlineOffset: -3, cursor: x === undefined ? 'ns-resize' : 'move' }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { cx: e.clientX, cy: e.clientY, x: x ?? 0, y };
        setActive(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const r = e.currentTarget.getBoundingClientRect();
        const k = e.shiftKey ? 0.15 : 1;
        d.x = clamp(d.x + ((e.clientX - d.cx) / r.width) * k, 0, 1);
        d.y = clamp(d.y - ((e.clientY - d.cy) / r.height) * k, 0, 1);
        d.cx = e.clientX;
        d.cy = e.clientY;
        onMove({ x: d.x, y: d.y });
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        onNudge(...d);
      }}
    >
      <span
        className="fp-handle" data-active={active || undefined} data-flip={tag.top < 16 || undefined}
        style={{ left: `${tag.left}%`, top: `${tag.top}%`, pointerEvents: 'none', ...(!dot && { background: 'none', boxShadow: 'none' }) }}
      >
        <span className="fp-handle__tag" style={{ opacity: 1 }}>{label}<b>{text}</b></span>
      </span>
    </div>
  );
}
