import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Button with a sheet under it. Closes on Escape, on a click elsewhere, or when `children` calls close(). */
export default function HeaderMenu({ className = '', label, button, align = 'left', width = 290, disabled, onOpen, children }) {
  const [isOpen, setIsOpen] = useState(false);
  const root = useRef(null);
  const [place, setPlace] = useState(null);
  const close = () => setIsOpen(false);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const position = () => {
      const box = root.current.getBoundingClientRect();
      const size = Math.min(width, window.innerWidth - 16);
      const left = align === 'right' ? box.right - size : box.left;
      const top = box.bottom + 7;
      setPlace({ top, left: Math.max(8, Math.min(left, window.innerWidth - size - 8)),
        width: size, maxHeight: Math.max(80, window.innerHeight - top - 8), overflowY: 'auto' });
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [isOpen, align, width]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointer = (e) => !root.current?.contains(e.target) && close();
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // the window below must not close as well
      close();
      root.current?.querySelector('button')?.focus();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [isOpen]);

  return (
    <div className="header-menu" ref={root}>
      <button type="button" className={className} title={label} aria-label={label} aria-expanded={isOpen}
        disabled={disabled} onClick={() => { if (!isOpen) onOpen?.(); setIsOpen(!isOpen); }}>
        {typeof button === 'function' ? button(isOpen) : button}
      </button>
      {isOpen && <div className="header-menu__sheet" style={place || { visibility: 'hidden' }}>{children(close)}</div>}
    </div>
  );
}
