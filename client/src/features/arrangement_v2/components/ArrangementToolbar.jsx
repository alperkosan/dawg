/**
 * 🛠️ ARRANGEMENT TOOLBAR
 *
 * Main toolbar for ArrangementV2
 * - Tool selection (Select, Delete, Split, etc.)
 * - Snap settings
 * - Zoom controls
 * - Transport controls
 * 
 * ✅ PHASE 2: Design Consistency - Using component library
 */

import React from 'react';
import { Button } from '@/components/controls/base/Button';
import { Select } from '@/components/controls/base/Select';
import { Toggle } from '@/components/controls/base/Toggle';
import {
  MousePointer, Scissors, Trash2, Pencil,
  ZoomIn, ZoomOut, RotateCcw, Maximize2,
  Undo2, Redo2, PanelLeft, Flag, Repeat, MoveVertical
} from 'lucide-react';
import { useArrangementTexts } from '../arrangementTexts';
import './ArrangementToolbar.css';

export function ArrangementToolbar({
  activeTool,
  onToolChange,
  snapEnabled,
  snapSize,
  onSnapToggle,
  onSnapSizeChange,
  zoomX,
  zoomY,
  onZoomChange,
  onFitToView,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  browserOpen = true,
  onToggleBrowser,
  onQuickAddMarker,
  onQuickAddLoop
}) {
  const texts = useArrangementTexts();
  const t = texts.toolbar;

  const tools = [
    { id: 'select', icon: MousePointer, shortcut: '1 / V / Esc' },
    { id: 'draw', icon: Pencil, shortcut: '2 / P' },
    { id: 'split', icon: Scissors, shortcut: '3 / S / C' },
    { id: 'delete', icon: Trash2, shortcut: '4 / X / D' }
  ];

  // Musical snap grid options (values in beats)
  const snapSizeOptions = texts.snapSizes.map(([value, label]) => ({ value, label }));

  return (
    <div className="arr-v2-toolbar">
      {/* Left: Browser Toggle + Tools + Undo/Redo */}
      <div className="arr-v2-toolbar-section">
        {onToggleBrowser && (
          <Button
            active={browserOpen}
            onClick={onToggleBrowser}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={browserOpen ? t.hideBrowser : t.showBrowser}
          >
            <PanelLeft size={16} />
          </Button>
        )}

        <div className="arr-v2-toolbar-group">
          {tools.map(tool => {
            const Icon = tool.icon;
            const hint = t.hints[tool.id];
            return (
              <Button
                key={tool.id}
                active={activeTool === tool.id}
                onClick={() => onToolChange(tool.id)}
                variant="default"
                size="sm"
                className="arr-v2-toolbar-btn"
                title={`${texts.tools[tool.id]} (${tool.shortcut})${hint ? `: ${hint}` : ''}`}
              >
                <Icon size={15} />
                <span className="arr-v2-toolbar-btn-label">{texts.tools[tool.id]}</span>
              </Button>
            );
          })}
        </div>

        {/* Undo / Redo */}
        <div className="arr-v2-toolbar-group">
          <Button
            onClick={onUndo}
            disabled={!canUndo}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.undo}
          >
            <Undo2 size={15} />
          </Button>
          <Button
            onClick={onRedo}
            disabled={!canRedo}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.redo}
          >
            <Redo2 size={15} />
          </Button>
        </div>

        {/* Quick Marker & Loop */}
        <div className="arr-v2-toolbar-group">
          {onQuickAddMarker && (
            <Button
              onClick={onQuickAddMarker}
              variant="default"
              size="sm"
              className="arr-v2-toolbar-btn-icon-only"
              title={t.marker}
            >
              <Flag size={14} />
            </Button>
          )}
          {onQuickAddLoop && (
            <Button
              onClick={onQuickAddLoop}
              variant="default"
              size="sm"
              className="arr-v2-toolbar-btn-icon-only"
              title={t.loop}
            >
              <Repeat size={14} />
            </Button>
          )}
        </div>
      </div>

      {/* Right: Snap + Horizontal & Vertical Zoom */}
      <div className="arr-v2-toolbar-section arr-v2-toolbar-section-right">
        <div className="arr-v2-setting-item" title={t.snapHint}>
          <label htmlFor="snap-toggle" className="arr-v2-setting-label">{t.snap}</label>
          <Toggle
            value={snapEnabled}
            onChange={onSnapToggle}
            size="sm"
            variant="default"
            className="arr-v2-snap-toggle"
          />

          {snapEnabled && (
            <Select
              value={snapSize.toString()}
              onChange={(value) => onSnapSizeChange(parseFloat(value))}
              options={snapSizeOptions}
              placeholder=""
              className="arr-v2-snap-select"
              category="dynamics-forge"
            />
          )}
        </div>

        {/* Vertical Track Height Zoom */}
        <div className="arr-v2-toolbar-group" title={t.heightHint}>
          <Button
            onClick={() => onZoomChange(zoomX, Math.max(0.5, zoomY * 0.85))}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.shorter}
          >
            <MoveVertical size={13} />
          </Button>
          <div className="arr-v2-toolbar-zoom-display" title={t.height}>
            {Math.round((zoomY || 1) * 100)}%
          </div>
          <Button
            onClick={() => onZoomChange(zoomX, Math.min(2.5, zoomY * 1.18))}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.taller}
          >
            <ZoomIn size={13} />
          </Button>
        </div>

        {/* Horizontal Timeline Zoom */}
        <div className="arr-v2-toolbar-group">
          <Button
            onClick={() => onZoomChange(zoomX * 0.8, zoomY)}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.zoomOut}
          >
            <ZoomOut size={15} />
          </Button>

          <div className="arr-v2-toolbar-zoom-display" title={t.zoom}>
            {(zoomX * 100).toFixed(0)}%
          </div>

          <Button
            onClick={() => onZoomChange(zoomX * 1.25, zoomY)}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.zoomIn}
          >
            <ZoomIn size={15} />
          </Button>

          <Button
            onClick={() => onZoomChange(1.0, 1.0)}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.zoomReset}
          >
            <RotateCcw size={14} />
          </Button>

          <Button
            onClick={onFitToView}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title={t.fit}
          >
            <Maximize2 size={14} />
          </Button>
        </div>
      </div>
    </div>
  );
}
