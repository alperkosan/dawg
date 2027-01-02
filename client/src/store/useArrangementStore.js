// src/store/useArrangementStore.js
// ✅ UNIFIED ARRANGEMENT STORE
// NativeAudioEngine entegrasyonu için modernize edildi.
// Phase 1: Store Consolidation - Merged useArrangementV2Store functionality
import { savedCycles } from '@/lib/audio/rowCycles';
import { savedSwing, swingOf } from '@/lib/audio/swing';
import { joinPlan, joinRow, sourceAt } from '@/lib/utils/joinClips';
import { patternSteps } from '@/lib/automation/automationValues';
import { clipsAfterLength, nextPatternName, withNotes } from '@/lib/utils/patternUtils.js';
import { laneOf } from '@/lib/ui/lanes';
import { silentTracks } from '@/lib/utils/clipPlace';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { create } from 'zustand';
import { nanoid } from 'nanoid';
import { inOrder } from '@/lib/utils/markers';
import { activeLoopRegion } from '@/lib/core/loopRange';
import { isAutomation, positionOf } from '@/lib/automation/songAutomation';
import { songTempoMap } from '@/lib/automation/songTempoMap';
import { getCurrentSampleRate } from '@/lib/audio/audioRenderConfig';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { storeManager } from './StoreManager';
import { usePanelsStore } from './usePanelsStore';
import { usePlaybackStore } from './usePlaybackStore';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager.js';


// ============================================================================
// HELPERS - Arrangement Tracks & Clips
// ============================================================================

export const TRACK_COLORS = [
  '#4ECDC4', '#8B5CF6', '#F59E0B', '#EC4899',
  '#3B82F6', '#10B981', '#F97316', '#06B6D4'
];

const createArrangementTrack = (name, index, color) => ({
  id: `track-${nanoid(8)}`,
  name: name || `Track ${index + 1}`,
  color: color || TRACK_COLORS[index % TRACK_COLORS.length],
  height: 80,
  volume: 1.0,
  pan: 0,
  muted: false,
  solo: false,
  locked: false,
  collapsed: false
});

/** The track with this id. An empty lane becomes one now, and so do the lanes above it: a track is known by its place. */
const trackOnLane = (id, get, set) => {
  const lane = laneOf(id);
  if (lane < 0) return id;
  const tracks = [...get().arrangementTracks];
  if (lane >= tracks.length) {
    while (tracks.length <= lane) tracks.push(createArrangementTrack(null, tracks.length));
    set({ arrangementTracks: tracks });
    if (get()._audioEngine || AudioEngineGlobal.get()) get()._syncArrangementTracksToAudioEngine();
  }
  return tracks[lane].id;
};

/** The first track under these clips that holds nothing and changes nothing; made when there is none. */
const freeTrackBelow = (clipIds, name, get, set) => {
  const { arrangementTracks: tracks, arrangementClips: clips } = get();
  const sources = new Set(clips.filter(c => clipIds.includes(c.id)).map(c => c.trackId));
  const used = new Set(clips.map(c => c.trackId));
  const lowest = tracks.findLastIndex(track => sources.has(track.id));
  const free = tracks.slice(lowest + 1).find(({ id, muted, solo, locked, volume, pan }) =>
    !used.has(id) && !muted && !solo && !locked && Math.abs((volume ?? 1) - 1) < 0.001 && Math.abs(pan ?? 0) < 0.001);
  if (free) return free.id;
  const made = createArrangementTrack(name, tracks.length);
  set({ arrangementTracks: [...tracks, made] });
  if (get()._audioEngine || AudioEngineGlobal.get()) get()._syncArrangementTracksToAudioEngine();
  return made.id;
};

/** The loop that is played follows what was set; which one that is depends on the mode (lib/core/loopRange). */
const syncLoop = ({ switchOn = false } = {}) => {
  try {
    const playback = usePlaybackStore.getState();
    if (switchOn && !playback.loopEnabled) playback.setLoopEnabled(true);
    playback.updateLoopLength();
  } catch { /* no transport yet: it reads the loop when it starts */ }
};

function uniquePatternName(patterns, name) {
  const base = name.replace(/\s+#\d+$/, '').replace(/\s+Copy$/i, '');
  const names = new Set(Object.values(patterns).map(p => p.name));
  let i = 2;
  while (names.has(`${base} #${i}`)) i++;
  return `${base} #${i}`;
}

// A snapshot replaces clips without going through add/remove. Avoid dropping metadata while an asset is still used.
export function syncClipReferences(before, after) {
  const counts = new Map();
  for (const c of before) if (c.type === 'audio' && c.assetId) counts.set(c.assetId, 0);
  for (const c of after) if (c.type === 'audio' && c.assetId) counts.set(c.assetId, (counts.get(c.assetId) || 0) + 1);
  for (const [id, count] of counts) {
    const delta = count - audioAssetManager.getAssetRefCount(id);
    for (let i = 0; i < delta; i++) audioAssetManager.addAssetReference(id);
    for (let i = 0; i > delta; i--) audioAssetManager.removeAssetReference(id);
  }
}

export const sampleRateOf = clip => audioAssetManager.getAsset(clip.assetId)?.buffer?.sampleRate
  || clip.audioBuffer?.sampleRate || getCurrentSampleRate();

const cloneArrangementSnapshot = (state) => ({
  arrangementTracks: state.arrangementTracks.map(t => ({ ...t })),
  arrangementClips: state.arrangementClips.map(c => ({ ...c })),
  arrangementMarkers: state.arrangementMarkers.map(m => ({ ...m })),
  arrangementLoopRegions: state.arrangementLoopRegions.map(r => ({ ...r }))
});

const withName = (patterns, id, name) => (patterns[id] ? { ...patterns, [id]: { ...patterns[id], name } } : patterns);

/** Is a track muted or soloed in one of the lists and not in the other? */
const otherSwitches = (tracks, next = tracks) => ['muted', 'solo'].some(name => {
  const on = (list) => list.filter(t => t[name]).map(t => t.id).sort().join('\n');
  return on(tracks) !== on(next);
});

/**
 * Mute and solo of the tracks into their sound, by the rule of their patterns: with a solo only soloed tracks are heard. All
 * of it is `userMuted`; `soloMuted` of these inserts belongs to the solo of the mixer, which may be on at the same time.
 */
function settleTrackSwitches({ arrangementTracks, _audioEngine, _trackChannelMap }) {
  const inserts = (_audioEngine || AudioEngineGlobal.get())?.mixerInserts;
  const silent = silentTracks(arrangementTracks);
  for (const track of arrangementTracks) {
    const insert = inserts?.get(_trackChannelMap.get(track.id));
    if (typeof insert?.setSoloMute !== 'function') continue;
    insert.userMuted = silent.has(track.id);
    insert._updateEffectiveMute();
  }
}

const createAudioClip = (trackId, startTime, assetId, duration, name) => ({
  id: `clip-${nanoid(8)}`,
  type: 'audio',
  trackId,
  startTime,
  duration,
  assetId,
  sampleOffset: 0,
  playbackRate: 1.0,
  fadeIn: 0,
  fadeOut: 0,
  gain: 0,
  name: name || 'Audio Clip',
  // ✅ PHASE 2: Color removed - audio clips use fixed Zenith cyan color (#4ECDC4)
  muted: false,
  locked: false,
  // Shared editing system
  isUnique: false,
  uniqueMetadata: null,
  mixerChannelId: null // DEPRECATED: kept for backward compatibility
});

const createPatternClip = (trackId, startTime, patternId, duration, instrumentId, name) => ({
  id: `clip-${nanoid(8)}`,
  type: 'pattern',
  trackId,
  startTime,
  duration,
  patternId,
  instrumentId,
  loopCount: 1,
  name: name || 'Pattern',
  // ✅ SPLIT SUPPORT: patternOffset for split clips (in steps, 16th notes)
  // 0 = start from beginning of pattern, >0 = skip steps from pattern start
  patternOffset: 0,
  // ✅ PHASE 2: Color removed - pattern clips use fixed Zenith purple color (#8b5cf6)
  muted: false,
  locked: false
});

const createMarker = (time, label, color) => ({
  id: `marker-${nanoid(8)}`,
  time,
  label: label || 'Marker',
  color: color || '#8b5cf6'
});

const createLoopRegion = (startTime, endTime, label, color) => ({
  id: `loop-${nanoid(8)}`,
  startTime,
  endTime,
  label: label || 'Loop',
  color: color || '#22c55e'
});

/**
 * ⚡ OPTIMIZED: Throttled orchestrator to prevent excessive heavy operations
 * Zustand store'ları arasında iletişimi sağlayan bir "orkestra şefi".
 */
const arrangementStoreOrchestrator = (config) => (set, get, api) => {
  const store = config(set, get, api);

  // Throttling for heavy operations
  let updateLoopLengthTimeout = null;

  const throttledUpdateLoopLength = () => {
    if (updateLoopLengthTimeout) return; // Already scheduled
    updateLoopLengthTimeout = setTimeout(() => {
      // ✅ PERFORMANCE: Use StoreManager for loop length updates
      storeManager.updateLoopLength();
      updateLoopLengthTimeout = null;
    }, 50); // 50ms throttle
  };

  // ✅ CRITICAL FIX: Disable automatic reschedule on pattern note updates
  // Now using EventBus system (NOTE_ADDED, NOTE_REMOVED, NOTE_MODIFIED)
  // which handles smart incremental scheduling instead of full reschedule
  const originalUpdatePatternNotes = store.updatePatternNotes;
  store.updatePatternNotes = (...args) => {
    originalUpdatePatternNotes(...args);
    // Throttled heavy operations
    throttledUpdateLoopLength();
    // ❌ REMOVED: throttledReschedule() - causes stuck notes during playback
    // EventBus handles scheduling now
  };

  const originalSetActivePatternId = store.setActivePatternId;
  store.setActivePatternId = (...args) => {
    originalSetActivePatternId(...args);
    const activePatternId = args[0];
    const playbackState = usePlaybackStore.getState();
    // Selecting a clip or browsing patterns in Song mode must NEVER disrupt Song playback or overwrite Song loop length!
    if (playbackState.playbackMode === 'pattern') {
      playbackState.updateLoopLength();
      const engine = AudioEngineGlobal.get();
      const playback = engine?.playbackFacade || engine?.playbackManager;
      playback?.reschedule?.('active-pattern-change');
      import('@/lib/core/EventBus').then(({ default: EventBus }) => {
        EventBus.emit('pattern:changed', { patternId: activePatternId });
      }).catch(() => {});
    }
  };

  return store;
};

// Set while asOneUndoStep runs
let undoStep = null;

export const useArrangementStore = create(arrangementStoreOrchestrator((set, get) => ({
  // ========================================================
  // === PATTERN MANAGEMENT (Existing) ===
  // ========================================================
  patterns: {}, // ✅ Empty project - start with no patterns
  patternOrder: [], // ✅ Empty project - start with no pattern order
  tracks: [], // ✅ Empty project - start with no tracks
  clips: [], // ✅ Empty project - start with no clips
  activePatternId: null, // ✅ Start with no active pattern (will be set by deserializer)
  songLength: 128, // bar cinsinden
  zoomX: 1,

  // ========================================================
  // === ARRANGEMENT PANEL STATE (New - from useArrangementV2Store) ===
  // ========================================================

  // Arrangement tracks (separate from pattern tracks)
  arrangementTracks: [], // ✅ Empty project - start with no arrangement tracks

  // Arrangement clips (separate from pattern clips)
  arrangementClips: [],

  // Selection
  selectedClipIds: [],

  // Clipboard
  clipboard: null,

  // Markers
  arrangementMarkers: [],

  // Loop regions (arrangement-specific, separate from pattern loop regions)
  arrangementLoopRegions: [],
  activeLoopRegionId: null, // of several loops the one that plays: touched last

  // Viewport
  viewportOffset: { x: 0, y: 0 },
  zoom: { x: 1, y: 1 },
  snapEnabled: true,
  snapSize: 4, // one bar, in beats: songs are laid out in bars, Shift moves freely

  // History
  history: {
    past: [],
    future: [],
    maxSize: 50
  },

  // Audio engine integration
  _audioEngine: null,
  _trackChannelMap: new Map(), // Map track IDs to mixer channel IDs

  // Loop regions for infinite canvas (legacy - pattern loop regions)
  loopRegions: [],

  // ========================================================
  // === PATTERN MANAGEMENT ===
  // ========================================================
  nextPatternNumber: 1, // For creating pattern-1, pattern-2, etc.

  // --- EYLEMLER (ACTIONS) ---

  setActivePatternId: (patternId) => {
    const state = get();

    // ✅ FIX: Ensure pattern exists, if not, select first available pattern
    if (!state.patterns[patternId]) {
      const availablePatterns = state.patternOrder.filter(id => state.patterns[id]);
      if (availablePatterns.length > 0) {
        const firstPattern = availablePatterns[0];
        console.warn(`⚠️ Pattern ${patternId} not found, switching to first available: ${firstPattern}`);
        set({ activePatternId: firstPattern });
        return;
      } else {
        console.error('❌ No patterns available to select');
        return;
      }
    }

    if (state.activePatternId === patternId) return;
    set({ activePatternId: patternId });
    // Orkestratör bu eylemi yakalayıp gerekli diğer işlemleri yapacak.
  },

  /** @param {{ loading?: boolean }} [options] loading: a saved pattern comes back, with the length it was saved with */
  updatePatternNotes: (patternId, instrumentId, newNotes, { loading = false } = {}) => {
    const pattern = get().patterns[patternId];
    if (!pattern) {
      console.warn('❌ Pattern not found:', patternId);
      return;
    }
    const data = { ...pattern.data, [instrumentId]: newNotes };
    if (loading) set({ patterns: { ...get().patterns, [patternId]: { ...pattern, data } } });
    else get().setPatternData({ [patternId]: data });
    // Orkestratör bu eylemi de yakalayacak.
  },

  /**
   * Other notes for patterns, by id. Their length follows, and with it the clips that show them whole.
   * Every way of writing or removing notes ends here.
   */
  setPatternData: (changes, spans = {}) => {
    const patterns = { ...get().patterns };
    const before = get().arrangementClips || [];
    let clips = before;
    for (const [id, data] of Object.entries(changes)) {
      const pattern = patterns[id];
      if (!pattern) continue;
      const next = withNotes(pattern, data, before.some((clip) => clip.patternId === id), spans[id]);
      clips = clipsAfterLength(clips, id, patternSteps(pattern), patternSteps(next));
      patterns[id] = next;
    }
    set(clips === before ? { patterns } : { patterns, arrangementClips: clips });
    if (clips !== before) get()._notifyArrangementChanged({ type: 'patternLength' });
  },

  renameActivePattern: (newName) => {
    const { activePatternId } = get();
    if (newName && activePatternId) {
      set(state => {
        const newPatterns = { ...state.patterns };
        if (newPatterns[activePatternId]) {
          newPatterns[activePatternId].name = newName;
        }
        return { patterns: newPatterns };
      });
    }
  },

  updateClip: (clipId, newParams) => {
    set(state => ({
      clips: state.clips.map(clip =>
        clip.id === clipId ? { ...clip, ...newParams } : clip
      )
    }));
    // Klip değişikliği şarkı uzunluğunu etkileyebilir.
    usePlaybackStore.getState().updateLoopLength();
  },

  setZoomX: (newZoom) => set({ zoomX: Math.max(0.1, Math.min(5, newZoom)) }),

  // Loop region management
  addLoopRegion: (loopRegion) => {
    set(state => ({
      loopRegions: [...state.loopRegions, {
        id: loopRegion.id || `loop_${Date.now()}`,
        start: loopRegion.start,
        end: loopRegion.end,
        name: loopRegion.name || `Loop ${state.loopRegions.length + 1}`,
        color: loopRegion.color || '#4CAF50',
        ...loopRegion
      }]
    }));
  },

  updateLoopRegion: (loopId, updates) => {
    set(state => ({
      loopRegions: state.loopRegions.map(loop =>
        loop.id === loopId ? { ...loop, ...updates } : loop
      )
    }));
  },

  deleteLoopRegion: (loopId) => {
    set(state => ({
      loopRegions: state.loopRegions.filter(loop => loop.id !== loopId)
    }));
  },

  clearLoopRegions: () => set({ loopRegions: [] }),

  // ========================================================
  // === AUDIO CLIP INTEGRATION (FL Studio-style) ===
  // ========================================================

  /**
   * Add exported pattern as audio clip to arrangement
   */
  addAudioClip: (audioClipData) => {
    const { patternId, audioBuffer, instrumentId, startTime = 0, trackId } = audioClipData;

    const newClip = {
      id: `audio_clip_${Date.now()}`,
      type: 'audio',
      patternId,
      instrumentId, // Audio instrument created from exported pattern
      trackId: trackId || `track-${patternId}`,
      startTime,
      duration: audioBuffer.duration,
      audioBuffer,
      originalPattern: patternId,
      isFromExport: true,
      color: '#f5a623', // Orange color for exported audio clips
      name: `${patternId} (Audio)`,
      metadata: {
        exportedAt: Date.now(),
        sampleRate: audioBuffer.sampleRate,
        channels: audioBuffer.numberOfChannels
      }
    };

    set(state => ({
      clips: [...state.clips, newClip]
    }));

    console.log(`🎵 Added audio clip from pattern ${patternId}:`, newClip);

    // Update song length if necessary
    usePlaybackStore.getState().updateLoopLength();

    return newClip.id;
  },

  /**
   * Replace pattern clips with audio clip (FL Studio freeze workflow)
   */
  replacePatternWithAudio: (patternId, audioClipData) => {
    console.log(`🧊 replacePatternWithAudio called with:`, { patternId, audioClipData });

    set(state => {
      // Remove all pattern-based clips for this pattern
      const filteredClips = state.clips.filter(clip =>
        !(clip.type === 'pattern' && clip.patternId === patternId)
      );

      // Add the new audio clip
      const audioClip = {
        id: `frozen_${patternId}_${Date.now()}`,
        type: 'audio',
        patternId,
        assetId: audioClipData.assetId,
        trackId: audioClipData.trackId || `track-${patternId}`,
        startTime: audioClipData.startTime || 0,
        duration: audioClipData.duration,
        originalPattern: patternId,
        isFromExport: true,
        isFrozen: true,
        color: audioClipData.color || '#4a90e2',
        name: audioClipData.name || `${patternId} (Frozen)`,
        metadata: {
          frozenAt: Date.now(),
          cpuSavings: audioClipData.cpuSavings
        }
      };

      console.log(`🧊 Created audioClip:`, audioClip);

      return { clips: [...filteredClips, audioClip] };
    });

    console.log(`🧊 Replaced pattern ${patternId} with frozen audio clip`);
    usePlaybackStore.getState().updateLoopLength();
  },

  /**
   * Create audio clips from batch exported patterns
   */
  addBatchAudioClips: (exportResults) => {
    const newClips = [];

    exportResults.forEach((result, index) => {
      if (result.success && result.result.exportFiles.length > 0) {
        const { patternId } = result;
        const exportFile = result.result.exportFiles[0];

        const audioClip = {
          id: `batch_audio_${patternId}_${Date.now()}`,
          type: 'audio',
          patternId,
          instrumentId: result.result.instrumentId,
          trackId: `track-${patternId}`,
          startTime: index * 8, // Spread clips across timeline
          duration: exportFile.duration || 4,
          audioBuffer: exportFile.buffer,
          originalPattern: patternId,
          isFromExport: true,
          isBatchExport: true,
          color: '#7ed321', // Green for batch exports
          name: `${patternId} (Batch)`,
          metadata: {
            batchExportedAt: Date.now(),
            cpuSavings: result.result.cpuSavings,
            batchIndex: index
          }
        };

        newClips.push(audioClip);
      }
    });

    if (newClips.length > 0) {
      set(state => ({
        clips: [...state.clips, ...newClips]
      }));

      console.log(`🎵 Added ${newClips.length} audio clips from batch export`);
      usePlaybackStore.getState().updateLoopLength();
    }

    return newClips.map(clip => clip.id);
  },

  /**
   * Get all audio clips created from pattern exports
   */
  getExportedAudioClips: () => {
    return get().clips.filter(clip =>
      clip.type === 'audio' && clip.isFromExport
    );
  },

  /**
   * Unfreeze pattern (restore original MIDI pattern, remove audio clip)
   */
  unfreezePattern: (patternId) => {
    set(state => ({
      clips: state.clips.filter(clip =>
        !(clip.type === 'audio' && clip.patternId === patternId && clip.isFrozen)
      )
    }));

    console.log(`🔥 Unfroze pattern ${patternId}`);
    usePlaybackStore.getState().updateLoopLength();
  },

  /**
   * Convert audio clip back to pattern (opposite of freeze)
   */
  convertAudioClipToPattern: (clipId) => {
    const clip = get().clips.find(c => c.id === clipId);
    if (!clip || clip.type !== 'audio' || !clip.originalPattern) {
      console.warn(`Cannot convert clip ${clipId} to pattern`);
      return;
    }

    // Remove audio clip
    set(state => ({
      clips: state.clips.filter(c => c.id !== clipId)
    }));

    // The original pattern should still exist in patterns store
    console.log(`🔄 Converted audio clip ${clipId} back to pattern ${clip.originalPattern}`);
    usePlaybackStore.getState().updateLoopLength();
  },

  // ========================================================
  // === PATTERN MANAGEMENT ACTIONS ===
  // ========================================================

  /**
   * Create a new empty pattern
   */
  createPattern: (name) => {
    const state = get();

    // Find next available pattern number to avoid collisions
    let nextNumber = state.nextPatternNumber;
    // Find next available pattern number to avoid collisions
    while (state.patterns[`pattern-${nextNumber}`]) {
      nextNumber++;
    }

    // Ensure the pattern ID doesn't already exist (double-check)
    let newPatternId = `pattern-${nextNumber}`;

    const patternName = name || nextPatternName(state.patterns);

    // FL Studio Style: Patterns only contain note data
    const newPattern = {
      id: newPatternId,
      name: patternName,
      data: {}, // Empty pattern data (notes only)
      settings: {
        length: 16, // one bar, until there are notes (withNotes)
        quantization: '16n'
      }
    };

    // ✅ FIX: Auto-set activePatternId if this is the first pattern or no active pattern
    const shouldSetActive = !state.activePatternId || Object.keys(state.patterns).length === 0;

    set(state => ({
      patterns: { ...state.patterns, [newPatternId]: newPattern },
      patternOrder: [...state.patternOrder, newPatternId],
      // ✅ FIX: Update nextPatternNumber to be at least nextNumber + 1
      nextPatternNumber: Math.max(state.nextPatternNumber, nextNumber + 1),
      // ✅ FIX: Auto-select first pattern
      ...(shouldSetActive ? { activePatternId: newPatternId } : {})
    }));

    console.log(`✅ Created pattern: ${newPatternId} (nextPatternNumber: ${Math.max(state.nextPatternNumber, nextNumber + 1)}, active: ${shouldSetActive})`);
    return newPatternId;
  },

  /**
   * Duplicate an existing pattern
   */
  duplicatePattern: (sourcePatternId, newName) => {
    const state = get();
    const sourcePattern = state.patterns[sourcePatternId];

    if (!sourcePattern) return null;

    // Collision-safe pattern ID generation
    let nextNum = state.nextPatternNumber || 1;
    while (state.patterns[`pattern-${nextNum}`]) {
      nextNum++;
    }
    const newPatternId = `pattern-${nextNum}`;
    const patternName = newName || `${sourcePattern.name} Copy`;

    // FL Studio Style: Deep copy note data, preserving length and settings
    const newPattern = {
      id: newPatternId,
      name: patternName,
      data: JSON.parse(JSON.stringify(sourcePattern.data || {})),
      settings: { ...(sourcePattern.settings || {}), length: patternSteps(sourcePattern) }
    };

    set(s => ({
      patterns: { ...s.patterns, [newPatternId]: newPattern },
      patternOrder: [...s.patternOrder, newPatternId],
      nextPatternNumber: nextNum + 1
    }));
    Object.keys(newPattern.data).forEach((id) => getAutomationManager().copyLanes(sourcePatternId, id, newPatternId));

    // The copy keeps its note ids. Give its echoes independent pattern keys too.
    const mixer = storeManager.stores.mixer;
    if (mixer) mixer.getState().copyDelayPicks(sourcePatternId, newPatternId);
    else import('./useMixerStore').then(({ useMixerStore }) => {
      if (get().patterns[newPatternId] === newPattern) useMixerStore.getState().copyDelayPicks(sourcePatternId, newPatternId);
    }).catch(() => {});
    import('@/lib/audio/effects/bugu/live').then(({ wipeLike }) => wipeLike(sourcePatternId, newPatternId)).catch(() => {});
    return newPatternId;
  },

  /**
   * Delete a pattern
   */
  deletePattern: (patternId) => {
    const state = get();

    // ✅ FIX: Don't delete if it's the only pattern - always keep at least 1 pattern
    const availablePatterns = state.patternOrder.filter(id => state.patterns[id]);
    if (availablePatterns.length <= 1) {
      console.warn('⚠️ Cannot delete the last pattern. At least one pattern must exist.');
      return false;
    }

    const wasActive = state.activePatternId === patternId;
    const remainingPatterns = state.patternOrder.filter(id => id !== patternId);
    const newActivePattern = wasActive ? remainingPatterns[0] : state.activePatternId;

    set(s => {
      const newPatterns = { ...s.patterns };
      delete newPatterns[patternId];

      return {
        patterns: newPatterns,
        patternOrder: remainingPatterns,
        activePatternId: newActivePattern,
        // Clean up orphan arrangement clips referencing deleted pattern
        arrangementClips: (s.arrangementClips || []).filter(c => c.patternId !== patternId),
        clips: (s.clips || []).filter(c => c.patternId !== patternId)
      };
    });

    if (wasActive && newActivePattern) {
      get().setActivePatternId(newActivePattern);
    }

    console.log(`✅ Deleted pattern ${patternId}, switched to ${newActivePattern}`);
    return true;
  },

  /**
   * Another name for a pattern, and for its clips that carry the same one.
   * @param {{ step?: boolean }} [options] step: one to take back in the arrangement. The rack has steps of its own.
   */
  renamePattern: (patternId, newName, { step = false } = {}) => {
    const { patterns, arrangementClips } = get(), pattern = patterns[patternId];
    if (!pattern || pattern.name === newName) return;
    if (step) get().pushHistory({ type: 'RENAME_PATTERN', snapshot: cloneArrangementSnapshot(get()), renamed: { id: patternId, from: pattern.name, to: newName } });
    set({
      patterns: { ...patterns, [patternId]: { ...pattern, name: newName } },
      arrangementClips: arrangementClips.map(clip => (clip.type === 'pattern' && clip.patternId === patternId && clip.name === pattern.name ? { ...clip, name: newName } : clip))
    });
  },

  /**
   * Reorder patterns
   */
  reorderPatterns: (fromIndex, toIndex) => {
    set(state => {
      const newOrder = [...state.patternOrder];
      const [movedItem] = newOrder.splice(fromIndex, 1);
      newOrder.splice(toIndex, 0, movedItem);
      return { patternOrder: newOrder };
    });
  },

  /**
   * FL Studio Style: Patterns don't own instruments
   * This function is deprecated - all instruments are always visible
   */
  addInstrumentToPattern: (patternId, instrument) => {
    // FL Studio Logic: Do nothing, all instruments are always visible
    // Only initialize empty data for the instrument if it doesn't exist
    set(state => {
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      if (!pattern.data[instrument.id]) {
        const newPattern = {
          ...pattern,
          data: { ...pattern.data, [instrument.id]: [] }
        };

        return {
          patterns: { ...state.patterns, [patternId]: newPattern }
        };
      }

      return state;
    });
  },

  /**
   * FL Studio Style: Clear pattern data for an instrument
   * Instruments remain visible, just clear their notes in this pattern
   */
  clearInstrumentPatternData: (patternId, instrumentId) => {
    const pattern = get().patterns[patternId];
    if (pattern) get().setPatternData({ [patternId]: { ...pattern.data, [instrumentId]: [] } });
  },

  // ========================================================
  // === ARRANGEMENT PANEL ACTIONS (New - from useArrangementV2Store) ===
  // ========================================================

  // =================== TRACKS ===================

  _notifyArrangementChanged: (meta = {}) => {
    import('@/lib/core/EventBus').then(({ default: EventBus }) => {
      EventBus.emit('arrangement:changed', meta);
    }).catch(() => {});
    try {
      const pbState = usePlaybackStore.getState();
      if (pbState?.playbackMode === 'song' && typeof pbState.updateLoopLength === 'function') {
        pbState.updateLoopLength();
      }
    } catch { /* ignore in isolated tests */ }
  },

  addArrangementTrack: async (name, color) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const tracks = get().arrangementTracks;
    const trackNumber = tracks.length + 1;
    const trackName = name || `Track ${trackNumber}`;

    const newTrack = createArrangementTrack(trackName, tracks.length, color);
    set({ arrangementTracks: [...tracks, newTrack] });
    get().pushHistory({ type: 'ADD_ARRANGEMENT_TRACK', trackId: newTrack.id, snapshot: prevSnapshot });

    // Sync to audio engine if initialized
    const audioEngine = get()._audioEngine || AudioEngineGlobal.get();
    if (audioEngine) {
      await get()._syncArrangementTracksToAudioEngine();
    }

    console.log(`➕ Added arrangement track: ${trackName} (${newTrack.id})`);
    return newTrack.id;
  },

  /** Makes a track of an empty lane, and of the ones above it */
  takeArrangementLane: (laneId) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const trackId = trackOnLane(laneId, get, set);
    if (get().arrangementTracks.length > prevSnapshot.arrangementTracks.length) {
      get().pushHistory({ type: 'ADD_ARRANGEMENT_TRACK', trackId, snapshot: prevSnapshot });
    }
    return trackId;
  },

  duplicateArrangementTrack: async (trackId) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const tracks = get().arrangementTracks;
    const idx = tracks.findIndex(t => t.id === trackId);
    if (idx === -1) return null;

    const sourceTrack = tracks[idx];
    const newTrack = {
      ...sourceTrack,
      id: `track-${nanoid(8)}`,
      name: `${sourceTrack.name} (Copy)`
    };
    const nextTracks = [...tracks];
    nextTracks.splice(idx + 1, 0, newTrack);

    const sourceClips = get().arrangementClips.filter(c => c.trackId === trackId);
    const clonedClips = sourceClips.map(clip => {
      if (clip.type === 'audio' && clip.assetId) {
        audioAssetManager.addAssetReference(clip.assetId);
      }
      return {
        ...clip,
        id: `clip-${nanoid(8)}`,
        trackId: newTrack.id
      };
    });

    set({
      arrangementTracks: nextTracks,
      arrangementClips: [...get().arrangementClips, ...clonedClips]
    });
    get().pushHistory({ type: 'DUPLICATE_ARRANGEMENT_TRACK', trackId: newTrack.id, snapshot: prevSnapshot });

    const audioEngine = get()._audioEngine || AudioEngineGlobal.get();
    if (audioEngine) {
      await get()._syncArrangementTracksToAudioEngine();
    }
    get()._notifyArrangementChanged({ type: 'duplicateTrack', trackId: newTrack.id });
    return newTrack.id;
  },

  removeArrangementTrack: async (trackId) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const tracks = get().arrangementTracks;
    const clips = get().arrangementClips;
    const removedTrack = tracks.find(t => t.id === trackId);
    const removedClips = clips.filter(c => c.trackId === trackId);

    // Decrement audio asset references for removed clips
    removedClips.forEach(c => {
      if (c.type === 'audio' && c.assetId) {
        audioAssetManager.removeAssetReference(c.assetId);
      }
    });

    const updatedClips = clips.filter(c => c.trackId !== trackId);

    set({
      arrangementTracks: tracks.filter(t => t.id !== trackId),
      arrangementClips: updatedClips,
      selectedClipIds: get().selectedClipIds.filter(id => !removedClips.some(c => c.id === id))
    });

    get().pushHistory({
      type: 'REMOVE_ARRANGEMENT_TRACK',
      track: removedTrack,
      clips: removedClips,
      snapshot: prevSnapshot
    });

    // Remove mixer insert from audio engine
    const audioEngine = get()._audioEngine || AudioEngineGlobal.get();
    const trackChannelMap = get()._trackChannelMap;
    const insertId = trackChannelMap.get(trackId);

    if (audioEngine && insertId) {
      audioEngine.removeMixerInsert(insertId);
      console.log(`🗑️ Removed mixer insert ${insertId}`);
      trackChannelMap.delete(trackId);
    }

    get()._notifyArrangementChanged({ type: 'removeTrack', trackId });
  },

  updateArrangementTrack: async (trackId, updates) => {
    set({
      arrangementTracks: get().arrangementTracks.map(t =>
        t.id === trackId ? { ...t, ...updates } : t
      )
    });

    // Sync to audio engine if initialized
    const audioEngine = get()._audioEngine || AudioEngineGlobal.get();
    const trackChannelMap = get()._trackChannelMap;
    const insertId = trackChannelMap.get(trackId);

    if (audioEngine && insertId) {
      const insert = audioEngine.mixerInserts?.get(insertId);
      if (insert) {
        if (updates.volume !== undefined) {
          // TrackHeader emits linear volume 0..2 (default 1.0), NOT decibels!
          const linearGain = Math.max(0, Math.min(2, Number(updates.volume) || 0));
          insert.setGain(linearGain);
        }
        if (updates.pan !== undefined) {
          insert.setPan(updates.pan);
        }
        if (updates.name !== undefined) {
          insert.label = updates.name;
        }
      }
    }

    // Sync mute / solo across all arrangement tracks and notify Song mode scheduler
    if (updates.muted !== undefined || updates.solo !== undefined) {
      settleTrackSwitches(get());
      import('@/lib/core/EventBus').then(({ default: EventBus }) => {
        EventBus.emit('arrangement:changed', { trackId, updates });
      }).catch(() => {});
    }
  },

  /** Mute and solo of every track at once: `of` gives each its new ones. */
  _switchTracks: (of) => {
    set({ arrangementTracks: get().arrangementTracks.map(t => ({ ...t, ...of(t) })) });
    settleTrackSwitches(get());
    get()._notifyArrangementChanged({ type: 'switchTracks' });
  },

  /** Only this track; once more, and all are heard as before. */
  soloTrackAlone: (trackId) => {
    const alone = get().arrangementTracks.every(t => Boolean(t.solo) === (t.id === trackId));
    get()._switchTracks(t => ({ solo: !alone && t.id === trackId }));
  },

  clearTrackSolo: () => { if (get().arrangementTracks.some(t => t.solo)) get()._switchTracks(() => ({ solo: false })); },

  /** Opens every muted track and ends the solos. Solos alone are no step to take back: they are for listening. */
  hearAllTracks: () => {
    if (!get().arrangementTracks.some(t => t.muted)) return get().clearTrackSolo();
    get().pushHistory({ type: 'HEAR_ALL_TRACKS', snapshot: cloneArrangementSnapshot(get()) });
    get()._switchTracks(() => ({ muted: false, solo: false }));
  },

  reorderArrangementTracks: (fromIndex, toIndex) => {
    if (fromIndex === toIndex) return;
    const prevSnapshot = cloneArrangementSnapshot(get());
    const tracks = [...get().arrangementTracks];
    if (fromIndex < 0 || fromIndex >= tracks.length || toIndex < 0 || toIndex >= tracks.length) return;
    const [movedTrack] = tracks.splice(fromIndex, 1);
    tracks.splice(toIndex, 0, movedTrack);
    set({ arrangementTracks: tracks });
    get().pushHistory({ type: 'REORDER_ARRANGEMENT_TRACKS', fromIndex, toIndex, snapshot: prevSnapshot });
  },

  // =================== CLIPS ===================

  joinArrangementClips: (ids = get().selectedClipIds) => get().asOneUndoStep(() => {
    const state = get();
    const { groups, reasons } = joinPlan(state, ids, songTempoMap(), sampleRateOf);
    if (!groups.length) return { ids: [], reasons };

    const snapshot = cloneArrangementSnapshot(state);
    const removed = new Set(groups.flat());
    const instruments = storeManager.stores.instruments?.getState().instruments || [];
    const results = groups.map(row => joinRow(row, state.patterns, nanoid, instruments));
    const changes = {}, spans = {};
    for (const { clip, data, swing } of results) {
      clip.id = `clip-${nanoid(8)}`;
      if (!data) continue;
      clip.name = uniquePatternName(get().patterns, clip.name || state.patterns[clip.patternId].name || 'Pattern');
      clip.patternId = get().createPattern(clip.name);
      if (swing) get().setPatternSwing(clip.patternId, swing);
      changes[clip.patternId] = data;
      spans[clip.patternId] = clip.duration * 4;
    }
    if (Object.keys(changes).length) get().setPatternData(changes, spans);
    const joined = results.map(r => r.clip);
    const arrangementClips = [...state.arrangementClips.filter(c => !removed.has(c)), ...joined];
    const selectedClipIds = joined.map(c => c.id);
    syncClipReferences(state.arrangementClips, arrangementClips);
    set({ arrangementClips, selectedClipIds });
    get().pushHistory({ type: 'JOIN_CLIPS', snapshot, selectedClipIds, previousSelection: ids,
      created: Object.keys(changes).map(id => get().patterns[id]) });
    get()._notifyArrangementChanged({ type: 'joinClips', selectedClipIds });
    return { ids: selectedClipIds, reasons };
  }),

  addArrangementClip: (clip) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const newClip = { ...clip, id: clip.id || `clip-${nanoid(8)}`, trackId: trackOnLane(clip.trackId, get, set) };

    // Increment asset reference count for audio clips
    if (newClip.type === 'audio' && newClip.assetId) {
      audioAssetManager.addAssetReference(newClip.assetId);
    }

    set({ arrangementClips: [...get().arrangementClips, newClip] });
    get().pushHistory({ type: 'ADD_ARRANGEMENT_CLIP', clipId: newClip.id, snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'addClip', clipId: newClip.id });
    return newClip.id;
  },

  addArrangementAudioClip: (trackId, startTime, assetId, duration, name) => {
    const clip = createAudioClip(trackId, startTime, assetId, duration, name);
    return get().addArrangementClip(clip);
  },

  // A loop pass and its alternatives share one source. Keep every region, but
  // play only the latest complete one unless the musician selects another.
  addRecordingTakes: (trackId, assetId, name, regions) => {
    const state = get();
    if (!regions.length || !state.arrangementTracks.some(t => t.id === trackId && !t.locked)) return null;
    const existing = state.arrangementClips.find(c => c.trackId === trackId && c.takeGroup &&
      !c.locked && regions.some(r => Math.abs(c.startTime - r.startTime) < 1e-6));
    const takeGroup = existing?.takeGroup || nanoid();
    const active = regions.findLast(r => r.full) || regions.at(-1);
    const takes = regions.map(r => {
      audioAssetManager.addAssetReference(assetId);
      return {
        ...createAudioClip(trackId, r.startTime, assetId, r.duration, name),
        takeGroup, sampleOffset: r.sampleOffset, muted: r !== active
      };
    });
    const before = state.arrangementClips.map(c => c.takeGroup === takeGroup && c.trackId === trackId && !c.locked
      ? { ...c, muted: true } : c);
    set({ arrangementClips: [...before, ...takes] });
    get().pushHistory({ type: 'RECORD_TAKES', snapshot: cloneArrangementSnapshot(state) });
    get()._notifyArrangementChanged({ type: 'recordTakes', takeGroup });
    return takes.find(c => !c.muted).id;
  },

  selectRecordingTake: (clipId) => {
    const state = get();
    const take = state.arrangementClips.find(c => c.id === clipId && !c.locked && c.takeGroup);
    if (!take || !state.arrangementTracks.some(t => t.id === take.trackId && !t.locked)) return;
    const clips = state.arrangementClips.map(c => c.trackId === take.trackId && c.takeGroup === take.takeGroup && !c.locked
      ? { ...c, muted: c.id !== clipId } : c);
    set({ arrangementClips: clips });
    get().pushHistory({ type: 'SELECT_TAKE', snapshot: cloneArrangementSnapshot(state) });
    get()._notifyArrangementChanged({ type: 'selectTake', clipId });
  },

  addArrangementPatternClip: (trackId, startTime, patternId, duration, instrumentId, name) => {
    const clip = createPatternClip(trackId, startTime, patternId, duration, instrumentId, name);
    return get().addArrangementClip(clip);
  },

  /**
   * An automation clip for one control, flat at the value it has now: over the loop, or else over the song.
   * It gets a track without clips, or a new one. All of it is one step to undo.
   */
  addAutomationClip: (target, value) => {
    const { arrangementClips, arrangementTracks } = get();
    const loop = activeLoopRegion(get());
    const songEnd = Math.max(16, ...arrangementClips.filter((c) => !isAutomation(c)).map((c) => c.startTime + c.duration));
    const startTime = loop ? loop.startTime : 0;
    const duration = loop ? loop.endTime - loop.startTime : Math.ceil(songEnd / 4) * 4;
    const at = positionOf(target, value);
    const name = target.owner ? `${target.label}, ${target.owner}` : target.label;
    const clip = {
      id: `clip-${nanoid(8)}`,
      type: 'automation',
      startTime,
      duration,
      offset: 0,
      name,
      muted: false,
      locked: false,
      target,
      points: [{ time: 0, value: at }, { time: duration, value: at }]
    };
    get().asOneUndoStep(() => {
      const used = new Set(arrangementClips.map((c) => c.trackId));
      const free = arrangementTracks.find((t) => !used.has(t.id) && !t.locked);
      if (free) clip.trackId = free.id;
      else {
        get().addArrangementTrack(name);
        clip.trackId = get().arrangementTracks.at(-1).id;
      }
      get().addArrangementClip(clip);
    });
    set({ selectedClipIds: [clip.id] });
    return clip.id;
  },

  removeArrangementClip: (clipId) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const clip = get().arrangementClips.find(c => c.id === clipId);

    // Decrement asset reference count for audio clips
    if (clip?.type === 'audio' && clip.assetId) {
      audioAssetManager.removeAssetReference(clip.assetId);
    }

    set({
      arrangementClips: get().arrangementClips.filter(c => c.id !== clipId),
      selectedClipIds: get().selectedClipIds.filter(id => id !== clipId)
    });
    get().pushHistory({ type: 'REMOVE_ARRANGEMENT_CLIP', clip, snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'removeClip', clipId });
  },

  removeArrangementClips: (clipIds) => {
    if (!clipIds || clipIds.length === 0) return;
    const prevSnapshot = cloneArrangementSnapshot(get());
    const clips = get().arrangementClips.filter(c => clipIds.includes(c.id));

    // Decrement asset reference counts
    clips.forEach(clip => {
      if (clip.type === 'audio' && clip.assetId) {
        audioAssetManager.removeAssetReference(clip.assetId);
      }
    });

    set({
      arrangementClips: get().arrangementClips.filter(c => !clipIds.includes(c.id)),
      selectedClipIds: get().selectedClipIds.filter(id => !clipIds.includes(id))
    });
    get().pushHistory({ type: 'REMOVE_ARRANGEMENT_CLIPS', clips, snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'removeClips', clipIds });
  },

  updateArrangementClip: (clipId, updates) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const oldClip = get().arrangementClips.find(c => c.id === clipId);
    let updatedClip = null;
    if (updates.trackId) updates = { ...updates, trackId: trackOnLane(updates.trackId, get, set) };

    set({
      arrangementClips: get().arrangementClips.map(c => {
        if (c.id === clipId) {
          updatedClip = { ...c, ...updates };
          return updatedClip;
        }
        return c;
      })
    });

    get().pushHistory({ type: 'UPDATE_ARRANGEMENT_CLIP', clipId, oldState: oldClip, newState: updates, snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'updateClip', clipId, clip: updatedClip });
  },

  toggleArrangementClipsMute: (clipIds) => {
    const ids = Array.isArray(clipIds) ? clipIds : [clipIds];
    if (ids.length === 0) return;
    const prevSnapshot = cloneArrangementSnapshot(get());
    const targetClips = get().arrangementClips.filter(c => ids.includes(c.id));
    if (targetClips.length === 0) return;
    const shouldMute = targetClips.some(c => !c.muted);

    set({
      arrangementClips: get().arrangementClips.map(c =>
        ids.includes(c.id) ? { ...c, muted: shouldMute } : c
      )
    });
    get().pushHistory({ type: 'TOGGLE_CLIPS_MUTE', clipIds: ids, muted: shouldMute, snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'muteClips', clipIds: ids, muted: shouldMute });
  },

  /** Every clip of a track, muted or not: also those a consolidated clip took over from. */
  muteArrangementTrackClips: (trackId, muted) => {
    const ids = get().arrangementClips.filter(c => c.trackId === trackId && Boolean(c.muted) !== muted).map(c => c.id);
    if (!ids.length) return 0;
    const prevSnapshot = cloneArrangementSnapshot(get());
    set({ arrangementClips: get().arrangementClips.map(c => (ids.includes(c.id) ? { ...c, muted } : c)) });
    get().pushHistory({ type: 'MUTE_TRACK_CLIPS', trackId, muted, snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'muteClips', clipIds: ids, muted });
    return ids.length;
  },

  makeArrangementClipUnique: (clipId) => {
    const state = get();
    const clip = state.arrangementClips.find(c => c.id === clipId);
    if (!clip || clip.type !== 'pattern' || !clip.patternId) return null;

    const sourcePattern = state.patterns[clip.patternId];
    if (!sourcePattern) return null;

    const prevSnapshot = cloneArrangementSnapshot(state);

    const uniqueName = uniquePatternName(state.patterns, sourcePattern.name || clip.name || 'Pattern');
    const newPatternId = get().duplicatePattern(clip.patternId, uniqueName);
    if (!newPatternId) return null;

    set({
      activePatternId: newPatternId,
      arrangementClips: get().arrangementClips.map(c =>
        c.id === clipId
          ? { ...c, patternId: newPatternId, name: uniqueName, isUnique: true }
          : c
      )
    });
    get().pushHistory({ type: 'MAKE_CLIP_UNIQUE', clipId, newPatternId, snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'makeUnique', clipId, newPatternId });
    return newPatternId;
  },

  /**
   * ❄️ Atomically apply a consolidated/frozen audio clip onto the arrangement timeline.
   * Supports both 'replace' (in-place replacement with embedded restore backup) and
   * 'mute': the originals stay where they are, muted, and the new clip goes to the first free track below them
   * (`trackName` names it when it has to be made).
   */
  applyConsolidatedClip: ({ sourceClipIds = [], newClip, mode = 'replace', trackName = null }) => {
    if (!newClip) return null;
    const state = get();
    const prevSnapshot = cloneArrangementSnapshot(state);
    const idSet = new Set(sourceClipIds);

    const createdClip = {
      ...newClip,
      id: newClip.id || `clip-${nanoid(8)}`
    };
    if (mode === 'mute' && !createdClip.trackId) createdClip.trackId = freeTrackBelow(sourceClipIds, trackName, get, set);

    if (createdClip.type === 'audio' && createdClip.assetId) {
      audioAssetManager.addAssetReference(createdClip.assetId);
    }

    let nextClips;
    if (mode === 'replace') {
      // Release asset references of any replaced audio clips
      state.arrangementClips.forEach(c => {
        if (idSet.has(c.id) && c.type === 'audio' && c.assetId) {
          audioAssetManager.removeAssetReference(c.assetId);
        }
      });
      nextClips = [
        ...state.arrangementClips.filter(c => !idSet.has(c.id)),
        createdClip
      ];
    } else {
      // Mute source clips non-destructively and append consolidated clip
      nextClips = [
        ...state.arrangementClips.map(c => (idSet.has(c.id) ? { ...c, muted: true } : c)),
        createdClip
      ];
    }

    set({
      arrangementClips: nextClips,
      selectedClipIds: [createdClip.id]
    });

    get().pushHistory({
      type: 'CONSOLIDATE_CLIPS',
      clipId: createdClip.id,
      sourceClipIds,
      mode,
      snapshot: prevSnapshot
    });
    get()._notifyArrangementChanged({ type: 'consolidateClips', clipId: createdClip.id });
    return createdClip.id;
  },

  /**
   * 🔥 Unfreeze a consolidated audio clip — restores original MIDI/pattern clip(s) 1:1.
   */
  unfreezeArrangementClip: (audioClipId) => {
    const state = get();
    const frozenClip = state.arrangementClips.find(c => c.id === audioClipId);
    if (!frozenClip || !frozenClip.isFrozen || !frozenClip.frozenSource) {
      return null;
    }

    const prevSnapshot = cloneArrangementSnapshot(state);
    const { mode, originalClips = [], mutedClipIds = [] } = frozenClip.frozenSource;

    if (frozenClip.type === 'audio' && frozenClip.assetId) {
      audioAssetManager.removeAssetReference(frozenClip.assetId);
    }

    let nextClips = state.arrangementClips.filter(c => c.id !== audioClipId);
    let restoredIds = [];

    if (mode === 'replace' && originalClips.length > 0) {
      const existingIds = new Set(nextClips.map(c => c.id));
      const restored = originalClips.map(orig => {
        const clone = JSON.parse(JSON.stringify(orig));
        if (existingIds.has(clone.id)) {
          clone.id = `clip-${nanoid(8)}`;
        }
        if (clone.type === 'audio' && clone.assetId) {
          audioAssetManager.addAssetReference(clone.assetId);
        }
        return clone;
      });
      nextClips = [...nextClips, ...restored];
      restoredIds = restored.map(c => c.id);
    } else if (mode === 'mute' && mutedClipIds.length > 0) {
      const muteSet = new Set(mutedClipIds);
      nextClips = nextClips.map(c => (muteSet.has(c.id) ? { ...c, muted: false } : c));
      restoredIds = mutedClipIds.filter(id => nextClips.some(c => c.id === id));
    }

    set({
      arrangementClips: nextClips,
      selectedClipIds: restoredIds
    });

    get().pushHistory({
      type: 'UNFREEZE_CLIP',
      audioClipId,
      restoredIds,
      snapshot: prevSnapshot
    });
    get()._notifyArrangementChanged({ type: 'unfreezeClip', audioClipId, restoredIds });
    return restoredIds;
  },

  duplicateArrangementClips: (clipIds, offsetBeats = 0) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const clips = get().arrangementClips.filter(c => clipIds.includes(c.id));
    const newClips = clips.map(clip => {
      if (clip.type === 'audio' && clip.assetId) {
        audioAssetManager.addAssetReference(clip.assetId);
      }
      return {
        ...clip,
        id: `clip-${nanoid(8)}`,
        startTime: clip.startTime + (offsetBeats || clip.duration)
      };
    });

    set({ arrangementClips: [...get().arrangementClips, ...newClips] });
    get().pushHistory({ type: 'DUPLICATE_ARRANGEMENT_CLIPS', clipIds, newClipIds: newClips.map(c => c.id), snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'duplicateClips', clipIds: newClips.map(c => c.id) });

    return newClips.map(c => c.id);
  },

  splitArrangementClip: (clipId, splitPosition) => {
    const clip = get().arrangementClips.find(c => c.id === clipId);
    if (!clip) return null;

    const splitPoint = splitPosition - clip.startTime;
    if (splitPoint <= 0 || splitPoint >= clip.duration) return null;

    const prevSnapshot = cloneArrangementSnapshot(get());

    const leftClip = {
      ...clip,
      id: `clip-${nanoid(8)}`,
      duration: splitPoint,
      fadeOut: 0
    };

    const rightClip = {
      ...clip,
      id: `clip-${nanoid(8)}`,
      startTime: clip.startTime + splitPoint,
      duration: clip.duration - splitPoint,
      fadeIn: 0
    };

    // For audio clips, adjust sample offset for right clip
    if (clip.type === 'audio') {
      rightClip.sampleOffset = sourceAt(clip, splitPosition, songTempoMap());

      if (clip.assetId) {
        audioAssetManager.addAssetReference(clip.assetId); // Add 1 net reference (original removed, 2 created)
      }
    }

    // For pattern clips, adjust pattern offset for right clip (in 16th-note steps)
    if (clip.type === 'pattern') {
      const splitPointSteps = Math.round(splitPoint * 4);
      const currentPatternOffset = clip.patternOffset || 0;
      rightClip.patternOffset = currentPatternOffset + splitPointSteps;
    }

    if (isAutomation(clip)) rightClip.offset = (clip.offset || 0) + splitPoint;

    set({
      arrangementClips: [
        ...get().arrangementClips.filter(c => c.id !== clipId),
        leftClip,
        rightClip
      ],
      selectedClipIds: [rightClip.id]
    });

    get().pushHistory({
      type: 'SPLIT_ARRANGEMENT_CLIP',
      originalClip: clip,
      leftClipId: leftClip.id,
      rightClipId: rightClip.id,
      snapshot: prevSnapshot
    });

    get()._notifyArrangementChanged({ type: 'splitClip', leftClipId: leftClip.id, rightClipId: rightClip.id });
    return [leftClip.id, rightClip.id];
  },

  // =================== SELECTION ===================

  setArrangementSelection: (clipIds) => {
    set({ selectedClipIds: Array.isArray(clipIds) ? clipIds : [clipIds] });
  },

  addToArrangementSelection: (clipIds) => {
    const toAdd = Array.isArray(clipIds) ? clipIds : [clipIds];
    set({ selectedClipIds: [...new Set([...get().selectedClipIds, ...toAdd])] });
  },

  removeFromArrangementSelection: (clipIds) => {
    const toRemove = Array.isArray(clipIds) ? clipIds : [clipIds];
    set({ selectedClipIds: get().selectedClipIds.filter(id => !toRemove.includes(id)) });
  },

  toggleArrangementSelection: (clipId) => {
    const selected = get().selectedClipIds;
    if (selected.includes(clipId)) {
      set({ selectedClipIds: selected.filter(id => id !== clipId) });
    } else {
      set({ selectedClipIds: [...selected, clipId] });
    }
  },

  clearArrangementSelection: () => {
    set({ selectedClipIds: [] });
  },

  selectAllArrangementClips: () => {
    set({ selectedClipIds: get().arrangementClips.map(c => c.id) });
  },

  // =================== CLIPBOARD ===================

  copyArrangementSelection: () => {
    const clips = get().arrangementClips.filter(c => get().selectedClipIds.includes(c.id));
    if (clips.length === 0) return;

    const minStartTime = Math.min(...clips.map(c => c.startTime));
    set({
      clipboard: clips.map(c => ({
        ...c,
        startTime: c.startTime - minStartTime
      }))
    });
  },

  cutArrangementSelection: () => {
    get().copyArrangementSelection();
    get().removeArrangementClips(get().selectedClipIds);
    set({ selectedClipIds: [] });
  },

  pasteArrangementClips: (cursorPosition) => {
    const clipboard = get().clipboard;
    if (!clipboard || clipboard.length === 0) return;

    const prevSnapshot = cloneArrangementSnapshot(get());
    const newClips = clipboard.map(clip => {
      if (clip.type === 'audio' && clip.assetId) {
        audioAssetManager.addAssetReference(clip.assetId);
      }
      return {
        ...clip,
        id: `clip-${nanoid(8)}`,
        startTime: cursorPosition + clip.startTime
      };
    });

    set({ arrangementClips: [...get().arrangementClips, ...newClips] });
    set({ selectedClipIds: newClips.map(c => c.id) });

    get().pushHistory({ type: 'PASTE_ARRANGEMENT_CLIPS', clipIds: newClips.map(c => c.id), snapshot: prevSnapshot });
    get()._notifyArrangementChanged({ type: 'pasteClips', clipIds: newClips.map(c => c.id) });
  },

  // =================== MARKERS ===================

  addArrangementMarker: (time, label, color) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const marker = createMarker(time, label, color);
    set({
      arrangementMarkers: [...get().arrangementMarkers, marker].sort((a, b) => a.time - b.time)
    });
    get().pushHistory({ type: 'ADD_ARRANGEMENT_MARKER', markerId: marker.id, snapshot: prevSnapshot });
    return marker.id;
  },

  removeArrangementMarker: (markerId) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const marker = get().arrangementMarkers.find(m => m.id === markerId);
    set({ arrangementMarkers: get().arrangementMarkers.filter(m => m.id !== markerId) });
    get().pushHistory({ type: 'REMOVE_ARRANGEMENT_MARKER', marker, snapshot: prevSnapshot });
  },

  updateArrangementMarker: (markerId, updates) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const oldMarker = get().arrangementMarkers.find(m => m.id === markerId);
    set({
      arrangementMarkers: get().arrangementMarkers.map(m =>
        m.id === markerId ? { ...m, ...updates } : m
      ).sort((a, b) => a.time - b.time)
    });
    get().pushHistory({ type: 'UPDATE_ARRANGEMENT_MARKER', markerId, oldMarker, updates, snapshot: prevSnapshot });
  },

  // =================== LOOP REGIONS ===================

  addArrangementLoopRegion: async (startTime, endTime, label, color) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const region = createLoopRegion(startTime, endTime, label, color);
    set({
      arrangementLoopRegions: [...get().arrangementLoopRegions, region].sort((a, b) => a.startTime - b.startTime),
      activeLoopRegionId: region.id
    });
    get().pushHistory({ type: 'ADD_ARRANGEMENT_LOOP_REGION', regionId: region.id, snapshot: prevSnapshot });

    syncLoop({ switchOn: true });

    return region.id;
  },

  removeArrangementLoopRegion: async (regionId) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const region = get().arrangementLoopRegions.find(r => r.id === regionId);
    set({ arrangementLoopRegions: get().arrangementLoopRegions.filter(r => r.id !== regionId) });
    get().pushHistory({ type: 'REMOVE_ARRANGEMENT_LOOP_REGION', region, snapshot: prevSnapshot });
    try {
      usePlaybackStore.getState().updateLoopLength();
    } catch { /* ignore */ }
  },

  updateArrangementLoopRegion: async (regionId, updates) => {
    const prevSnapshot = cloneArrangementSnapshot(get());
    const oldRegion = get().arrangementLoopRegions.find(r => r.id === regionId);
    set({
      arrangementLoopRegions: get().arrangementLoopRegions.map(r =>
        r.id === regionId ? { ...r, ...updates } : r
      ).sort((a, b) => a.startTime - b.startTime),
      activeLoopRegionId: regionId
    });
    get().pushHistory({ type: 'UPDATE_ARRANGEMENT_LOOP_REGION', regionId, oldRegion, updates, snapshot: prevSnapshot });

    syncLoop();
  },

  /** Repeats a part of a pattern, given in steps; null repeats all of it again. */
  setPatternLoop: (patternId, loop) => {
    const pattern = get().patterns[patternId];
    const { loop: before, ...settings } = pattern?.settings || {};
    if (!pattern || (before?.start === loop?.start && before?.end === loop?.end)) return;
    if (loop) settings.loop = { start: loop.start, end: loop.end };
    set({ patterns: { ...get().patterns, [patternId]: { ...pattern, settings } } });
    syncLoop({ switchOn: Boolean(loop) && !before });
  },

  /** How late the hits between the beats of a pattern come, see lib/audio/swing. `change`: { amount, grid }, or one of them */
  setPatternSwing: (patternId, change) => {
    const pattern = get().patterns[patternId];
    if (!pattern) return;
    const { swing: _before, ...settings } = pattern.settings || {}, swing = savedSwing({ ...swingOf(pattern), ...change });
    if (swing) settings.swing = swing;
    set({ patterns: { ...get().patterns, [patternId]: { ...pattern, settings } } });
  },

  /** The rows that repeat after a length of their own, see lib/audio/rowCycles. */
  setPatternCycles: (patternId, all) => {
    const pattern = get().patterns[patternId];
    if (!pattern) return;
    const { cycles: _before, ...settings } = pattern.settings || {}, cycles = savedCycles(all);
    if (cycles) settings.cycles = cycles;
    set({ patterns: { ...get().patterns, [patternId]: { ...pattern, settings } } });
  },

  /** Names for places in a pattern (lib/utils/markers), with their times in steps. */
  setPatternMarkers: (patternId, markers) => {
    const pattern = get().patterns[patternId];
    if (!pattern) return;
    const { markers: _before, ...settings } = pattern.settings || {};
    if (markers.length) settings.markers = inOrder(markers);
    set({ patterns: { ...get().patterns, [patternId]: { ...pattern, settings } } });
  },

  // =================== VIEWPORT ===================

  setArrangementZoom: (axis, value) => {
    const clampedValue = Math.max(0.1, Math.min(10, value));
    set({
      zoom: {
        ...get().zoom,
        [axis]: clampedValue
      }
    });
  },

  setArrangementViewportOffset: (x, y) => {
    set({ viewportOffset: { x, y } });
  },

  setArrangementSnapEnabled: (enabled) => {
    set({ snapEnabled: enabled });
  },

  setArrangementSnapSize: (size) => {
    set({ snapSize: size });
  },

  // =================== HISTORY ===================

  /** Everything `edit` changes, in however many clips, is undone with a single Ctrl+Z. */
  asOneUndoStep: (edit) => {
    if (undoStep) return edit();
    undoStep = { recorded: false };
    try {
      return edit();
    } finally {
      undoStep = null;
    }
  },

  pushHistory: (action) => {
    // The first entry holds the state from before the whole edit
    if (undoStep?.recorded) return;
    if (undoStep) undoStep.recorded = true;

    const history = get().history;
    const past = [...history.past, { ...action, at: Date.now() }];

    if (past.length > history.maxSize) {
      past.shift();
    }

    set({
      history: {
        ...history,
        past,
        future: []
      }
    });
  },

  undo: () => {
    const history = get().history;
    if (history.past.length === 0) return;

    const entry = history.past[history.past.length - 1];
    const newPast = history.past.slice(0, -1);
    const redoSnapshot = cloneArrangementSnapshot(get());

    const nextState = {
      history: {
        ...history,
        past: newPast,
        future: [{ ...entry, redoSnapshot, undoneAt: Date.now() }, ...history.future]
      }
    };

    if (entry?.snapshot) {
      nextState.arrangementTracks = entry.snapshot.arrangementTracks;
      nextState.arrangementClips = entry.snapshot.arrangementClips;
      nextState.arrangementMarkers = entry.snapshot.arrangementMarkers;
      nextState.arrangementLoopRegions = entry.snapshot.arrangementLoopRegions;
      nextState.selectedClipIds = entry.previousSelection || [];
      syncClipReferences(get().arrangementClips, nextState.arrangementClips);
    }

    // The patterns a join made go with it, unless they were edited since
    const { patterns, patternOrder, activePatternId } = get();
    const unused = new Set(entry.created?.filter(p => patterns[p.id] === p
      && !nextState.arrangementClips?.some(c => c.patternId === p.id)).map(p => p.id));
    if (unused.size) {
      nextState.patterns = Object.fromEntries(Object.entries(patterns).filter(([id]) => !unused.has(id)));
      nextState.patternOrder = patternOrder.filter(id => !unused.has(id));
      if (unused.has(activePatternId)) {
        const source = nextState.arrangementClips.find(c => c.patternId && entry.previousSelection?.includes(c.id));
        get().setActivePatternId(source?.patternId ?? nextState.patternOrder[0]);
      }
    }

    if (entry?.renamed) nextState.patterns = withName(nextState.patterns || patterns, entry.renamed.id, entry.renamed.from);
    const switched = otherSwitches(get().arrangementTracks, nextState.arrangementTracks);
    set(nextState);
    if (switched) settleTrackSwitches(get());
    get()._notifyArrangementChanged({ type: 'undo', action: entry?.type });
  },

  redo: () => {
    const history = get().history;
    if (history.future.length === 0) return;

    const entry = history.future[0];
    const newFuture = history.future.slice(1);
    const prevSnapshot = cloneArrangementSnapshot(get());

    const nextState = {
      history: {
        ...history,
        past: [...history.past, { ...entry, snapshot: prevSnapshot, at: Date.now() }],
        future: newFuture
      }
    };

    if (entry?.redoSnapshot) {
      nextState.arrangementTracks = entry.redoSnapshot.arrangementTracks;
      nextState.arrangementClips = entry.redoSnapshot.arrangementClips;
      nextState.arrangementMarkers = entry.redoSnapshot.arrangementMarkers;
      nextState.arrangementLoopRegions = entry.redoSnapshot.arrangementLoopRegions;
      nextState.selectedClipIds = entry.selectedClipIds || [];
      syncClipReferences(get().arrangementClips, nextState.arrangementClips);
      // Undo took them away, or the user did
      const missing = entry.created?.filter(p => !get().patterns[p.id]);
      if (missing?.length) {
        nextState.patterns = { ...get().patterns, ...Object.fromEntries(missing.map(p => [p.id, p])) };
        nextState.patternOrder = [...get().patternOrder, ...missing.map(p => p.id)];
      }
    }

    if (entry?.renamed) nextState.patterns = withName(nextState.patterns || get().patterns, entry.renamed.id, entry.renamed.to);
    const switched = otherSwitches(get().arrangementTracks, nextState.arrangementTracks);
    set(nextState);
    if (switched) settleTrackSwitches(get());
    get()._notifyArrangementChanged({ type: 'redo', action: entry?.type });
  },

  // =================== AUDIO ENGINE INTEGRATION ===================

  _syncArrangementTracksToAudioEngine: async () => {
    const audioEngine = get()._audioEngine || AudioEngineGlobal.get();
    const tracks = get().arrangementTracks;
    const trackChannelMap = get()._trackChannelMap;

    if (!audioEngine) {
      set({ _audioEngine: audioEngine });
      return;
    }

    console.log('🎛️ Syncing arrangement tracks to audio engine...');

    for (const track of tracks) {
      let insertId = trackChannelMap.get(track.id);

      if (!insertId) {
        insertId = `arr-${track.id}`;

        try {
          const existingInsert = audioEngine.mixerInserts?.get(insertId);

          if (!existingInsert) {
            audioEngine.createMixerInsert(insertId, track.name);
            console.log(`✅ Created mixer insert for track "${track.name}" (${insertId})`);
          }

          trackChannelMap.set(track.id, insertId);
        } catch (error) {
          console.error(`❌ Failed to create mixer insert for track ${track.name}:`, error);
          continue;
        }
      }

      const insert = audioEngine.mixerInserts?.get(insertId);
      if (insert) {
        const linearGain = Math.max(0, Math.min(2, typeof track.volume === 'number' ? track.volume : 1.0));
        insert.setGain(linearGain);
        insert.setPan(track.pan || 0);
      }
    }

    set({ _trackChannelMap: trackChannelMap, _audioEngine: audioEngine });
    settleTrackSwitches(get());
    console.log(`🎛️ Synced ${tracks.length} arrangement tracks to audio engine`);
  },

  // =================== UTILITIES ===================

  getArrangementClipById: (clipId) => {
    return get().arrangementClips.find(c => c.id === clipId);
  },

  getArrangementClipsByTrack: (trackId) => {
    return get().arrangementClips.filter(c => c.trackId === trackId);
  },

  getSelectedArrangementClips: () => {
    return get().arrangementClips.filter(c => get().selectedClipIds.includes(c.id));
  },

  getArrangementTrackById: (trackId) => {
    return get().arrangementTracks.find(t => t.id === trackId);
  }

})));

// The window can be minimized during a delete, join, undo or room update.
useArrangementStore.subscribe((state, previous) => {
  const { activePatternId, arrangementClips } = state;
  if (activePatternId === previous.activePatternId && arrangementClips === previous.arrangementClips
      && state.patterns[activePatternId] === previous.patterns[activePatternId]) return;
  const id = usePanelsStore.getState().pianoRollClipId;
  if (id && (activePatternId !== previous.activePatternId || !state.patterns[activePatternId]
    || !arrangementClips.some(c => c.id === id && c.patternId === activePatternId))) {
    usePanelsStore.setState({ pianoRollClipId: null });
  }
});

// ===== GLOBAL EXPOSURE FOR CONTINUOUS SCHEDULER =====
// Expose store to window for synchronous access in scheduler
// This avoids async import issues during audio thread scheduling
if (typeof window !== 'undefined') {
  if (!window.__stores) window.__stores = {};
  window.__stores.useArrangementStore = useArrangementStore;
}
