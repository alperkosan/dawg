/**
 * The title bar of the arrangement: tools, undo, marker and loop on the left,
 * grid, track height and zoom on the right.
 */

import React, { forwardRef } from 'react';
import {
  MousePointer, Scissors, Trash2, Pencil,
  ZoomIn, ZoomOut, RotateCcw, Maximize2, Magnet, ChevronDown,
  Undo2, Redo2, PanelLeft, Flag, Repeat, ChevronsDownUp, ChevronsUpDown
} from 'lucide-react';
import { TitleBar } from '@/components/layout/TitleBar';
import { useLocale } from '@/store/useLocaleStore';
import { useArrangementTexts } from '../arrangementTexts';
import './ArrangementToolbar.css';

const TOOLS = [
  { id: 'select', icon: MousePointer, shortcut: '1 / V / Esc' },
  { id: 'draw', icon: Pencil, shortcut: '2 / P' },
  { id: 'split', icon: Scissors, shortcut: '3 / S / C' },
  { id: 'delete', icon: Trash2, shortcut: '4 / X / D' }
];

const IconButton = ({ icon, className = '', ...rest }) => (
  <button type="button" className={`tb-btn ${className}`} {...rest}>{React.createElement(icon, { size: 15 })}</button>
);

export const ArrangementToolbar = forwardRef(function ArrangementToolbar({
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
}, ref) {
  const { t: name } = useLocale();
  const texts = useArrangementTexts();
  const t = texts.toolbar;

  return (
    <TitleBar ref={ref} icon="arrangement" title={name('toolbar.arrangement')} className="arr-v2-toolbar">
      <div className="tb-side tb-side--main">
        {onToggleBrowser && (
          <IconButton icon={PanelLeft} className={`is-toggle fp-nodrag ${browserOpen ? 'is-on' : ''}`} onClick={onToggleBrowser}
            aria-pressed={browserOpen} title={browserOpen ? t.hideBrowser : t.showBrowser} />
        )}

        <div className="tb-group fp-nodrag">
          {TOOLS.map(({ id, icon, shortcut }) => (
            <button
              key={id}
              type="button"
              className={`tb-btn ${activeTool === id ? 'is-active' : ''}`}
              aria-pressed={activeTool === id}
              onClick={() => onToolChange(id)}
              title={`${texts.tools[id]} (${shortcut})${t.hints[id] ? `: ${t.hints[id]}` : ''}`}
            >
              {React.createElement(icon, { size: 15 })}
              <span className="arr-v2-tool-name">{texts.tools[id]}</span>
            </button>
          ))}
        </div>

        <div className="tb-group fp-nodrag">
          <IconButton icon={Undo2} onClick={onUndo} disabled={!canUndo} title={t.undo} />
          <IconButton icon={Redo2} onClick={onRedo} disabled={!canRedo} title={t.redo} />
        </div>

        <div className="tb-group fp-nodrag">
          {onQuickAddMarker && <IconButton icon={Flag} onClick={onQuickAddMarker} title={t.marker} />}
          {onQuickAddLoop && <IconButton icon={Repeat} onClick={onQuickAddLoop} title={t.loop} />}
        </div>
      </div>

      <div className="tb-side arr-v2-view">
        <div className="tb-group fp-nodrag">
          <IconButton icon={Magnet} className={`is-toggle ${snapEnabled ? 'is-on' : ''}`} onClick={onSnapToggle}
            aria-pressed={snapEnabled} aria-label={t.snap} title={t.snapHint} />
          <label className="tb-pick" title={t.snap}>
            <select
              aria-label={t.snap}
              value={String(snapSize)}
              disabled={!snapEnabled}
              onChange={(e) => onSnapSizeChange(parseFloat(e.target.value))}
            >
              {/* Values in beats */}
              {texts.snapSizes.map(([value, label]) => <option key={value} value={String(value)}>{label}</option>)}
            </select>
            <ChevronDown size={12} />
          </label>
        </div>

        <div className="tb-group fp-nodrag" title={t.heightHint}>
          <IconButton icon={ChevronsDownUp} onClick={() => onZoomChange(zoomX, Math.max(0.5, zoomY * 0.85))} title={t.shorter} />
          <span className="tb-value arr-v2-value" title={t.height}>{Math.round((zoomY || 1) * 100)}%</span>
          <IconButton icon={ChevronsUpDown} onClick={() => onZoomChange(zoomX, Math.min(2.5, zoomY * 1.18))} title={t.taller} />
        </div>

        <div className="tb-group fp-nodrag">
          <IconButton icon={ZoomOut} onClick={() => onZoomChange(zoomX * 0.8, zoomY)} title={t.zoomOut} />
          <span className="tb-value arr-v2-value" title={t.zoom}>{(zoomX * 100).toFixed(0)}%</span>
          <IconButton icon={ZoomIn} onClick={() => onZoomChange(zoomX * 1.25, zoomY)} title={t.zoomIn} />
          <IconButton icon={RotateCcw} onClick={() => onZoomChange(1.0, 1.0)} title={t.zoomReset} />
          <IconButton icon={Maximize2} onClick={onFitToView} title={t.fit} />
        </div>
      </div>
    </TitleBar>
  );
});
