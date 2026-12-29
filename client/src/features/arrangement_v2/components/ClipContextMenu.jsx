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
import { useArrangementTexts } from '../arrangementTexts';
import './ClipContextMenu.css';

// Color palette for clips
const CLIP_COLORS = [
  '#8b5cf6', '#3b82f6', '#06b6d4', '#22c55e',
  '#eab308', '#f97316', '#ef4444', '#ec4899'
];

export function ClipContextMenu({
  x,
  y,
  clipIds,
  isPatternClip = false,
  isAutomationClip = false,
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
  onJoin,
  onConsolidateQuick,
  onConsolidateOptions,
  onUnfreeze,
  onOpenEditor,
  onRename,
  onColorChange,
  onClose
}) {
  const texts = useArrangementTexts();
  const t = texts.menu;
  const isSingleClip = clipIds.length === 1;
  const isMultiClip = clipIds.length > 1;
  const menuRef = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Clamp menu cleanly inside viewport bounds so it ALWAYS opens right at the cursor without clipping
  useLayoutEffect(() => {
    const el = menuRef.current;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    // Not getBoundingClientRect: the opening animation scales it down
    const width = el?.offsetWidth || 230;
    const height = el?.offsetHeight || 340;
    const pad = 8;
    const left = Math.max(pad, Math.min(x, vw - width - pad));
    const top = Math.max(pad, Math.min(y, vh - height - pad));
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
          <span className="arr-v2-context-menu-label">{t.copy}</span>
          <span className="arr-v2-context-menu-shortcut">Ctrl+C</span>
        </button>

        <button
          className="arr-v2-context-menu-item"
          onClick={() => handleAction(onCut)}
        >
          <span className="arr-v2-context-menu-icon">✂️</span>
          <span className="arr-v2-context-menu-label">{t.cut}</span>
          <span className="arr-v2-context-menu-shortcut">Ctrl+X</span>
        </button>

        <button
          className="arr-v2-context-menu-item"
          onClick={() => handleAction(onPaste)}
          disabled={!hasClipboard}
        >
          <span className="arr-v2-context-menu-icon">📄</span>
          <span className="arr-v2-context-menu-label">{t.paste}</span>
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
            <span className="arr-v2-context-menu-label">{isMuted ? texts.unmute : texts.mute}</span>
            <span className="arr-v2-context-menu-shortcut">M</span>
          </button>
        )}

        <button
          className="arr-v2-context-menu-item"
          onClick={() => handleAction(onDuplicate)}
        >
          <span className="arr-v2-context-menu-icon">📑</span>
          <span className="arr-v2-context-menu-label">{texts.duplicate}</span>
          <span className="arr-v2-context-menu-shortcut">Ctrl+D</span>
        </button>

        <button
          className="arr-v2-context-menu-item arr-v2-context-menu-item--danger"
          onClick={() => handleAction(onDelete)}
        >
          <span className="arr-v2-context-menu-icon">🗑️</span>
          <span className="arr-v2-context-menu-label">{texts.remove}</span>
          <span className="arr-v2-context-menu-shortcut">Del</span>
        </button>
      </div>

      {/* Render / Consolidate / Unfreeze (FL Studio workflow) */}
      {(onJoin || onConsolidateQuick || onConsolidateOptions || (isSingleClip && canUnfreeze && onUnfreeze)) && (
        <div className="arr-v2-context-menu-section">
          {isSingleClip && isFrozenClip && canUnfreeze && onUnfreeze && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onUnfreeze)}
              disabled={isConsolidating}
            >
              <span className="arr-v2-context-menu-icon">🔥</span>
              <span className="arr-v2-context-menu-label">{texts.toPattern}</span>
            </button>
          )}
          {onJoin && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onJoin)}
              disabled={isConsolidating}
            >
              <span className="arr-v2-context-menu-icon">🔗</span>
              <span className="arr-v2-context-menu-label">{texts.inspector.join}</span>
              <span className="arr-v2-context-menu-shortcut">Ctrl+J</span>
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
                {isMultiClip ? t.oneAudio : texts.toAudio}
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
              <span className="arr-v2-context-menu-label">{t.options}</span>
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
              <span className="arr-v2-context-menu-label">{isPatternClip ? t.openNotes : isAutomationClip ? t.openControl : t.openSample}</span>
              <span className="arr-v2-context-menu-shortcut">{t.doubleClick}</span>
            </button>
          )}
          {isPatternClip && onMakeUnique && (
            <button
              className="arr-v2-context-menu-item"
              onClick={() => handleAction(onMakeUnique)}
            >
              <span className="arr-v2-context-menu-icon">✨</span>
              <span className="arr-v2-context-menu-label">{texts.makeUnique}</span>
              <span className="arr-v2-context-menu-shortcut">U</span>
            </button>
          )}
          <button
            className="arr-v2-context-menu-item"
            onClick={() => handleAction(onRename)}
          >
            <span className="arr-v2-context-menu-icon">✏️</span>
            <span className="arr-v2-context-menu-label">{t.rename}</span>
            <span className="arr-v2-context-menu-shortcut">F2</span>
          </button>
        </div>
      )}

      {/* Color picker */}
      <div className="arr-v2-context-menu-section">
        <div className="arr-v2-context-menu-label" style={{ padding: '4px 12px', fontSize: '11px', opacity: 0.7 }}>
          {t.color}
        </div>
        <div className="arr-v2-color-palette">
          {CLIP_COLORS.map(color => (
            <button
              key={color}
              className="arr-v2-color-swatch"
              style={{ backgroundColor: color }}
              onClick={() => handleColorChange(color)}
              title={texts.colors[color]}
            />
          ))}
        </div>
      </div>

      {/* Multi-selection info */}
      {isMultiClip && (
        <div className="arr-v2-context-menu-info">
          {t.selected(clipIds.length)}
        </div>
      )}
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(menuNode, document.body);
  }
  return menuNode;
}
