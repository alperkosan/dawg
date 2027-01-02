/**
 * MIXER - Studio Console Architecture (Nocturnal Underground)
 *
 * Features:
 * - Pinned Primary Output Meter + Anchored Master Strip (never scrolls away)
 * - Scrollable Bus & Track bays with 1-based hardware channel numbering (01, 02...)
 * - Clean segmented All / Active channel filter & active channel readout
 * - Per-strip FX slot shortcut opening the right-hand Effects Rack
 * - Obsidian ConfirmationModal for channel deletion (no native window.confirm)
 * - Compact console status & shortcut footer bar
 */

import React, { useState, useMemo, useRef, useEffect, useCallback, Suspense, lazy } from 'react';
import { useCompactStudio } from '@/hooks/useCompactStudio';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { busesFedBy } from '@/lib/audio/mixerRoutes';
import { useLocale } from '@/store/useLocaleStore';
import {
  Plus,
  PanelRight,
  Layers,
  AudioLines,
  ChevronDown,
  SlidersHorizontal,
  Box, Columns4,
  Ear,
  Undo2,
  Redo2,
} from 'lucide-react';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { PANEL_IDS } from '@/config/constants';
import { activePanel } from '@/lib/utils/windowManager';
import { usePanelsStore } from '@/store/usePanelsStore';
import { mixerStep, redoMixer, undoMixer, useMixerHistory } from '@/store/mixerHistory';
import { bulkKey } from '@/lib/ui/bulkSwitch';
import { chosenOf, clearSelection, selectChannel, selectChannels, useMixerSelection } from './channelSelection';
import { toggleMutes, toggleSolos } from './channelSwitches';
import { useToast } from '@/providers/ToastProvider';
import { TitleBar } from '@/components/layout/TitleBar';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { MixerChannel } from './components/MixerChannel';
import { EffectsRack } from './components/EffectsRack';
import { MixerPrimaryMeter } from './components/MixerPrimaryMeter';
import { ColorPicker } from './components/ColorPicker';
import { useAnalysisTexts } from './analysis/analysisTexts';
import { useReferenceTexts } from './reference/referenceTexts';
import { ListenAsBar, ListenAsButtons } from './listen/ListenAs';
import { useListenAs } from './listen/useListenAs';
import './Mixer.css';
import { padChannels } from '@/lib/audio/padRoutes';

const SpatialMixer3D = lazy(() => import('./components/SpatialMixer3D'));
const ReferenceView = lazy(() => import('./reference/ReferenceView'));
const AnalysisView = lazy(() => import('./analysis/AnalysisView'));

const NARROW_KEY = 'dawg.mixer.narrow';
const readNarrow = () => { try { return localStorage.getItem(NARROW_KEY) === '1'; } catch { return false; } };

const Mixer = ({ isVisible = true }) => {
  const { t } = useLocale();
  const referenceText = useReferenceTexts(), analysisText = useAnalysisTexts();
  const [speaker, setSpeaker] = useListenAs(isVisible);
  const [viewMode, setViewMode] = useState('2d'); // '2d' | '3d' | 'reference' | 'analysis'
  const isMobile = useCompactStudio();
  const [showEffectsRack, setShowEffectsRack] = useState(!isMobile);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showActiveOnly, setShowActiveOnly] = useState(false);
  const [narrowWanted, setNarrowWanted] = useState(() => readNarrow());
  const isNarrow = narrowWanted && !isMobile;
  const isPicture = viewMode === 'analysis' && !isMobile; // needs all the room there is, and opens an EQ by itself
  const toggleNarrow = () => { setNarrowWanted(!narrowWanted); try { localStorage.setItem(NARROW_KEY, narrowWanted ? '0' : '1'); } catch { /* only for this time then */ } };
  const [pendingDeleteTrack, setPendingDeleteTrack] = useState(null);
  const addMenuRef = useRef(null);
  const instruments = useInstrumentsStore(state => state.instruments);

  // Global color picker state
  const [colorPickerState, setColorPickerState] = useState({
    isOpen: false,
    trackId: null,
    position: { top: 0, left: 0 }
  });

  // Subscribe to mixer tracks array and stable actions
  const mixerTracks = useMixerStore(state => state.mixerTracks);
  const addTrack = useMixerStore(state => state.addTrack);
  const removeTrack = useMixerStore(state => state.removeTrack);
  const setTrackColor = useMixerStore(state => state.setTrackColor);
  const activeChannelId = useMixerStore(state => state.activeChannelId);
  const setActiveChannelId = useMixerStore(state => state.setActiveChannelId);

  // Organize tracks
  const { masterTrack, regularTracks, busTracks } = useMemo(() => {
    const master = mixerTracks.find(tr => tr.type === 'master');
    const tracks = mixerTracks.filter(tr => tr.type === 'track');
    const buses = mixerTracks.filter(tr => tr.type === 'bus');
    return { masterTrack: master, regularTracks: tracks, busTracks: buses };
  }, [mixerTracks]);

  // 1-based index map so channel numbers match Channel Rack routing (01, 02, ...)
  const trackIndexMap = useMemo(() => {
    const map = new Map();
    regularTracks.forEach((tr, idx) => map.set(tr.id, idx + 1));
    busTracks.forEach((tr, idx) => map.set(tr.id, idx + 1));
    return map;
  }, [regularTracks, busTracks]);

  const recordedInto = useArrangementStore(state => [...new Set(state.arrangementClips.filter(c => c.type === 'audio').map(c => c.mixerChannelId || c.channelId))].filter(Boolean).sort().join('\n'));
  const mutedChannels = useMixerStore(state => state.mutedChannels);
  const soloedChannels = useMixerStore(state => state.soloedChannels);

  // Who has something to play: instruments, recordings, other channels
  const routedTrackIds = useMemo(() => {
    const ids = new Set(recordedInto.split('\n'));
    mixerTracks.forEach(track => busesFedBy(track).forEach(id => ids.add(id)));
    (instruments || []).forEach(inst => {
      if (inst?.mixerTrackId) ids.add(inst.mixerTrackId);
      padChannels(inst).forEach(id => ids.add(id));
    });
    return ids;
  }, [instruments, recordedInto, mixerTracks]);

  const activeRegularTracks = useMemo(() => {
    return regularTracks.filter(track => {
      const fxCount = (track.insertEffects || track.effects || []).length;
      const sendsCount = (track.sends || []).length;
      return (
        routedTrackIds.has(track.id) ||
        fxCount > 0 ||
        sendsCount > 0 ||
        mutedChannels.has(track.id) ||
        soloedChannels.has(track.id) ||
        track.id === activeChannelId
      );
    });
  }, [regularTracks, routedTrackIds, activeChannelId, mutedChannels, soloedChannels]);

  const visibleRegularTracks = useMemo(() => {
    if (!showActiveOnly) return regularTracks;
    return activeRegularTracks.length > 0 ? activeRegularTracks : regularTracks.slice(0, 4);
  }, [showActiveOnly, regularTracks, activeRegularTracks]);

  const spatialTracks = useMemo(() => {
    return [...busTracks, ...visibleRegularTracks];
  }, [busTracks, visibleRegularTracks]);

  // Visual left-to-right navigation order: Master -> Buses -> Visible Tracks
  const navOrderedTracks = useMemo(() => {
    return [
      ...(masterTrack ? [masterTrack] : []),
      ...busTracks,
      ...visibleRegularTracks
    ];
  }, [masterTrack, busTracks, visibleRegularTracks]);

  const allTracksOrdered = useMemo(() => {
    return [
      ...(masterTrack ? [masterTrack] : []),
      ...busTracks,
      ...regularTracks
    ];
  }, [masterTrack, regularTracks, busTracks]);

  const activeTrack = useMemo(
    () => mixerTracks.find(tr => tr.id === activeChannelId) || masterTrack,
    [mixerTracks, activeChannelId, masterTrack]
  );

  const chosenIds = useMixerSelection(state => state.ids);
  const chosen = useMemo(() => new Set(chosenOf(chosenIds, mixerTracks)), [chosenIds, mixerTracks]);

  const activeTrackFxCount = (activeTrack?.insertEffects || activeTrack?.effects || []).length;

  const activeChannelBadge = useMemo(() => {
    if (!activeTrack) return '';
    if (activeTrack.type === 'master') return 'M';
    const num = trackIndexMap.get(activeTrack.id);
    if (activeTrack.type === 'bus') return num ? `B${num}` : 'BUS';
    return num ? String(num).padStart(2, '0') : '--';
  }, [activeTrack, trackIndexMap]);

  // Close add menu on outside click
  useEffect(() => {
    if (!showAddMenu) return;
    const handleClickOutside = (event) => {
      if (addMenuRef.current && !addMenuRef.current.contains(event.target)) {
        setShowAddMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showAddMenu]);

  const navigateChannel = useCallback((direction) => {
    const currentIndex = navOrderedTracks.findIndex(tr => tr.id === activeChannelId);
    if (currentIndex === -1) return;
    const newIndex = currentIndex + direction;
    if (newIndex >= 0 && newIndex < navOrderedTracks.length) {
      setActiveChannelId(navOrderedTracks[newIndex].id);
    }
  }, [navOrderedTracks, activeChannelId, setActiveChannelId]);

  const handleChannelClick = useCallback((trackId) => (event) => {
    if (event?.type === 'color-picker') {
      const { rect } = event;
      const pickerWidth = 172;
      const pickerHeight = 130;

      let left = rect.left - 2;
      let top = rect.bottom + 2;

      const maxLeft = window.innerWidth - pickerWidth - 4;
      const maxTop = window.innerHeight - pickerHeight - 4;
      left = Math.max(4, Math.min(left, maxLeft));

      if (top + pickerHeight > window.innerHeight - 4) {
        top = rect.top - pickerHeight - 2;
      }
      top = Math.max(4, Math.min(top, maxTop));

      setColorPickerState({
        isOpen: true,
        trackId,
        position: { top, left }
      });
    } else if (!event) {
      setActiveChannelId(trackId); // a control of the strip: what is chosen with it stays
    } else {
      selectChannel(trackId, event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'only', navOrderedTracks.map(({ id }) => id));
    }
  }, [setActiveChannelId, navOrderedTracks]);

  const handleOpenEffectsRack = useCallback(() => {
    setShowEffectsRack(true);
  }, []);

  const openEffectsOf = useCallback((trackId) => {
    setActiveChannelId(trackId);
    setShowEffectsRack(true);
  }, [setActiveChannelId]);

  const openMasterEffects = useCallback(() => {
    if (masterTrack) openEffectsOf(masterTrack.id);
  }, [masterTrack, openEffectsOf]);

  const handleColorSelect = useCallback((color) => {
    if (colorPickerState.trackId) {
      mixerStep({ what: 'color', id: colorPickerState.trackId }, () => setTrackColor(colorPickerState.trackId, color));
      setColorPickerState(prev => ({ ...prev, isOpen: false }));
    }
  }, [colorPickerState.trackId, setTrackColor]);

  const handleColorPickerClose = useCallback(() => {
    setColorPickerState(prev => ({ ...prev, isOpen: false }));
  }, []);

  // Undo and redo say what they did: the channel may be out of sight
  const { showToast } = useToast();
  const lastStep = useMixerHistory(state => state.past.at(-1));
  const nextStep = useMixerHistory(state => state.future[0]);
  const nameOf = useCallback((step) => t(`mixer.step.${step.what}`, { name: step.name }), [t]);
  const goBack = useCallback((forward = false) => {
    const step = forward ? redoMixer() : undoMixer();
    showToast(step ? t(forward ? 'mixer.redone' : 'mixer.undone', { what: nameOf(step) }) : t(forward ? 'mixer.noRedo' : 'mixer.noUndo'), 'info', 2200);
  }, [showToast, t, nameOf]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (
        e.target.tagName === 'INPUT' ||
        e.target.tagName === 'TEXTAREA' ||
        e.target.tagName === 'SELECT'
      ) {
        return false;
      }
      // The keys belong to the window touched last, and with Ctrl or Alt to the whole studio
      if (!isMobile && activePanel(usePanelsStore.getState()) !== PANEL_IDS.MIXER) return false;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        goBack(e.shiftKey || e.key.toLowerCase() === 'y');
        return true;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectChannels(visibleRegularTracks.map(({ id }) => id));
        return true;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
      if (e.key === 'Escape' && chosen.size) {
        e.preventDefault();
        clearSelection();
        return true;
      }

      const currentTrack = mixerTracks.find(tr => tr.id === activeChannelId);
      if (!currentTrack) return false;
      if (e.repeat && ['m', 's', 'delete', 'backspace'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        return true;
      }

      switch (e.key.toLowerCase()) {
        case 'm':
          e.preventDefault();
          toggleMutes(activeChannelId);
          return true;

        case 's':
          if (currentTrack.type !== 'master') {
            e.preventDefault();
            toggleSolos(activeChannelId);
            return true;
          }
          break;

        case 'delete':
        case 'backspace':
          if (currentTrack.type !== 'master') {
            e.preventDefault();
            setPendingDeleteTrack(currentTrack);
          }
          return true;

        case 'arrowleft':
          e.preventDefault();
          navigateChannel(-1);
          return true;

        case 'arrowright':
          e.preventDefault();
          navigateChannel(1);
          return true;

        default:
          break;
      }
      return false;
    };

    ShortcutManager.registerContext('MIXER', SHORTCUT_PRIORITY.CONTEXTUAL + 2, { // before the arrangement, which takes S and M whenever it is open
      onKeyDown: handleKeyDown
    });

    return () => ShortcutManager.unregisterContext('MIXER');
  }, [activeChannelId, mixerTracks, isMobile, navigateChannel, goBack, chosen, visibleRegularTracks]);

  const handleConfirmDelete = useCallback(() => {
    if (pendingDeleteTrack) {
      mixerStep({ what: 'remove', id: pendingDeleteTrack.id }, () => removeTrack(pendingDeleteTrack.id));
      setPendingDeleteTrack(null);
      showToast(t('mixer.removed', { name: pendingDeleteTrack.name }), 'info', 4000);
    }
  }, [pendingDeleteTrack, removeTrack, showToast, t]);

  const handleAddTrack = () => {
    mixerStep({ what: 'add' }, () => addTrack('track'));
    setShowAddMenu(false);
  };

  const handleAddBus = () => {
    mixerStep({ what: 'add' }, () => addTrack('bus'));
    setShowAddMenu(false);
  };

  return (
    <div className={`mixer-2 ${isMobile ? 'mixer-2--mobile' : ''} ${isNarrow ? 'mixer-2--narrow' : ''}`}>
      {/* Console Header */}
      <TitleBar icon="mixer" title={t('toolbar.mixer')} className="mixer-2__bar">
        <div className="tb-side tb-side--main">
          {/* A/B View Mode Switch: 2D Console | 3D Spatial Stage */}
          {!isMobile && (
            <div className="tb-group fp-nodrag" role="tablist" aria-label={t('mixer.viewGroup')}>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === '2d'}
                className={`tb-btn ${viewMode === '2d' ? 'is-active' : ''}`}
                onClick={() => setViewMode('2d')}
                title={t('mixer.view2d')}
              >
                <SlidersHorizontal size={14} />
                <span>2D</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === '3d'}
                className={`tb-btn ${viewMode === '3d' ? 'is-active' : ''}`}
                onClick={() => {
                  setViewMode('3d');
                  if (activeRegularTracks.length > 0 && activeRegularTracks.length < regularTracks.length) {
                    setShowActiveOnly(true);
                  }
                }}
                title={t('mixer.view3d')}
              >
                <Box size={14} />
                <span>3D</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'reference'}
                className={`tb-btn ${viewMode === 'reference' ? 'is-active' : ''}`}
                onClick={() => setViewMode('reference')}
                title={referenceText.tabHint}
              >
                <Ear size={14} />
                <span>{referenceText.tab}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'analysis'}
                className={`tb-btn ${viewMode === 'analysis' ? 'is-active' : ''}`}
                onClick={() => setViewMode('analysis')}
                title={analysisText.tabHint}
              >
                <AudioLines size={14} />
                <span>{analysisText.tab}</span>
              </button>
            </div>
          )}

          <div className="tb-group fp-nodrag">
            <button type="button" className="tb-btn" disabled={!lastStep} onClick={() => goBack()} aria-label={t('mixer.undo')} title={`${t('mixer.undo')} (Ctrl+Z)${lastStep ? `: ${nameOf(lastStep)}` : ''}`}>
              <Undo2 size={15} />
            </button>
            <button type="button" className="tb-btn" disabled={!nextStep} onClick={() => goBack(true)} aria-label={t('mixer.redo')} title={`${t('mixer.redo')} (Ctrl+Y)${nextStep ? `: ${nameOf(nextStep)}` : ''}`}>
              <Redo2 size={15} />
            </button>
          </div>

          {/* Segmented Filter: All | Active */}
          {!isMobile && (
            <div className="tb-group mixer-2__filter fp-nodrag" role="tablist" aria-label={t('mixer.filter')}>
              <button
                type="button"
                role="tab"
                aria-selected={!showActiveOnly}
                className={`tb-btn is-toggle ${!showActiveOnly ? 'is-on' : ''}`}
                onClick={() => setShowActiveOnly(false)}
              >
                <span>{t('fx.all')}</span>
                <span className="tb-count">{regularTracks.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={showActiveOnly}
                className={`tb-btn is-toggle ${showActiveOnly ? 'is-on' : ''}`}
                onClick={() => setShowActiveOnly(true)}
                title={t('mixer.activeOnlyTitle')}
              >
                <span>{t('mixer.activeOnly')}</span>
                <span className="tb-count">{activeRegularTracks.length}</span>
              </button>
              {viewMode === '2d' && (
                <button
                  type="button"
                  className={`tb-btn ${isNarrow ? 'is-active' : ''}`}
                  aria-pressed={isNarrow}
                  aria-label={t('mixer.narrow')}
                  onClick={toggleNarrow}
                  title={t('mixer.narrowHint')}
                >
                  <Columns4 size={15} />
                </button>
              )}
            </div>
          )}

          {/* Add Track / Bus Menu */}
          <div className="mixer-2__add-channel-container fp-nodrag" ref={addMenuRef}>
            <button
              type="button"
              className={`tb-btn ${showAddMenu ? 'is-open' : ''}`}
              onClick={() => setShowAddMenu(prev => !prev)}
            >
              <Plus size={15} />
              <span>{isMobile ? t('mixer.add') : t('mixer.addChannel')}</span>
              <ChevronDown size={11} className="mixer-2__btn-caret" />
            </button>
            {showAddMenu && (
              <div className="mixer-2__add-menu">
                <button
                  type="button"
                  className="mixer-2__add-menu-item"
                  onClick={handleAddTrack}
                >
                  <AudioLines size={14} />
                  <div className="mixer-2__add-menu-info">
                    <div className="mixer-2__add-menu-title">{t('mixer.audioTrack')}</div>
                    <div className="mixer-2__add-menu-desc">{t('mixer.audioTrackDesc')}</div>
                  </div>
                </button>
                <button
                  type="button"
                  className="mixer-2__add-menu-item"
                  onClick={handleAddBus}
                >
                  <Layers size={14} />
                  <div className="mixer-2__add-menu-info">
                    <div className="mixer-2__add-menu-title">{t('mixer.busChannel')}</div>
                    <div className="mixer-2__add-menu-desc">{t('mixer.busChannelDesc')}</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="tb-side mixer-2__bar-end">
          {!isMobile && <ListenAsButtons speaker={speaker} onChoose={setSpeaker} />}

          {/* Active Channel Indicator Chip */}
          {activeTrack && !isMobile && (
            <div className="mixer-2__active-chip" title={t('mixer.chosen', { name: activeTrack.name })}>
              <span
                className="mixer-2__active-chip-dot"
                style={{ backgroundColor: activeTrack.color || 'var(--zenith-accent-hot)' }}
              />
              <span className="mixer-2__active-chip-idx">{activeChannelBadge}</span>
              <span className="mixer-2__active-chip-name">{activeTrack.name}</span>
            </div>
          )}

          {/* Clearly labeled FX Rack Toggle */}
          <button
            type="button"
            className={`tb-btn is-toggle fp-nodrag ${showEffectsRack ? 'is-on' : ''}`}
            aria-pressed={showEffectsRack}
            onClick={() => setShowEffectsRack(prev => !prev)}
            title={t('mixer.toggleFx')}
          >
            <PanelRight size={15} />
            <span>FX Rack</span>
            {activeTrackFxCount > 0 && (
              <span className="tb-count">{activeTrackFxCount}</span>
            )}
          </button>
        </div>
      </TitleBar>

      {speaker !== 'normal' && (
        <ListenAsBar speaker={speaker} tracks={regularTracks} onClose={() => setSpeaker('normal')} onOpenChannel={openEffectsOf} />
      )}

      {/* Main Console Body */}
      <div className="mixer-2__content">
        {/* Left: Primary Output Meter Dock (Pinned) */}
        {!isMobile && !isPicture && (
          <div className="mixer-2__primary-panel">
            <MixerPrimaryMeter activeTrack={activeTrack} masterTrack={masterTrack} />
          </div>
        )}

        {/* Anchored Master Strip (Never scrolls out of view) */}
        {masterTrack && !isPicture && (
          <div className="mixer-2__master-dock">
            <MixerChannel
              key={masterTrack.id}
              trackId={masterTrack.id}
              allTracks={allTracksOrdered}
              activeTrackId={activeChannelId}
              isActive={activeChannelId === masterTrack.id}
              isMaster={true}
              onClick={handleChannelClick(masterTrack.id)}
              onOpenEffectsRack={handleOpenEffectsRack}
              isVisible={isVisible}
            />
          </div>
        )}

        {/* Center Bay: A (2D Console Strips) <-> B (3D Spatial Soundstage) */}
        {viewMode === 'reference' && !isMobile ? (
          <Suspense fallback={<div className="mixer-2__3d-loading" />}>
            <ReferenceView onOpenMaster={openMasterEffects} />
          </Suspense>
        ) : viewMode === 'analysis' && !isMobile ? (
          <Suspense fallback={<div className="mixer-2__3d-loading" />}>
            <AnalysisView />
          </Suspense>
        ) : viewMode === '3d' && !isMobile ? (
          <Suspense
            fallback={
              <div className="mixer-2__3d-loading">
                <span>{t('mixer.view3dLoading')}</span>
              </div>
            }
          >
            <SpatialMixer3D
              tracks={spatialTracks}
              trackIndexMap={trackIndexMap}
              activeChannelId={activeChannelId}
              onSelectChannel={setActiveChannelId}
              isVisible={isVisible}
            />
          </Suspense>
        ) : (
          <div className="mixer-2__channels-container">
            <div className="mixer-2__channels">
              {/* Bus Channels */}
              {busTracks.length > 0 && (
                <>
                  <div className="mixer-2__separator">
                    <div className="mixer-2__separator-label">{t('mixer.buses')}</div>
                    <div className="mixer-2__separator-line" />
                  </div>
                  {busTracks.map(track => (
                    <MixerChannel
                      key={track.id}
                      trackId={track.id}
                      channelNumber={trackIndexMap.get(track.id)}
                      allTracks={allTracksOrdered}
                      activeTrackId={activeChannelId}
                      isActive={activeChannelId === track.id}
                  isSelected={chosen.has(track.id)}
                      isMaster={false}
                      isNarrow={isNarrow}
                      onClick={handleChannelClick(track.id)}
                      onOpenEffectsRack={handleOpenEffectsRack}
                      isVisible={isVisible}
                    />
                  ))}
                </>
              )}

              {/* Regular Tracks */}
              <div className="mixer-2__separator">
                <div className="mixer-2__separator-label">{t('mixer.tracks')}</div>
                <div className="mixer-2__separator-line" />
              </div>
              {visibleRegularTracks.map(track => (
                <MixerChannel
                  key={track.id}
                  trackId={track.id}
                  channelNumber={trackIndexMap.get(track.id)}
                  allTracks={allTracksOrdered}
                  activeTrackId={activeChannelId}
                  isActive={activeChannelId === track.id}
                  isSelected={chosen.has(track.id)}
                  isMaster={false}
                  isNarrow={isNarrow}
                  onClick={handleChannelClick(track.id)}
                  onOpenEffectsRack={handleOpenEffectsRack}
                  isVisible={isVisible}
                />
              ))}
            </div>
          </div>
        )}

        {/* Right: Effects Rack Panel */}
        {showEffectsRack && !isPicture && (
          <div className={`mixer-2__effects-panel ${isMobile ? 'mixer-2__effects-panel--mobile' : ''}`}>
            {isMobile && (
              <button
                type="button"
                className="mixer-2__mobile-close-btn"
                onClick={() => setShowEffectsRack(false)}
              >
                {t('mixer.closeRack')}
              </button>
            )}
            <EffectsRack track={activeTrack} onRemoveTrack={setPendingDeleteTrack} />
          </div>
        )}
      </div>

      {/* Bottom Console Status & Shortcut Footer */}
      {!isMobile && (
        <div className="mixer-2__footer">
          <div className="mixer-2__footer-shortcuts">
            <span><kbd>M</kbd> {t('mixer.mute')}</span>
            <span><kbd>S</kbd> {t('mixer.solo')}</span>
            <span><kbd>←→</kbd> {t('mixer.navigate')}</span>
            <span><kbd>Del</kbd> {t('mixer.remove')}</span>
            <span><kbd>{t('mixer.chooseKey', { key: bulkKey() })}</kbd> {t('mixer.choose')}</span>
            <span><kbd>{t('mixer.doubleClick')}</kbd> 0 dB</span>
            <span><kbd>{t('mixer.shiftDrag')}</kbd> {t('mixer.fine')}</span>
          </div>
          <div className="mixer-2__footer-stats">
            {chosen.size > 0 && <span className="mixer-2__footer-chosen">{t('mixer.chosen', { count: chosen.size })} <kbd>Esc</kbd></span>}
            <span>{visibleRegularTracks.length}/{regularTracks.length} {t('mixer.channels')}</span>
            {busTracks.length > 0 && <span>{busTracks.length} bus</span>}
          </div>
        </div>
      )}

      {/* Global Color Picker */}
      <ColorPicker
        isOpen={colorPickerState.isOpen}
        position={colorPickerState.position}
        currentColor={mixerTracks.find(tr => tr.id === colorPickerState.trackId)?.color}
        onColorSelect={handleColorSelect}
        onClose={handleColorPickerClose}
      />

      {/* Obsidian Delete Confirmation Modal */}
      <ConfirmationModal
        isOpen={Boolean(pendingDeleteTrack)}
        title={t('mixer.removeTitle')}
        message={pendingDeleteTrack ? t('mixer.removeAsk', { name: pendingDeleteTrack.name }) : ''}
        confirmText={t('mixer.remove')}
        cancelText={t('mixer.removeCancel')}
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDeleteTrack(null)}
      />
    </div>
  );
};

export default Mixer;
