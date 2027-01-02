import React, { useState, memo, useCallback, useMemo } from 'react';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { soloHeard, useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import ChannelContextMenu from '@/components/ChannelContextMenu';
import { useLocale } from '@/store/useLocaleStore';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { InstrumentIcon } from '@/components/icons/InstrumentIcons';
import { Knob } from '@/components/controls';
import { MixerRouteControl } from './MixerRouteControl';
import commandManager from '@/lib/commands/CommandManager';
import { FillPatternCommand } from '@/lib/commands/FillPatternCommand';
import { MAX_RACK_DB, rackLevelOf } from '@/lib/audio/rackLevel';
import { setRackLevel } from '@/lib/commands/RackLevelCommand';
import { RenameChannelCommand } from '@/lib/commands/RenameChannelCommand';
import { NameField } from '@/components/common/NameField';
import { HearAllChannelsCommand } from '@/lib/commands/HearAllChannelsCommand';
import { bulkKey, bulkSwitch } from '@/lib/ui/bulkSwitch';
import { mutedOnTheWay } from '@/lib/audio/mixerRoutes';
import { PANEL_IDS } from '@/config/constants';
import { CYCLES, cycleOf } from '@/lib/audio/rowCycles';
import { patternSteps } from '@/lib/automation/automationValues';

const selectUpdateInstrument = (state) => state.updateInstrument;
const selectSetActiveChannelId = (state) => state.setActiveChannelId;
const selectToggleSolo = (state) => state.toggleSolo;

const formatPanValue = (val) => {
  if (Math.abs(val) < 0.02) return 'C';
  const pct = Math.round(Math.abs(val) * 100);
  return val < 0 ? `L ${pct}%` : `R ${pct}%`;
};

const formatDbValue = (val) => {
  if (val <= -59.5) return '-∞ dB';
  return `${val > 0 ? '+' : ''}${val.toFixed(1)} dB`;
};

const Row = ({
  instrument,
  mixerTrack,
  isSelected = false,
  isDropTarget = false,
  onPianoRollClick,
  onEditClick,
  onSelect,
  onMove,
  isRenaming = false,
  onRename,
  editing,
}) => {
  const { t, locale } = useLocale();
  const isTr = locale === 'tr';
  const updateInstrument = useInstrumentsStore(selectUpdateInstrument);
  const setActiveChannelId = useMixerStore(selectSetActiveChannelId);
  const toggleSolo = useMixerStore(selectToggleSolo);

  const isSoloed = useMixerStore(
    useMemo(
      () => (state) => state.soloedChannels?.has(instrument.mixerTrackId) || false,
      [instrument.mixerTrackId]
    )
  );

  // Muted in the mixer, here or further on: this row is not heard, whatever its own M says
  const mutedAt = useMixerStore((state) => mutedOnTheWay(state.mixerTracks, state.mutedChannels, instrument.mixerTrackId));
  const isSilent = mutedAt === instrument.mixerTrackId || mutedAt === 'master';
  const isMutedByOtherSolo = useMixerStore((state) => soloHeard(state)?.has(instrument.mixerTrackId) === false);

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

  const level = rackLevelOf(instrument); // its own, before the mixer: channels that share one of the mixer each have theirs
  const isMuted = Boolean(instrument.isMuted);
  const trackNum = (mixerTrack.id.split('-')[1] || '1').padStart(2, '0');
  const trackColor = mixerTrack.color || 'var(--zenith-accent-cool)';

  const handleContextMenu = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }, []);

  /** Ctrl+click adds a channel to the selection and Shift+click takes the range, anywhere on the row's name or background. */
  const selectWithKeys = useCallback((e) => {
    const how = e.shiftKey ? 'range' : (e.ctrlKey || e.metaKey) ? 'toggle' : null;
    if (!how) return false;
    e.preventDefault();
    e.stopPropagation();
    onSelect(instrument.id, how);
    return true;
  }, [onSelect, instrument.id]);

  const handleLightClick = (e) => {
    e.stopPropagation();
    if (!selectWithKeys(e)) onSelect(instrument.id);
  };

  const handleLightContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onSelect(instrument.id, 'toggle');
  };

  // Several channels can share one of the mixer: a solo is of that one, a mute of this row
  const switches = useMemo(() => {
    const { soloAlone, clearSolo } = useMixerStore.getState();
    const solo = () => toggleSolo(mixerTrack.id), only = () => soloAlone(mixerTrack.id);
    const mute = () => useInstrumentsStore.getState().handleToggleInstrumentMute(instrument.id);
    const all = () => (useInstrumentsStore.getState().instruments.some((each) => each.isMuted) ? commandManager.execute(new HearAllChannelsCommand()) : clearSolo());
    return {
      mute: bulkSwitch({ toggle: (e) => (e.altKey || e.shiftKey ? solo() : mute()), only, all, menu: solo }),
      solo: bulkSwitch({ toggle: solo, only, all: clearSolo }),
    };
  }, [instrument.id, mixerTrack.id, toggleSolo]);

  const openMixerAndFocus = useCallback((targetTrackIdOrEvent) => {
    const resolvedTrackId = typeof targetTrackIdOrEvent === 'string'
      ? targetTrackIdOrEvent
      : mixerTrack.id;
    if (targetTrackIdOrEvent && typeof targetTrackIdOrEvent.stopPropagation === 'function') {
      targetTrackIdOrEvent.stopPropagation();
    }
    setActiveChannelId(resolvedTrackId);
    usePanelsStore.getState().openPanel(PANEL_IDS.MIXER);
  }, [mixerTrack.id, setActiveChannelId]);

  const handleRename = useCallback(() => onRename?.(instrument.id), [onRename, instrument.id]);
  const finishRename = (name) => {
    if (name) commandManager.execute(new RenameChannelCommand(instrument.id, name));
    onRename?.(null);
  };

  const handleToggleCutItself = useCallback(() => {
    const currentValue = instrument.cutItself !== undefined
      ? instrument.cutItself
      : (instrument.type === 'sample' && !instrument.multiSamples?.length);
    updateInstrument(instrument.id, { cutItself: !currentValue });
  }, [instrument.id, instrument.cutItself, instrument.type, instrument.multiSamples, updateInstrument]);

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
    editing.remove(instrument);
    setIsDeleteConfirmOpen(false);
  }, [instrument, editing]);

  const handleCancelDelete = useCallback(() => {
    setIsDeleteConfirmOpen(false);
  }, []);

  const cycle = useArrangementStore((s) => cycleOf(s.patterns[s.activePatternId], instrument.id)) ?? null;
  const period = useArrangementStore((s) => patternSteps(s.patterns[s.activePatternId]));
  const getContextMenuOptions = useCallback(() => {
    const cutItselfActive = instrument.cutItself !== undefined
      ? instrument.cutItself
      : (instrument.type === 'sample' && !instrument.multiSamples?.length);

    // On a selected channel the menu speaks for the whole selection
    const { selectedChannels } = useInstrumentsStore.getState();
    const ids = selectedChannels.includes(instrument.id) ? selectedChannels : [instrument.id];
    const many = ids.length > 1 ? ` (${ids.length})` : '';

    return [
      { label: t('rack.copyNotes') + many, shortcut: 'Ctrl+C', action: () => editing.copy(ids) },
      { label: t('rack.cutNotes') + many, shortcut: 'Ctrl+X', action: () => editing.cut(ids) },
      { label: t('rack.pasteNotes') + many, shortcut: 'Ctrl+V', action: () => editing.paste(ids) },
      { label: t('rack.clearNotes') + many, shortcut: 'Del', action: () => editing.clear(ids) },
      { label: t('rack.shiftLeft') + many, shortcut: 'Ctrl+Shift+←', action: () => editing.shift(ids, -1) },
      { label: t('rack.shiftRight') + many, shortcut: 'Ctrl+Shift+→', action: () => editing.shift(ids, 1) },
      { type: 'separator' },
      { label: t('rack.clone') + many, shortcut: 'Alt+C', action: () => editing.clone(ids) },
      { label: t('rack.cloneNotes') + many, shortcut: 'Alt+Shift+C', action: () => editing.clone(ids, true) },
      { label: t('rack.replace'), action: () => usePanelsStore.getState().setInstrumentPickerOpen(true, instrument.id) },
      { type: 'separator' },
      { label: t('rack.moveUp') + many, shortcut: 'Alt+↑', action: () => onMove?.(instrument.id, -1) },
      { label: t('rack.moveDown') + many, shortcut: 'Alt+↓', action: () => onMove?.(instrument.id, 1) },
      { type: 'separator' },
      { label: isTr ? 'Yeniden adlandır' : 'Rename', shortcut: 'F2', action: handleRename },
      { label: 'Solo', action: () => toggleSolo(mixerTrack.id), isActive: isSoloed },
      { label: isTr ? 'Mikserde göster' : 'Show in Mixer', action: openMixerAndFocus },
      { type: 'separator' },
      ...(instrument.pads ? [] : [
        { label: isTr ? 'Kendini kes' : 'Cut Itself', action: handleToggleCutItself, isActive: cutItselfActive },
        { type: 'separator' },
      ]),
      {
        label: isTr ? 'Patterni doldur' : 'Fill Pattern',
        children: [
          { label: isTr ? 'Her 2 adımda' : 'Fill each 2 steps', action: () => handleFillPattern(2) },
          { label: isTr ? 'Her 4 adımda' : 'Fill each 4 steps', action: () => handleFillPattern(4) },
          { label: isTr ? 'Her 8 adımda' : 'Fill each 8 steps', action: () => handleFillPattern(8) },
          { label: isTr ? 'Her 16 adımda' : 'Fill each 16 steps', action: () => handleFillPattern(16) },
        ]
      },
      {
        label: t('rack.cycle') + many,
        children: [
          { label: t('rack.cycleOff'), action: () => editing.cycle(ids, null), isActive: !cycle },
          ...CYCLES.filter((steps) => steps < period || steps === cycle).map((steps) => ({ label: t('rack.cycleSteps', { steps }), action: () => editing.cycle(ids, steps), isActive: cycle === steps })),
        ]
      },
      { type: 'separator' },
      { label: isTr ? 'Enstrümanı sil' : 'Delete Instrument', action: handleDeleteRequest, danger: true },
    ];
  }, [isTr, t, editing, onMove, instrument.id, handleRename, isSoloed, toggleSolo, mixerTrack.id, openMixerAndFocus, handleToggleCutItself, handleFillPattern, handleDeleteRequest, instrument.cutItself, instrument.type, instrument.pads, cycle, period]);

  const rowClasses = [
    'instrument-row',
    (isMuted || isMutedByOtherSolo || isSilent) ? 'instrument-row--muted' : '',
    isSoloed ? 'instrument-row--soloed' : '',
    isPianoRollActive ? 'instrument-row--selected' : '',
    isSelected ? 'instrument-row--channel-selected' : '',
    isDropTarget ? 'instrument-row--drop-target' : '',
  ].filter(Boolean).join(' ');

  return (
    <>
      <div
        className={rowClasses}
        data-instrument-id={instrument.id}
        style={{ '--instrument-color': trackColor }}
        onContextMenu={handleContextMenu}
        onClick={selectWithKeys}
      >
        {/* 1. Stacked Studio Mute (M) & Solo (S) Buttons */}
        <div className="instrument-row__ms-group">
          <button
            type="button"
            className={`instrument-row__ms-btn instrument-row__ms-btn--mute ${isMuted ? 'is-active' : ''}`}
            {...switches.mute}
            title={`${isTr ? (isMuted ? 'Sesi aç' : 'Sessize al (sağ tık ya da Alt+tık: solo)') : (isMuted ? 'Unmute' : 'Mute (right-click or Alt+click: solo)')}\n${t('mixer.muteHint', { key: bulkKey() })}`}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            aria-pressed={isMuted}
          >
            M
          </button>
          <button
            type="button"
            className={`instrument-row__ms-btn instrument-row__ms-btn--solo ${isSoloed ? 'is-active' : ''}`}
            {...switches.solo}
            title={`${isTr ? (isSoloed ? 'Soloyu kapat' : 'Solo dinle') : (isSoloed ? 'End the solo' : 'Solo')}\n${t('mixer.soloHint', { key: bulkKey() })}`}
            aria-label={isSoloed ? 'Unsolo' : 'Solo'}
            aria-pressed={isSoloed}
          >
            S
          </button>
        </div>

        {/* 2. Channel Identity Plate (Color bar + Name -> Click opens Editor) */}
        <div
          className="instrument-row__plate"
          onClick={(e) => { if (!selectWithKeys(e)) onEditClick(e); }}
          title={`${instrument.name}: ${isTr ? 'çalgıyı aç (sağ tık: seçenekler, Shift+tekerlek: sırasını değiştir)' : 'open the instrument (right-click for options, Shift+wheel to move it)'}`}
        >
          <InstrumentIcon of={instrument} color={trackColor} size={24} />
          {isRenaming
            ? <NameField className="instrument-row__name-input" name={instrument.name} label={t('rack.nameOf', { name: instrument.name })} onDone={finishRename} />
            : <span className="instrument-row__name">{instrument.name}</span>}
        </div>

        {/* 3. Precision Pan & Volume Hardware Knobs */}
        <div className="instrument-row__controls">
          <div className="instrument-row__control-item" title={`${t('rack.panOf', { name: instrument.name })} · ${formatPanValue(level.pan)}`}>
            <Knob
              size={24}
              value={level.pan}
              onChange={(val) => setRackLevel(instrument.id, 'rackPan', val)}
              min={-1}
              max={1}
              defaultValue={0}
              bipolar={true}
              valueFormatter={formatPanValue}
              showValue={false}
              aria-label={t('rack.panOf', { name: instrument.name })}
            />
          </div>
          <div className="instrument-row__control-item" title={`${t('rack.volumeOf', { name: instrument.name })} · ${formatDbValue(level.volume)}`}>
            <Knob
              size={24}
              value={level.volume}
              onChange={(val) => setRackLevel(instrument.id, 'rackVolume', val)}
              min={-60}
              max={MAX_RACK_DB}
              defaultValue={0}
              valueFormatter={formatDbValue}
              showValue={false}
              aria-label={t('rack.volumeOf', { name: instrument.name })}
            />
          </div>
        </div>

        {/* 4. Multi-Function Mixer Route Control + Piano Roll Trigger */}
        <div className="instrument-row__actions">
          <MixerRouteControl
            instrumentId={instrument.id}
            currentTrackId={instrument.mixerTrackId}
            mutedAt={mutedAt}
            onOpenInMixer={openMixerAndFocus}
          />
          <button
            type="button"
            className={`instrument-row__action-btn ${isPianoRollActive ? 'instrument-row__action-btn--active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onPianoRollClick?.(e);
            }}
            title={isTr ? 'Piano Roll’da aç' : 'Open in the Piano Roll'}
          >
            <BrandIcon name="piano-roll" size={16} open={isPianoRollActive} />
          </button>
        </div>

        {/* 5. Selection light, like the one beside each channel in FL Studio */}
        <button
          type="button"
          className="instrument-row__select"
          onClick={handleLightClick}
          onContextMenu={handleLightContextMenu}
          title={t('rack.selectHint')}
          aria-label={t('rack.select', { name: instrument.name })}
          aria-pressed={isSelected}
        />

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
        title={isTr ? `${instrument.name} silinsin mi?` : `Delete ${instrument.name}?`}
        message={isTr ? 'Bütün patternlerdeki notaları da silinir.' : 'Its notes in every pattern go with it.'}
        confirmText={isTr ? 'Sil' : 'Delete'}
        cancelText={isTr ? 'Vazgeç' : 'Cancel'}
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />
    </>
  );
};

/** The track can be gone for a moment, while another project loads: then there is no row. */
const InstrumentRow = (props) => {
  const id = props.instrument?.mixerTrackId;
  const mixerTrack = useMixerStore((state) => state.mixerTracks.find((t) => t.id === id));
  return mixerTrack ? <Row {...props} mixerTrack={mixerTrack} /> : null;
};

export default memo(InstrumentRow);
