/**
 * Instrument Editor Panel
 * Studio-grade resizable drawer for editing instruments with:
 * - AI obsidian hardware category badges
 * - Live note audition (C4) & inline rename
 * - Musical safe Randomize / Reset + A/B snapshot comparison + Copy/Paste
 * - Real channel insert FX tab, Presets, Automation & Modulation
 * - Full TR / EN localization
 */

import { useEffect, useState, useRef, useCallback } from 'react';
import {
  Dices,
  RotateCcw,
  GitCompareArrows,
  Undo2,
  Redo2,
  Save,
  Undo,
  X,
  Volume2,
  Copy,
  ClipboardPaste,
  Trash2,
  Sliders,
  Sparkles,
  Activity,
  GitBranch,
  FolderOpen,
  Edit3,
  Check,
  HelpCircle,
  Download,
  ArrowLeftRight,
  PanelRight,
  Maximize2,
} from 'lucide-react';
import useInstrumentEditorStore from '../../store/useInstrumentEditorStore';
import { useInstrumentsStore } from '../../store/useInstrumentsStore';
import { useMixerStore } from '../../store/useMixerStore';
import { useArrangementStore } from '../../store/useArrangementStore';
import { useLocale } from '../../store/useLocaleStore';
import { INSTRUMENT_CATEGORY_ICONS } from '../../config/brandAssets';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import VASynthEditorV2 from './components/editors/VASynthEditorV2';
import ZenithSynthEditor from './components/editors/ZenithSynthEditor';
import MultiSampleEditor from './components/editors/MultiSampleEditor';
import DrumSamplerEditor from './components/editors/DrumSamplerEditor';
import { ForgeSynthUI } from './ForgeSynthUI';
import PresetBrowser from './components/PresetBrowser';
import InstrumentEffectsPanel from './components/InstrumentEffectsPanel';
import ModulationMatrix from './components/ModulationMatrix';
import AutomationSettingsPanel from '../piano_roll_v7/components/AutomationSettingsPanel';
import ConfirmationModal from '../../components/common/ConfirmationModal';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import './InstrumentEditorPanel.css';

function getInstrumentBadgeSrc(instrumentData) {
  if (!instrumentData) return INSTRUMENT_CATEGORY_ICONS.sampler;
  const { type, multiSamples } = instrumentData;
  if (type === 'vasynth' || type === 'synth') return INSTRUMENT_CATEGORY_ICONS.vaSynth;
  if (type === 'zenith') return INSTRUMENT_CATEGORY_ICONS.zenithSynth;
  if (type === 'sample' && multiSamples && multiSamples.length > 0) {
    return INSTRUMENT_CATEGORY_ICONS.multiSampler;
  }
  return INSTRUMENT_CATEGORY_ICONS.sampler;
}

const InstrumentEditorPanel = () => {
  const { t } = useLocale();
  const {
    isOpen,
    instrumentId,
    instrumentData,
    activeTab,
    isDirty,
    closeEditor,
    setActiveTab,
    updateParameter,
    save,
    revert,
    canUndo,
    canRedo,
    undo,
    redo,
  } = useInstrumentEditorStore();

  const instruments = useInstrumentsStore((state) => state.instruments);
  const getInstrument = useCallback((id) => instruments.find((inst) => inst.id === id), [instruments]);
  const updateInstrument = useInstrumentsStore((state) => state.updateInstrument);
  const mixerTracks = useMixerStore((state) => state.mixerTracks);
  const activePatternId = useArrangementStore((state) => state.activePatternId);

  // Layout mode: 'dialog' (centered studio window, default) or 'drawer' (docked right)
  const [layoutMode, setLayoutMode] = useState(() => {
    try {
      const saved = localStorage.getItem('instrumentEditorLayoutMode');
      return saved === 'drawer' ? 'drawer' : 'dialog';
    } catch {
      return 'dialog';
    }
  });

  const toggleLayoutMode = () => {
    setLayoutMode((prev) => {
      const next = prev === 'dialog' ? 'drawer' : 'dialog';
      try {
        localStorage.setItem('instrumentEditorLayoutMode', next);
      } catch { /* ignore */ }
      return next;
    });
  };

  // Resizable drawer width (used in 'drawer' mode)
  const MIN_WIDTH = 480;
  const MAX_WIDTH = 960;
  const [panelWidth, setPanelWidth] = useState(() => {
    try {
      const saved = localStorage.getItem('instrumentEditorPanelWidth');
      const parsed = saved ? JSON.parse(saved) : 680;
      return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Number(parsed) || 680));
    } catch {
      return 680;
    }
  });
  const [isResizing, setIsResizing] = useState(false);
  const panelRef = useRef(null);

  // Inline rename state
  const [isRenaming, setIsRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  // Live audition state
  const [isAuditioning, setIsAuditioning] = useState(false);
  const auditionTimerRef = useRef(null);

  // Copy/Paste state
  const [copiedParams, setCopiedParams] = useState(null);
  const [showCopyNotification, setShowCopyNotification] = useState(false);

  // A/B comparison state
  const [slotA, setSlotA] = useState(null);
  const [slotB, setSlotB] = useState(null);
  const [activeSlot, setActiveSlot] = useState('A');
  const [showABPanel, setShowABPanel] = useState(false);

  // Confirmation modal state
  const [confirmationModal, setConfirmationModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: '',
    cancelText: '',
    variant: 'default',
    onConfirm: null,
  });

  // Mobile detection
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Resize drag handler
  const handleResizeStart = (e) => {
    e.preventDefault();
    setIsResizing(true);
  };

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e) => {
      const newWidth = window.innerWidth - e.clientX;
      setPanelWidth(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, newWidth)));
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      try {
        localStorage.setItem('instrumentEditorPanelWidth', JSON.stringify(panelWidth));
      } catch { /* ignore */ }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing, panelWidth]);

  // Sync instrument data when opened
  useEffect(() => {
    if (instrumentId && !instrumentData) {
      const instrument = getInstrument(instrumentId);
      if (instrument) {
        useInstrumentEditorStore.getState().openEditor(instrumentId, instrument);
      }
    }
  }, [instrumentId, instrumentData, getInstrument]);

  // Reset rename draft when switching instruments
  useEffect(() => {
    setIsRenaming(false);
    setNameDraft(instrumentData?.name || '');
  }, [instrumentId, instrumentData?.name]);

  // Cleanup audition timeout
  useEffect(() => {
    return () => {
      if (auditionTimerRef.current) clearTimeout(auditionTimerRef.current);
    };
  }, []);

  // Push parameter update to both editor store & live audio engine
  const syncLiveParam = useCallback((key, value) => {
    updateParameter(key, value);
    if (!instrumentId) return;
    const engine = AudioEngineGlobal.get();
    const audioInst = engine?.instruments?.get(instrumentId);
    if (audioInst && typeof audioInst.updateParameters === 'function') {
      audioInst.updateParameters({ [key]: value });
    }
  }, [instrumentId, updateParameter]);

  // Live note audition (C4)
  const triggerAuditionStart = useCallback(() => {
    if (!instrumentId) return;
    const engine = AudioEngineGlobal.get();
    if (!engine) return;
    if (auditionTimerRef.current) clearTimeout(auditionTimerRef.current);
    engine.auditionNoteOn?.(instrumentId, 60, 0.85);
    setIsAuditioning(true);
  }, [instrumentId]);

  const triggerAuditionStop = useCallback(() => {
    if (!instrumentId || !isAuditioning) return;
    const engine = AudioEngineGlobal.get();
    engine?.auditionNoteOff?.(instrumentId, 60);
    setIsAuditioning(false);
  }, [instrumentId, isAuditioning]);

  // Inline rename handlers
  const handleStartRename = () => {
    setNameDraft(instrumentData?.name || '');
    setIsRenaming(true);
  };

  const handleCommitRename = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && instrumentId && trimmed !== instrumentData?.name) {
      updateInstrument(instrumentId, { name: trimmed });
      updateParameter('name', trimmed);
    }
    setIsRenaming(false);
  };

  // Mixer channel routing change
  const handleMixerChannelChange = (newChannelId) => {
    if (!instrumentId) return;
    updateInstrument(instrumentId, { mixerTrackId: newChannelId });
    updateParameter('mixerTrackId', newChannelId);
    const engine = AudioEngineGlobal.get();
    engine?.routeInstrumentToInsert?.(instrumentId, newChannelId);
  };

  // Safe musical parameter randomization (never corrupts routing/sample boundaries)
  const handleRandomize = () => {
    setConfirmationModal({
      isOpen: true,
      title: t('instEd.randomize'),
      message: t('instEd.randomizeMsg'),
      confirmText: t('instEd.confirm'),
      cancelText: t('instEd.cancel'),
      variant: 'warning',
      onConfirm: () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        if (!instrumentData) return;

        const updates = {
          filterCutoff: Math.round(350 + Math.random() * 14000),
          filterResonance: Number((0.5 + Math.random() * 8).toFixed(1)),
          attack: Math.round(Math.random() * 180),
          decay: Math.round(80 + Math.random() * 900),
          sustain: Math.round(25 + Math.random() * 75),
          release: Math.round(40 + Math.random() * 800),
        };

        if (instrumentData.type === 'sample') {
          updates.pitchOffset = Math.round(Math.random() * 12 - 6);
          updates.bassBoost = Math.round(Math.random() * 45);
        } else {
          updates.detune = Math.round(Math.random() * 24 - 12);
        }

        Object.entries(updates).forEach(([key, value]) => syncLiveParam(key, value));
      },
    });
  };

  // Safe instrument-aware reset
  const handleReset = () => {
    setConfirmationModal({
      isOpen: true,
      title: t('instEd.reset'),
      message: t('instEd.resetMsg'),
      confirmText: t('instEd.confirm'),
      cancelText: t('instEd.cancel'),
      variant: 'warning',
      onConfirm: () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        if (!instrumentData) return;

        const defaults =
          instrumentData.type === 'sample'
            ? {
                volume: 0,
                pan: 0,
                pitchOffset: 0,
                attack: 5,
                decay: 100,
                sustain: 100,
                release: 50,
                filterType: 'lowpass',
                filterCutoff: 20000,
                filterResonance: 1,
                filterEnvAmount: 0,
                bassBoost: 0,
                sampleStart: 0,
                sampleEnd: 1,
                loop: false,
                cutItself: false,
                precomputed: { reverse: false, normalize: false, reversePolarity: false },
              }
            : {
                gain: 0.75,
                pan: 0,
                detune: 0,
                attack: 0.01,
                decay: 0.15,
                sustain: 0.7,
                release: 0.3,
                filterCutoff: 12000,
                filterResonance: 1,
              };

        Object.entries(defaults).forEach(([key, value]) => syncLiveParam(key, value));
      },
    });
  };

  // A/B comparison handlers
  const handleSaveToSlot = (slot) => {
    if (!instrumentData) return;
    const params = { ...instrumentData };
    delete params.id;
    delete params.name;
    delete params.mixerTrackId;
    delete params.audioBuffer;

    const snapshot = { params, timestamp: Date.now() };
    if (slot === 'A') setSlotA(snapshot);
    else setSlotB(snapshot);
  };

  const handleLoadSlot = useCallback((slot) => {
    const snapshot = slot === 'A' ? slotA : slotB;
    if (!snapshot) return;
    Object.entries(snapshot.params).forEach(([key, value]) => syncLiveParam(key, value));
    setActiveSlot(slot);
  }, [slotA, slotB, syncLiveParam]);

  const handleToggleAB = useCallback(() => {
    handleLoadSlot(activeSlot === 'A' ? 'B' : 'A');
  }, [activeSlot, handleLoadSlot]);

  const handleClearSlot = (slot) => {
    if (slot === 'A') setSlotA(null);
    else setSlotB(null);
  };

  // Copy/Paste handlers
  const handleCopyParameters = useCallback(() => {
    if (!instrumentData) return;
    const paramsToCopy = { ...instrumentData };
    delete paramsToCopy.id;
    delete paramsToCopy.name;
    delete paramsToCopy.mixerTrackId;
    delete paramsToCopy.audioBuffer;

    setCopiedParams({
      type: instrumentData.type,
      timestamp: Date.now(),
      params: paramsToCopy,
    });
    setShowCopyNotification(true);
    setTimeout(() => setShowCopyNotification(false), 2000);
  }, [instrumentData]);

  const applyPaste = useCallback((params) => {
    Object.entries(params).forEach(([key, value]) => syncLiveParam(key, value));
  }, [syncLiveParam]);

  const handlePasteParameters = useCallback(() => {
    if (!copiedParams || !instrumentData) return;

    if (copiedParams.type !== instrumentData.type) {
      setConfirmationModal({
        isOpen: true,
        title: t('instEd.paste'),
        message: `${copiedParams.type} → ${instrumentData.type}`,
        confirmText: t('instEd.confirm'),
        cancelText: t('instEd.cancel'),
        variant: 'warning',
        onConfirm: () => {
          setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
          applyPaste(copiedParams.params);
        },
      });
      return;
    }
    applyPaste(copiedParams.params);
  }, [copiedParams, instrumentData, applyPaste, t]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e) => {
      const isTyping = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT';

      if (e.key === 'Escape') {
        if (isRenaming) {
          setIsRenaming(false);
        } else {
          closeEditor();
        }
        return true;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 't') {
        e.preventDefault();
        if (slotA && slotB) handleToggleAB();
        return true;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !isTyping) {
        e.preventDefault();
        handleCopyParameters();
        return true;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !isTyping) {
        e.preventDefault();
        handlePasteParameters();
        return true;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !isTyping) {
        e.preventDefault();
        if (canUndo()) undo();
        return true;
      }

      if ((((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z') || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y')) && !isTyping) {
        e.preventDefault();
        if (canRedo()) redo();
        return true;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
        return true;
      }

      return false;
    };

    ShortcutManager.registerContext('INSTRUMENT_EDITOR', SHORTCUT_PRIORITY.SYSTEM, {
      onKeyDown: handleKeyDown,
    });
    return () => ShortcutManager.unregisterContext('INSTRUMENT_EDITOR');
  }, [isOpen, isRenaming, closeEditor, canUndo, canRedo, undo, redo, save, handleCopyParameters, handlePasteParameters, handleToggleAB, slotA, slotB]);

  if (!isOpen || !instrumentData) {
    return null;
  }

  const getEditorComponent = () => {
    const { type, multiSamples } = instrumentData;

    if (type === 'vasynth') return <VASynthEditorV2 instrumentData={instrumentData} />;
    if (type === 'zenith') return <ZenithSynthEditor instrumentData={instrumentData} />;
    if (type === 'sample') {
      return multiSamples && multiSamples.length > 0 ? (
        <MultiSampleEditor instrumentData={instrumentData} />
      ) : (
        <DrumSamplerEditor instrumentData={instrumentData} />
      );
    }
    if (type === 'synth') return <ForgeSynthUI instrument={instrumentData} />;

    return (
      <div className="editor-placeholder">
        <HelpCircle size={40} className="editor-placeholder__icon" />
        <div className="editor-placeholder__text">Unknown instrument type: {type}</div>
      </div>
    );
  };

  const tabs = [
    { id: 'main', label: t('instEd.tabMain'), icon: Sliders },
    { id: 'presets', label: t('instEd.tabPresets'), icon: FolderOpen },
    { id: 'effects', label: t('instEd.tabEffects'), icon: Sparkles },
    { id: 'automation', label: t('instEd.tabAutomation'), icon: Activity },
    { id: 'modulation', label: t('instEd.tabModulation'), icon: GitBranch },
  ];

  const badgeSrc = getInstrumentBadgeSrc(instrumentData);

  return (
    <>
      <div
        className={`instrument-editor__backdrop ${isOpen ? 'instrument-editor__backdrop--open' : ''}`}
        onClick={closeEditor}
      />

      <div
        ref={panelRef}
        className={`instrument-editor-panel ${layoutMode === 'dialog' ? 'instrument-editor-panel--dialog' : 'instrument-editor-panel--drawer'} ${isOpen ? 'instrument-editor-panel--open' : ''} ${isResizing ? 'instrument-editor-panel--resizing' : ''}`}
        style={
          layoutMode === 'drawer'
            ? { width: isMobile ? '100%' : `${panelWidth}px` }
            : undefined
        }
      >
        {!isMobile && layoutMode === 'drawer' && (
          <div
            className="instrument-editor-panel__resize-handle"
            onMouseDown={handleResizeStart}
          />
        )}

        {/* Copy Notification */}
        {showCopyNotification && (
          <div className="instrument-editor-panel__notification">
            <Copy size={14} />
            <span>{t('instEd.copiedToast')}</span>
          </div>
        )}

        {/* Studio Hardware Header */}
        <div className="instrument-editor-panel__header">
          <div className="instrument-editor-panel__title">
            <img
              src={badgeSrc}
              alt={instrumentData.name}
              width={42}
              height={42}
              className="instrument-editor-panel__badge"
            />
            <div className="instrument-editor-panel__name">
              {isRenaming ? (
                <div className="instrument-editor-panel__rename-row">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={handleCommitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitRename();
                      if (e.key === 'Escape') setIsRenaming(false);
                    }}
                    className="instrument-editor-panel__rename-input"
                    autoFocus
                  />
                  <button
                    type="button"
                    className="instrument-editor-panel__rename-ok"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleCommitRename}
                  >
                    <Check size={13} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="instrument-editor-panel__name-primary"
                  onClick={handleStartRename}
                  title={t('instEd.renameHint')}
                >
                  <span>{instrumentData.name}</span>
                  <Edit3 size={12} className="instrument-editor-panel__edit-icon" />
                </button>
              )}

              <div className="instrument-editor-panel__name-secondary">
                <select
                  className="instrument-editor-panel__mixer-select"
                  value={instrumentData.mixerTrackId || 'master'}
                  onChange={(e) => handleMixerChannelChange(e.target.value)}
                  title={t('instEd.mixerChannel')}
                >
                  {mixerTracks
                    .filter((track) => track.type === 'track' || track.type === 'bus' || track.type === 'master')
                    .map((track) => (
                      <option key={track.id} value={track.id}>
                        {track.name}
                      </option>
                    ))}
                </select>
                {isDirty && (
                  <span className="instrument-editor-panel__dirty">
                    • {t('instEd.modified')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Action Bar */}
          <div className="instrument-editor-panel__actions">
            <button
              type="button"
              className={`instrument-editor-panel__action instrument-editor-panel__action--audition ${isAuditioning ? 'active' : ''}`}
              onMouseDown={triggerAuditionStart}
              onMouseUp={triggerAuditionStop}
              onMouseLeave={triggerAuditionStop}
              onTouchStart={(e) => {
                e.preventDefault();
                triggerAuditionStart();
              }}
              onTouchEnd={triggerAuditionStop}
              title={t('instEd.audition')}
            >
              <Volume2 size={15} />
            </button>

            <div className="instrument-editor-panel__divider" />

            <button
              type="button"
              className="instrument-editor-panel__action"
              onClick={handleCopyParameters}
              title={t('instEd.copy')}
            >
              <Copy size={14} />
            </button>

            <button
              type="button"
              className="instrument-editor-panel__action"
              onClick={handlePasteParameters}
              disabled={!copiedParams}
              title={t('instEd.paste')}
            >
              <ClipboardPaste size={14} />
            </button>

            <button
              type="button"
              className="instrument-editor-panel__action"
              onClick={handleRandomize}
              title={t('instEd.randomize')}
            >
              <Dices size={15} />
            </button>

            <button
              type="button"
              className="instrument-editor-panel__action"
              onClick={handleReset}
              title={t('instEd.reset')}
            >
              <RotateCcw size={14} />
            </button>

            <button
              type="button"
              className={`instrument-editor-panel__action instrument-editor-panel__action--ab ${showABPanel ? 'active' : ''}`}
              onClick={() => setShowABPanel((prev) => !prev)}
              title={t('instEd.ab')}
            >
              <GitCompareArrows size={14} />
              <span>A/B</span>
            </button>

            <div className="instrument-editor-panel__divider" />

            <button
              type="button"
              className="instrument-editor-panel__action"
              onClick={undo}
              disabled={!canUndo()}
              title={t('instEd.undo')}
            >
              <Undo2 size={14} />
            </button>

            <button
              type="button"
              className="instrument-editor-panel__action"
              onClick={redo}
              disabled={!canRedo()}
              title={t('instEd.redo')}
            >
              <Redo2 size={14} />
            </button>

            {isDirty && (
              <>
                <button
                  type="button"
                  className="instrument-editor-panel__action instrument-editor-panel__action--primary"
                  onClick={save}
                  title={t('instEd.save')}
                >
                  <Save size={14} />
                </button>
                <button
                  type="button"
                  className="instrument-editor-panel__action"
                  onClick={revert}
                  title={t('instEd.revert')}
                >
                  <Undo size={14} />
                </button>
              </>
            )}

            {!isMobile && (
              <button
                type="button"
                className="instrument-editor-panel__action"
                onClick={toggleLayoutMode}
                title={layoutMode === 'dialog' ? t('instEd.dockRight') : t('instEd.floatCenter')}
              >
                {layoutMode === 'dialog' ? <PanelRight size={14} /> : <Maximize2 size={14} />}
              </button>
            )}

            <button
              type="button"
              className="instrument-editor-panel__action instrument-editor-panel__close"
              onClick={closeEditor}
              title={t('instEd.close')}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="instrument-editor-panel__tabs">
          {tabs.map(({ id, label, icon: TabIcon }) => (
            <button
              key={id}
              type="button"
              className={`instrument-editor-panel__tab ${activeTab === id ? 'instrument-editor-panel__tab--active' : ''}`}
              onClick={() => setActiveTab(id)}
            >
              <TabIcon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* A/B Comparison Strip */}
        {showABPanel && (
          <div className="ab-panel">
            {['A', 'B'].map((slot) => {
              const snap = slot === 'A' ? slotA : slotB;
              const isCurrent = activeSlot === slot && Boolean(snap);
              return (
                <div key={slot} className="ab-panel__slot">
                  <div className="ab-panel__slot-header">
                    <span className={`ab-panel__slot-badge ${isCurrent ? 'ab-panel__slot-badge--active' : ''}`}>
                      {slot}
                    </span>
                    <span className="ab-panel__slot-status">
                      {snap ? t('instEd.abSaved') : t('instEd.abEmpty')}
                    </span>
                  </div>
                  <div className="ab-panel__slot-actions">
                    <button
                      type="button"
                      className="ab-panel__btn ab-panel__btn--save"
                      onClick={() => handleSaveToSlot(slot)}
                    >
                      <Save size={12} />
                      <span>{t('instEd.abSave')}</span>
                    </button>
                    <button
                      type="button"
                      className="ab-panel__btn ab-panel__btn--load"
                      onClick={() => handleLoadSlot(slot)}
                      disabled={!snap}
                    >
                      <Download size={12} />
                      <span>{t('instEd.abLoad')}</span>
                    </button>
                    <button
                      type="button"
                      className="ab-panel__btn ab-panel__btn--clear"
                      onClick={() => handleClearSlot(slot)}
                      disabled={!snap}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}

            <button
              type="button"
              className="ab-panel__toggle"
              onClick={handleToggleAB}
              disabled={!slotA || !slotB}
              title={t('instEd.abToggle')}
            >
              <ArrowLeftRight size={16} />
            </button>
          </div>
        )}

        {/* Active Tab Content */}
        <div className="instrument-editor-panel__content">
          {activeTab === 'main' && getEditorComponent()}
          {activeTab === 'presets' && <PresetBrowser targetData={instrumentData} presetType="instrument" />}
          {activeTab === 'effects' && <InstrumentEffectsPanel instrumentData={instrumentData} />}
          {activeTab === 'automation' && (
            activePatternId ? (
              <AutomationSettingsPanel patternId={activePatternId} instrumentId={instrumentId} />
            ) : (
              <div className="editor-placeholder">
                <Activity size={36} className="editor-placeholder__icon" />
                <div className="editor-placeholder__text">{t('instEd.noAutomation')}</div>
              </div>
            )
          )}
          {activeTab === 'modulation' && <ModulationMatrix instrumentData={instrumentData} />}
        </div>

        {/* Status Footer */}
        <div className="instrument-editor-panel__footer">
          <div className="instrument-editor-panel__footer-info">
            {t('instEd.type')}: <span>{instrumentData.type}</span>
            {instrumentData.presetName && (
              <> • {t('instEd.preset')}: <span>{instrumentData.presetName}</span></>
            )}
          </div>
          <div className="instrument-editor-panel__footer-kbd">
            <kbd>Ctrl+Z</kbd> <kbd>Ctrl+S</kbd> <kbd>ESC</kbd>
          </div>
        </div>
      </div>

      <ConfirmationModal
        isOpen={confirmationModal.isOpen}
        title={confirmationModal.title}
        message={confirmationModal.message}
        confirmText={confirmationModal.confirmText}
        cancelText={confirmationModal.cancelText}
        variant={confirmationModal.variant}
        onConfirm={confirmationModal.onConfirm}
        onCancel={() => setConfirmationModal((prev) => ({ ...prev, isOpen: false }))}
      />
    </>
  );
};

export default InstrumentEditorPanel;
