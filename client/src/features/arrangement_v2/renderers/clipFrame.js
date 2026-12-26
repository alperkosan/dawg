/** What every clip shares: its colours, the name bar on top, the bars of the song running through it, and its outline. */

import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { snap, verticals } from '@/lib/rendering/crisp';
import { timeLines } from '@/lib/rendering/timeGrid';
import { groove, ink, lift, vivid } from '@/lib/rendering/themeInk';
import { CLIP_HEADER as HEADER } from './fades';

const RADIUS = 5;
const FONT = 'Archivo, Inter, system-ui, sans-serif';

const parseHex = (hex) => {
  const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim())?.[1];
  if (!digits) return null;
  const full = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
};
const parseTriplet = (text) => {
  const parts = String(text || '').split(',').map((part) => parseInt(part, 10));
  return parts.length === 3 && parts.every(Number.isFinite) ? parts : null;
};

function outline(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(0, width), Math.max(0, height), Math.max(0, Math.min(radius, width * 0.28)));
}

/** The clip's own colour, else its track's, else one for its kind */
export function clipColors(clip, track, accent) {
  const [r, g, b] = parseHex(clip?.color) || parseHex(track?.color) || parseTriplet(globalStyleCache.get(`--zenith-${accent}-rgb`)) || [130, 166, 217];
  const ground = parseHex(globalStyleCache.get('--zenith-bg-secondary')) || [11, 11, 15];
  const tint = (alpha) => ground.map((base, i) => Math.round(base + ([r, g, b][i] - base) * alpha)).join(', ');
  return {
    body: `rgb(${tint(0.17)})`,
    header: `rgb(${tint(0.42)})`,
    headerSelected: `rgb(${tint(0.62)})`,
    content: (alpha = 1) => `rgba(${vivid(r)}, ${vivid(g)}, ${vivid(b)}, ${alpha})`,
    border: `rgba(${r}, ${g}, ${b}, 0.55)`,
    borderHover: `rgb(${vivid(r)}, ${vivid(g)}, ${vivid(b)})`
  };
}

/** Three notes for a pattern, a wave for a recording, a way up for automation: the kind is told without reading */
function drawKind(ctx, kind, x, y) {
  ctx.fillStyle = ink(0.8);
  if (kind === 'audio') [3, 7, 9, 5, 2].forEach((h, i) => ctx.fillRect(x + i * 2, y + (9 - h) / 2, 1, h));
  else if (kind === 'automation') {
    ctx.strokeStyle = ink(0.8);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x, y + 8);
    ctx.lineTo(x + 3.5, y + 8);
    ctx.lineTo(x + 6.5, y + 1);
    ctx.lineTo(x + 10, y + 1);
    ctx.stroke();
  } else [[0, 0, 5], [3, 3.5, 6], [1, 7, 5]].forEach(([dx, dy, w]) => ctx.fillRect(x + dx, y + dy, w, 2));
}

function drawHeader(ctx, { clip, x, y, width, colors, isSelected, kind, visibleLeft }) {
  ctx.fillStyle = isSelected ? colors.headerSelected : colors.header;
  ctx.fillRect(x, y, width, HEADER);
  if (width < 16) return;

  // Scrolled past its start, a long clip still says its name
  const left = Math.min(Math.max(x, visibleLeft), x + width - 60);
  const from = Math.max(x, left) + 5;
  drawKind(ctx, kind, from, y + 5);

  const badges = [
    clip.loopCount > 1 && `×${clip.loopCount}`,
    kind === 'audio' && Math.abs(clip.gain || 0) >= 0.1 && `${clip.gain > 0 ? '+' : ''}${clip.gain.toFixed(1)} dB`
  ].filter(Boolean);
  let right = x + width - 6;
  ctx.textBaseline = 'middle';
  if (width > 90) {
    ctx.font = `500 10px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = ink(0.75);
    for (const badge of badges) {
      ctx.fillText(badge, right, y + HEADER / 2 + 1);
      right -= ctx.measureText(badge).width + 8;
    }
  }

  const room = right - from - 14;
  if (room < 14) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(from + 14, y, room, HEADER);
  ctx.clip();
  ctx.font = `500 11px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = ink(0.96);
  ctx.fillText(clip.name || '', from + 14, y + HEADER / 2 + 1);
  ctx.restore();
}

/**
 * Draws the frame and, inside it, `content(area)` with the space under the name bar.
 * `silent` is a clip that will not be heard: muted itself, or on a track that is muted or outside a solo.
 */
export function drawClipFrame(ctx, { clip, kind, colors, isSelected, isHovered, isDraggingOrigin, silent, scale, pixelsPerBeat, visibleWidth = Infinity }, box, content) {
  // Neighbours share an edge instead of overlapping by a fraction of a pixel
  const x = snap(box.x, scale);
  const y = snap(box.y, scale);
  const width = snap(box.x + box.width, scale) - x;
  const height = snap(box.y + box.height, scale) - y;
  if (width <= 0 || height <= 0) return;

  ctx.save();
  if (isDraggingOrigin) ctx.globalAlpha = 0.26;
  else if (silent || clip.muted) ctx.globalAlpha = 0.4;

  ctx.save();
  outline(ctx, x, y, width, height, RADIUS);
  ctx.clip();
  ctx.fillStyle = colors.body;
  ctx.fillRect(x, y, width, height);
  if (isHovered || isSelected) {
    ctx.fillStyle = ink(isSelected ? 0.08 : 0.04);
    ctx.fillRect(x, y, width, height);
  }

  // The song's bars run on through the clip, so its notes can be counted
  const area = { x, y: y + HEADER, width, height: height - HEADER };
  const firstBeat = clip.startTime + Math.max(0, -x) / pixelsPerBeat;
  const lastBeat = clip.startTime + Math.min(width, visibleWidth - x) / pixelsPerBeat;
  for (const { ink: strength, at } of timeLines(firstBeat, lastBeat, pixelsPerBeat)) {
    const inside = at.filter((beat) => beat > clip.startTime && beat < clip.startTime + clip.duration);
    verticals(ctx, inside.map((beat) => box.x + (beat - clip.startTime) * pixelsPerBeat), area.y, area.height, groove(strength * 0.7));
  }
  if (area.height > 6) content(area);
  drawHeader(ctx, { clip, x, y, width, colors, isSelected, kind, visibleLeft: 0 });

  if (clip.muted) {
    ctx.strokeStyle = lift(0.3);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let at = Math.max(x, x + Math.floor(-x / 10) * 10) - height; at < Math.min(x + width, visibleWidth); at += 10) {
      ctx.moveTo(at, y + height);
      ctx.lineTo(at + height, y);
    }
    ctx.stroke();
  }
  ctx.restore();

  const line = isSelected ? 2 : 1;
  ctx.strokeStyle = isSelected ? ink(1) : isHovered ? colors.borderHover : colors.border;
  ctx.lineWidth = line;
  outline(ctx, x + line / 2, y + line / 2, width - line, height - line, RADIUS - line / 2);
  ctx.stroke();
  ctx.restore();
}
