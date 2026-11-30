// hooks/usePlaybackController.js
import { useCallback } from 'react';
import { usePlaybackStore } from '@/store/usePlaybackStore';

/**
 * ✅ UNIFIED PLAYBACK HOOK (ADAPTER)
 * 
 * Adapts legacy usePlaybackController API to use the Unified Playback Store (SSOT).
 * 
 * Benefits:
 * - Eliminates redundant state (uses global Zustand store)
 * - Syncs with TransportController via store
 * - Removes PlaybackControllerSingleton dependency
 */

export const usePlaybackController = (options = {}) => {
  const {
    trackPosition = true,
    trackGhost = false
  } = options;

  // Use granular Zustand selectors so components never re-render on 24Hz transportPosition ticks
  const isPlaying = usePlaybackStore(state => state.isPlaying);
  const isPaused = usePlaybackStore(state => state.isPaused);
  const currentStep = usePlaybackStore(state => (trackPosition ? state.currentStep : 0));
  const bpm = usePlaybackStore(state => state.bpm);
  const loopStart = usePlaybackStore(state => state.loopStart);
  const loopEnd = usePlaybackStore(state => state.loopEnd);
  const loopEnabled = usePlaybackStore(state => state.loopEnabled);
  const ghostPosition = usePlaybackStore(state => (trackGhost ? state.ghostPosition : null));

  const play = usePlaybackStore(state => state.play);
  const pause = usePlaybackStore(state => state.pause);
  const stop = usePlaybackStore(state => state.stop);
  const togglePlayPause = usePlaybackStore(state => state.togglePlayPause);
  const setBPM = usePlaybackStore(state => state.setBPM);
  const setLoopPoints = usePlaybackStore(state => state.setLoopPoints);
  const setLoopEnabled = usePlaybackStore(state => state.setLoopEnabled);
  const jumpToStep = usePlaybackStore(state => state.jumpToStep);
  const setGhostPosition = usePlaybackStore(state => state.setGhostPosition);

  const state = {
    playbackState: isPlaying ? 'playing' : (isPaused ? 'paused' : 'stopped'),
    isPlaying,
    currentPosition: trackPosition ? currentStep : 0,
    bpm,
    loopStart,
    loopEnd,
    loopEnabled,
    ghostPosition: trackGhost ? ghostPosition : null,
    isUserScrubbing: false
  };

  const actions = useCallback(() => {
    return {
      // Primary controls
      play: (startPosition = null) => play(startPosition),
      pause: () => pause(),
      stop: () => stop(),
      togglePlayPause: () => togglePlayPause(),

      // Position control
      jumpToPosition: (position, options) => jumpToStep(position, options),

      // Ghost playhead
      setGhostPosition: (position) => setGhostPosition(position),
      clearGhostPosition: () => setGhostPosition(null),

      // Settings
      setBPM: (bpm) => setBPM(bpm),
      setLoopRange: (start, end) => setLoopPoints(start, end),
      setLoopEnabled: (enabled) => setLoopEnabled(enabled),

      // Getters - accessing current state directly
      getCurrentPosition: () => usePlaybackStore.getState().currentStep,
      getDisplayPosition: () => usePlaybackStore.getState().currentStep, // formatting needed?
      getState: () => ({
        isPlaying: usePlaybackStore.getState().isPlaying,
        currentStep: usePlaybackStore.getState().currentStep,
        // ... other state
      })
    };
  }, [play, pause, stop, togglePlayPause, jumpToStep, setGhostPosition, setBPM, setLoopPoints, setLoopEnabled]);

  return {
    state, // Legacy wrapper expected flattened state? Original returned ...state
    ...state, // Spread state properties
    ...actions(), // Spread actions
    isInitialized: true
  };
};



/**
 * Lightweight hook sadece position tracking için
 */
export const usePlaybackPosition = () => {
  const currentStep = usePlaybackStore(state => state.currentStep);
  const isPlaying = usePlaybackStore(state => state.isPlaying);

  return { position: currentStep, isPlaying };
};

/**
 * Timeline interaction hook
 */
export const useTimelineInteraction = (stepWidth = 16) => {
  const { jumpToPosition, setGhostPosition, clearGhostPosition } = usePlaybackController({
    trackGhost: true
  });

  const handleTimelineClick = useCallback((e, audioLoopLength) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const targetStep = Math.max(0, Math.min(audioLoopLength - 1, Math.round(clickX / stepWidth)));

    jumpToPosition(targetStep, { smooth: true });
  }, [jumpToPosition, stepWidth]);

  const handleTimelineHover = useCallback((e, audioLoopLength) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const hoverX = e.clientX - rect.left;
    const hoverStep = Math.max(0, Math.min(audioLoopLength - 1, Math.round(hoverX / stepWidth)));

    setGhostPosition(hoverStep);
  }, [setGhostPosition, stepWidth]);

  const handleTimelineLeave = useCallback(() => {
    clearGhostPosition();
  }, [clearGhostPosition]);

  return {
    handleTimelineClick,
    handleTimelineHover,
    handleTimelineLeave
  };
};

/**
 * Transport controls hook
 */
export const useTransportControls = () => {
  const {
    isPlaying,
    playbackState,
    bpm,
    loopEnabled,
    play,
    pause,
    stop,
    togglePlayPause,
    setBPM,
    setLoopEnabled
  } = usePlaybackController();

  return {
    // State
    isPlaying,
    playbackState,
    bpm,
    loopEnabled,

    // Actions
    play,
    pause,
    stop,
    togglePlayPause,
    setBPM,
    setLoopEnabled
  };
};