import React, { useState } from 'react';
import { Play, Pause, Square, Repeat, Maximize2, ChevronRight, X, Download, Save, Loader2, Sparkles, Music, Keyboard } from 'lucide-react';
import { Knob } from '@/components/controls';
import { BPMInput } from '@/components/controls/BPMInput';
import { CPUMonitor } from '@/components/monitors/CPUMonitor';
import { PLAYBACK_MODES, PLAYBACK_STATES } from '@/config/constants';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useLocale } from '@/store/useLocaleStore';
import { AudioContextService } from '@/lib/services/AudioContextService';
import EventBus from '@/lib/core/EventBus.js';

// Format position for display (bar:beat:tick format)
const formatPosition = (position) => {
  // Convert step position to bar:beat:tick format
  const step = Math.floor(position || 0);
  const bar = Math.floor(step / 16) + 1;
  const beat = Math.floor((step % 16) / 4) + 1;
  const tick = (step % 4) + 1;

  return `${bar}:${beat}:${tick}`;
};

const ModeButton = ({ label, mode, activeMode, onClick }) => {
  const isActive = activeMode === mode;
  const className = `top-toolbar__mode-btn ${isActive ? 'top-toolbar__mode-btn--active' : ''}`;
  return (
    <button onClick={() => onClick(mode)} className={className}>
      {label}
    </button>
  );
};

function TopToolbar({ onExportClick, onSaveClick, saveStatus = 'saved', lastSavedAt = null }) {
  const { t } = useLocale();
  // ✅ UNIFIED STATE from PlaybackStore (single source of truth)
  // Use selector pattern for better reactivity
  const playbackMode = usePlaybackStore(state => state.playbackMode);
  const isPlaying = usePlaybackStore(state => state.isPlaying);
  const playbackState = usePlaybackStore(state => state.playbackState);
  const bpm = usePlaybackStore(state => state.bpm);
  const currentPosition = usePlaybackStore(state => state.currentStep);
  const loopEnabled = usePlaybackStore(state => state.loopEnabled);
  const followPlayheadMode = usePlaybackStore(state => state.followPlayheadMode);

  const setPlaybackMode = usePlaybackStore(state => state.setPlaybackMode);
  const setBPM = usePlaybackStore(state => state.handleBpmChange);
  const setLoopEnabled = usePlaybackStore(state => state.setLoopEnabled);
  const togglePlayPause = usePlaybackStore(state => state.togglePlayPause);
  const handleStop = usePlaybackStore(state => state.handleStop);
  const cycleFollowPlayheadMode = usePlaybackStore(state => state.cycleFollowPlayheadMode);

  const keyboardPianoMode = usePlaybackStore(state => state.keyboardPianoMode);
  const setKeyboardPianoMode = usePlaybackStore(state => state.setKeyboardPianoMode);

  const isReady = true; // Store is always ready

  // Preset Library state
  const setPresetLibraryOpen = usePanelsStore(state => state.setPresetLibraryOpen);

  // Master volume state
  const [masterVolume, setMasterVolume] = useState(0.8);

  // Mobile detection
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);

  React.useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleMasterVolumeChange = (value) => {
    setMasterVolume(value);
    AudioContextService.setMasterVolume(value);
  };

  // ✅ Dynamic button classes with state-specific indicators
  const playButtonClass = `top-toolbar__transport-btn transport-btn ${playbackState === PLAYBACK_STATES.PLAYING ? 'transport-btn--playing' :
    playbackState === PLAYBACK_STATES.PAUSED ? 'transport-btn--paused' : ''
    }`;
  const stopButtonClass = `top-toolbar__transport-btn transport-btn ${playbackState === PLAYBACK_STATES.STOPPED ? 'transport-btn--stopped' : ''
    }`;


  return (
    <header className="top-toolbar">
      <div className="toolbar__group">
        <button
          title={
            playbackState === PLAYBACK_STATES.PLAYING ? t('toolbar.pause') :
              playbackState === PLAYBACK_STATES.PAUSED ? t('toolbar.resume') : t('toolbar.play')
          }
          onClick={togglePlayPause}
          className={playButtonClass}
        >
          {playbackState === PLAYBACK_STATES.PLAYING ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          title={t('toolbar.stop')}
          onClick={() => {
            // ✅ Emit transport stop event to stop MIDI recording
            EventBus.emit('transport:stop', {});
            handleStop();
          }}
          className={stopButtonClass}
        >
          <Square size={16} />
        </button>
        <button
          title={loopEnabled ? t('toolbar.loopOn') : t('toolbar.loopOff')}
          onClick={() => setLoopEnabled(!loopEnabled)}
          className={`top-toolbar__transport-btn transport-btn ${loopEnabled ? 'transport-btn--active' : ''}`}
        >
          <Repeat size={16} />
        </button>

        {/* Hide complex controls on mobile */}
        {!isMobile && (
          <>
            <button
              title={`${t('toolbar.follow')}: ${followPlayheadMode}`}
              onClick={cycleFollowPlayheadMode}
              className={`top-toolbar__transport-btn transport-btn ${followPlayheadMode !== 'OFF' ? 'transport-btn--active' : ''}`}
            >
              {followPlayheadMode === 'CONTINUOUS' && <Maximize2 size={16} />}
              {followPlayheadMode === 'PAGE' && <ChevronRight size={16} />}
              {followPlayheadMode === 'OFF' && <X size={16} />}
            </button>
            <button
              title={keyboardPianoMode ? t('toolbar.musicalTypingOn') : t('toolbar.musicalTypingOff')}
              onClick={() => setKeyboardPianoMode(!keyboardPianoMode)}
              className={`top-toolbar__transport-btn transport-btn ${keyboardPianoMode ? 'transport-btn--active' : ''}`}
              style={{
                color: keyboardPianoMode ? 'var(--zenith-warning)' : undefined,
                borderColor: keyboardPianoMode ? 'var(--zenith-warning)' : undefined,
                backgroundColor: keyboardPianoMode ? 'rgba(var(--zenith-warning-rgb), 0.14)' : undefined
              }}
            >
              <Keyboard size={16} />
            </button>
          </>
        )}

        {/* Compact Mode Toggle */}
        <div className="top-toolbar__mode-toggle">
          <ModeButton
            label={isMobile ? "Pat" : t('toolbar.pattern')}
            mode={PLAYBACK_MODES.PATTERN}
            activeMode={playbackMode}
            onClick={setPlaybackMode}
          />
          <ModeButton
            label={t('toolbar.song')}
            mode={PLAYBACK_MODES.SONG}
            activeMode={playbackMode}
            onClick={setPlaybackMode}
          />
        </div>

        <div className="top-toolbar__display">
          <BPMInput
            value={bpm}
            onChange={setBPM}
            showPresets={!isMobile}
            showTapTempo={!isMobile}
            showButtons={!isMobile}
            precision={1}
            className="top-toolbar__bpm-input-wrapper"
          />
          {!isMobile && (
            <div className="top-toolbar__transport-pos">
              {formatPosition(currentPosition || 0)}
            </div>
          )}
        </div>
      </div>

      <div className="toolbar__group" style={{ width: isMobile ? 'auto' : '280px', justifyContent: 'flex-end', gap: '8px' }}>
        {!isMobile && <CPUMonitor />}

        {onSaveClick && (
          <button
            title={t('toolbar.save')}
            onClick={() => {
              if (onSaveClick && saveStatus !== 'saving') {
                onSaveClick();
              }
            }}
            className={`top-toolbar__transport-btn transport-btn ${saveStatus === 'unsaved' ? 'top-toolbar__save-btn--unsaved' : ''
              } ${saveStatus === 'saving' ? 'top-toolbar__save-btn--saving' : ''} ${saveStatus === 'error' ? 'top-toolbar__save-btn--error' : ''
              }`}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              gap: '4px'
            }}
            disabled={saveStatus === 'saving'}
          >
            {saveStatus === 'saving' ? (
              <Loader2 size={16} className="spinner" style={{ animation: 'spin 1s linear infinite' }} />
            ) : (
              <Save size={16} />
            )}
            {/* Mobile simplified status dot */}
            {saveStatus === 'unsaved' && (
              <span style={{
                position: 'absolute',
                top: '4px',
                right: '4px',
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                background: 'var(--zenith-error)',
                boxShadow: '0 0 4px rgba(var(--zenith-error-rgb), 0.8)'
              }} />
            )}
          </button>
        )}

        <button
          title={t('toolbar.export')}
          onClick={() => onExportClick && onExportClick()}
          className="top-toolbar__transport-btn transport-btn"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <Download size={16} />
        </button>

        {!isMobile && (
          <button
            title={t('toolbar.presets')}
            onClick={() => setPresetLibraryOpen(true)}
            className="top-toolbar__transport-btn transport-btn"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Sparkles size={16} />
          </button>
        )}

        {!isMobile && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Knob
              size={28}
              value={masterVolume}
              onChange={handleMasterVolumeChange}
              min={0}
              max={1}
              defaultValue={0.8}
              precision={2}
              showValue={false}
              aria-label="Master Volume"
            />
            <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--zenith-text-secondary)', letterSpacing: '0.1em' }}>M</span>
          </div>
        )}
      </div>
    </header>
  );
}

export default TopToolbar;

