import React, { useEffect, useRef } from 'react';
import { CURSORS, clearGlobalCursor, setGlobalCursor } from '@/lib/ui/cursorSystem';
import './ViewBar.css';

const PER_PIXEL = 0.015;

/**
 * Where the two bars of a timeline meet: down makes its rows lower, up higher, a double-click as they were.
 * The line in it stands as high as the rows are.
 */
export function ScaleCorner({ scale, min, max, onScale, title, className = '' }) {
  const drag = useRef(null);
  useEffect(() => () => { if (drag.current) clearGlobalCursor(); }, []);

  const press = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { at: e.clientY, scale };
    setGlobalCursor('resizeNS');
  };
  const move = (e) => {
    if (!drag.current) return;
    const next = drag.current.scale * Math.exp((drag.current.at - e.clientY) * PER_PIXEL);
    const held = Math.max(min, Math.min(max, next));
    // Past the lowest or the highest the way back begins at once
    if (held !== next) drag.current = { at: e.clientY, scale: held };
    onScale(held);
  };
  const release = () => {
    if (!drag.current) return;
    drag.current = null;
    clearGlobalCursor();
  };

  const height = Math.log(scale / min) / Math.log(max / min);
  return (
    <div
      className={`scale-corner ${className}`}
      style={{ cursor: CURSORS.resizeNS }}
      title={title}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => { e.stopPropagation(); onScale(1); }}
    >
      <span style={{ bottom: `${15 + Math.max(0, Math.min(1, height)) * 70}%` }} />
    </div>
  );
}
