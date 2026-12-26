/**
 * 🗺️ ARRANGEMENT OVERVIEW MINIMAP
 *
 * Interactive Ableton / FL Studio style song overview bar:
 * - Renders miniature clips across all tracks, markers, loop regions
 * - Draggable viewport frame to pan smoothly across the song
 * - Click anywhere to jump viewport immediately
 */

import React, { useRef, useEffect, useCallback } from 'react';
import { useArrangementTexts } from '../arrangementTexts';
import './ArrangementMinimap.css';
import { lift } from '@/lib/rendering/themeInk';

export function ArrangementMinimap({
  tracks = [],
  clips = [],
  markers = [],
  loopRegions = [],
  viewport,
  canvasWidth = 800,
  pixelsPerBeat = 48,
  onScrollX
}) {
  const t = useArrangementTexts();
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const dragRef = useRef(null);

  // Compute overview total beat span (at least 64 beats / 16 bars, or farthest clip + 16 beats)
  const maxClipEnd = clips.reduce((max, c) => Math.max(max, (c.startTime || 0) + (c.duration || 4)), 0);
  const maxLoopEnd = loopRegions.reduce((max, r) => Math.max(max, r.endTime || 0), 0);
  const maxMarker = markers.reduce((max, m) => Math.max(max, m.time || 0), 0);
  const pxPerBeatZoomed = Math.max(1, pixelsPerBeat * (viewport?.zoomX || 1));
  const visibleEndBeat = ((viewport?.scrollX || 0) + Math.max(200, canvasWidth)) / pxPerBeatZoomed;
  const totalBeats = Math.max(64, Math.ceil((Math.max(maxClipEnd, maxLoopEnd, maxMarker, visibleEndBeat) + 16) / 16) * 16);

  // Draw minimap canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const w = rect.width;
    const h = rect.height;
    const beatToX = (beat) => (beat / totalBeats) * w;

    // Subtle bar grid ticks every 4 bars (16 beats)
    ctx.strokeStyle = lift(0.06);
    ctx.lineWidth = 1;
    for (let beat = 16; beat < totalBeats; beat += 16) {
      const x = Math.round(beatToX(beat)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Loop regions
    loopRegions.forEach(r => {
      const x1 = beatToX(r.startTime);
      const x2 = beatToX(r.endTime);
      ctx.fillStyle = 'rgba(34, 197, 94, 0.2)';
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h);
    });

    // Clips per track
    const trackCount = Math.max(1, tracks.length);
    const laneH = Math.max(2, (h - 4) / trackCount);
    const trackIndexMap = new Map(tracks.map((t, i) => [t.id, i]));

    clips.forEach(clip => {
      const idx = trackIndexMap.get(clip.trackId);
      if (idx === undefined) return;
      const track = tracks[idx];
      const cx = beatToX(clip.startTime || 0);
      const cw = Math.max(2, beatToX(clip.duration || 4));
      const cy = 2 + idx * laneH;
      const ch = Math.max(1.5, laneH - 1);

      ctx.fillStyle = clip.muted
        ? 'rgba(148, 163, 184, 0.35)'
        : (clip.color || track?.color || (clip.type === 'audio' ? '#4ecdc4' : '#ffb627'));
      ctx.globalAlpha = clip.muted ? 0.35 : 0.85;
      ctx.fillRect(cx, cy, cw, ch);
    });
    ctx.globalAlpha = 1;

    // Markers
    markers.forEach(m => {
      const mx = beatToX(m.time);
      ctx.fillStyle = m.color || '#8b5cf6';
      ctx.fillRect(mx, 0, 1.5, h);
    });
  }, [tracks, clips, markers, loopRegions, totalBeats, viewport?.width]);

  // Viewport frame geometry in %
  const viewStartBeat = (viewport?.scrollX || 0) / pxPerBeatZoomed;
  const viewWidthBeats = Math.max(200, canvasWidth) / pxPerBeatZoomed;
  const frameLeftPct = Math.max(0, Math.min(100, (viewStartBeat / totalBeats) * 100));
  const frameWidthPct = Math.max(4, Math.min(100 - frameLeftPct, (viewWidthBeats / totalBeats) * 100));

  const scrollToClientX = useCallback((clientX, centerFrame = true) => {
    const container = containerRef.current;
    if (!container || !onScrollX) return;
    const rect = container.getBoundingClientRect();
    const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const clickedBeat = (relX / Math.max(1, rect.width)) * totalBeats;
    const targetBeat = centerFrame ? Math.max(0, clickedBeat - viewWidthBeats / 2) : Math.max(0, clickedBeat);
    onScrollX(targetBeat * pxPerBeatZoomed);
  }, [totalBeats, viewWidthBeats, pxPerBeatZoomed, onScrollX]);

  const handleMouseDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const relPct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const isInsideFrame = relPct >= frameLeftPct && relPct <= frameLeftPct + frameWidthPct;

    dragRef.current = {
      startClientX: e.clientX,
      startScrollX: viewport?.scrollX || 0,
      isFrameDrag: isInsideFrame
    };

    if (!isInsideFrame) {
      scrollToClientX(e.clientX, true);
    }

    const onMove = (moveEvent) => {
      if (!dragRef.current || !containerRef.current) return;
      const r = containerRef.current.getBoundingClientRect();
      if (dragRef.current.isFrameDrag) {
        const dxPx = moveEvent.clientX - dragRef.current.startClientX;
        const deltaBeats = (dxPx / Math.max(1, r.width)) * totalBeats;
        const nextScrollX = Math.max(0, dragRef.current.startScrollX + deltaBeats * pxPerBeatZoomed);
        onScrollX?.(nextScrollX);
      } else {
        scrollToClientX(moveEvent.clientX, true);
      }
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      ref={containerRef}
      className="arr-v2-minimap"
      onMouseDown={handleMouseDown}
      title={t.minimap}
    >
      <canvas ref={canvasRef} className="arr-v2-minimap-canvas" />
      <div
        className="arr-v2-minimap-viewport"
        style={{
          left: `${frameLeftPct}%`,
          width: `${frameWidthPct}%`
        }}
      />
    </div>
  );
}

export default ArrangementMinimap;
