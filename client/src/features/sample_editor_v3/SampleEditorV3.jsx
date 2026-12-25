import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Scissors, Link2, Play, Square, SlidersHorizontal, Clock, Layers } from 'lucide-react';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useLocale } from '@/store/useLocaleStore';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager.js';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { idleDetector } from '@/lib/utils/IdleDetector.js';

import { WaveformWorkbench } from './components/WaveformWorkbench';
import { ControlDeck } from './components/ControlDeck';

import './SampleEditorV3.css';
import { speakers } from '@/lib/audio/speakers';

// AudioClipControls: Mixer routing & preview for arrangement audio clips (shared/unique)
const AudioClipControls = ({ editorClipData, isPlaying, onPreviewToggle }) => {
  const { t } = useLocale();
  const mixerTracks = useMixerStore((state) => state.mixerTracks);
  const updateClip = useArrangementStore((state) => state.updateArrangementClip);
  const tracks = useArrangementStore((state) => state.arrangementTracks);
  const clips = useArrangementStore((state) => state.arrangementClips);
  const instrumentBuffer = usePanelsStore((state) => state.editorBuffer);

  const liveClip = clips.find((c) => c.id === editorClipData.clipId);
  const isUnique = liveClip?.isUnique || false;

  const siblingClips = clips.filter(
    (c) => c.assetId === editorClipData.assetId && !c.isUnique && c.type === 'audio'
  );
  const siblingCount = siblingClips.length;

  let effectiveMixerChannel;
  if (isUnique && liveClip?.uniqueMetadata?.mixerChannelId) {
    effectiveMixerChannel = liveClip.uniqueMetadata.mixerChannelId;
  } else if (!isUnique && editorClipData.assetId) {
    const assetMeta = audioAssetManager.getAssetMetadata(editorClipData.assetId);
    effectiveMixerChannel = assetMeta?.mixerChannelId;
  }
  effectiveMixerChannel = effectiveMixerChannel || 'inherit';

  const handleMixerChannelChange = (newChannelId) => {
    const channelId = newChannelId === 'inherit' ? null : newChannelId;

    if (isUnique) {
      updateClip(editorClipData.clipId, {
        uniqueMetadata: {
          ...liveClip.uniqueMetadata,
          mixerChannelId: channelId,
        },
      });
    } else {
      audioAssetManager.updateAssetMetadata(editorClipData.assetId, {
        mixerChannelId: channelId,
      });
      siblingClips.forEach((clip) => {
        updateClip(clip.id, {});
      });
    }
  };

  const handleMakeUnique = () => {
    const assetMeta = audioAssetManager.getAssetMetadata(editorClipData.assetId);
    updateClip(editorClipData.clipId, {
      isUnique: true,
      uniqueMetadata: {
        mixerChannelId: assetMeta?.mixerChannelId ?? null,
        precomputed: { ...(assetMeta?.precomputed || {}) },
      },
    });
  };

  const handleMakeShared = () => {
    updateClip(editorClipData.clipId, {
      isUnique: false,
      uniqueMetadata: null,
    });
  };

  const currentTrack = tracks.find((tr) => tr.id === editorClipData.trackId);

  return (
    <div className="audio-clip-deck">
      {/* Shared / Unique Status Banner */}
      <div className={`audio-clip-deck__banner ${isUnique ? 'is-unique' : 'is-shared'}`}>
        <div className="audio-clip-deck__status">
          <div className="audio-clip-deck__status-title">
            {isUnique ? <Scissors size={14} /> : <Link2 size={14} />}
            <span>
              {isUnique
                ? t('sampleEd.uniqueClip')
                : `${t('sampleEd.sharedClip')} (${siblingCount})`}
            </span>
          </div>
          <p className="audio-clip-deck__status-desc">
            {isUnique ? t('sampleEd.uniqueDesc') : t('sampleEd.sharedDesc')}
          </p>
        </div>

        <div className="audio-clip-deck__banner-actions">
          <button
            type="button"
            className={`audio-clip-deck__btn audio-clip-deck__btn--play ${isPlaying ? 'active' : ''}`}
            onClick={onPreviewToggle}
          >
            {isPlaying ? <Square size={13} /> : <Play size={13} />}
            <span>{isPlaying ? t('sampleEd.stop') : t('sampleEd.play')}</span>
          </button>

          <button
            type="button"
            className="audio-clip-deck__btn"
            onClick={isUnique ? handleMakeShared : handleMakeUnique}
          >
            {isUnique ? <Link2 size={13} /> : <Scissors size={13} />}
            <span>{isUnique ? t('sampleEd.makeShared') : t('sampleEd.makeUnique')}</span>
          </button>
        </div>
      </div>

      {/* Metadata + Mixer Routing Grid */}
      <div className="audio-clip-deck__grid">
        <div className="audio-clip-deck__card">
          <div className="audio-clip-deck__clip-name">{editorClipData.name}</div>
          <div className="audio-clip-deck__meta-row">
            <span>
              <Clock size={12} /> {t('sampleEd.duration')}:{' '}
              <strong>{instrumentBuffer?.duration?.toFixed(2) || '0.00'}s</strong>
            </span>
            <span>
              <Layers size={12} /> {t('sampleEd.track')}:{' '}
              <strong>{currentTrack?.name || '—'}</strong>
            </span>
          </div>
        </div>

        <div className="audio-clip-deck__card">
          <label className="audio-clip-deck__label">
            <SlidersHorizontal size={12} />
            <span>{t('sampleEd.mixerChannel')}</span>
          </label>
          <select
            value={effectiveMixerChannel}
            onChange={(e) => handleMixerChannelChange(e.target.value)}
            className="sample-deck-select"
          >
            <option value="inherit">
              {t('sampleEd.inheritTrack')} ({currentTrack?.name || 'Track'})
            </option>
            {mixerTracks.map((tr) => (
              <option key={tr.id} value={tr.id}>
                {tr.name}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};

const SampleEditorV3 = ({ instrument }) => {
  const { t } = useLocale();
  const instrumentBuffer = usePanelsStore((state) => state.editorBuffer);
  const editorClipData = usePanelsStore((state) => state.editorClipData);
  const { updateInstrument } = useInstrumentsStore.getState();
  const track = useMixerStore((state) =>
    state.mixerTracks.find((tr) => tr.id === instrument?.mixerTrackId)
  );

  const [isPlaying, setIsPlaying] = useState(false);
  const clipSourceRef = useRef(null);
  const previewTimeoutRef = useRef(null);

  const isAudioClipMode = editorClipData?.type === 'audio-clip';

  const stopPreview = useCallback(() => {
    if (previewTimeoutRef.current) {
      clearTimeout(previewTimeoutRef.current);
      previewTimeoutRef.current = null;
    }
    if (clipSourceRef.current) {
      try {
        clipSourceRef.current.stop();
      } catch { /* ignore */ }
      clipSourceRef.current = null;
    }
    if (instrument?.id) {
      if (typeof AudioContextService.stopSamplePreview === 'function') {
        AudioContextService.stopSamplePreview(instrument.id);
      }
      AudioEngineGlobal.get()?.auditionNoteOff?.(instrument.id, 60);
    }
    setIsPlaying(false);
  }, [instrument?.id]);

  useEffect(() => () => stopPreview(), [stopPreview]);

  // The clip preview goes straight to the speakers, past the master output that is listened to
  useEffect(() => idleDetector.keepAwake(() => clipSourceRef.current !== null), []);

  const playClip = useCallback((from = 0, to = 1) => {
    const rawBuffer = instrumentBuffer?.get ? instrumentBuffer.get() : instrumentBuffer;
    const ctx = AudioEngineGlobal.get()?.audioContext;
    if (!rawBuffer || !ctx) return;
    stopPreview();
    try {
      if (ctx.state === 'suspended') ctx.resume();
      const source = ctx.createBufferSource();
      source.buffer = rawBuffer;
      source.connect(speakers(ctx));
      source.onended = () => {
        if (clipSourceRef.current !== source) return; // another part has taken over
        clipSourceRef.current = null;
        setIsPlaying(false);
      };
      source.start(0, from * rawBuffer.duration, (to - from) * rawBuffer.duration);
      clipSourceRef.current = source;
      setIsPlaying(true);
    } catch (err) {
      console.warn('[SampleEditorV3] Audio clip preview failed:', err);
      setIsPlaying(false);
    }
  }, [instrumentBuffer, stopPreview]);

  const makeChannel = useCallback((slices) => {
    const asset = audioAssetManager.getAsset(editorClipData.assetId);
    const store = useInstrumentsStore.getState();
    const before = new Set(store.instruments.map((i) => i.id));
    store.handleAddNewInstrument({
      name: editorClipData.name, type: 'sample', url: asset?.url || editorClipData.assetId, assetId: editorClipData.assetId,
      audioBuffer: instrumentBuffer?.get ? instrumentBuffer.get() : instrumentBuffer, slices, cutItself: true,
    });
    const added = useInstrumentsStore.getState().instruments.find((i) => !before.has(i.id));
    if (added) usePanelsStore.getState().handleEditInstrument(added);
  }, [editorClipData, instrumentBuffer]);

  const handlePreviewToggle = useCallback(() => {
    if (isPlaying) {
      stopPreview();
      return;
    }

    if (isAudioClipMode) {
      playClip();
      return;
    }

    if (instrument?.id) {
      const engine = AudioEngineGlobal.get();
      if (typeof AudioContextService.previewSample === 'function' && track?.id) {
        AudioContextService.previewSample(instrument.id, track.id, 0.85);
      }
      engine?.auditionNoteOn?.(instrument.id, 60, 0.85);
      setIsPlaying(true);
      const durMs = Math.min(Math.max((instrumentBuffer?.duration || 1.5) * 1000, 400), 6000);
      previewTimeoutRef.current = setTimeout(() => {
        setIsPlaying(false);
      }, durMs);
    }
  }, [isPlaying, stopPreview, playClip, isAudioClipMode, instrumentBuffer, instrument?.id, track?.id]);

  if (!instrument && !isAudioClipMode) {
    return <div className="p-4 text-sm opacity-70">{t('sampleEd.noWave')}</div>;
  }

  if (isAudioClipMode && !instrumentBuffer) {
    return <div className="p-4 text-sm opacity-70">Loading audio clip…</div>;
  }

  if (!isAudioClipMode && (!instrument || !track)) {
    return <div className="p-4 text-sm opacity-70">{t('sampleEd.noWave')}</div>;
  }

  const handleParamChange = (param, value) => {
    updateInstrument(instrument.id, { [param]: value }, false);
  };

  if (isAudioClipMode) {
    return (
      <div className="sample-editor-v3-container">
        <WaveformWorkbench
          instrument={null}
          buffer={instrumentBuffer}
          readOnly
          isPlaying={isPlaying}
          onPreviewToggle={handlePreviewToggle}
          onPlayPart={playClip}
          onMakeChannel={makeChannel}
        />
        <AudioClipControls
          editorClipData={editorClipData}
          isPlaying={isPlaying}
          onPreviewToggle={handlePreviewToggle}
        />
      </div>
    );
  }

  return (
    <div className="sample-editor-v3-container">
      <WaveformWorkbench
        instrument={instrument}
        buffer={instrumentBuffer}
        isPlaying={isPlaying}
        onPreviewToggle={handlePreviewToggle}
      />
      <ControlDeck
        instrument={instrument}
        track={track}
        isPlaying={isPlaying}
        onPreviewToggle={handlePreviewToggle}
        onParamChange={handleParamChange}
      />
    </div>
  );
};

export default React.memo(SampleEditorV3);
