/**
 * The title bar of the arrangement: tools, undo, marker and loop on the left,
 * the grid and a view of everything on the right. The bars beside the song zoom it.
 */

import React, { forwardRef } from 'react';
import {
  MousePointer, Scissors, Trash2, Pencil,
  Maximize2, Magnet, ChevronDown, ZoomIn, Menu,
  Undo2, Redo2, PanelLeft, Flag, Repeat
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
  onFitToView,
  onZoomIn,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  browserOpen = true,
  onToggleBrowser,
  onQuickAddMarker,
  onQuickAddLoop,
  onMenu
}, ref) {
  const { t: name } = useLocale();
  const texts = useArrangementTexts();
  const t = texts.toolbar;
  const grid = (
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
  );

  return (
    <TitleBar ref={ref} icon="arrangement" title={name('toolbar.arrangement')} className="arr-v2-toolbar">
      <div className="tb-side tb-side--main">
        {onMenu && <IconButton icon={Menu} className="fp-nodrag" onClick={onMenu} aria-haspopup="menu" aria-label={t.menu} title={t.menu} />}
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
        {onZoomIn && grid}
      </div>

      <div className="tb-side arr-v2-view">
        {!onZoomIn && grid}
        <div className="tb-group fp-nodrag">
          {onZoomIn && <IconButton icon={ZoomIn} onClick={onZoomIn} title={t.zoomIn} />}
          <IconButton icon={Maximize2} onClick={onFitToView} title={t.fit} />
        </div>
      </div>
    </TitleBar>
  );
});
