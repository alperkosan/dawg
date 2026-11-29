import React, { useState, memo, useCallback, useMemo } from 'react';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import ChannelContextMenu from '@/components/ChannelContextMenu';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { Music, Piano, SlidersHorizontal, AlertTriangle } from 'lucide-react';
import { Knob } from '@/components/controls';
import { MixerRouteControl } from './MixerRouteControl';
import commandManager from '@/lib/commands/CommandManager';
import { FillPatternCommand } from '@/lib/commands/FillPatternCommand';
import { PANEL_IDS } from '@/config/constants';

const selectUpdateInstrument = (state) => state.updateInstrument;
const selectRemoveInstrument = (state) => state.removeInstrument;
const selectSetTrackName = (state) => state.setTrackName;
const selectHandleMixerParamChange = (state) => state.handleMixerParamChange;
const selectSetActiveChannelId = (state) => state.setActiveChannelId;
const selectToggleSolo = (state) => state.toggleSolo;
const selectTogglePanel = (state) => state.togglePanel;

const formatPanValue = (val) => {
  if (Math.abs(val) < 0.02) return 'C';
  const pct = Math.round(Math.abs(val) * 100);
  return val < 0 ? `L ${pct}%` : `R ${pct}%`;
};

const formatDbValue = (val) => {
  if (val <= -59.5) return '-∞ dB';
  return `${val > 0 ? '+' : ''}${val.toFixed(1)} dB`;
};

const InstrumentRow = ({
  instrument,
  isSelected = false,
  onPianoRollClick,
  onEditClick,
  onToggleSelection,
}) => {
  const updateInstrument = useInstrumentsStore(selectUpdateInstrument);
  const removeInstrument = useInstrumentsStore(selectRemoveInstrument);
  const setTrackName = useMixerStore(selectSetTrackName);
  const handleMixerParamChange = useMixerStore(selectHandleMixerParamChange);
  const setActiveChannelId = useMixerStore(selectSetActiveChannelId);
  const toggleSolo = useMixerStore(selectToggleSolo);
  const togglePanel = usePanelsStore(selectTogglePanel);

  const mixerTrack = useMixerStore(
    useMemo(
      () => (state) => state.mixerTracks.find(t => t.id === instrument.mixerTrackId),
      [instrument.mixerTrackId]
    )
  );

  const isSoloed = useMixerStore(
    useMemo(
      () => (state) => state.soloedChannels?.has(instrument.mixerTrackId) || false,
      [instrument.mixerTrackId]
    )
  );

  const hasAnySolo = useMixerStore((state) => (state.soloedChannels?.size || 0) > 0);
  const isMutedByOtherSolo = hasAnySolo && !isSoloed;

  // Only highlight Piano Roll button when Piano Roll is actually open for THIS instrument
  const isPianoRollActive = usePanelsStore(
    useMemo(
      () => (state) => {
        const prPanel = state.panels?.[PANEL_IDS.PIANO_ROLL];
        const isOpen = Boolean(prPanel?.isOpen && !prPanel?.isMinimized);
        return isOpen && state.pianoRollInstrumentId === instrument.id;
      },
      [instrument.id]
    )
  );

  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState(null);

  if (!instrument || !mixerTrack) return null;

  const isMuted = Boolean(instrument.isMuted);
  const trackNum = (mixerTrack.id.split('-')[1] || '1').padStart(2, '0');
  const trackColor = mixerTrack.color || 'var(--zenith-accent-cool)';

  const handleContextMenu = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }, []);

  const handleRowClick = useCallback((e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      onToggleSelection?.();
    }
  }, [onToggleSelection]);

  const handlePowerLedClick = useCallback((e) => {
    e.stopPropagation();
    if (e.altKey || e.shiftKey) {
      toggleSolo(mixerTrack.id);
    } else {
      useInstrumentsStore.getState().handleToggleInstrumentMute(instrument.id);
    }
  }, [instrument.id, mixerTrack.id, toggleSolo]);

  const handlePowerLedContextMenu = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleSolo(mixerTrack.id);
  }, [mixerTrack.id, toggleSolo]);

  const openMixerAndFocus = useCallback((targetTrackIdOrEvent) => {
    const resolvedTrackId = typeof targetTrackIdOrEvent === 'string'
      ? targetTrackIdOrEvent
      : mixerTrack.id;
    if (targetTrackIdOrEvent && typeof targetTrackIdOrEvent.stopPropagation === 'function') {
      targetTrackIdOrEvent.stopPropagation();
    }
    setActiveChannelId(resolvedTrackId);
    const mixerPanel = usePanelsStore.getState().panels?.[PANEL_IDS.MIXER];
    if (!mixerPanel?.isOpen || mixerPanel?.isMinimized) {
      togglePanel('mixer');
    }
  }, [mixerTrack.id, setActiveChannelId, togglePanel]);

  const handleRename = useCallback(() => {
    const newName = prompt('Yeni kanal adı:', instrument.name);
    if (newName && newName.trim()) {
      const trimmedName = newName.trim();
      updateInstrument(instrument.id, { name: trimmedName });
      setTrackName(mixerTrack.id, trimmedName);
    }
  }, [instrument.name, instrument.id, mixerTrack.id, updateInstrument, setTrackName]);

  const handleToggleCutItself = useCallback(() => {
    const currentValue = instrument.cutItself !== undefined
      ? instrument.cutItself
      : (instrument.type === 'singleSample');
    updateInstrument(instrument.id, { cutItself: !currentValue });
  }, [instrument.id, instrument.cutItself, instrument.type, updateInstrument]);

  const handleFillPattern = useCallback((stepInterval, clearExisting = false) => {
    const activePatternId = useArrangementStore.getState().activePatternId;
    if (!activePatternId) return;
    const command = new FillPatternCommand(instrument.id, stepInterval, clearExisting);
    commandManager.execute(command);
  }, [instrument.id]);

  const handleDeleteRequest = useCallback(() => {
    setIsDeleteConfirmOpen(true);
    setContextMenu(null);
  }, []);

  const handleConfirmDelete = useCallback(() => {
    removeInstrument(instrument.id);
    setIsDeleteConfirmOpen(false);
  }, [instrument.id, removeInstrument]);

  const handleCancelDelete = useCallback(() => {
    setIsDeleteConfirmOpen(false);
  }, []);

  const getContextMenuOptions = useCallback(() => {
    const cutItselfActive = instrument.cutItself !== undefined
      ? instrument.cutItself
      : (instrument.type === 'singleSample');

    return [
      { label: 'Rename', action: handleRename },
      { label: isSoloed ? 'Unsolo Channel' : 'Solo Channel', action: () => toggleSolo(mixerTrack.id), isActive: isSoloed },
      { label: 'Show in Mixer', action: openMixerAndFocus },
      { type: 'separator' },
      { label: 'Cut Itself', action: handleToggleCutItself, isActive: cutItselfActive },
      { type: 'separator' },
      {
        label: 'Fill Pattern',
        children: [
          { label: 'Fill each 2 steps', action: () => handleFillPattern(2) },
          { label: 'Fill each 4 steps', action: () => handleFillPattern(4) },
          { label: 'Fill each 8 steps', action: () => handleFillPattern(8) },
          { label: 'Fill each 16 steps', action: () => handleFillPattern(16) },
        ]
      },
      { type: 'separator' },
      { label: 'Delete Instrument', action: handleDeleteRequest, danger: true },
    ];
  }, [handleRename, isSoloed, toggleSolo, mixerTrack.id, openMixerAndFocus, handleToggleCutItself, handleFillPattern, handleDeleteRequest, instrument.cutItself, instrument.type]);

  const rowClasses = [
    'instrument-row',
    (isMuted || isMutedByOtherSolo) ? 'instrument-row--muted' : '',
    isSoloed ? 'instrument-row--soloed' : '',
    isPianoRollActive ? 'instrument-row--selected' : '',
    isSelected ? 'instrument-row--channel-selected' : '',
  ].filter(Boolean).join(' ');

  const deleteMessage = useMemo(() => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: '12px',
        background: 'var(--zenith-bg-tertiary)',
        padding: '12px',
        borderRadius: 'var(--zenith-radius-md)',
        border: '1px solid var(--zenith-border-medium)'
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '0.8em', color: 'var(--zenith-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Target</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--zenith-text-primary)', fontWeight: '600' }}>
            <Music size={16} color="var(--zenith-accent-cool)" />
            <span>{instrument.name}</span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '0.8em', color: 'var(--zenith-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Mixer Link</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--zenith-text-primary)' }}>
            <SlidersHorizontal size={16} color="var(--zenith-text-tertiary)" />
            <span>{mixerTrack?.name || 'Unrouted'}</span>
          </div>
        </div>
      </div>

      <div style={{
        display: 'flex',
        gap: '12px',
        background: 'rgba(var(--zenith-error-rgb), 0.12)',
        border: '1px solid rgba(var(--zenith-error-rgb), 0.28)',
        borderRadius: 'var(--zenith-radius-md)',
        padding: '12px'
      }}>
        <AlertTriangle size={20} color="var(--zenith-error)" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <strong style={{ color: 'var(--zenith-error)', fontSize: '0.95em' }}>Destructive Action</strong>
          <span style={{ fontSize: '0.9em', color: 'var(--zenith-text-secondary)', lineHeight: '1.4' }}>
            This will permanently delete the instrument, remove it from all active patterns, and unlink its mixer track.
          </span>
        </div>
      </div>
    </div>
  ), [instrument.name, mixerTrack?.name]);

  return (
    <>
      <div
        className={rowClasses}
        style={{ '--instrument-color': trackColor }}
        onContextMenu={handleContextMenu}
        onClick={handleRowClick}
      >
        {/* 1. Stacked Studio Mute (M) & Solo (S) Buttons */}
        <div className="instrument-row__ms-group">
          <button
            type="button"
            className={`instrument-row__ms-btn instrument-row__ms-btn--mute ${isMuted ? 'is-active' : ''}`}
            onClick={handlePowerLedClick}
            onContextMenu={handlePowerLedContextMenu}
            title={isMuted ? 'Sesi Aç (Mute Kapat)' : 'Sustur (Mute • Sağ/Alt+Tık: Solo)'}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            aria-pressed={isMuted}
          >
            M
          </button>
          <button
            type="button"
            className={`instrument-row__ms-btn instrument-row__ms-btn--solo ${isSoloed ? 'is-active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              toggleSolo(mixerTrack.id);
            }}
            title={isSoloed ? 'Soloyu Kapat' : 'Solo Dinle'}
            aria-label={isSoloed ? 'Unsolo' : 'Solo'}
            aria-pressed={isSoloed}
          >
            S
          </button>
        </div>

        {/* 2. Channel Identity Plate (Color bar + Name -> Click opens Editor) */}
        <div
          className="instrument-row__plate"
          onClick={onEditClick}
          title={`${instrument.name} — Enstrüman editörünü aç (Sağ tık: seçenekler)`}
        >
          <span className="instrument-row__color-bar" />
          <span className="instrument-row__name">{instrument.name}</span>
        </div>

        {/* 3. Precision Pan & Volume Hardware Knobs */}
        <div className="instrument-row__controls">
          <div className="instrument-row__control-item">
            <Knob
              size={24}
              value={mixerTrack.pan}
              onChange={(val) => handleMixerParamChange(mixerTrack.id, 'pan', val)}
              min={-1}
              max={1}
              defaultValue={0}
              bipolar={true}
              valueFormatter={formatPanValue}
              showValue={false}
              aria-label="Pan"
            />
            <span className="instrument-row__control-label">P</span>
          </div>
          <div className="instrument-row__control-item">
            <Knob
              size={24}
              value={mixerTrack.volume}
              onChange={(val) => handleMixerParamChange(mixerTrack.id, 'volume', val)}
              min={-60}
              max={6}
              defaultValue={0}
              valueFormatter={formatDbValue}
              showValue={false}
              aria-label="Volume"
            />
            <span className="instrument-row__control-label">V</span>
          </div>
        </div>

        {/* 4. Multi-Function Mixer Route Control + Piano Roll Trigger */}
        <div className="instrument-row__actions">
          <MixerRouteControl
            instrumentId={instrument.id}
            currentTrackId={instrument.mixerTrackId}
            onOpenInMixer={openMixerAndFocus}
          />
          <button
            type="button"
            className={`instrument-row__action-btn ${isPianoRollActive ? 'instrument-row__action-btn--active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onPianoRollClick?.(e);
            }}
            title="Piano Roll'da Aç"
          >
            <Piano size={14} />
          </button>
        </div>

        {contextMenu && (
          <ChannelContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            options={getContextMenuOptions()}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>

      <ConfirmationModal
        isOpen={isDeleteConfirmOpen}
        title="Delete Instrument?"
        message={deleteMessage}
        confirmText="Delete Forever"
        cancelText="Cancel"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />
    </>
  );
};

export default memo(InstrumentRow);
