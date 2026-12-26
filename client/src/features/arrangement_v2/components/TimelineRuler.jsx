/**
 * The ruler of the arrangement: bars, markers and loops.
 * Click or drag moves the playhead (Shift: off the grid). With Ctrl or Alt a drag sets a loop, or moves the
 * one it starts in; the edges of a loop can always be dragged. The piano roll's ruler works the same.
 */

import React, { useRef, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { draggedLoop, edgeScroller, isLoopKey, loopPart, takeLoop } from '@/lib/ui/loopGestures';
import { snap, verticals } from '@/lib/rendering/crisp';
import { BARS_PER_PHRASE, barStepFor } from '@/lib/rendering/timeGrid';
import { arrangementTexts, useArrangementTexts } from '../arrangementTexts';
import './TimelineRuler.css';

const MARKER_FONT = 'bold 10px Inter, system-ui, sans-serif';
const markerTagWidth = (ctx, label) => Math.max(36, ctx.measureText(label || arrangementTexts().marker.unnamed).width + 14);

const PIXELS_PER_BEAT = 48;
const MIN_LOOP = 0.25; // beats
const GRIP = 7; // px around the edge of a loop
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
  playedLoopId = null,
  onScrollBy,
  snapEnabled = false,
  snapSize = 1
}) {
  const t = useArrangementTexts();
  const canvasRef = useRef(null);
  const [dragState, setDragState] = useState(null); // { type: 'scrub' | 'marker' | 'loop', ... }
  const [width, setWidth] = useState(0);
  const [hoveredRegion, setHoveredRegion] = useState(null); // { regionId, handle: 'start'|'end'|'body' }
  const [hoveredMarkerId, setHoveredMarkerId] = useState(null);
  const [editingMarker, setEditingMarker] = useState(null); // { markerId, x, y, draftLabel }
  const [themeVersion, setThemeVersion] = useState(0);
  const markerInputRef = useRef(null);
  const lastScrubBeatRef = useRef(null);

  const pixelsPerBeat = PIXELS_PER_BEAT * viewport.zoomX;
  const rawBeatAt = (e) => (viewport.scrollX + e.clientX - canvasRef.current.getBoundingClientRect().left) / pixelsPerBeat;
  const beatAt = (e) => {
    const raw = rawBeatAt(e);
    return Math.max(0, snapEnabled && !e.shiftKey ? Math.round(raw / snapSize) * snapSize : raw);
  };

  const showPlace = (beat, isScrubbing) => onHoverBeat?.({
    beat,
    screenX: beat * pixelsPerBeat - viewport.scrollX,
    label: formatBarBeatDetail(beat),
    isScrubbing
  });
  const scrubTo = (beat) => {
    if (lastScrubBeatRef.current !== beat) {
      lastScrubBeatRef.current = beat;
      onSeek?.(beat);
    }
    showPlace(beat, true);
  };

  const followDrag = (e) => {
    if (!dragState || !canvasRef.current) return;
    if (dragState.type === 'scrub') scrubTo(beatAt(e));
    else if (dragState.type === 'marker') {
      const moved = dragState.moved || Math.abs(e.clientX - dragState.startX) > 3;
      setDragState({ ...dragState, moved, time: beatAt(e) });
    } else setDragState({ ...dragState, loop: draggedLoop(dragState.hold, beatAt(e), MIN_LOOP) });
  };

  const endDrag = (e) => {
    setDragState(null);
    lastScrubBeatRef.current = null;
    onHoverBeat?.(null);
    if (!e || !dragState || !canvasRef.current) return;
    if (dragState.type === 'marker') {
      if (dragState.moved) onUpdateMarker?.(dragState.markerId, { time: beatAt(e) });
      else onSeek?.(dragState.time);
    } else if (dragState.type === 'loop') {
      const { hold, regionId } = dragState;
      const loop = draggedLoop(hold, beatAt(e), MIN_LOOP);
      if (!loop) return;
      if (!regionId) onAddLoopRegion?.(loop.start, loop.end);
      else if (loop.start !== hold.loop.start || loop.end !== hold.loop.end) onUpdateLoopRegion?.(regionId, { startTime: loop.start, endTime: loop.end });
    }
  };

  // A drag goes on wherever the pointer is, and scrolls the view past its edges
  const dragHandlers = useRef({});
  useLayoutEffect(() => { dragHandlers.current = { followDrag, endDrag, onScrollBy }; });
  const isDragging = Boolean(dragState);
  useEffect(() => {
    if (!isDragging) return;
    let last = null;
    const scroller = edgeScroller(
      () => canvasRef.current.getBoundingClientRect(),
      (pixels) => { dragHandlers.current.onScrollBy?.(pixels); dragHandlers.current.followDrag(last); }
    );
    const move = (e) => { last = e; dragHandlers.current.followDrag(e); scroller.follow(e.clientX); };
    const up = (e) => dragHandlers.current.endDrag(e);
    const cancel = () => dragHandlers.current.endDrag(null);
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('blur', cancel);
    return () => {
      scroller.stop();
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      window.removeEventListener('blur', cancel);
    };
  }, [isDragging]);

  // The numbers are drawn for a width; hiding the clip list changes it
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, []);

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
    loopRegions.forEach(saved => {
      const held = dragState?.type === 'loop' && dragState.regionId === saved.id ? dragState.loop : null;
      const region = held ? { ...saved, startTime: held.start, endTime: held.end } : saved;
      ctx.globalAlpha = held || region.id === playedLoopId ? 1 : 0.4; // only one of them is played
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
        const labelX = Math.max(4, startX + 6);
        const labelY = height - 17; // under the row of the markers
        if (labelX < rect.width - 50) {
          ctx.fillStyle = region.color || '#22c55e';
          ctx.font = isHovered ? 'bold 11px Inter, system-ui, sans-serif' : 'bold 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(region.label, labelX, labelY);
        }

        // Duration display when hovered
        if ((isHovered || held) && visibleWidth > 150) {
          ctx.fillStyle = textPrimary;
          ctx.font = '500 10px Archivo, Inter, system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(t.span(region.endTime - region.startTime), visibleEndX - 8, labelY);
          ctx.textAlign = 'left';
        }
      }
    });
    ctx.globalAlpha = 1;

    // Draw interactive markers (draggable pill flag + vertical line)
    markers.forEach(marker => {
      const isDraggingThis = dragState?.type === 'marker' && dragState.markerId === marker.id;
      const effectiveTime = isDraggingThis ? dragState.time : marker.time;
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

    // A loop that is being drawn
    if (dragState?.type === 'loop' && !dragState.regionId && dragState.loop) {
      const ghostColor = '#22c55e';
      const ghostStartX = dragState.loop.start * pixelsPerBeat - viewport.scrollX;
      const ghostEndX = dragState.loop.end * pixelsPerBeat - viewport.scrollX;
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

    // Draw bottom border
    ctx.strokeStyle = borderMedium;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height - 0.5);
    ctx.lineTo(rect.width, height - 0.5);
    ctx.stroke();
  }, [viewport, height, markers, loopRegions, hoveredRegion, hoveredMarkerId, editingMarker, dragState, themeVersion, t, width, playedLoopId, pixelsPerBeat]);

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

  const loopUnder = (e) => {
    const at = rawBeatAt(e);
    let found = null;
    for (const region of loopRegions) {
      const part = loopPart({ start: region.startTime, end: region.endTime }, at, GRIP / pixelsPerBeat);
      if (part && (!found || part !== 'body')) found = { region, part };
    }
    return found;
  };
  const markerUnder = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return findMarkerAt(e.clientX - rect.left, e.clientY - rect.top);
  };

  // A marker: edit it. A loop: remove it. Anywhere else: a new marker
  const actOn = (e) => {
    const marker = markerUnder(e);
    if (marker) {
      openMarkerEditor(marker, e.clientX, e.clientY);
      return;
    }
    const loop = loopUnder(e);
    if (loop) onRemoveLoopRegion?.(loop.region.id);
    else onAddMarker?.(beatAt(e));
  };
  const handleDoubleClick = (e) => {
    e.stopPropagation();
    actOn(e);
  };
  const handleContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    actOn(e);
  };

  const handleMouseMove = (e) => {
    if (dragState) return; // the window follows it
    const marker = markerUnder(e);
    setHoveredMarkerId(marker?.id ?? null);
    if (marker) {
      setHoveredRegion(null);
      onHoverBeat?.({
        beat: marker.time,
        screenX: marker.time * pixelsPerBeat - viewport.scrollX,
        label: `${marker.label || t.marker.unnamed}, ${formatBarBeat(marker.time)}`,
        isScrubbing: false
      });
      return;
    }

    const loop = loopUnder(e);
    // Held in the hand only where a press would take the loop
    const takes = loop && (loop.part !== 'body' || isLoopKey(e));
    setHoveredRegion(loop ? { regionId: loop.region.id, handle: loop.part, takes } : null);
    if (takes) onHoverBeat?.(null);
    else if (onSeek) showPlace(beatAt(e), false);
  };

  const handleMouseDown = (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const marker = markerUnder(e);
    if (marker) {
      setDragState({ type: 'marker', markerId: marker.id, startX: e.clientX, time: marker.time, moved: false });
      return;
    }

    const at = beatAt(e);
    const under = loopUnder(e);
    const loop = under && { start: under.region.startTime, end: under.region.endTime };
    const hold = takeLoop(e, under?.part ?? null, at, loop);
    if (hold) {
      setDragState({ type: 'loop', hold, regionId: hold.loop ? under.region.id : null, loop: hold.loop });
      return;
    }
    if (onSeek) {
      scrubTo(at);
      setDragState({ type: 'scrub' });
    }
  };

  // Cursor style based on hover state (unified DAWG studio cursors)
  const getCursor = () => {
    if (dragState?.hold?.part === 'start' || dragState?.hold?.part === 'end') return CURSORS.resizeCol;
    if (dragState && dragState.type !== 'scrub') return CURSORS.grabbing;
    if (hoveredMarkerId) return CURSORS.grab;
    if (hoveredRegion) {
      if (hoveredRegion.handle === 'start') return CURSORS.resizeW;
      if (hoveredRegion.handle === 'end') return CURSORS.resizeE;
      if (hoveredRegion.takes) return CURSORS.grab;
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
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          setHoveredRegion(null);
          setHoveredMarkerId(null);
          if (!dragState) onHoverBeat?.(null);
        }}
        style={{ cursor: getCursor() }}
      />
      {markerPopover && typeof document !== 'undefined' ? createPortal(markerPopover, document.body) : markerPopover}
    </div>
  );
}

export default TimelineRuler;
