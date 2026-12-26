/**
 * ⏱️ TIMELINE RULER
 *
 * Displays bar/beat numbers and allows timeline interaction
 * - Bar and beat markers
 * - Click to jump to position
 * - Shows current cursor position
 * - Zenith theme styling
 */

import React, { useRef, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { snap, verticals } from '@/lib/rendering/crisp';
import { BARS_PER_PHRASE, barStepFor } from '../renderers/gridRenderer';
import { arrangementTexts, useArrangementTexts } from '../arrangementTexts';
import './TimelineRuler.css';

const MARKER_FONT = 'bold 10px Inter, system-ui, sans-serif';
const markerTagWidth = (ctx, label) => Math.max(36, ctx.measureText(label || arrangementTexts().marker.unnamed).width + 14);

const PIXELS_PER_BEAT = 48;
const BEATS_PER_BAR = 4;
const MARKER_COLORS = [
  '#8b5cf6', '#4ecdc4', '#f59e0b', '#ec4899',
  '#3b82f6', '#22c55e', '#f97316', '#ef4444'
];

function formatBarBeat(beats = 0) {
  const safe = Math.max(0, beats);
  const bar = Math.floor(safe / BEATS_PER_BAR) + 1;
  const beat = Math.floor(safe % BEATS_PER_BAR) + 1;
  return `${bar}:${beat}`;
}

function formatBarBeatDetail(beats = 0) {
  const safe = Math.max(0, beats);
  const totalSixteenths = Math.round(safe * 4);
  const bar = Math.floor(totalSixteenths / (BEATS_PER_BAR * 4)) + 1;
  const remSixteenths = totalSixteenths % (BEATS_PER_BAR * 4);
  const beat = Math.floor(remSixteenths / 4) + 1;
  const sub = (remSixteenths % 4) + 1;
  return sub === 1 ? `${bar}:${beat}` : `${bar}:${beat}:${sub}`;
}

/**
 * TimelineRuler component
 */
export function TimelineRuler({
  viewport,
  cursorPosition,
  isPlaying = false,
  onSeek,
  onHoverBeat,
  height = 40,
  markers = [],
  loopRegions = [],
  onAddMarker,
  onUpdateMarker,
  onRemoveMarker,
  onAddLoopRegion,
  onUpdateLoopRegion,
  onRemoveLoopRegion,
  snapEnabled = false,
  snapSize = 1
}) {
  const t = useArrangementTexts();
  const canvasRef = useRef(null);
  const [dragState, setDragState] = useState(null); // { type, regionId|markerId, startX, ... }
  const [hoveredRegion, setHoveredRegion] = useState(null); // { regionId, handle: 'start'|'end'|'body' }
  const [hoveredMarkerId, setHoveredMarkerId] = useState(null);
  const [editingMarker, setEditingMarker] = useState(null); // { markerId, x, y, draftLabel }
  const [themeVersion, setThemeVersion] = useState(0);
  const markerInputRef = useRef(null);
  const didMouseDownSeekRef = useRef(false);
  const lastScrubBeatRef = useRef(null);

  // Track window-level mousemove while scrubbing (so dragging works smoothly even if cursor dips below the 40px ruler)
  // and cleanly release drag state on window mouseup/blur
  useEffect(() => {
    if (!dragState) return;
    const handleGlobalMove = (e) => {
      if (dragState.type !== 'scrub' || !canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
      const rawBeat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
      const snappedBeat = snapEnabled && !e.shiftKey ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;
      const targetBeat = Math.max(0, e.shiftKey ? rawBeat : snappedBeat);
      const screenX = targetBeat * pixelsPerBeat - viewport.scrollX;

      if (onSeek && lastScrubBeatRef.current !== targetBeat) {
        lastScrubBeatRef.current = targetBeat;
        onSeek(targetBeat);
      }
      onHoverBeat?.({
        beat: targetBeat,
        screenX,
        label: formatBarBeatDetail(targetBeat),
        isScrubbing: true
      });
    };
    const handleGlobalRelease = (e) => {
      setDragState(null);
      lastScrubBeatRef.current = null;
      if (!e || e.target !== canvasRef.current) {
        didMouseDownSeekRef.current = false;
        onHoverBeat?.(null);
      }
    };
    window.addEventListener('mousemove', handleGlobalMove);
    window.addEventListener('mouseup', handleGlobalRelease);
    window.addEventListener('blur', handleGlobalRelease);
    return () => {
      window.removeEventListener('mousemove', handleGlobalMove);
      window.removeEventListener('mouseup', handleGlobalRelease);
      window.removeEventListener('blur', handleGlobalRelease);
    };
  }, [dragState, viewport.zoomX, viewport.scrollX, snapEnabled, snapSize, onSeek, onHoverBeat]);

  useEffect(() => {
    const handleThemeChange = () => setThemeVersion(v => v + 1);
    window.addEventListener('themeChanged', handleThemeChange);
    return () => window.removeEventListener('themeChanged', handleThemeChange);
  }, []);

  // Auto-focus rename input when marker editor popover opens
  useEffect(() => {
    if (editingMarker && markerInputRef.current) {
      markerInputRef.current.focus();
      markerInputRef.current.select();
    }
  }, [editingMarker?.markerId]);

  // Close marker popover on outside mousedown or Escape
  useEffect(() => {
    if (!editingMarker) return;
    const handleOutside = (e) => {
      if (!e.target.closest?.('.arr-v2-marker-popover')) {
        setEditingMarker(null);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        setEditingMarker(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [editingMarker]);

  // Helper: find interactive marker tag pill at ruler coordinates
  const findMarkerAt = (x, y) => {
    const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
    // Check in reverse order so topmost drawn marker wins
    for (let i = markers.length - 1; i >= 0; i--) {
      const m = markers[i];
      const mx = m.time * pixelsPerBeat - viewport.scrollX;
      const estLabelWidth = Math.max(44, (m.label || t.marker.unnamed).length * 6.2 + 20);
      const inTag = x >= mx - 6 && x <= mx + estLabelWidth && y >= 0 && y <= 22;
      const onLine = Math.abs(x - mx) <= 6;
      if (inTag || onLine) {
        return m;
      }
    }
    return null;
  };

  // Draw timeline
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();

    // Setup canvas
    const pixelWidth = Math.round(rect.width * dpr);
    const pixelHeight = Math.round(rect.height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bgSecondary = globalStyleCache.get('--zenith-bg-secondary') || '#151922';
    const borderStrong = globalStyleCache.get('--zenith-border-strong') || 'rgba(255, 255, 255, 0.3)';
    const borderMedium = globalStyleCache.get('--zenith-border-medium') || 'rgba(255, 255, 255, 0.1)';
    const textSecondary = globalStyleCache.get('--zenith-text-secondary') || 'rgba(255, 255, 255, 0.7)';
    const textPrimary = globalStyleCache.get('--zenith-text-primary') || '#FFFFFF';
    const accentCool = globalStyleCache.get('--zenith-accent-cool') || '#4ECDC4';
    const successColor = globalStyleCache.get('--zenith-success') || '#22c55e';
    const successRgb = globalStyleCache.get('--zenith-success-rgb') || '34, 197, 94';

    // Clear canvas
    ctx.fillStyle = bgSecondary;
    ctx.fillRect(0, 0, rect.width, rect.height);

    // Calculate visible beat range
    const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
    const startBeat = Math.floor(viewport.scrollX / pixelsPerBeat);
    const endBeat = Math.ceil((viewport.scrollX + rect.width) / pixelsPerBeat) + 1;

    // Draw markers
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    // Marker tags cover the numbers' row: a number under one would only show as a cut-off digit
    ctx.save();
    ctx.font = MARKER_FONT;
    const tags = markers.map(marker => {
      const left = marker.time * pixelsPerBeat - viewport.scrollX;
      return [left, left + markerTagWidth(ctx, marker.label)];
    });
    ctx.restore();

    const numberEvery = barStepFor(pixelsPerBeat, 30) * BEATS_PER_BAR;
    const tickEvery = pixelsPerBeat >= 6 ? 1 : barStepFor(pixelsPerBeat, 10) * BEATS_PER_BAR;

    // Every fourth bar starts a phrase: its number is the firm one, as its line is in the grid below
    const phraseEvery = Math.max(BARS_PER_PHRASE * BEATS_PER_BAR, numberEvery);
    const ticks = [];
    const bars = [];
    const phrases = [];
    for (let beat = Math.max(0, startBeat); beat < endBeat; beat++) {
      if (beat % tickEvery !== 0) continue;
      const x = beat * pixelsPerBeat - viewport.scrollX;
      if (x < -50 || x > rect.width + 50) continue;
      if (beat % numberEvery !== 0) {
        ticks.push(x);
        continue;
      }
      const isPhrase = beat % phraseEvery === 0;
      (isPhrase ? phrases : bars).push(x);
      const number = String(beat / BEATS_PER_BAR + 1);
      ctx.font = `${isPhrase ? 600 : 400} 11px Archivo, Inter, system-ui, sans-serif`;
      const textX = snap(x, dpr) + 5;
      const right = textX + ctx.measureText(number).width;
      if (tags.some(([from, to]) => textX < to + 2 && right > from - 2)) continue;
      ctx.fillStyle = isPhrase ? textPrimary : textSecondary;
      ctx.fillText(number, textX, 6);
    }
    verticals(ctx, ticks, height - 8, 8, borderMedium);
    verticals(ctx, bars, height - 16, 16, borderStrong);
    verticals(ctx, phrases, 0, height, borderStrong);

    // Draw loop regions
    loopRegions.forEach(region => {
      // ✅ FIX: Calculate positions with zoom correctly
      const startX = region.startTime * pixelsPerBeat - viewport.scrollX;
      const endX = region.endTime * pixelsPerBeat - viewport.scrollX;
      const isHovered = hoveredRegion?.regionId === region.id;

      // ✅ FIX: Only draw if region is visible in viewport
      if (endX >= 0 && startX <= rect.width) {
        // ✅ FIX: Calculate visible width correctly (clip to viewport bounds)
        const visibleStartX = Math.max(0, startX);
        const visibleEndX = Math.min(rect.width, endX);
        const visibleWidth = visibleEndX - visibleStartX;
        
        // Background
        const bgOpacity = isHovered ? 0.25 : 0.15;
        ctx.fillStyle = region.color ? `${region.color}${Math.floor(bgOpacity * 255).toString(16).padStart(2, '0')}` : `rgba(34, 197, 94, ${bgOpacity})`;
        ctx.fillRect(visibleStartX, 0, visibleWidth, height);

        // Borders
        ctx.strokeStyle = region.color || '#22c55e';
        ctx.lineWidth = isHovered ? 3 : 2;

        // Start line
        if (startX >= 0 && startX <= rect.width) {
          ctx.beginPath();
          ctx.moveTo(startX, 0);
          ctx.lineTo(startX, height);
          ctx.stroke();

          // Resize handle - start
          if (isHovered && hoveredRegion?.handle === 'start') {
            ctx.fillStyle = region.color || '#22c55e';
            ctx.fillRect(startX - 3, height / 2 - 10, 6, 20);
          }
        }

        // End line
        if (endX >= 0 && endX <= rect.width) {
          ctx.beginPath();
          ctx.moveTo(endX, 0);
          ctx.lineTo(endX, height);
          ctx.stroke();

          // Resize handle - end
          if (isHovered && hoveredRegion?.handle === 'end') {
            ctx.fillStyle = region.color || '#22c55e';
            ctx.fillRect(endX - 3, height / 2 - 10, 6, 20);
          }
        }

        // Label
        const labelX = Math.max(4, startX + 4);
        if (labelX < rect.width - 50) {
          ctx.fillStyle = region.color || '#22c55e';
          ctx.font = isHovered ? 'bold 11px Inter, system-ui, sans-serif' : 'bold 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(region.label, labelX, height / 2 - 5);
        }

        // Duration display when hovered
        if (isHovered) {
          const duration = region.endTime - region.startTime;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.font = '9px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(t.span(duration), (startX + endX) / 2, height - 6);
        }
      }
    });

    // Draw interactive markers (draggable pill flag + vertical line)
    markers.forEach(marker => {
      const isDraggingThis = dragState?.type === 'move-marker' && dragState.markerId === marker.id;
      const effectiveTime = isDraggingThis && typeof dragState.previewTime === 'number'
        ? dragState.previewTime
        : marker.time;
      const x = effectiveTime * pixelsPerBeat - viewport.scrollX;
      const isHovered = hoveredMarkerId === marker.id || isDraggingThis || editingMarker?.markerId === marker.id;
      const markerColor = marker.color || '#8b5cf6';

      if (x >= -120 && x <= rect.width + 20) {
        // Vertical dashed line
        ctx.strokeStyle = markerColor;
        ctx.lineWidth = isHovered ? 2.5 : 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
        ctx.setLineDash([]);

        // Rounded marker pill tag
        const label = marker.label || t.marker.unnamed;
        ctx.font = MARKER_FONT;
        const pillW = markerTagWidth(ctx, label);
        const pillH = 16;
        const pillY = 2;

        ctx.save();
        ctx.fillStyle = markerColor;
        ctx.globalAlpha = isHovered ? 1 : 0.88;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(x, pillY, pillW, pillH, [2, 5, 5, 2]);
        } else {
          ctx.rect(x, pillY, pillW, pillH);
        }
        ctx.fill();

        if (isHovered) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }

        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = 2;
        ctx.fillText(label, x + 7, pillY + pillH / 2 + 0.5);
        ctx.restore();
      }
    });

    // ❌ REMOVED: Playhead is now rendered only in main canvas for unified timeline
    // Timeline ruler only shows bars/beats/markers/loops

    // Draw drag ghost preview
    if (dragState) {
      let ghostStartX, ghostEndX, ghostColor = '#22c55e';

      if (dragState.type === 'create' && dragState.previewStart !== undefined && dragState.previewEnd !== undefined) {
        // Creating new loop
        ghostStartX = dragState.previewStart * pixelsPerBeat - viewport.scrollX;
        ghostEndX = dragState.previewEnd * pixelsPerBeat - viewport.scrollX;
      } else if (dragState.type === 'resize-start' && dragState.newStartTime !== undefined) {
        // Resizing start
        const region = loopRegions.find(r => r.id === dragState.regionId);
        if (region) {
          ghostStartX = dragState.newStartTime * pixelsPerBeat - viewport.scrollX;
          ghostEndX = region.endTime * pixelsPerBeat - viewport.scrollX;
          ghostColor = region.color || '#22c55e';
        }
      } else if (dragState.type === 'resize-end' && dragState.newEndTime !== undefined) {
        // Resizing end
        const region = loopRegions.find(r => r.id === dragState.regionId);
        if (region) {
          ghostStartX = region.startTime * pixelsPerBeat - viewport.scrollX;
          ghostEndX = dragState.newEndTime * pixelsPerBeat - viewport.scrollX;
          ghostColor = region.color || '#22c55e';
        }
      } else if (dragState.type === 'move' && dragState.delta !== undefined) {
        // Moving loop
        const newStart = dragState.originalStart + dragState.delta;
        const newEnd = dragState.originalEnd + dragState.delta;
        ghostStartX = newStart * pixelsPerBeat - viewport.scrollX;
        ghostEndX = newEnd * pixelsPerBeat - viewport.scrollX;
        const region = loopRegions.find(r => r.id === dragState.regionId);
        if (region) ghostColor = region.color || '#22c55e';
      }

      if (ghostStartX !== undefined && ghostEndX !== undefined) {
        const ghostWidth = ghostEndX - ghostStartX;

        // Ghost background
        ctx.fillStyle = `${ghostColor}40`; // More opaque for visibility
        ctx.fillRect(Math.max(0, ghostStartX), 0, ghostWidth, height);

        // Ghost borders (dashed)
        ctx.strokeStyle = ghostColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);

        ctx.beginPath();
        ctx.moveTo(ghostStartX, 0);
        ctx.lineTo(ghostStartX, height);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(ghostEndX, 0);
        ctx.lineTo(ghostEndX, height);
        ctx.stroke();

        ctx.setLineDash([]);

        // Ghost duration
        const duration = Math.abs(ghostEndX - ghostStartX) / pixelsPerBeat;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.font = 'bold 10px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t.span(duration), (ghostStartX + ghostEndX) / 2, height / 2);
      }
    }

    // Draw bottom border
    ctx.strokeStyle = borderMedium;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height - 0.5);
    ctx.lineTo(rect.width, height - 0.5);
    ctx.stroke();
  }, [viewport, height, markers, loopRegions, hoveredRegion, hoveredMarkerId, editingMarker, dragState, themeVersion, t]);

  const openMarkerEditor = (marker, clientX, clientY) => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    setEditingMarker({
      markerId: marker.id,
      x: Math.max(8, Math.min(clientX, vw - 240)),
      y: Math.max(8, Math.min(clientY + 8, vh - 160)),
      draftLabel: marker.label || ''
    });
  };

  // Handle click to seek (enabled live during playback AND while stopped!)
  const handleClick = (e) => {
    // Avoid double-firing onSeek when handleMouseDown/handleMouseUp already handled the seek
    if (didMouseDownSeekRef.current) {
      didMouseDownSeekRef.current = false;
      return;
    }
    if (!onSeek || dragState) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hitMarker = findMarkerAt(x, y);
    if (hitMarker) {
      onSeek(hitMarker.time);
      return;
    }

    const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
    const rawBeat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
    const targetBeat = snapEnabled && !e.shiftKey ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;

    onSeek(targetBeat);
  };

  // Double-click marker to rename/edit, or double-click empty ruler to add & edit marker
  const handleDoubleClick = (e) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hitMarker = findMarkerAt(x, y);
    if (hitMarker) {
      openMarkerEditor(hitMarker, e.clientX, e.clientY);
      return;
    }
    if (onAddMarker) {
      const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
      const rawBeat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
      const beat = snapEnabled && !e.shiftKey ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;
      onAddMarker(beat);
    }
  };

  // Handle right-click: on marker -> open Marker Manager Popover; on loop -> remove; on empty -> add marker
  const handleContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
    const rawBeat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
    const beat = snapEnabled && !e.shiftKey ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;

    // Right-click on existing marker -> open interactive Marker Manager Popover!
    const clickedMarker = findMarkerAt(x, y);
    if (clickedMarker) {
      openMarkerEditor(clickedMarker, e.clientX, e.clientY);
      return;
    }

    // Check if right-clicking on loop region (to delete)
    for (const region of loopRegions) {
      const startX = region.startTime * pixelsPerBeat - viewport.scrollX;
      const endX = region.endTime * pixelsPerBeat - viewport.scrollX;

      if (x >= startX && x <= endX) {
        if (onRemoveLoopRegion) {
          onRemoveLoopRegion(region.id);
        }
        return;
      }
    }

    if (onAddMarker) {
      onAddMarker(beat);
    }
  };

  // Mouse move - hover detection and drag preview
  const handleMouseMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;

    // Handle dragging
    if (dragState) {
      const currentBeat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
      const snappedBeat = snapEnabled && !e.shiftKey ? Math.round(currentBeat / snapSize) * snapSize : currentBeat;

      if (dragState.type === 'move-marker') {
        const moved = dragState.moved || Math.abs(x - dragState.startX) > 3;
        setDragState({ ...dragState, moved, previewTime: snappedBeat });
        return;
      } else if (dragState.type === 'scrub') {
        const targetBeat = Math.max(0, e.shiftKey ? currentBeat : snappedBeat);
        const screenX = targetBeat * pixelsPerBeat - viewport.scrollX;
        if (onSeek && lastScrubBeatRef.current !== targetBeat) {
          lastScrubBeatRef.current = targetBeat;
          onSeek(targetBeat);
        }
        onHoverBeat?.({
          beat: targetBeat,
          screenX,
          label: formatBarBeatDetail(targetBeat),
          isScrubbing: true
        });
        return;
      } else if (dragState.type === 'create') {
        // Update preview for loop creation
        const startTime = Math.min(dragState.startTime, snappedBeat);
        const endTime = Math.max(dragState.startTime, snappedBeat);
        setDragState({ ...dragState, endTime: snappedBeat, previewStart: startTime, previewEnd: endTime });
      } else if (dragState.type === 'resize-start') {
        // Resize start handle
        const region = loopRegions.find(r => r.id === dragState.regionId);
        if (region && snappedBeat < region.endTime) {
          setDragState({ ...dragState, newStartTime: snappedBeat });
        }
      } else if (dragState.type === 'resize-end') {
        // Resize end handle
        const region = loopRegions.find(r => r.id === dragState.regionId);
        if (region && snappedBeat > region.startTime) {
          setDragState({ ...dragState, newEndTime: snappedBeat });
        }
      } else if (dragState.type === 'move') {
        // Move entire region
        const delta = snappedBeat - dragState.startBeat;
        setDragState({ ...dragState, delta });
      }
      return;
    }

    // Priority 1: Hover detection for markers
    const hitMarker = findMarkerAt(x, y);
    if (hitMarker) {
      setHoveredMarkerId(hitMarker.id);
      setHoveredRegion(null);
      const markerScreenX = hitMarker.time * pixelsPerBeat - viewport.scrollX;
      onHoverBeat?.({
        beat: hitMarker.time,
        screenX: markerScreenX,
        label: `${hitMarker.label || t.marker.unnamed}, ${formatBarBeat(hitMarker.time)}`,
        isScrubbing: false
      });
      return;
    }
    setHoveredMarkerId(null);

    // Priority 2: Hover detection for loop regions
    let foundHover = null;
    for (const region of loopRegions) {
      const startX = region.startTime * pixelsPerBeat - viewport.scrollX;
      const endX = region.endTime * pixelsPerBeat - viewport.scrollX;

      // Check start handle
      if (Math.abs(x - startX) < 8) {
        foundHover = { regionId: region.id, handle: 'start' };
        break;
      }
      // Check end handle
      if (Math.abs(x - endX) < 8) {
        foundHover = { regionId: region.id, handle: 'end' };
        break;
      }
      // Check body
      if (x >= startX && x <= endX) {
        foundHover = { regionId: region.id, handle: 'body' };
      }
    }

    setHoveredRegion(foundHover);

    // Interactive transport seek preview (matches Channel Rack ghost playhead!)
    if (foundHover) {
      onHoverBeat?.(null);
    } else if (onSeek) {
      const rawBeat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
      const targetBeat = snapEnabled && !e.shiftKey ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;
      const screenX = targetBeat * pixelsPerBeat - viewport.scrollX;
      onHoverBeat?.({
        beat: targetBeat,
        screenX,
        label: formatBarBeatDetail(targetBeat),
        isScrubbing: false
      });
    }
  };

  // Mouse down - start drag operation
  const handleMouseDown = (e) => {
    // Only handle left mouse button
    if (e.button !== 0) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
    const beat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
    const snappedBeat = snapEnabled && !e.shiftKey ? Math.round(beat / snapSize) * snapSize : beat;

    // Priority 1: Dragging or clicking a marker tag!
    const hitMarker = findMarkerAt(x, y);
    if (hitMarker) {
      didMouseDownSeekRef.current = true;
      setDragState({
        type: 'move-marker',
        markerId: hitMarker.id,
        startX: x,
        originalTime: hitMarker.time,
        previewTime: hitMarker.time,
        moved: false
      });
      e.stopPropagation();
      return;
    }

    // Priority 2: Clicking on loop region handle or body
    if (hoveredRegion && onUpdateLoopRegion) {
      const region = loopRegions.find(r => r.id === hoveredRegion.regionId);
      if (region) {
        if (hoveredRegion.handle === 'start') {
          setDragState({ type: 'resize-start', regionId: region.id, startX: x, originalStart: region.startTime });
        } else if (hoveredRegion.handle === 'end') {
          setDragState({ type: 'resize-end', regionId: region.id, startX: x, originalEnd: region.endTime });
        } else if (hoveredRegion.handle === 'body') {
          setDragState({ type: 'move', regionId: region.id, startBeat: snappedBeat, originalStart: region.startTime, originalEnd: region.endTime });
        }
        e.stopPropagation();
        return;
      }
    }

    // Alt+Click to start creating loop region
    if (e.altKey && onAddLoopRegion) {
      setDragState({ type: 'create', startTime: snappedBeat, startX: x });
      e.stopPropagation();
      return;
    }

    // Standard left-click / drag scrubs playhead live!
    if (onSeek) {
      const targetBeat = Math.max(0, e.shiftKey ? beat : snappedBeat);
      didMouseDownSeekRef.current = true;
      lastScrubBeatRef.current = targetBeat;
      onSeek(targetBeat);
      onHoverBeat?.({
        beat: targetBeat,
        screenX: targetBeat * pixelsPerBeat - viewport.scrollX,
        label: formatBarBeatDetail(targetBeat),
        isScrubbing: true
      });
      setDragState({ type: 'scrub', startX: x });
      e.stopPropagation();
    }
  };

  // Mouse up - finalize drag operation
  const handleMouseUp = (e) => {
    if (!dragState) return;

    if (dragState.type === 'move-marker') {
      if (dragState.moved && onUpdateMarker && typeof dragState.previewTime === 'number') {
        onUpdateMarker(dragState.markerId, { time: Math.max(0, dragState.previewTime) });
      } else if (!dragState.moved && onSeek) {
        onSeek(Math.max(0, dragState.originalTime));
      }
    } else if (dragState.type === 'create' && dragState.previewEnd) {
      // Create new loop region
      const startTime = Math.min(dragState.startTime, dragState.previewEnd);
      const endTime = Math.max(dragState.startTime, dragState.previewEnd);
      if (endTime - startTime >= 0.25) { // Minimum duration
        onAddLoopRegion(startTime, endTime);
      }
    } else if (dragState.type === 'resize-start' && dragState.newStartTime !== undefined) {
      // Update start time
      onUpdateLoopRegion(dragState.regionId, { startTime: dragState.newStartTime });
    } else if (dragState.type === 'resize-end' && dragState.newEndTime !== undefined) {
      // Update end time
      onUpdateLoopRegion(dragState.regionId, { endTime: dragState.newEndTime });
    } else if (dragState.type === 'move' && dragState.delta !== undefined) {
      // Move region
      const newStart = dragState.originalStart + dragState.delta;
      const newEnd = dragState.originalEnd + dragState.delta;
      if (newStart >= 0) { // Don't allow moving before 0
        onUpdateLoopRegion(dragState.regionId, { startTime: newStart, endTime: newEnd });
      }
    }

    setDragState(null);
    lastScrubBeatRef.current = null;
    if (dragState.type === 'scrub' && onHoverBeat && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
      const rawBeat = Math.max(0, (viewport.scrollX + x) / pixelsPerBeat);
      const targetBeat = snapEnabled && !e.shiftKey ? Math.round(rawBeat / snapSize) * snapSize : rawBeat;
      onHoverBeat({
        beat: targetBeat,
        screenX: targetBeat * pixelsPerBeat - viewport.scrollX,
        label: formatBarBeatDetail(targetBeat),
        isScrubbing: false
      });
    }
  };

  // Cursor style based on hover state (unified DAWG studio cursors)
  const getCursor = () => {
    if (dragState) return CURSORS.grabbing;
    if (hoveredMarkerId) return CURSORS.grab;
    if (hoveredRegion) {
      if (hoveredRegion.handle === 'start') return CURSORS.resizeW;
      if (hoveredRegion.handle === 'end') return CURSORS.resizeE;
      if (hoveredRegion.handle === 'body') return CURSORS.grab;
    }
    return onSeek ? CURSORS.pointer : CURSORS.default;
  };

  const activeEditMarker = editingMarker
    ? markers.find(m => m.id === editingMarker.markerId)
    : null;

  const commitMarkerLabel = () => {
    if (!activeEditMarker || !editingMarker) return;
    const trimmed = editingMarker.draftLabel.trim();
    if (trimmed && trimmed !== activeEditMarker.label) {
      onUpdateMarker?.(activeEditMarker.id, { label: trimmed });
    }
  };

  const markerPopover = activeEditMarker && editingMarker ? (
    <div
      className="arr-v2-marker-popover"
      style={{ left: `${editingMarker.x}px`, top: `${editingMarker.y}px` }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <div className="arr-v2-marker-popover-header">
        <span className="arr-v2-marker-popover-badge">{t.marker.title(formatBarBeat(activeEditMarker.time))}</span>
        <button
          className="arr-v2-marker-popover-close"
          onClick={() => setEditingMarker(null)}
          title={t.marker.close}
        >
          ×
        </button>
      </div>
      <input
        ref={markerInputRef}
        className="arr-v2-marker-popover-input"
        type="text"
        value={editingMarker.draftLabel}
        onChange={(e) => setEditingMarker(prev => prev ? { ...prev, draftLabel: e.target.value } : null)}
        onBlur={commitMarkerLabel}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            commitMarkerLabel();
            setEditingMarker(null);
          } else if (e.key === 'Escape') {
            setEditingMarker(null);
          }
        }}
        placeholder={t.marker.name}
      />
      <div className="arr-v2-marker-popover-colors">
        {MARKER_COLORS.map(c => (
          <button
            key={c}
            className={`arr-v2-marker-color-dot ${activeEditMarker.color === c ? 'active' : ''}`}
            style={{ backgroundColor: c }}
            onClick={() => onUpdateMarker?.(activeEditMarker.id, { color: c })}
            title={t.colors[c]}
          />
        ))}
      </div>
      <div className="arr-v2-marker-popover-actions">
        <button
          className="arr-v2-marker-btn"
          onClick={() => {
            onSeek?.(activeEditMarker.time);
            setEditingMarker(null);
          }}
        >
          {t.marker.jump}
        </button>
        <button
          className="arr-v2-marker-btn arr-v2-marker-btn--danger"
          onClick={() => {
            onRemoveMarker?.(activeEditMarker.id);
            setEditingMarker(null);
          }}
        >
          {t.marker.remove}
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="arr-v2-timeline-ruler" style={{ height: `${height}px` }}>
      <canvas
        ref={canvasRef}
        className="arr-v2-timeline-canvas"
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          setHoveredRegion(null);
          setHoveredMarkerId(null);
          if (dragState?.type !== 'scrub') {
            onHoverBeat?.(null);
          }
          if (dragState && dragState.type !== 'move-marker' && dragState.type !== 'scrub') {
            setDragState(null);
          }
        }}
        style={{ cursor: getCursor() }}
      />
      {markerPopover && typeof document !== 'undefined' ? createPortal(markerPopover, document.body) : markerPopover}
    </div>
  );
}

export default TimelineRuler;
