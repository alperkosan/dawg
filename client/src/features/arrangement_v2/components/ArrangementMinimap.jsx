/** The whole song in small, over the timeline: clips on their tracks, markers and loops (see ViewBar). */

import React, { useCallback } from 'react';
import { ViewBar } from '@/components/timeline/ViewBar';
import { SONG_ROOM, roomFor } from '@/lib/ui/viewRange';
import { useArrangementTexts } from '../arrangementTexts';
import './ArrangementMinimap.css';
import { lift } from '@/lib/rendering/themeInk';

export function ArrangementMinimap({ tracks = [], clips = [], markers = [], loopRegions = [], range, pixelsPerBeat = 48, onRange }) {
  const t = useArrangementTexts();

  const songEnd = Math.max(
    0,
    ...clips.map((c) => (c.startTime || 0) + (c.duration || 4)),
    ...loopRegions.map((r) => r.endTime || 0),
    ...markers.map((m) => m.time || 0)
  );
  const totalBeats = roomFor(songEnd, SONG_ROOM, 64);

  const paint = useCallback((ctx, w, h, span) => {
    const totalBeats = span / pixelsPerBeat;
    const beatToX = (beat) => (beat / totalBeats) * w;
    ctx.clearRect(-20, 0, w + 40, h);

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
  }, [tracks, clips, markers, loopRegions, pixelsPerBeat]);

  return (
    <ViewBar
      className="arr-v2-minimap"
      range={range}
      total={totalBeats * pixelsPerBeat}
      onRange={onRange}
      paint={paint}
      title={t.minimap}
    />
  );
}

export default ArrangementMinimap;
