/**
 * 🎯 CLIP INTERACTION HOOK
 *
 * Handles all clip interactions in ArrangementV2 with proper hierarchy:
 *
 * INTERACTION PRIORITY (high → low):
 * 1. Resize handles (not yet implemented)
 * 2. Fade handles (not yet implemented)
 * 3. Clip body drag (move clips)
 * 4. Empty space (marquee selection)
 * 5. Pan (middle mouse - handled by viewport)
 *
 * FEATURES:
 * - Click selection (single, multi with shift/ctrl)
 * - Drag & drop clips (move between tracks/time)
 * - Marquee selection (drag empty area)
 * - Snap to grid
 * - Multi-clip drag (selected clips move together)
 * - Hover detection
 */

import { useState, useCallback, useRef, useEffect } from 'react';
// ✅ PHASE 1: Store Consolidation - Use unified store
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { snapToGrid } from '../renderers/gridRenderer';

// ============================================================================
// CONSTANTS
// ============================================================================

const MARQUEE_MIN_SIZE = 5; // Minimum pixels to trigger marquee selection
const DRAG_THRESHOLD = 3; // Pixels moved before starting drag
const RESIZE_HANDLE_WIDTH = 9; // Pixels for resize handle hit area (clamped on narrow clips)
const MIN_CLIP_DURATION = 0.25; // Minimum clip duration in beats (1/16 note)
const FADE_HANDLE_SIZE = 16; // Crisp top-corner fade handle hit region (keeps clip body easy to grab!)
const GAIN_HANDLE_BASE_RADIUS = 9; // Base radius for gain handle at 1x zoom
const GAIN_HANDLE_MIN_RADIUS = 6; // Minimum radius when zoomed out
const MIN_GAIN_DB = -12; // Minimum gain in dB
const MAX_GAIN_DB = 12; // Maximum gain in dB

// ============================================================================
// HOOK
// ============================================================================

/**
 * Custom hook for clip interactions
 */
export function useClipInteraction(
  viewport,
  tracks,
  clips,
  constants,
  dimensions,
  toolbarHeight = 0,
  leftOffset = 200,
  onClipDoubleClick = null,
  containerRef = null
) {
  const [marqueeBox, setMarqueeBox] = useState(null); // { x, y, width, height, mode, matchedIds, startBeat, endBeat }
  const [hoveredClipId, setHoveredClipId] = useState(null);
  const [hoveredHandle, setHoveredHandle] = useState(null); // { clipId, handle: 'left' | 'right' | 'fadeIn' | 'fadeOut' | 'gain' }
  const [dragGhosts, setDragGhosts] = useState(null); // Array of {clipId, x, y, width, height, ...}
  const [resizeGhosts, setResizeGhosts] = useState(null); // Array of ghosts for multi-resize
  const [fadeGhosts, setFadeGhosts] = useState(null); // Array of ghosts for fade manipulation
  const [gainGhosts, setGainGhosts] = useState(null); // Array of ghosts for gain manipulation
  const [activeInteractionMode, setActiveInteractionMode] = useState('idle'); // React mirror for window capture & cursors

  // ✅ PHASE 1: Store Consolidation - Use unified store
  const setSelection = useArrangementStore(state => state.setArrangementSelection);
  const addToSelection = useArrangementStore(state => state.addToArrangementSelection);
  const toggleSelection = useArrangementStore(state => state.toggleArrangementSelection);
  const clearSelection = useArrangementStore(state => state.clearArrangementSelection);
  const selectedClipIds = useArrangementStore(state => state.selectedClipIds);
  const updateClip = useArrangementStore(state => state.updateArrangementClip);
  const asOneUndoStep = useArrangementStore(state => state.asOneUndoStep);
  const addClip = useArrangementStore(state => state.addArrangementClip);
  const snapSize = useArrangementStore(state => state.snapSize);
  const snapEnabled = useArrangementStore(state => state.snapEnabled);

  // Double-click detection (for clip bodies AND fade/gain handle resets)
  const lastClickRef = useRef({ time: 0, clipId: null });
  const lastHandleClickRef = useRef({ time: 0, clipId: null, handle: null });

  // ✅ FIX: Track if double-click was handled (for preventing other interactions)
  const doubleClickHandledRef = useRef(false);

  // Live ghost refs so window-level mouseup always commits the latest ghosts without stale closures
  const dragGhostsRef = useRef(null);
  const resizeGhostsRef = useRef(null);
  const fadeGhostsRef = useRef(null);
  const gainGhostsRef = useRef(null);

  // Interaction state machine
  const interactionStateRef = useRef({
    mode: 'idle', // 'idle' | 'dragging' | 'resizing' | 'fading' | 'gaining' | 'marquee'

    // Marquee state
    marqueeStartX: 0,
    marqueeStartY: 0,
    marqueeBaseSelection: [], // Snapshot of selection when lasso began (enables true Shift-add & Ctrl-toggle!)
    marqueeMode: 'replace', // 'replace' | 'add' | 'toggle'

    // Drag state
    draggedClipIds: [],
    dragStartCanvasX: 0,
    dragStartCanvasY: 0,
    dragStartScreenX: 0,
    dragStartScreenY: 0,
    originalClipStates: new Map(), // Map<clipId, {trackId, startTime, duration}>
    hasMoved: false, // Track if drag threshold exceeded
    pendingSoloSelectClipId: null, // Narrow multi-selection to clicked clip on mouseup if no drag occurred
    isAltClone: false,

    // Resize state
    resizingClipIds: [], // Array of clip IDs being resized together
    resizeHandle: null, // 'left' | 'right'
    resizeStartCanvasX: 0,
    resizeStartScreenX: 0,

    // Fade state
    fadingClipIds: [], // Array of clip IDs being faded together
    fadeHandle: null, // 'fadeIn' | 'fadeOut'
    fadeStartCanvasX: 0,
    fadeStartScreenX: 0,
    originalFadeStates: new Map(), // Map<clipId, {fadeIn, fadeOut}>

    // Gain state
    gainingClipIds: [], // Array of clip IDs being gained together
    gainStartCanvasY: 0,
    gainStartScreenY: 0,
    originalGainStates: new Map(), // Map<clipId, {gain}>
  });

  // ============================================================================
  // HELPER FUNCTIONS
  // ============================================================================

  /**
   * Convert screen coordinates to canvas coordinates
   */
  const screenToCanvas = useCallback((screenX, screenY) => {
    // Protect against NaN in viewport scroll values
    const scrollX = isFinite(viewport.scrollX) ? viewport.scrollX : 0;
    const scrollY = isFinite(viewport.scrollY) ? viewport.scrollY : 0;

    const canvasX = screenX - leftOffset + scrollX;
    const canvasY = screenY - constants.TIMELINE_HEIGHT + scrollY;

    return { x: canvasX, y: canvasY };
  }, [viewport, constants]);

  /**
   * Check if position is over a resize handle
   * Returns { clip, handle } or null
   */
  const findResizeHandleAtPosition = useCallback((canvasX, canvasY) => {
    // Find track first
    const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
    if (trackIndex < 0 || trackIndex >= tracks.length) return null;

    const track = tracks[trackIndex];
    if (!track) return null;

    // Check if Y is within clip area
    const trackY = trackIndex * dimensions.trackHeight;
    const clipAreaY = trackY + 4;
    const clipAreaHeight = dimensions.trackHeight - 8;
    if (canvasY < clipAreaY || canvasY > clipAreaY + clipAreaHeight) return null;

    // Find clip in this track (topmost visually rendered clip wins!)
    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;

    for (let i = clips.length - 1; i >= 0; i--) {
      const clip = clips[i];
      if (clip.trackId !== track.id) continue;

      const clipStartX = clip.startTime * constants.PIXELS_PER_BEAT * zoomX;
      const clipWidth = clip.duration * constants.PIXELS_PER_BEAT * zoomX;
      const clipEndX = clipStartX + clipWidth;

      if (canvasX < clipStartX - 2 || canvasX > clipEndX + 2) continue;

      // Clamp handle width on narrow clips so body remains grabbable!
      const handleW = Math.min(RESIZE_HANDLE_WIDTH, Math.max(4, clipWidth * 0.25));

      // Check left handle (avoid top corner fade zone on audio clips)
      if (canvasX >= clipStartX - 2 && canvasX <= clipStartX + handleW) {
        if (clip.type === 'audio' && clipWidth >= 40 && canvasY <= clipAreaY + FADE_HANDLE_SIZE) {
          continue; // Yield top-left corner to Fade In handle
        }
        return { clip, handle: 'left' };
      }

      // Check right handle (avoid top corner fade zone on audio clips)
      if (canvasX >= clipEndX - handleW && canvasX <= clipEndX + 2) {
        if (clip.type === 'audio' && clipWidth >= 40 && canvasY <= clipAreaY + FADE_HANDLE_SIZE) {
          continue; // Yield top-right corner to Fade Out handle
        }
        return { clip, handle: 'right' };
      }
    }

    return null;
  }, [tracks, clips, dimensions, constants, viewport]);

  /**
   * Find fade handle at position (for audio clips only)
   * Crisp top-corner studio diamond handles (positioned at current fade offset or corner!)
   * Returns { clip, handle } or null
   */
  const findFadeHandleAtPosition = useCallback((canvasX, canvasY) => {
    const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
    if (trackIndex < 0 || trackIndex >= tracks.length) return null;

    const track = tracks[trackIndex];
    if (!track) return null;

    const trackY = trackIndex * dimensions.trackHeight;
    const clipAreaY = trackY + 4;
    const clipAreaHeight = dimensions.trackHeight - 8;

    // Fade handles live cleanly in the top 18px strip so the clip body stays effortless to drag
    const fadeZoneH = Math.min(20, clipAreaHeight * 0.36);
    if (canvasY < clipAreaY - 2 || canvasY > clipAreaY + fadeZoneH) return null;

    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    const pxPerBeat = constants.PIXELS_PER_BEAT * zoomX;

    for (let i = clips.length - 1; i >= 0; i--) {
      const clip = clips[i];
      if (clip.trackId !== track.id) continue;
      if (clip.type !== 'audio') continue;

      const clipStartX = clip.startTime * pxPerBeat;
      const clipWidth = clip.duration * pxPerBeat;
      const clipEndX = clipStartX + clipWidth;
      if (clipWidth < 36) continue;
      if (canvasX < clipStartX - 2 || canvasX > clipEndX + 2) continue;

      const fadeInPx = Math.min((clip.fadeIn || 0) * pxPerBeat, clipWidth / 2);
      const fadeOutPx = Math.min((clip.fadeOut || 0) * pxPerBeat, clipWidth / 2);

      // Hit either the current fade-in diamond anchor OR the top-left corner when fadeIn === 0
      const fadeInAnchorX = clipStartX + Math.max(6, fadeInPx);
      if (Math.abs(canvasX - fadeInAnchorX) <= 10 || (fadeInPx < 4 && canvasX <= clipStartX + FADE_HANDLE_SIZE)) {
        return { clip, handle: 'fadeIn' };
      }

      // Hit either the current fade-out diamond anchor OR the top-right corner when fadeOut === 0
      const fadeOutAnchorX = clipEndX - Math.max(6, fadeOutPx);
      if (Math.abs(canvasX - fadeOutAnchorX) <= 10 || (fadeOutPx < 4 && canvasX >= clipEndX - FADE_HANDLE_SIZE)) {
        return { clip, handle: 'fadeOut' };
      }
    }

    return null;
  }, [tracks, clips, dimensions, constants, viewport]);

  /**
   * Find gain handle at position (for audio clips only)
   * Gain handle is a sleek pill/dot in bottom-center of audio clips
   * Returns { clip, handle } or null
   */
  const findGainHandleAtPosition = useCallback((canvasX, canvasY) => {
    const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
    if (trackIndex < 0 || trackIndex >= tracks.length) return null;

    const track = tracks[trackIndex];
    if (!track) return null;

    const trackY = trackIndex * dimensions.trackHeight;
    const clipAreaY = trackY + 4;
    const clipAreaHeight = dimensions.trackHeight - 8;

    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    const handleRadius = Math.max(GAIN_HANDLE_MIN_RADIUS, GAIN_HANDLE_BASE_RADIUS * Math.sqrt(zoomX));

    for (let i = clips.length - 1; i >= 0; i--) {
      const clip = clips[i];
      if (clip.trackId !== track.id) continue;
      if (clip.type !== 'audio') continue;

      const clipStartX = clip.startTime * constants.PIXELS_PER_BEAT * zoomX;
      const clipWidth = clip.duration * constants.PIXELS_PER_BEAT * zoomX;
      const clipEndX = clipStartX + clipWidth;
      if (clipWidth < 44) continue;
      if (canvasX < clipStartX || canvasX > clipEndX) continue;

      const handleX = clipStartX + clipWidth / 2;
      const handleY = clipAreaY + clipAreaHeight - 12;

      const dx = canvasX - handleX;
      const dy = canvasY - handleY;
      if (Math.abs(dx) <= Math.max(handleRadius + 4, 14) && Math.abs(dy) <= handleRadius + 1) {
        return { clip, handle: 'gain' };
      }
    }

    return null;
  }, [tracks, clips, dimensions, constants, viewport]);

  /**
   * Find clip at given canvas coordinates (topmost rendered clip first!)
   */
  const findClipAtPosition = useCallback((canvasX, canvasY) => {
    const trackIndex = Math.floor(canvasY / dimensions.trackHeight);
    if (trackIndex < 0 || trackIndex >= tracks.length) return null;

    const track = tracks[trackIndex];
    if (!track) return null;

    const trackY = trackIndex * dimensions.trackHeight;
    const clipAreaY = trackY + 4;
    const clipAreaHeight = dimensions.trackHeight - 8;
    if (canvasY < clipAreaY || canvasY > clipAreaY + clipAreaHeight) return null;

    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    const beatsX = canvasX / (constants.PIXELS_PER_BEAT * zoomX);

    for (let i = clips.length - 1; i >= 0; i--) {
      const clip = clips[i];
      if (clip.trackId !== track.id) continue;

      const clipEndBeat = clip.startTime + clip.duration;
      if (beatsX >= clip.startTime && beatsX <= clipEndBeat) {
        return clip;
      }
    }

    return null;
  }, [tracks, clips, dimensions, constants, viewport]);

  /**
   * Get all clips inside marquee box (exact visual clip bounds including 4px track padding!)
   */
  const getClipsInMarquee = useCallback((box) => {
    const clipsInBox = [];
    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;

    clips.forEach(clip => {
      const trackIndex = tracks.findIndex(t => t.id === clip.trackId);
      if (trackIndex < 0) return;

      const clipX = clip.startTime * constants.PIXELS_PER_BEAT * zoomX;
      const clipY = trackIndex * dimensions.trackHeight + 4;
      const clipWidth = clip.duration * constants.PIXELS_PER_BEAT * zoomX;
      const clipHeight = dimensions.trackHeight - 8;

      if (
        clipX < box.x + box.width &&
        clipX + clipWidth > box.x &&
        clipY < box.y + box.height &&
        clipY + clipHeight > box.y
      ) {
        clipsInBox.push(clip.id);
      }
    });

    return clipsInBox;
  }, [clips, tracks, dimensions, constants, viewport]);

  /**
   * Start dragging clips
   * @param {string} clickedClipId - The clip that was clicked (will be included in drag)
   */
  const startDrag = useCallback((clickedClipId, canvasX, canvasY, screenX, screenY, isAltClone = false, pendingSoloSelectClipId = null) => {
    const state = interactionStateRef.current;

    // Determine which clips to drag
    let clipsToDrag;
    if (selectedClipIds.includes(clickedClipId)) {
      clipsToDrag = selectedClipIds;
    } else {
      clipsToDrag = [clickedClipId];
    }

    // Filter out clips on locked tracks (unless Alt-cloning)
    if (!isAltClone) {
      clipsToDrag = clipsToDrag.filter(id => {
        const c = clips.find(cl => cl.id === id);
        if (!c || c.locked) return false;
        const tr = tracks.find(t => t.id === c.trackId);
        return !tr?.locked;
      });
    }

    if (clipsToDrag.length === 0) return;

    // Store original positions
    const originalStates = new Map();
    clipsToDrag.forEach(clipId => {
      const clip = clips.find(c => c.id === clipId);
      if (clip) {
        originalStates.set(clipId, {
          trackId: clip.trackId,
          startTime: clip.startTime
        });
      }
    });

    // Update state
    state.mode = 'dragging';
    state.isAltClone = isAltClone;
    state.pendingSoloSelectClipId = pendingSoloSelectClipId;
    state.draggedClipIds = clipsToDrag;
    state.dragStartCanvasX = canvasX;
    state.dragStartCanvasY = canvasY;
    state.dragStartScreenX = screenX;
    state.dragStartScreenY = screenY;
    state.originalClipStates = originalStates;
    state.hasMoved = false;
    setActiveInteractionMode('dragging');
  }, [selectedClipIds, clips, tracks]);

  /**
   * Update drag position (supports live Alt-clone toggling mid-drag & Shift snap bypass!)
   */
  const updateDrag = useCallback((canvasX, canvasY, screenX, screenY, bypassSnap = false, altKeyHeld = null) => {
    const state = interactionStateRef.current;
    if (state.mode !== 'dragging') return;

    // Check if drag threshold exceeded
    const dx = screenX - state.dragStartScreenX;
    const dy = screenY - state.dragStartScreenY;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (!state.hasMoved && distance < DRAG_THRESHOLD) {
      return; // Don't start drag until threshold exceeded
    }

    state.hasMoved = true;
    state.pendingSoloSelectClipId = null;
    if (altKeyHeld !== null) {
      state.isAltClone = Boolean(altKeyHeld);
    }

    // Calculate delta in canvas space
    const deltaCanvasX = canvasX - state.dragStartCanvasX;
    const deltaCanvasY = canvasY - state.dragStartCanvasY;

    // Convert delta to beats and tracks
    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    const deltaBeats = deltaCanvasX / (constants.PIXELS_PER_BEAT * zoomX);
    const deltaTracks = Math.round(deltaCanvasY / dimensions.trackHeight);

    // Build ghost clips for visual feedback
    const ghosts = [];
    state.draggedClipIds.forEach(clipId => {
      const clip = clips.find(c => c.id === clipId);
      const originalState = state.originalClipStates.get(clipId);
      if (!clip || !originalState) return;

      // Calculate new position
      let newStartTime = originalState.startTime + deltaBeats;

      // Apply snap to grid (Shift temporarily bypasses snap!)
      newStartTime = snapToGrid(newStartTime, snapSize, snapEnabled && !bypassSnap);

      // Clamp to non-negative
      newStartTime = Math.max(0, newStartTime);

      // Calculate new track (prevent dropping onto locked tracks)
      const originalTrack = tracks.find(t => t.id === originalState.trackId);
      const originalTrackIndex = originalTrack ? tracks.indexOf(originalTrack) : 0;
      let newTrackIndex = originalTrackIndex + deltaTracks;
      newTrackIndex = Math.max(0, Math.min(tracks.length - 1, newTrackIndex));
      let newTrack = tracks[newTrackIndex];
      if (newTrack?.locked && originalTrack && !originalTrack.locked) {
        newTrack = originalTrack;
        newTrackIndex = originalTrackIndex;
      }

      if (!newTrack) return;

      // Calculate visual position
      const x = newStartTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const y = newTrackIndex * dimensions.trackHeight;
      const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const height = dimensions.trackHeight;

      ghosts.push({
        clipId,
        clip,
        newTrackId: newTrack.id,
        newStartTime,
        deltaBeats: newStartTime - originalState.startTime,
        isClone: !!state.isAltClone,
        x,
        y,
        width,
        height
      });
    });

    dragGhostsRef.current = ghosts;
    setDragGhosts(ghosts);
  }, [clips, tracks, dimensions, constants, viewport, snapSize, snapEnabled]);

  /**
   * Commit drag operation (move or Alt+Drag clone; narrows selection if user clicked without dragging)
   */
  const commitDrag = useCallback(() => {
    const state = interactionStateRef.current;
    if (state.mode !== 'dragging' || !state.hasMoved) {
      if (state.pendingSoloSelectClipId) {
        setSelection([state.pendingSoloSelectClipId]);
      }
      state.mode = 'idle';
      state.isAltClone = false;
      state.pendingSoloSelectClipId = null;
      dragGhostsRef.current = null;
      setDragGhosts(null);
      setActiveInteractionMode('idle');
      return;
    }

    const currentGhosts = dragGhostsRef.current;
    if (currentGhosts && currentGhosts.length > 0) {
      if (state.isAltClone) {
        const newIds = [];
        asOneUndoStep(() => currentGhosts.forEach(ghost => {
          const { id: _oldId, ...rest } = ghost.clip;
          const createdId = addClip({
            ...rest,
            trackId: ghost.newTrackId,
            startTime: ghost.newStartTime
          });
          if (createdId) newIds.push(createdId);
        }));
        if (newIds.length > 0) {
          setSelection(newIds);
        }
      } else {
        asOneUndoStep(() => currentGhosts.forEach(ghost => {
          updateClip(ghost.clipId, {
            trackId: ghost.newTrackId,
            startTime: ghost.newStartTime
          });
        }));
      }
    }

    state.mode = 'idle';
    state.isAltClone = false;
    state.pendingSoloSelectClipId = null;
    state.draggedClipIds = [];
    state.originalClipStates.clear();
    state.hasMoved = false;
    dragGhostsRef.current = null;
    setDragGhosts(null);
    setActiveInteractionMode('idle');
  }, [updateClip, addClip, setSelection, asOneUndoStep]);

  /**
   * Cancel drag operation
   */
  const cancelDrag = useCallback(() => {
    const state = interactionStateRef.current;
    state.mode = 'idle';
    state.isAltClone = false;
    state.pendingSoloSelectClipId = null;
    state.draggedClipIds = [];
    state.originalClipStates.clear();
    state.hasMoved = false;
    dragGhostsRef.current = null;
    setDragGhosts(null);
    setActiveInteractionMode('idle');
  }, []);

  /**
   * Start resizing clip(s)
   * If clicked clip is selected, resize all selected clips
   * Otherwise, resize only the clicked clip
   */
  const startResize = useCallback((clip, handle, canvasX, screenX) => {
    const state = interactionStateRef.current;

    // Determine which clips to resize
    let clipsToResize;
    if (selectedClipIds.includes(clip.id)) {
      // Resize all selected clips together
      clipsToResize = clips.filter(c => selectedClipIds.includes(c.id));
    } else {
      // Resize only clicked clip
      clipsToResize = [clip];
    }

    state.mode = 'resizing';
    state.resizingClipIds = clipsToResize.map(c => c.id);
    state.resizeHandle = handle;
    state.resizeStartCanvasX = canvasX;
    state.resizeStartScreenX = screenX;
    state.hasMoved = false;
    setActiveInteractionMode('resizing');

    // Store original states for all clips being resized
    state.originalClipStates.clear();
    clipsToResize.forEach(c => {
      state.originalClipStates.set(c.id, {
        startTime: c.startTime,
        duration: c.duration,
        sampleOffset: c.sampleOffset || 0,
        patternOffset: c.patternOffset || 0
      });
    });

    console.log(`Started resizing ${handle} handle for ${clipsToResize.length} clip(s)`);
  }, [clips, selectedClipIds]);

  /**
   * Update resize position for all selected clips
   */
  const updateResize = useCallback((canvasX, screenX, bypassSnap = false) => {
    const state = interactionStateRef.current;
    if (state.mode !== 'resizing') return;

    // Check if drag threshold exceeded
    const dx = screenX - state.resizeStartScreenX;
    if (!state.hasMoved && Math.abs(dx) < DRAG_THRESHOLD) {
      return;
    }

    state.hasMoved = true;

    // Calculate delta in beats
    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    const deltaCanvasX = canvasX - state.resizeStartCanvasX;
    const deltaBeats = deltaCanvasX / (constants.PIXELS_PER_BEAT * zoomX);

    // Build ghosts for all clips being resized
    const ghosts = [];

    state.resizingClipIds.forEach(clipId => {
      const clip = clips.find(c => c.id === clipId);
      if (!clip) return;

      const track = tracks.find(t => t.id === clip.trackId);
      if (!track) return;

      const trackIndex = tracks.indexOf(track);
      const original = state.originalClipStates.get(clipId);
      if (!original) return;

      let newStartTime, newDuration, newSampleOffset, newPatternOffset;

      if (state.resizeHandle === 'left') {
        // Resizing from left: adjust startTime and duration
        newStartTime = original.startTime + deltaBeats;
        newDuration = original.duration - deltaBeats;

        // Apply snap to grid (Shift temporarily bypasses snap!)
        newStartTime = snapToGrid(newStartTime, snapSize, snapEnabled && !bypassSnap);
        newDuration = original.startTime + original.duration - newStartTime;

        // Clamp: can't go before 0
        if (newStartTime < 0) {
          newStartTime = 0;
          newDuration = original.startTime + original.duration;
        }

        // Enforce minimum duration
        if (newDuration < MIN_CLIP_DURATION) {
          newDuration = MIN_CLIP_DURATION;
          newStartTime = original.startTime + original.duration - MIN_CLIP_DURATION;
        }

        // For audio clips: keep audio phase-locked to timeline grid when resizing from left!
        // Never allow dragging left edge earlier than sample start 0.0s (which would shift the audio!).
        if (clip.type === 'audio') {
          const currentBPM = usePlaybackStore.getState().bpm || 140;
          const secondsPerBeat = 60 / currentBPM;
          const origOffsetSec = original.sampleOffset ?? clip.sampleOffset ?? 0;
          const minStartFromSampleZero = Math.max(0, original.startTime - (origOffsetSec / secondsPerBeat));

          if (newStartTime < minStartFromSampleZero) {
            newStartTime = minStartFromSampleZero;
            newDuration = original.startTime + original.duration - newStartTime;
          }

          const startTimeDelta = newStartTime - original.startTime;
          const startTimeDeltaSeconds = startTimeDelta * secondsPerBeat;
          newSampleOffset = Math.max(0, origOffsetSec + startTimeDeltaSeconds);
        }

        // For pattern clips: trim from the left by advancing patternOffset (in 16th-note steps, 4 steps/beat)
        // so notes stay phase-locked to the timeline grid instead of shifting right!
        if (clip.type === 'pattern') {
          const origOffsetSteps = original.patternOffset ?? clip.patternOffset ?? 0;
          const minStartFromPatternZero = Math.max(0, original.startTime - (origOffsetSteps / 4));

          if (newStartTime < minStartFromPatternZero) {
            newStartTime = minStartFromPatternZero;
            newDuration = original.startTime + original.duration - newStartTime;
          }

          const startTimeDeltaBeats = newStartTime - original.startTime;
          newPatternOffset = Math.max(0, origOffsetSteps + (startTimeDeltaBeats * 4));
        } else {
          newPatternOffset = clip.patternOffset;
        }
      } else {
        // Resizing from right: adjust duration only
        newStartTime = original.startTime;
        newDuration = original.duration + deltaBeats;

        // Apply snap to grid (Shift temporarily bypasses snap!)
        const endTime = snapToGrid(newStartTime + newDuration, snapSize, snapEnabled && !bypassSnap);
        newDuration = endTime - newStartTime;

        // Enforce minimum duration
        if (newDuration < MIN_CLIP_DURATION) {
          newDuration = MIN_CLIP_DURATION;
        }

        // No sampleOffset or patternOffset change when resizing from right
        newSampleOffset = original.sampleOffset ?? clip.sampleOffset;
        newPatternOffset = original.patternOffset ?? clip.patternOffset;
      }

      // Build ghost for this clip
      const worldX = newStartTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const worldY = trackIndex * dimensions.trackHeight;
      const width = newDuration * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const height = dimensions.trackHeight;

      ghosts.push({
        clipId: clip.id,
        clip,
        handle: state.resizeHandle,
        newStartTime,
        newDuration,
        newSampleOffset, // Include for audio clips
        newPatternOffset, // ✅ FIX: Include for pattern clips
        x: worldX,
        y: worldY,
        width,
        height
      });
    });

    resizeGhostsRef.current = ghosts;
    setResizeGhosts(ghosts);
  }, [clips, tracks, dimensions, constants, viewport, snapSize, snapEnabled]);

  /**
   * Commit resize operation for all resized clips
   */
  const commitResize = useCallback(() => {
    const state = interactionStateRef.current;
    if (state.mode !== 'resizing' || !state.hasMoved) {
      state.mode = 'idle';
      resizeGhostsRef.current = null;
      setResizeGhosts(null);
      setActiveInteractionMode('idle');
      return;
    }

    // Apply changes to all resized clips
    const currentGhosts = resizeGhostsRef.current;
    if (currentGhosts && currentGhosts.length > 0) {
      asOneUndoStep(() => currentGhosts.forEach(ghost => {
        const updates = {
          startTime: ghost.newStartTime,
          duration: ghost.newDuration
        };

        // For audio clips, update sampleOffset if changed
        if (ghost.clip.type === 'audio' && ghost.newSampleOffset !== undefined) {
          updates.sampleOffset = ghost.newSampleOffset;
        }

        // ✅ FIX: For pattern clips, update patternOffset if changed
        if (ghost.clip.type === 'pattern' && ghost.newPatternOffset !== undefined) {
          updates.patternOffset = ghost.newPatternOffset;
        }

        updateClip(ghost.clipId, updates);
      }));
    }

    // Reset state
    state.mode = 'idle';
    state.resizingClipIds = [];
    state.resizeHandle = null;
    state.originalClipStates.clear();
    state.hasMoved = false;
    resizeGhostsRef.current = null;
    setResizeGhosts(null);
    setActiveInteractionMode('idle');
  }, [updateClip, asOneUndoStep]);

  /**
   * Cancel resize operation
   */
  const cancelResize = useCallback(() => {
    const state = interactionStateRef.current;
    state.mode = 'idle';
    state.resizingClipIds = [];
    state.resizeHandle = null;
    state.originalClipStates.clear();
    state.hasMoved = false;
    resizeGhostsRef.current = null;
    setResizeGhosts(null);
    setActiveInteractionMode('idle');
  }, []);

  /**
   * Start fading clip(s)
   * If clicked clip is selected, fade all selected audio clips
   * Otherwise, fade only the clicked clip
   */
  const startFade = useCallback((clip, handle, canvasX, screenX) => {
    const state = interactionStateRef.current;

    // Determine which clips to fade (only audio clips)
    let clipsToFade;
    if (selectedClipIds.includes(clip.id)) {
      // Fade all selected audio clips together
      clipsToFade = clips.filter(c => selectedClipIds.includes(c.id) && c.type === 'audio');
    } else {
      // Fade only clicked clip
      clipsToFade = [clip];
    }

    state.mode = 'fading';
    state.fadingClipIds = clipsToFade.map(c => c.id);
    state.fadeHandle = handle;
    state.fadeStartCanvasX = canvasX;
    state.fadeStartScreenX = screenX;
    state.hasMoved = false;
    setActiveInteractionMode('fading');

    // Store original fade states
    state.originalFadeStates.clear();
    clipsToFade.forEach(c => {
      state.originalFadeStates.set(c.id, {
        fadeIn: c.fadeIn || 0,
        fadeOut: c.fadeOut || 0
      });
    });

    console.log(`Started fading ${handle} for ${clipsToFade.length} clip(s)`);
  }, [clips, selectedClipIds]);

  /**
   * Update fade for all selected clips
   */
  const updateFade = useCallback((canvasX, screenX) => {
    const state = interactionStateRef.current;
    if (state.mode !== 'fading') return;

    // Check if drag threshold exceeded
    const dx = screenX - state.fadeStartScreenX;
    if (!state.hasMoved && Math.abs(dx) < DRAG_THRESHOLD) {
      return;
    }

    state.hasMoved = true;

    // Calculate delta in beats
    const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
    const deltaCanvasX = canvasX - state.fadeStartCanvasX;
    const deltaBeats = deltaCanvasX / (constants.PIXELS_PER_BEAT * zoomX);

    // Build ghosts for all clips being faded
    const ghosts = [];

    state.fadingClipIds.forEach(clipId => {
      const clip = clips.find(c => c.id === clipId);
      if (!clip) return;

      const track = tracks.find(t => t.id === clip.trackId);
      if (!track) return;

      const trackIndex = tracks.indexOf(track);
      const original = state.originalFadeStates.get(clipId);
      if (!original) return;

      let newFadeIn = original.fadeIn;
      let newFadeOut = original.fadeOut;

      if (state.fadeHandle === 'fadeIn') {
        // Adjust fade in duration
        newFadeIn = original.fadeIn + deltaBeats;

        // Clamp: can't be negative, can't exceed clip duration
        newFadeIn = Math.max(0, Math.min(newFadeIn, clip.duration));
      } else {
        // Dragging right-corner fade-out handle LEFT (negative deltaBeats) INCREASES fade-out duration!
        newFadeOut = original.fadeOut - deltaBeats;

        // Clamp: can't be negative, can't exceed clip duration
        newFadeOut = Math.max(0, Math.min(newFadeOut, clip.duration));
      }

      // Build ghost for this clip
      const worldX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const worldY = trackIndex * dimensions.trackHeight;
      const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const height = dimensions.trackHeight;

      ghosts.push({
        clipId: clip.id,
        clip,
        newFadeIn,
        newFadeOut,
        x: worldX,
        y: worldY,
        width,
        height
      });
    });

    fadeGhostsRef.current = ghosts;
    setFadeGhosts(ghosts);
  }, [clips, tracks, dimensions, constants, viewport]);

  /**
   * Commit fade operation for all faded clips
   */
  const commitFade = useCallback(() => {
    const state = interactionStateRef.current;
    if (state.mode !== 'fading' || !state.hasMoved) {
      state.mode = 'idle';
      fadeGhostsRef.current = null;
      setFadeGhosts(null);
      setActiveInteractionMode('idle');
      return;
    }

    // Apply changes to all faded clips
    const currentGhosts = fadeGhostsRef.current;
    if (currentGhosts && currentGhosts.length > 0) {
      asOneUndoStep(() => currentGhosts.forEach(ghost => {
        updateClip(ghost.clipId, {
          fadeIn: ghost.newFadeIn,
          fadeOut: ghost.newFadeOut
        });
      }));
    }

    // Reset state
    state.mode = 'idle';
    state.fadingClipIds = [];
    state.fadeHandle = null;
    state.originalFadeStates.clear();
    state.hasMoved = false;
    fadeGhostsRef.current = null;
    setFadeGhosts(null);
    setActiveInteractionMode('idle');
  }, [updateClip, asOneUndoStep]);

  /**
   * Cancel fade operation
   */
  const cancelFade = useCallback(() => {
    const state = interactionStateRef.current;
    state.mode = 'idle';
    state.fadingClipIds = [];
    state.fadeHandle = null;
    state.originalFadeStates.clear();
    state.hasMoved = false;
    fadeGhostsRef.current = null;
    setFadeGhosts(null);
    setActiveInteractionMode('idle');
  }, []);

  /**
   * Start adjusting gain for clip(s)
   */
  const startGain = useCallback((clip, canvasY, screenY) => {
    const state = interactionStateRef.current;

    // Determine which clips to adjust gain for
    let clipsToGain;
    if (selectedClipIds.includes(clip.id)) {
      clipsToGain = clips.filter(c => selectedClipIds.includes(c.id) && c.type === 'audio');
    } else {
      clipsToGain = [clip];
    }

    state.mode = 'gaining';
    state.gainingClipIds = clipsToGain.map(c => c.id);
    state.gainStartCanvasY = canvasY;
    state.gainStartScreenY = screenY;
    state.hasMoved = false;
    setActiveInteractionMode('gaining');

    // Store original gain states
    state.originalGainStates.clear();
    clipsToGain.forEach(c => {
      state.originalGainStates.set(c.id, {
        gain: c.gain || 0
      });
    });

    console.log(`Started gain adjust for ${clipsToGain.length} clip(s)`);
  }, [clips, selectedClipIds]);

  /**
   * Update gain for all selected clips (vertical drag)
   */
  const updateGain = useCallback((canvasY, screenY) => {
    const state = interactionStateRef.current;
    if (state.mode !== 'gaining') return;

    // Check if drag threshold exceeded
    const dy = screenY - state.gainStartScreenY;
    if (!state.hasMoved && Math.abs(dy) < DRAG_THRESHOLD) {
      return;
    }

    state.hasMoved = true;

    // Calculate delta in dB (negative Y = increase gain)
    const deltaY = state.gainStartScreenY - screenY; // Inverted
    const deltaDB = (deltaY / 10) * 0.5; // 20px = 1dB

    // Build ghosts for all clips being gained
    const ghosts = [];

    state.gainingClipIds.forEach(clipId => {
      const clip = clips.find(c => c.id === clipId);
      if (!clip) return;

      const track = tracks.find(t => t.id === clip.trackId);
      if (!track) return;

      const trackIndex = tracks.indexOf(track);
      const original = state.originalGainStates.get(clipId);
      if (!original) return;

      let newGain = original.gain + deltaDB;

      // Clamp to min/max
      newGain = Math.max(MIN_GAIN_DB, Math.min(MAX_GAIN_DB, newGain));

      // Build ghost
      const worldX = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const worldY = trackIndex * dimensions.trackHeight;
      const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
      const height = dimensions.trackHeight;

      ghosts.push({
        clipId: clip.id,
        clip,
        newGain,
        x: worldX,
        y: worldY,
        width,
        height
      });
    });

    gainGhostsRef.current = ghosts;
    setGainGhosts(ghosts);
  }, [clips, tracks, dimensions, constants, viewport]);

  /**
   * Commit gain operation
   */
  const commitGain = useCallback(() => {
    const state = interactionStateRef.current;
    if (state.mode !== 'gaining' || !state.hasMoved) {
      state.mode = 'idle';
      gainGhostsRef.current = null;
      setGainGhosts(null);
      setActiveInteractionMode('idle');
      return;
    }

    // Apply changes
    const currentGhosts = gainGhostsRef.current;
    if (currentGhosts && currentGhosts.length > 0) {
      asOneUndoStep(() => currentGhosts.forEach(ghost => {
        updateClip(ghost.clipId, {
          gain: ghost.newGain
        });
      }));
    }

    // Reset state
    state.mode = 'idle';
    state.gainingClipIds = [];
    state.originalGainStates.clear();
    state.hasMoved = false;
    gainGhostsRef.current = null;
    setGainGhosts(null);
    setActiveInteractionMode('idle');
  }, [updateClip, asOneUndoStep]);

  /**
   * Cancel gain operation
   */
  const cancelGain = useCallback(() => {
    const state = interactionStateRef.current;
    state.mode = 'idle';
    state.gainingClipIds = [];
    state.originalGainStates.clear();
    state.hasMoved = false;
    gainGhostsRef.current = null;
    setGainGhosts(null);
    setActiveInteractionMode('idle');
  }, []);

  /**
   * Cancel marquee operation (restores base selection on Escape)
   */
  const cancelMarquee = useCallback(() => {
    const state = interactionStateRef.current;
    if (state.mode === 'marquee') {
      setSelection(state.marqueeBaseSelection || []);
    }
    state.mode = 'idle';
    state.marqueeBaseSelection = [];
    setMarqueeBox(null);
    setActiveInteractionMode('idle');
  }, [setSelection]);

  // ============================================================================
  // EVENT HANDLERS
  // ============================================================================

  /**
   * Handle mouse down on canvas
   */
  const handleMouseDown = useCallback((e) => {
    // Only handle left mouse button
    if (e.button !== 0) return;

    // ✅ FIX: Prevent event from being processed multiple times
    // Check if this event was already handled by checking a custom flag
    if (e._clipInteractionHandled) {
      console.log('⚠️ Event already handled, skipping');
      return;
    }
    e._clipInteractionHandled = true;

    const rect = e.currentTarget.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;

    // Skip if click is on toolbar, timeline or left sidebars
    const totalHeaderHeight = toolbarHeight + constants.TIMELINE_HEIGHT;
    if (screenX < leftOffset || screenY < totalHeaderHeight) {
      return;
    }

    // Convert to canvas coordinates (relative to content area, accounting for scroll)
    const canvasX = screenX - leftOffset + viewport.scrollX;
    const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

    // PRIORITY 1: Check for resize handle (highest priority - small hit area)
    const resizeHandle = findResizeHandleAtPosition(canvasX, canvasY);
    if (resizeHandle) {
      const targetTrack = tracks.find(t => t.id === resizeHandle.clip?.trackId);
      if (!targetTrack?.locked && !resizeHandle.clip?.locked) {
        startResize(resizeHandle.clip, resizeHandle.handle, canvasX, screenX);
      }
      return;
    }

    // PRIORITY 2: Check for fade handle (audio clips only, crisp top corner diamonds)
    const fadeHandle = findFadeHandleAtPosition(canvasX, canvasY);
    if (fadeHandle) {
      const targetTrack = tracks.find(t => t.id === fadeHandle.clip?.trackId);
      if (!targetTrack?.locked && !fadeHandle.clip?.locked) {
        const now = Date.now();
        const prevH = lastHandleClickRef.current;
        if (now - prevH.time < 320 && prevH.clipId === fadeHandle.clip.id && prevH.handle === fadeHandle.handle) {
          // Double-click fade handle -> instant reset to 0!
          updateClip(fadeHandle.clip.id, fadeHandle.handle === 'fadeIn' ? { fadeIn: 0 } : { fadeOut: 0 });
          lastHandleClickRef.current = { time: 0, clipId: null, handle: null };
          return;
        }
        lastHandleClickRef.current = { time: now, clipId: fadeHandle.clip.id, handle: fadeHandle.handle };
        startFade(fadeHandle.clip, fadeHandle.handle, canvasX, screenX);
      }
      return;
    }

    // PRIORITY 3: Check for gain handle (audio clips only, bottom-center pill)
    const gainHandle = findGainHandleAtPosition(canvasX, canvasY);
    if (gainHandle) {
      const targetTrack = tracks.find(t => t.id === gainHandle.clip?.trackId);
      if (!targetTrack?.locked && !gainHandle.clip?.locked) {
        const now = Date.now();
        const prevH = lastHandleClickRef.current;
        if (now - prevH.time < 320 && prevH.clipId === gainHandle.clip.id && prevH.handle === 'gain') {
          // Double-click gain handle -> instant reset to 0.0 dB!
          updateClip(gainHandle.clip.id, { gain: 0 });
          lastHandleClickRef.current = { time: 0, clipId: null, handle: null };
          return;
        }
        lastHandleClickRef.current = { time: now, clipId: gainHandle.clip.id, handle: 'gain' };
        startGain(gainHandle.clip, canvasY, screenY);
      }
      return;
    }

    // PRIORITY 4: Check for clip body (larger hit area)
    const clickedClip = findClipAtPosition(canvasX, canvasY);
    if (clickedClip) {
      // Check for double-click (within 300ms and same clip)
      const now = Date.now();
      const timeSinceLastClick = now - lastClickRef.current.time;
      const isDoubleClick = timeSinceLastClick < 300 && lastClickRef.current.clipId === clickedClip.id;

      if (isDoubleClick && onClipDoubleClick) {
        onClipDoubleClick(clickedClip);
        lastClickRef.current = { time: 0, clipId: null };
        doubleClickHandledRef.current = true;
        return;
      }

      doubleClickHandledRef.current = false;
      lastClickRef.current = { time: now, clipId: clickedClip.id };

      // Clicked on a clip - handle selection then prepare for drag
      const isShiftHeld = e.shiftKey;
      const isCtrlHeld = e.ctrlKey || e.metaKey;

      if (isCtrlHeld) {
        toggleSelection(clickedClip.id);
        return;
      } else if (isShiftHeld) {
        if (!selectedClipIds.includes(clickedClip.id)) {
          addToSelection(clickedClip.id);
        }
        return;
      }

      // Regular click: if already part of a multi-selection, preserve all selected for multi-drag,
      // and narrow down to just this clip on mouseup if the user didn't drag!
      const alreadyInMulti = selectedClipIds.length > 1 && selectedClipIds.includes(clickedClip.id);
      if (!selectedClipIds.includes(clickedClip.id)) {
        setSelection(clickedClip.id);
      }

      startDrag(
        clickedClip.id,
        canvasX,
        canvasY,
        screenX,
        screenY,
        !!e.altKey,
        alreadyInMulti ? clickedClip.id : null
      );
    } else {
      // Clicked on empty area - start lasso / marquee selection
      const isCtrlHeld = e.ctrlKey || e.metaKey;
      const isShiftHeld = e.shiftKey;
      const marqueeMode = isCtrlHeld ? 'toggle' : isShiftHeld ? 'add' : 'replace';
      const baseSelection = marqueeMode === 'replace' ? [] : [...selectedClipIds];

      interactionStateRef.current.mode = 'marquee';
      interactionStateRef.current.marqueeStartX = canvasX;
      interactionStateRef.current.marqueeStartY = canvasY;
      interactionStateRef.current.marqueeMode = marqueeMode;
      interactionStateRef.current.marqueeBaseSelection = baseSelection;
      setActiveInteractionMode('marquee');

      if (marqueeMode === 'replace') {
        clearSelection();
      }

      const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
      const startBeat = Math.max(0, canvasX / (constants.PIXELS_PER_BEAT * zoomX));
      setMarqueeBox({
        x: canvasX,
        y: canvasY,
        width: 0,
        height: 0,
        mode: marqueeMode,
        matchedIds: [],
        startBeat,
        endBeat: startBeat
      });
    }
  }, [
    findResizeHandleAtPosition,
    findFadeHandleAtPosition,
    findGainHandleAtPosition,
    startResize,
    startFade,
    startGain,
    updateClip,
    onClipDoubleClick,
    tracks,
    leftOffset,
    findClipAtPosition,
    selectedClipIds,
    toggleSelection,
    addToSelection,
    setSelection,
    clearSelection,
    startDrag,
    constants,
    viewport,
    toolbarHeight
  ]);

  /**
   * Shared active-gesture pointer update (used by both canvas mousemove AND window mousemove!)
   */
  const processActiveGestureMove = useCallback((screenX, screenY, shiftKey, ctrlOrMetaKey, altKey) => {
    const totalHeaderHeight = toolbarHeight + constants.TIMELINE_HEIGHT;
    const canvasX = Math.max(0, screenX - leftOffset + viewport.scrollX);
    const canvasY = Math.max(0, screenY - totalHeaderHeight + viewport.scrollY);
    const state = interactionStateRef.current;

    if (state.mode === 'gaining') {
      updateGain(canvasY, screenY);
      return true;
    }
    if (state.mode === 'fading') {
      updateFade(canvasX, screenX);
      return true;
    }
    if (state.mode === 'resizing') {
      updateResize(canvasX, screenX, shiftKey);
      return true;
    }
    if (state.mode === 'dragging') {
      updateDrag(canvasX, canvasY, screenX, screenY, shiftKey, altKey);
      return true;
    }
    if (state.mode === 'marquee') {
      const startX = state.marqueeStartX;
      const startY = state.marqueeStartY;
      const zoomX = isFinite(viewport.zoomX) && viewport.zoomX > 0 ? viewport.zoomX : 1;
      const pxPerBeat = constants.PIXELS_PER_BEAT * zoomX;

      const x = Math.min(startX, canvasX);
      const y = Math.min(startY, canvasY);
      const width = Math.abs(canvasX - startX);
      const height = Math.abs(canvasY - startY);

      const liveMode = ctrlOrMetaKey ? 'toggle' : shiftKey ? 'add' : state.marqueeMode;
      const matchedIds = (width > MARQUEE_MIN_SIZE || height > MARQUEE_MIN_SIZE)
        ? getClipsInMarquee({ x, y, width, height })
        : [];

      const newBox = {
        x,
        y,
        width,
        height,
        mode: liveMode,
        matchedIds,
        startBeat: Math.max(0, x / pxPerBeat),
        endBeat: Math.max(0, (x + width) / pxPerBeat)
      };

      setMarqueeBox(newBox);

      if (width > MARQUEE_MIN_SIZE || height > MARQUEE_MIN_SIZE) {
        const base = state.marqueeBaseSelection || [];
        if (liveMode === 'add') {
          setSelection([...new Set([...base, ...matchedIds])]);
        } else if (liveMode === 'toggle') {
          const baseSet = new Set(base);
          const matchSet = new Set(matchedIds);
          const toggled = [];
          baseSet.forEach(id => { if (!matchSet.has(id)) toggled.push(id); });
          matchSet.forEach(id => { if (!baseSet.has(id)) toggled.push(id); });
          setSelection(toggled);
        } else {
          setSelection(matchedIds);
        }
      } else if (liveMode === 'replace') {
        setSelection([]);
      }
      return true;
    }
    return false;
  }, [toolbarHeight, constants, leftOffset, viewport, updateGain, updateFade, updateResize, updateDrag, getClipsInMarquee, setSelection]);

  /**
   * Handle mouse move on canvas
   */
  const handleMouseMove = useCallback((e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;

    // Active gestures are processed even if pointer edges into headers/sidebars!
    if (interactionStateRef.current.mode !== 'idle') {
      processActiveGestureMove(screenX, screenY, !!e.shiftKey, !!(e.ctrlKey || e.metaKey), !!e.altKey);
      return;
    }

    // Skip hover hit-testing if over toolbar, timeline or left sidebars
    const totalHeaderHeight = toolbarHeight + constants.TIMELINE_HEIGHT;
    if (screenX < leftOffset || screenY < totalHeaderHeight) {
      setHoveredClipId(null);
      setHoveredHandle(null);
      return;
    }

    const canvasX = screenX - leftOffset + viewport.scrollX;
    const canvasY = screenY - totalHeaderHeight + viewport.scrollY;

    // Update hover state - check handles in priority order
    const resizeHandle = findResizeHandleAtPosition(canvasX, canvasY);
    if (resizeHandle) {
      setHoveredHandle({ clipId: resizeHandle.clip.id, handle: resizeHandle.handle });
      setHoveredClipId(resizeHandle.clip.id);
    } else {
      const fadeHandle = findFadeHandleAtPosition(canvasX, canvasY);
      if (fadeHandle) {
        setHoveredHandle({ clipId: fadeHandle.clip.id, handle: fadeHandle.handle });
        setHoveredClipId(fadeHandle.clip.id);
      } else {
        const gainHandle = findGainHandleAtPosition(canvasX, canvasY);
        if (gainHandle) {
          setHoveredHandle({ clipId: gainHandle.clip.id, handle: gainHandle.handle });
          setHoveredClipId(gainHandle.clip.id);
        } else {
          setHoveredHandle(null);
          const hoveredClip = findClipAtPosition(canvasX, canvasY);
          setHoveredClipId(hoveredClip?.id || null);
        }
      }
    }
  }, [
    processActiveGestureMove,
    findClipAtPosition,
    findResizeHandleAtPosition,
    findFadeHandleAtPosition,
    findGainHandleAtPosition,
    leftOffset,
    constants,
    viewport,
    toolbarHeight
  ]);

  /**
   * Handle mouse up (canvas or window)
   */
  const handleMouseUp = useCallback((e) => {
    if (e && e.button !== undefined && e.button !== 0) return;

    const state = interactionStateRef.current;

    if (state.mode === 'gaining') {
      commitGain();
    } else if (state.mode === 'fading') {
      commitFade();
    } else if (state.mode === 'resizing') {
      commitResize();
    } else if (state.mode === 'dragging') {
      commitDrag();
    } else if (state.mode === 'marquee') {
      state.mode = 'idle';
      state.marqueeBaseSelection = [];
      setMarqueeBox(null);
      setActiveInteractionMode('idle');
    }
  }, [commitGain, commitFade, commitResize, commitDrag]);

  /**
   * Window-level tracking during active drag / resize / fade / gain / lasso
   * so moving cursor outside the canvas NEVER cancels the user's gesture!
   */
  useEffect(() => {
    if (activeInteractionMode === 'idle') return;

    const onWindowMove = (e) => {
      const container = containerRef?.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      // Only handle moves when pointer left container (inside container is already handled by React handler)
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) {
        processActiveGestureMove(
          e.clientX - rect.left,
          e.clientY - rect.top,
          !!e.shiftKey,
          !!(e.ctrlKey || e.metaKey),
          !!e.altKey
        );
      }
    };

    const onWindowUp = (e) => {
      if (interactionStateRef.current.mode !== 'idle') {
        handleMouseUp(e);
      }
    };

    const onWindowKey = (e) => {
      if (e.key === 'Escape') {
        const mode = interactionStateRef.current.mode;
        if (mode === 'dragging') cancelDrag();
        else if (mode === 'resizing') cancelResize();
        else if (mode === 'fading') cancelFade();
        else if (mode === 'gaining') cancelGain();
        else if (mode === 'marquee') cancelMarquee();
      } else if (e.key === 'Alt' && interactionStateRef.current.mode === 'dragging' && dragGhostsRef.current) {
        // Live Alt-clone visual toggle even while mouse is held still!
        const isClone = e.type === 'keydown';
        interactionStateRef.current.isAltClone = isClone;
        const updated = dragGhostsRef.current.map(g => ({ ...g, isClone }));
        dragGhostsRef.current = updated;
        setDragGhosts(updated);
      }
    };

    const onWindowBlur = () => {
      const mode = interactionStateRef.current.mode;
      if (mode === 'dragging') cancelDrag();
      else if (mode === 'resizing') cancelResize();
      else if (mode === 'fading') cancelFade();
      else if (mode === 'gaining') cancelGain();
      else if (mode === 'marquee') cancelMarquee();
    };

    window.addEventListener('mousemove', onWindowMove);
    window.addEventListener('mouseup', onWindowUp);
    window.addEventListener('keydown', onWindowKey);
    window.addEventListener('keyup', onWindowKey);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('mousemove', onWindowMove);
      window.removeEventListener('mouseup', onWindowUp);
      window.removeEventListener('keydown', onWindowKey);
      window.removeEventListener('keyup', onWindowKey);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [activeInteractionMode, containerRef, processActiveGestureMove, handleMouseUp, cancelDrag, cancelResize, cancelFade, cancelGain, cancelMarquee]);

  /**
   * Handle mouse leave canvas — keep active gestures alive via window listeners, only clear idle hover!
   */
  const handleMouseLeave = useCallback(() => {
    if (interactionStateRef.current.mode === 'idle') {
      setHoveredClipId(null);
      setHoveredHandle(null);
    }
  }, []);

  // ============================================================================
  // RETURN
  // ============================================================================

  return {
    // State
    marqueeBox,
    hoveredClipId,
    hoveredHandle, // For cursor/visual feedback on handles ('left'|'right'|'fadeIn'|'fadeOut'|'gain')
    dragGhosts, // For rendering ghost clips during drag
    resizeGhosts, // For rendering ghost clips during multi-resize
    fadeGhosts, // For rendering fade visualization during manipulation
    gainGhosts, // For rendering gain visualization during manipulation
    activeInteractionMode,

    // Event handlers
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleMouseLeave,

    // Utilities
    findClipAtPosition,
    screenToCanvas,

    // Operations (for escape key handling)
    cancelDrag,
    cancelResize,
    cancelFade,
    cancelGain,
    cancelMarquee,

    // ✅ FIX: Export double-click handler flag for preventing other interactions
    wasDoubleClick: () => {
      const handled = doubleClickHandledRef.current;
      if (handled) {
        doubleClickHandledRef.current = false;
      }
      return handled;
    }
  };
}
