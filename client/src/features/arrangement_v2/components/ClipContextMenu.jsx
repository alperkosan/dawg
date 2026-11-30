/**
 * 🎯 CLIP CONTEXT MENU
 *
 * Right-click context menu for clips in ArrangementV2
 * - Copy, Cut, Paste, Delete
 * - Duplicate, Split
 * - Rename, Color
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './ClipContextMenu.css';

// Color palette for clips
const CLIP_COLORS = [
  { name: 'Purple', value: '#8b5cf6' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Cyan', value: '#06b6d4' },
  { name: 'Green', value: '#22c55e' },
  { name: 'Yellow', value: '#eab308' },
  { name: 'Orange', value: '#f97316' },
  { name: 'Red', value: '#ef4444' },
  { name: 'Pink', value: '#ec4899' },
];

export function ClipContextMenu({
  x,
  y,
  clipIds,
  isPatternClip = false,
  isFrozenClip = false,
  canUnfreeze = false,
  isMuted = false,
  isConsolidating = false,
  hasClipboard,
  onCopy,
  onCut,
  onPaste,
  onDelete,
  onDuplicate,
  onToggleMute,
  onMakeUnique,
  onConsolidateQuick,
  onConsolidateOptions,
  onUnfreeze,
  onOpenEditor,
  onRename,
  onColorChange,
  onClose
}) {
  const isSingleClip = clipIds.length === 1;
  const isMultiClip = clipIds.length > 1;
  const menuRef = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Clamp menu cleanly inside viewport bounds so it ALWAYS opens right at the cursor without clipping
  useLayoutEffect(() => {
    const el = menuRef.current;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const rect = el ? el.getBoundingClientRect() : { width: 230, height: 340 };
    const pad = 8;
    const left = Math.max(pad, Math.min(x, vw - rect.width - pad));
    const top = Math.max(pad, Math.min(y, vh - rect.height - pad));
    setPos({ left, top });
  }, [x, y, clipIds.length]);

  const handleAction = (action) => {
    action?.();
    onClose();
  };

  const handleColorChange = (color) => {
    onColorChange?.(color);
    onClose();
  };

  const menuNode = (
    <div
      ref={menuRef}
      className="arr-v2-context-menu"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      {/* Clipboard operations */}
      <div className="arr-v2-context-menu-section">
        <button
          className="arr-v2-context-menu-item"
          onClick={() => handleAction(onCopy)}
        >
          <span className="arr-v2-context-menu-icon">📋</span>
          <span className="arr-v2-context-menu-label">Copy</span>
          <span className="arr-v2-context-menu-shortcut">Ctrl+C</span>
        </button>

        <button
          className="arr-v2-context-menu-item"
          onClick={() => handleAction(onCut)}
        >
          <span className="arr-v2-context-menu-icon">✂️</span>
          <span className="arr-v2-context-menu-label">Cut</span>
          <span className="arr-v2-context-menu-shortcut">Ctrl+X</span>
        </button>

        <button
          className="arr-v2-context-menu-item"
          onClick={() => handleAction(onPaste)}
          disabled={!hasClipboard}
        >
          <span className="arr-v2-context-menu-icon">📄</span>
          <span className="arr-v2-context-menu-label">Paste</span>
          <span className="arr-v2-context-menu-shortcut">Ctrl+V</span>
        </button>
      </div>

      {/* Edit operations */}
      <div className="arr-v2-context-menu-section">
        {onToggleMute && (
          <button
            className="arr-v2-context-menu-item"
            onClick={() => handleAction(onToggleMute)}
          >
            <span className="arr-v2-context-menu-icon">{isMuted ? '🔊' : '🔇'}</span>
            <span className="arr-v2-context-menu-label">{isMuted ? 'Unmute' : 'Mute'}</span>
            <span className="arr-v2-context-menu-shortcut">M</span>
          </button>
        )}

        <button
          className="arr-v2-context-menu-item"
          onClick={() => handleAction(onDuplicate)}
        >
          <span className="arr-v2-context-menu-icon">📑</span>
          <span className="arr-v2-context-menu-label">Duplicate</span>
          <span className="arr-v2-context-menu-shortcut">Ctrl+D</span>
        </button>

        <button
          className="arr-v2-context-menu-item arr-v2-context-menu-item--danger"
          onClick={() => handleAction(onDelete)}
        >
          <span className="arr-v2-context-menu-icon">🗑️</span>
          <span className="arr-v2-context-menu-label">Delete</span>
          <span className="arr-v2-context-menu-shortcut">Del</span>
        </button>
      </div>

      {/* Render / Consolidate / Unfreeze (FL Studio workflow) */}
      {(onConsolidateQuick || onConsolidateOptions || (isSingleClip && canUnfreeze && onUnfreeze)) && (
        <div className="arr-v2-context-menu-section">
          {isSingleClip && isFrozenClip && canUnfreeze && onUnfreeze && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onUnfreeze)}
              disabled={isConsolidating}
            >
              <span className="arr-v2-context-menu-icon">🔥</span>
              <span className="arr-v2-context-menu-label">Pattern&apos;e Geri Döndür (Unfreeze)</span>
            </button>
          )}
          {onConsolidateQuick && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onConsolidateQuick)}
              disabled={isConsolidating}
            >
              <span className="arr-v2-context-menu-icon">❄️</span>
              <span className="arr-v2-context-menu-label">
                {isMultiClip ? 'Seçimi Audio\'ya Çevir (1:1)' : 'Audio Clip\'e Çevir (1:1)'}
              </span>
            </button>
          )}
          {onConsolidateOptions && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onConsolidateOptions)}
              disabled={isConsolidating}
            >
              <span className="arr-v2-context-menu-icon">⚙️</span>
              <span className="arr-v2-context-menu-label">Consolidate Ayarları...</span>
              <span className="arr-v2-context-menu-shortcut">Ctrl+Alt+C</span>
            </button>
          )}
        </div>
      )}

      {/* Single clip operations */}
      {isSingleClip && (
        <div className="arr-v2-context-menu-section">
          {onOpenEditor && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onOpenEditor)}
            >
              <span className="arr-v2-context-menu-icon">{isPatternClip ? '🎹' : '🎛️'}</span>
              <span className="arr-v2-context-menu-label">{isPatternClip ? 'Edit in Piano Roll' : 'Edit Sample'}</span>
              <span className="arr-v2-context-menu-shortcut">2×Click</span>
            </button>
          )}
          {isPatternClip && onMakeUnique && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onMakeUnique)}
            >
              <span className="arr-v2-context-menu-icon">✨</span>
              <span className="arr-v2-context-menu-label">Make Unique</span>
              <span className="arr-v2-context-menu-shortcut">U</span>
            </button>
          )}
          <button
            className="arr-v2-context-menu-item"
            onClick={() => handleAction(onRename)}
          >
            <span className="arr-v2-context-menu-icon">✏️</span>
            <span className="arr-v2-context-menu-label">Rename</span>
            <span className="arr-v2-context-menu-shortcut">F2</span>
          </button>
        </div>
      )}

      {/* Color picker */}
      <div className="arr-v2-context-menu-section">
        <div className="arr-v2-context-menu-label" style={{ padding: '4px 12px', fontSize: '11px', opacity: 0.7 }}>
          Color
        </div>
        <div className="arr-v2-color-palette">
          {CLIP_COLORS.map(color => (
            <button
              key={color.value}
              className="arr-v2-color-swatch"
              style={{ backgroundColor: color.value }}
              onClick={() => handleColorChange(color.value)}
              title={color.name}
            />
          ))}
        </div>
      </div>

      {/* Multi-selection info */}
      {isMultiClip && (
        <div className="arr-v2-context-menu-info">
          {clipIds.length} clips selected
        </div>
      )}
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(menuNode, document.body);
  }
  return menuNode;
}
