import React, { useState, useRef, useEffect } from 'react';
import {
  MousePointer,
  Edit3,
  Eraser,
  Scissors,
  Music,
  Zap,
  Guitar,
  Shuffle,
  FlipHorizontal2,
  Piano,
  Sliders,
  SlidersHorizontal,
  Link2,
  ChevronDown,
  Circle,
  Eye,
  EyeOff,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Wand2,
  Magnet,
  BarChart3,
  HelpCircle,
  Sparkles,
  AlignLeft,
  Info,
  Check
} from 'lucide-react';
import { getToolManager, TOOL_TYPES } from '@/features/piano_roll_v7/lib/tools';
import { SCALES, NOTE_NAMES } from '@/lib/music/ScaleSystem';
import { INSTRUMENT_CATEGORY_ICONS } from '@/config/brandAssets';
import { useLocale } from '@/store/useLocaleStore';
import './Toolbar.css';

const REGULAR_SNAP_OPTIONS = [
  { label: 'Bar', value: 16 },
  { label: '1/2', value: 8 },
  { label: '1/4', value: 4 },
  { label: '1/8', value: 2 },
  { label: '1/16', value: 1 },
  { label: '1/32', value: 0.5 },
];

const TRIPLET_SNAP_OPTIONS = [
  { label: '1/4T', value: '2.67T' },
  { label: '1/8T', value: '1.33T' },
  { label: '1/16T', value: '0.67T' },
];

const CORE_TOOL_ITEMS = [
  { id: TOOL_TYPES.PAINT_BRUSH, labelKey: 'pr.tool.paintBrush', descKey: 'pr.toolDesc.paintBrush', icon: Edit3, hotkey: 'B' },
  { id: TOOL_TYPES.SELECT, labelKey: 'pr.tool.select', descKey: 'pr.toolDesc.select', icon: MousePointer, hotkey: 'V' },
  { id: TOOL_TYPES.ERASER, labelKey: 'pr.tool.eraser', descKey: 'pr.toolDesc.eraser', icon: Eraser, hotkey: 'E' },
  { id: TOOL_TYPES.SLIDE, labelKey: 'pr.tool.slide', descKey: 'pr.toolDesc.slide', icon: Link2, hotkey: 'G' },
];

const TRANSFORM_TOOL_ITEMS = [
  { id: TOOL_TYPES.CHOPPER, labelKey: 'pr.tool.chopper', descKey: 'pr.toolDesc.chopper', icon: Scissors, hotkey: 'C' },
  { id: TOOL_TYPES.STRUMIZER, labelKey: 'pr.tool.strumizer', descKey: 'pr.toolDesc.strumizer', icon: Guitar, hotkey: 'Alt+S' },
  { id: TOOL_TYPES.ARPEGGIATOR, labelKey: 'pr.tool.arpeggiator', descKey: 'pr.toolDesc.arpeggiator', icon: Music, hotkey: 'Alt+A' },
  { id: TOOL_TYPES.FLAM, labelKey: 'pr.tool.flam', descKey: 'pr.toolDesc.flam', icon: Zap, hotkey: 'Alt+F' },
  { id: TOOL_TYPES.RANDOMIZER, labelKey: 'pr.tool.randomizer', descKey: 'pr.toolDesc.randomizer', icon: Shuffle, hotkey: 'Alt+R' },
  { id: TOOL_TYPES.FLIP, labelKey: 'pr.tool.flip', descKey: 'pr.toolDesc.flip', icon: FlipHorizontal2, hotkey: 'Alt+L' },
];

function getInstrumentThumb(inst) {
  const type = String(inst?.type || '').toLowerCase();
  if (type.includes('zenith')) return INSTRUMENT_CATEGORY_ICONS.zenithSynth;
  if (type.includes('va') || type.includes('synth')) return INSTRUMENT_CATEGORY_ICONS.vaSynth;
  if (type.includes('multi')) return INSTRUMENT_CATEGORY_ICONS.multiSampler;
  if (type.includes('ai')) return INSTRUMENT_CATEGORY_ICONS.aiInstrument;
  return INSTRUMENT_CATEGORY_ICONS.sampler;
}

function Toolbar({
  currentInstrument = null,
  instruments = [],
  noteCountByInstrument = {},
  onSelectInstrument = null,
  onEditInstrument = null,
  snapValue = 4,
  onSnapChange,
  activeTool = 'paintBrush',
  onToolChange,
  zoom = 1.0,
  onZoomChange,
  onResetZoom = null,
  onFitToNotes = null,
  selectedCount = 0,
  canUndo = false,
  canRedo = false,
  onUndo = null,
  onRedo = null,
  lastUndoLabel = null,
  nextRedoLabel = null,
  keyboardPianoMode = false,
  onKeyboardPianoModeChange,
  keyboardPianoSettings = { baseOctave: 4, scale: 'chromatic' },
  onKeyboardPianoSettingsChange,
  showVelocityLane = true,
  onShowVelocityLaneChange = null,
  showCCLanes = false,
  onShowCCLanesChange,
  showNoteProperties = false,
  onShowNotePropertiesChange,
  scaleHighlight = null,
  scaleHighlightEnabled = true,
  onScaleChange = null,
  onScaleHighlightToggle = null,
  isRecording = false,
  onRecordToggle = null,
  onQuantizeSelected = null,
  onHumanizeSelected = null,
  onToggleShortcuts = null,
}) {
  const { t } = useLocale();
  const [openMenu, setOpenMenu] = useState(null); // 'instrument' | 'transform' | 'scale' | 'piano' | null
  const toolbarRef = useRef(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenu]);

  const selectTool = (toolId) => {
    const toolManager = getToolManager();
    toolManager.setActiveTool(toolId);
    onToolChange?.(toolId);
  };

  const activeTransformItem = TRANSFORM_TOOL_ITEMS.find((item) => item.id === activeTool);
  const scaleInfo = scaleHighlight?.getScaleInfo?.();
  const currentScale = scaleHighlight?.getScale?.();
  const scaleColor = scaleInfo?.color || 'var(--zenith-accent-cool)';
  const zoomPercent = Math.round((zoom || 1) * 100);

  return (
    <div className="prv7-toolbar" ref={toolbarRef}>
      {/* LEFT ZONE: Instrument Context + Core Tools + Transform Tools */}
      <div className="prv7-toolbar-group prv7-toolbar-left">
        {/* Instrument Switcher Pill */}
        <div className="prv7-popover-anchor prv7-inst-cluster">
          <button
            type="button"
            className={`prv7-inst-pill ${openMenu === 'instrument' ? 'is-open' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'instrument' ? null : 'instrument')}
            title={t('pr.switchInstrument')}
          >
            {currentInstrument ? (
              <>
                <img
                  src={getInstrumentThumb(currentInstrument)}
                  alt=""
                  className="prv7-inst-thumb"
                />
                <span
                  className="prv7-inst-dot"
                  style={{ backgroundColor: currentInstrument.color || 'var(--zenith-accent-cool)' }}
                />
                <span className="prv7-inst-name">{currentInstrument.name}</span>
              </>
            ) : (
              <span className="prv7-inst-name prv7-inst-name--empty">{t('pr.noInstrument')}</span>
            )}
            <ChevronDown size={13} className="prv7-chevron" />
          </button>

          {currentInstrument && onEditInstrument && (
            <button
              type="button"
              className="prv7-icon-btn prv7-inst-edit-btn"
              onClick={() => onEditInstrument(currentInstrument)}
              title={t('pr.editInstrument')}
            >
              <SlidersHorizontal size={14} />
            </button>
          )}

          {openMenu === 'instrument' && (
            <div className="prv7-popover prv7-inst-menu">
              <div className="prv7-popover__title">{t('pr.selectInstrument')}</div>
              <div className="prv7-inst-list">
                {instruments.length === 0 ? (
                  <div className="prv7-popover__empty">{t('pr.noInstrument')}</div>
                ) : (
                  instruments.map((inst) => {
                    const isActive = currentInstrument?.id === inst.id;
                    const count = noteCountByInstrument[inst.id] || 0;
                    return (
                      <button
                        key={inst.id}
                        type="button"
                        className={`prv7-inst-option ${isActive ? 'is-active' : ''}`}
                        onClick={() => {
                          onSelectInstrument?.(inst);
                          setOpenMenu(null);
                        }}
                      >
                        <img
                          src={getInstrumentThumb(inst)}
                          alt=""
                          className="prv7-inst-option__thumb"
                        />
                        <span
                          className="prv7-inst-dot"
                          style={{ backgroundColor: inst.color || 'var(--zenith-accent-cool)' }}
                        />
                        <span className="prv7-inst-option__name">{inst.name}</span>
                        {count > 0 && (
                          <span className="prv7-inst-option__count">{count}</span>
                        )}
                        {isActive && <Check size={13} className="prv7-inst-option__check" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <div className="prv7-divider" />

        {/* Core 4 Daily-Driver Tools */}
        <div className="prv7-segmented" role="toolbar" aria-label="Core Piano Roll Tools">
          {CORE_TOOL_ITEMS.map((tool) => {
            const Icon = tool.icon;
            const isActive = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                className={`prv7-seg-btn ${isActive ? 'is-active' : ''}`}
                onClick={() => selectTool(tool.id)}
                title={`${t(tool.labelKey)} (${tool.hotkey}) — ${t(tool.descKey)}`}
              >
                <Icon size={15} />
                <span className="prv7-seg-hotkey">{tool.hotkey}</span>
              </button>
            );
          })}
        </div>

        {/* Contextual Transform Tools Menu */}
        <div className="prv7-popover-anchor">
          <button
            type="button"
            className={`prv7-pill-btn prv7-transform-btn ${activeTransformItem ? 'is-active' : ''} ${openMenu === 'transform' ? 'is-open' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'transform' ? null : 'transform')}
            title={t('pr.transformTitle')}
          >
            {activeTransformItem ? (
              <activeTransformItem.icon size={14} />
            ) : (
              <Wand2 size={14} />
            )}
            <span className="prv7-pill-label">
              {activeTransformItem ? t(activeTransformItem.labelKey) : t('pr.transformTools')}
            </span>
            {selectedCount > 0 && (
              <span className="prv7-badge">{selectedCount}</span>
            )}
            <ChevronDown size={12} className="prv7-chevron" />
          </button>

          {openMenu === 'transform' && (
            <div className="prv7-popover prv7-transform-menu">
              <div className="prv7-popover__header">
                <span className="prv7-popover__title">{t('pr.transformTitle')}</span>
                {selectedCount > 0 && (
                  <span className="prv7-badge prv7-badge--solid">
                    {selectedCount} {t('pr.selected')}
                  </span>
                )}
              </div>

              {selectedCount === 0 && (
                <div className="prv7-transform-hint">
                  <Info size={13} />
                  <span>{t('pr.transformHint')}</span>
                </div>
              )}

              <div className="prv7-transform-grid">
                {TRANSFORM_TOOL_ITEMS.map((tool) => {
                  const Icon = tool.icon;
                  const isDisabled = selectedCount === 0;
                  const isActive = activeTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      className={`prv7-transform-card ${isActive ? 'is-active' : ''} ${isDisabled ? 'is-disabled' : ''}`}
                      disabled={isDisabled}
                      onClick={() => {
                        if (!isDisabled) {
                          selectTool(tool.id);
                          setOpenMenu(null);
                        }
                      }}
                    >
                      <div className="prv7-transform-card__top">
                        <Icon size={15} />
                        <span className="prv7-transform-card__name">{t(tool.labelKey)}</span>
                        <kbd className="prv7-kbd">{tool.hotkey}</kbd>
                      </div>
                      <span className="prv7-transform-card__desc">{t(tool.descKey)}</span>
                    </button>
                  );
                })}
              </div>

              {(onQuantizeSelected || onHumanizeSelected) && (
                <div className="prv7-quick-actions">
                  <div className="prv7-popover__sub">{t('pr.quickActions')}</div>
                  <div className="prv7-quick-actions__row">
                    {onQuantizeSelected && (
                      <button
                        type="button"
                        className="prv7-quick-btn"
                        disabled={selectedCount === 0}
                        onClick={() => {
                          onQuantizeSelected();
                          setOpenMenu(null);
                        }}
                      >
                        <AlignLeft size={13} />
                        <span>{t('pr.quantize')}</span>
                      </button>
                    )}
                    {onHumanizeSelected && (
                      <button
                        type="button"
                        className="prv7-quick-btn"
                        disabled={selectedCount === 0}
                        onClick={() => {
                          onHumanizeSelected();
                          setOpenMenu(null);
                        }}
                      >
                        <Sparkles size={13} />
                        <span>{t('pr.humanize')}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* CENTER-RIGHT ZONE: Undo/Redo, Snap Grid, Scale */}
      <div className="prv7-toolbar-group prv7-toolbar-mid">
        {/* Undo / Redo */}
        <div className="prv7-btn-pair">
          <button
            type="button"
            className="prv7-icon-btn"
            onClick={() => onUndo?.()}
            disabled={!canUndo}
            title={lastUndoLabel ? `${t('pr.undo')} — ${lastUndoLabel}` : t('pr.undo')}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="prv7-icon-btn"
            onClick={() => onRedo?.()}
            disabled={!canRedo}
            title={nextRedoLabel ? `${t('pr.redo')} — ${nextRedoLabel}` : t('pr.redo')}
          >
            <Redo2 size={15} />
          </button>
        </div>

        <div className="prv7-divider" />

        {/* Snap Grid Selector */}
        <label className="prv7-snap-pill" title={t('pr.snap')}>
          <Magnet size={13} className="prv7-snap-icon" />
          <select
            aria-label={t('pr.snap')}
            value={snapValue}
            onChange={(e) => {
              const value = e.target.value;
              if (value.endsWith('T')) {
                onSnapChange?.(value);
              } else {
                onSnapChange?.(parseFloat(value));
              }
            }}
            className="prv7-snap-select"
          >
            <option value={0}>{t('pr.snapOff')}</option>
            <optgroup label={t('pr.snapRegular')}>
              {REGULAR_SNAP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </optgroup>
            <optgroup label={t('pr.snapTriplets')}>
              {TRIPLET_SNAP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </optgroup>
          </select>
        </label>

        {/* Scale Split-Pill (FIXED width!) */}
        <div className="prv7-popover-anchor prv7-scale-cluster">
          <button
            type="button"
            className={`prv7-scale-trigger ${openMenu === 'scale' ? 'is-open' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'scale' ? null : 'scale')}
            title={t('pr.scale')}
          >
            <span className="prv7-scale-dot" style={{ backgroundColor: scaleColor }} />
            <span className="prv7-scale-name">{scaleInfo?.name || 'C Major'}</span>
            <ChevronDown size={12} className="prv7-chevron" />
          </button>
          <button
            type="button"
            className={`prv7-scale-eye ${scaleHighlightEnabled ? 'is-active' : ''}`}
            onClick={() => onScaleHighlightToggle?.()}
            title={scaleHighlightEnabled ? t('pr.scaleHide') : t('pr.scaleShow')}
          >
            {scaleHighlightEnabled ? (
              <Eye size={14} style={{ color: scaleColor }} />
            ) : (
              <EyeOff size={14} />
            )}
          </button>

          {openMenu === 'scale' && (
            <div className="prv7-popover prv7-scale-menu">
              <div className="prv7-scale-section">
                <div className="prv7-popover__sub">{t('pr.scaleRoot')}</div>
                <div className="prv7-root-grid">
                  {NOTE_NAMES.map((note, index) => {
                    const isSelected = (currentScale?.root ?? 0) === index;
                    return (
                      <button
                        key={note}
                        type="button"
                        className={`prv7-root-btn ${isSelected ? 'is-active' : ''}`}
                        style={isSelected ? { borderColor: scaleColor, color: scaleColor } : undefined}
                        onClick={() => {
                          onScaleChange?.(index, currentScale?.scaleType || 'major');
                        }}
                      >
                        {note}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="prv7-scale-section">
                <div className="prv7-popover__sub">{t('pr.scaleType')}</div>
                <div className="prv7-scale-list">
                  {Object.entries(SCALES).map(([key, scale]) => {
                    const isSelected = (currentScale?.scaleType || 'major') === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`prv7-scale-option ${isSelected ? 'is-active' : ''}`}
                        style={{ borderLeftColor: scale.color }}
                        onClick={() => {
                          onScaleChange?.(currentScale?.root ?? 0, key);
                          setOpenMenu(null);
                        }}
                      >
                        <span className="prv7-scale-option__name">{scale.name}</span>
                        <span className="prv7-scale-option__desc">{scale.description}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* RIGHT ZONE: Zoom, Panels, Musical Typing, Record, Shortcuts */}
      <div className="prv7-toolbar-group prv7-toolbar-right">
        {/* Zoom Controls */}
        <div className="prv7-zoom-pill">
          <button
            type="button"
            className="prv7-zoom-btn"
            onClick={() => onZoomChange?.(Math.max(0.15, Number((zoom / 1.25).toFixed(2))))}
            title={t('pr.zoomOut')}
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className="prv7-zoom-readout"
            onClick={() => (onResetZoom ? onResetZoom() : onZoomChange?.(1.0))}
            title={t('pr.zoomReset')}
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className="prv7-zoom-btn"
            onClick={() => onZoomChange?.(Math.min(6.0, Number((zoom * 1.25).toFixed(2))))}
            title={t('pr.zoomIn')}
          >
            <ZoomIn size={13} />
          </button>
          {onFitToNotes && (
            <button
              type="button"
              className="prv7-zoom-btn prv7-fit-btn"
              onClick={onFitToNotes}
              title={t('pr.fitNotes')}
            >
              <Maximize2 size={13} />
            </button>
          )}
        </div>

        <div className="prv7-divider" />

        {/* View Lane Toggles */}
        <div className="prv7-btn-pair">
          {onShowVelocityLaneChange && (
            <button
              type="button"
              className={`prv7-icon-btn ${showVelocityLane ? 'is-active' : ''}`}
              onClick={() => onShowVelocityLaneChange(!showVelocityLane)}
              title={t('pr.velocityLane')}
            >
              <BarChart3 size={15} />
            </button>
          )}
          <button
            type="button"
            className={`prv7-icon-btn ${showCCLanes ? 'is-active' : ''}`}
            onClick={() => onShowCCLanesChange?.(!showCCLanes)}
            title={t('pr.ccLanes')}
          >
            <Sliders size={15} />
          </button>
          <button
            type="button"
            className={`prv7-icon-btn ${showNoteProperties ? 'is-active' : ''}`}
            onClick={() => onShowNotePropertiesChange?.(!showNoteProperties)}
            title={t('pr.noteProps')}
          >
            <Info size={15} />
          </button>
        </div>

        <div className="prv7-divider" />

        {/* Musical Typing + Settings */}
        <div className="prv7-popover-anchor">
          <button
            type="button"
            className={`prv7-icon-btn ${keyboardPianoMode ? 'is-active' : ''}`}
            onClick={() => onKeyboardPianoModeChange?.(!keyboardPianoMode)}
            onContextMenu={(e) => {
              e.preventDefault();
              setOpenMenu(openMenu === 'piano' ? null : 'piano');
            }}
            title={`${t('pr.keyboardPiano')} (C${keyboardPianoSettings.baseOctave})`}
          >
            <Piano size={15} />
          </button>

          {openMenu === 'piano' && (
            <div className="prv7-popover prv7-piano-menu" onClick={(e) => e.stopPropagation()}>
              <div className="prv7-popover__title">{t('pr.keyboardPiano').split('(')[0].trim()}</div>
              <div className="prv7-field">
                <label className="prv7-field__label">{t('pr.baseOctave')}</label>
                <select
                  value={keyboardPianoSettings.baseOctave}
                  onChange={(e) =>
                    onKeyboardPianoSettingsChange?.({
                      ...keyboardPianoSettings,
                      baseOctave: parseInt(e.target.value, 10),
                    })
                  }
                  className="prv7-select"
                >
                  <option value="2">C2</option>
                  <option value="3">C3</option>
                  <option value="4">C4 (Middle C)</option>
                  <option value="5">C5</option>
                  <option value="6">C6</option>
                </select>
              </div>
              <div className="prv7-field">
                <label className="prv7-field__label">{t('pr.keyboardScale')}</label>
                <select
                  value={keyboardPianoSettings.scale}
                  onChange={(e) =>
                    onKeyboardPianoSettingsChange?.({
                      ...keyboardPianoSettings,
                      scale: e.target.value,
                    })
                  }
                  className="prv7-select"
                >
                  <option value="chromatic">Chromatic</option>
                  <option value="major">Major</option>
                  <option value="minor">Natural Minor</option>
                  <option value="pentatonic">Pentatonic</option>
                </select>
              </div>
            </div>
          )}
        </div>

        {/* MIDI Record */}
        {onRecordToggle && (
          <button
            type="button"
            className={`prv7-icon-btn prv7-record-btn ${isRecording ? 'prv7-record-btn--recording' : ''}`}
            onClick={onRecordToggle}
            title={isRecording ? t('pr.recordStop') : t('pr.recordStart')}
          >
            <Circle
              size={15}
              fill={isRecording ? 'currentColor' : 'none'}
              className={isRecording ? 'prv7-record-pulse' : ''}
            />
          </button>
        )}

        {/* Shortcuts Help */}
        {onToggleShortcuts && (
          <button
            type="button"
            className="prv7-icon-btn"
            onClick={onToggleShortcuts}
            title={t('pr.shortcuts')}
          >
            <HelpCircle size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

export default Toolbar;
