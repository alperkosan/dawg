/**
 * 🎵 ARRANGEMENT PANEL V2
 *
 * Complete rewrite using canvas-based rendering (Piano Roll v7 pattern)
 * - Multi-layer canvas: grid, clips, handles
 * - React overlays: track headers, timeline ruler
 * - 60fps smooth rendering with viewport culling
 * - Zenith theme styling
 */

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { useArrangementCanvas, useClipInteraction } from './hooks';
// ✅ PHASE 1: Store Consolidation - Use unified store
import { useArrangementStore } from '@/store/useArrangementStore';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import EventBus from '@/lib/core/EventBus';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';

import { AudioContextService } from '@/lib/services/AudioContextService'; // ✅ For audio engine sync
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
// ✅ PHASE 2: Design Consistency - Using component library
import { Button } from '@/components/controls/base/Button';
import { drawGrid, renderAudioClip, renderPatternClip } from './renderers';
import { TimelineRuler } from './components/TimelineRuler';
import { TrackHeader } from './components/TrackHeader';
import { ClipContextMenu } from './components/ClipContextMenu';
import { ArrangementToolbar } from './components/ArrangementToolbar';
import { ArrangementMinimap } from './components/ArrangementMinimap';
import { ClipInspectorBar } from './components/ClipInspectorBar';
import { PatternBrowser } from './components/PatternBrowser';
import { AutomationLanes } from './components/AutomationLanes';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager.js';
import { uiUpdateManager, UPDATE_PRIORITIES, UPDATE_FREQUENCIES } from '@/lib/core/UIUpdateManager';
import { getAudioClipDurationBeats } from '@/lib/utils/audioDuration';
import { StyleCache } from '@/lib/rendering/StyleCache';
import './ArrangementPanelV2.css';

/**
 * Convert pitch string (e.g., "C4", "F#5") or MIDI number to MIDI note number
 */
function pitchToMIDI(pitch) {
  // If pitch is already a number (MIDI note), return it directly
  if (typeof pitch === 'number') {
    return Math.round(pitch);
  }

  // If pitch is not a string, return default
  if (typeof pitch !== 'string') {
    return 60; // Default to C4
  }

  const noteMap = { 'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11 };
  const match = pitch.match(/^([A-G]#?)(-?\d+)$/);
  if (!match) return 60; // Default to C4

  const [, noteName, octave] = match;
  const midiNote = (parseInt(octave) + 1) * 12 + noteMap[noteName];
  return midiNote;
}

/**
 * Convert Tone.js duration (e.g., "4n", "8n", "16n") to beats
 */
function durationToBeats(duration) {
  if (typeof duration === 'number') return duration;

  const durationMap = {
    '1n': 4,    // Whole note = 4 beats
    '2n': 2,    // Half note = 2 beats
    '4n': 1,    // Quarter note = 1 beat
    '8n': 0.5,  // Eighth note = 0.5 beats
    '16n': 0.25 // Sixteenth note = 0.25 beats
  };

  return durationMap[duration] || 0.25;
}

/**
 * Convert pattern data format to notes array for rendering
 * Pattern data is stored as { channel: [notes] }, we need flat array
 * Pattern notes use: { time: stepNumber, pitch: "C4", velocity, duration: "4n" }
 * Renderer expects: { note: midiNumber, time: beats, duration: beats, velocity }
 */
function convertPatternDataToNotes(pattern) {
  if (!pattern || !pattern.data) {
    return [];
  }

  const notes = [];
  Object.values(pattern.data).forEach((channelNotes) => {
    if (Array.isArray(channelNotes)) {
      channelNotes.forEach(noteData => {
        const midiNote = pitchToMIDI(noteData.pitch);
        // noteData.time is in steps (16th note index: 0-63 for 4 bars)
        // 1 beat = 4 steps (quarter note = 4 sixteenth notes)
        const timeInBeats = noteData.time / 4; // Convert steps to beats
        const durationInBeats = durationToBeats(noteData.duration);

        notes.push({
          note: midiNote,
          time: timeInBeats,
          duration: durationInBeats,
          velocity: (noteData.velocity || 1.0) * 127 // Convert 0-1 to 0-127
        });
      });
    }
  });

  return notes;
}

/**
 * Main ArrangementPanelV2 component
 */
export function ArrangementPanelV2() {
  const containerRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const gridCanvasRef = useRef(null);
  const clipsCanvasRef = useRef(null);
  const handlesCanvasRef = useRef(null);
  // ✅ 60fps GPU-composited playhead refs (canvas needle + top ruler cap, zero React re-renders)
  const playheadRef = useRef(null);
  const rulerPlayheadRef = useRef(null);

  // ✅ PHASE 1: Store Consolidation - Use unified store
  // Arrangement state (from unified store)
  const tracks = useArrangementStore(state => state.arrangementTracks);
  const clips = useArrangementStore(state => state.arrangementClips);
  const selectedClipIds = useArrangementStore(state => state.selectedClipIds);
  const clipboard = useArrangementStore(state => state.clipboard);
  const snapEnabled = useArrangementStore(state => state.snapEnabled);
  const snapSize = useArrangementStore(state => state.snapSize);
  const markers = useArrangementStore(state => state.arrangementMarkers);
  const loopRegions = useArrangementStore(state => state.arrangementLoopRegions);

  // Pattern store (for pattern clip rendering)
  const patterns = useArrangementStore(state => state.patterns);

  // Arrangement actions (from unified store)
  const updateTrack = useArrangementStore(state => state.updateArrangementTrack);
  const removeTrack = useArrangementStore(state => state.removeArrangementTrack);
  const duplicateTrack = useArrangementStore(state => state.duplicateArrangementTrack);
  const reorderTracks = useArrangementStore(state => state.reorderArrangementTracks);
  const setSnapEnabled = useArrangementStore(state => state.setArrangementSnapEnabled);
  const setSnapSize = useArrangementStore(state => state.setArrangementSnapSize);
  const copySelection = useArrangementStore(state => state.copyArrangementSelection);
  const cutSelection = useArrangementStore(state => state.cutArrangementSelection);
  const paste = useArrangementStore(state => state.pasteArrangementClips);
  const duplicateClips = useArrangementStore(state => state.duplicateArrangementClips);
  const removeClips = useArrangementStore(state => state.removeArrangementClips);
  const splitClip = useArrangementStore(state => state.splitArrangementClip);
  const addPatternClip = useArrangementStore(state => state.addArrangementPatternClip);
  const updateClip = useArrangementStore(state => state.updateArrangementClip);
  const toggleClipsMute = useArrangementStore(state => state.toggleArrangementClipsMute);
  const makeClipUnique = useArrangementStore(state => state.makeArrangementClipUnique);
  const addMarker = useArrangementStore(state => state.addArrangementMarker);
  const updateMarker = useArrangementStore(state => state.updateArrangementMarker);
  const removeMarker = useArrangementStore(state => state.removeArrangementMarker);
  const addLoopRegion = useArrangementStore(state => state.addArrangementLoopRegion);
  const removeLoopRegion = useArrangementStore(state => state.removeArrangementLoopRegion);
  const updateLoopRegion = useArrangementStore(state => state.updateArrangementLoopRegion);
  const undoArrangement = useArrangementStore(state => state.undo);
  const redoArrangement = useArrangementStore(state => state.redo);
  const canUndo = useArrangementStore(state => (state.history?.past?.length || 0) > 0);
  const canRedo = useArrangementStore(state => (state.history?.future?.length || 0) > 0);
  const setActivePatternId = useArrangementStore(state => state.setActivePatternId);

  // ✅ PHASE 1: Transport System Unification - Read only non-ticking playback flags in React
  // Continuous playhead position is read directly from the audio transport inside RAF (zero React re-renders during playback)
  const playbackMode = usePlaybackStore(state => state.playbackMode);
  const isPlaying = usePlaybackStore(state => state.isPlaying);
  const followPlayheadMode = usePlaybackStore(state => state.followPlayheadMode);
  const bpm = usePlaybackStore(state => state.bpm || 140);

  // Sample-accurate continuous playback step/beat reader (matches Channel Rack 60fps playhead)
  const getLiveStep = useCallback(() => {
    const transport =
      AudioEngineGlobal.get()?.transport ||
      (typeof window !== 'undefined' ? window.audioEngine?.transport : null);
    if (transport && typeof transport.getCurrentStep === 'function') {
      const step = transport.getCurrentStep();
      if (Number.isFinite(step)) {
        return Math.max(0, step);
      }
    }
    const storeStep = usePlaybackStore.getState().currentStep;
    return Number.isFinite(storeStep) ? Math.max(0, storeStep) : 0;
  }, []);

  const getLiveBeat = useCallback(() => getLiveStep() / 4, [getLiveStep]);

  // Transport control via TransportController
  const setCursorPosition = useCallback((position) => {
    try {
      const transportController = AudioContextService.getTransportController();
      // Convert beats to steps (1 beat = 4 steps in 16th notes)
      const positionInSteps = Math.max(0, position) * 4;
      transportController.jumpToStep(positionInSteps, { updateUI: true });
    } catch (e) {
      console.warn('TransportController not initialized:', e);
    }
  }, []);

  // Collapsible pattern/audio browser sidebar & inline rename trigger
  const [browserOpen, setBrowserOpen] = useState(true);
  const [focusRenameSignal, setFocusRenameSignal] = useState(0);

  // Layout constants (dynamic when browser collapses; includes 22px Overview Minimap)
  const MINIMAP_HEIGHT = 22;
  const TOOLBAR_HEIGHT = 44 + MINIMAP_HEIGHT;
  const PATTERN_BROWSER_WIDTH = browserOpen ? 250 : 0;
  const TRACK_HEADER_W = 200;
  const LEFT_OFFSET = PATTERN_BROWSER_WIDTH + TRACK_HEADER_W;

  // Canvas engine
  const engine = useArrangementCanvas(containerRef, tracks, LEFT_OFFSET);
  const { viewport, dimensions, lod, eventHandlers, setupCanvas, constants } = engine;

  // Sample editor state
  const [sampleEditorOpen, setSampleEditorOpen] = useState(false);

  // ✅ NEW: Automation lanes visibility per track
  const [automationExpandedTracks, setAutomationExpandedTracks] = useState(new Set());

  // ✅ THEME-AWARE: Track theme version to trigger re-renders on theme change
  const [themeVersion, setThemeVersion] = useState(0);

  // Live refs for the 60fps RAF loop so scroll/zoom/state changes never tear down or restart RAF
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const playbackModeRef = useRef(playbackMode);
  playbackModeRef.current = playbackMode;
  const followPlayheadModeRef = useRef(followPlayheadMode);
  followPlayheadModeRef.current = followPlayheadMode;
  const pixelsPerBeatConstRef = useRef(constants.PIXELS_PER_BEAT);
  pixelsPerBeatConstRef.current = constants.PIXELS_PER_BEAT;

  // ✅ Follow Playhead Mode: track manual user scrolling with proper timer cleanup
  const userInteractionRef = useRef(false);
  const resumeFollowTimerRef = useRef(null);

  // ✅ FIX: Store updateViewport in ref to avoid dependency issues
  const updateViewportRef = useRef(eventHandlers?.updateViewport);
  useEffect(() => {
    updateViewportRef.current = eventHandlers?.updateViewport;
  }, [eventHandlers?.updateViewport]);

  // Track user interaction to pause follow mode temporarily
  useEffect(() => {
    const handleUserScroll = () => {
      userInteractionRef.current = true;
      if (resumeFollowTimerRef.current) {
        clearTimeout(resumeFollowTimerRef.current);
      }
      resumeFollowTimerRef.current = setTimeout(() => {
        userInteractionRef.current = false;
        resumeFollowTimerRef.current = null;
      }, 2000);
    };

    const container = containerRef.current;
    if (container) {
      container.addEventListener('wheel', handleUserScroll, { passive: true });
      container.addEventListener('mousedown', handleUserScroll);
      return () => {
        container.removeEventListener('wheel', handleUserScroll);
        container.removeEventListener('mousedown', handleUserScroll);
        if (resumeFollowTimerRef.current) {
          clearTimeout(resumeFollowTimerRef.current);
          resumeFollowTimerRef.current = null;
        }
      };
    }
  }, []);

  // Clip double-click handler for sample editor
  const handleClipDoubleClick = useCallback(async (clip) => {
    console.log('🎵 handleClipDoubleClick CALLED!', { clipType: clip.type, clipName: clip.name });

    // Only open sample editor for audio clips
    if (clip.type === 'audio') {
      console.log('🎵 Opening sample editor for clip:', clip.name);

      // Load the audio buffer
      if (clip.assetId) {
        const asset = audioAssetManager.assets.get(clip.assetId);
        if (asset?.buffer) {
          // Convert ToneAudioBuffer to Web Audio API AudioBuffer
          const webAudioBuffer = asset.buffer.get ? asset.buffer.get() : asset.buffer;

          console.log('🎵 Audio buffer type:', asset.buffer.constructor.name);
          console.log('🎵 Converted buffer:', webAudioBuffer);

          // Set buffer and clip data in panels store for SampleEditorV3
          usePanelsStore.getState().setEditorBuffer(webAudioBuffer);
          usePanelsStore.getState().setEditorClipData({
            type: 'audio-clip',
            name: clip.name || 'Audio Clip',
            assetId: clip.assetId,
            clipId: clip.id,
            trackId: clip.trackId,
            mixerChannelId: clip.mixerChannelId // Include mixer routing info
          });

          // Open sample editor panel and bring to front
          const panelsState = usePanelsStore.getState();
          const sampleEditorPanel = panelsState.panels['sample-editor'];

          console.log('🔍 Panel state before:', {
            isOpen: sampleEditorPanel?.isOpen,
            panelStack: panelsState.panelStack
          });

          if (!sampleEditorPanel?.isOpen) {
            console.log('📂 Opening sample editor panel...');
            panelsState.togglePanel('sample-editor');
            // Wait for next tick to bring to front after toggle completes
            setTimeout(() => {
              panelsState.bringPanelToFront('sample-editor');
              console.log('📂 Brought to front (after toggle)');
            }, 0);
          } else {
            // Already open, bring to front immediately
            console.log('📂 Bringing to front (already open)...');
            panelsState.bringPanelToFront('sample-editor');
          }

          setSampleEditorOpen(true);
        } else {
          console.warn('⚠️ Audio buffer not found for assetId:', clip.assetId);
        }
      }
    } else if (clip.type === 'pattern' && clip.patternId) {
      // Double-clicking a pattern clip switches to that pattern & opens Piano Roll (FL/Ableton workflow)
      setActivePatternId(clip.patternId);
      const panelsState = usePanelsStore.getState();
      const pianoRollPanel = panelsState.panels?.['piano-roll'];
      if (!pianoRollPanel?.isOpen) {
        panelsState.togglePanel('piano-roll');
        setTimeout(() => panelsState.bringPanelToFront('piano-roll'), 0);
      } else {
        panelsState.bringPanelToFront('piano-roll');
      }
    }
  }, [setActivePatternId]);

  // Clip interaction
  const clipInteraction = useClipInteraction(viewport, tracks, clips, constants, dimensions, TOOLBAR_HEIGHT, LEFT_OFFSET, handleClipDoubleClick);
  const {
    marqueeBox,
    hoveredClipId,
    hoveredHandle,
    dragGhosts,
    resizeGhosts,
    fadeGhosts,
    gainGhosts,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleMouseLeave,
    cancelDrag,
    cancelResize,
    cancelFade,
    cancelGain
  } = clipInteraction;

  // Local state
  const [selectedTrackIndex, setSelectedTrackIndex] = useState(null);
  const [contextMenu, setContextMenu] = useState(null); // { x, y, clipIds }
  const [activeTool, setActiveTool] = useState('select'); // 'select' | 'delete' | 'split' | 'draw'
  const [deletionMode, setDeletionMode] = useState(false);
  const [isHandPanning, setIsHandPanning] = useState(false);
  const [gestureHud, setGestureHud] = useState(null); // Brief non-intrusive HUD pill on shortcut/gesture
  const hudTimerRef = useRef(null);
  const springToolRef = useRef(null); // { code, prevTool, pressedAt, acted }
  const rightDragRef = useRef(null); // { startX, startY, swept } for FL-style right-drag sweep erase
  const emptyLaneClickRef = useRef({ time: 0, x: 0, y: 0 });
  const middleClickTimeRef = useRef(0);
  const deletionTimerRef = useRef(null);
  const [splitPreview, setSplitPreview] = useState(null); // { x, y, clips } - preview line position and affected clips
  const [splitStart, setSplitStart] = useState(null); // { x, screenX } - first point when shift+click
  const [splitRange, setSplitRange] = useState(null); // { startX, endX, clips } - range between two points
  const [drawGhost, setDrawGhost] = useState(null); // { trackId, startTime, endTime, x, y, width, height } - preview of clip being drawn
  const [drawStart, setDrawStart] = useState(null); // { x, y, trackId, startTime } - where drawing started
  const drawStartRef = useRef(null);

  const showHud = useCallback((label) => {
    setGestureHud(label);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => {
      setGestureHud(null);
      hudTimerRef.current = null;
    }, 1150);
  }, []);

  useEffect(() => () => {
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
  }, []);

  // Shared Fit-to-View helper (used by F, 0, middle double-click, and toolbar button)
  const fitToView = useCallback(() => {
    if (clips.length === 0) {
      eventHandlers.onZoom(1.0, 1.0);
      eventHandlers.updateViewport?.({ scrollX: 0, scrollY: 0 });
      showHud('Fit to View');
      return;
    }

    let minTime = Infinity;
    let maxTime = -Infinity;
    clips.forEach(clip => {
      minTime = Math.min(minTime, clip.startTime);
      maxTime = Math.max(maxTime, clip.startTime + clip.duration);
    });

    const totalBeats = Math.max(4, maxTime - minTime);
    const availableWidth = Math.max(240, viewport.width - LEFT_OFFSET - 32);
    const pixelsPerBeat = availableWidth / totalBeats;
    const newZoomX = Math.max(0.25, Math.min(4, pixelsPerBeat / constants.PIXELS_PER_BEAT));

    eventHandlers.onZoom(newZoomX, viewport.zoomY);
    eventHandlers.updateViewport?.({ scrollX: Math.max(0, minTime * constants.PIXELS_PER_BEAT * newZoomX) });
    showHud('Fit to View');
  }, [clips, eventHandlers, viewport.width, viewport.zoomY, LEFT_OFFSET, constants.PIXELS_PER_BEAT, showHud]);

  // Pattern drag state
  const [patternDragPreview, setPatternDragPreview] = useState(null); // { patternId, trackId, startTime, x, y, width, height } - pattern being dragged

  // Loop region interaction state
  const [loopDragStart, setLoopDragStart] = useState(null); // { regionId, startTime, initialX } - for creating/dragging loops
  const [loopDragMode, setLoopDragMode] = useState(null); // 'create' | 'move' | 'resize-start' | 'resize-end'
  const [hoveredLoop, setHoveredLoop] = useState(null); // { regionId, handle } - for hover feedback

  // Drag & Drop State for generic file nodes
  const [isDragOver, setIsDragOver] = useState(false);

  // ✅ PHASE 1: Transport System Unification
  // TimelineController is initialized globally, no need for local initialization
  // Audio engine sync on mount
  useEffect(() => {
    console.log('🎵 ArrangementV2 mounting, syncing tracks to audio engine...');
    const syncTracks = async () => {
      try {
        const audioEngine = AudioEngineGlobal.get();
        if (audioEngine) {
          // Sync arrangement tracks to audio engine
          await useArrangementStore.getState()._syncArrangementTracksToAudioEngine();
        }
      } catch (e) {
        console.warn('Failed to sync tracks to audio engine:', e);
      }
    };
    syncTracks();
  }, []);

  // ✅ 60FPS GPU-COMPOSITED PLAYHEAD SYNC (Channel Rack architecture: zero React re-renders, sample-accurate clock)
  const applyPlayheadPosition = useCallback((overrideStep) => {
    const lineEl = playheadRef.current;
    const rulerEl = rulerPlayheadRef.current;
    if (!lineEl && !rulerEl) return null;

    // Only show playhead in song mode
    if (playbackModeRef.current !== 'song') {
      if (lineEl) lineEl.style.display = 'none';
      if (rulerEl) rulerEl.style.display = 'none';
      return null;
    }

    const currentViewport = viewportRef.current;
    if (!currentViewport) return null;

    const step = (typeof overrideStep === 'number' && Number.isFinite(overrideStep))
      ? Math.max(0, overrideStep)
      : getLiveStep();
    const currentBeat = step / 4;
    const pixelsPerBeat = pixelsPerBeatConstRef.current * currentViewport.zoomX;
    const worldX = currentBeat * pixelsPerBeat;
    const screenX = worldX - currentViewport.scrollX;

    const visibleWidth = canvasContainerRef.current?.clientWidth || currentViewport.width || 0;
    const isVisible = visibleWidth > 0 && screenX >= -10 && screenX <= visibleWidth + 10;

    if (isVisible) {
      const transform = `translate3d(${screenX}px, 0, 0)`;
      if (lineEl) {
        lineEl.style.transform = transform;
        if (lineEl.style.display !== 'block') lineEl.style.display = 'block';
      }
      if (rulerEl) {
        rulerEl.style.transform = transform;
        if (rulerEl.style.display !== 'block') rulerEl.style.display = 'block';
      }
    } else {
      if (lineEl && lineEl.style.display !== 'none') lineEl.style.display = 'none';
      if (rulerEl && rulerEl.style.display !== 'none') rulerEl.style.display = 'none';
    }

    return { worldX, visibleWidth, scrollX: currentViewport.scrollX };
  }, [getLiveStep]);

  // Continuous 60fps RAF loop during Song playback + RAF-based Follow Playhead (never restarts on scroll/zoom)
  useEffect(() => {
    // Always snap immediately when playback state or mode changes
    applyPlayheadPosition();

    if (!isPlaying || playbackMode !== 'song') {
      return undefined;
    }

    let rafId = null;
    let isRunning = true;

    const tick = () => {
      if (!isRunning) return;

      const metrics = applyPlayheadPosition();

      // Smooth RAF-driven Follow Playhead (matches Channel Rack behavior, including loop wrap)
      if (
        metrics &&
        metrics.visibleWidth > 0 &&
        followPlayheadModeRef.current !== 'OFF' &&
        !userInteractionRef.current &&
        updateViewportRef.current
      ) {
        const { worldX, visibleWidth, scrollX } = metrics;
        const followMode = followPlayheadModeRef.current;

        if (followMode === 'CONTINUOUS') {
          const targetScrollX = Math.max(0, worldX - (visibleWidth / 2));
          if (Math.abs(scrollX - targetScrollX) > 2) {
            updateViewportRef.current({ scrollX: targetScrollX });
          }
        } else if (followMode === 'PAGE') {
          const threshold = visibleWidth * 0.85;
          if (worldX > scrollX + threshold) {
            const targetScrollX = Math.max(0, worldX - visibleWidth * 0.15);
            updateViewportRef.current({ scrollX: targetScrollX });
          } else if (worldX < scrollX) {
            // Loop wrap jump-back
            const targetScrollX = Math.max(0, Math.floor(worldX / Math.max(1, visibleWidth)) * visibleWidth);
            updateViewportRef.current({ scrollX: targetScrollX });
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      isRunning = false;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, playbackMode, applyPlayheadPosition]);

  // Sync playhead immediately on seek / pause / stop when not playing (zero React re-renders)
  useEffect(() => {
    const handlePositionChange = (payload) => {
      if (!isPlayingRef.current) {
        const step = typeof payload?.step === 'number' ? payload.step : undefined;
        applyPlayheadPosition(step);
      }
    };

    const handlePlaybackStoppedOrPaused = () => {
      applyPlayheadPosition();
    };

    EventBus.on('transport:positionChanged', handlePositionChange);
    EventBus.on('playback:stopped', handlePlaybackStoppedOrPaused);
    EventBus.on('playback:paused', handlePlaybackStoppedOrPaused);

    const unsubscribeStore = usePlaybackStore.subscribe((state, prevState) => {
      if (!state.isPlaying && state.currentStep !== prevState.currentStep) {
        applyPlayheadPosition(state.currentStep);
      }
    });

    return () => {
      EventBus.off('transport:positionChanged', handlePositionChange);
      EventBus.off('playback:stopped', handlePlaybackStoppedOrPaused);
      EventBus.off('playback:paused', handlePlaybackStoppedOrPaused);
      unsubscribeStore();
    };
  }, [applyPlayheadPosition]);

  // Keep paused/stopped playhead glued to exact beat on scroll, zoom, or resize
  useEffect(() => {
    if (!isPlaying) {
      applyPlayheadPosition();
    }
  }, [viewport.scrollX, viewport.zoomX, viewport.width, isPlaying, playbackMode, applyPlayheadPosition]);

  // ✅ REMOVED: Empty useEffect that was causing excessive re-render logs
  // TimelineController is disabled for ArrangementV2 (uses own clip interaction system)
  // Playhead position comes directly from PlaybackStore (Single Source of Truth)

  // Sync deletion mode with active tool
  useEffect(() => {
    if (activeTool === 'delete') {
      setDeletionMode(true);
    } else {
      setDeletionMode(false);
    }
  }, [activeTool]);

  // ============================================================================
  // CANVAS RENDERING
  // ============================================================================

  // Grid canvas (background) - static render
  useEffect(() => {
    const canvas = gridCanvasRef.current;
    const ctx = setupCanvas(canvas);
    if (!ctx) return;

    // Clear canvas
    const canvasRect = canvas.getBoundingClientRect();
    const logicalWidth = canvasRect.width || Math.max(200, viewport.width - LEFT_OFFSET);
    const logicalHeight = canvasRect.height || Math.max(100, viewport.height - constants.TIMELINE_HEIGHT);
    ctx.clearRect(0, 0, logicalWidth, logicalHeight);

    // ✅ THEME-AWARE: Draw grid locked to the exact same trackHeight used by TrackHeader & Clips
    drawGrid(
      ctx,
      logicalWidth,
      logicalHeight,
      {
        offsetX: viewport.scrollX,
        offsetY: viewport.scrollY,
        zoomX: viewport.zoomX,
        zoomY: viewport.zoomY
      },
      tracks,
      snapSize,
      styleCacheRef.current,
      dimensions?.trackHeight
    );
    // ✅ FIX: Only depend on specific viewport properties to avoid infinite loops
    // Use primitive values instead of optional chaining to ensure stable dependencies
  }, [viewport.width, viewport.height, viewport.scrollX, viewport.scrollY, viewport.zoomX, viewport.zoomY, tracks.length, snapSize, dimensions?.trackHeight, lod, themeVersion, LEFT_OFFSET]);

  // Clips canvas (middle layer) - render clips
  useEffect(() => {
    const canvas = clipsCanvasRef.current;
    const ctx = setupCanvas(canvas);
    if (!ctx) return;

    // Clear canvas
    ctx.clearRect(0, 0, viewport.width, viewport.height);

    // Canvas is already positioned after headers (see HTML structure)
    // No clipping needed - just draw directly
    ctx.save();

    // Draw clips with viewport culling
    const { start: startBeat, end: endBeat } = viewport.visibleBeats;
    const { start: startTrack, end: endTrack } = viewport.visibleTracks;

    clips.forEach(async (clip) => {
      const track = tracks.find(t => t.id === clip.trackId);
      if (!track) {
        console.warn('Clip has invalid trackId:', clip.name, clip.trackId);
        return;
      }

      const trackIndex = tracks.indexOf(track);

      if (trackIndex < startTrack || trackIndex >= endTrack) return;

      const clipEndBeat = clip.startTime + clip.duration;
      if (clipEndBeat < startBeat || clip.startTime > endBeat) return;

      // Calculate clip dimensions in world space
      const worldX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const worldY = trackIndex * dimensions.trackHeight;
      const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const height = dimensions.trackHeight;

      // Convert to canvas space (canvas already positioned after headers, like grid)
      // Canvas (0,0) = content area start (after headers)
      // But clipping rect is in canvas coordinates at (TRACK_HEADER_WIDTH, TIMELINE_HEIGHT)
      // So we need to account for that offset
      const x = worldX - viewport.scrollX;
      const y = worldY - viewport.scrollY + 4; // +4 for top padding
      const clipHeight = height - 8; // -8 for top/bottom padding

      const isSelected = selectedClipIds.includes(clip.id);

      // Render based on clip type
      if (clip.type === 'audio') {
        // Load audio buffer if not already loaded
        let audioBuffer = null;
        if (clip.assetId) {
          try {
            // Try to get from cache - don't await to keep rendering synchronous
            const asset = audioAssetManager.assets.get(clip.assetId);
            audioBuffer = asset?.buffer || null;
          } catch (error) {
            console.warn('Failed to load audio buffer for clip', clip.id, error);
          }
        }

        renderAudioClip(ctx, audioBuffer, clip, x, y, width, clipHeight, isSelected, bpm, lod, constants.PIXELS_PER_BEAT, viewport.zoomX, track);
      } else if (clip.type === 'pattern') {
        // Load pattern data from pattern store
        const pattern = patterns[clip.patternId] || null;

        // Convert pattern data to expected format (data -> notes)
        const patternData = pattern ? {
          ...pattern,
          notes: convertPatternDataToNotes(pattern)
        } : null;

        renderPatternClip(ctx, patternData, clip, x, y, width, clipHeight, isSelected, lod, track);
      }
    });

    ctx.restore();
  }, [viewport.width, viewport.height, viewport.scrollX, viewport.scrollY, viewport.zoomX, viewport.visibleBeats, viewport.visibleTracks, clips, tracks, selectedClipIds, dimensions?.trackHeight, lod, patterns, bpm, themeVersion, LEFT_OFFSET]);

  // ✅ THEME-AWARE: Create StyleCache instance for dynamic theme color reading
  const styleCacheRef = useRef(null);
  if (!styleCacheRef.current) {
    styleCacheRef.current = new StyleCache();
  }

  // ✅ THEME-AWARE: Listen to theme changes and trigger re-render
  useEffect(() => {
    const handleThemeChange = () => {
      console.log('🎨 ArrangementPanel: Theme changed, invalidating StyleCache and re-rendering');
      if (styleCacheRef.current) {
        styleCacheRef.current.invalidate();
      }
      // Trigger re-render by updating theme version
      setThemeVersion(prev => prev + 1);
    };

    window.addEventListener('themeChanged', handleThemeChange);
    return () => {
      window.removeEventListener('themeChanged', handleThemeChange);
    };
  }, []);

  // Handles canvas (top layer) - interaction overlays
  useEffect(() => {
    const canvas = handlesCanvasRef.current;
    const ctx = setupCanvas(canvas);
    if (!ctx) return;

    // Clear canvas
    ctx.clearRect(0, 0, viewport.width, viewport.height);

    // Canvas is already positioned after headers (see HTML structure)
    ctx.save();

    // Draw marquee selection box (marqueeBox is already in world space)
    if (marqueeBox) {
      ctx.strokeStyle = 'rgba(139, 92, 246, 0.8)';
      ctx.fillStyle = 'rgba(139, 92, 246, 0.1)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);

      // Convert marquee from world space to canvas space
      const x = marqueeBox.x - viewport.scrollX;
      const y = marqueeBox.y - viewport.scrollY;

      ctx.fillRect(x, y, marqueeBox.width, marqueeBox.height);
      ctx.strokeRect(x, y, marqueeBox.width, marqueeBox.height);

      ctx.setLineDash([]);
    }

    // Helper for smooth rounded ghost rectangles matching clip corner radius
    const traceGhostRect = (gx, gy, gw, gh, r = 7) => {
      const radius = Math.max(0, Math.min(r, gw * 0.45, gh * 0.45));
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(gx, gy, gw, gh, radius);
      } else {
        ctx.rect(gx, gy, gw, gh);
      }
    };

    // Draw drag ghost clips
    if (dragGhosts && dragGhosts.length > 0) {
      dragGhosts.forEach(ghost => {
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;

        ctx.fillStyle = 'rgba(139, 92, 246, 0.28)';
        traceGhostRect(x, y, width, height);
        ctx.fill();

        ctx.strokeStyle = 'rgba(167, 139, 250, 0.95)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        traceGhostRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.font = '11px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(ghost.isClone ? `+ ${ghost.clip.name}` : ghost.clip.name, x + 8, y + 6);

        if (ghost.isClone && width > 70) {
          ctx.fillStyle = 'rgba(52, 211, 153, 0.95)';
          ctx.font = 'bold 9px Inter, system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText('CLONE', x + width - 6, y + 6);
        }
      });
    }

    // Draw resize ghosts
    if (resizeGhosts && resizeGhosts.length > 0) {
      resizeGhosts.forEach(ghost => {
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;

        ctx.fillStyle = 'rgba(59, 130, 246, 0.28)';
        traceGhostRect(x, y, width, height);
        ctx.fill();

        ctx.strokeStyle = 'rgba(96, 165, 250, 0.95)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        traceGhostRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
        ctx.stroke();
        ctx.setLineDash([]);

        const durationBeats = ghost.newDuration.toFixed(2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.font = 'bold 11px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${durationBeats} beats`, x + width / 2, y + height / 2);
      });
    }

    // Draw fade ghosts (with gradient overlay)
    if (fadeGhosts && fadeGhosts.length > 0) {
      fadeGhosts.forEach(ghost => {
        // Convert to canvas space
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;

        // Draw semi-transparent ghost overlay
        ctx.fillStyle = 'rgba(236, 72, 153, 0.2)'; // Pink tint for fade
        ctx.fillRect(x, y, width, height);

        // Draw fade in gradient (if > 0)
        if (ghost.newFadeIn > 0) {
          const fadeInWidth = (ghost.newFadeIn / ghost.clip.duration) * width;
          const gradient = ctx.createLinearGradient(x, y, x + fadeInWidth, y);
          gradient.addColorStop(0, 'rgba(236, 72, 153, 0.6)');
          gradient.addColorStop(1, 'rgba(236, 72, 153, 0)');
          ctx.fillStyle = gradient;
          ctx.fillRect(x, y, fadeInWidth, height);

          // Draw fade in label
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.font = 'bold 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(`In: ${ghost.newFadeIn.toFixed(2)}`, x + 4, y + 4);
        }

        // Draw fade out gradient (if > 0)
        if (ghost.newFadeOut > 0) {
          const fadeOutWidth = (ghost.newFadeOut / ghost.clip.duration) * width;
          const gradient = ctx.createLinearGradient(x + width - fadeOutWidth, y, x + width, y);
          gradient.addColorStop(0, 'rgba(236, 72, 153, 0)');
          gradient.addColorStop(1, 'rgba(236, 72, 153, 0.6)');
          ctx.fillStyle = gradient;
          ctx.fillRect(x + width - fadeOutWidth, y, fadeOutWidth, height);

          // Draw fade out label
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.font = 'bold 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillText(`Out: ${ghost.newFadeOut.toFixed(2)}`, x + width - 4, y + 4);
        }

        // Draw dashed border
        ctx.strokeStyle = 'rgba(236, 72, 153, 0.9)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(x, y, width, height);
        ctx.setLineDash([]);
      });
    }

    // Draw gain ghosts (with gain indicator)
    if (gainGhosts && gainGhosts.length > 0) {
      gainGhosts.forEach(ghost => {
        // Convert to canvas space
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;

        // Draw semi-transparent ghost overlay
        ctx.fillStyle = 'rgba(168, 85, 247, 0.2)'; // Purple tint for gain
        ctx.fillRect(x, y, width, height);

        // Draw gain indicator bar (vertical bar showing gain level)
        const gainBarWidth = 4;
        const gainBarX = x + width - gainBarWidth - 8;
        const gainBarY = y + 4;
        const gainBarHeight = height - 8;

        // Normalize gain to 0-1 (from -12 to +12)
        const normalizedGain = (ghost.newGain + 12) / 24;

        // Draw background bar
        ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
        ctx.fillRect(gainBarX, gainBarY, gainBarWidth, gainBarHeight);

        // Draw gain level indicator
        const gainIndicatorHeight = gainBarHeight * normalizedGain;
        const gainIndicatorY = gainBarY + (gainBarHeight - gainIndicatorHeight);

        // Color based on gain (green = normal, yellow = boost, red = high boost)
        let gainColor;
        if (ghost.newGain < 0) {
          gainColor = 'rgba(34, 197, 94, 0.8)'; // Green for attenuation
        } else if (ghost.newGain < 6) {
          gainColor = 'rgba(168, 85, 247, 0.8)'; // Purple for moderate boost
        } else {
          gainColor = 'rgba(239, 68, 68, 0.8)'; // Red for high boost
        }

        ctx.fillStyle = gainColor;
        ctx.fillRect(gainBarX, gainIndicatorY, gainBarWidth, gainIndicatorHeight);

        // Draw gain label
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.font = 'bold 10px Inter, system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        const gainText = ghost.newGain >= 0 ? `+${ghost.newGain.toFixed(1)} dB` : `${ghost.newGain.toFixed(1)} dB`;
        ctx.fillText(gainText, x + width - 16, y + height - 4);

        // Draw dashed border
        ctx.strokeStyle = 'rgba(168, 85, 247, 0.9)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(x, y, width, height);
        ctx.setLineDash([]);
      });
    }

    // Draw handle highlights (resize, fade, or gain)
    if (hoveredHandle && !dragGhosts && !resizeGhosts && !fadeGhosts && !gainGhosts) {
      const clip = clips.find(c => c.id === hoveredHandle.clipId);
      if (clip) {
        const track = tracks.find(t => t.id === clip.trackId);
        const trackIndex = tracks.indexOf(track);

        if (trackIndex >= 0) {
          // Calculate in world space
          const worldX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const worldY = trackIndex * dimensions.trackHeight;
          const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const height = dimensions.trackHeight;

          // Convert to canvas space
          const x = worldX - viewport.scrollX;
          const y = worldY - viewport.scrollY + 4;
          const clipHeight = height - 8;

          if (hoveredHandle.handle === 'left' || hoveredHandle.handle === 'right') {
            // Resize handle highlight (rectangular)
            const handleWidth = 8;
            const handleX = hoveredHandle.handle === 'left' ? x : x + width - handleWidth;

            ctx.fillStyle = 'rgba(59, 130, 246, 0.4)'; // Blue highlight
            ctx.fillRect(handleX, y, handleWidth, clipHeight);

            ctx.strokeStyle = 'rgba(59, 130, 246, 0.9)';
            ctx.lineWidth = 2;
            ctx.strokeRect(handleX, y, handleWidth, clipHeight);
          } else if (hoveredHandle.handle === 'fadeIn') {
            // Fade in handle highlight (larger triangular - top-left corner)
            const handleSize = 30; // Larger for better visibility
            ctx.fillStyle = 'rgba(236, 72, 153, 0.5)'; // Brighter pink highlight
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + handleSize, y);
            ctx.lineTo(x, y + handleSize);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = 'rgba(236, 72, 153, 1.0)'; // Solid pink border
            ctx.lineWidth = 2;
            ctx.stroke();
          } else if (hoveredHandle.handle === 'fadeOut') {
            // Fade out handle highlight (larger triangular - top-right corner)
            const handleSize = 30; // Larger for better visibility
            ctx.fillStyle = 'rgba(236, 72, 153, 0.5)'; // Brighter pink highlight
            ctx.beginPath();
            ctx.moveTo(x + width, y);
            ctx.lineTo(x + width - handleSize, y);
            ctx.lineTo(x + width, y + handleSize);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = 'rgba(236, 72, 153, 1.0)'; // Solid pink border
            ctx.lineWidth = 2;
            ctx.stroke();
          } else if (hoveredHandle.handle === 'gain') {
            // Gain handle highlight (circular - center-bottom of clip)
            // Scale with zoom (smaller when zoomed out)
            const baseRadius = 10;
            const minRadius = 6;
            const handleRadius = Math.max(minRadius, baseRadius * Math.sqrt(viewport.zoomX));
            const handleX = x + width / 2;
            const handleY = y + clipHeight * 0.75; // 75% down from top

            // Draw glow circle
            ctx.fillStyle = 'rgba(168, 85, 247, 0.3)'; // Purple glow
            ctx.beginPath();
            ctx.arc(handleX, handleY, handleRadius + 4, 0, Math.PI * 2);
            ctx.fill();

            // Draw handle circle
            ctx.fillStyle = 'rgba(168, 85, 247, 0.6)'; // Purple highlight
            ctx.beginPath();
            ctx.arc(handleX, handleY, handleRadius, 0, Math.PI * 2);
            ctx.fill();

            // Draw border
            ctx.strokeStyle = 'rgba(168, 85, 247, 1.0)'; // Solid purple border
            ctx.lineWidth = 2;
            ctx.stroke();

            // Draw icon (vertical lines for gain) - scale with handle size
            const iconScale = handleRadius / baseRadius;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.lineWidth = 1.5 * iconScale;
            for (let i = -1; i <= 1; i++) {
              const barHeight = (4 + Math.abs(i) * 2) * iconScale;
              ctx.beginPath();
              ctx.moveTo(handleX + i * 3 * iconScale, handleY - barHeight / 2);
              ctx.lineTo(handleX + i * 3 * iconScale, handleY + barHeight / 2);
              ctx.stroke();
            }
          }
        }
      }
    }

    // Draw hover highlight
    if (hoveredClipId && !selectedClipIds.includes(hoveredClipId) && !dragGhosts) {
      const clip = clips.find(c => c.id === hoveredClipId);
      if (clip) {
        const track = tracks.find(t => t.id === clip.trackId);
        const trackIndex = tracks.indexOf(track);

        if (trackIndex >= 0) {
          // Calculate in world space
          const worldX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const worldY = trackIndex * dimensions.trackHeight;
          const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const height = dimensions.trackHeight;

          // Convert to canvas space (canvas already after headers)
          const x = worldX - viewport.scrollX;
          const y = worldY - viewport.scrollY + 4;
          const clipHeight = height - 8;

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, width, clipHeight);
        }
      }
    }

    // Draw split preview line
    if (splitPreview && splitPreview.clips.length > 0) {
      const x = splitPreview.screenX;

      // Draw vertical split line
      ctx.strokeStyle = 'rgba(168, 85, 247, 0.9)'; // Purple
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 4]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, viewport.height);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw thicker highlight line at cursor
      ctx.strokeStyle = 'rgba(168, 85, 247, 1.0)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, viewport.height);
      ctx.stroke();

      // Highlight affected clips
      splitPreview.clips.forEach(clip => {
        const track = tracks.find(t => t.id === clip.trackId);
        const trackIndex = tracks.indexOf(track);

        if (trackIndex >= 0) {
          const worldX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const worldY = trackIndex * dimensions.trackHeight;
          const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const height = dimensions.trackHeight;

          const clipX = worldX - viewport.scrollX;
          const clipY = worldY - viewport.scrollY + 4;
          const clipHeight = height - 8;

          // Semi-transparent purple overlay on affected clips
          ctx.fillStyle = 'rgba(168, 85, 247, 0.15)';
          ctx.fillRect(clipX, clipY, width, clipHeight);

          // Purple border
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.6)';
          ctx.lineWidth = 2;
          ctx.strokeRect(clipX, clipY, width, clipHeight);
        }
      });

      // Draw split icon at cursor
      const iconSize = 24;
      const iconY = 10;

      // Icon background
      ctx.fillStyle = 'rgba(168, 85, 247, 0.9)';
      ctx.beginPath();
      ctx.arc(x, iconY + iconSize / 2, iconSize / 2, 0, Math.PI * 2);
      ctx.fill();

      // Scissors icon (simplified)
      ctx.strokeStyle = 'rgba(255, 255, 255, 1.0)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';

      // Left blade
      ctx.beginPath();
      ctx.moveTo(x - 6, iconY + 8);
      ctx.lineTo(x - 2, iconY + 12);
      ctx.stroke();

      // Right blade
      ctx.beginPath();
      ctx.moveTo(x + 6, iconY + 8);
      ctx.lineTo(x + 2, iconY + 12);
      ctx.stroke();

      // Center pivot
      ctx.fillStyle = 'rgba(255, 255, 255, 1.0)';
      ctx.beginPath();
      ctx.arc(x, iconY + 10, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw split range (rectangular area between two vertical lines)
    if (splitRange && splitRange.clips.length > 0) {
      const startX = splitRange.startScreenX;
      const endX = splitRange.endScreenX;
      const width = endX - startX;

      // Draw filled rectangle
      ctx.fillStyle = 'rgba(168, 85, 247, 0.2)'; // Purple semi-transparent
      ctx.fillRect(startX, 0, width, viewport.height);

      // Draw vertical lines at boundaries
      ctx.strokeStyle = 'rgba(168, 85, 247, 0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 4]);

      // Start line
      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(startX, viewport.height);
      ctx.stroke();

      // End line
      ctx.beginPath();
      ctx.moveTo(endX, 0);
      ctx.lineTo(endX, viewport.height);
      ctx.stroke();

      ctx.setLineDash([]);

      // Draw solid lines
      ctx.strokeStyle = 'rgba(168, 85, 247, 1.0)';
      ctx.lineWidth = 3;

      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(startX, viewport.height);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(endX, 0);
      ctx.lineTo(endX, viewport.height);
      ctx.stroke();

      // Highlight affected clips
      splitRange.clips.forEach(clip => {
        const track = tracks.find(t => t.id === clip.trackId);
        const trackIndex = tracks.indexOf(track);

        if (trackIndex >= 0) {
          const worldX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const worldY = trackIndex * dimensions.trackHeight;
          const clipWidth = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const height = dimensions.trackHeight;

          const clipX = worldX - viewport.scrollX;
          const clipY = worldY - viewport.scrollY + 4;
          const clipHeight = height - 8;

          // Purple border on affected clips
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.8)';
          ctx.lineWidth = 2;
          ctx.strokeRect(clipX, clipY, clipWidth, clipHeight);
        }
      });

      // Draw scissors icons at both boundaries
      const iconSize = 24;
      const positions = [
        { x: startX, label: 'START' },
        { x: endX, label: 'END' }
      ];

      positions.forEach(pos => {
        const iconY = 10;

        // Icon background
        ctx.fillStyle = 'rgba(168, 85, 247, 0.95)';
        ctx.beginPath();
        ctx.arc(pos.x, iconY + iconSize / 2, iconSize / 2, 0, Math.PI * 2);
        ctx.fill();

        // Scissors icon
        ctx.strokeStyle = 'rgba(255, 255, 255, 1.0)';
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';

        ctx.beginPath();
        ctx.moveTo(pos.x - 6, iconY + 8);
        ctx.lineTo(pos.x - 2, iconY + 12);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(pos.x + 6, iconY + 8);
        ctx.lineTo(pos.x + 2, iconY + 12);
        ctx.stroke();

        ctx.fillStyle = 'rgba(255, 255, 255, 1.0)';
        ctx.beginPath();
        ctx.arc(pos.x, iconY + 10, 2, 0, Math.PI * 2);
        ctx.fill();
      });

      // Draw range info label
      const labelY = 50;
      const labelX = (startX + endX) / 2;
      const labelText = `${splitRange.clips.length} clip${splitRange.clips.length > 1 ? 's' : ''}`;

      ctx.fillStyle = 'rgba(168, 85, 247, 0.95)';
      ctx.font = 'bold 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      const labelWidth = ctx.measureText(labelText).width + 16;
      const labelHeight = 24;

      ctx.fillRect(labelX - labelWidth / 2, labelY, labelWidth, labelHeight);

      ctx.fillStyle = 'rgba(255, 255, 255, 1.0)';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, labelX, labelY + labelHeight / 2);
    }

    // Draw ghost clip (subtle hover preview before click, brighter solid ghost while dragging)
    if (drawGhost) {
      const x = drawGhost.x - viewport.scrollX;
      const y = drawGhost.y - viewport.scrollY + 4;
      const width = drawGhost.width;
      const height = drawGhost.height - 8;
      const isHover = Boolean(drawGhost.isHoverPreview);

      ctx.fillStyle = isHover ? 'rgba(34, 197, 94, 0.12)' : 'rgba(34, 197, 94, 0.28)';
      traceGhostRect(x, y, width, height);
      ctx.fill();

      ctx.strokeStyle = isHover ? 'rgba(74, 222, 128, 0.65)' : 'rgba(74, 222, 128, 0.95)';
      ctx.lineWidth = isHover ? 1.5 : 2;
      ctx.setLineDash([4, 4]);
      traceGhostRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = isHover ? 'rgba(255, 255, 255, 0.7)' : 'rgba(255, 255, 255, 0.95)';
      ctx.font = isHover ? '11px Inter, system-ui, sans-serif' : 'bold 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const durationText = isHover
        ? `+ ${drawGhost.duration.toFixed(0)}b`
        : `${drawGhost.duration.toFixed(2)} beats`;
      ctx.fillText(durationText, x + width / 2, y + height / 2);
    }

    // Draw pattern drag preview
    if (patternDragPreview) {
      const x = patternDragPreview.x - viewport.scrollX;
      const y = patternDragPreview.y - viewport.scrollY + 4;
      const width = patternDragPreview.width;
      const height = patternDragPreview.height - 8;

      ctx.fillStyle = 'rgba(34, 211, 238, 0.26)';
      traceGhostRect(x, y, width, height);
      ctx.fill();

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.95)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      traceGhostRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.font = 'bold 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = `${patternDragPreview.patternId}`;
      ctx.fillText(label, x + width / 2, y + height / 2);

      ctx.font = '10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`${patternDragPreview.startTime.toFixed(2)} beats`, x + 8, y + 5);
    }

    // Playhead is now rendered by dedicated 60fps GPU-composited DOM layers (playheadRef + rulerPlayheadRef)
    // so playback never triggers React re-renders or canvas redraws here.

    ctx.restore();
  }, [viewport, setupCanvas, marqueeBox, hoveredClipId, hoveredHandle, dragGhosts, resizeGhosts, fadeGhosts, gainGhosts, clips, tracks, selectedClipIds, constants, dimensions, splitPreview, splitRange, drawGhost, patternDragPreview, themeVersion, LEFT_OFFSET]);

  // ============================================================================
  // GLOBAL KEYBOARD SHORTCUTS & SPRING-LOADED TOOL GESTURES
  // ============================================================================

  useEffect(() => {
    const SNAP_STEPS = [0.125, 0.25, 0.5, 1, 2, 4, 8];
    const SNAP_LABELS = ['1/32', '1/16', '1/8', '1/4', '1/2', '1 Bar', '2 Bars'];
    const TOOL_LABELS = { select: 'Select', draw: 'Draw', split: 'Split', delete: 'Delete' };

    const activateTool = (nextTool, e, springLoaded = false) => {
      if (e.repeat) return true;
      if (springLoaded && activeTool !== nextTool) {
        springToolRef.current = {
          code: e.code,
          prevTool: activeTool,
          pressedAt: performance.now(),
          acted: false
        };
      } else {
        springToolRef.current = null;
      }
      setActiveTool(nextTool);
      setSplitPreview(null);
      setSplitStart(null);
      setSplitRange(null);
      showHud(`Tool: ${TOOL_LABELS[nextTool]}`);
      return true;
    };

    const handleKeyDown = (e) => {
      if (e.target instanceof Element && e.target.matches('input, textarea, [contenteditable="true"]')) {
        return false;
      }

      // Yield cleanly only when Piano Roll is open & strictly stacked in front of Arrangement
      const ps = usePanelsStore.getState();
      const stack = ps.panelStack || [];
      const arrIdx = Math.max(stack.lastIndexOf('arrangement-v2'), stack.lastIndexOf('arrangement'));
      const prPanel = ps.panels?.['piano-roll'];
      const prIdx = stack.lastIndexOf('piano-roll');
      if (prPanel?.isOpen && !prPanel?.isMinimized && prIdx > arrIdx) {
        return false;
      }

      const key = e.key;
      const lower = key.toLowerCase();
      const hasCtrl = e.ctrlKey || e.metaKey;

      // ESC: Cancel active gesture & always return to Select mode (2nd Esc clears selection)
      if (key === 'Escape') {
        e.preventDefault();
        cancelDrag();
        cancelResize();
        cancelFade();
        cancelGain();
        setContextMenu(null);
        setIsHandPanning(false);
        rightDragRef.current = null;
        springToolRef.current = null;

        let cancelledOp = false;
        if (drawStart || drawGhost || drawStartRef.current) {
          drawStartRef.current = null;
          setDrawStart(null);
          setDrawGhost(null);
          cancelledOp = true;
        }
        if (splitStart || splitRange || splitPreview) {
          setSplitStart(null);
          setSplitRange(null);
          setSplitPreview(null);
          cancelledOp = true;
        }
        if (deletionMode) {
          setDeletionMode(false);
          cancelledOp = true;
        }

        if (activeTool !== 'select') {
          setActiveTool('select');
          showHud('Select (Esc)');
          return true;
        }

        if (!cancelledOp && selectedClipIds.length > 0) {
          useArrangementStore.getState().clearArrangementSelection();
          showHud('Selection Cleared');
        }
        return true;
      }

      // Temporary Hand Pan (hold H + Left-Drag)
      if (lower === 'h' && !hasCtrl && !e.altKey) {
        if (!e.repeat) {
          setIsHandPanning(true);
          showHud('Hand Pan (Hold H)');
        }
        e.preventDefault();
        return true;
      }

      // Clipboard & History shortcuts
      if (hasCtrl && lower === 'c') {
        if (selectedClipIds.length > 0) {
          e.preventDefault();
          copySelection();
          showHud(`Copied ${selectedClipIds.length} clip${selectedClipIds.length > 1 ? 's' : ''}`);
          return true;
        }
        return false;
      }

      if (hasCtrl && lower === 'x') {
        if (selectedClipIds.length > 0) {
          e.preventDefault();
          cutSelection();
          showHud(`Cut ${selectedClipIds.length} clip${selectedClipIds.length > 1 ? 's' : ''}`);
          return true;
        }
        return false;
      }

      if (hasCtrl && !e.shiftKey && lower === 'z') {
        e.preventDefault();
        undoArrangement();
        showHud('Undo');
        return true;
      }

      if ((hasCtrl && e.shiftKey && lower === 'z') || (hasCtrl && lower === 'y')) {
        e.preventDefault();
        redoArrangement();
        showHud('Redo');
        return true;
      }

      if (hasCtrl && lower === 'v') {
        if (clipboard && clipboard.length > 0) {
          e.preventDefault();
          paste(getLiveBeat());
          showHud(`Pasted ${clipboard.length} clip${clipboard.length > 1 ? 's' : ''}`);
          return true;
        }
        return false;
      }

      if (hasCtrl && lower === 'd') {
        if (selectedClipIds.length > 0) {
          e.preventDefault();
          const newClipIds = duplicateClips(selectedClipIds);
          useArrangementStore.getState().setArrangementSelection(newClipIds);
          showHud(`Duplicated ${selectedClipIds.length}`);
          return true;
        }
        return false;
      }

      if (hasCtrl && lower === 'a') {
        e.preventDefault();
        useArrangementStore.getState().selectAllArrangementClips();
        showHud('Selected All Clips');
        return true;
      }

      // Fast Tool Switching (1-4 & V/P/S/C/X/D — spring-loaded when held!)
      if (!hasCtrl && !e.altKey) {
        if (key === '1' || lower === 'v') {
          e.preventDefault();
          return activateTool('select', e, false);
        }
        if (key === '2' || lower === 'p') {
          e.preventDefault();
          return activateTool('draw', e, true);
        }
        if (key === '3' || lower === 's' || lower === 'c') {
          e.preventDefault();
          return activateTool('split', e, true);
        }
        if (key === '4' || lower === 'x' || lower === 'd') {
          e.preventDefault();
          return activateTool('delete', e, true);
        }
      }

      // Toggle Browser Sidebar - B
      if (lower === 'b' && !hasCtrl && !e.altKey) {
        e.preventDefault();
        setBrowserOpen(prev => {
          showHud(prev ? 'Browser Hidden (B)' : 'Browser Open (B)');
          return !prev;
        });
        return true;
      }

      // Toggle Snap Grid - G
      if (lower === 'g' && !hasCtrl && !e.altKey) {
        e.preventDefault();
        const nextSnap = !snapEnabled;
        setSnapEnabled(nextSnap);
        showHud(nextSnap ? 'Snap: ON (G)' : 'Snap: OFF (G)');
        return true;
      }

      // Step Snap Grid Resolution Finer/Coarser - [ and ]
      if ((key === '[' || key === ']') && !hasCtrl && !e.altKey) {
        e.preventDefault();
        let curIdx = SNAP_STEPS.findIndex(v => Math.abs(v - snapSize) < 0.001);
        if (curIdx < 0) curIdx = 1;
        const nextIdx = key === '['
          ? Math.max(0, curIdx - 1)
          : Math.min(SNAP_STEPS.length - 1, curIdx + 1);
        setSnapEnabled(true);
        setSnapSize(SNAP_STEPS[nextIdx]);
        showHud(`Grid: ${SNAP_LABELS[nextIdx]}`);
        return true;
      }

      // Make Unique on selected pattern clip - U
      if (lower === 'u' && !hasCtrl && !e.altKey) {
        if (selectedClipIds.length === 1) {
          const clip = clips.find(c => c.id === selectedClipIds[0]);
          if (clip?.type === 'pattern') {
            e.preventDefault();
            const newPatId = makeClipUnique(clip.id);
            const newName = newPatId ? useArrangementStore.getState().patterns?.[newPatId]?.name : null;
            showHud(newName ? `Unique: ${newName}` : 'Made Unique (U)');
            return true;
          }
        }
        return false;
      }

      // Rename selected clip inline - F2
      if (key === 'F2') {
        if (selectedClipIds.length === 1) {
          e.preventDefault();
          setFocusRenameSignal(s => s + 1);
          return true;
        }
        return false;
      }

      // Delete/Backspace selected clips
      if (key === 'Delete' || key === 'Backspace') {
        if (selectedClipIds.length > 0) {
          e.preventDefault();
          const count = selectedClipIds.length;
          removeClips(selectedClipIds);
          showHud(`Deleted ${count} clip${count > 1 ? 's' : ''}`);
          return true;
        }
        return false;
      }

      // Alt + Left/Right: Jump playhead to Previous / Next Marker
      if ((key === 'ArrowLeft' || key === 'ArrowRight') && e.altKey && !hasCtrl) {
        if (markers.length > 0) {
          e.preventDefault();
          const curBeat = getLiveBeat();
          const sorted = [...markers].sort((a, b) => a.time - b.time);
          const target = key === 'ArrowRight'
            ? sorted.find(m => m.time > curBeat + 0.05) || sorted[0]
            : [...sorted].reverse().find(m => m.time < curBeat - 0.05) || sorted[sorted.length - 1];
          if (target) {
            setCursorPosition(target.time);
            showHud(`Marker: ${target.label}`);
          }
          return true;
        }
        return false;
      }

      // Arrow keys: Nudge selected clip(s) horizontally (Left/Right) or across tracks (Up/Down)
      if ((key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') && !hasCtrl && !e.altKey) {
        if (selectedClipIds.length > 0) {
          e.preventDefault();
          const stepBeats = e.shiftKey ? 0.25 : (snapEnabled ? snapSize : 0.25);
          if (key === 'ArrowLeft' || key === 'ArrowRight') {
            const delta = key === 'ArrowLeft' ? -stepBeats : stepBeats;
            selectedClipIds.forEach(cid => {
              const c = clips.find(item => item.id === cid);
              if (!c || c.locked) return;
              const tr = tracks.find(t => t.id === c.trackId);
              if (tr?.locked) return;
              updateClip(cid, { startTime: Math.max(0, Number((c.startTime + delta).toFixed(4))) });
            });
            return true;
          }
          if (key === 'ArrowUp' || key === 'ArrowDown') {
            const dir = key === 'ArrowUp' ? -1 : 1;
            selectedClipIds.forEach(cid => {
              const c = clips.find(item => item.id === cid);
              if (!c || c.locked) return;
              const curIdx = tracks.findIndex(t => t.id === c.trackId);
              const nextIdx = curIdx + dir;
              if (nextIdx >= 0 && nextIdx < tracks.length && !tracks[nextIdx]?.locked) {
                updateClip(cid, { trackId: tracks[nextIdx].id });
              }
            });
            return true;
          }
        }
        return false;
      }

      // Zoom gestures: +/= and - (works with OR without Ctrl; Shift zooms track height Y!)
      if (key === '=' || key === '+') {
        e.preventDefault();
        if (e.shiftKey && !hasCtrl) {
          const nextY = Math.min(2.5, viewport.zoomY * 1.18);
          eventHandlers.onZoom(viewport.zoomX, nextY);
          showHud(`Track Height: ${Math.round(nextY * 100)}%`);
        } else {
          const nextX = Math.min(4, viewport.zoomX * 1.25);
          eventHandlers.onZoom(nextX, viewport.zoomY);
          showHud(`Zoom: ${Math.round(nextX * 100)}%`);
        }
        return true;
      }

      if (key === '-' || key === '_') {
        e.preventDefault();
        if (e.shiftKey && !hasCtrl) {
          const nextY = Math.max(0.5, viewport.zoomY * 0.85);
          eventHandlers.onZoom(viewport.zoomX, nextY);
          showHud(`Track Height: ${Math.round(nextY * 100)}%`);
        } else {
          const nextX = Math.max(0.25, viewport.zoomX * 0.8);
          eventHandlers.onZoom(nextX, viewport.zoomY);
          showHud(`Zoom: ${Math.round(nextX * 100)}%`);
        }
        return true;
      }

      // Reset Zoom (Ctrl+0) or Fit to View (F / 0)
      if (hasCtrl && key === '0') {
        e.preventDefault();
        eventHandlers.onZoom(1.0, 1.0);
        showHud('Zoom: 100%');
        return true;
      }

      if ((lower === 'f' || key === '0') && !hasCtrl && !e.altKey) {
        e.preventDefault();
        fitToView();
        return true;
      }

      // Mute selected clips (M) or Add Marker at playhead (Shift+M / M when nothing selected)
      if (lower === 'm' && !hasCtrl && !e.altKey) {
        e.preventDefault();
        if (!e.shiftKey && selectedClipIds.length > 0) {
          toggleClipsMute(selectedClipIds);
          showHud('Toggled Clip Mute (M)');
        } else {
          const beat = getLiveBeat();
          const snapped = snapEnabled ? Math.round(beat / snapSize) * snapSize : beat;
          addMarker(snapped, `Marker ${markers.length + 1}`);
          showHud(`Added Marker ${markers.length + 1}`);
        }
        return true;
      }

      // Add Loop Region around selected clip(s) or at playhead - L
      if (lower === 'l' && !hasCtrl && !e.altKey) {
        e.preventDefault();
        if (selectedClipIds.length > 0) {
          const sel = clips.filter(c => selectedClipIds.includes(c.id));
          const minStart = Math.min(...sel.map(c => c.startTime));
          const maxEnd = Math.max(...sel.map(c => c.startTime + c.duration));
          addLoopRegion(minStart, Math.max(minStart + 1, maxEnd), `Loop ${loopRegions.length + 1}`);
          showHud('Loop Set to Selection (L)');
        } else {
          const beat = getLiveBeat();
          const start = snapEnabled ? Math.round(beat / snapSize) * snapSize : beat;
          addLoopRegion(start, start + 16, `Loop ${loopRegions.length + 1}`);
          showHud('Added 4-Bar Loop (L)');
        }
        return true;
      }

      return false;
    };

    const handleKeyUp = (e) => {
      if (e.key.toLowerCase() === 'h') {
        setIsHandPanning(false);
        return true;
      }

      const spring = springToolRef.current;
      if (spring && spring.code === e.code) {
        const heldMs = performance.now() - spring.pressedAt;
        if (spring.acted || heldMs >= 220) {
          setActiveTool(spring.prevTool);
          setSplitPreview(null);
          setSplitStart(null);
          setSplitRange(null);
          showHud(`Back to ${TOOL_LABELS[spring.prevTool]}`);
        }
        springToolRef.current = null;
        return true;
      }
      return false;
    };

    const handleWindowBlur = () => {
      setIsHandPanning(false);
      springToolRef.current = null;
      rightDragRef.current = null;
    };

    ShortcutManager.registerContext('ARRANGEMENT', SHORTCUT_PRIORITY.CONTEXTUAL + 1, {
      onKeyDown: handleKeyDown,
      onKeyUp: handleKeyUp
    });
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      ShortcutManager.unregisterContext('ARRANGEMENT');
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [activeTool, selectedClipIds, clipboard, getLiveBeat, setCursorPosition, cancelDrag, cancelResize, cancelFade, cancelGain, copySelection, cutSelection, paste, duplicateClips, removeClips, toggleClipsMute, makeClipUnique, updateClip, undoArrangement, redoArrangement, setActiveTool, setSnapEnabled, setSnapSize, viewport, eventHandlers, clips, tracks, markers, loopRegions.length, snapEnabled, snapSize, LEFT_OFFSET, constants, deletionMode, setDeletionMode, drawStart, drawGhost, setDrawStart, setDrawGhost, splitStart, splitRange, splitPreview, setSplitStart, setSplitRange, addMarker, addLoopRegion, fitToView, showHud]);

  // ============================================================================
  // EVENT HANDLERS
  // ============================================================================

  const handleTrackUpdate = (trackId, updates) => {
    updateTrack(trackId, updates);
  };

  const handleTrackClick = (trackIndex) => {
    setSelectedTrackIndex(trackIndex);
  };

  const handleTimelineSeek = (beat) => {
    // Live seeking enabled both while playing AND when stopped/paused!
    setCursorPosition(Math.max(0, beat));
  };

  // Context menu handlers
  const handleContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();

    // Suppress context menu if right-drag sweep-delete was performed
    if (rightDragRef.current?.swept) {
      rightDragRef.current = null;
      return;
    }

    // Disable context menu during delete mode (right-click is for deleting)
    if (deletionMode) {
      return;
    }

    // e.currentTarget is .arr-v2-canvas-container (already offset from toolbar/browser/track headers!)
    const canvasRect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - canvasRect.left;
    const localY = e.clientY - canvasRect.top;
    if (localX < 0 || localY < 0) {
      return;
    }

    // Convert directly to world canvas coordinates (zero double-offset!)
    const canvasX = localX + viewport.scrollX;
    const canvasY = localY + viewport.scrollY;
    const { findClipAtPosition } = clipInteraction;
    const clip = findClipAtPosition(canvasX, canvasY);

    if (clip) {
      // Determine which clips to show in menu
      let menuClipIds;

      if (selectedClipIds.includes(clip.id)) {
        // Right-clicking on a selected clip - show menu for all selected clips
        menuClipIds = selectedClipIds;
      } else {
        // Right-clicking on unselected clip - select only this clip
        useArrangementStore.getState().setArrangementSelection([clip.id]);
        menuClipIds = [clip.id];
      }

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        clipIds: menuClipIds
      });
    } else {
      // Right-click on empty space - start deletion mode timer
      setContextMenu(null);

      // Clear any existing timer
      if (deletionTimerRef.current) {
        clearTimeout(deletionTimerRef.current);
      }

      // Start deletion mode after 500ms hold
      deletionTimerRef.current = setTimeout(() => {
        setDeletionMode(true);
        setActiveTool('delete');
        console.log('🗑️ Deletion mode activated - Click clips to delete them');
      }, 500);
    }
  };

  const handleRenameClip = () => {
    if (contextMenu && contextMenu.clipIds.length === 1) {
      useArrangementStore.getState().setArrangementSelection(contextMenu.clipIds);
      setFocusRenameSignal(s => s + 1);
    }
  };

  // Close context menu when clicking outside
  useEffect(() => {
    if (!contextMenu) return;

    const handleClick = () => setContextMenu(null);
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [contextMenu]);

  // ============================================================================
  // RENDER
  // ============================================================================

  // Combined mouse handlers (viewport + clip interaction + pro gestures)
  const handleCombinedMouseDown = (e) => {
    // Close context menu on left click
    if (e.button === 0) {
      setContextMenu(null);
    }

    // Middle-mouse double-click = Fit to View; single drag = 2D Pan
    if (e.button === 1) {
      const now = performance.now();
      if (now - middleClickTimeRef.current < 320) {
        middleClickTimeRef.current = 0;
        e.preventDefault();
        fitToView();
        return;
      }
      middleClickTimeRef.current = now;
      eventHandlers.onMouseDown(e);
      return;
    }

    // Temporary Hand Pan (Hold H + Left-Drag)
    if (e.button === 0 && isHandPanning) {
      eventHandlers.onMouseDown(e, { forcePan: true });
      return;
    }

    // Right-click down: track for FL-style right-drag sweep-erase (>5px movement) while keeping quick right-click context menu!
    if (e.button === 2) {
      rightDragRef.current = { startX: e.clientX, startY: e.clientY, swept: false };
      return;
    }

    // Cancel deletion mode timer if clicking
    if (deletionTimerRef.current) {
      clearTimeout(deletionTimerRef.current);
      deletionTimerRef.current = null;
    }

    // Check explicit Delete tool BEFORE clipInteraction.handleMouseDown so it doesn't start drag/marquee
    if ((deletionMode || activeTool === 'delete') && e.button === 0) {
      const rect = e.currentTarget.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;

      const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
      if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
        const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
        const canvasY = screenY - totalHeaderHeight + viewport.scrollY;
        const { findClipAtPosition } = clipInteraction;
        const clip = findClipAtPosition(canvasX, canvasY);

        if (clip) {
          if (springToolRef.current) springToolRef.current.acted = true;
          removeClips([clip.id]);
          return;
        }
      }
    }

    // Select tool: delegate to clipInteraction + support Double-Click empty lane to stamp active pattern!
    if (e.button === 0 && activeTool !== 'draw' && activeTool !== 'split' && activeTool !== 'delete') {
      const rect = e.currentTarget.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;
      const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;

      if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
        const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
        const canvasY = screenY - totalHeaderHeight + viewport.scrollY;
        const hitClip = clipInteraction.findClipAtPosition(canvasX, canvasY);
        if (!hitClip) {
          const now = performance.now();
          const prev = emptyLaneClickRef.current;
          const isDoubleEmpty = (now - prev.time < 320) && Math.hypot(screenX - prev.x, screenY - prev.y) < 10;
          if (isDoubleEmpty) {
            emptyLaneClickRef.current = { time: 0, x: 0, y: 0 };
            const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
            const track = tracks[trackIndex];
            if (track && !track.locked) {
              let startTime = canvasX / (constants.PIXELS_PER_BEAT * viewport.zoomX);
              if (snapEnabled && !e.shiftKey) {
                startTime = Math.floor(startTime / snapSize) * snapSize;
              }
              startTime = Math.max(0, startTime);
              const arrState = useArrangementStore.getState();
              const targetPatternId = arrState.activePatternId || arrState.patternOrder?.[0] || Object.keys(arrState.patterns || {})[0];
              const targetPattern = targetPatternId ? arrState.patterns?.[targetPatternId] : null;
              if (targetPatternId) {
                const steps = targetPattern?.settings?.length || targetPattern?.length || 64;
                const newId = addPatternClip(track.id, startTime, targetPatternId, steps / 4, 'default-instrument', targetPattern?.name || 'Pattern');
                if (newId) useArrangementStore.getState().setArrangementSelection([newId]);
                showHud(`Inserted ${targetPattern?.name || 'Pattern'}`);
                return;
              }
            }
          } else {
            emptyLaneClickRef.current = { time: now, x: screenX, y: screenY };
          }
        }
      }

      handleMouseDown(e);

      const wasDouble = clipInteraction.wasDoubleClick();
      if (wasDouble) {
        return;
      }
    }

    // If in split mode and clicking
    if (activeTool === 'split' && e.button === 0) {
      const rect = e.currentTarget.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;

      const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
      if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
        const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;

        // Standard Click: Instant single-line razor split (Shift+Click = 2-point range split; Alt bypasses snap)
        if (!e.shiftKey) {
          let splitTime = (splitPreview ? splitPreview.x : canvasX) / (constants.PIXELS_PER_BEAT * viewport.zoomX);
          if (snapEnabled && !e.altKey) {
            splitTime = Math.round(splitTime / snapSize) * snapSize;
          }

          const canvasY = screenY - totalHeaderHeight + viewport.scrollY;
          const clickedClip = clipInteraction.findClipAtPosition(canvasX, canvasY);
          const candidateClips = clickedClip
            ? [clickedClip]
            : (splitPreview?.clips || clips.filter(c => splitTime > c.startTime && splitTime < c.startTime + c.duration));

          let didSplit = false;
          candidateClips.forEach(clip => {
            const tr = tracks.find(t => t.id === clip.trackId);
            if (tr?.locked || clip.locked) return;
            if (splitTime > clip.startTime && splitTime < clip.startTime + clip.duration) {
              splitClip(clip.id, splitTime);
              didSplit = true;
            }
          });

          if (didSplit && springToolRef.current) springToolRef.current.acted = true;
          setSplitPreview(null);
          return;
        // Shift+Click: 2-point Range split (snapped to grid unless Alt held)
        } else {
          const pxPerBeat = constants.PIXELS_PER_BEAT * (isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1);
          const rawBeat = canvasX / pxPerBeat;
          const snappedBeat = snapEnabled && !e.altKey ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;
          const snappedWorldX = Math.max(0, snappedBeat * pxPerBeat);

          if (!splitStart) {
            // First click: Set snapped start point
            setSplitStart({
              x: snappedWorldX,
              screenX: snappedWorldX - viewport.scrollX
            });
            return;
          } else if (splitRange && splitRange.clips.length > 0) {
            // Second click: Execute range split
            // ✅ FIX: Calculate split times from world coordinates (canvasX)
            let startTime = splitRange.startX / (constants.PIXELS_PER_BEAT * viewport.zoomX);
            let endTime = splitRange.endX / (constants.PIXELS_PER_BEAT * viewport.zoomX);

            // ✅ FIX: Ensure endTime > startTime
            if (endTime <= startTime) {
              console.warn('⚠️ Range split: endTime must be greater than startTime');
              setSplitStart(null);
              setSplitRange(null);
              return;
            }

            // ✅ SNAP: Apply snap if enabled
            if (snapEnabled) {
              startTime = Math.round(startTime / snapSize) * snapSize;
              endTime = Math.round(endTime / snapSize) * snapSize;
              // Re-check after snap
              if (endTime <= startTime) {
                console.warn('⚠️ Range split: endTime <= startTime after snap, aborting');
                setSplitStart(null);
                setSplitRange(null);
                return;
              }
            }

            let successCount = 0;
            let failCount = 0;

            // Split each affected clip at both boundaries
            splitRange.clips.forEach(clip => {
              const clipStart = clip.startTime;
              const clipEnd = clip.startTime + clip.duration;

              // ✅ FIX: Collect split points within this clip (strict bounds check)
              const splitPoints = [];
              if (startTime > clipStart && startTime < clipEnd) {
                splitPoints.push(startTime);
              }
              if (endTime > clipStart && endTime < clipEnd && endTime !== startTime) {
                splitPoints.push(endTime);
              }

              // ✅ FIX: Sort split points (ascending)
              splitPoints.sort((a, b) => a - b);

              // ✅ FIX: Execute splits from right to left (to maintain clip IDs)
              // Reverse order prevents clip ID changes affecting subsequent splits
              splitPoints.reverse().forEach(splitTime => {
                const result = splitClip(clip.id, splitTime);
                if (result) {
                  successCount++;
                } else {
                  failCount++;
                  console.warn(`⚠️ Failed to split clip ${clip.id} at ${splitTime.toFixed(2)} beats`);
                }
              });
            });

            if (successCount > 0) {
              console.log(`✂️ Range split: ${successCount} cut${successCount > 1 ? 's' : ''} made between ${startTime.toFixed(2)} and ${endTime.toFixed(2)} beats`);
            }
            if (failCount > 0) {
              console.warn(`⚠️ ${failCount} cut${failCount > 1 ? 's' : ''} could not be made`);
            }

            // Clear range split state
            setSplitStart(null);
            setSplitRange(null);
            return;
          }
        }
      }
    }

    // If in draw mode and clicking on empty space, start drawing
    if (activeTool === 'draw' && e.button === 0) {
      const rect = e.currentTarget.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;

      const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
      if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
        const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
        const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

        // Find which track we're drawing on
        const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
        if (trackIndex >= 0 && trackIndex < tracks.length) {
          const track = tracks[trackIndex];
          if (track.locked) return;

          // Calculate start time snapped cleanly to grid cell (Shift temporarily bypasses snap)
          const pxPerBeat = constants.PIXELS_PER_BEAT * (isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1);
          let startTime = canvasX / pxPerBeat;
          if (snapEnabled && !e.shiftKey) {
            startTime = Math.floor(startTime / snapSize) * snapSize;
          }
          startTime = Math.max(0, startTime);

          // Check if clicking on empty space (no existing clip)
          const { findClipAtPosition } = clipInteraction;
          const existingClip = findClipAtPosition(canvasX, canvasY);

          if (!existingClip) {
            const nextDrawStart = {
              x: startTime * pxPerBeat,
              y: canvasY,
              trackId: track.id,
              trackIndex,
              startTime
            };
            drawStartRef.current = nextDrawStart;
            setDrawStart(nextDrawStart);
            return;
          }
        }
      }
    }

    // Viewport panning for middle mouse button (Select tool already delegated to clipInteraction above)
    eventHandlers.onMouseDown(e);
  };

  const handleCombinedMouseMove = (e) => {
    // FL Studio style right-click + drag sweep-erase gesture (works directly from ANY tool!)
    if ((e.buttons & 2) === 2) {
      const rd = rightDragRef.current;
      if (rd && !rd.swept && Math.hypot(e.clientX - rd.startX, e.clientY - rd.startY) > 5) {
        rd.swept = true;
        setContextMenu(null);
        showHud('Sweep Erase');
      }
      if (rd?.swept || deletionMode) {
        const rect = e.currentTarget.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;

        const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
        if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
          const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
          const canvasY = screenY - totalHeaderHeight + viewport.scrollY;
          const { findClipAtPosition } = clipInteraction;
          const clip = findClipAtPosition(canvasX, canvasY);

          if (clip) {
            const tr = tracks.find(t => t.id === clip.trackId);
            if (!tr?.locked && !clip.locked) {
              removeClips([clip.id]);
            }
          }
        }
      }
    }

    handleMouseMove(e);
    eventHandlers.onMouseMove(e);

    // Split preview logic - snaps directly onto the grid when Snap is ON (Alt temporarily bypasses snap)
    if (activeTool === 'split') {
      const rect = e.currentTarget.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;

      const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;

      // Check if mouse is in valid canvas area
      if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
        const rawCanvasX = screenX - LEFT_OFFSET + viewport.scrollX;
        const pxPerBeat = constants.PIXELS_PER_BEAT * (isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1);
        const rawBeat = rawCanvasX / pxPerBeat;
        const snappedBeat = (snapEnabled && !e.altKey) ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;
        const snappedCanvasX = Math.max(0, snappedBeat * pxPerBeat);
        const snappedScreenX = snappedCanvasX - viewport.scrollX;

        // If we have a split start point, show snapped range preview
        if (splitStart) {
          const startX = Math.min(splitStart.x, snappedCanvasX);
          const endX = Math.max(splitStart.x, snappedCanvasX);

          const affectedClips = clips.filter(clip => {
            const track = tracks.find(t => t.id === clip.trackId);
            if (!track) return false;

            const clipStartX = clip.startTime * pxPerBeat;
            const clipEndX = clipStartX + (clip.duration * pxPerBeat);
            return endX > clipStartX && startX < clipEndX;
          });

          setSplitRange({
            startX,
            endX,
            startScreenX: Math.min(splitStart.screenX, snappedScreenX),
            endScreenX: Math.max(splitStart.screenX, snappedScreenX),
            clips: affectedClips
          });
          setSplitPreview(null);
        } else {
          // Single line snapped preview mode
          const affectedClips = clips.filter(clip => {
            const track = tracks.find(t => t.id === clip.trackId);
            if (!track) return false;

            const clipStartX = clip.startTime * pxPerBeat;
            const clipEndX = clipStartX + (clip.duration * pxPerBeat);
            return snappedCanvasX > clipStartX + 0.5 && snappedCanvasX < clipEndX - 0.5;
          });

          if (affectedClips.length > 0) {
            setSplitPreview({
              x: snappedCanvasX,
              screenX: snappedScreenX,
              clips: affectedClips
            });
          } else {
            setSplitPreview(null);
          }
          setSplitRange(null);
        }
      } else {
        setSplitPreview(null);
        setSplitRange(null);
      }
    } else {
      if (splitPreview) setSplitPreview(null);
      if (splitRange) setSplitRange(null);
      if (splitStart) setSplitStart(null);
    }

    // Draw mode - snapped drag ghost AND snapped hover ghost before clicking!
    if (activeTool === 'draw') {
      const rect = e.currentTarget.getBoundingClientRect();
      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;
      const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;

      if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
        const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
        const canvasY = screenY - totalHeaderHeight + viewport.scrollY;
        const pxPerBeat = constants.PIXELS_PER_BEAT * (isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1);

        if (drawStart) {
          let endTime = canvasX / pxPerBeat;
          if (snapEnabled && !e.shiftKey) {
            endTime = Math.ceil(endTime / snapSize) * snapSize;
          }
          const minStep = snapEnabled && !e.shiftKey ? Math.max(0.25, snapSize) : 0.25;
          if (endTime < drawStart.startTime + minStep) {
            endTime = drawStart.startTime + minStep;
          }

          const duration = endTime - drawStart.startTime;
          setDrawGhost({
            trackId: drawStart.trackId,
            startTime: drawStart.startTime,
            endTime,
            duration,
            x: drawStart.startTime * pxPerBeat,
            y: drawStart.trackIndex * dimensions.trackHeight,
            width: duration * pxPerBeat,
            height: dimensions.trackHeight,
            isHoverPreview: false
          });
        } else {
          // Hover preview: show snapped grid cell where clicking will stamp the active pattern!
          const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
          const track = tracks[trackIndex];
          const existingClip = clipInteraction.findClipAtPosition(canvasX, canvasY);
          if (track && !track.locked && !existingClip) {
            let startTime = canvasX / pxPerBeat;
            if (snapEnabled && !e.shiftKey) {
              startTime = Math.floor(startTime / snapSize) * snapSize;
            }
            startTime = Math.max(0, startTime);
            const arrState = useArrangementStore.getState();
            const activePat = arrState.patterns?.[arrState.activePatternId] || Object.values(arrState.patterns || {})[0];
            const defaultBeats = (activePat?.settings?.length || activePat?.length || 64) / 4;
            setDrawGhost({
              trackId: track.id,
              startTime,
              endTime: startTime + defaultBeats,
              duration: defaultBeats,
              x: startTime * pxPerBeat,
              y: trackIndex * dimensions.trackHeight,
              width: defaultBeats * pxPerBeat,
              height: dimensions.trackHeight,
              isHoverPreview: true
            });
          } else if (drawGhost) {
            setDrawGhost(null);
          }
        }
      } else if (drawGhost) {
        setDrawGhost(null);
      }
    } else if (drawGhost) {
      setDrawGhost(null);
    }
  };

  const handleCombinedMouseUp = (e) => {
    // Exit right-drag sweep erase or delete mode on right-click release
    if (e.button === 2) {
      if (deletionMode) {
        setDeletionMode(false);
      }
      // Keep rightDragRef.swept briefly so the immediately following contextmenu event knows to suppress popup
      if (rightDragRef.current && !rightDragRef.current.swept) {
        rightDragRef.current = null;
      }
      return;
    }

    // Draw mode: drag creates custom length; single click stamps full active pattern (ref ensures 0ms fast clicks never drop!)
    const activeDrawStart = drawStartRef.current || drawStart;
    if (activeTool === 'draw' && activeDrawStart) {
      const arrState = useArrangementStore.getState();
      const targetPatternId = arrState.activePatternId || arrState.patternOrder?.[0] || Object.keys(arrState.patterns || {})[0];
      const targetPattern = targetPatternId ? arrState.patterns?.[targetPatternId] : null;
      const defaultBeats = ((targetPattern?.settings?.length || targetPattern?.length || 64) / 4);
      const duration = (drawGhost && !drawGhost.isHoverPreview && drawGhost.duration >= 0.25)
        ? drawGhost.duration
        : defaultBeats;

      if (targetPatternId && duration >= 0.25) {
        if (springToolRef.current) springToolRef.current.acted = true;
        addPatternClip(
          activeDrawStart.trackId,
          activeDrawStart.startTime,
          targetPatternId,
          duration,
          null,
          targetPattern?.name || 'Pattern Clip'
        );
      }

      drawStartRef.current = null;
      setDrawStart(null);
      setDrawGhost(null);
      return;
    }

    handleMouseUp(e);
    eventHandlers.onMouseUp(e);
  };

  const handleCombinedMouseLeave = (e) => {
    handleMouseLeave(e);
    eventHandlers.onMouseLeave(e);
  };

  // Helper: Get container rectangle for drop calculations
  const getContainerRect = useCallback((event) => {
    const container = event.currentTarget === document ? containerRef.current : event.currentTarget;
    if (!container) return null;
    return container.getBoundingClientRect();
  }, []);

  // Handle pattern drop from pattern browser
  const handlePatternDrop = useCallback((e, patternId) => {
    // Clear preview
    setPatternDragPreview(null);

    // Calculate drop position
    const rect = getContainerRect(e);
    if (!rect) return;

    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;

    // Skip if over toolbar, timeline or left sidebars
    const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
    if (screenX < LEFT_OFFSET || screenY < totalHeaderHeight) {
      return;
    }

    // Convert to canvas coordinates
    const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
    const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

    // Find track (auto-create a new track if dropped below existing tracks!)
    const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
    if (trackIndex < 0) return;

    let track = tracks[trackIndex];
    if (!track) {
      const addTrackFn = useArrangementStore.getState().addArrangementTrack;
      addTrackFn().then((newTrackId) => {
        if (!newTrackId) return;
        const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
        let st = canvasX / (constants.PIXELS_PER_BEAT * zoomX);
        if (snapEnabled) st = Math.round(st / snapSize) * snapSize;
        st = Math.max(0, st);
        const pat = patterns[patternId];
        const steps = pat?.settings?.length || pat?.length || 64;
        addPatternClip(newTrackId, st, patternId, steps / 4, 'default-instrument', pat?.name || `Pattern ${patternId}`);
      });
      return;
    }
    if (track.locked) return;

    // Calculate start time
    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    let startTime = canvasX / (constants.PIXELS_PER_BEAT * zoomX);

    // Snap to grid if enabled
    if (snapEnabled) {
      startTime = Math.round(startTime / snapSize) * snapSize;
    }

    // Get pattern duration from pattern data (default 4 bars = 16 beats if not found)
    // Pattern length is stored in steps (16th notes), convert to beats
    const pattern = patterns[patternId];
    // ✅ FIX: Check settings.length first, then top-level length, then default
    const patternLengthInSteps = pattern?.settings?.length || pattern?.length || 64;
    const duration = patternLengthInSteps / 4; // Convert steps to beats (1 beat = 4 steps)

    // Add pattern clip
    addPatternClip(
      track.id,
      startTime,
      patternId,
      duration,
      'default-instrument',
      patterns[patternId]?.name || `Pattern ${patternId}`
    );

    console.log(`🎹 Added pattern "${patterns[patternId]?.name}" at ${startTime.toFixed(2)} beats on track ${track.name}`);
  }, [viewport, tracks, dimensions.trackHeight, snapEnabled, snapSize, addPatternClip, patterns, getContainerRect, constants]);

  // Handle project audio drop (from Audio tab - frozen patterns, stems, etc.)
  const handleProjectAudioDrop = useCallback((e, audioAssetId) => {
    // Calculate drop position
    const rect = getContainerRect(e);
    if (!rect) return;

    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;

    // Skip if over toolbar, timeline or left sidebars
    const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
    if (screenX < LEFT_OFFSET || screenY < totalHeaderHeight) {
      return;
    }

    // Convert to canvas coordinates
    const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
    const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

    // Find track (auto-create a new track if dropped below existing tracks!)
    const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
    if (trackIndex < 0) return;

    let track = tracks[trackIndex];
    if (!track) {
      const audioSamples = useProjectAudioStore.getState().samples;
      const sample = audioSamples.find(s => s.assetId === audioAssetId);
      if (!sample) {
        console.error(`❌ Audio sample not found: ${audioAssetId}`);
        return;
      }
      const addTrackFn = useArrangementStore.getState().addArrangementTrack;
      addTrackFn().then((newTrackId) => {
        if (!newTrackId) return;
        const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
        let st = canvasX / (constants.PIXELS_PER_BEAT * zoomX);
        if (snapEnabled) st = Math.round(st / snapSize) * snapSize;
        st = Math.max(0, st);
        const addAudioClip = useArrangementStore.getState().addArrangementAudioClip;
        addAudioClip(newTrackId, st, audioAssetId, sample.durationBeats || 16, sample.name || 'Audio Clip');
      });
      return;
    }
    if (track.locked) return;

    // Calculate start time
    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    let startTime = canvasX / (constants.PIXELS_PER_BEAT * zoomX);

    // Snap to grid if enabled
    if (snapEnabled) {
      startTime = Math.round(startTime / snapSize) * snapSize;
    }

    // Get sample info from ProjectAudioStore
    const audioSamples = useProjectAudioStore.getState().samples;
    const sample = audioSamples.find(s => s.assetId === audioAssetId);

    if (!sample) {
      console.error(`❌ Audio sample not found: ${audioAssetId}`);
      return;
    }

    // Use pre-calculated duration from sample metadata
    const duration = sample.durationBeats || 16; // Default 4 bars if not available
    const name = sample.name || 'Audio Clip';

    // Add audio clip
    const addAudioClip = useArrangementStore.getState().addArrangementAudioClip;
    addAudioClip(track.id, startTime, audioAssetId, duration, name);

    console.log(`🔊 Added audio clip "${name}" at ${startTime.toFixed(2)} beats on track ${track.name} (${duration.toFixed(2)} beats)`);
  }, [viewport, tracks, dimensions.trackHeight, snapEnabled, snapSize, getContainerRect, constants]);

  // Handle audio file and pattern drop
  const handleDrop = useCallback(async (e) => {
    e.preventDefault();
    e.stopPropagation(); // Prevent event from bubbling to parent panels
    setIsDragOver(false); // Clear drag overlay
    console.log('🎯 ArrangementPanel handleDrop called');

    try {
      // Check for pattern drop first
      const patternId = e.dataTransfer.getData('application/x-dawg-pattern');
      if (patternId) {
        console.log('✅ Pattern drop detected:', patternId);
        handlePatternDrop(e, patternId);
        return;
      }

      // Check for project audio drop (from Audio tab)
      const audioAssetId = e.dataTransfer.getData('application/x-dawg-audio');
      if (audioAssetId) {
        handleProjectAudioDrop(e, audioAssetId);
        return;
      }

      // Handle generic file node drop (e.g., from FileBrowser)
      const fileNodeData = e.dataTransfer.getData('application/x-dawg-file-node');
      if (fileNodeData) {
        const fileNode = JSON.parse(fileNodeData);

        if (!fileNode.url && !fileNode.assetId) {
          console.warn('❌ Dropped file has no URL or Asset ID');
          return;
        }

        // Calculate drop position
        const rect = getContainerRect(e);
        if (!rect) return;

        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;

        // Skip if over toolbar, timeline or left sidebars
        const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
        if (screenX < LEFT_OFFSET || screenY < totalHeaderHeight) {
          return;
        }

        // Convert to canvas coordinates
        const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
        const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

        // Convert X to Beats
        const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
        const positionInBeats = Math.max(0, canvasX / (constants.PIXELS_PER_BEAT * zoomX));

        // Quantize to snap size if enabled
        const snapEnabledState = useArrangementStore.getState().snapEnabled;
        const snapSizeState = useArrangementStore.getState().snapSize;
        const startTime = snapEnabledState
          ? Math.round(positionInBeats / snapSizeState) * snapSizeState
          : positionInBeats;

        // Convert Y to Track Index
        const trackIndex = Math.floor(canvasY / dimensions.trackHeight);

        // Get target track or create new
        const currentTracks = useArrangementStore.getState().arrangementTracks;
        let targetTrackId;

        if (trackIndex < currentTracks.length && trackIndex >= 0) {
          targetTrackId = currentTracks[trackIndex].id;
        } else {
          // Create new track(s) if dropped below
          // Automatically expand tracks
          const newTrackId = await useArrangementStore.getState().addArrangementTrack(`Audio Track ${currentTracks.length + 1}`);
          targetTrackId = newTrackId;
        }

        // Load Asset
        const assetManager = audioAssetManager;

        console.log(`Loading ${fileNode.name}...`);

        try {
          const buffer = await assetManager.loadAsset(fileNode.url, {
            name: fileNode.name,
            source: 'drag-drop'
          });

          if (buffer) {
            // Use centralized duration calculation
            const assetId = assetManager.generateAssetId(fileNode.url);
            const asset = assetManager.assets.get(assetId);
            const currentBPM = usePlaybackStore.getState().bpm || 120;
            const duration = getAudioClipDurationBeats(buffer, asset?.metadata, currentBPM);

            // Add to ProjectAudioStore when first used in project
            const projectAudioStore = useProjectAudioStore.getState();
            const existingSample = projectAudioStore.samples.find(s => s.assetId === assetId);

            if (!existingSample) {
              projectAudioStore.addSample({
                id: assetId,
                name: fileNode.name,
                assetId: assetId,
                url: fileNode.url,
                durationBeats: duration,
                durationSeconds: buffer.duration,
                type: 'used-in-project', // Mark as actively used in project
                createdAt: Date.now(),
                metadata: {
                  url: fileNode.url,
                  source: 'drag-drop',
                  bpm: currentBPM
                }
              });
              console.log(`📦 Added to project audio library: ${fileNode.name}`);
            }

            // Add Clip
            useArrangementStore.getState().addArrangementAudioClip(
              targetTrackId,
              startTime,
              assetId, // Ensure ID consistency
              duration,
              fileNode.name
            );
            console.log(`✅ Imported ${fileNode.name}`);
          }
        } catch (err) {
          console.error('Failed to load dropped audio:', err);
          console.error(`❌ Failed to load audio: ${err.message}`);
        }
        return;
      }

      // Otherwise, handle audio file drop (from FileBrowser, legacy text/plain)
      const data = e.dataTransfer.getData('text/plain');
      if (!data) return;

      const fileData = JSON.parse(data);
      const { name, url } = fileData;

      // Calculate drop position
      const rect = getContainerRect(e);
      if (!rect) return;

      const screenX = e.clientX - rect.left;
      const screenY = e.clientY - rect.top;

      // Skip if over toolbar, timeline or left sidebars
      const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;
      if (screenX < LEFT_OFFSET || screenY < totalHeaderHeight) {
        return;
      }

      // Convert to canvas coordinates
      const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
      const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

      // Find track
      const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
      if (trackIndex < 0 || trackIndex >= tracks.length) return;

      const track = tracks[trackIndex];
      if (!track) return;

      // Calculate start time
      const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
      let startTime = canvasX / (constants.PIXELS_PER_BEAT * zoomX);

      // Snap to grid if enabled
      if (snapEnabled) {
        startTime = Math.round(startTime / snapSize) * snapSize;
      }

      // Load audio buffer to get duration
      audioAssetManager.loadAsset(url, { name, source: 'file-browser' }).then((buffer) => {
        // Generate asset ID for storage
        const assetId = audioAssetManager.generateAssetId(url);

        // ✅ Use centralized duration calculation
        const asset = audioAssetManager.assets.get(assetId);
        const currentBPM = usePlaybackStore.getState().bpm || 120;
        const duration = getAudioClipDurationBeats(buffer, asset?.metadata, currentBPM);

        // ✅ NEW: Add to ProjectAudioStore when first used in project
        // This tracks which audio files are actually part of this project
        const projectAudioStore = useProjectAudioStore.getState();
        const existingSample = projectAudioStore.samples.find(s => s.assetId === assetId);

        if (!existingSample) {
          projectAudioStore.addSample({
            id: assetId,
            name: name,
            assetId: assetId,
            url,
            durationBeats: duration,
            durationSeconds: buffer.duration,
            type: 'used-in-project', // Mark as actively used in project
            createdAt: Date.now(),
            metadata: {
              url: url,
              source: 'file-browser',
              bpm: currentBPM
            }
          });
          console.log(`📦 Added to project audio library: ${name}`);
        }

        // Add audio clip
        const addAudioClip = useArrangementStore.getState().addArrangementAudioClip;
        addAudioClip(track.id, startTime, assetId, duration, name);

        console.log(`✅ Added audio clip: ${name} at ${startTime} beats on track ${track.name} (${duration.toFixed(2)} beats)`);
      }).catch(err => {
        console.error('Failed to load audio:', err);
      });

    } catch (err) {
      console.error('Failed to handle drop:', err);
    }
  }, [handlePatternDrop, handleProjectAudioDrop, viewport, tracks, dimensions.trackHeight, snapEnabled, snapSize, getContainerRect, constants]);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation(); // Prevent event from bubbling to parent panels
    e.dataTransfer.dropEffect = 'copy';

    // Check if dragging a pattern or audio or generic file node
    const types = e.dataTransfer.types;
    const isDraggingPattern = types.includes('application/x-dawg-pattern');
    const isDraggingAudio = types.includes('application/x-dawg-audio');
    const isDraggingFileNode = types.includes('application/x-dawg-file-node');
    const isDraggingLegacyAudioFile = types.includes('text/plain'); // For legacy FileBrowser drops

    if (!isDraggingPattern && !isDraggingAudio && !isDraggingFileNode && !isDraggingLegacyAudioFile) {
      setPatternDragPreview(null);
      setIsDragOver(false);
      return;
    }

    // Set general drag over state for visual feedback
    setIsDragOver(true);

    // Only show pattern preview for patterns (audio doesn't need preview)
    if (!isDraggingPattern) {
      setPatternDragPreview(null);
      return;
    }

    // Calculate drag position for pattern preview
    const rect = getContainerRect(e);
    if (!rect) return;

    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;

    const totalHeaderHeight = TOOLBAR_HEIGHT + constants.TIMELINE_HEIGHT;

    // Only show preview if over valid canvas area
    if (screenX >= LEFT_OFFSET && screenY >= totalHeaderHeight) {
      const canvasX = screenX - LEFT_OFFSET + viewport.scrollX;
      const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

      // Find track
      const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
      if (trackIndex >= 0 && trackIndex < tracks.length) {
        const track = tracks[trackIndex];

        // Calculate start time
        const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
        let startTime = canvasX / (constants.PIXELS_PER_BEAT * zoomX);

        // Snap to grid if enabled
        if (snapEnabled) {
          startTime = Math.round(startTime / snapSize) * snapSize;
        }

        // Read real dragging metadata (dataTransfer.getData is empty during browser dragover)
        const dragMeta = typeof window !== 'undefined' ? window.__dawgDraggingClip : null;
        const pattern = dragMeta?.patternId ? patterns[dragMeta.patternId] : null;
        const patternLengthInSteps = pattern?.settings?.length || pattern?.length || 64;
        const duration = dragMeta?.durationBeats || (patternLengthInSteps / 4);
        const previewLabel = dragMeta?.name || pattern?.name || 'Clip';

        // Calculate preview dimensions in world space
        const worldX = startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
        const worldY = trackIndex * dimensions.trackHeight;
        const width = duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
        const height = dimensions.trackHeight;

        setPatternDragPreview({
          patternId: previewLabel,
          trackId: track.id,
          startTime,
          x: worldX,
          y: worldY,
          width,
          height
        });
      } else {
        setPatternDragPreview(null);
      }
    } else {
      setPatternDragPreview(null);
    }
  }, [viewport, tracks, dimensions.trackHeight, snapEnabled, snapSize, patterns, getContainerRect, constants]);

  const handleDragLeave = useCallback((e) => {
    // Clear preview when leaving the drop zone
    setPatternDragPreview(null);
    // Only clear isDragOver if leaving the container entirely
    if (!containerRef.current?.contains(e.relatedTarget)) {
      setIsDragOver(false);
    }
  }, []);

  // Unified non-passive wheel listener (delegates all scroll + Ctrl/Shift zoom cleanly to useArrangementCanvas)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const wheelHandler = (e) => {
      // Allow PatternBrowser list to scroll vertically when hovering over it
      if (e.target?.closest?.('.pattern-browser-list')) {
        return;
      }
      eventHandlers.onWheel(e);
    };

    container.addEventListener('wheel', wheelHandler, { passive: false });
    return () => {
      container.removeEventListener('wheel', wheelHandler);
    };
  }, [eventHandlers]);

  // Global drag & drop handlers to catch pattern/audio drops anywhere on the page
  // This ensures drops work even when dragging over other elements (toolbars, etc.)
  useEffect(() => {
    const globalDragOver = (e) => {
      const types = e.dataTransfer?.types;
      if (!types) return;

      const isDraggingPattern = types.includes('application/x-dawg-pattern');
      const isDraggingAudio = types.includes('application/x-dawg-audio');
      const isDraggingFileNode = types.includes('application/x-dawg-file-node');
      const isDraggingLegacyAudioFile = types.includes('text/plain');

      if (!isDraggingPattern && !isDraggingAudio && !isDraggingFileNode && !isDraggingLegacyAudioFile) return;

      // Only handle if NOT already inside our container (avoid duplicate handling)
      const container = containerRef.current;
      if (container && !container.contains(e.target)) {
        handleDragOver(e);
      }
    };

    const globalDrop = (e) => {
      const types = e.dataTransfer?.types;
      if (!types) return;

      const isDraggingPattern = types.includes('application/x-dawg-pattern');
      const isDraggingAudio = types.includes('application/x-dawg-audio');
      const isDraggingFileNode = types.includes('application/x-dawg-file-node');
      const isDraggingLegacyAudioFile = types.includes('text/plain');

      if (!isDraggingPattern && !isDraggingAudio && !isDraggingFileNode && !isDraggingLegacyAudioFile) return;

      // Only handle if NOT already inside our container (avoid duplicate handling)
      const container = containerRef.current;
      if (container && !container.contains(e.target)) {
        handleDrop(e);
      }
    };

    document.addEventListener('dragover', globalDragOver);
    document.addEventListener('drop', globalDrop);

    return () => {
      document.removeEventListener('dragover', globalDragOver);
      document.removeEventListener('drop', globalDrop);
    };
  }, [handleDragOver, handleDrop]);

  return (
    <div
      ref={containerRef}
      className="arr-v2-container"
      onMouseDown={handleCombinedMouseDown}
      onMouseMove={handleCombinedMouseMove}
      onMouseUp={handleCombinedMouseUp}
      onMouseLeave={handleCombinedMouseLeave}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      {/* Toolbar */}
      <ArrangementToolbar
        activeTool={activeTool}
        onToolChange={setActiveTool}
        snapEnabled={snapEnabled}
        snapSize={snapSize}
        onSnapToggle={() => setSnapEnabled(!snapEnabled)}
        onSnapSizeChange={setSnapSize}
        zoomX={viewport.zoomX}
        zoomY={viewport.zoomY}
        onZoomChange={(zoomX, zoomY) => {
          eventHandlers.onZoom(zoomX, zoomY);
        }}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undoArrangement}
        onRedo={redoArrangement}
        browserOpen={browserOpen}
        onToggleBrowser={() => setBrowserOpen(prev => !prev)}
        onQuickAddMarker={() => {
          const beat = getLiveBeat();
          const snapped = snapEnabled ? Math.round(beat / snapSize) * snapSize : beat;
          addMarker(snapped, `Marker ${markers.length + 1}`);
        }}
        onQuickAddLoop={() => {
          const beat = getLiveBeat();
          const start = snapEnabled ? Math.round(beat / snapSize) * snapSize : beat;
          addLoopRegion(start, start + 16, `Loop ${loopRegions.length + 1}`);
        }}
        onFitToView={fitToView}
      />

      {/* Studio Top-Left Corner Header (aligns flush with Minimap + Timeline Ruler) */}
      <div
        className="arr-v2-corner-header"
        style={{
          width: `${LEFT_OFFSET}px`,
          height: `${MINIMAP_HEIGHT + constants.TIMELINE_HEIGHT}px`
        }}
      >
        {browserOpen && (
          <div className="arr-v2-corner-browser" style={{ width: `${PATTERN_BROWSER_WIDTH}px` }}>
            <span className="arr-v2-corner-title">CLIP BROWSER</span>
            <span className="arr-v2-corner-sub">Drag or double-click</span>
          </div>
        )}
        <div className="arr-v2-corner-tracks" style={{ width: `${TRACK_HEADER_W}px` }}>
          <div className="arr-v2-corner-tracks-info">
            <span className="arr-v2-corner-title">TRACKS</span>
            <span className="arr-v2-corner-count">{tracks.length}</span>
          </div>
          <button
            className="arr-v2-corner-add-btn"
            onClick={() => useArrangementStore.getState().addArrangementTrack()}
            title="Add New Track"
          >
            + Track
          </button>
        </div>
      </div>

      {/* Song Overview Minimap (Ableton / FL Playlist style) */}
      <div
        className="arr-v2-minimap-row"
        style={{ marginLeft: `${LEFT_OFFSET}px` }}
      >
        <ArrangementMinimap
          tracks={tracks}
          clips={clips}
          markers={markers}
          loopRegions={loopRegions}
          viewport={viewport}
          canvasWidth={Math.max(200, viewport.width - LEFT_OFFSET)}
          pixelsPerBeat={constants.PIXELS_PER_BEAT}
          onScrollX={(nextScrollX) => {
            eventHandlers.updateViewport?.({ scrollX: nextScrollX });
          }}
        />
      </div>

      {/* Timeline Ruler (top overlay) */}
      <div
        className="arr-v2-timeline-container"
        style={{
          height: `${constants.TIMELINE_HEIGHT}px`,
          marginLeft: `${LEFT_OFFSET}px`
        }}
      >
        <TimelineRuler
          viewport={viewport}
          isPlaying={isPlaying}
          onSeek={handleTimelineSeek}
          height={constants.TIMELINE_HEIGHT}
          markers={markers}
          loopRegions={loopRegions}
          onAddMarker={(time) => {
            addMarker(time, `Marker ${markers.length + 1}`);
          }}
          onUpdateMarker={updateMarker}
          onRemoveMarker={removeMarker}
          onAddLoopRegion={(startTime, endTime) => {
            addLoopRegion(startTime, endTime, `Loop ${loopRegions.length + 1}`);
          }}
          onUpdateLoopRegion={updateLoopRegion}
          onRemoveLoopRegion={removeLoopRegion}
          snapEnabled={snapEnabled}
          snapSize={snapSize}
        />
        {/* 60fps GPU-composited ruler playhead cap (pixel-locked to canvas needle) */}
        <div
          ref={rulerPlayheadRef}
          className="arr-v2-ruler-playhead"
          data-playing={isPlaying ? 'true' : 'false'}
          style={{ display: 'none' }}
        />
      </div>

      {/* Main content area */}
      <div className="arr-v2-main-content">
        {/* Collapsible Pattern & Audio Browser (left sidebar) */}
        {browserOpen && (
          <PatternBrowser
            onQuickInsertPattern={(patternId) => {
              const targetTrack = tracks[selectedTrackIndex ?? 0] || tracks[0];
              if (!targetTrack || targetTrack.locked) return;
              const beat = getLiveBeat();
              const startTime = snapEnabled ? Math.round(beat / snapSize) * snapSize : beat;
              const p = patterns[patternId];
              const steps = p?.settings?.length || p?.length || 64;
              addPatternClip(targetTrack.id, startTime, patternId, steps / 4, 'default-instrument', p?.name || patternId);
            }}
          />
        )}

        {/* Track Headers (left overlay) */}
        <div
          className="arr-v2-track-headers"
          style={{
            width: `${constants.TRACK_HEADER_WIDTH}px`,
            transform: `translateY(${-viewport.scrollY}px)`
          }}
        >
          {tracks.map((track, index) => (
            <React.Fragment key={track.id}>
              <TrackHeader
                track={track}
                index={index}
                height={dimensions.trackHeight}
                onUpdate={(updates) => handleTrackUpdate(track.id, updates)}
                onDoubleClick={() => handleTrackClick(index)}
                onDelete={() => removeTrack(track.id)}
                onDuplicate={() => duplicateTrack(track.id)}
                onReorder={(fromIdx, toIdx) => reorderTracks(fromIdx, toIdx)}
                canDelete={tracks.length > 1}
                isSelected={selectedTrackIndex === index}
                showAutomation={automationExpandedTracks.has(track.id)}
                onToggleAutomation={() => {
                  setAutomationExpandedTracks(prev => {
                    const newSet = new Set(prev);
                    if (newSet.has(track.id)) {
                      newSet.delete(track.id);
                    } else {
                      newSet.add(track.id);
                    }
                    return newSet;
                  });
                }}
              />
              {automationExpandedTracks.has(track.id) && (
                <AutomationLanes
                  trackId={track.id}
                  trackIndex={index}
                  viewport={viewport}
                  dimensions={dimensions}
                  snapValue={snapSize}
                  activeTool={activeTool}
                  onScroll={(deltaX, deltaY) => {
                    if (typeof eventHandlers.onScroll === 'function') {
                      eventHandlers.onScroll(deltaX, deltaY);
                    } else if (typeof eventHandlers.onWheel === 'function') {
                      eventHandlers.onWheel({ deltaX, deltaY, preventDefault: () => {}, stopPropagation: () => {} });
                    }
                  }}
                />
              )}
            </React.Fragment>
          ))}

          {/* Add Track Button */}
          <Button
            onClick={() => {
              const addTrack = useArrangementStore.getState().addArrangementTrack;
              addTrack();
            }}
            variant="default"
            size="sm"
            className="arr-v2-add-track-btn"
            title="Add new track"
          >
            <span className="arr-v2-add-track-icon">+</span>
            <span className="arr-v2-add-track-label">Add Track</span>
          </Button>
        </div>

        {/* Canvas layers */}
        <div
          ref={canvasContainerRef}
          className="arr-v2-canvas-container"
          style={{
            cursor:
              isHandPanning ? 'grab' :
                deletionMode ? 'not-allowed' :
                  activeTool === 'split' ? 'col-resize' :
                    activeTool === 'draw' ? 'crosshair' :
                      hoveredHandle?.handle === 'fadeIn' || hoveredHandle?.handle === 'fadeOut' ? 'nw-resize' :
                        hoveredHandle?.handle === 'gain' ? 'ns-resize' :
                          hoveredHandle ? 'ew-resize' :
                            dragGhosts ? 'grabbing' :
                              resizeGhosts ? 'ew-resize' :
                                fadeGhosts ? 'nw-resize' :
                                  gainGhosts ? 'ns-resize' :
                                    'default'
          }}
          onContextMenu={handleContextMenu}
        >
          <canvas ref={gridCanvasRef} className="arr-v2-canvas arr-v2-canvas-grid" />
          <canvas ref={clipsCanvasRef} className="arr-v2-canvas arr-v2-canvas-clips" />
          <canvas ref={handlesCanvasRef} className="arr-v2-canvas arr-v2-canvas-handles" />

          {/* 60fps GPU-composited playhead needle */}
          <div
            ref={playheadRef}
            className="arr-v2-playhead"
            data-playing={isPlaying ? 'true' : 'false'}
            style={{ display: 'none' }}
          />

          {/* Non-intrusive Gesture / Shortcut HUD Pill */}
          {gestureHud && (
            <div className="arr-v2-gesture-hud" role="status" aria-live="polite">
              {gestureHud}
            </div>
          )}
        </div>
      </div>

      {/* Docked Bottom Clip Inspector & Status Bar */}
      <ClipInspectorBar
        selectedClips={clips.filter(c => selectedClipIds.includes(c.id))}
        trackCount={tracks.length}
        totalClips={clips.length}
        songLengthBars={Math.max(4, Math.ceil(clips.reduce((max, c) => Math.max(max, (c.startTime || 0) + (c.duration || 0)), 16) / 4))}
        activeTool={activeTool}
        focusRenameSignal={focusRenameSignal}
        onUpdateClip={(clipId, updates) => updateClip(clipId, updates)}
        onToggleMute={(ids) => toggleClipsMute(ids)}
        onDuplicate={() => {
          const newIds = duplicateClips(selectedClipIds);
          useArrangementStore.getState().setArrangementSelection(newIds);
        }}
        onDelete={() => removeClips(selectedClipIds)}
        onMakeUnique={(clipId) => {
          const newPatId = makeClipUnique(clipId);
          const newName = newPatId ? useArrangementStore.getState().patterns?.[newPatId]?.name : null;
          showHud(newName ? `Unique: ${newName}` : 'Made Unique');
        }}
        onOpenEditor={(clip) => handleClipDoubleClick(clip)}
        onColorChange={(color) => {
          selectedClipIds.forEach(clipId => updateClip(clipId, { color }));
        }}
      />

      {/* Context Menu */}
      {contextMenu && (() => {
        const menuClips = clips.filter(c => contextMenu.clipIds.includes(c.id));
        const firstClip = menuClips[0];
        return (
          <ClipContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            clipIds={contextMenu.clipIds}
            isPatternClip={firstClip?.type === 'pattern'}
            isMuted={menuClips.some(c => c.muted)}
            hasClipboard={clipboard && clipboard.length > 0}
            onCopy={copySelection}
            onCut={cutSelection}
            onPaste={() => paste(getLiveBeat())}
            onDelete={() => removeClips(contextMenu.clipIds)}
            onDuplicate={() => {
              const newClipIds = duplicateClips(contextMenu.clipIds);
              useArrangementStore.getState().setArrangementSelection(newClipIds);
            }}
            onToggleMute={() => toggleClipsMute(contextMenu.clipIds)}
            onMakeUnique={firstClip?.type === 'pattern' ? () => {
              const newPatId = makeClipUnique(firstClip.id);
              const newName = newPatId ? useArrangementStore.getState().patterns?.[newPatId]?.name : null;
              showHud(newName ? `Unique: ${newName}` : 'Made Unique');
            } : null}
            onOpenEditor={firstClip ? () => handleClipDoubleClick(firstClip) : null}
            onRename={handleRenameClip}
            onColorChange={(color) => {
              contextMenu.clipIds.forEach(clipId => {
                updateClip(clipId, { color });
              });
            }}
            onClose={() => setContextMenu(null)}
          />
        );
      })()}
    </div>
  );
}

export default ArrangementPanelV2;
