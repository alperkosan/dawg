import React, { useState, useEffect, useRef } from 'react';
import { Rnd } from 'react-rnd';
import { BrandIcon } from '@/components/icons/BrandIcons';
import WindowControls from './WindowControls';
import { WindowFrameContext } from './WindowFrameContext';

// Mostly outside the window, so that they do not cover the scrollbars at its edges
const OUT = 6;
const EDGE = 9;
const CORNER = 16;
const across = { height: EDGE, cursor: 'ns-resize' };
const upright = { width: EDGE, cursor: 'ew-resize' };
const corner = { width: CORNER, height: CORNER };
const HANDLES = {
  top: { ...across, top: -OUT }, bottom: { ...across, bottom: -OUT },
  left: { ...upright, left: -OUT }, right: { ...upright, right: -OUT },
  topLeft: { ...corner, top: -OUT, left: -OUT }, topRight: { ...corner, top: -OUT, right: -OUT },
  bottomLeft: { ...corner, bottom: -OUT, left: -OUT }, bottomRight: { ...corner, bottom: -OUT, right: -OUT }
};

function DraggableWindow({
  id, title, icon, children, position, size, onPositionChange, onSizeChange,
  minSize = { width: 200, height: 150 },
  zIndex = 'auto', onFocus, onClose, onMinimize, onMaximize, isMaximized, isActive,
  onContextMenu,
  frameless = false // content draws its own title bar (class "fp-drag") and window buttons
}) {
  const [isAnimatingOut, setIsAnimatingOut] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const headerRef = useRef(null);
  const [headerHeight, setHeaderHeight] = useState(38); // Varsayılan bir yükseklik

  useEffect(() => {
    // Bileşen ilk render olduğunda animasyonlu giriş için
    const timer = setTimeout(() => setIsMounted(true), 10);
    // Header'ın gerçek yüksekliğini ölç
    if (headerRef.current) {
      setHeaderHeight(headerRef.current.offsetHeight);
    }
    return () => clearTimeout(timer);
  }, []);

  const handleClose = () => {
    setIsAnimatingOut(true);
    setTimeout(onClose, 150); // Animasyonun bitmesini bekle
  };

  const rndStyle = {
    opacity: (isMounted && !isAnimatingOut) ? 1 : 0,
    transform: (isMounted && !isAnimatingOut) ? 'scale(1)' : 'scale(0.95)',
    transition: 'opacity 150ms ease-out, transform 150ms ease-out',
    zIndex,
    // ÖNEMLİ: Ana konteyner flexbox olmalı
    display: 'flex',
    flexDirection: 'column'
  };

  // İçerik (children) için yeni prop'lar oluşturuyoruz
  const contentStyle = {
    // Kalan tüm alanı doldur
    flexGrow: 1,
    // Scroll'u etkinleştir - auto ile ihtiyaç olduğunda scroll bar gösterir
    overflow: frameless ? 'hidden' : 'auto',
    // Yüksekliği dinamik olarak hesapla
    height: frameless ? '100%' : `calc(100% - ${headerHeight}px)`,
    // Minimum yükseklik belirle ki çok küçük window'larda da scroll çalışsın
    minHeight: '100px'
  };

  return (
    <Rnd
      data-session-panel={id}
      className={`window-base-new ${isDragging ? 'is-dragging' : ''} ${isActive ? 'is-active' : ''} ${isMaximized ? 'is-maximized' : ''}`}
      style={rndStyle}
      size={isMaximized ? { width: '100%', height: '100%' } : size}
      position={isMaximized ? { x: 0, y: 0 } : position}
      minWidth={Math.min(minSize.width, size.width) || minSize.width} minHeight={Math.min(minSize.height, size.height) || minSize.height}
      dragHandleClassName={frameless ? 'fp-drag' : 'window-header'}
      cancel=".fp-nodrag, .window-controls"
      disableDragging={isMaximized}
      enableResizing={!isMaximized}
      resizeHandleStyles={HANDLES}
      enableUserSelectHack={false}
      onDragStart={() => setIsDragging(true)}
      onDragStop={(e, d) => {
        setIsDragging(false);
        !isMaximized && onPositionChange({ x: d.x, y: d.y });
      }}
      onResizeStop={(e, direction, ref, delta, pos) => {
        if (!isMaximized) {
          onSizeChange({ width: parseInt(ref.style.width, 10), height: parseInt(ref.style.height, 10) });
          onPositionChange(pos);
        }
      }}
      bounds="parent"
      onContextMenu={onContextMenu}
    >
      {!frameless && (
        <header ref={headerRef} className="window-header" onPointerDownCapture={onFocus}
          onDoubleClick={(e) => !e.target.closest('.window-controls') && onMaximize?.()}>
          <span className="window-title">{icon && <BrandIcon name={icon} size={16} open={isActive} />}{title}</span>
          <WindowControls {...{ onMinimize, onMaximize, onClose: handleClose, isMaximized }} />
        </header>
      )}
      {/* İçerik */}
      <div className={`window-content-new ${frameless ? 'is-frameless' : ''}`} style={contentStyle} onPointerDownCapture={onFocus}>
        {frameless
          ? <WindowFrameContext.Provider value={{ onMinimize, onMaximize, onClose: handleClose, isMaximized }}>{children}</WindowFrameContext.Provider>
          : children}
      </div>
    </Rnd>
  );
}

export default React.memo(DraggableWindow);