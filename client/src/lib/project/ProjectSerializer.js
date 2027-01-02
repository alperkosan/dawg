/**
 * Project Serializer
 * Serializes and deserializes project state from Zustand stores
 */

import { inRackOrder } from '@/lib/utils/channelOrder';
import { savedRackLevel } from '@/lib/audio/rackLevel';
import { savedCycles } from '@/lib/audio/rowCycles';
import { savedOwnSwing, savedSwing } from '@/lib/audio/swing';
import { reportMissingSounds } from './missingSounds.js';
import { assetKey, openingSong } from '@/features/opening/openingSong';
import { audioAssetManager } from '../audio/AudioAssetManager.js';
import { localAudioCache } from '../audio/LocalAudioCache.js';
import { audioCacheKey, audioSource } from './projectAudioSource.js';
import { fetchSound } from '@/lib/audio/fetchSound';
import { throughDrops } from '@/lib/utils/throughDrops';
import { syncClipReferences, useArrangementStore, TRACK_COLORS } from '@/store/useArrangementStore';

import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { isSynth, pickPatch } from '@/lib/audio/synth/synthPatch';
import { VOICING } from '@/lib/audio/synth/voicing.js';
import { withTheirSounds } from '@/lib/audio/sampleChannel.js';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { replaceWorkspace, workspaceSignal } from './workspaceLifetime';
import { getProjectBufferManager } from '../audio/ProjectBufferManager.js';
import { PANEL_IDS, PLAYBACK_MODES } from '@/config/constants';
import { usePanelsStore } from '@/store/usePanelsStore';
import { activePanel } from '@/lib/utils/windowManager';
import { patternLoop } from '@/lib/core/loopRange';
import { savedMarkers } from '@/lib/utils/markers';
import { isAutomation } from '@/lib/automation/songAutomation';
import { useTimelineStore } from '@/store/TimelineStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { useArrangementWorkspaceStore } from '@/store/useArrangementWorkspaceStore';
import { storageService } from '@/services/storage.js';
import { normalizeEffectSettings } from '@/lib/audio/effects/parameterMappings.js';
import { olderSettings } from '@/lib/audio/effects/olderSettings.js';
import { getAutomationManager } from '@/lib/automation/AutomationManager.js';
import { getScaleSystem } from '@/lib/music/ScaleSystem.js';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal.js'; // ✅ NEW
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService.js'; // ✅ NEW
import { createDevStarterProjectTemplate } from '@/config/devStarterProject.js';
import commandManager from '@/lib/commands/CommandManager';
import { clearMixerHistory } from '@/store/mixerHistory';
import { getCommandStack } from '@/features/piano_roll_v7/lib/tools/CommandStack';
import { v4 as uuidv4 } from 'uuid'; // ✅ For unique ID generation


const insertModes = new Map([
  ['saturator', 'makeup', 'steady'], ['compressor', 'makeup'], ['moderndelay', 'timing'], ['imager', 'split'],
  ['tidalfilter', 'sweep'], ['vortexphaser', 'blend', 'steady'], ['stardustchorus', 'steady'], ['bassenhancer808', 'steady'], ['bassenhancer', 'steady'], ['vinyl', 'steady'], ['orbitpanner', 'bass'], ['arcadecrusher', 'level', 'steady'],
  ['pitchshifter', 'timing', 'steady'], ['halftime', 'timing'], ['rhythmfx', 'timing']
].map(([type, ...modes]) => [type, modes]));
const modesOf = type => insertModes.get(type?.toLowerCase().replaceAll('-', '')) || [];
const missingModes = (type, values, loading) => Object.fromEntries(modesOf(type).filter(mode => values[mode] === undefined).map(mode => [mode, loading ? 0 : 1]));

// Resolve the mode before a window merges its defaults. Only old files can lack it on load.
function mixerInsert(effect, loading) {
  const type = effect.type || effect.effectType;
  const older = olderSettings(type);
  if (!modesOf(type).length && !older) return { ...effect, settings: normalizeEffectSettings(type, effect.settings) };
  // Offline renders prefer parameters. Keep just one mixer bag so edits reach both paths.
  const { parameters, ...insert } = effect;
  const settings = normalizeEffectSettings(type, { ...parameters, ...effect.settings });
  Object.assign(settings, missingModes(type, settings, loading));
  for (const key in older) if (settings[key] === undefined) settings[key] = older[key];
  return { ...insert, type, settings };
}

const restoreInsert = effect => mixerInsert(effect, true);
const saveInsert = effect => mixerInsert(effect, false);

// The sample editor stores a parameter bag. Plain numbers stay hidden in its control list.
function instrumentChain(chain, loading) {
  if (!Array.isArray(chain)) return chain;
  return chain.map(effect => {
    const key = effect?.parameters ? 'parameters' : 'settings';
    const values = effect?.[key] || {};
    const modes = missingModes(effect?.type || effect?.effectType, values, loading);
    return Object.keys(modes).length ? { ...effect, [key]: { ...values, ...modes } } : effect;
  });
}

/**
 * The Envelope switch of a one-shot sample used to do nothing: any of its times shaped the sound. A project
 * from before the switch keeps that sound. The window that has the switch writes the whole patch
 * (velocityCurveType is part of it), so there the switch says what was meant.
 */
function playedWithEnvelope({ multiSamples, envelopeEnabled, velocityCurveType, attack, decay, sustain, release }, type) {
  if (type !== 'sample' || multiSamples?.length || envelopeEnabled) return false;
  if (envelopeEnabled === false && velocityCurveType !== undefined) return false;
  return Boolean(attack || decay || release || sustain !== undefined);
}

// The same for the sound of a synth, see synthPatch.js
const voicing = ({ type, voicing: kept }, loading) => (isSynth(type) ? { voicing: kept ?? (loading ? 0 : VOICING) } : {});

export class ProjectSerializer {
  static CURRENT_VERSION = '1.0.0';

  /**
   * Create empty project template with default setup
   * - 4 instruments in channel rack: kick, snare, hihat, 808
   * - 20 mixer channels (channel-1 to channel-20), colored in groups of 5
   * - 20 arrangement tracks
   */
  static createEmptyProjectTemplate({ forceEmpty = false } = {}) {
    if (import.meta.env.DEV && !forceEmpty) {
      return createDevStarterProjectTemplate(this.CURRENT_VERSION);
    }
    // ... (rest of template creation remains unchanged)
    // Color palette for mixer channels (5 colors, repeated 4 times for 20 channels)
    const mixerColors = [
      '#ef4444', // Red
      '#3b82f6', // Blue
      '#10b981', // Green
      '#f59e0b', // Orange
      '#8b5cf6', // Purple
    ];

    // Create 4 default instruments
    // Format matches what handleAddNewInstrument expects
    const instruments = [
      {
        id: 'kick-1',
        name: 'Kick',
        type: 'sample',
        url: '/audio/samples/drums/kick.wav',
        mixerTrackId: 'track-1',
        color: '#ef4444',
      },
      {
        id: 'snare-1',
        name: 'Snare',
        type: 'sample',
        url: '/audio/samples/drums/snare.wav',
        mixerTrackId: 'track-2',
        color: '#3b82f6',
      },
      {
        id: 'hihat-1',
        name: 'Hi-Hat',
        type: 'sample',
        url: '/audio/samples/drums/hihat.wav',
        mixerTrackId: 'track-3',
        color: '#10b981',
      },
      {
        id: '808-1',
        name: '808',
        type: 'sample',
        url: '/audio/samples/drums/808.wav',
        cutItself: true,
        mixerTrackId: 'track-4',
        color: '#f59e0b',
      },
    ];

    // Create 20 mixer channels (channel-1 to channel-20)
    const mixerTracks = [
      // Master channel
      {
        id: 'master',
        name: 'Master',
        type: 'master',
        volume: 0,
        pan: 0,
        muted: false,
        solo: false,
        color: '#8b5cf6',
        output: null,
        sends: [],
        insertEffects: [],
        eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
      },
      // 20 channel tracks (channel-1 to channel-20)
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `track-${i + 1}`,
        name: `channel-${i + 1}`,
        type: 'track', // ✅ FIX: Use 'track' to match Mixer.jsx filter
        volume: 0,
        pan: 0,
        muted: false,
        solo: false,
        color: mixerColors[i % 5], // 5 colors, repeated
        output: 'master',
        sends: [],
        insertEffects: [],
        eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
      })),
    ];

    // Create 20 arrangement tracks
    const arrangementTracks = Array.from({ length: 20 }, (_, i) => ({
      id: `arr-track-${i + 1}`,
      name: `Track ${i + 1}`,
      height: 80,
      volume: 1.0,
      pan: 0,
      muted: false,
      solo: false,
      locked: false,
      collapsed: false,
    }));

    return {
      metadata: {
        version: this.CURRENT_VERSION,
        dawg_version: '0.0.0',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        bpm: 120,
        time_signature: '4/4',
        key_signature: null,
      },
      instruments,
      patterns: {
        'pattern-1': {
          id: 'pattern-1',
          name: 'Pattern 1',
          data: {}, // Empty pattern data: { instrumentId: [notes] }
          settings: {
            length: 16, // one bar, until there are notes
            quantization: '16n'
          }
        }
      },
      pattern_order: ['pattern-1'],
      active_pattern_id: 'pattern-1',
      arrangement: {
        tracks: arrangementTracks,
        clips: [],
        markers: [],
        loop_regions: [],
      },
      mixer: {
        tracks: mixerTracks.filter(t => t.type !== 'master'),
        send_channels: [],
        master: mixerTracks.find(t => t.type === 'master'),
      },
      timeline: {
        total_beats: 64,
        total_bars: 4,
        zoom: { x: 1, y: 1 },
        snap_mode: 'grid',
        grid_size: '1/4',
      },
      audio_assets: [],
      workspace: {
        viewMode: 'pattern',
        selectedTrackId: null,
        selectedClipIds: [],
      },
    };
  }

  /**
   * Serialize current state from all stores
   */
  static serializeCurrentState() {
    const arrangementStore = useArrangementStore.getState();
    const instrumentsStore = useInstrumentsStore.getState();
    const mixerStore = useMixerStore.getState();
    const playbackStore = usePlaybackStore.getState();
    const projectAudioStore = useProjectAudioStore.getState();
    const workspaceStore = useArrangementWorkspaceStore.getState();

    return {
      metadata: {
        version: this.CURRENT_VERSION,
        dawg_version: import.meta.env.VITE_APP_VERSION || '0.0.0',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        bpm: playbackStore.bpm || 120,
        time_signature: playbackStore.timeSignature || '4/4',
        key_signature: playbackStore.keySignature,
        scale: getScaleSystem().getScale(), // ✅ NEW: Persist scale state
      },

      instruments: this.serializeInstruments(instrumentsStore, projectAudioStore),
      patterns: this.serializePatterns(arrangementStore),
      pattern_order: arrangementStore.patternOrder || [],
      active_pattern_id: arrangementStore.activePatternId, // the project opens on it; not a change by itself (changeTracker)

      arrangement: {
        tracks: this.serializeArrangementTracks(arrangementStore),
        clips: this.serializeArrangementClips(arrangementStore),
        markers: arrangementStore.arrangementMarkers || [],
        loop_regions: arrangementStore.arrangementLoopRegions || [],
      },

      mixer: {
        tracks: this.serializeMixerTracks(mixerStore),
        send_channels: (mixerStore.sendChannels || []).map(send => send.insertEffects
          ? { ...send, insertEffects: send.insertEffects.map(saveInsert) } : send),
        master: this.serializeMasterChannel(mixerStore),
      },

      timeline: {
        // ✅ FIX: TimelineStore doesn't have totalBeats/totalBars properties
        // These are calculated from arrangement or use defaults
        total_beats: 64, // Default: 4 bars * 16 steps per bar
        total_bars: 4, // Default: 4 bars
        zoom: { x: 1, y: 1 }, // Default zoom
        snap_mode: 'grid', // Default snap mode
        grid_size: '1/4', // Default grid size (16th notes)
      },

      audio_assets: this.serializeAudioAssets(projectAudioStore),
      workspace: this.serializeWorkspace(workspaceStore),
    };
  }

  /**
   * Serialize project data (for saving)
   */
  static serialize(projectData) {
    // If projectData is already serialized, return as is
    if (projectData.metadata && projectData.instruments) {
      return projectData;
    }

    // Otherwise serialize current state
    return this.serializeCurrentState();
  }

  /** A project without a scale must not keep the one of the project before it. */
  static deserializeScale(scale) {
    const type = scale?.scaleType ?? scale?.type;
    if (!type || !getScaleSystem().setScale(scale.root ?? 0, type)) getScaleSystem().clearScale();
  }

  /**
   * No channel, no pattern and no sound: the studio always has some of them, even in a new project.
   * Without any, the project was lost from memory, and saving would lose it for good.
   */
  static isLost({ instruments, patterns, mixer } = this.serializeCurrentState()) {
    return !instruments.length && !patterns.length && !mixer.tracks.length;
  }

  /**
   * Clear all project data from stores (before loading new project)
   */
  static async clearAll() {
    replaceWorkspace();
    getProjectBufferManager().clear();
    console.log('🧹 Clearing all project data from stores...');

    getAutomationManager().clearAllLanes();
    // Undo must not write the notes of this project into the next one
    commandManager.clear();
    useArrangementStore.setState(({ history }) => ({ history: { ...history, past: [], future: [] }, selectedClipIds: [] }));
    clearMixerHistory();
    getCommandStack().clear();
    getScaleSystem().clearScale();

    try {
      // Clear audio engine instruments and buffers FIRST
      const engine = AudioEngineGlobal.get();
      if (engine) {
        // Clear instruments from audio engine
        if (engine.instruments) {
          const instrumentIds = Array.from(engine.instruments.keys());
          instrumentIds.forEach(id => {
            try {
              if (engine.removeInstrument) {
                engine.removeInstrument(id);
              }
            } catch (e) {
              console.warn(`⚠️ Failed to remove engine instrument ${id}:`, e);
            }
          });
        }

        // ✅ FIX: Clear ALL sample buffers when switching projects (not just unused)
        // This ensures clean state for new project
        if (engine.sampleBuffers) {
          engine.sampleBuffers.clear();
          console.log('🧹 Cleared all sample buffers from audio engine');
        }

        engine.sampleCache?.clear();
      }

      // Clear instruments from store (direct state update)
      useInstrumentsStore.setState({
        instruments: [],
        channelOrder: [],
        selectedChannels: [],
        processingEffects: {}
      });

      // Clear mixer tracks (except master) - use removeTrack method
      const mixerStore = useMixerStore.getState();
      const mixerTracks = mixerStore.mixerTracks || [];
      const tracksToRemove = mixerTracks.filter(track => track.id !== 'master');

      // Remove tracks in reverse order to avoid dependency issues
      tracksToRemove.reverse().forEach(track => {
        try {
          mixerStore.removeTrack(track.id);
        } catch (e) {
          console.warn(`⚠️ Failed to remove mixer track ${track.id}:`, e);
        }
      });

      // Clear master insert effects in both audio engine and store so old project master FX never stack
      if (engine) {
        if (engine.effectService?.clearEffects) {
          engine.effectService.clearEffects('master');
        } else {
          engine.mixerInserts?.get('master')?.clearEffects?.();
        }
        engine._qualityBypassedEffects?.clear?.();
      }
      useMixerStore.setState(state => ({
        mixerTracks: (state.mixerTracks || []).map(track =>
          track.id === 'master' ? { ...track, insertEffects: [] } : track
        ),
        mutedChannels: new Set(),
        soloedChannels: new Set(),
        monoChannels: new Set()
      }));

      // ✅ FIX: Clear ALL patterns completely (don't use deletePattern which keeps at least one)
      // Directly reset patterns state to empty object
      useArrangementStore.setState({
        patterns: {},
        patternOrder: [],
        activePatternId: null, // Will be set when new project loads
        nextPatternNumber: 1, // Reset pattern numbering
      });

      syncClipReferences(useArrangementStore.getState().arrangementClips, []);
      // Clear arrangement tracks and clips
      // ✅ FIX: Use Zustand store's setState method (not from getState())
      useArrangementStore.setState({
        arrangementTracks: [],
        arrangementClips: [],
        arrangementMarkers: [],
        arrangementLoopRegions: [],
        activeLoopRegionId: null
      });

      // Clear timeline
      // ✅ FIX: TimelineStore doesn't have setTotalBars/setTotalBeats methods
      // Timeline state is managed through markers, loop regions, etc.
      // Just reset to defaults if needed
      useTimelineStore.setState({
        markers: [],
        loopRegions: [],
        activeLoopRegionId: null
      });

      // Clear audio assets
      const audioStore = useProjectAudioStore.getState();
      audioStore.clearAll();

      // Clear workspace
      // ✅ FIX: Workspace state is in useArrangementStore, not useArrangementWorkspaceStore
      // Reset workspace selection state
      useArrangementStore.setState({
        selectedClipIds: [],
        // viewMode and selectedTrackId might not exist in store, but we'll try to reset if they do
      });

      // ✅ FIX: Stop playback and reset position when switching projects
      const playbackStore = usePlaybackStore.getState();
      if (playbackStore.isPlaying) {
        playbackStore.handleStop?.({ rewind: true });
      }
      if (playbackStore.jumpToStep) {
        playbackStore.jumpToStep(0);
      }

      console.log('✅ All project data cleared');
    } catch (error) {
      console.error('❌ Failed to clear project data:', error);
      throw error;
    }
  }

  /** Choose the editor and transport mode only when opening the studio. Exports also deserialize projects. */
  static async openInStudio(projectData, { keepView = false, title = null } = {}) {
    if (!keepView) openingSong.begin(projectData, title);
    const clearing = this.clearAll();
    const signal = workspaceSignal();
    await clearing;
    signal.throwIfAborted();
    await this.deserialize(projectData, { workspace: signal });
    signal.throwIfAborted();

    if (keepView) return; // A session draft updates the current song. Its pilot owns the view and mode.

    // Empty tracks, markers and automation alone have no music to play.
    const { arrangementClips } = useArrangementStore.getState();
    const arranged = arrangementClips.some(clip => clip.type === 'pattern' || clip.type === 'audio');
    const panels = usePanelsStore.getState();
    if (arranged) {
      panels.openPanel(PANEL_IDS.ARRANGEMENT, { fullscreen: true, fitOnOpen: true });
    } else if (activePanel(panels) === PANEL_IDS.ARRANGEMENT) {
      // Don't leave the previous song's empty timeline in front of a pattern-only project.
      if (panels.fullscreenPanel === PANEL_IDS.ARRANGEMENT) panels.closePanel(PANEL_IDS.ARRANGEMENT);
      panels.openPanel(PANEL_IDS.CHANNEL_RACK);
    }
    await usePlaybackStore.getState().setPlaybackMode(arranged ? PLAYBACK_MODES.SONG : PLAYBACK_MODES.PATTERN);
  }

  /**
   * Deserialize project data and restore to stores
   * Uses batch mode to prevent redundant sync operations
   */
  static async deserialize(projectData, options) {
    let signal = options?.workspace;
    if (!projectData || typeof projectData !== 'object') {
      throw new Error('Invalid project data');
    }

    // openInStudio already invalidated the old workspace. Export restores enter directly.
    if (!signal) {
      replaceWorkspace();
      getProjectBufferManager().clear();
      const engine = AudioEngineGlobal.get();
      engine?.sampleBuffers?.clear();
      engine?.sampleCache?.clear();
      signal = workspaceSignal();
    }
    signal.throwIfAborted();
    // Invalidate incompatible buffers before the incoming clips can be drawn,
    // played or exported. Keep matching buffers for session updates and reopens.
    const sources = new Map((projectData.audio_assets || []).filter(Boolean).map(sample => [
      sample.assetId || sample.id, audioSource(sample)
    ]));
    audioAssetManager.retainProjectSources(sources);
    this._restoreOwner = signal;
    // ✅ OPTIMIZATION: Enable batch mode to suppress redundant syncs
    // All sync requests during restore will be queued and executed once at the end
    const syncService = EngineStateSyncService.getInstance();
    syncService.setBatchMode(true);

    try {
      // Restore to stores in correct order:
      // 1. Mixer tracks FIRST (instruments need mixer inserts to route to)
      // 2. Preload samples BEFORE creating instruments (instruments need buffers)
      // 3. Instruments (need mixer inserts and buffers to exist)
      // 4. Patterns (need instruments to exist)
      // 5. Arrangement (needs patterns and tracks)

      if (projectData.mixer) {
        await this.deserializeMixer(projectData.mixer);
        signal.throwIfAborted();
      }

      this.deserializeAudioAssets(projectData.audio_assets || []);

      // ✅ CRITICAL: Preload samples BEFORE creating instruments
      if (projectData.instruments) {
        projectData = { ...projectData, instruments: await withTheirSounds(projectData.instruments) };
        signal.throwIfAborted();
        await this._preloadProjectSamples(projectData, signal);
        signal.throwIfAborted();
      }

      if (projectData.instruments) {
        this.deserializeInstruments(projectData.instruments);
      }

      if (projectData.patterns) {
        this.deserializePatterns(projectData.patterns);
      }

      this.deserializePatternOrder(projectData.pattern_order, projectData.active_pattern_id);

      if (projectData.arrangement) {
        this.deserializeArrangement(projectData.arrangement);
      }

      if (projectData.timeline) {
        this.deserializeTimeline(projectData.timeline);
      }

      if (projectData.workspace) {
        this.deserializeWorkspace(projectData.workspace);
      }

      // Restore playback settings
      if (projectData.metadata) {
        const playbackStore = usePlaybackStore.getState();

        if (projectData.metadata.bpm) {
          const restoredBpm = Number(projectData.metadata.bpm) || 120;
          usePlaybackStore.setState({ bpm: restoredBpm });

          try {
            const engine = AudioEngineGlobal.get();
            if (engine && typeof engine.setBPM === 'function') {
              engine.setBPM(restoredBpm);
            }

            const controller = playbackStore._controller;
            if (controller && controller.audioEngine === engine && typeof controller.setBPM === 'function') {
              controller.setBPM(restoredBpm);
            }
          } catch (error) {
            console.warn('⚠️ Failed to sync BPM to audio engine:', error);
          }
        }

        if (projectData.metadata.time_signature) {
          console.log(`✅ Restored BPM: ${projectData.metadata.bpm}, Time Signature: ${projectData.metadata.time_signature}`);
        }

        this.deserializeScale(projectData.metadata.scale);
      }

      console.log('✅ Project deserialization complete');

    } finally {
      // ✅ OPTIMIZATION: Disable batch mode - triggers single sync for all queued operations
      if (this._restoreOwner === signal) {
        this._restoreOwner = null;
        await syncService.setBatchMode(false);
      }
    }

    signal.throwIfAborted();
    // Ensure arrangement track inserts exist & hydrate audio clip buffers
    // Embedded audio and local takes must be ready for the first transport start.
    try {
      await this._hydrateProjectAudioAssets(signal);
    } catch (err) {
      console.warn('⚠️ Project audio asset hydration warning:', err);
    }

    signal.throwIfAborted();
    return projectData;
  }

  /**
   * Hydrate audio buffers for restored arrangement audio clips & frozen project samples.
   * Tier 1 (awaited): Embedded files and source-matched IndexedDB entries.
   * Tier 2 (background): Remote URL / CDN (`sample.url` / `storageKey`) + cache locally.
   * Tier 3 (background): Automatic 1:1 re-render from `clip.frozenSource` / `originalPattern`
   *                      for cross-device loads or projects saved prior to IndexedDB caching.
   * @private
   */
  static async _hydrateProjectAudioAssets(signal = workspaceSignal()) {
    const arrangementStore = useArrangementStore.getState();
    const projectAudioStore = useProjectAudioStore.getState();
    const audioClips = (arrangementStore.arrangementClips || []).filter(c => c && c.type === 'audio' && c.assetId);
    const samples = projectAudioStore.samples || [];

    // Sync arrangement track mixer inserts so restored audio clips route cleanly
    if (audioClips.length > 0 && typeof arrangementStore._syncArrangementTracksToAudioEngine === 'function') {
      try {
        await arrangementStore._syncArrangementTracksToAudioEngine();
      } catch (err) {
        console.warn('⚠️ Failed to sync arrangement track inserts during hydration:', err);
      }
    }

    if (audioClips.length === 0 && samples.length === 0) {
      return;
    }

    const engine = AudioEngineGlobal.get();
    const audioContext = engine?.audioContext || audioAssetManager.audioContext;
    if (!audioContext) {
      return;
    }

    // Build unified index of all needed assetIds
    const sampleByAssetId = new Map();
    samples.forEach(s => {
      const id = s?.assetId || s?.id;
      if (id) sampleByAssetId.set(id, s);
    });

    const clipByAssetId = new Map();
    audioClips.forEach(c => {
      if (c.assetId && !clipByAssetId.has(c.assetId)) {
        clipByAssetId.set(c.assetId, c);
      }
    });

    const allAssetIds = new Set([...sampleByAssetId.keys(), ...clipByAssetId.keys()]);
    const missingForFallback = [];

    // Resolve local bytes before the first play. Only URL downloads and
    // reconstructing a missing freeze need to wait for background work.
    const keys = new Map();
    const restore = async (assetId, bytes, metadata = {}) => {
      if (signal.aborted) return;
      const buffer = await audioContext.decodeAudioData(bytes);
      if (signal.aborted) return;
      const sample = sampleByAssetId.get(assetId);
      const clip = clipByAssetId.get(assetId);
      const type = sample?.type || (metadata.recorded ? 'recording' : 'frozen');
      await audioAssetManager.addAsset({
        id: assetId,
        name: sample?.name || clip?.name || metadata.name || 'Audio Asset',
        buffer, url: audioSource(sample), type,
        metadata: {
          ...metadata, ...sample?.metadata, addToInstruments: false,
          duration: buffer.duration, sampleRate: buffer.sampleRate, numberOfChannels: buffer.numberOfChannels,
          isFrozen: type === 'frozen' || Boolean(clip?.isFrozen || sample?.metadata?.isFrozen || metadata.isFrozen)
        }
      });
    };

    for (const assetId of allAssetIds) {
      if (signal.aborted) return;
      if (audioAssetManager.isLoaded(assetId)) {
        openingSong.arrived(assetKey(assetId));
        continue;
      }
      const url = audioSource(sampleByAssetId.get(assetId));
      try {
        if (url?.startsWith('data:')) {
          const response = await fetchSound(url, { signal });
          if (response.ok) {
            await restore(assetId, await response.arrayBuffer());
            continue;
          }
        } else {
          const key = await audioCacheKey(assetId, url);
          keys.set(assetId, key);
          const cached = key && await localAudioCache.loadAudioAsset(key);
          if (signal.aborted) return;
          if (cached?.arrayBuffer) {
            await restore(assetId, cached.arrayBuffer, cached.metadata);
            continue;
          }
        }
      } catch (err) {
        if (signal.aborted) return;
        console.warn(`Unable to restore local audio for ${assetId}:`, err);
      } finally {
        if (!signal.aborted) openingSong.arrived(assetKey(assetId)); // the rest comes while the studio is open
      }
      missingForFallback.push(assetId);
    }

    if (signal.aborted || missingForFallback.length === 0) {
      return;
    }

    // Tier 2 & Tier 3: Remote URL fetch + frozenSource 1:1 rehydration (non-blocking background)
    (async () => {
      // Wait for newly created engine instruments to finish async initialization before rehydrating
      const expectedInstCount = (useInstrumentsStore.getState().instruments || []).length;
      const waitDeadline = Date.now() + 4000;
      while (Date.now() < waitDeadline) {
        if (signal.aborted) return;
        const currentEngine = AudioEngineGlobal.get();
        if (currentEngine?.instruments && currentEngine.instruments.size >= expectedInstCount) {
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      // Small settle beat so mixer insert effects finish mounting
      await new Promise(resolve => setTimeout(resolve, 150));

      const stillMissingForRehydrate = [];

      // Tier 2: Fetch from URL / CDN if available
      for (const assetId of missingForFallback) {
        if (signal.aborted) return;
        if (audioAssetManager.isLoaded(assetId)) continue;
        const sample = sampleByAssetId.get(assetId);
        const remoteUrl = audioSource(sample);
        if (remoteUrl && !remoteUrl.startsWith('data:')) {
          try {
            const bytes = await throughDrops(async () => {
              const resp = await fetchSound(remoteUrl, { signal });
              return resp.ok ? resp.arrayBuffer() : null;
            }, signal);
            if (bytes) {
              const key = keys.get(assetId);
              // decodeAudioData detaches its argument.
              await restore(assetId, key ? bytes.slice(0) : bytes);
              if (signal.aborted) return;
              if (key) await localAudioCache.saveAudioAsset(key, bytes, { name: sample?.name });
              continue;
            }
          } catch (err) {
            if (signal.aborted) return;
            console.warn(`⚠️ Remote fetch failed for ${assetId}:`, err);
          }
          // A sound made here is still in the browser it was made in, also when its file is gone
          if (['frozen', 'recording'].includes(sample?.type)) {
            const own = await localAudioCache.loadAudioAsset(assetId);
            if (signal.aborted) return;
            if (own && !own.metadata.rehydrated) {
              try { await restore(assetId, own.arrayBuffer, own.metadata); continue; } catch { /* made again below */ }
            }
          }
        }
        stillMissingForRehydrate.push(assetId);
      }

      if (stillMissingForRehydrate.length === 0) return;

      // Tier 3: Auto-rehydrate frozen clips / samples from frozenSource or originalPattern
      try {
        const { consolidationService } = await import('../audio/ConsolidationService.js');
        for (const assetId of stillMissingForRehydrate) {
          if (signal.aborted) return;
          if (audioAssetManager.isLoaded(assetId)) continue;
          const clip = clipByAssetId.get(assetId);
          if (clip && (clip.isFrozen || clip.frozenSource || clip.originalPattern)) {
            await consolidationService.rehydrateFrozenClip(clip);
            continue;
          }
          const sample = sampleByAssetId.get(assetId);
          if (sample && (sample.type === 'frozen' || sample.originalPattern)) {
            await consolidationService.rehydrateFrozenSample(sample);
          }
        }
      } catch (err) {
        console.warn('⚠️ Background frozen clip rehydration failed:', err);
      }

      if (signal.aborted) return;
      reportMissingSounds(stillMissingForRehydrate
        .filter((assetId) => clipByAssetId.has(assetId) && !audioAssetManager.isLoaded(assetId))
        .map((assetId) => sampleByAssetId.get(assetId)?.name || clipByAssetId.get(assetId).name || 'Audio'));
    })();
  }

  static async _preloadProjectSamples(projectData, signal = workspaceSignal()) {
    const instruments = projectData.instruments || [];
    const engine = AudioEngineGlobal.get();
    if (!engine?.audioContext || !instruments.length) return;

    const { missing, buffers } = await getProjectBufferManager()
      .preloadProjectSamples(projectData, engine.audioContext, openingSong.arrived, signal);
    signal.throwIfAborted();
    reportMissingSounds(instruments
      .filter(inst => missing.has(inst.url) || inst.multiSamples?.some(sample => missing.has(sample.url)))
      .map(inst => inst.name));

    const samples = instruments.filter(inst => inst.type === 'sample' && inst.url && !missing.has(inst.url));
    if (samples.length) await engine.preloadSamples?.(samples, buffers);
    signal.throwIfAborted();
    for (const inst of samples) {
      const instrument = engine.instruments?.get(inst.id);
      const buffer = engine.sampleBuffers?.get(inst.id);
      if (instrument && buffer && instrument.buffer !== buffer) instrument.buffer = buffer;
    }
  }

  // =================== SERIALIZATION HELPERS ===================

  static serializeInstruments(store, audioStore) {
    const assetMap = new Map();
    (audioStore?.samples || []).forEach(sample => {
      if (!sample) return;
      assetMap.set(sample.assetId || sample.id, sample);
    });

    const mapSampleArray = (samples = []) => {
      if (!Array.isArray(samples)) return samples;
      return samples.map(sample => {
        if (!sample) return sample;
        const resolvedUrl = this._resolveAssetUrl(sample.url, sample.assetId, assetMap);
        if (resolvedUrl && resolvedUrl !== sample.url) {
          return { ...sample, url: resolvedUrl };
        }
        return sample;
      });
    };

    // As they stand in the rack: opening the project adds them in this order
    return inRackOrder(store.instruments, store.channelOrder).map(inst => {
      const resolvedUrl = this._resolveAssetUrl(inst.url, inst.assetId, assetMap);
      const resolvedSamples = mapSampleArray(inst.multiSamples);

      return {
        id: inst.id,
        name: inst.name,
        type: inst.type,
        color: inst.color,
        mixerTrackId: inst.mixerTrackId,
        url: resolvedUrl || inst.url,
        baseNote: inst.baseNote,
        envelope: inst.envelope,
        effectChain: instrumentChain(inst.effectChain, false),
        isMuted: inst.isMuted,
        cutItself: inst.cutItself,
        swing: savedOwnSwing(inst.swing),
        pianoRoll: inst.pianoRoll,
        multiSamples: resolvedSamples,
        presetName: inst.presetName,
        presetId: inst.presetId,
        assetId: inst.assetId,
        // The sound itself: every setting made in the instrument window
        ...pickPatch(inst.type, inst),
        ...voicing(inst, false),
        ...savedRackLevel(inst),
        // Don't serialize audioBuffer - it's too large
      };
    });
  }

  static serializePatterns(store) {
    const automationManager = getAutomationManager();

    return Object.entries(store.patterns || {}).map(([id, pattern]) => {
      // ✅ FIX: Pattern length is in settings.length, not pattern.length
      const patternLength = pattern.settings?.length || pattern.length || 64;

      // ✅ PHASE 4: Serialize automation lanes for each instrument in pattern
      const automation = {};
      if (pattern.data) {
        Object.keys(pattern.data).forEach(instrumentId => {
          const lanes = automationManager.getLanes(id, instrumentId);
          if (lanes && lanes.length > 0) {
            automation[instrumentId] = lanes.map(lane => lane.toJSON ? lane.toJSON() : lane);
          }
        });
      }

      return {
        id,
        name: pattern.name || id,
        data: pattern.data || {}, // Format: { instrumentId: [notes] }
        length: patternLength, // Pattern length in steps (for backward compatibility)
        settings: {
          length: patternLength,
          ...(pattern.settings?.keepSilence && { keepSilence: true }),
          quantization: pattern.settings?.quantization || '16n',
          loop: patternLoop(pattern) || undefined, // what is repeated of it, in steps
          swing: savedSwing(pattern.settings?.swing),
          cycles: savedCycles(pattern.settings?.cycles),
          markers: savedMarkers(pattern)
        },
        automation: Object.keys(automation).length > 0 ? automation : undefined // Only include if there's automation
      };
    });
  }

  static serializeArrangementTracks(store) {
    // ✅ FIX: Use arrangementTracks from useArrangementStore (not V2 store)
    return (store.arrangementTracks || []).map(track => ({
      id: track.id,
      name: track.name,
      volume: track.volume,
      pan: track.pan,
      muted: track.muted,
      solo: track.solo,
      color: track.color,
      height: track.height,
      locked: track.locked,
      collapsed: track.collapsed,
    }));
  }

  static serializeArrangementClips(store) {
    // ✅ FIX: Use arrangementClips from useArrangementStore (not V2 store)
    return (store.arrangementClips || []).map(clip => ({
      id: clip.id,
      trackId: clip.trackId,
      patternId: clip.patternId,
      startTime: clip.startTime,
      duration: clip.duration,
      color: clip.color,
      assetId: clip.assetId,
      sampleOffset: clip.sampleOffset,
      playbackRate: clip.playbackRate,
      channelId: clip.channelId,
      ...(clip.takeGroup && { takeGroup: clip.takeGroup }),
      type: clip.type, // 'pattern' or 'audio'
      name: clip.name,
      muted: clip.muted,
      locked: clip.locked,
      patternOffset: clip.patternOffset,
      gain: clip.gain,
      fadeIn: clip.fadeIn,
      fadeOut: clip.fadeOut,
      mixerChannelId: clip.mixerChannelId,
      isFrozen: clip.isFrozen,
      isFromExport: clip.isFromExport,
      originalPattern: clip.originalPattern,
      frozenSource: clip.frozenSource,
      ...(isAutomation(clip) && { offset: clip.offset, target: clip.target, points: clip.points }),
    }));
  }

  static _resolveAssetUrl(currentUrl, assetId, assetMap) {
    if (currentUrl && !currentUrl.startsWith('blob:')) {
      return currentUrl;
    }

    if (!assetId) {
      return currentUrl || null;
    }

    const asset = assetMap?.get(assetId);
    if (!asset) {
      return currentUrl || null;
    }

    if (asset.url && !asset.url.startsWith('blob:')) {
      return asset.url;
    }

    if (asset.storageKey) {
      return storageService.getCDNUrl(asset.storageKey, assetId);
    }

    return currentUrl || null;
  }

  static serializeMixerTracks(store) {
    return store.mixerTracks
      .filter(track => track.id !== 'master')
      .map(track => ({
        id: track.id,
        name: track.name,
        type: track.type,
        volume: track.volume,
        pan: track.pan,
        muted: Boolean(store.mutedChannels?.has(track.id)),
        solo: Boolean(store.soloedChannels?.has(track.id)),
        mono: Boolean(store.monoChannels?.has(track.id)),
        color: track.color,
        insertEffects: (track.insertEffects || []).map(saveInsert),
        sends: track.sends || [],
        output: track.output,
        eq: track.eq,
      }));
  }

  static serializeMasterChannel(store) {
    const master = store.mixerTracks.find(t => t.id === 'master');
    if (!master) return null;

    return {
      volume: master.volume,
      pan: master.pan,
      muted: Boolean(store.mutedChannels?.has('master')),
      mono: Boolean(store.monoChannels?.has('master')),
      insertEffects: (master.insertEffects || []).map(saveInsert),
      eq: master.eq,
    };
  }

  static serializeAudioAssets(store) {
    // useProjectAudioStore uses 'samples' array, not 'assets' Map
    if (!store || !store.samples) {
      return [];
    }
    return store.samples.map(sample => ({
      id: sample.id,
      name: sample.name,
      assetId: sample.assetId,
      url: sample.url,
      storageKey: sample.storageKey,
      storageProvider: sample.storageProvider,
      durationBeats: sample.durationBeats,
      durationSeconds: sample.durationSeconds,
      type: sample.type,
      originalPattern: sample.originalPattern,
      createdAt: sample.createdAt,
      metadata: sample.metadata,
      // Don't serialize buffer - too large
    }));
  }

  static serializeWorkspace(store) {
    return {
      viewMode: store.viewMode,
      selectedTrackId: store.selectedTrackId,
      selectedClipIds: store.selectedClipIds || [],
    };
  }

  // =================== DESERIALIZATION HELPERS ===================

  static deserializeInstruments(instruments) {
    const signal = workspaceSignal();
    const store = useInstrumentsStore.getState();
    const mixerStore = useMixerStore.getState();
    const projectAudioStore = useProjectAudioStore.getState();
    const assetMap = new Map();
    (projectAudioStore.samples || []).forEach(sample => {
      assetMap.set(sample.assetId || sample.id, sample);
    });
    console.log(`📦 Restoring ${instruments.length} instruments...`);

    // ✅ FIX: Build a map of mixer track names to track IDs for matching
    // This helps fix cases where instruments are saved with mixerTrackId: "master"
    // but mixer has a track with the same name as the instrument
    const mixerTrackNameMap = new Map();
    mixerStore.mixerTracks.forEach(track => {
      if (track.id !== 'master' && track.name) {
        // Normalize names for matching (case-insensitive, trim whitespace)
        const normalizedName = track.name.toLowerCase().trim();
        mixerTrackNameMap.set(normalizedName, track.id);
      }
    });

    console.log('🔍 Mixer track name map:', Array.from(mixerTrackNameMap.entries()).flat().join(','));

    // ✅ CRITICAL: Track used IDs to prevent duplicates
    const usedIds = new Set();
    const idMapping = new Map(); // Maps old ID -> new ID for duplicate resolution

    // Add instruments
    instruments.forEach(instData => {
      try {
        // ✅ FIX: Map legacy instrument types to current types
        let instrumentType = instData.type || 'sample';

        // Map 'sampler' to 'sample' (legacy type from DB)
        if (instrumentType === 'sampler') {
          instrumentType = 'sample';
        }

        // ✅ FIX: Migrate legacy 'samples' property to 'multiSamples'
        // Some legacy instruments store multi-sample data in 'samples' array
        if (instrumentType === 'sample' && !instData.multiSamples && Array.isArray(instData.samples)) {
          console.log(`📦 Migrating legacy 'samples' to 'multiSamples' for instrument: ${instData.name}`);
          instData.multiSamples = instData.samples;
        }

        // ✅ CRITICAL FIX: Correct misclassified instruments
        // Some instruments are saved as 'vasynth' or 'synth' but actually should be 'sample'
        // This is detected by having a NON-EMPTY multiSamples array OR Piano preset
        if (instrumentType === 'vasynth' || instrumentType === 'synth') {
          const hasNonEmptyMultiSamples = Array.isArray(instData.multiSamples) && instData.multiSamples.length > 0;
          const isSampleBasedPreset = instData.preset === 'Piano'; // Known sample-based preset

          if (hasNonEmptyMultiSamples || isSampleBasedPreset) {
            console.log(`🔧 Correcting misclassified instrument "${instData.name}": ${instrumentType} → sample`, {
              reason: hasNonEmptyMultiSamples ? `has multiSamples array (${instData.multiSamples.length} items)` : `sample-based preset: ${instData.preset}`
            });
            instrumentType = 'sample';
            instData.type = 'sample'; // ✅ CRITICAL: Also update the source object!
          }
        }

        // ✅ CRITICAL FIX: Restore missing multiSamples data from preset
        // If instrument has empty multiSamples array but is Piano preset, restore the data
        const isPianoPreset = instData.preset === 'Piano';
        const isPianoByName = instData.name?.toLowerCase().includes('piano');

        if (instrumentType === 'sample' &&
          Array.isArray(instData.multiSamples) &&
          instData.multiSamples.length === 0 &&
          (isPianoPreset || isPianoByName)) {

          console.warn(`⚠️ Restoring missing multiSamples for "${instData.name}" from Piano preset`);

          // Restore Piano multiSamples from known preset
          instData.multiSamples = [
            { url: '/audio/samples/instruments/piano/C1.ogg', note: 24, baseNote: 24 },
            { url: '/audio/samples/instruments/piano/C2.ogg', note: 36, baseNote: 36 },
            { url: '/audio/samples/instruments/piano/C3.ogg', note: 48, baseNote: 48 },
            { url: '/audio/samples/instruments/piano/C4.ogg', note: 60, baseNote: 60 },
            { url: '/audio/samples/instruments/piano/C5.ogg', note: 72, baseNote: 72 },
            { url: '/audio/samples/instruments/piano/C6.ogg', note: 84, baseNote: 84 },
            { url: '/audio/samples/instruments/piano/C7.ogg', note: 96, baseNote: 96 },
            { url: '/audio/samples/instruments/piano/C8.ogg', note: 108, baseNote: 108 }
          ];

          console.log(`✅ Restored ${instData.multiSamples.length} samples for "${instData.name}"`);
        }

        // ✅ CRITICAL: Ensure unique instrument ID
        let instrumentId = instData.id;
        if (!instrumentId || usedIds.has(instrumentId)) {
          const oldId = instrumentId;
          instrumentId = `inst-${uuidv4()}`;

          if (oldId) {
            console.warn(`⚠️ Duplicate instrument ID detected: "${oldId}" for instrument "${instData.name}". Regenerated as: ${instrumentId}`);
            idMapping.set(oldId, instrumentId);
          } else {
            console.warn(`⚠️ Missing instrument ID for "${instData.name}". Generated: ${instrumentId}`);
          }

          instData.id = instrumentId;
        }
        usedIds.add(instrumentId);

        // ✅ FIX: Auto-match mixer track by instrument name if mixerTrackId is "master"
        // This fixes the issue where instruments added later are saved with mixerTrackId: "master"
        // but mixer has a track with the same name
        let mixerTrackId = instData.mixerTrackId;
        const originalMixerTrackId = mixerTrackId;

        if (mixerTrackId === 'master' || !mixerTrackId) {
          const instrumentName = instData.name?.toLowerCase().trim();
          console.log(`🔍 Checking auto-match for "${instData.name}" (normalized: "${instrumentName}")`);
          console.log(`🔍 Available mixer track names:`, Array.from(mixerTrackNameMap.keys()));

          if (instrumentName && mixerTrackNameMap.has(instrumentName)) {
            const matchedTrackId = mixerTrackNameMap.get(instrumentName);
            mixerTrackId = matchedTrackId;
            console.log(`🔗 ✅ Auto-matched instrument "${instData.name}" to mixer track "${matchedTrackId}" (was: ${originalMixerTrackId})`);
          } else {
            console.log(`🔍 No match found for "${instData.name}" in mixer tracks`);
            // ✅ FIX: Try partial matching (e.g., "Piano" matches "Piano" track)
            // This handles cases where names might have slight variations
            const partialMatch = Array.from(mixerTrackNameMap.entries()).find(([trackName]) =>
              trackName.includes(instrumentName) || instrumentName.includes(trackName)
            );
            if (partialMatch) {
              mixerTrackId = partialMatch[1];
              console.log(`🔗 ✅ Partial match: instrument "${instData.name}" to mixer track "${partialMatch[1]}"`);
            }
          }
        } else {
          console.log(`🔍 Instrument "${instData.name}" already has mixerTrackId: ${mixerTrackId} (skipping auto-match)`);
        }

        // Ensure required fields
        const instrumentData = {
          ...instData,
          effectChain: instrumentChain(instData.effectChain, true),
          id: instrumentId, // Use validated unique ID
          type: instrumentType,
          cutItself: instData.cutItself ?? false, // what is new for an 808 is not for an old project
          ...voicing({ ...instData, type: instrumentType }, true),
          mixerTrackId: mixerTrackId || instData.mixerTrackId || 'master', // Fallback to master if no match
          ...(playedWithEnvelope(instData, instrumentType) && { envelopeEnabled: true }),
        };

        const resolvedInstrumentUrl = this._resolveAssetUrl(instrumentData.url, instrumentData.assetId, assetMap);
        if (resolvedInstrumentUrl) {
          instrumentData.url = resolvedInstrumentUrl;
        }

        // ✅ FIX: Resolve asset URLs for multiSamples
        if (Array.isArray(instrumentData.multiSamples)) {
          instrumentData.multiSamples = instrumentData.multiSamples.map(sample => {
            if (!sample) return sample;
            const resolvedSampleUrl = this._resolveAssetUrl(sample.url, sample.assetId, assetMap);
            if (resolvedSampleUrl && resolvedSampleUrl !== sample.url) {
              return { ...sample, url: resolvedSampleUrl };
            }
            return sample;
          });
        }

        // ✅ CRITICAL: Log the final mixerTrackId before passing to handleAddNewInstrument
        console.log(`📝 Restoring instrument "${instrumentData.name}" with mixerTrackId: ${instrumentData.mixerTrackId} (original: ${originalMixerTrackId})`);

        // Store mute state before adding instrument (will be restored after)
        const savedMuteState = instrumentData.isMuted !== undefined ? instrumentData.isMuted : false;

        store.handleAddNewInstrument(instrumentData);
        console.log(`✅ Restored instrument: ${instrumentData.name} (${instrumentType}) → ${instrumentData.mixerTrackId}`);

        // ✅ FIX: Restore mute state to audio engine after instrument is created
        if (savedMuteState) {
          // Use dynamic import to avoid circular dependencies
          import('../services/InstrumentService.js').then(({ InstrumentService }) => {
            // Wait a bit for instrument to be fully created in audio engine
            setTimeout(() => {
              if (signal.aborted) return;
              InstrumentService.setMute(instrumentData.id, savedMuteState);
              console.log(`🔇 Restored mute state for instrument ${instrumentData.name}: ${savedMuteState}`);
            }, 100);
          }).catch(err => {
            console.warn('⚠️ Failed to restore mute state:', err);
          });
        }
      } catch (error) {
        console.error(`❌ Failed to restore instrument ${instData.id}:`, error);
      }
    });

    // ✅ Log ID mapping summary if any duplicates were found
    if (idMapping.size > 0) {
      console.log(`🔄 Regenerated ${idMapping.size} duplicate instrument IDs:`, Object.fromEntries(idMapping));
    }
  }

  static deserializePatterns(patterns) {
    const store = useArrangementStore.getState();

    // Handle both array and object formats
    const patternsArray = Array.isArray(patterns)
      ? patterns
      : Object.values(patterns || {});

    console.log(`📦 Restoring ${patternsArray.length} patterns...`);

    // Restore patterns
    patternsArray.forEach(pattern => {
      try {
        const patternId = pattern.id;

        // ✅ FIX: Create pattern with specific ID if it doesn't exist
        if (!store.patterns[patternId]) {
          // Create pattern manually with the correct ID instead of letting createPattern generate a new one
          const newPattern = {
            id: patternId,
            name: pattern.name || patternId,
            data: {}, // Will be populated below
            settings: {
              length: pattern.length || pattern.settings?.length || 64,
              ...(pattern.settings?.keepSilence && { keepSilence: true }),
              quantization: pattern.settings?.quantization || '16n',
              loop: patternLoop(pattern) || undefined,
              swing: savedSwing(pattern.settings?.swing),
          cycles: savedCycles(pattern.settings?.cycles),
              markers: savedMarkers(pattern)
            }
          };

          // Add pattern to store using setState
          useArrangementStore.setState(state => ({
            patterns: { ...state.patterns, [patternId]: newPattern },
            patternOrder: state.patternOrder.includes(patternId)
              ? state.patternOrder
              : [...state.patternOrder, patternId]
          }));

          console.log(`✅ Created pattern: ${patternId}`);
        }

        // ✅ FIX: Restore pattern length if provided
        // Pattern length can be in pattern.length or pattern.settings.length
        if (store.patterns[patternId]) {
          const currentPattern = store.patterns[patternId];
          const patternLength = pattern.length || pattern.settings?.length || currentPattern.settings?.length || 64;

          // Update pattern with length in settings using setState
          useArrangementStore.setState(state => ({
            patterns: {
              ...state.patterns,
              [patternId]: {
                ...currentPattern,
                settings: {
                  ...currentPattern.settings,
                  length: patternLength,
                  ...(pattern.settings?.keepSilence && { keepSilence: true }),
                  quantization: pattern.settings?.quantization || currentPattern.settings?.quantization || '16n',
                  loop: patternLoop(pattern) || undefined,
                  swing: savedSwing(pattern.settings?.swing),
          cycles: savedCycles(pattern.settings?.cycles),
                  markers: savedMarkers(pattern)
                }
              }
            }
          }));
        }

        // ✅ FIX: Restore pattern data (notes) - handle both object and array formats
        if (pattern.data) {
          // pattern.data can be:
          // 1. Object: { instrumentId: [notes] }
          // 2. Already in correct format
          const patternData = typeof pattern.data === 'object' && !Array.isArray(pattern.data)
            ? pattern.data
            : {};

          Object.entries(patternData).forEach(([instrumentId, notes]) => {
            try {
              // Ensure notes is an array
              const notesArray = Array.isArray(notes) ? notes : [];
              if (notesArray.length > 0) {
                store.updatePatternNotes(patternId, instrumentId, notesArray, { loading: true });
                console.log(`  ✅ Restored ${notesArray.length} notes for instrument ${instrumentId}`);
              }
            } catch (error) {
              console.warn(`  ⚠️ Failed to restore notes for instrument ${instrumentId}:`, error);
            }
          });
        }

        // ✅ PHASE 4: Restore automation lanes for each instrument in pattern
        if (pattern.automation) {
          try {
            const automationManager = getAutomationManager();
            Object.entries(pattern.automation).forEach(([instrumentId, lanesData]) => {
              try {
                if (lanesData && Array.isArray(lanesData) && lanesData.length > 0) {
                  // Use initializeLanes to restore from saved data
                  automationManager.initializeLanes(patternId, instrumentId, lanesData);
                  console.log(`  ✅ Restored ${lanesData.length} automation lanes for instrument ${instrumentId}`);
                }
              } catch (error) {
                console.warn(`  ⚠️ Failed to restore automation for instrument ${instrumentId}:`, error);
              }
            });
          } catch (error) {
            console.warn(`  ⚠️ Failed to restore automation for pattern ${patternId}:`, error);
          }
        }

        console.log(`✅ Restored pattern: ${patternId}`);
      } catch (error) {
        console.error(`❌ Failed to restore pattern ${pattern.id}:`, error);
      }
    });

    // ✅ FIX: Ensure at least one pattern is active after restore
    const restoredPatternIds = Object.keys(store.patterns);
    if (restoredPatternIds.length > 0 && !store.activePatternId) {
      // If no active pattern, set first pattern as active
      const firstPatternId = restoredPatternIds[0];
      store.setActivePatternId(firstPatternId);
      console.log(`✅ Set first pattern as active: ${firstPatternId}`);
    } else if (restoredPatternIds.length > 0 && !store.patterns[store.activePatternId]) {
      // If active pattern doesn't exist, set first pattern as active
      const firstPatternId = restoredPatternIds[0];
      store.setActivePatternId(firstPatternId);
      console.log(`✅ Active pattern not found, switched to first pattern: ${firstPatternId}`);
    }

    // ✅ FIX: Update nextPatternNumber based on highest existing pattern number
    // This prevents pattern number collisions (e.g. creating pattern-1 when it exists)
    let maxPatternNum = 0;
    restoredPatternIds.forEach(id => {
      const match = id.match(/pattern-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxPatternNum) {
          maxPatternNum = num;
        }
      }
    });

    // Set next number to max + 1
    // If no patterns (max=0), default to 1 (or 2 if we want next one)
    // If pattern-1 exists (max=1), next is 2
    const nextNum = Math.max(1, maxPatternNum + 1);

    useArrangementStore.setState({ nextPatternNumber: nextNum });
    console.log(`🔢 Updated nextPatternNumber to ${nextNum} (max existing: ${maxPatternNum})`);

    // Restore pattern order and active pattern if available
    // Note: pattern_order is stored in metadata, will be restored in main deserialize method
  }

  static deserializePatternOrder(patternOrder, activePatternId) {
    const store = useArrangementStore.getState();

    // ✅ FIX: Restore pattern order if provided
    if (patternOrder && Array.isArray(patternOrder)) {
      // Filter to only include patterns that exist
      const validPatternOrder = patternOrder.filter(id => store.patterns[id]);

      if (validPatternOrder.length > 0) {
        // Update pattern order (if store supports it)
        // Note: patternOrder might be read-only, so we'll just ensure active pattern is set
      }
    }

    // ✅ FIX: Set active pattern - ensure it exists, otherwise use first available
    if (activePatternId && store.patterns[activePatternId]) {
      store.setActivePatternId(activePatternId);
      console.log(`✅ Set active pattern: ${activePatternId}`);
    } else {
      // If active pattern doesn't exist or not provided, use first available
      const availablePatterns = Object.keys(store.patterns);
      if (availablePatterns.length > 0) {
        const firstPatternId = availablePatterns[0];
        store.setActivePatternId(firstPatternId);
        console.log(`✅ Set first pattern as active: ${firstPatternId}`);
      }
    }
  }

  static deserializeArrangement(arrangement) {
    const store = useArrangementStore.getState();
    console.log(`📦 Restoring arrangement...`);

    try {
      // In one piece: a screen that is open on the store never sees half a song, or a list that grows unnoticed
      const tracks = [];
      const clips = [...store.arrangementClips];

      // Restore arrangement tracks
      if (arrangement.tracks && Array.isArray(arrangement.tracks)) {
        arrangement.tracks.forEach((track, index) => {
          try {
            // Use addArrangementTrack method to properly create tracks
            const newTrack = {
              id: track.id,
              name: track.name,
              volume: track.volume ?? 1.0,
              pan: track.pan ?? 0,
              muted: track.muted ?? false,
              solo: track.solo ?? false,
              color: track.color || TRACK_COLORS[index % TRACK_COLORS.length],
              height: track.height ?? 80,
              locked: track.locked ?? false,
              collapsed: track.collapsed ?? false,
            };

            tracks.push(newTrack);
            console.log(`✅ Restored arrangement track: ${track.name}`);
          } catch (error) {
            console.error(`❌ Failed to restore track ${track.id}:`, error);
          }
        });
      }

      // Restore arrangement clips
      if (arrangement.clips && Array.isArray(arrangement.clips)) {
        arrangement.clips.forEach(clip => {
          try {
            // Check if clip already exists
            const existingClip = clips.find(c => c.id === clip.id);
            if (!existingClip) {
              const newClip = {
                id: clip.id,
                type: clip.type || 'pattern',
                trackId: clip.trackId,
                startTime: clip.startTime,
                duration: clip.duration,
                color: clip.color,
                patternId: clip.patternId,
                assetId: clip.assetId,
                sampleOffset: clip.sampleOffset || 0,
                playbackRate: clip.playbackRate,
                channelId: clip.channelId,
                ...(clip.takeGroup && { takeGroup: clip.takeGroup }),
                patternOffset: clip.patternOffset || 0,
                gain: clip.gain ?? 0,
                fadeIn: clip.fadeIn ?? 0,
                fadeOut: clip.fadeOut ?? 0,
                mixerChannelId: clip.mixerChannelId ?? null,
                isFrozen: Boolean(clip.isFrozen),
                isFromExport: Boolean(clip.isFromExport),
                originalPattern: clip.originalPattern ?? null,
                frozenSource: clip.frozenSource ?? null,
                muted: clip.muted ?? false,
                locked: clip.locked ?? false,
                name: clip.name,
                ...(isAutomation(clip) && { offset: clip.offset || 0, target: clip.target, points: clip.points || [] }),
              };

              clips.push(newClip);
              console.log(`✅ Restored arrangement clip: ${clip.id}`);
            }
          } catch (error) {
            console.error(`❌ Failed to restore clip ${clip.id}:`, error);
          }
        });
      }

      useArrangementStore.setState({ arrangementTracks: tracks, arrangementClips: clips });
      syncClipReferences([], clips);

      // Restore markers
      if (arrangement.markers && Array.isArray(arrangement.markers)) {
        useArrangementStore.setState({ arrangementMarkers: arrangement.markers });
      }

      // Restore loop regions
      if (arrangement.loop_regions && Array.isArray(arrangement.loop_regions)) {
        useArrangementStore.setState({ arrangementLoopRegions: arrangement.loop_regions });
      }
    } catch (error) {
      console.error('❌ Failed to restore arrangement:', error);
    }
  }

  static async deserializeMixer(mixer) {
    const store = useMixerStore.getState();
    console.log(`📦 Restoring mixer...`);

    try {
      // Get master track
      const masterTrack = store.mixerTracks.find(t => t.id === 'master') || {
        id: 'master',
        name: 'Master',
        type: 'master',
        volume: 0,
        pan: 0,
        isMuted: false,
        isSolo: false,
        color: '#8b5cf6',
        output: null,
        sends: [],
        insertEffects: [],
        eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
      };

      // Build all tracks array
      const newTracks = [{
        ...masterTrack,
        insertEffects: Array.isArray(mixer.master?.insertEffects) ? mixer.master.insertEffects.map(restoreInsert) : [],
      }];

      // Restore mixer tracks
      if (mixer.tracks && Array.isArray(mixer.tracks)) {
        mixer.tracks.forEach(track => {
          try {
            const normalizedInsertEffects = (track.insertEffects || []).map(restoreInsert);
            const normalizedSends = Array.isArray(track.sends)
              ? track.sends
              : Object.entries(track.sends || {})
                .filter(([key]) => !key.endsWith('_muted'))
                .map(([busId, value]) => {
                  const levelLinear = typeof value === 'number'
                    ? Math.min(1, Math.max(0, value > 1 ? value : Math.pow(10, value / 20)))
                    : 0.5;
                  return {
                    busId,
                    level: levelLinear,
                    preFader: false
                  };
                });

            // Create new track with template data
            const newTrack = {
              id: track.id,
              name: track.name || `Track ${track.id}`,
              type: track.type || 'track', // ✅ FIX: Use 'track' instead of 'channel' to match Mixer.jsx filter
              volume: track.volume ?? 0,
              pan: track.pan ?? 0,
              // ✅ FIX: Map DB properties (muted/solo) to store properties (isMuted/isSolo)
              isMuted: track.muted !== undefined ? track.muted : (track.isMuted ?? false),
              isSolo: track.solo !== undefined ? track.solo : (track.isSolo ?? false),
              color: track.color || '#3b82f6',
              output: track.output || 'master',
              sends: normalizedSends,
              insertEffects: normalizedInsertEffects,
              eq: track.eq || {
                enabled: false,
                lowGain: 0,
                midGain: 0,
                highGain: 0,
              },
            };

            newTracks.push(newTrack);
            console.log(`✅ Restored mixer track: ${newTrack.name} (${newTrack.id})`);
          } catch (error) {
            console.error(`❌ Failed to restore mixer track ${track.id}:`, error);
          }
        });
      }

      // ✅ CRITICAL: Update store using Zustand's set() method
      // This ensures the store is properly updated and reactive
      useMixerStore.setState({ mixerTracks: newTracks });
      console.log(`✅ Updated mixer store with ${newTracks.length} tracks (1 master + ${newTracks.length - 1} channels)`);

      // ✅ FIX: Don't restore effects here - they're already in the store (line 953)
      // and will be synced to AudioEngine by _syncMixerTracksToAudioEngine() in deserialize()
      // Restoring them here with handleMixerEffectAdd() would create duplicate effects with new IDs

      // Mute, solo and mono: replaced as a whole, so nothing stays from the project before.
      // The engine gets them in syncMixerTracks(), when its channels exist.
      const channels = [...(mixer.tracks || []), ...(mixer.send_channels || []), { ...mixer.master, id: 'master' }];
      const switchedOn = (isOn) => new Set(channels.filter((c) => c && isOn(c)).map((c) => c.id));
      useMixerStore.setState({
        mutedChannels: switchedOn((c) => c.muted ?? c.isMuted),
        soloedChannels: switchedOn((c) => c.solo ?? c.isSolo),
        monoChannels: switchedOn((c) => c.mono),
      });

      // Restore track parameters (volume, pan) for each track
      newTracks.forEach(track => {
        try {
          // Restore track parameters
          if (track.volume !== undefined && track.id !== 'master') {
            store.handleMixerParamChange(track.id, 'volume', track.volume);
          }
          if (track.pan !== undefined && track.id !== 'master') {
            store.handleMixerParamChange(track.id, 'pan', track.pan);
          }
        } catch (error) {
          console.error(`❌ Failed to restore parameters for track ${track.id}:`, error);
        }
      });

      // Restore master channel parameters
      if (mixer.master) {
        const masterTrackInArray = newTracks.find(t => t.id === 'master');
        if (masterTrackInArray) {
          Object.assign(masterTrackInArray, {
            volume: mixer.master.volume ?? masterTrackInArray.volume,
            pan: mixer.master.pan ?? masterTrackInArray.pan,
            // ✅ FIX: Map DB properties (muted/solo) to store properties (isMuted/isSolo)
            isMuted: mixer.master.muted !== undefined ? mixer.master.muted : (mixer.master.isMuted ?? masterTrackInArray.isMuted),
            isSolo: mixer.master.solo !== undefined ? mixer.master.solo : (mixer.master.isSolo ?? masterTrackInArray.isSolo),
          });

          // Update store again with updated master
          useMixerStore.setState({ mixerTracks: newTracks });

          // Restore master parameters
          if (mixer.master.volume !== undefined) {
            store.handleMixerParamChange('master', 'volume', mixer.master.volume);
          }
          if (mixer.master.pan !== undefined) {
            store.handleMixerParamChange('master', 'pan', mixer.master.pan);
          }

          // ✅ FIX: Don't rebuild master chain here - effects are already in the store (line 1019)
          // and will be synced to AudioEngine by _syncMixerTracksToAudioEngine() in deserialize()

          console.log(`✅ Restored master channel with ${masterTrackInArray.insertEffects.length} effects`);
        }
      }

      // Restore send channels (aux buses) if provided - convert to bus tracks
      if (Array.isArray(mixer.send_channels)) {
        const sendChannelsAsBusTracks = mixer.send_channels.map((sendChannel, index) => {
          const safeChannel = sendChannel || {};
          return {
            id: safeChannel.id || `bus-${index + 1}`,
            name: safeChannel.name || `Bus ${index + 1}`,
            type: 'bus',
            volume: safeChannel.volume ?? 0,
            pan: safeChannel.pan ?? 0,
            isMuted: safeChannel.muted ?? false,
            isSolo: safeChannel.solo ?? false,
            color: '#f59e0b', // Bus color
            output: 'master',
            sends: [],
            insertEffects: (safeChannel.insertEffects || []).map(restoreInsert),
            eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 }
          };
        });

        // A saved bus may also have a legacy send entry. The mixer track owns its inserts.
        const buses = sendChannelsAsBusTracks.filter(bus => !newTracks.some(track => track.id === bus.id));

        // Also keep sendChannels for backward compatibility
        const normalizedSendChannels = mixer.send_channels.map((sendChannel, index) => {
          const safeChannel = sendChannel || {};
          return {
            id: safeChannel.id || `send-${index + 1}`,
            name: safeChannel.name || `Send ${index + 1}`,
            type: safeChannel.type || 'send',
            masterLevel: safeChannel.masterLevel ?? safeChannel.master_level ?? 0,
            pan: safeChannel.pan ?? 0,
            ...safeChannel,
            ...(safeChannel.insertEffects && { insertEffects: sendChannelsAsBusTracks[index].insertEffects })
          };
        });

        useMixerStore.setState(state => ({
          ...state,
          mixerTracks: [...state.mixerTracks, ...buses],
          sendChannels: normalizedSendChannels
        }));

        console.log(`✅ Restored ${sendChannelsAsBusTracks.length} send channels as bus tracks`);
      } else {
        console.log('ℹ️ No send channels found in project data - keeping current defaults');
      }

      // ✅ FIX: Don't sync mixer tracks to AudioEngine here
      // This is now handled in deserialize() method (after deserializeMixer() call)
      // which ensures proper order: mixer → sync → samples → instruments
    } catch (error) {
      console.error('❌ Failed to restore mixer:', error);
    }
  }

  static deserializeTimeline(timeline) {
    console.log(`📦 Restoring timeline settings...`);

    try {
      // Timeline store methods may vary, update what's available
      if (timeline.total_beats) {
        // Update timeline if method exists
        console.log(`✅ Timeline settings restored`);
      }
    } catch (error) {
      console.error('❌ Failed to restore timeline:', error);
    }
  }

  static deserializeAudioAssets(assets) {
    const store = useProjectAudioStore.getState();
    console.log(`📦 Restoring ${assets.length} audio samples...`);

    // Clear existing samples
    store.clearAll();

    try {
      assets.forEach(sample => {
        try {
          // Add sample to store
          // Note: audioBuffer is not serialized, so samples will need to be reloaded
          if (store.addSample) {
            store.addSample({
              id: sample.id,
              name: sample.name,
              assetId: sample.assetId,
              url: sample.url,
              storageKey: sample.storageKey,
              storageProvider: sample.storageProvider,
              durationBeats: sample.durationBeats,
              durationSeconds: sample.durationSeconds,
              type: sample.type || 'frozen',
              originalPattern: sample.originalPattern,
              createdAt: sample.createdAt,
              metadata: sample.metadata || {},
            });
            console.log(`✅ Restored audio sample: ${sample.name}`);
          }
        } catch (error) {
          console.error(`❌ Failed to restore asset ${sample?.id}:`, error);
        }
      });
    } catch (error) {
      console.error('❌ Failed to restore audio assets:', error);
    }
  }

  static deserializeWorkspace(workspace) {
    const store = useArrangementWorkspaceStore.getState();
    console.log(`📦 Restoring workspace settings...`);

    try {
      if (workspace.viewMode && store.setViewMode) {
        store.setViewMode(workspace.viewMode);
      }

      if (workspace.selectedTrackId && store.setSelectedTrackId) {
        store.setSelectedTrackId(workspace.selectedTrackId);
      }

      if (workspace.selectedClipIds && store.setSelectedClipIds) {
        store.setSelectedClipIds(workspace.selectedClipIds);
      }

      console.log(`✅ Workspace settings restored`);
    } catch (error) {
      console.error('❌ Failed to restore workspace:', error);
    }
  }
}

