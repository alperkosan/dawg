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
import { useArrangementCanvas, useClipInteraction, MIN_ZOOM_X } from './hooks';
// ✅ PHASE 1: Store Consolidation - Use unified store
import { useArrangementStore } from '@/store/useArrangementStore';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import EventBus from '@/lib/core/EventBus';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';

import { AudioContextService } from '@/lib/services/AudioContextService'; // ✅ For audio engine sync
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
// ✅ PHASE 2: Design Consistency - Using component library
import { Button } from '@/components/controls/base/Button';
import { drawGrid, renderAudioClip, renderPatternClip } from './renderers';
import { firstFreeStart, instrumentsInClip } from './clipPlacement';
import { TimelineRuler } from './components/TimelineRuler';
import { TrackHeader } from './components/TrackHeader';
import { ClipContextMenu } from './components/ClipContextMenu';
import { ArrangementToolbar } from './components/ArrangementToolbar';
import { ArrangementMinimap } from './components/ArrangementMinimap';
import { ClipInspectorBar } from './components/ClipInspectorBar';
import { PatternBrowser } from './components/PatternBrowser';
import { AutomationLanes } from './components/AutomationLanes';
import { ConsolidateModal } from './components/ConsolidateModal';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager.js';
import { consolidationService } from '@/lib/audio/ConsolidationService';
import { uiUpdateManager, UPDATE_PRIORITIES, UPDATE_FREQUENCIES } from '@/lib/core/UIUpdateManager';
import { getAudioClipDurationBeats } from '@/lib/utils/audioDuration';
import { StyleCache } from '@/lib/rendering/StyleCache';
import { CURSORS } from '@/lib/ui/cursorSystem';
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
  const fxCanvasRef = useRef(null);
  // ✅ 60fps GPU-composited playhead refs (canvas needle + top ruler cap, zero React re-renders)
  const playheadRef = useRef(null);
  const rulerPlayheadRef = useRef(null);
  // ✅ 60fps GPU-composited ghost transport preview refs (hover/scrub on ruler)
  const ghostPlayheadRef = useRef(null);
  const rulerGhostPlayheadRef = useRef(null);
  const rulerGhostBadgeRef = useRef(null);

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
  const asOneUndoStep = useArrangementStore(state => state.asOneUndoStep);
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
      const jump = () => transportController.jumpToStep(positionInSteps, { updateUI: true });
      // The playhead set here belongs to the song
      const { isPlaying: playing, matchModeToWindow } = usePlaybackStore.getState();
      if (playing) jump();
      else matchModeToWindow().then(jump);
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
  // Trigger clips canvas redraw whenever an async audio asset finishes hydrating (IndexedDB/URL/rehydrate)
  const [audioAssetVersion, setAudioAssetVersion] = useState(0);

  // Live refs for the 60fps RAF loop so scroll/zoom/state changes never tear down or restart RAF
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const dimensionsRef = useRef(dimensions);
  dimensionsRef.current = dimensions;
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
          usePanelsStore.getState().openPanel('sample-editor');

          setSampleEditorOpen(true);
        } else {
          console.warn('⚠️ Audio buffer not found for assetId:', clip.assetId);
        }
      }
    } else if (clip.type === 'pattern' && clip.patternId) {
      // Double-clicking a pattern clip switches to that pattern & opens Piano Roll (FL/Ableton workflow)
      setActivePatternId(clip.patternId);
      // on an instrument that plays in this clip; the one already open stays if it does
      const panels = usePanelsStore.getState();
      const { instruments } = useInstrumentsStore.getState();
      const playing = instrumentsInClip(clip, useArrangementStore.getState().patterns[clip.patternId])
        .filter(id => instruments.some(i => i.id === id));
      const shown = playing.includes(panels.pianoRollInstrumentId) ? panels.pianoRollInstrumentId : playing[0];
      if (shown) panels.openPianoRollForInstrument(instruments.find(i => i.id === shown));
      else panels.openPanel('piano-roll');
    }
  }, [setActivePatternId]);

  // Clip interaction (pass containerRef for window-tracked continuous drag/resize/fade/gain/lasso!)
  const clipInteraction = useClipInteraction(
    viewport,
    tracks,
    clips,
    constants,
    dimensions,
    TOOLBAR_HEIGHT,
    LEFT_OFFSET,
    handleClipDoubleClick,
    containerRef
  );
  const {
    marqueeBox,
    hoveredClipId,
    hoveredHandle,
    dragGhosts,
    resizeGhosts,
    fadeGhosts,
    gainGhosts,
    activeInteractionMode,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleMouseLeave,
    cancelDrag,
    cancelResize,
    cancelFade,
    cancelGain,
    cancelMarquee
  } = clipInteraction;

  // Local state
  const [selectedTrackIndex, setSelectedTrackIndex] = useState(null);
  const [contextMenu, setContextMenu] = useState(null); // { x, y, clipIds }
  const [activeTool, setActiveTool] = useState('select'); // 'select' | 'delete' | 'split' | 'draw'
  const [deletionMode, setDeletionMode] = useState(false); // Strictly true ONLY while right-drag sweep-erase is actively held
  const [isHandPanning, setIsHandPanning] = useState(false);
  const [gestureHud, setGestureHud] = useState(null); // Brief non-intrusive HUD pill on shortcut/gesture
  const hudTimerRef = useRef(null);
  const springToolRef = useRef(null); // { code, prevTool, pressedAt, acted }
  const rightDragRef = useRef(null); // { startX, startY, startLocalX, startLocalY, prevLocalX, prevLocalY, swept, erasedIds }
  const suppressContextMenuUntilRef = useRef(0);
  const rightDragWindowCleanupRef = useRef(null);
  const vanishingClipsRef = useRef([]); // Smooth 60fps clip/pattern vanish animation queue
  const sweepTrailRef = useRef([]); // Crisp crimson right-drag sweep-erase cursor trail
  const fxRafRef = useRef(null);
  const emptyLaneClickRef = useRef({ time: 0, x: 0, y: 0 });
  const middleClickTimeRef = useRef(0);
  const [splitPreview, setSplitPreview] = useState(null); // { x, y, clips } - preview line position and affected clips
  const [splitStart, setSplitStart] = useState(null); // { x, screenX } - first point when shift+click
  const [splitRange, setSplitRange] = useState(null); // { startX, endX, clips } - range between two points
  const [drawGhost, setDrawGhost] = useState(null); // { trackId, startTime, endTime, x, y, width, height } - preview of clip being drawn
  const [drawStart, setDrawStart] = useState(null); // { x, y, trackId, startTime } - where drawing started
  const drawStartRef = useRef(null);

  const showHud = useCallback((label, durationMs = 1150) => {
    setGestureHud(label);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => {
      setGestureHud(null);
      hudTimerRef.current = null;
    }, durationMs);
  }, []);

  // ============================================================================
  // 60FPS CLIP VANISH DISSOLVE & RIGHT-DRAG SWEEP TRAIL FX ENGINE (0% idle CPU)
  // ============================================================================

  const startFxAnimation = useCallback(() => {
    if (fxRafRef.current !== null) return;

    const parseRgbString = (triplet, fallback) => {
      if (!triplet || typeof triplet !== 'string') return fallback;
      const parts = triplet.split(',').map(v => parseInt(v.trim(), 10));
      return (parts.length >= 3 && parts.every(n => !Number.isNaN(n)))
        ? [parts[0], parts[1], parts[2]]
        : fallback;
    };

    const traceFxRect = (ctx, x, y, w, h, r = 7) => {
      const radius = Math.max(0, Math.min(r, w * 0.45, h * 0.45));
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, w, h, radius);
      } else {
        ctx.rect(x, y, w, h);
      }
    };

    const tick = (now) => {
      const canvas = fxCanvasRef.current;
      const ctx = canvas ? setupCanvas(canvas) : null;
      if (!canvas || !ctx) {
        fxRafRef.current = null;
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const logicalW = rect.width || canvasContainerRef.current?.clientWidth || viewportRef.current.width || 0;
      const logicalH = rect.height || canvasContainerRef.current?.clientHeight || viewportRef.current.height || 0;
      ctx.clearRect(0, 0, logicalW, logicalH);

      const vp = viewportRef.current;
      const dims = dimensionsRef.current;
      const pxPerBeat = pixelsPerBeatConstRef.current * (Number.isFinite(vp.zoomX) && vp.zoomX > 0 ? vp.zoomX : 1);
      const trackHeight = dims?.trackHeight || 80;
      const sc = styleCacheRef.current;
      const hotRgb = parseRgbString(sc?.get?.('--zenith-accent-hot-rgb'), [217, 70, 47]);
      const cutRgb = parseRgbString(sc?.get?.('--zenith-info-rgb'), [120, 150, 200]);

      // 1. Render vanishing clips (smooth cubic ease-out shrink + lift + alpha glide + dissolve rim)
      const activeVanish = [];
      for (let i = 0; i < vanishingClipsRef.current.length; i++) {
        const item = vanishingClipsRef.current[i];
        const elapsed = now - item.startedAt;
        if (elapsed >= item.durationMs) continue;
        activeVanish.push(item);

        const t = Math.max(0, Math.min(1, elapsed / item.durationMs));
        const easeOut = 1 - Math.pow(1 - t, 3);
        const cardAlpha = Math.pow(1 - t, 1.3);

        const rawX = item.startTime * pxPerBeat - vp.scrollX;
        const rawY = item.trackIndex * trackHeight - vp.scrollY + 4;
        const rawW = Math.max(4, item.duration * pxPerBeat);
        const rawH = Math.max(16, trackHeight - 8);

        // Viewport cull
        if (rawX + rawW < -32 || rawX > logicalW + 32 || rawY + rawH < -32 || rawY > logicalH + 32) {
          continue;
        }

        const scaleX = 1 - 0.045 * easeOut;
        const scaleY = 1 - 0.22 * easeOut;
        const liftY = -5 * easeOut;
        const cx = rawX + rawW / 2;
        const cy = rawY + rawH / 2 + liftY;
        const [r, g, b] = item.rgb;
        const [er, eg, eb] = item.variant === 'cut' ? cutRgb : hotRgb;

        // Layer A: Vanishing clip card body (retains its real accent bar, title & mini note/wave bars)
        ctx.save();
        ctx.globalAlpha = cardAlpha;
        ctx.translate(cx, cy);
        ctx.scale(scaleX, scaleY);
        ctx.translate(-rawW / 2, -rawH / 2);

        traceFxRect(ctx, 0, 0, rawW, rawH, 7);
        ctx.save();
        ctx.clip();

        // Obsidian matte base + color tint wash
        ctx.fillStyle = 'rgba(11, 13, 20, 0.88)';
        ctx.fillRect(0, 0, rawW, rawH);

        const bodyGrad = ctx.createLinearGradient(0, 0, 0, rawH);
        bodyGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.22)`);
        bodyGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.05)`);
        ctx.fillStyle = bodyGrad;
        ctx.fillRect(0, 0, rawW, rawH);

        // Top accent rail
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.94)`;
        ctx.fillRect(0, 0, rawW, 2.5);

        // Mini piano-roll note bars (for pattern clips) or soft wave spine (for audio clips)
        if (item.type === 'pattern' && item.miniNotes && item.miniNotes.length > 0 && rawH > 28) {
          const bodyTop = 20;
          const bodyH = Math.max(8, rawH - bodyTop - 6);
          ctx.fillStyle = `rgba(${Math.min(255, r + 42)}, ${Math.min(255, g + 42)}, ${Math.min(255, b + 42)}, 0.78)`;
          for (let n = 0; n < item.miniNotes.length; n++) {
            const mn = item.miniNotes[n];
            const nx = mn.x * rawW;
            const nw = Math.max(2, mn.w * rawW);
            const ny = bodyTop + mn.y * (bodyH - 3);
            ctx.fillRect(nx, ny, nw, 2.5);
          }
        } else if (item.type === 'audio' && rawH > 26) {
          const midY = 18 + (rawH - 22) * 0.5;
          ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.58)`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(6, midY);
          ctx.lineTo(Math.max(6, rawW - 6), midY);
          ctx.stroke();
        }

        // Clip title
        if (rawW > 42) {
          ctx.fillStyle = 'rgba(242, 239, 234, 0.92)';
          ctx.font = '600 10.5px "Inter", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(item.name || 'Clip', 8, 6);
        }

        // Subtle liquid sheen sweep dissolving horizontally across the clip
        if (t < 0.75) {
          const sweepProg = t / 0.75;
          const sheenW = Math.max(28, rawW * 0.32);
          const sheenX = -sheenW + (rawW + sheenW * 2) * sweepProg;
          const sheenGrad = ctx.createLinearGradient(sheenX, 0, sheenX + sheenW, 0);
          const sheenAlpha = (1 - sweepProg) * 0.24;
          sheenGrad.addColorStop(0, `rgba(${er}, ${eg}, ${eb}, 0)`);
          sheenGrad.addColorStop(0.5, `rgba(255, 255, 255, ${sheenAlpha.toFixed(3)})`);
          sheenGrad.addColorStop(1, `rgba(${er}, ${eg}, ${eb}, 0)`);
          ctx.fillStyle = sheenGrad;
          ctx.fillRect(0, 0, rawW, rawH);
        }

        ctx.restore(); // end clip

        // Card border fading with card
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.65)`;
        ctx.lineWidth = 1.25;
        traceFxRect(ctx, 0.5, 0.5, Math.max(0, rawW - 1), Math.max(0, rawH - 1), 7);
        ctx.stroke();
        ctx.restore();

        // Layer B: Expanding crisp erase/cut halo rim (t ∈ [0, 0.66])
        if (t < 0.66) {
          const rimT = t / 0.66;
          const rimEase = 1 - Math.pow(1 - rimT, 2.5);
          const expand = 6 * rimEase;
          const rimAlpha = Math.pow(1 - rimT, 1.2) * 0.85;
          ctx.save();
          ctx.strokeStyle = `rgba(${er}, ${eg}, ${eb}, ${rimAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.65 - 0.65 * rimT;
          traceFxRect(
            ctx,
            rawX - expand,
            rawY + liftY * 0.5 - expand * 0.65,
            rawW + expand * 2,
            rawH + expand * 1.3,
            7 + expand * 0.35
          );
          ctx.stroke();
          ctx.restore();
        }

        // Layer C: Ultra-subtle rising dissolve motes along top rail
        if (item.motes && t < 0.85) {
          const moteAlpha = Math.pow(1 - t / 0.85, 1.4) * 0.62;
          ctx.save();
          ctx.fillStyle = `rgba(${Math.min(255, r + 45)}, ${Math.min(255, g + 45)}, ${Math.min(255, b + 45)}, ${moteAlpha.toFixed(3)})`;
          for (let m = 0; m < item.motes.length; m++) {
            const mt = item.motes[m];
            const mx = rawX + mt.xRatio * rawW + mt.driftX * easeOut;
            const my = rawY + mt.yOffset - mt.rise * easeOut;
            const mr = Math.max(0.6, mt.size * (1 - t * 0.65));
            ctx.beginPath();
            ctx.arc(mx, my, mr, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }
      vanishingClipsRef.current = activeVanish;

      // 2. Render subtle crimson right-drag sweep-erase trail & tip reticle
      const TRAIL_LIFE_MS = 170;
      const trail = [];
      for (let i = 0; i < sweepTrailRef.current.length; i++) {
        const pt = sweepTrailRef.current[i];
        if (now - pt.t < TRAIL_LIFE_MS) {
          trail.push(pt);
        }
      }
      sweepTrailRef.current = trail;

      if (trail.length >= 2) {
        const [hr, hg, hb] = hotRgb;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < trail.length; i++) {
          const prev = trail[i - 1];
          const curr = trail[i];
          const ageRatio = 1 - Math.min(1, (now - curr.t) / TRAIL_LIFE_MS);
          const posRatio = i / (trail.length - 1);
          const alpha = ageRatio * posRatio * 0.72;
          if (alpha <= 0.01) continue;
          ctx.strokeStyle = `rgba(${hr}, ${hg}, ${hb}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.2 + posRatio * 2.4;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
        }

        // Precision mini crimson X reticle at live sweep head while right-drag is actively held
        if (rightDragRef.current?.swept) {
          const head = trail[trail.length - 1];
          const s = 4.5;
          ctx.strokeStyle = `rgba(${hr}, ${hg}, ${hb}, 0.92)`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(head.x - s, head.y - s);
          ctx.lineTo(head.x + s, head.y + s);
          ctx.moveTo(head.x + s, head.y - s);
          ctx.lineTo(head.x - s, head.y + s);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (activeVanish.length > 0 || trail.length > 0) {
        fxRafRef.current = requestAnimationFrame(tick);
      } else {
        fxRafRef.current = null;
      }
    };

    fxRafRef.current = requestAnimationFrame(tick);
  }, [setupCanvas]);

  const spawnClipVanishFx = useCallback((clipIds, options = {}) => {
    const ids = Array.isArray(clipIds) ? clipIds : [clipIds];
    if (ids.length === 0) return;

    const parseHex = (hex) => {
      if (!hex || typeof hex !== 'string') return null;
      const clean = hex.trim().replace('#', '');
      if (clean.length === 3) {
        return [
          parseInt(clean[0] + clean[0], 16),
          parseInt(clean[1] + clean[1], 16),
          parseInt(clean[2] + clean[2], 16)
        ];
      }
      if (clean.length === 6) {
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const b = parseInt(clean.slice(4, 6), 16);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
      }
      return null;
    };

    const parseTriplet = (str, fallback) => {
      if (!str || typeof str !== 'string') return fallback;
      const p = str.split(',').map(v => parseInt(v.trim(), 10));
      return (p.length >= 3 && p.every(n => !Number.isNaN(n))) ? [p[0], p[1], p[2]] : fallback;
    };

    const state = useArrangementStore.getState();
    const liveClips = state.arrangementClips || [];
    const liveTracks = state.arrangementTracks || [];
    const livePatterns = state.patterns || {};
    const sc = styleCacheRef.current;
    const warmDefault = parseTriplet(sc?.get?.('--zenith-accent-warm-rgb'), [217, 155, 67]);
    const coolDefault = parseTriplet(sc?.get?.('--zenith-accent-cool-rgb'), [78, 205, 196]);
    const now = performance.now();
    const variant = options.variant || 'delete';
    let spawned = false;

    ids.forEach((cid) => {
      const clip = liveClips.find(c => c.id === cid);
      if (!clip) return;
      const trackIndex = liveTracks.findIndex(t => t.id === clip.trackId);
      if (trackIndex < 0) return;
      const track = liveTracks[trackIndex];

      const rgb =
        parseHex(clip.color) ||
        parseHex(track?.color) ||
        (clip.type === 'audio' ? coolDefault : warmDefault);

      // Snapshot simplified mini piano-roll note bars for pattern clips so the vanish matches real notes
      let miniNotes = null;
      if (clip.type === 'pattern' && clip.patternId && livePatterns[clip.patternId]) {
        const pat = livePatterns[clip.patternId];
        const rawNotes = convertPatternDataToNotes(pat);
        if (rawNotes.length > 0) {
          const offset = clip.patternOffset || 0;
          const dur = Math.max(0.25, clip.duration || 4);
          let minPitch = 127;
          let maxPitch = 0;
          const visibleNotes = [];
          for (let i = 0; i < rawNotes.length; i++) {
            const n = rawNotes[i];
            const relStart = n.time - offset;
            if (relStart + n.duration <= 0 || relStart >= dur) continue;
            if (n.note < minPitch) minPitch = n.note;
            if (n.note > maxPitch) maxPitch = n.note;
            visibleNotes.push({ relStart, duration: n.duration, note: n.note });
          }
          const span = Math.max(12, maxPitch - minPitch);
          const stride = Math.max(1, Math.ceil(visibleNotes.length / 28));
          miniNotes = [];
          for (let i = 0; i < visibleNotes.length; i += stride) {
            const n = visibleNotes[i];
            const x = Math.max(0, n.relStart) / dur;
            const w = Math.min(dur - Math.max(0, n.relStart), n.duration) / dur;
            const y = 1 - (n.note - minPitch) / span;
            miniNotes.push({ x, y: Math.max(0, Math.min(1, y)), w: Math.max(0.015, w) });
          }
        }
      }

      // Deterministic subtle dissolve motes along clip edge
      const moteCount = 6;
      const motes = [];
      for (let m = 0; m < moteCount; m++) {
        const frac = (m + 0.5) / moteCount;
        motes.push({
          xRatio: Math.max(0.06, Math.min(0.94, frac + ((m % 2 === 0 ? 1 : -1) * 0.04))),
          yOffset: 4 + (m % 3) * 5,
          driftX: ((m % 2 === 0 ? 1 : -1) * (4 + (m % 3) * 3)),
          rise: 9 + (m % 3) * 4.5,
          size: 1.4 + (m % 2) * 0.65
        });
      }

      vanishingClipsRef.current.push({
        id: clip.id,
        name: clip.name || 'Clip',
        type: clip.type,
        startTime: clip.startTime,
        duration: clip.duration,
        trackIndex,
        rgb,
        miniNotes,
        motes,
        variant,
        startedAt: now,
        durationMs: 260
      });
      spawned = true;
    });

    if (spawned) {
      startFxAnimation();
    }
  }, [startFxAnimation]);

  const removeClipsWithEffect = useCallback((clipIds) => {
    const ids = Array.isArray(clipIds) ? clipIds : [clipIds];
    if (ids.length === 0) return;
    spawnClipVanishFx(ids, { variant: 'delete' });
    removeClips(ids);
  }, [spawnClipVanishFx, removeClips]);

  const cutSelectionWithEffect = useCallback(() => {
    const ids = useArrangementStore.getState().selectedClipIds || [];
    if (ids.length === 0) return;
    spawnClipVanishFx(ids, { variant: 'cut' });
    cutSelection();
  }, [spawnClipVanishFx, cutSelection]);

  // Live hit-test in canvas-local coordinates (uses live store + refs so rapid sweeps never skip clips)
  const findLiveClipAtLocalPoint = useCallback((localX, localY) => {
    const vp = viewportRef.current;
    const dims = dimensionsRef.current;
    const canvasX = localX + vp.scrollX;
    const canvasY = localY + vp.scrollY;
    const trackHeight = dims?.trackHeight || 80;
    const trackIndex = Math.floor(canvasY / trackHeight);
    const state = useArrangementStore.getState();
    const liveTracks = state.arrangementTracks || [];
    if (trackIndex < 0 || trackIndex >= liveTracks.length) return null;
    const track = liveTracks[trackIndex];
    if (!track) return null;

    const trackY = trackIndex * trackHeight;
    if (canvasY < trackY + 4 || canvasY > trackY + trackHeight - 4) return null;

    const zoomX = Number.isFinite(vp.zoomX) && vp.zoomX > 0 ? vp.zoomX : 1;
    const pxPerBeat = pixelsPerBeatConstRef.current * zoomX;
    const liveClips = state.arrangementClips || [];
    for (let i = liveClips.length - 1; i >= 0; i--) {
      const clip = liveClips[i];
      if (clip.trackId !== track.id) continue;
      const startX = clip.startTime * pxPerBeat;
      const endX = startX + clip.duration * pxPerBeat;
      if (canvasX >= startX && canvasX <= endX) {
        return { clip, track };
      }
    }
    return null;
  }, []);

  // Unconditionally terminate right-click sweep-erase (never touches activeTool!)
  const endRightDragSweep = useCallback((wasSwept = false) => {
    if (rightDragWindowCleanupRef.current) {
      rightDragWindowCleanupRef.current();
      rightDragWindowCleanupRef.current = null;
    }
    if (wasSwept) {
      suppressContextMenuUntilRef.current = performance.now() + 260;
      // One-shot window suppressor so releasing right-click over headers/toolbar after sweeping never opens browser context menu
      const suppressTrailingContextMenu = (ev) => {
        if (performance.now() <= suppressContextMenuUntilRef.current) {
          ev.preventDefault();
          ev.stopPropagation();
        }
        suppressContextMenuUntilRef.current = 0;
        window.removeEventListener('contextmenu', suppressTrailingContextMenu, true);
      };
      window.addEventListener('contextmenu', suppressTrailingContextMenu, true);
      setTimeout(() => {
        window.removeEventListener('contextmenu', suppressTrailingContextMenu, true);
      }, 280);
    }
    rightDragRef.current = null;
    setDeletionMode(false);
  }, []);

  // Attach window-level mouseup/blur guards while right button is held
  // so releasing right-click ANYWHERE (even outside the canvas or browser window) exits sweep-erase immediately!
  const attachRightDragWindowListeners = useCallback(() => {
    if (rightDragWindowCleanupRef.current) {
      rightDragWindowCleanupRef.current();
      rightDragWindowCleanupRef.current = null;
    }

    const onWindowMouseUp = (ev) => {
      if (ev.button === 2 || (ev.buttons & 2) === 0) {
        const swept = Boolean(rightDragRef.current?.swept);
        endRightDragSweep(swept);
      }
    };

    const onWindowBlur = () => {
      endRightDragSweep(false);
    };

    window.addEventListener('mouseup', onWindowMouseUp, true);
    window.addEventListener('blur', onWindowBlur);

    rightDragWindowCleanupRef.current = () => {
      window.removeEventListener('mouseup', onWindowMouseUp, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [endRightDragSweep]);

  useEffect(() => () => {
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    if (fxRafRef.current !== null) {
      cancelAnimationFrame(fxRafRef.current);
      fxRafRef.current = null;
    }
    if (rightDragWindowCleanupRef.current) {
      rightDragWindowCleanupRef.current();
      rightDragWindowCleanupRef.current = null;
    }
  }, []);

  // ❄️ FL Studio-style 1:1 Consolidation / Freeze state & handlers
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [consolidateProgress, setConsolidateProgress] = useState(0);
  const [consolidateError, setConsolidateError] = useState(null);
  const [renderingPatternId, setRenderingPatternId] = useState(null);
  const [consolidateModal, setConsolidateModal] = useState(null);

  const handleOpenConsolidateModal = useCallback((config) => {
    setConsolidateError(null);
    setConsolidateProgress(0);
    setConsolidateModal(config);
  }, []);

  const handleQuickConsolidateClips = useCallback(async (clipIds, options = {}) => {
    const ids = Array.isArray(clipIds) ? clipIds : [clipIds];
    if (ids.length === 0 || isConsolidating) return;
    setIsConsolidating(true);
    setConsolidateProgress(0.1);
    showHud('❄️ 1:1 Audio render alınıyor...', 10000);
    try {
      const result = await consolidationService.consolidateClips(ids, {
        ...options,
        onProgress: ({ progress }) => setConsolidateProgress(progress)
      });
      showHud(
        `❄️ "${result.name}" audio'ya çevrildi (${result.durationBeats.toFixed(1)}b) · Unfreeze ile geri alınabilir`,
        2600
      );
    } catch (err) {
      console.error('❌ Consolidation failed:', err);
      showHud(`⚠️ Render hatası: ${err.message}`, 2800);
    } finally {
      setIsConsolidating(false);
      setConsolidateProgress(0);
    }
  }, [isConsolidating, showHud]);

  const handleQuickConsolidateTrack = useCallback(async (trackId, openOptions = false) => {
    const track = useArrangementStore.getState().arrangementTracks.find(t => t.id === trackId);
    const trackClips = useArrangementStore.getState().arrangementClips.filter(c => c.trackId === trackId && !c.muted);
    if (!track || trackClips.length === 0) {
      showHud('⚠️ Track üzerinde aktif clip yok');
      return;
    }

    if (openOptions) {
      handleOpenConsolidateModal({
        targetType: 'track',
        trackId,
        title: `Track Consolidate: ${track.name}`,
        subtitle: `${trackClips.length} aktif clip tek 1:1 Audio Clip olarak birleştirilecek`,
        defaultPlacement: 'replace'
      });
      return;
    }

    if (isConsolidating) return;
    setIsConsolidating(true);
    setConsolidateProgress(0.1);
    showHud(`❄️ "${track.name}" audio'ya çevriliyor...`, 10000);
    try {
      const result = await consolidationService.consolidateTrack(trackId, {
        onProgress: ({ progress }) => setConsolidateProgress(progress)
      });
      showHud(
        `❄️ "${track.name}" freeze edildi (${result.durationBeats.toFixed(1)}b) · Unfreeze ile geri alınabilir`,
        2600
      );
    } catch (err) {
      console.error('❌ Track consolidation failed:', err);
      showHud(`⚠️ Track render hatası: ${err.message}`, 2800);
    } finally {
      setIsConsolidating(false);
      setConsolidateProgress(0);
    }
  }, [isConsolidating, handleOpenConsolidateModal, showHud]);

  const handleUnfreezeClip = useCallback((clipId) => {
    const restored = consolidationService.unfreezeClip(clipId);
    if (restored && restored.length > 0) {
      showHud(`🔥 Unfreeze tamamlandı (${restored.length} clip geri yüklendi)`, 2200);
    } else {
      showHud('⚠️ Geri yüklenecek orijinal pattern bulunamadı', 2000);
    }
  }, [showHud]);

  const handleQuickRenderPattern = useCallback(async (patternId, { openOptions = false, onDone = null } = {}) => {
    const pat = useArrangementStore.getState().patterns?.[patternId];
    if (!pat) return;

    if (openOptions) {
      handleOpenConsolidateModal({
        targetType: 'pattern',
        patternId,
        title: `Pattern Render: ${pat.name || patternId}`,
        subtitle: '1:1 Audio Clip olarak Audio sekmesine eklenecek',
        defaultPlacement: 'replace',
        onDone
      });
      return;
    }

    if (isConsolidating) return;
    setIsConsolidating(true);
    setRenderingPatternId(patternId);
    showHud(`❄️ "${pat.name || patternId}" render alınıyor...`, 10000);
    try {
      const result = await consolidationService.quickRenderPattern(patternId);
      onDone?.(result);
      showHud(`❄️ "${result.name}" Audio sekmesine eklendi (${result.durationBeats.toFixed(1)}b)`, 2500);
    } catch (err) {
      console.error('❌ Quick pattern render failed:', err);
      showHud(`⚠️ Pattern render hatası: ${err.message}`, 2800);
    } finally {
      setIsConsolidating(false);
      setRenderingPatternId(null);
    }
  }, [isConsolidating, handleOpenConsolidateModal, showHud]);

  const handleConfirmConsolidateModal = useCallback(async (options) => {
    if (!consolidateModal || isConsolidating) return;
    setIsConsolidating(true);
    setConsolidateError(null);
    setConsolidateProgress(0.08);
    try {
      let result;
      if (consolidateModal.targetType === 'track') {
        result = await consolidationService.consolidateTrack(consolidateModal.trackId, {
          ...options,
          onProgress: ({ progress }) => setConsolidateProgress(progress)
        });
      } else if (consolidateModal.targetType === 'pattern') {
        setRenderingPatternId(consolidateModal.patternId);
        result = await consolidationService.quickRenderPattern(consolidateModal.patternId, {
          ...options,
          onProgress: ({ progress }) => setConsolidateProgress(progress)
        });
        consolidateModal.onDone?.(result);
      } else {
        result = await consolidationService.consolidateClips(consolidateModal.clipIds, {
          ...options,
          onProgress: ({ progress }) => setConsolidateProgress(progress)
        });
      }
      setConsolidateModal(null);
      showHud(
        `❄️ "${result.name}" hazır (${result.durationBeats.toFixed(1)}b · ${(result.sampleRate / 1000).toFixed(1)}kHz)`,
        2600
      );
    } catch (err) {
      console.error('❌ Consolidation modal failed:', err);
      setConsolidateError(err.message || 'Render sırasında bir hata oluştu');
    } finally {
      setIsConsolidating(false);
      setRenderingPatternId(null);
      setConsolidateProgress(0);
    }
  }, [consolidateModal, isConsolidating, showHud]);

  // Double click in the browser: the clip goes to the playhead, or to the first free place after it
  const quickInsert = (beats, name, add) => {
    const track = tracks[selectedTrackIndex ?? 0] || tracks[0];
    if (!track) return;
    if (track.locked) {
      showHud(`${track.name} is locked`);
      return;
    }
    // Outside song mode the playhead is the pattern's and is not shown here
    const playhead = playbackMode === 'song' ? getLiveBeat() : 0;
    const wanted = snapEnabled ? Math.round(playhead / snapSize) * snapSize : playhead;
    const startTime = firstFreeStart(useArrangementStore.getState().arrangementClips, track.id, wanted, beats);
    const id = add(track.id, startTime);
    if (id) useArrangementStore.getState().setArrangementSelection([id]);
    showHud(`${name} → bar ${Math.floor(startTime / 4) + 1}`);

    // Bring it into view when it landed outside
    const pixelsPerBeat = constants.PIXELS_PER_BEAT * viewport.zoomX;
    const left = startTime * pixelsPerBeat - viewport.scrollX;
    const visible = canvasContainerRef.current?.clientWidth || viewport.width;
    if (left < 0 || left > visible - 40) eventHandlers.updateViewport({ scrollX: viewport.scrollX + left - visible * 0.2 });
  };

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
    const newZoomX = Math.max(MIN_ZOOM_X, Math.min(4, pixelsPerBeat / constants.PIXELS_PER_BEAT));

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
  // Note: deletionMode is strictly for active right-drag sweep-erase; explicit Delete tool is activeTool === 'delete'.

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

    const draggingMoveIds = dragGhosts && dragGhosts.length > 0 && !dragGhosts[0]?.isClone
      ? new Set(dragGhosts.map(g => g.clipId))
      : null;

    clips.forEach((clip) => {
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

      const x = worldX - viewport.scrollX;
      const y = worldY - viewport.scrollY + 4; // +4 for top padding
      const clipHeight = height - 8; // -8 for top/bottom padding

      const isSelected = selectedClipIds.includes(clip.id);
      const isHovered = !dragGhosts && !resizeGhosts && !fadeGhosts && !gainGhosts && !marqueeBox && hoveredClipId === clip.id;
      const isDraggingOrigin = Boolean(draggingMoveIds?.has(clip.id));
      const renderOptions = { isHovered, isDraggingOrigin };

      // Render based on clip type
      if (clip.type === 'audio') {
        let audioBuffer = null;
        if (clip.assetId) {
          try {
            const asset = audioAssetManager.assets.get(clip.assetId);
            audioBuffer = asset?.buffer || null;
          } catch (error) {
            console.warn('Failed to load audio buffer for clip', clip.id, error);
          }
        }

        renderAudioClip(ctx, audioBuffer, clip, x, y, width, clipHeight, isSelected, bpm, lod, constants.PIXELS_PER_BEAT, viewport.zoomX, track, renderOptions);
      } else if (clip.type === 'pattern') {
        const pattern = patterns[clip.patternId] || null;
        const patternData = pattern ? {
          ...pattern,
          notes: convertPatternDataToNotes(pattern)
        } : null;

        renderPatternClip(ctx, patternData, clip, x, y, width, clipHeight, isSelected, track, renderOptions);
      }
    });

    ctx.restore();
  }, [viewport.width, viewport.height, viewport.scrollX, viewport.scrollY, viewport.zoomX, viewport.visibleBeats, viewport.visibleTracks, clips, tracks, selectedClipIds, hoveredClipId, dragGhosts, resizeGhosts, fadeGhosts, gainGhosts, marqueeBox, dimensions?.trackHeight, lod, patterns, bpm, themeVersion, audioAssetVersion, LEFT_OFFSET]);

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

  // Redraw audio clip waveforms immediately when audio assets finish loading/rehydrating
  useEffect(() => {
    const unsubscribe = audioAssetManager.subscribe(() => {
      setAudioAssetVersion(prev => prev + 1);
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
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

    // Theme tokens for cohesive Nocturnal Zenith overlays
    const sc = styleCacheRef.current;
    const infoRgb = sc?.get?.('--zenith-info-rgb') || '120, 150, 200';
    const successRgb = sc?.get?.('--zenith-success-rgb') || '68, 199, 123';
    const warmRgb = sc?.get?.('--zenith-accent-warm-rgb') || '217, 155, 67';
    const hotRgb = sc?.get?.('--zenith-accent-hot-rgb') || '217, 70, 47';
    const coolRgb = sc?.get?.('--zenith-accent-cool-rgb') || '242, 239, 234';
    const bgDark = 'rgba(11, 13, 20, 0.92)';

    const formatBeatPos = (beats = 0) => {
      const safe = Math.max(0, beats);
      const totalSixteenths = Math.round(safe * 4);
      const bar = Math.floor(totalSixteenths / 16) + 1;
      const beat = Math.floor((totalSixteenths % 16) / 4) + 1;
      const sub = (totalSixteenths % 4) + 1;
      return sub === 1 ? `${bar}:${beat}` : `${bar}:${beat}:${sub}`;
    };

    const formatDurationTag = (beats = 0) => {
      const safe = Math.max(0, beats);
      const bars = safe / 4;
      if (Math.abs(bars - Math.round(bars)) < 0.01 && bars >= 1) {
        return `${safe.toFixed(0)}b · ${Math.round(bars)} Bar${Math.round(bars) > 1 ? 's' : ''}`;
      }
      return `${safe.toFixed(2)}b`;
    };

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

    // Helper to draw a crisp floating mono studio badge
    const drawStudioPill = (text, px, py, accentRgb, align = 'left') => {
      ctx.save();
      ctx.font = '700 10px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
      const textW = ctx.measureText(text).width;
      const padX = 7;
      const pillW = textW + padX * 2;
      const pillH = 18;
      let drawX = px;
      if (align === 'center') drawX = px - pillW / 2;
      else if (align === 'right') drawX = px - pillW;

      const maxX = Math.max(4, (canvasContainerRef.current?.clientWidth || viewport.width) - pillW - 6);
      const maxY = Math.max(4, (canvasContainerRef.current?.clientHeight || viewport.height) - pillH - 6);
      drawX = Math.max(6, Math.min(maxX, drawX));
      const drawY = Math.max(6, Math.min(maxY, py));

      ctx.fillStyle = bgDark;
      traceGhostRect(drawX, drawY, pillW, pillH, 4);
      ctx.fill();

      ctx.strokeStyle = `rgba(${accentRgb}, 0.78)`;
      ctx.lineWidth = 1;
      traceGhostRect(drawX + 0.5, drawY + 0.5, pillW - 1, pillH - 1, 4);
      ctx.stroke();

      ctx.fillStyle = `rgba(${coolRgb}, 0.98)`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, drawX + pillW / 2, drawY + pillH / 2 + 0.5);
      ctx.restore();
    };

    // =========================================================================
    // 1. REDESIGNED STUDIO LASSO / MARQUEE SELECTION (Nocturnal Zenith Hardware)
    // =========================================================================
    if (marqueeBox && (marqueeBox.width > 2 || marqueeBox.height > 2)) {
      const lassoRgb =
        marqueeBox.mode === 'add' ? successRgb :
        marqueeBox.mode === 'toggle' ? warmRgb :
        infoRgb;

      // Highlight matched clips live with subtle rounded selection rings before release
      if (Array.isArray(marqueeBox.matchedIds) && marqueeBox.matchedIds.length > 0) {
        marqueeBox.matchedIds.forEach(cid => {
          const c = clips.find(cl => cl.id === cid);
          if (!c) return;
          const trIdx = tracks.findIndex(t => t.id === c.trackId);
          if (trIdx < 0) return;
          const cx = c.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX - viewport.scrollX;
          const cy = trIdx * dimensions.trackHeight - viewport.scrollY + 4;
          const cw = c.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const ch = dimensions.trackHeight - 8;

          ctx.save();
          ctx.fillStyle = `rgba(${lassoRgb}, 0.14)`;
          traceGhostRect(cx, cy, cw, ch, 7);
          ctx.fill();
          ctx.strokeStyle = `rgba(${lassoRgb}, 0.92)`;
          ctx.lineWidth = 1.75;
          traceGhostRect(cx + 0.75, cy + 0.75, Math.max(0, cw - 1.5), Math.max(0, ch - 1.5), 7);
          ctx.stroke();
          ctx.restore();
        });
      }

      const x = marqueeBox.x - viewport.scrollX;
      const y = marqueeBox.y - viewport.scrollY;
      const w = marqueeBox.width;
      const h = marqueeBox.height;

      // Vertical translucent glass tint fill
      const grad = ctx.createLinearGradient(x, y, x, y + Math.max(1, h));
      grad.addColorStop(0, `rgba(${lassoRgb}, 0.16)`);
      grad.addColorStop(1, `rgba(${lassoRgb}, 0.06)`);
      ctx.fillStyle = grad;
      traceGhostRect(x, y, w, h, 4);
      ctx.fill();

      // Subtle inner dashed technical line
      if (w > 12 && h > 12) {
        ctx.save();
        ctx.strokeStyle = `rgba(${coolRgb}, 0.18)`;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        traceGhostRect(x + 2.5, y + 2.5, Math.max(0, w - 5), Math.max(0, h - 5), 3);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Crisp solid outer hairline
      ctx.strokeStyle = `rgba(${lassoRgb}, 0.88)`;
      ctx.lineWidth = 1.25;
      traceGhostRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1), 4);
      ctx.stroke();

      // Precision 8px L-bracket corner reticles (tactile CAD / DAW studio feel)
      const bracket = Math.min(9, Math.max(4, Math.min(w, h) * 0.28));
      if (w >= 10 && h >= 10) {
        ctx.save();
        ctx.strokeStyle = `rgba(${coolRgb}, 0.95)`;
        ctx.lineWidth = 2;
        ctx.lineCap = 'square';
        ctx.beginPath();
        // Top-left
        ctx.moveTo(x + 0.5, y + bracket);
        ctx.lineTo(x + 0.5, y + 0.5);
        ctx.lineTo(x + bracket, y + 0.5);
        // Top-right
        ctx.moveTo(x + w - bracket, y + 0.5);
        ctx.lineTo(x + w - 0.5, y + 0.5);
        ctx.lineTo(x + w - 0.5, y + bracket);
        // Bottom-left
        ctx.moveTo(x + 0.5, y + h - bracket);
        ctx.lineTo(x + 0.5, y + h - 0.5);
        ctx.lineTo(x + bracket, y + h - 0.5);
        // Bottom-right
        ctx.moveTo(x + w - bracket, y + h - 0.5);
        ctx.lineTo(x + w - 0.5, y + h - 0.5);
        ctx.lineTo(x + w - 0.5, y + h - bracket);
        ctx.stroke();
        ctx.restore();
      }

      // Live floating lasso HUD pill (right-aligned flush under bottom-right corner so it never clips off-panel)
      if (w > 16 || h > 16) {
        const count = marqueeBox.matchedIds?.length || 0;
        const spanBeats = Math.max(0, (marqueeBox.endBeat || 0) - (marqueeBox.startBeat || 0));
        const modePrefix =
          marqueeBox.mode === 'add' ? '+ ADD · ' :
          marqueeBox.mode === 'toggle' ? '± TOGGLE · ' : '';
        const countPart = count > 0 ? `${count} CLIP${count > 1 ? 'S' : ''}` : 'SELECT';
        const spanPart = spanBeats >= 0.25 ? ` · ${spanBeats.toFixed(1)}b` : '';
        const containerH = canvasContainerRef.current?.clientHeight || viewport.height;
        const pillY = (y + h + 26 > containerH) ? (y + h - 24) : (y + h + 6);
        drawStudioPill(`${modePrefix}${countPart}${spanPart}`, x + w, pillY, lassoRgb, 'right');
      }
    }

    // =========================================================================
    // 2. DRAG GHOSTS (Move / Live Alt-Clone + Vertical Snap Guide + Bar:Beat Pill)
    // =========================================================================
    if (dragGhosts && dragGhosts.length > 0) {
      const primary = dragGhosts[0];
      const isClone = Boolean(primary?.isClone);
      const accentRgb = isClone ? successRgb : infoRgb;
      const snapX = primary.x - viewport.scrollX;

      // Full-height razor snap-alignment hairline at leading clip edge
      ctx.save();
      ctx.strokeStyle = `rgba(${accentRgb}, 0.72)`;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(Math.round(snapX) + 0.5, 0);
      ctx.lineTo(Math.round(snapX) + 0.5, viewport.height);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      dragGhosts.forEach((ghost, idx) => {
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;

        ctx.fillStyle = `rgba(${accentRgb}, 0.22)`;
        traceGhostRect(x, y, width, height, 7);
        ctx.fill();

        ctx.strokeStyle = `rgba(${accentRgb}, 0.96)`;
        ctx.lineWidth = 1.75;
        ctx.setLineDash(ghost.isClone ? [5, 3] : []);
        traceGhostRect(x + 0.75, y + 0.75, Math.max(0, width - 1.5), Math.max(0, height - 1.5), 7);
        ctx.stroke();
        ctx.setLineDash([]);

        // Crisp top bar accent on ghost
        ctx.save();
        traceGhostRect(x, y, width, height, 7);
        ctx.clip();
        ctx.fillStyle = `rgba(${accentRgb}, 0.95)`;
        ctx.fillRect(x, y, width, 2.5);
        ctx.restore();

        if (width > 46) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x + 6, y + 4, Math.max(0, width - 14), 16);
          ctx.clip();
          ctx.fillStyle = `rgba(${coolRgb}, 0.98)`;
          ctx.font = '600 10.5px "JetBrains Mono", Inter, system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(ghost.isClone ? `+ ${ghost.clip.name}` : ghost.clip.name, x + 8, y + 6);
          ctx.restore();
        }

        if (idx === 0) {
          const posLabel = formatBeatPos(ghost.newStartTime);
          const tag = ghost.isClone
            ? `+ CLONE · ${posLabel}`
            : dragGhosts.length > 1
              ? `${dragGhosts.length} CLIPS · ${posLabel}`
              : posLabel;
          drawStudioPill(tag, x + 2, y - 22, accentRgb, 'left');
        }
      });
    }

    // =========================================================================
    // 3. RESIZE GHOSTS (Trim Guide Line + Bar/Beat Duration Pill)
    // =========================================================================
    if (resizeGhosts && resizeGhosts.length > 0) {
      const primary = resizeGhosts[0];
      const activeEdgeX = (primary.handle === 'left' ? primary.x : primary.x + primary.width) - viewport.scrollX;

      // Full-height snap hairline on active trimmed edge
      ctx.save();
      ctx.strokeStyle = `rgba(${warmRgb}, 0.78)`;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(Math.round(activeEdgeX) + 0.5, 0);
      ctx.lineTo(Math.round(activeEdgeX) + 0.5, viewport.height);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      resizeGhosts.forEach((ghost, idx) => {
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;

        ctx.fillStyle = `rgba(${warmRgb}, 0.18)`;
        traceGhostRect(x, y, width, height, 7);
        ctx.fill();

        ctx.strokeStyle = `rgba(${warmRgb}, 0.96)`;
        ctx.lineWidth = 1.75;
        traceGhostRect(x + 0.75, y + 0.75, Math.max(0, width - 1.5), Math.max(0, height - 1.5), 7);
        ctx.stroke();

        // Highlight active edge grip bar
        const edgeX = ghost.handle === 'left' ? x + 2 : x + width - 5;
        ctx.fillStyle = `rgba(${coolRgb}, 0.95)`;
        traceGhostRect(edgeX, y + height / 2 - 12, 3, 24, 1.5);
        ctx.fill();

        if (idx === 0) {
          drawStudioPill(formatDurationTag(ghost.newDuration), x + width / 2, y - 22, warmRgb, 'center');
        }
      });
    }

    // =========================================================================
    // 4. FADE GHOSTS (Rounded Clip Frame + Curved Audio Fade Slope + Pill)
    // =========================================================================
    if (fadeGhosts && fadeGhosts.length > 0) {
      fadeGhosts.forEach((ghost, idx) => {
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;

        ctx.save();
        traceGhostRect(x, y, width, height, 7);
        ctx.clip();

        if (ghost.newFadeIn > 0) {
          const fadeInW = Math.min((ghost.newFadeIn / Math.max(0.001, ghost.clip.duration)) * width, width * 0.9);
          ctx.fillStyle = 'rgba(5, 5, 7, 0.45)';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + fadeInW, y);
          ctx.quadraticCurveTo(x + fadeInW * 0.32, y + height * 0.25, x, y + height);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = `rgba(${warmRgb}, 0.98)`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x, y + height);
          ctx.quadraticCurveTo(x + fadeInW * 0.32, y + height * 0.25, x + fadeInW, y + 2);
          ctx.stroke();

          // Anchor diamond
          ctx.fillStyle = `rgba(${coolRgb}, 1)`;
          ctx.beginPath();
          ctx.moveTo(x + fadeInW, y + 1);
          ctx.lineTo(x + fadeInW + 5, y + 6);
          ctx.lineTo(x + fadeInW, y + 11);
          ctx.lineTo(x + fadeInW - 5, y + 6);
          ctx.closePath();
          ctx.fill();
        }

        if (ghost.newFadeOut > 0) {
          const fadeOutW = Math.min((ghost.newFadeOut / Math.max(0.001, ghost.clip.duration)) * width, width * 0.9);
          const startX = x + width - fadeOutW;
          ctx.fillStyle = 'rgba(5, 5, 7, 0.45)';
          ctx.beginPath();
          ctx.moveTo(x + width, y);
          ctx.lineTo(startX, y);
          ctx.quadraticCurveTo(x + width - fadeOutW * 0.32, y + height * 0.25, x + width, y + height);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = `rgba(${warmRgb}, 0.98)`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(startX, y + 2);
          ctx.quadraticCurveTo(x + width - fadeOutW * 0.32, y + height * 0.25, x + width, y + height);
          ctx.stroke();

          ctx.fillStyle = `rgba(${coolRgb}, 1)`;
          ctx.beginPath();
          ctx.moveTo(startX, y + 1);
          ctx.lineTo(startX + 5, y + 6);
          ctx.lineTo(startX, y + 11);
          ctx.lineTo(startX - 5, y + 6);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        ctx.strokeStyle = `rgba(${warmRgb}, 0.9)`;
        ctx.lineWidth = 1.5;
        traceGhostRect(x + 0.75, y + 0.75, Math.max(0, width - 1.5), Math.max(0, height - 1.5), 7);
        ctx.stroke();

        if (idx === 0) {
          const parts = [];
          if (ghost.newFadeIn > 0.01) parts.push(`IN ${ghost.newFadeIn.toFixed(2)}b`);
          if (ghost.newFadeOut > 0.01) parts.push(`OUT ${ghost.newFadeOut.toFixed(2)}b`);
          drawStudioPill(parts.length ? `FADE · ${parts.join(' / ')}` : 'FADE · 0.00b', x + width / 2, y - 22, warmRgb, 'center');
        }
      });
    }

    // =========================================================================
    // 5. GAIN GHOSTS (Rounded Frame + 0dB Reference + Level Rail + dB Pill)
    // =========================================================================
    if (gainGhosts && gainGhosts.length > 0) {
      gainGhosts.forEach((ghost, idx) => {
        const x = ghost.x - viewport.scrollX;
        const y = ghost.y - viewport.scrollY + 4;
        const width = ghost.width;
        const height = ghost.height - 8;
        const gainRgb = ghost.newGain >= 6 ? hotRgb : ghost.newGain < 0 ? infoRgb : successRgb;

        ctx.fillStyle = `rgba(${gainRgb}, 0.14)`;
        traceGhostRect(x, y, width, height, 7);
        ctx.fill();

        // Horizontal live gain line inside clip (normalized -12dB..+12dB)
        const normalizedGain = (ghost.newGain + 12) / 24;
        const levelY = y + height - 8 - normalizedGain * Math.max(4, height - 16);
        const zeroY = y + height / 2;

        ctx.save();
        ctx.strokeStyle = `rgba(${coolRgb}, 0.22)`;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x + 6, zeroY);
        ctx.lineTo(x + width - 6, zeroY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.strokeStyle = `rgba(${gainRgb}, 0.95)`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + 6, levelY);
        ctx.lineTo(x + width - 6, levelY);
        ctx.stroke();
        ctx.restore();

        ctx.strokeStyle = `rgba(${gainRgb}, 0.92)`;
        ctx.lineWidth = 1.5;
        traceGhostRect(x + 0.75, y + 0.75, Math.max(0, width - 1.5), Math.max(0, height - 1.5), 7);
        ctx.stroke();

        if (idx === 0) {
          const sign = ghost.newGain > 0 ? '+' : '';
          drawStudioPill(`GAIN · ${sign}${ghost.newGain.toFixed(1)} dB`, x + width / 2, y - 22, gainRgb, 'center');
        }
      });
    }

    // =========================================================================
    // 6. DISCOVERABLE MICRO-HANDLES ON HOVERED / SELECTED CLIPS (Idle State)
    // =========================================================================
    const isIdle = !dragGhosts && !resizeGhosts && !fadeGhosts && !gainGhosts && !marqueeBox;
    if (isIdle && activeTool === 'select') {
      const pxPerBeat = constants.PIXELS_PER_BEAT * viewport.zoomX;
      // Show sleek micro-handles on the hovered clip (and on single-selected clip)
      const handleTargetIds = new Set();
      if (hoveredHandle?.clipId) handleTargetIds.add(hoveredHandle.clipId);
      if (hoveredClipId) handleTargetIds.add(hoveredClipId);
      if (selectedClipIds.length === 1) handleTargetIds.add(selectedClipIds[0]);

      handleTargetIds.forEach((cid) => {
        const clip = clips.find(c => c.id === cid);
        if (!clip) return;
        const trIdx = tracks.findIndex(t => t.id === clip.trackId);
        if (trIdx < 0) return;
        const track = tracks[trIdx];
        if (track?.locked || clip.locked) return;

        const x = clip.startTime * pxPerBeat - viewport.scrollX;
        const y = trIdx * dimensions.trackHeight - viewport.scrollY + 4;
        const width = clip.duration * pxPerBeat;
        const clipHeight = dimensions.trackHeight - 8;
        if (x + width < -10 || x > viewport.width + 10) return;

        const isLeftHot = hoveredHandle?.clipId === cid && hoveredHandle.handle === 'left';
        const isRightHot = hoveredHandle?.clipId === cid && hoveredHandle.handle === 'right';
        const isFadeInHot = hoveredHandle?.clipId === cid && hoveredHandle.handle === 'fadeIn';
        const isFadeOutHot = hoveredHandle?.clipId === cid && hoveredHandle.handle === 'fadeOut';
        const isGainHot = hoveredHandle?.clipId === cid && hoveredHandle.handle === 'gain';

        // Left & Right sleek vertical trim grips (only if clip wide enough)
        if (width >= 26) {
          const gripH = Math.min(22, clipHeight * 0.42);
          const gripY = y + (clipHeight - gripH) / 2;

          // Left trim grip
          if (isLeftHot) {
            ctx.save();
            traceGhostRect(x, y, width, clipHeight, 7);
            ctx.clip();
            ctx.fillStyle = `rgba(${warmRgb}, 0.24)`;
            ctx.fillRect(x, y, 8, clipHeight);
            ctx.restore();
          }
          ctx.fillStyle = isLeftHot ? `rgba(${warmRgb}, 1)` : `rgba(${coolRgb}, 0.55)`;
          traceGhostRect(x + 2, gripY, isLeftHot ? 3.5 : 2.5, gripH, 1.5);
          ctx.fill();

          // Right trim grip
          if (isRightHot) {
            ctx.save();
            traceGhostRect(x, y, width, clipHeight, 7);
            ctx.clip();
            ctx.fillStyle = `rgba(${warmRgb}, 0.24)`;
            ctx.fillRect(x + width - 8, y, 8, clipHeight);
            ctx.restore();
          }
          ctx.fillStyle = isRightHot ? `rgba(${warmRgb}, 1)` : `rgba(${coolRgb}, 0.55)`;
          traceGhostRect(x + width - (isRightHot ? 5.5 : 4.5), gripY, isRightHot ? 3.5 : 2.5, gripH, 1.5);
          ctx.fill();
        }

        // Audio-specific Fade Diamonds & Bottom-Center Gain Capsule
        if (clip.type === 'audio' && width >= 44) {
          const fadeInPx = Math.min((clip.fadeIn || 0) * pxPerBeat, width / 2);
          const fadeOutPx = Math.min((clip.fadeOut || 0) * pxPerBeat, width / 2);
          const fiX = x + Math.max(7, fadeInPx);
          const foX = x + width - Math.max(7, fadeOutPx);
          const fY = y + 7;

          const drawFadeDiamond = (dx, dy, hot) => {
            const s = hot ? 5.5 : 4;
            ctx.save();
            ctx.fillStyle = hot ? `rgba(${warmRgb}, 1)` : `rgba(${coolRgb}, 0.72)`;
            ctx.strokeStyle = 'rgba(5, 5, 7, 0.85)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(dx, dy - s);
            ctx.lineTo(dx + s, dy);
            ctx.lineTo(dx, dy + s);
            ctx.lineTo(dx - s, dy);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          };

          drawFadeDiamond(fiX, fY, isFadeInHot);
          drawFadeDiamond(foX, fY, isFadeOutHot);

          if (isFadeInHot) {
            drawStudioPill(
              clip.fadeIn > 0.01 ? `FADE IN ${clip.fadeIn.toFixed(2)}b · 2× RESET` : 'DRAG FADE IN',
              fiX, y - 22, warmRgb, 'left'
            );
          } else if (isFadeOutHot) {
            drawStudioPill(
              clip.fadeOut > 0.01 ? `FADE OUT ${clip.fadeOut.toFixed(2)}b · 2× RESET` : 'DRAG FADE OUT',
              foX, y - 22, warmRgb, 'right'
            );
          }

          // Bottom-center gain capsule
          const gainX = x + width / 2;
          const gainY = y + clipHeight - 11;
          const gainVal = typeof clip.gain === 'number' ? clip.gain : 0;
          const sign = gainVal > 0 ? '+' : '';
          const gainLabel = isGainHot
            ? `↕ ${sign}${gainVal.toFixed(1)} dB`
            : (Math.abs(gainVal) >= 0.1 ? `${sign}${gainVal.toFixed(1)} dB` : '0 dB');

          ctx.save();
          ctx.font = '700 9px "JetBrains Mono", ui-monospace, monospace';
          const tw = ctx.measureText(gainLabel).width;
          const pillW = Math.max(28, tw + 10);
          const pillH = 14;
          ctx.fillStyle = isGainHot ? `rgba(${successRgb}, 0.92)` : 'rgba(11, 13, 20, 0.82)';
          traceGhostRect(gainX - pillW / 2, gainY - pillH / 2, pillW, pillH, 7);
          ctx.fill();
          ctx.strokeStyle = isGainHot ? `rgba(${coolRgb}, 0.95)` : `rgba(${coolRgb}, 0.35)`;
          ctx.lineWidth = 1;
          traceGhostRect(gainX - pillW / 2 + 0.5, gainY - pillH / 2 + 0.5, pillW - 1, pillH - 1, 7);
          ctx.stroke();
          ctx.fillStyle = isGainHot ? '#050507' : `rgba(${coolRgb}, 0.92)`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(gainLabel, gainX, gainY + 0.5);
          ctx.restore();
        }
      });
    }

    // Draw split preview line
    if (splitPreview && splitPreview.clips.length > 0) {
      const x = splitPreview.screenX;

      ctx.strokeStyle = `rgba(${hotRgb}, 0.92)`;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, viewport.height);
      ctx.stroke();
      ctx.setLineDash([]);

      // Highlight affected clips with smooth rounded corners
      splitPreview.clips.forEach(clip => {
        const trackIndex = tracks.findIndex(t => t.id === clip.trackId);
        if (trackIndex >= 0) {
          const clipX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX - viewport.scrollX;
          const clipY = trackIndex * dimensions.trackHeight - viewport.scrollY + 4;
          const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const clipHeight = dimensions.trackHeight - 8;

          ctx.fillStyle = `rgba(${hotRgb}, 0.12)`;
          traceGhostRect(clipX, clipY, width, clipHeight, 7);
          ctx.fill();

          ctx.strokeStyle = `rgba(${hotRgb}, 0.72)`;
          ctx.lineWidth = 1.5;
          traceGhostRect(clipX + 0.75, clipY + 0.75, Math.max(0, width - 1.5), Math.max(0, clipHeight - 1.5), 7);
          ctx.stroke();
        }
      });

      const splitBeat = splitPreview.x / (constants.PIXELS_PER_BEAT * viewport.zoomX);
      drawStudioPill(`✂ SPLIT · ${formatBeatPos(splitBeat)}`, x, 8, hotRgb, 'center');
    }

    // Draw split range (rectangular area between two vertical lines)
    if (splitRange && splitRange.clips.length > 0) {
      const startX = splitRange.startScreenX;
      const endX = splitRange.endScreenX;
      const width = endX - startX;

      ctx.fillStyle = `rgba(${hotRgb}, 0.14)`;
      ctx.fillRect(startX, 0, width, viewport.height);

      ctx.strokeStyle = `rgba(${hotRgb}, 0.95)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(startX, viewport.height);
      ctx.moveTo(endX, 0);
      ctx.lineTo(endX, viewport.height);
      ctx.stroke();

      splitRange.clips.forEach(clip => {
        const trackIndex = tracks.findIndex(t => t.id === clip.trackId);
        if (trackIndex >= 0) {
          const clipX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX - viewport.scrollX;
          const clipY = trackIndex * dimensions.trackHeight - viewport.scrollY + 4;
          const clipWidth = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
          const clipHeight = dimensions.trackHeight - 8;

          ctx.strokeStyle = `rgba(${hotRgb}, 0.85)`;
          ctx.lineWidth = 1.5;
          traceGhostRect(clipX + 0.75, clipY + 0.75, Math.max(0, clipWidth - 1.5), Math.max(0, clipHeight - 1.5), 7);
          ctx.stroke();
        }
      });

      drawStudioPill(`✂ RANGE · ${splitRange.clips.length} CLIP${splitRange.clips.length > 1 ? 'S' : ''}`, (startX + endX) / 2, 10, hotRgb, 'center');
    }

    // Draw ghost clip (subtle hover preview before click, brighter solid ghost while dragging)
    if (drawGhost) {
      const x = drawGhost.x - viewport.scrollX;
      const y = drawGhost.y - viewport.scrollY + 4;
      const width = drawGhost.width;
      const height = drawGhost.height - 8;
      const isHover = Boolean(drawGhost.isHoverPreview);

      ctx.fillStyle = isHover ? `rgba(${successRgb}, 0.11)` : `rgba(${successRgb}, 0.24)`;
      traceGhostRect(x, y, width, height, 7);
      ctx.fill();

      ctx.strokeStyle = isHover ? `rgba(${successRgb}, 0.62)` : `rgba(${successRgb}, 0.96)`;
      ctx.lineWidth = isHover ? 1.35 : 1.75;
      ctx.setLineDash([4, 4]);
      traceGhostRect(x + 0.65, y + 0.65, Math.max(0, width - 1.3), Math.max(0, height - 1.3), 7);
      ctx.stroke();
      ctx.setLineDash([]);

      drawStudioPill(
        isHover ? `+ ${drawGhost.duration.toFixed(0)}b · ${formatBeatPos(drawGhost.startTime)}` : formatDurationTag(drawGhost.duration),
        x + width / 2,
        y + height / 2 - 9,
        successRgb,
        'center'
      );
    }

    // Draw pattern drag preview
    if (patternDragPreview) {
      const x = patternDragPreview.x - viewport.scrollX;
      const y = patternDragPreview.y - viewport.scrollY + 4;
      const width = patternDragPreview.width;
      const height = patternDragPreview.height - 8;

      ctx.fillStyle = `rgba(${infoRgb}, 0.24)`;
      traceGhostRect(x, y, width, height, 7);
      ctx.fill();

      ctx.strokeStyle = `rgba(${infoRgb}, 0.96)`;
      ctx.lineWidth = 1.75;
      ctx.setLineDash([4, 4]);
      traceGhostRect(x + 0.75, y + 0.75, Math.max(0, width - 1.5), Math.max(0, height - 1.5), 7);
      ctx.stroke();
      ctx.setLineDash([]);

      drawStudioPill(`${patternDragPreview.patternId} · ${formatBeatPos(patternDragPreview.startTime)}`, x + width / 2, y + height / 2 - 9, infoRgb, 'center');
    }

    // Playhead is now rendered by dedicated 60fps GPU-composited DOM layers (playheadRef + rulerPlayheadRef)
    // so playback never triggers React re-renders or canvas redraws here.

    ctx.restore();
  }, [viewport, setupCanvas, marqueeBox, hoveredClipId, hoveredHandle, dragGhosts, resizeGhosts, fadeGhosts, gainGhosts, clips, tracks, selectedClipIds, constants, dimensions, splitPreview, splitRange, drawGhost, patternDragPreview, activeTool, themeVersion, LEFT_OFFSET]);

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
        cancelMarquee();
        setContextMenu(null);
        setIsHandPanning(false);
        endRightDragSweep(false);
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

      // FL Studio Consolidate Selection / Track shortcut (Ctrl+Alt+C / Cmd+Alt+C)
      if (hasCtrl && e.altKey && lower === 'c') {
        e.preventDefault();
        if (selectedClipIds.length > 0) {
          const selClips = clips.filter(c => selectedClipIds.includes(c.id) && !c.muted);
          if (selClips.length > 0) {
            const distinctTracks = new Set(selClips.map(c => c.trackId));
            handleOpenConsolidateModal({
              targetType: 'clips',
              clipIds: selClips.map(c => c.id),
              title: selClips.length === 1
                ? `Audio Clip'e Çevir: ${selClips[0].name || 'Clip'}`
                : `Seçimi Birleştir (${selClips.length} clip)`,
              subtitle: '1:1 ses kalitesi + sıfır synth CPU yükü · Ctrl+Z veya Unfreeze ile geri alınabilir',
              defaultPlacement: distinctTracks.size > 1 ? 'mute_and_new_track' : 'replace'
            });
          } else {
            showHud('⚠️ Seçili kliplerin tümü muted');
          }
          return true;
        }
        if (selectedTrackIndex !== null && tracks[selectedTrackIndex]) {
          handleQuickConsolidateTrack(tracks[selectedTrackIndex].id, true);
          return true;
        }
        showHud('❄️ Consolidate için önce clip veya track seçin');
        return true;
      }

      // Clipboard & History shortcuts
      if (hasCtrl && !e.altKey && lower === 'c') {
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
          cutSelectionWithEffect();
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
          removeClipsWithEffect(selectedClipIds);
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
            const moving = clips.filter(c => selectedClipIds.includes(c.id) && !c.locked && !tracks.find(t => t.id === c.trackId)?.locked);
            // The first clip stops at the start of the song and the others keep their distance to it
            const delta = Math.max(key === 'ArrowLeft' ? -stepBeats : stepBeats, -Math.min(...moving.map(c => c.startTime)));
            if (delta !== 0) {
              asOneUndoStep(() => moving.forEach(c => updateClip(c.id, { startTime: Number((c.startTime + delta).toFixed(4)) })));
            }
            return true;
          }
          if (key === 'ArrowUp' || key === 'ArrowDown') {
            const dir = key === 'ArrowUp' ? -1 : 1;
            asOneUndoStep(() => selectedClipIds.forEach(cid => {
              const c = clips.find(item => item.id === cid);
              if (!c || c.locked) return;
              const curIdx = tracks.findIndex(t => t.id === c.trackId);
              const nextIdx = curIdx + dir;
              if (nextIdx >= 0 && nextIdx < tracks.length && !tracks[nextIdx]?.locked) {
                updateClip(cid, { trackId: tracks[nextIdx].id });
              }
            }));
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
          const nextX = Math.max(MIN_ZOOM_X, viewport.zoomX * 0.8);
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
      endRightDragSweep(false);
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
  }, [activeTool, selectedClipIds, selectedTrackIndex, clipboard, getLiveBeat, setCursorPosition, cancelDrag, cancelResize, cancelFade, cancelGain, cancelMarquee, copySelection, cutSelectionWithEffect, paste, duplicateClips, removeClipsWithEffect, endRightDragSweep, toggleClipsMute, makeClipUnique, updateClip, asOneUndoStep, undoArrangement, redoArrangement, setActiveTool, setSnapEnabled, setSnapSize, viewport, eventHandlers, clips, tracks, markers, loopRegions.length, snapEnabled, snapSize, LEFT_OFFSET, constants, deletionMode, setDeletionMode, drawStart, drawGhost, setDrawStart, setDrawGhost, splitStart, splitRange, splitPreview, setSplitStart, setSplitRange, addMarker, addLoopRegion, fitToView, showHud, handleOpenConsolidateModal, handleQuickConsolidateTrack]);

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
    const safeBeat = Math.max(0, beat);
    setCursorPosition(safeBeat);
    // Instant 0-frame playhead snap on click/scrub
    applyPlayheadPosition(safeBeat * 4);
  };

  // ✅ 60fps zero-rerender ghost transport preview when hovering or scrubbing TimelineRuler
  const handleTimelineHover = useCallback((preview) => {
    const lineEl = ghostPlayheadRef.current;
    const rulerEl = rulerGhostPlayheadRef.current;
    const badgeEl = rulerGhostBadgeRef.current;
    if (!lineEl && !rulerEl && !badgeEl) return;

    const visibleWidth = canvasContainerRef.current?.clientWidth || viewportRef.current?.width || 0;
    if (!preview || !Number.isFinite(preview.screenX) || visibleWidth <= 0 || preview.screenX < -10 || preview.screenX > visibleWidth + 10) {
      if (lineEl && lineEl.style.display !== 'none') lineEl.style.display = 'none';
      if (rulerEl && rulerEl.style.display !== 'none') rulerEl.style.display = 'none';
      if (badgeEl && badgeEl.style.display !== 'none') badgeEl.style.display = 'none';
      return;
    }

    const x = Math.round(preview.screenX);
    const transform = `translate3d(${x}px, 0, 0)`;
    const scrubbingAttr = preview.isScrubbing ? 'true' : 'false';

    if (lineEl) {
      lineEl.style.transform = transform;
      lineEl.dataset.scrubbing = scrubbingAttr;
      if (lineEl.style.display !== 'block') lineEl.style.display = 'block';
    }
    if (rulerEl) {
      rulerEl.style.transform = transform;
      rulerEl.dataset.scrubbing = scrubbingAttr;
      if (rulerEl.style.display !== 'block') rulerEl.style.display = 'block';
    }
    if (badgeEl) {
      const label = preview.label || '';
      if (badgeEl.textContent !== label) badgeEl.textContent = label;
      const flipLeft = x > visibleWidth - 96;
      const badgeX = flipLeft ? Math.max(4, x - 6) : Math.min(visibleWidth - 6, x + 8);
      badgeEl.style.transform = flipLeft
        ? `translate3d(${badgeX}px, 0, 0) translateX(-100%)`
        : `translate3d(${badgeX}px, 0, 0)`;
      badgeEl.dataset.scrubbing = scrubbingAttr;
      if (badgeEl.style.display !== 'flex') badgeEl.style.display = 'flex';
    }
  }, []);

  // Context menu handlers
  const handleContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();

    // Suppress context menu if right-drag sweep-delete was just performed
    if (rightDragRef.current?.swept || performance.now() <= suppressContextMenuUntilRef.current) {
      suppressContextMenuUntilRef.current = 0;
      if (rightDragRef.current) {
        endRightDragSweep(false);
      }
      return;
    }

    // Disable context menu while actively holding right-drag sweep-erase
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
      // Quick right-click on empty space: simply close any open context menu (never switch to sticky delete mode!)
      setContextMenu(null);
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
    // Releasing right-click anywhere on window immediately exits sweep-erase without touching activeTool.
    if (e.button === 2) {
      const canvasRect = canvasContainerRef.current?.getBoundingClientRect();
      const startLocalX = canvasRect ? e.clientX - canvasRect.left : -1;
      const startLocalY = canvasRect ? e.clientY - canvasRect.top : -1;
      rightDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startLocalX,
        startLocalY,
        prevLocalX: startLocalX,
        prevLocalY: startLocalY,
        swept: false,
        erasedIds: new Set()
      };
      attachRightDragWindowListeners();
      return;
    }

    // Check explicit Delete tool BEFORE clipInteraction.handleMouseDown so it doesn't start drag/marquee
    if (activeTool === 'delete' && e.button === 0) {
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
            if (springToolRef.current) springToolRef.current.acted = true;
            removeClipsWithEffect([clip.id]);
          }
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
    // Safety guard: if right mouse button was released outside our window, exit sweep-erase immediately
    if ((rightDragRef.current || deletionMode) && (e.buttons & 2) === 0) {
      endRightDragSweep(Boolean(rightDragRef.current?.swept));
    }

    // FL Studio style right-click + drag sweep-erase gesture (works directly from ANY tool, exits immediately on release!)
    if ((e.buttons & 2) === 2) {
      const rd = rightDragRef.current;
      const canvasRect = canvasContainerRef.current?.getBoundingClientRect();
      const localX = canvasRect ? e.clientX - canvasRect.left : -1;
      const localY = canvasRect ? e.clientY - canvasRect.top : -1;

      if (rd && !rd.swept && Math.hypot(e.clientX - rd.startX, e.clientY - rd.startY) > 5) {
        rd.swept = true;
        setContextMenu(null);
        setDeletionMode(true);
        showHud('Sweep Erase');

        // Seed sweep trail at drag start so the crimson stroke starts cleanly
        if (rd.startLocalX >= 0 && rd.startLocalY >= 0) {
          sweepTrailRef.current.push({ x: rd.startLocalX, y: rd.startLocalY, t: performance.now() });
          startFxAnimation();
        }
      }

      if (rd?.swept && canvasRect) {
        const now = performance.now();
        const prevX = rd.prevLocalX >= 0 ? rd.prevLocalX : localX;
        const prevY = rd.prevLocalY >= 0 ? rd.prevLocalY : localY;

        // Sample along the stroke segment every 12px so rapid mouse sweeps never skip narrow clips
        const dist = Math.hypot(localX - prevX, localY - prevY);
        const steps = Math.max(1, Math.ceil(dist / 12));
        for (let s = 0; s <= steps; s++) {
          const ratio = s / steps;
          const sx = prevX + (localX - prevX) * ratio;
          const sy = prevY + (localY - prevY) * ratio;
          if (sx < 0 || sy < 0 || sx > canvasRect.width || sy > canvasRect.height) continue;

          const hit = findLiveClipAtLocalPoint(sx, sy);
          if (hit && !hit.track?.locked && !hit.clip.locked && !rd.erasedIds.has(hit.clip.id)) {
            rd.erasedIds.add(hit.clip.id);
            removeClipsWithEffect([hit.clip.id]);
          }
        }

        if (localX >= 0 && localY >= 0 && localX <= canvasRect.width && localY <= canvasRect.height) {
          sweepTrailRef.current.push({ x: localX, y: localY, t: now });
          if (sweepTrailRef.current.length > 42) {
            sweepTrailRef.current.shift();
          }
          startFxAnimation();
        }

        rd.prevLocalX = localX;
        rd.prevLocalY = localY;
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
    // Exit right-drag sweep-erase immediately on right-click release (never leaves delete mode stuck!)
    if (e.button === 2) {
      endRightDragSweep(Boolean(rightDragRef.current?.swept));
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
          onHoverBeat={handleTimelineHover}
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
        {/* 60fps GPU-composited ghost transport preview on ruler hover/scrub */}
        <div
          ref={rulerGhostPlayheadRef}
          className="arr-v2-ruler-ghost-playhead"
          data-scrubbing="false"
          style={{ display: 'none' }}
        />
        <div
          ref={rulerGhostBadgeRef}
          className="arr-v2-ruler-ghost-badge"
          data-scrubbing="false"
          style={{ display: 'none' }}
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
              const p = patterns[patternId];
              const beats = (p?.settings?.length || p?.length || 64) / 4;
              quickInsert(beats, p?.name || patternId, (trackId, startTime) =>
                addPatternClip(trackId, startTime, patternId, beats, 'default-instrument', p?.name || patternId));
            }}
            onQuickInsertAudio={(sample) => {
              if (!sample?.assetId) return;
              const beats = sample.durationBeats || 16;
              quickInsert(beats, sample.name || 'Audio Clip', (trackId, startTime) =>
                useArrangementStore.getState().addArrangementAudioClip(trackId, startTime, sample.assetId, beats, sample.name || 'Audio Clip'));
            }}
            onQuickRenderPattern={handleQuickRenderPattern}
            renderingPatternId={renderingPatternId}
            isConsolidating={isConsolidating}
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
          {tracks.map((track, index) => {
            const trackClips = clips.filter(c => c.trackId === track.id && !c.muted);
            const frozenTrackClips = trackClips.filter(c => c.isFrozen && c.frozenSource);
            const isTrackFrozen = trackClips.length > 0 && frozenTrackClips.length === trackClips.length;
            return (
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
                hasClips={trackClips.length > 0}
                isTrackFrozen={isTrackFrozen}
                isConsolidating={isConsolidating}
                onConsolidateTrack={(openOptions) => handleQuickConsolidateTrack(track.id, openOptions)}
                onUnfreezeTrack={isTrackFrozen ? () => {
                  frozenTrackClips.forEach(fc => handleUnfreezeClip(fc.id));
                } : null}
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
            );
          })}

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
              isHandPanning ? CURSORS.grab :
                (deletionMode || activeTool === 'delete') ? CURSORS.erase :
                  activeTool === 'split' ? CURSORS.slice :
                    activeTool === 'draw' ? CURSORS.draw :
                      activeInteractionMode === 'marquee' ? CURSORS.crosshair :
                        dragGhosts?.[0]?.isClone ? CURSORS.copy :
                          dragGhosts ? CURSORS.grabbing :
                            resizeGhosts ? (resizeGhosts[0]?.handle === 'left' ? CURSORS.resizeW : CURSORS.resizeE) :
                              fadeGhosts ? CURSORS.fade :
                                gainGhosts ? CURSORS.gain :
                                  hoveredHandle?.handle === 'fadeIn' || hoveredHandle?.handle === 'fadeOut' ? CURSORS.fade :
                                    hoveredHandle?.handle === 'gain' ? CURSORS.gain :
                                      hoveredHandle?.handle === 'left' ? CURSORS.resizeW :
                                        hoveredHandle?.handle === 'right' ? CURSORS.resizeE :
                                          hoveredHandle ? CURSORS.resizeEW :
                                            hoveredClipId ? CURSORS.grab :
                                              CURSORS.default
          }}
          onContextMenu={handleContextMenu}
        >
          <canvas ref={gridCanvasRef} className="arr-v2-canvas arr-v2-canvas-grid" />
          <canvas ref={clipsCanvasRef} className="arr-v2-canvas arr-v2-canvas-clips" />
          <canvas ref={handlesCanvasRef} className="arr-v2-canvas arr-v2-canvas-handles" />
          <canvas ref={fxCanvasRef} className="arr-v2-canvas arr-v2-canvas-fx" />

          {/* 60fps GPU-composited ghost transport preview needle across all tracks */}
          <div
            ref={ghostPlayheadRef}
            className="arr-v2-ghost-playhead"
            data-scrubbing="false"
            style={{ display: 'none' }}
          />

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
        isConsolidating={isConsolidating}
        onUpdateClip={(clipId, updates) => updateClip(clipId, updates)}
        onToggleMute={(ids) => toggleClipsMute(ids)}
        onDuplicate={() => {
          const newIds = duplicateClips(selectedClipIds);
          useArrangementStore.getState().setArrangementSelection(newIds);
        }}
        onDelete={() => removeClipsWithEffect(selectedClipIds)}
        onMakeUnique={(clipId) => {
          const newPatId = makeClipUnique(clipId);
          const newName = newPatId ? useArrangementStore.getState().patterns?.[newPatId]?.name : null;
          showHud(newName ? `Unique: ${newName}` : 'Made Unique');
        }}
        onConsolidateQuick={(ids) => handleQuickConsolidateClips(ids)}
        onConsolidateOptions={(ids) => {
          const selClips = clips.filter(c => ids.includes(c.id) && !c.muted);
          if (selClips.length === 0) return;
          const distinctTracks = new Set(selClips.map(c => c.trackId));
          handleOpenConsolidateModal({
            targetType: 'clips',
            clipIds: selClips.map(c => c.id),
            title: selClips.length === 1
              ? `Audio Clip'e Çevir: ${selClips[0].name || 'Clip'}`
              : `Seçimi Birleştir (${selClips.length} clip)`,
            subtitle: '1:1 ses kalitesi + CPU tasarrufu · Unfreeze veya Ctrl+Z ile geri alınabilir',
            defaultPlacement: distinctTracks.size > 1 ? 'mute_and_new_track' : 'replace'
          });
        }}
        onUnfreeze={(clipId) => handleUnfreezeClip(clipId)}
        onOpenEditor={(clip) => handleClipDoubleClick(clip)}
        onColorChange={(color) => {
          asOneUndoStep(() => selectedClipIds.forEach(clipId => updateClip(clipId, { color })));
        }}
      />

      {/* Context Menu */}
      {contextMenu && (() => {
        const menuClips = clips.filter(c => contextMenu.clipIds.includes(c.id));
        const firstClip = menuClips[0];
        const distinctTracks = new Set(menuClips.map(c => c.trackId));
        return (
          <ClipContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            clipIds={contextMenu.clipIds}
            isPatternClip={firstClip?.type === 'pattern'}
            isFrozenClip={Boolean(firstClip?.isFrozen)}
            canUnfreeze={Boolean(firstClip?.isFrozen && firstClip?.frozenSource)}
            isMuted={menuClips.some(c => c.muted)}
            isConsolidating={isConsolidating}
            hasClipboard={clipboard && clipboard.length > 0}
            onCopy={copySelection}
            onCut={cutSelectionWithEffect}
            onPaste={() => paste(getLiveBeat())}
            onDelete={() => removeClipsWithEffect(contextMenu.clipIds)}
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
            onConsolidateQuick={() => handleQuickConsolidateClips(contextMenu.clipIds)}
            onConsolidateOptions={() => handleOpenConsolidateModal({
              targetType: 'clips',
              clipIds: contextMenu.clipIds,
              title: menuClips.length === 1
                ? `Audio Clip'e Çevir: ${firstClip?.name || 'Clip'}`
                : `Seçimi Birleştir (${menuClips.length} clip)`,
              subtitle: '1:1 ses kalitesi + CPU tasarrufu · Unfreeze ile geri alınabilir',
              defaultPlacement: distinctTracks.size > 1 ? 'mute_and_new_track' : 'replace'
            })}
            onUnfreeze={firstClip?.isFrozen && firstClip?.frozenSource ? () => handleUnfreezeClip(firstClip.id) : null}
            onOpenEditor={firstClip ? () => handleClipDoubleClick(firstClip) : null}
            onRename={handleRenameClip}
            onColorChange={(color) => {
              asOneUndoStep(() => contextMenu.clipIds.forEach(clipId => updateClip(clipId, { color })));
            }}
            onClose={() => setContextMenu(null)}
          />
        );
      })()}

      {/* FL Studio-Style Consolidate Options Modal (Ctrl+Alt+C) */}
      <ConsolidateModal
        isOpen={Boolean(consolidateModal)}
        targetType={consolidateModal?.targetType || 'clips'}
        title={consolidateModal?.title || 'Audio Clip\'e Çevir'}
        subtitle={consolidateModal?.subtitle || ''}
        defaultPlacement={consolidateModal?.defaultPlacement || 'replace'}
        isRendering={isConsolidating}
        progress={consolidateProgress}
        error={consolidateError}
        onConfirm={handleConfirmConsolidateModal}
        onClose={() => setConsolidateModal(null)}
      />
    </div>
  );
}

export default ArrangementPanelV2;
