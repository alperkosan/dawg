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
import { setGlobalCursor, clearGlobalCursor } from '@/lib/ui/cursorSystem';
import { isKnownSong, recallView, rememberView } from '../viewMemory';

// ============================================================================
// CONSTANTS
// ============================================================================

const TIMELINE_HEIGHT = 40;
const TRACK_HEADER_WIDTH = 200;
const PIXELS_PER_BEAT = 48; // Base pixels per beat at zoom = 1
export const MIN_ZOOM_X = 0.02; // a 200 bar song still fits a laptop
const MAX_ZOOM_X = 10.0;
const MIN_ZOOM_Y = 0.5;
const MAX_ZOOM_Y = 3.0;
const SMOOTHNESS = 0.15; // Viewport smoothing factor
const DEFAULT_TRACK_HEIGHT = 80;

// ============================================================================
// HOOK
// ============================================================================

/**
 * Main canvas hook for arrangement panel
 */
export function useArrangementCanvas(containerRef, tracks = [], leftOffset = TRACK_HEADER_WIDTH) {
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [, setRenderTrigger] = useState(0);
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
    const totalBeats = 3996; // 999 bars * 4 beats
    const totalWidth = totalBeats * pixelsPerBeat;

    const trackCount = Math.max(tracks.length + 2, 8); // Real tracks + 2 comfortable padding rows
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
    const canvasWidth = Math.max(200, viewportSize.width - leftOffsetRef.current);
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
      setRenderTrigger(Date.now());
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
      () => {
        const vp = viewportRef.current;
        let needsRender = false;

        // Smooth scrolling
        const dx = vp.targetScrollX - vp.scrollX;
        const dy = vp.targetScrollY - vp.scrollY;

        if (Math.abs(dx) > 0.1) {
          vp.scrollX += dx * SMOOTHNESS;
          needsRender = true;
        } else {
          vp.scrollX = vp.targetScrollX;
        }

        if (Math.abs(dy) > 0.1) {
          vp.scrollY += dy * SMOOTHNESS;
          needsRender = true;
        } else {
          vp.scrollY = vp.targetScrollY;
        }

        // Smooth zooming
        const dZoomX = vp.targetZoomX - vp.zoomX;
        const dZoomY = vp.targetZoomY - vp.zoomY;

        if (Math.abs(dZoomX) > 0.001) {
          vp.zoomX += dZoomX * SMOOTHNESS;
          needsRender = true;
        } else {
          vp.zoomX = vp.targetZoomX;
        }

        if (Math.abs(dZoomY) > 0.001) {
          vp.zoomY += dZoomY * SMOOTHNESS;
          needsRender = true;
        } else {
          vp.zoomY = vp.targetZoomY;
        }

        if (needsRender) {
          setRenderTrigger(Date.now());
        }
      },
      UPDATE_PRIORITIES.LOW, // Can be skipped if frame budget exceeded
      UPDATE_FREQUENCIES.REALTIME // 60fps attempt - frame budget decides
    );

    return unsubscribe;
  }, []);

  // ============================================================================
  // EVENT HANDLERS
  // ============================================================================

  // Wheel handler (Ctrl+Wheel = X zoom, Ctrl+Shift+Wheel = Y zoom, Shift+Wheel = horizontal scroll, Wheel = vertical/horizontal scroll)
  const handleWheel = useCallback((e) => {
    e.preventDefault();
    const { deltaX, deltaY, ctrlKey, metaKey, shiftKey, offsetX, offsetY } = e;
    const vp = viewportRef.current;
    const canvasWidth = Math.max(200, viewportSize.width - leftOffsetRef.current);

    if (ctrlKey || metaKey) {
      const zoomFactor = 1 - deltaY * 0.003;
      if (shiftKey) {
        // Vertical track height zoom
        const newZoomY = Math.max(MIN_ZOOM_Y, Math.min(MAX_ZOOM_Y, vp.zoomY * zoomFactor));
        vp.zoomY = newZoomY;
        vp.targetZoomY = newZoomY;
      } else {
        // Horizontal timeline zoom anchored at mouse X
        const newZoomX = Math.max(MIN_ZOOM_X, Math.min(MAX_ZOOM_X, vp.zoomX * zoomFactor));
        const mouseX = Math.max(0, offsetX - leftOffsetRef.current);
        const safeZoomX = Math.max(MIN_ZOOM_X, vp.zoomX || 1);
        const worldX = (vp.scrollX + mouseX) / safeZoomX;
        let newScrollX = (worldX * newZoomX) - mouseX;
        if (!isFinite(newScrollX)) newScrollX = vp.scrollX || 0;
        newScrollX = Math.max(0, newScrollX);

        vp.scrollX = newScrollX;
        vp.targetScrollX = newScrollX;
        vp.zoomX = newZoomX;
        vp.targetZoomX = newZoomX;
      }

      setRenderTrigger(Date.now());
    } else {
      // Shift+Wheel scrolls horizontally on mouse wheels without horizontal tilt
      const effectiveDeltaX = shiftKey && Math.abs(deltaX) < 1 ? deltaY : deltaX;
      const effectiveDeltaY = shiftKey && Math.abs(deltaX) < 1 ? 0 : deltaY;

      vp.targetScrollX += effectiveDeltaX;
      vp.targetScrollY += effectiveDeltaY;

      const maxScrollX = Math.max(0, dimensions.totalWidth - canvasWidth);
      const maxScrollY = Math.max(0, dimensions.totalHeight - Math.max(100, viewportSize.height - TIMELINE_HEIGHT - 84));
      vp.targetScrollX = Math.max(0, Math.min(maxScrollX, vp.targetScrollX));
      vp.targetScrollY = Math.max(0, Math.min(maxScrollY, vp.targetScrollY));
    }
  }, [dimensions, viewportSize]);

  // Mouse down handler (middle-click pan or forcePan via H hand gesture)
  const handleMouseDown = useCallback((e, options = {}) => {
    if (e.button === 1 || (e.button === 0 && options.forcePan)) {
      isPanningRef.current = true;
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      setGlobalCursor('grabbing');
      if (e.button === 1) e.preventDefault();
    }
  }, []);

  // Mouse move handler
  const handleMouseMove = useCallback((e) => {
    if (isPanningRef.current) {
      const vp = viewportRef.current;
      const deltaX = e.clientX - lastMousePosRef.current.x;
      const deltaY = e.clientY - lastMousePosRef.current.y;

      lastMousePosRef.current = { x: e.clientX, y: e.clientY };

      vp.targetScrollX -= deltaX;
      vp.targetScrollY -= deltaY;

      // Clamp scroll bounds using dynamic leftOffset
      const canvasWidth = Math.max(200, viewportSize.width - leftOffsetRef.current);
      const maxScrollX = Math.max(0, dimensions.totalWidth - canvasWidth);
      const maxScrollY = Math.max(0, dimensions.totalHeight - Math.max(100, viewportSize.height - TIMELINE_HEIGHT - 84));
      vp.targetScrollX = Math.max(0, Math.min(maxScrollX, vp.targetScrollX));
      vp.targetScrollY = Math.max(0, Math.min(maxScrollY, vp.targetScrollY));
    }
  }, [dimensions, viewportSize]);

  // Mouse up handler
  const handleMouseUp = useCallback((e) => {
    if (isPanningRef.current && (e.button === 1 || e.button === 0)) {
      isPanningRef.current = false;
      clearGlobalCursor();
    }
  }, []);

  // Mouse leave handler
  const handleMouseLeave = useCallback(() => {
    if (isPanningRef.current) {
      isPanningRef.current = false;
      clearGlobalCursor();
    }
  }, []);

  // Zoom handler (for toolbar and keyboard shortcuts)
  const handleZoom = useCallback((newZoomX, newZoomY) => {
    const vp = viewportRef.current;

    // Clamp zoom values
    const clampedZoomX = Math.max(MIN_ZOOM_X, Math.min(MAX_ZOOM_X, newZoomX));
    const clampedZoomY = Math.max(MIN_ZOOM_Y, Math.min(MAX_ZOOM_Y, newZoomY));

    // Apply zoom
    vp.zoomX = clampedZoomX;
    vp.zoomY = clampedZoomY;
    vp.targetZoomX = clampedZoomX;
    vp.targetZoomY = clampedZoomY;

    setRenderTrigger(Date.now());
  }, []);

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
      onWheel: handleWheel,
      onMouseDown: handleMouseDown,
      onMouseMove: handleMouseMove,
      onMouseUp: handleMouseUp,
      onMouseLeave: handleMouseLeave,
      onZoom: handleZoom,
      // ✅ PHASE 1: Follow Playhead Mode - Programmatic viewport control
      updateViewport: useCallback(({ scrollX, scrollY }) => {
        const vp = viewportRef.current;
        if (scrollX !== undefined) {
          const maxScrollX = Math.max(0, dimensions.totalWidth - (viewportSize.width - TRACK_HEADER_WIDTH));
          vp.targetScrollX = Math.max(0, Math.min(maxScrollX, scrollX));
          vp.scrollX = vp.targetScrollX; // Immediate update for follow mode
        }
        if (scrollY !== undefined) {
          const maxScrollY = Math.max(0, dimensions.totalHeight - (viewportSize.height - TIMELINE_HEIGHT));
          vp.targetScrollY = Math.max(0, Math.min(maxScrollY, scrollY));
          vp.scrollY = vp.targetScrollY; // Immediate update for follow mode
        }
        setRenderTrigger(Date.now());
      }, [dimensions, viewportSize])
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
