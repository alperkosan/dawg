/**
 * 🎨 ARRANGEMENT CANVAS HOOK
 *
 * Custom hook for canvas setup and rendering in ArrangementPanelV2
 * - Handles canvas sizing with devicePixelRatio
 * - Manages viewport state (zoom, pan, scroll)
 * - Animation loop using requestAnimationFrame
 * - Viewport culling for performance
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { uiUpdateManager, UPDATE_PRIORITIES, UPDATE_FREQUENCIES } from '@/lib/core/UIUpdateManager';
import { setGlobalCursor } from '@/lib/ui/cursorSystem';
import { usePan } from '@/lib/ui/usePan';
import { isTrackpad, moveView, setSharedView, settleZoom, showRange, wheelAxis, wheelZoom, zoomSpan, zoomTo } from '@/lib/ui/viewMotion';
import { LANES } from '@/lib/ui/lanes';
import { songSpan } from '@/lib/ui/viewRange';
import { isKnownSong, recallView, rememberView } from '../viewMemory';

// ============================================================================
// CONSTANTS
// ============================================================================

const TIMELINE_HEIGHT = 40;
const TRACK_HEADER_WIDTH = 200;
const PIXELS_PER_BEAT = 48; // Base pixels per beat at zoom = 1
export const MAX_ZOOM_X = 10.0;
export const MIN_ZOOM_Y = 0.2; // 16 pixels: a name and what is on the track
export const MAX_ZOOM_Y = 3.0;
const clampAt = (at, visible) => Math.max(0, Math.min(visible, at));
const SONG_BEATS = 4 * 9999; // far enough that nobody arrives; the bars and the zoom go by what is in the song
const DEFAULT_TRACK_HEIGHT = 80;

/** Use the actual drawing area, excluding the browser, headers and scroll bars. */
export function songZoom(width, height, beats, trackCount) {
  return {
    zoomX: Math.min(4, Math.max(1, width - 32) / (Math.max(4, beats) * PIXELS_PER_BEAT)),
    zoomY: Math.max(MIN_ZOOM_Y, Math.min(1, Math.floor(height / Math.max(1, trackCount)) / DEFAULT_TRACK_HEIGHT))
  };
}

// ============================================================================
// HOOK
// ============================================================================

/**
 * Main canvas hook for arrangement panel
 */
export function useArrangementCanvas(containerRef, tracks = [], leftOffset = TRACK_HEADER_WIDTH, songEnd = 0) {
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [, setRenderTrigger] = useState(0);
  // The view lives in a ref that is read while rendering. A state set to the value it has makes React render and
  // drop the effects, and the canvases would miss the new view: so every request has to be a change.
  const redraw = useCallback(() => setRenderTrigger((n) => n + 1), []);
  const leftOffsetRef = useRef(leftOffset);
  leftOffsetRef.current = leftOffset;

  // Viewport state with smooth animation targets
  const [initialView] = useState(() => {
    const { scrollX = 0, scrollY = 0, zoomX = 1, zoomY = 1 } = recallView(tracks) || {};
    return { scrollX, scrollY, zoomX, zoomY, targetScrollX: scrollX, targetScrollY: scrollY, targetZoomX: zoomX, targetZoomY: zoomY };
  });
  const viewportRef = useRef(initialView);

  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  useEffect(() => {
    const vp = viewportRef.current;
    return () => {
      if (!isKnownSong(tracksRef.current)) return;
      rememberView(tracksRef.current, { scrollX: vp.targetScrollX, scrollY: vp.targetScrollY, zoomX: vp.targetZoomX, zoomY: vp.targetZoomY });
    };
  }, []);

  // Interaction state
  const isPanningRef = useRef(false);
  const lastMousePosRef = useRef({ x: 0, y: 0 });

  // ============================================================================
  // VIEWPORT DIMENSIONS & LOD
  // ============================================================================

  const dimensions = useMemo(() => {
    const vp = viewportRef.current;
    const pixelsPerBeat = PIXELS_PER_BEAT * vp.zoomX;

    // Calculate total dimensions
    const totalBeats = SONG_BEATS;
    const totalWidth = totalBeats * pixelsPerBeat;

    const trackCount = Math.max(tracks.length, LANES);
    const trackHeight = DEFAULT_TRACK_HEIGHT * vp.zoomY;
    const totalHeight = trackCount * trackHeight;

    return {
      pixelsPerBeat,
      trackHeight,
      totalWidth,
      totalHeight,
      trackCount,
      totalBeats
    };
  }, [tracks.length, viewportRef.current.zoomX, viewportRef.current.zoomY]);

  // LOD (Level of Detail) based on zoom level
  const lod = useMemo(() => {
    const pixelsPerBeat = PIXELS_PER_BEAT * viewportRef.current.zoomX;
    if (pixelsPerBeat < 4) return 4;   // Ultra zoomed out
    if (pixelsPerBeat < 12) return 3;  // Very zoomed out
    if (pixelsPerBeat < 24) return 2;  // Zoomed out
    if (pixelsPerBeat < 48) return 1;  // Normal
    return 0;                          // Zoomed in
  }, [viewportRef.current.zoomX]);

  // Visible viewport ranges (for culling)
  const visibleRanges = useMemo(() => {
    const vp = viewportRef.current;
    const { pixelsPerBeat, trackHeight } = dimensions;

    // Calculate visible beat range
    const canvasWidth = Math.max(1, viewportSize.width - leftOffsetRef.current);
    const startBeat = Math.floor(vp.scrollX / pixelsPerBeat);
    const endBeat = Math.ceil((vp.scrollX + canvasWidth) / pixelsPerBeat) + 1;

    // Calculate visible track range
    const startTrack = Math.floor(vp.scrollY / trackHeight);
    const endTrack = Math.ceil((vp.scrollY + viewportSize.height - TIMELINE_HEIGHT) / trackHeight) + 1;

    return {
      beats: { start: Math.max(0, startBeat), end: endBeat },
      tracks: { start: Math.max(0, startTrack), end: Math.min(dimensions.trackCount, endTrack) }
    };
  }, [viewportRef.current.scrollX, viewportRef.current.scrollY, viewportSize, dimensions]);

  // ============================================================================
  // RESIZE OBSERVER
  // ============================================================================

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const resizeObserver = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      setViewportSize({ width, height });
      redraw();
    });

    resizeObserver.observe(container);
    setViewportSize({
      width: container.clientWidth,
      height: container.clientHeight
    });

    return () => resizeObserver.disconnect();
  }, [containerRef]);

  // ============================================================================
  // SMOOTH VIEWPORT ANIMATION
  // ============================================================================

  useEffect(() => {
    const unsubscribe = uiUpdateManager.subscribe(
      'arrangement-v2-viewport-animation',
      (now, elapsed) => {
        if (moveView(viewportRef.current, elapsed)) redraw();
      },
      UPDATE_PRIORITIES.HIGH, // the hand is on it: skipped, the view stood still
      UPDATE_FREQUENCIES.REALTIME // 60fps attempt - frame budget decides
    );

    return unsubscribe;
  }, []);

  // ============================================================================
  // EVENT HANDLERS
  // ============================================================================

  const zoomLimits = useCallback((axis) => (axis === 'x'
    ? zoomSpan(songSpan(songEnd) * PIXELS_PER_BEAT, { max: MAX_ZOOM_X, size: SONG_BEATS * PIXELS_PER_BEAT, visible: Math.max(1, viewportSize.width - leftOffsetRef.current) })
    : { min: MIN_ZOOM_Y, max: MAX_ZOOM_Y, size: dimensions.trackCount * DEFAULT_TRACK_HEIGHT, visible: Math.max(100, viewportSize.height - TIMELINE_HEIGHT - 84) }
  ), [dimensions.trackCount, viewportSize, songEnd]);

  // Ctrl + wheel zooms (viewMotion), Shift + wheel scrolls sideways, the bare wheel up and down
  const handleWheel = useCallback((e, canvas) => {
    e.preventDefault();
    const vp = viewportRef.current;

    if (e.ctrlKey || e.metaKey) {
      const axis = wheelAxis(e);
      const rect = canvas.getBoundingClientRect();
      const limits = { ...zoomLimits(axis), ...(axis === 'y' && { visible: canvas.clientHeight }) };
      const at = clampAt(axis === 'x' ? e.clientX - rect.left : e.clientY - rect.top, limits.visible);
      const zoom = (axis === 'x' ? vp.targetZoomX : vp.targetZoomY) * wheelZoom(e);
      zoomTo(vp, axis, zoom, at, limits);
      return;
    }

    // Wheels without a sideways tilt report Shift + wheel as an ordinary turn
    const sideways = e.shiftKey && Math.abs(e.deltaX) < 1;
    const x = zoomLimits('x');
    const y = { ...zoomLimits('y'), visible: canvas.clientHeight }; // to the pixel, as the bar beside it
    delete vp.held;
    vp.targetScrollX = Math.max(0, Math.min(x.size * vp.targetZoomX - x.visible, vp.targetScrollX + (sideways ? e.deltaY : e.deltaX)));
    vp.targetScrollY = Math.max(0, Math.min(Math.max(0, y.size * vp.targetZoomY - y.visible), vp.targetScrollY + (sideways ? 0 : e.deltaY)));
    if (isTrackpad(e)) {
      vp.scrollX = vp.targetScrollX;
      vp.scrollY = vp.targetScrollY;
      redraw();
    }
  }, [zoomLimits]);

  // Mouse down handler (middle-click pan or forcePan via H hand gesture)
  const handleMouseDown = useCallback((e, options = {}) => {
    if (e.button === 1 || (e.button === 0 && options.forcePan)) {
      isPanningRef.current = true;
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      setGlobalCursor('grabbing');
      if (e.button === 1) e.preventDefault();
    }
  }, []);

  // The song stays under the hand; the hand may leave the panel while it pulls
  const pan = useCallback((e) => {
    const vp = viewportRef.current;
    const x = zoomLimits('x');
    const y = zoomLimits('y');
    delete vp.held;
    vp.scrollX = vp.targetScrollX = Math.max(0, Math.min(x.size * vp.targetZoomX - x.visible, vp.targetScrollX - (e.clientX - lastMousePosRef.current.x)));
    vp.scrollY = vp.targetScrollY = Math.max(0, Math.min(Math.max(0, y.size * vp.targetZoomY - y.visible), vp.targetScrollY - (e.clientY - lastMousePosRef.current.y)));
    lastMousePosRef.current = { x: e.clientX, y: e.clientY };
    redraw();
  }, [zoomLimits, redraw]);
  usePan(isPanningRef, pan);

  // Shortcuts: towards the middle of what is on screen, and from where a running zoom is going, not from where it is
  const zoomBy = useCallback((axis, factor) => {
    const vp = viewportRef.current;
    const limits = zoomLimits(axis);
    const goal = axis === 'x' ? 'targetZoomX' : 'targetZoomY';
    zoomTo(vp, axis, vp[goal] * factor, limits.visible / 2, limits);
    return vp[goal];
  }, [zoomLimits]);

  // Toolbar and shortcuts: towards the middle of what is on screen
  const handleZoom = useCallback((newZoomX, newZoomY) => {
    const vp = viewportRef.current;
    const x = zoomLimits('x');
    const y = zoomLimits('y');
    if (newZoomX !== vp.targetZoomX) zoomTo(vp, 'x', newZoomX, x.visible / 2, x);
    if (newZoomY !== vp.targetZoomY) zoomTo(vp, 'y', newZoomY, y.visible / 2, y);
  }, [zoomLimits]);

  // The bars at the edges (ViewBar); `visible` as measured, the height of the panel's own rows varies
  const handleRange = useCallback((axis, range, edge, visible) => {
    return showRange(viewportRef.current, axis, range, edge, { ...zoomLimits(axis), visible });
  }, [zoomLimits]);

  // ============================================================================
  // CANVAS SETUP HELPER
  // ============================================================================

  const setupCanvas = useCallback((canvas) => {
    if (!canvas) return null;

    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();

    // Whole pixels: against a fractional size the canvas never matched, and was reallocated on every draw
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }, []);

  // ============================================================================
  // RETURN VALUE
  // ============================================================================

  // ✅ FIX: Memoize viewport object to prevent infinite re-renders
  // The viewport object is recreated on every render, causing useEffect dependencies to change
  // Also memoize visibleRanges objects to prevent unnecessary recreations
  const memoizedVisibleBeats = useMemo(() => visibleRanges.beats, [
    visibleRanges.beats.start,
    visibleRanges.beats.end
  ]);
  const memoizedVisibleTracks = useMemo(() => visibleRanges.tracks, [
    visibleRanges.tracks.start,
    visibleRanges.tracks.end
  ]);
  
  const viewport = useMemo(() => ({
    ...viewportRef.current,
    width: viewportSize.width,
    height: viewportSize.height,
    visibleBeats: memoizedVisibleBeats,
    visibleTracks: memoizedVisibleTracks
  }), [
    viewportRef.current.scrollX,
    viewportRef.current.scrollY,
    viewportRef.current.zoomX,
    viewportRef.current.zoomY,
    viewportSize.width,
    viewportSize.height,
    memoizedVisibleBeats,
    memoizedVisibleTracks
  ]);

  return {
    // Viewport state
    viewport,

    // Dimensions
    dimensions,
    lod,

    // Event handlers
    eventHandlers: {
      setSharedView: frame => { setSharedView(viewportRef.current, frame); redraw(); },
      onWheel: handleWheel,
      onMouseDown: handleMouseDown,
      zoomBy,
      onZoom: handleZoom,
      onRange: handleRange,
      // ✅ PHASE 1: Follow Playhead Mode - Programmatic viewport control
      updateViewport: useCallback(({ scrollX, scrollY }) => {
        const vp = viewportRef.current;
        settleZoom(vp);
        if (scrollX !== undefined) {
          const { size, visible } = zoomLimits('x');
          const maxScrollX = Math.max(0, size * vp.zoomX - visible);
          vp.targetScrollX = Math.max(0, Math.min(maxScrollX, scrollX));
          vp.scrollX = vp.targetScrollX; // Immediate update for follow mode
        }
        if (scrollY !== undefined) {
          const { size, visible } = zoomLimits('y');
          const maxScrollY = Math.max(0, size * vp.zoomY - visible);
          vp.targetScrollY = Math.max(0, Math.min(maxScrollY, scrollY));
          vp.scrollY = vp.targetScrollY; // Immediate update for follow mode
        }
        redraw();
      }, [zoomLimits, redraw])
    },

    // Utilities
    setupCanvas,

    // Constants (for components to use)
    constants: {
      TIMELINE_HEIGHT,
      TRACK_HEADER_WIDTH,
      PIXELS_PER_BEAT
    }
  };
}
