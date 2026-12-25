// src/store/usePlaybackStore.js
import { create } from 'zustand';
import { PLAYBACK_MODES, PLAYBACK_STATES } from '@/config/constants';
import { usePreviewPlayerStore } from './usePreviewPlayerStore.js';
import { useSoundPreviewStore } from './useSoundPreviewStore';
import { usePanelsStore } from './usePanelsStore';
import { isPanelVisible } from '@/lib/utils/windowManager';
import { storeManager } from './StoreManager';
import { calculatePatternLoopLength, calculateArrangementLoopLength } from '@/lib/utils/patternUtils.js';
// ✅ PHASE 2: Migrated to TransportController (unified singleton)
import { AudioContextService } from '@/lib/services/AudioContextService';
import { setListeningVolume } from '@/lib/audio/speakers';

/**
 * UNIFIED PLAYBACK STORE
 *
 * This store integrates with TransportController for centralized state management.
 *
 * Architecture:
 * - TransportController: Core playback logic and state (single source of truth) ✅ PHASE 2
 * - usePlaybackStore: React/Zustand binding layer (UI state reflection)
 * - NativeTransportSystem: Audio scheduling and timing
 *
 * Migration History:
 * - V1 (deprecated): Direct AudioContextService access
 * - V2 (2025-10-10): PlaybackController singleton integration
 * - V3 (2025-12-27): TransportController unified singleton ✅ PHASE 2
 *
 * @see TransportController.js for core implementation
 */

const FOLLOW_MODES = ['CONTINUOUS', 'PAGE', 'OFF'];
const SETTINGS_KEY = 'dawg-studio-settings';

/** What the user has set up for themselves; it belongs to the browser, not to a project. */
const savedSettings = () => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  } catch {
    return {};
  }
};
const saveSettings = (changes) => {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...savedSettings(), ...changes }));
  } catch { /* storage is full or forbidden: the setting holds until the page closes */ }
};
const saved = savedSettings();
// Silence is not remembered: the next visit would seem broken
const savedVolume = saved.listeningVolume || 100;
setListeningVolume(savedVolume);

const ARRANGEMENT = 'arrangement-v2';

/** Of the windows that edit something playable, the one in front. The mixer and the rest have no say. */
const frontEditor = () => {
  const panels = usePanelsStore.getState();
  return [...panels.panelStack].reverse()
    .find((id) => [ARRANGEMENT, 'channel-rack', 'piano-roll'].includes(id) && isPanelVisible(panels, id));
};

export const usePlaybackStore = create((set, get) => ({
  // =============== STATE ===============
  // ✅ UNIFIED TRANSPORT: These are UI reflection states
  // The actual source of truth is SharedArrayBuffer via TransportController
  // These local states exist for React reactivity but are synced from controller
  isPlaying: false,
  playbackState: PLAYBACK_STATES.STOPPED,
  playbackMode: PLAYBACK_MODES.PATTERN,
  _songByWindow: false, // song mode came from the arrangement being in front, not from the switch
  _patternByHand: false, // the user chose Pattern while the arrangement was in front
  bpm: 120, // ✅ Empty project - default BPM
  listeningVolume: savedVolume, // percent
  transportPosition: '1:1:00',
  transportStep: 0,
  loopEnabled: true,
  audioLoopLength: 64,
  currentStep: 0,
  ghostPosition: null,
  loopStartStep: 0,
  loopEndStep: 64,
  _controller: null,
  _isInitialized: false,
  _currentPositionMode: 'pattern', // ✅ Track which mode the current position is for

  // Follow Playhead Mode: off until the user asks for it, so the view never moves by itself
  followPlayheadMode: FOLLOW_MODES.includes(saved.followPlayheadMode) ? saved.followPlayheadMode : 'OFF', // 'CONTINUOUS' | 'PAGE' | 'OFF'

  // ✅ GLOBAL SHORTCUTS: Musical Typing mode
  keyboardPianoMode: saved.keyboardPianoMode === true,

  // =============== INITIALIZATION ===============
  _initController: async () => {
    const state = get();
    if (state._isInitialized) return state._controller;

    try {
      // ✅ PHASE 2: Use TransportController
      const controller = AudioContextService.getTransportController();
      if (!controller) {
        console.warn('⚠️ TransportController not yet initialized');
        return null;
      }

      const unsubscribe = controller.subscribe((controllerState) => {
        const currentState = get();
        // ✅ UNIFIED TRANSPORT: Sync UI state from controller (which reads from SAB)
        // ✅ FIX: Check isPaused FIRST, because when paused, isPlaying is false
        // SAB states: 0=stopped, 1=playing, 2=paused
        // isPaused=true means SAB state is 2, not 0
        let computedPlaybackState;
        if (controllerState.isPaused) {
          computedPlaybackState = PLAYBACK_STATES.PAUSED;
        } else if (controllerState.isPlaying) {
          computedPlaybackState = PLAYBACK_STATES.PLAYING;
        } else {
          computedPlaybackState = PLAYBACK_STATES.STOPPED;
        }

        const updates = {
          isPlaying: controllerState.isPlaying,
          playbackState: computedPlaybackState,
          currentStep: controllerState.currentStep,
          loopEnabled: controllerState.loopEnabled,
          loopStartStep: controllerState.loopStart,
          loopEndStep: controllerState.loopEnd
        };

        if (controllerState.bpm !== currentState.bpm) {
          console.log('🎵 BPM changed from controller:', currentState.bpm, '→', controllerState.bpm);
          updates.bpm = controllerState.bpm;
        }

        set(updates);
      });

      // ✅ Subscribe to tick events for position updates (with stale-RAF cancellation on pause/stop/seek)
      let lastPositionUpdate = 0;
      const POSITION_UPDATE_INTERVAL = 100; // 10 FPS

      let rafId = null;
      let pendingPosition = null;

      const cancelPendingTick = () => {
        pendingPosition = null;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      };

      const handleTick = (data) => {
        // Ignore ticks if transport is no longer playing (prevents stale tick overwriting Stop/Pause!)
        if (!controller.isPlaying) {
          cancelPendingTick();
          return;
        }
        pendingPosition = data;

        if (rafId === null) {
          rafId = requestAnimationFrame((timestamp) => {
            rafId = null;
            if (!controller.isPlaying || !pendingPosition) {
              pendingPosition = null;
              return;
            }
            if (timestamp - lastPositionUpdate >= POSITION_UPDATE_INTERVAL) {
              set({
                currentStep: pendingPosition.step ?? controller.getCurrentStep(),
                _currentPositionMode: get().playbackMode
              });
              lastPositionUpdate = timestamp;
            }
          });
        }
      };

      // Subscribe via EventBus
      const EventBus = (await import('@/lib/core/EventBus')).default;
      EventBus.on('transport:tick', handleTick);

      const handlePlaybackStateChanged = ({ isPlaying }) => {
        if (!isPlaying) {
          cancelPendingTick();
        }
      };
      EventBus.on('playback:stateChanged', handlePlaybackStateChanged);

      // Track ghost position
      EventBus.on('transport:ghostPosition', ({ position }) => {
        set({ ghostPosition: position });
      });

      // ✅ Fix: Listen to position changes (seeking while stopped, pause snap, or stop reset)
      EventBus.on('transport:positionChanged', ({ step }) => {
        cancelPendingTick();
        set({
          currentStep: step,
          transportStep: step,
        });
      });

      // ✅ CRITICAL: Recalculate loop length when notes change
      // This ensures the loop range adapts dynamically as the user adds/removes notes
      const handlePatternChange = () => {
        // Use a small timeout to ensure store updates have propagated
        // (though synchronous updates usually don't need this, it assumes storeManager is up to date)
        setTimeout(() => {
          get().updateLoopLength();
        }, 0);
      };

      EventBus.on('NOTE_ADDED', handlePatternChange);
      EventBus.on('NOTE_REMOVED', handlePatternChange);

      set({
        _controller: controller,
        _isInitialized: true,
        _unsubscribe: () => {
          cancelPendingTick();
          unsubscribe();
          EventBus.off('transport:tick', handleTick);
          EventBus.off('playback:stateChanged', handlePlaybackStateChanged);
          EventBus.off('transport:ghostPosition');
          EventBus.off('transport:positionChanged');
          EventBus.off('NOTE_ADDED', handlePatternChange);
          EventBus.off('NOTE_REMOVED', handlePatternChange);
        }
      });

      // ✅ FIX: Calculate initial loop length once controller is ready
      // This ensures on page load/reload the loop is correct even before any interaction
      get().updateLoopLength();

      return controller;
    } catch (error) {
      console.error('Failed to initialize TransportController in store:', error);
      return null;
    }
  },

  // =============== ACTIONS ===============
  togglePlayPause: async () => {
    console.log('🏪 usePlaybackStore.togglePlayPause() called');
    const controller = await get()._initController();
    if (!controller) {
      console.error('🏪 No controller available for togglePlayPause');
      return;
    }
    if (get().playbackState === PLAYBACK_STATES.STOPPED) await get().matchModeToWindow();
    console.log('🏪 Calling controller.togglePlayPause()');
    await controller.togglePlayPause();
    console.log('🏪 controller.togglePlayPause() completed');
  },

  handleStop: async () => {
    useSoundPreviewStore.getState().stop(); // first: also without a transport controller
    const controller = await get()._initController();
    if (!controller) {
      console.error('🏪 No controller available for handleStop');
      return;
    }
    // controller.stop() already stops audio, flushes tails, and rewinds position to 0
    await controller.stop();
    set({
      currentStep: 0,
      transportStep: 0,
      transportPosition: '1:1:00'
    });
    try {
      const { stopPreview, isPlaying } = usePreviewPlayerStore.getState();
      if (isPlaying) {
        stopPreview();
      }
    } catch (error) {
      console.warn('⚠️ Failed to stop preview player on transport stop:', error);
    }
  },

  jumpToStep: async (step) => {
    const controller = await get()._initController();
    if (!controller) return;
    await controller.jumpToPosition(step, { smooth: true });
  },

  setCurrentStep: (step) => {
    get().jumpToStep(step);
  },

  handleBpmChange: async (newBpm) => {
    const controller = await get()._initController();
    if (!controller) return;
    controller.setBPM(newBpm);
  },

  setLoopEnabled: async (enabled) => {
    const controller = await get()._initController();
    if (!controller) return;
    controller.setLoopEnabled(enabled);
  },

  setLoopRange: async (startStep, endStep) => {
    const controller = await get()._initController();
    if (!controller) return;
    controller.setLoopRange(startStep, endStep);
  },

  // =============== LEGACY COMPATIBILITY ===============
  setStartPosition: (step) => {
    console.warn('setStartPosition is deprecated, use jumpToStep');
    get().jumpToStep(step);
  },

  setPausePosition: (step) => {
    console.warn('setPausePosition is deprecated, use jumpToStep');
    get().jumpToStep(step);
  },

  getCurrentMotorPosition: () => {
    const { _controller } = get();
    return _controller?.getCurrentPosition() || 0;
  },

  setTransportPosition: (position, step) => {
    // ✅ CRITICAL FIX: Only update UI state, do NOT call jumpToStep
    // Previously this was calling jumpToStep which caused a circular callback loop:
    // tick → setTransportPosition → jumpToStep → loop restart → position=0 → ...
    set({ transportPosition: position, transportStep: step });
  },


  setPlaybackState: (state) => {
    // Silently handled by PlaybackController
  },

  /** The Pattern / Song switch: the user's own choice, kept until they move to another window. */
  setPlaybackMode: async (mode) => {
    set({ _songByWindow: false, _patternByHand: mode === PLAYBACK_MODES.PATTERN && frontEditor() === ARRANGEMENT });
    await get()._applyPlaybackMode(mode);
  },

  /** Before starting: the arrangement plays the song, and the pattern windows get their pattern back. */
  matchModeToWindow: async () => {
    const front = frontEditor();
    const { playbackMode, _songByWindow, _patternByHand } = get();
    if (front === ARRANGEMENT) {
      if (playbackMode === PLAYBACK_MODES.PATTERN && !_patternByHand) {
        set({ _songByWindow: true });
        await get()._applyPlaybackMode(PLAYBACK_MODES.SONG);
      }
    } else if (front) {
      set({ _patternByHand: false });
      if (playbackMode === PLAYBACK_MODES.SONG && _songByWindow) {
        set({ _songByWindow: false });
        await get()._applyPlaybackMode(PLAYBACK_MODES.PATTERN);
      }
    }
  },

  /**
   * The arrangement's timeline: moves the song to a step. Pattern and song share one clock, so a pattern
   * that is playing, or was chosen by hand, is left alone.
   */
  seekSong: (step) => get()._seekIn(PLAYBACK_MODES.SONG, step),

  /** The piano roll's ruler: moves the pattern, and leaves a playing song alone. */
  seekPattern: (step) => get()._seekIn(PLAYBACK_MODES.PATTERN, step),

  _seekIn: async (mode, step) => {
    if (!get().isPlaying) await get().matchModeToWindow();
    if (get().playbackMode !== mode) return;
    const controller = get()._controller || await get()._initController();
    controller?.jumpToStep(step, { updateUI: true });
  },

  _applyPlaybackMode: async (mode) => {
    let controller = get()._controller;
    if (!controller) {
      controller = await get()._initController();
    }

    const wasActive = get().isPlaying || get().playbackState === PLAYBACK_STATES.PAUSED;
    if (wasActive && controller) {
      await controller.stop();
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    const playbackFacade = controller?.audioEngine?.playbackFacade || controller?.audioEngine?.playbackManager;
    if (playbackFacade) {
      playbackFacade.setPlaybackMode(mode);
    }

    if (controller && !wasActive) {
      controller.jumpToPosition?.(0);
    }

    set({
      playbackMode: mode,
      isPlaying: false,
      playbackState: PLAYBACK_STATES.STOPPED,
      currentStep: 0,
      loopStartStep: 0
    });

    get().updateLoopLength();
  },

  updateLoopLength: () => {
    const { playbackMode, _controller, loopStartStep } = get();
    // Preserve custom user loop regions (e.g., Piano Roll ruler selection)
    if (playbackMode === PLAYBACK_MODES.PATTERN && loopStartStep > 0) {
      return;
    }

    let nextLength = 64;

    try {
      const arrangementStore = storeManager?.stores?.arrangement;
      const arrangementState = arrangementStore?.getState?.();

      if (arrangementState) {
        if (playbackMode === PLAYBACK_MODES.PATTERN) {
          const { activePatternId, patterns } = arrangementState;
          const activePattern = patterns?.[activePatternId];
          if (activePattern) {
            nextLength = calculatePatternLoopLength(activePattern);
          }
        } else {
          // Song mode: respect active arrangement loop region if user defined one
          const loopRegions = arrangementState.arrangementLoopRegions || [];
          if (loopRegions.length > 0 && loopRegions[0].endTime > loopRegions[0].startTime) {
            const startSteps = Math.max(0, loopRegions[0].startTime * 4);
            const endSteps = Math.max(startSteps + 4, loopRegions[0].endTime * 4);
            set({
              audioLoopLength: endSteps,
              loopStartStep: startSteps,
              loopEndStep: endSteps
            });
            if (_controller) {
              _controller.setLoopRange(startSteps, endSteps);
            }
            return;
          }

          // Read Arrangement V2 clips first (in beats), falling back to legacy clips
          const v2Clips = arrangementState.arrangementClips || [];
          const legacyClips = arrangementState.clips || [];
          if (v2Clips.length > 0) {
            nextLength = calculateArrangementLoopLength(v2Clips, 'beats');
          } else if (legacyClips.length > 0) {
            nextLength = calculateArrangementLoopLength(legacyClips, 'bars');
          } else if (typeof arrangementState.songLength === 'number') {
            nextLength = Math.max(64, Math.ceil(arrangementState.songLength * 16));
          }
        }
      }
    } catch (error) {
      console.warn('⚠️ Failed to compute loop length from arrangement state:', error);
    }

    set({
      audioLoopLength: nextLength,
      loopStartStep: 0,
      loopEndStep: nextLength
    });

    if (_controller) {
      _controller.setLoopRange(0, nextLength);
    }
  },

  /** How loud the studio plays in the room, in percent. The mix and its exports have the Master fader. */
  setListeningVolume: (percent) => {
    set({ listeningVolume: percent });
    setListeningVolume(percent);
    saveSettings({ listeningVolume: percent });
  },

  // ✅ PHASE 1: Follow Playhead Mode Actions
  setFollowPlayheadMode: (mode) => {
    set({ followPlayheadMode: mode });
    saveSettings({ followPlayheadMode: mode });
    console.log('🎯 Follow Playhead Mode:', mode);
  },

  cycleFollowPlayheadMode: () => {
    const modes = FOLLOW_MODES;
    const currentMode = get().followPlayheadMode;
    const currentIndex = modes.indexOf(currentMode);
    const nextIndex = (currentIndex + 1) % modes.length;
    const nextMode = modes[nextIndex];
    get().setFollowPlayheadMode(nextMode);
  },

  setKeyboardPianoMode: (active) => {
    set({ keyboardPianoMode: active });
    saveSettings({ keyboardPianoMode: active });
    console.log('🎹 Global Musical Typing:', active ? 'ON' : 'OFF');
  },

  // =============== UTILITY ===============
  getController: () => {
    // ✅ PHASE 2: Return TransportController directly (synchronous)
    return AudioContextService.getTransportController();
  },

  destroy: () => {
    const { _controller, _unsubscribe } = get();
    if (_unsubscribe) _unsubscribe();
    // TransportController is managed by AudioContextService, don't destroy it
    set({ _controller: null, _isInitialized: false });
  }
}));