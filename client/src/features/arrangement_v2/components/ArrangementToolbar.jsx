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
  const tools = [
    { id: 'select', label: 'Select', icon: MousePointer, shortcut: '1 / V / Esc' },
    { id: 'draw', label: 'Draw', icon: Pencil, shortcut: '2 / P', tooltip: 'Click to stamp · Drag for custom length · Hold key for temp tool' },
    { id: 'split', label: 'Split', icon: Scissors, shortcut: '3 / S / C', tooltip: 'Click to cut · Shift+Click range cut · Hold key for temp cut' },
    { id: 'delete', label: 'Delete', icon: Trash2, shortcut: '4 / X / D', tooltip: 'Click to delete · Or Right-Drag anywhere to sweep erase' }
  ];

  // Musical snap grid options (values in beats)
  const snapSizeOptions = [
    { value: 0.125, label: '1/32' },
    { value: 0.25, label: '1/16' },
    { value: 0.5, label: '1/8' },
    { value: 1, label: '1/4 (Beat)' },
    { value: 2, label: '1/2' },
    { value: 4, label: '1 Bar' },
    { value: 8, label: '2 Bars' }
  ];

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
            title={browserOpen ? 'Hide Pattern/Audio Browser (B)' : 'Show Pattern/Audio Browser (B)'}
          >
            <PanelLeft size={16} />
          </Button>
        )}

        <div className="arr-v2-toolbar-group">
          {tools.map(tool => {
            const Icon = tool.icon;
            return (
              <Button
                key={tool.id}
                active={activeTool === tool.id}
                onClick={() => onToolChange(tool.id)}
                variant="default"
                size="sm"
                className="arr-v2-toolbar-btn"
                title={`${tool.label} (${tool.shortcut})${tool.tooltip ? ` - ${tool.tooltip}` : ''}`}
              >
                <Icon size={15} />
                <span className="arr-v2-toolbar-btn-label">{tool.label}</span>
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
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={15} />
          </Button>
          <Button
            onClick={onRedo}
            disabled={!canRedo}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title="Redo (Ctrl+Shift+Z)"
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
              title="Add Marker at Playhead (Shift+M)"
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
              title="Add 4-Bar Loop Region at Playhead (L)"
            >
              <Repeat size={14} />
            </Button>
          )}
        </div>
      </div>

      {/* Right: Snap + Horizontal & Vertical Zoom */}
      <div className="arr-v2-toolbar-section arr-v2-toolbar-section-right">
        <div className="arr-v2-setting-item">
          <label htmlFor="snap-toggle" className="arr-v2-setting-label">Snap:</label>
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
              className="arr-v2-snap-select"
              category="dynamics-forge"
            />
          )}
        </div>

        {/* Vertical Track Height Zoom */}
        <div className="arr-v2-toolbar-group" title="Track Height Zoom (Ctrl+Shift+Wheel)">
          <Button
            onClick={() => onZoomChange(zoomX, Math.max(0.5, zoomY * 0.85))}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title="Decrease Track Height"
          >
            <MoveVertical size={13} />
          </Button>
          <div className="arr-v2-toolbar-zoom-display" title="Track Height Scale">
            {Math.round((zoomY || 1) * 100)}%
          </div>
          <Button
            onClick={() => onZoomChange(zoomX, Math.min(2.5, zoomY * 1.18))}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title="Increase Track Height"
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
            title="Zoom Out (Ctrl+-)"
          >
            <ZoomOut size={15} />
          </Button>

          <div className="arr-v2-toolbar-zoom-display" title="Horizontal Zoom">
            {(zoomX * 100).toFixed(0)}%
          </div>

          <Button
            onClick={() => onZoomChange(zoomX * 1.25, zoomY)}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title="Zoom In (Ctrl++)"
          >
            <ZoomIn size={15} />
          </Button>

          <Button
            onClick={() => onZoomChange(1.0, 1.0)}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title="Reset Zoom (Ctrl+0)"
          >
            <RotateCcw size={14} />
          </Button>

          <Button
            onClick={onFitToView}
            variant="default"
            size="sm"
            className="arr-v2-toolbar-btn-icon-only"
            title="Fit Song to View (F)"
          >
            <Maximize2 size={14} />
          </Button>
        </div>
      </div>
    </div>
  );
}
