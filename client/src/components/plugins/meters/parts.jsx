import React, { useRef } from 'react';

/** Says what lies under the mouse. `read(x, y, w, h)` returns text, x and y in CSS pixels. */
export function Pointer({ read }) {
  const box = useRef(null), out = useRef(null);
  const move = (e) => {
    const r = box.current.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, text = read(x, y, r.width, r.height) || '';
    out.current.textContent = text; out.current.style.opacity = text ? 1 : 0;
    const right = x > r.width * 0.62; out.current.style.left = right ? 'auto' : `${x + 14}px`; out.current.style.right = right ? `${r.width - x + 14}px` : 'auto'; out.current.style.top = `${Math.max(4, Math.min(r.height - 26, y - 28))}px`;
  };
  return (
    <div ref={box} style={{ position: 'absolute', inset: 0, cursor: 'crosshair' }} onPointerMove={move} onPointerLeave={() => { out.current.style.opacity = 0; }}>
      <span ref={out} style={{ position: 'absolute', opacity: 0, padding: '3px 7px', borderRadius: 4, background: 'var(--bone)', color: '#16130F', fontSize: 12, fontWeight: 600, whiteSpace: 'pre', pointerEvents: 'none' }} />
    </div>
  );
}

/** A button on the plate. */
export const Press = ({ children, ...rest }) => <button type="button" style={{ height: 28, padding: '0 11px', borderRadius: 5, background: 'var(--soft)', fontWeight: 600, whiteSpace: 'nowrap' }} {...rest}>{children}</button>;
