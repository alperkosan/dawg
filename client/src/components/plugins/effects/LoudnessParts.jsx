/** Shared by Limiter and Clipper. */
import React, { useRef } from 'react';
import { useRenderer } from '@/services/CanvasRenderManager';

/** Large live figure. `read()` returns text and runs outside React. */
export function Figure({ label, read, hot, size = 40 }) {
  const ref = useRef(null);
  useRenderer(() => {
    const text = read();
    if (ref.current && ref.current.textContent !== text) ref.current.textContent = text;
  }, 6, 100, []);
  return (
    <div style={{ fontSize: 12, color: 'rgba(242, 239, 234, .6)', whiteSpace: 'nowrap' }}>
      <span ref={ref} style={{
        display: 'block', fontSize: size, fontWeight: 750, fontStretch: '112%', letterSpacing: '-.04em', lineHeight: 1,
        color: hot ? 'var(--hit)' : 'var(--bone)',
      }} />
      {label}
    </div>
  );
}

/** The black display split into a picture and a column of figures. */
export const SplitScreen = ({ children, figures, width }) => (
  <div className="fp-screen" style={{ display: 'flex' }}>
    {children}
    <div style={{
      flex: 'none', width, display: 'flex', flexDirection: 'column', justifyContent: 'space-evenly',
      paddingLeft: 18, borderLeft: '1px solid rgba(242, 239, 234, .14)',
    }}>{figures}</div>
  </div>
);
