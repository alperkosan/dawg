/**
 * 🎵 AUDIO CLIP RENDERER - ARRANGEMENT V2
 *
 * Renders audio clips with waveforms in the arrangement panel
 * - LOD-based waveform rendering (3 levels)
 * - Waveform caching for performance
 * - Fade in/out visualization
 * - Gain visualization
 * - Zenith theme styling
 */

import { getWaveformCache } from './WaveformCache';
import { globalStyleCache } from '@/lib/rendering/StyleCache';

// ============================================================================
// CONSTANTS
// ============================================================================

const PIXELS_PER_BEAT = 48;
const CLIP_CORNER_RADIUS = 7;

function traceRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width * 0.45, height * 0.45));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}

function parseRgbTriplet(triplet, fallback = [78, 205, 196]) {
  if (!triplet || typeof triplet !== 'string') return fallback;
  const parts = triplet.split(',').map(v => parseInt(v.trim(), 10));
  if (parts.length >= 3 && parts.every(n => !Number.isNaN(n))) {
    return [parts[0], parts[1], parts[2]];
  }
  return fallback;
}

function parseHexToRgb(hex) {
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
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return null;
}

/**
 * ✅ Generate audio clip colors dynamically from custom clip/track color or active Zenith theme
 */
function getAudioClipColors(clip, track) {
  const customRgb = parseHexToRgb(clip?.color) || parseHexToRgb(track?.color);
  const [r, g, b] = customRgb || parseRgbTriplet(globalStyleCache.get('--zenith-accent-cool-rgb'), [130, 166, 217]);
  const bgPrimary = globalStyleCache.get('--zenith-bg-secondary') || '#0B0B0F';
  const [br, bg, bb] = parseHexToRgb(bgPrimary) || [11, 11, 15];

  const lighten = (val) => Math.min(255, val + 42);

  return {
    baseDark: `rgba(${br}, ${bg}, ${bb}, 0.86)`,
    background: `rgba(${r}, ${g}, ${b}, 0.14)`,
    topAccent: `rgba(${r}, ${g}, ${b}, 0.94)`,
    topAccentSelected: `rgba(${lighten(r)}, ${lighten(g)}, ${lighten(b)}, 1)`,
    header: `rgba(${r}, ${g}, ${b}, 0.2)`,
    border: `rgba(${r}, ${g}, ${b}, 0.44)`,
    borderHover: `rgba(${lighten(r)}, ${lighten(g)}, ${lighten(b)}, 0.82)`,
    borderSelected: 'rgba(242, 239, 234, 0.96)',
    borderSelectedHalo: `rgba(${r}, ${g}, ${b}, 0.34)`,
    text: 'rgba(242, 239, 234, 0.94)',
    waveform: `rgba(${Math.min(255, r + 35)}, ${Math.min(255, g + 35)}, ${Math.min(255, b + 35)}, 0.9)`,
    fadeOverlay: `rgba(${r}, ${g}, ${b}, 0.14)`,
    sheen: 'rgba(255, 255, 255, 0.12)',
    gradientTop: `rgba(${r}, ${g}, ${b}, 0.15)`,
    gradientBottom: `rgba(${r}, ${g}, ${b}, 0.04)`
  };
}

// ============================================================================
// AUDIO CLIP RENDERER
// ============================================================================

/**
 * Render audio clip with waveform
 * @param {CanvasRenderingContext2D} ctx - Canvas context
 * @param {AudioBuffer} audioBuffer - Web Audio API buffer (can be null if not loaded)
 * @param {Object} clip - Clip data
 * @param {number} x - X position
 * @param {number} y - Y position
 * @param {number} width - Clip width
 * @param {number} height - Clip height
 * @param {boolean} isSelected - Is clip selected
 * @param {number} bpm - Current BPM
 * @param {number} lod - Level of detail (0-4 from useArrangementCanvas)
 * @param {number} pixelsPerBeat - Pixels per beat (for time scale)
 * @param {number} zoomX - Horizontal zoom factor
 * @param {Object} track - Track data (for color inheritance)
 */
export function renderAudioClip(ctx, audioBuffer, clip, x, y, width, height, isSelected, bpm = 140, lod = 2, pixelsPerBeat = 48, zoomX = 1, track = null, options = {}) {
  if (width <= 0.5 || height <= 0.5) return;
  ctx.save();

  const { isHovered = false, isDraggingOrigin = false } = options;
  const colors = getAudioClipColors(clip, track);
  const radius = Math.min(CLIP_CORNER_RADIUS, width * 0.28, height * 0.24);
  if (isDraggingOrigin) {
    ctx.globalAlpha = 0.26;
  } else if (clip?.muted) {
    ctx.globalAlpha = 0.42;
  }

  // Clip all interior layers to smooth rounded corners
  ctx.save();
  traceRoundedRect(ctx, x, y, width, height, radius);
  ctx.clip();

  drawClipBackground(ctx, x, y, width, height, isSelected, isHovered, colors);

  if (audioBuffer) {
    drawWaveform(ctx, audioBuffer, clip, x, y, width, height, bpm, lod, pixelsPerBeat, zoomX, colors);
  } else {
    drawLoadingPlaceholder(ctx, x, y, width, height, colors);
  }

  drawFadeOverlays(ctx, clip, x, y, width, height, bpm, colors, pixelsPerBeat, zoomX);

  if (clip?.muted) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    for (let sx = x - height; sx < x + width; sx += 10) {
      ctx.beginPath();
      ctx.moveTo(sx, y + height);
      ctx.lineTo(sx + height, y);
      ctx.stroke();
    }
  }

  ctx.fillStyle = colors.sheen;
  ctx.fillRect(x, y, width, 1);

  if (width > 40) {
    drawClipName(ctx, clip, x, y, width, height, colors);
  }

  ctx.restore();

  drawClipBorder(ctx, x, y, width, height, isSelected, isHovered, colors, radius);

  ctx.restore();
}

/**
 * Draw clip background with gradient
 */
function drawClipBackground(ctx, x, y, width, height, isSelected, isHovered, colors) {
  ctx.fillStyle = colors.baseDark;
  ctx.fillRect(x, y, width, height);

  const gradient = ctx.createLinearGradient(x, y, x, y + height);
  gradient.addColorStop(0, colors.gradientTop);
  gradient.addColorStop(1, colors.gradientBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, width, height);

  if (isSelected) {
    ctx.fillStyle = 'rgba(242, 239, 234, 0.065)';
    ctx.fillRect(x, y, width, height);
  } else if (isHovered) {
    ctx.fillStyle = 'rgba(242, 239, 234, 0.04)';
    ctx.fillRect(x, y, width, height);
  }

  // Subtle top bar + 0dB waveform center axis
  ctx.fillStyle = isSelected ? colors.topAccentSelected : colors.topAccent;
  ctx.fillRect(x, y, width, isSelected ? 2.5 : 2);

  if (height > 34) {
    const midY = Math.round(y + height / 2) + 0.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, midY);
    ctx.lineTo(x + width, midY);
    ctx.stroke();
  }
}

/**
 * Draw waveform with LOD and caching
 * Waveform is time-scale accurate (doesn't stretch when resizing)
 */
function drawWaveform(ctx, audioBuffer, clip, x, y, width, height, bpm, lod, pixelsPerBeat, zoomX, colors) {
  // ✅ FIX: Don't render waveform if clip is too small (< 2 pixels)
  if (width < 2) {
    // Skip silently - this is expected at extreme zoom levels
    return;
  }

  // Get waveform cache
  const waveformCache = getWaveformCache();

  // Calculate LOD for waveform cache (map arrangement LOD to waveform LOD)
  // Arrangement LOD: 0 (zoomed in) -> 4 (zoomed out)
  // Waveform LOD: 0 (low detail) -> 2 (high detail)
  const waveformLOD = lod >= 3 ? 0 : lod >= 1 ? 1 : 2;

  // Try to get from cache (passes waveformColor so color changes invalidate cleanly)
  const waveformHeight = Math.max(1, Math.floor(height - 16)); // Leave space for padding
  let waveformCanvas = waveformCache.get(
    clip.id,
    clip,
    width,
    waveformHeight,
    bpm,
    waveformLOD,
    pixelsPerBeat,
    zoomX,
    colors.waveform
  );

  // Render if not cached (or if clip expanded wider than cached width)
  if (!waveformCanvas) {
    waveformCanvas = waveformCache.renderWaveform(
      audioBuffer,
      clip,
      width,
      waveformHeight,
      bpm,
      waveformLOD,
      { waveformColor: colors.waveform },
      pixelsPerBeat,
      zoomX
    );

    if (waveformCanvas) {
      waveformCache.set(
        clip.id,
        clip,
        width,
        waveformHeight,
        bpm,
        waveformLOD,
        waveformCanvas,
        pixelsPerBeat,
        zoomX,
        colors.waveform
      );
    }
  }

  // Draw cached waveform using 9-arg source-rect CROP so shortening a clip NEVER stretches/reshapes!
  if (waveformCanvas && waveformCanvas.width > 0 && waveformCanvas.height > 0) {
    const drawWidth = Math.min(waveformCanvas.width, Math.ceil(width));
    const drawHeight = Math.min(waveformCanvas.height, waveformHeight);
    if (drawWidth > 0 && drawHeight > 0) {
      ctx.save();
      ctx.globalAlpha = 0.8;
      ctx.drawImage(
        waveformCanvas,
        0, 0, drawWidth, drawHeight, // Source rect: 1:1 crop from left
        x, y + 8, drawWidth, drawHeight // Dest rect: exact 1:1 pixel dimensions
      );
      ctx.restore();
    }
  }
}

/**
 * Draw loading placeholder when audio buffer not loaded
 */
function drawLoadingPlaceholder(ctx, x, y, width, height, colors) {
  ctx.save();

  // Loading text
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.font = '11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Loading...', x + width / 2, y + height / 2);

  // Loading spinner (simple pulsing dots)
  const time = Date.now() / 1000;
  for (let i = 0; i < 3; i++) {
    const alpha = 0.2 + 0.3 * Math.sin(time * 3 + i * Math.PI / 3);
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.beginPath();
    ctx.arc(x + width / 2 - 12 + i * 12, y + height / 2 + 16, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Draw fade in/out overlays
 */
function drawFadeOverlays(ctx, clip, x, y, width, height, bpm, colors, pixelsPerBeat = PIXELS_PER_BEAT, zoomX = 1) {
  const { fadeIn = 0, fadeOut = 0 } = clip;
  const pxPerBeatZoomed = pixelsPerBeat * zoomX;

  if (fadeIn > 0) {
    const fadeInWidth = Math.min(fadeIn * pxPerBeatZoomed, width / 2);

    // Fade in gradient
    const fadeInGradient = ctx.createLinearGradient(x, y, x + fadeInWidth, y);
    fadeInGradient.addColorStop(0, 'rgba(0, 0, 0, 0.4)');
    fadeInGradient.addColorStop(1, 'rgba(0, 0, 0, 0)');

    ctx.fillStyle = fadeInGradient;
    ctx.fillRect(x, y, fadeInWidth, height);

    // Fade in triangle indicator (subtle)
    ctx.save();
    ctx.fillStyle = colors.fadeOverlay;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + fadeInWidth, y + height / 2);
    ctx.lineTo(x, y + height);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  if (fadeOut > 0) {
    const fadeOutWidth = Math.min(fadeOut * pxPerBeatZoomed, width / 2);

    // Fade out gradient
    const fadeOutGradient = ctx.createLinearGradient(x + width - fadeOutWidth, y, x + width, y);
    fadeOutGradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
    fadeOutGradient.addColorStop(1, 'rgba(0, 0, 0, 0.4)');

    ctx.fillStyle = fadeOutGradient;
    ctx.fillRect(x + width - fadeOutWidth, y, fadeOutWidth, height);

    // Fade out triangle indicator (subtle)
    ctx.save();
    ctx.fillStyle = colors.fadeOverlay;
    ctx.beginPath();
    ctx.moveTo(x + width, y);
    ctx.lineTo(x + width - fadeOutWidth, y + height / 2);
    ctx.lineTo(x + width, y + height);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Draw smooth rounded clip border with crisp selection halo & hover state
 */
function drawClipBorder(ctx, x, y, width, height, isSelected, isHovered, colors, radius = CLIP_CORNER_RADIUS) {
  ctx.save();
  ctx.lineJoin = 'round';
  if (isSelected) {
    ctx.strokeStyle = colors.borderSelectedHalo;
    ctx.lineWidth = 3.5;
    traceRoundedRect(ctx, x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1), radius);
    ctx.stroke();

    ctx.strokeStyle = colors.borderSelected;
    ctx.lineWidth = 1.75;
    traceRoundedRect(ctx, x + 0.85, y + 0.85, Math.max(0, width - 1.7), Math.max(0, height - 1.7), radius);
    ctx.stroke();
  } else if (isHovered) {
    ctx.strokeStyle = colors.borderHover;
    ctx.lineWidth = 1.35;
    traceRoundedRect(ctx, x + 0.65, y + 0.65, Math.max(0, width - 1.3), Math.max(0, height - 1.3), radius);
    ctx.stroke();
  } else {
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    traceRoundedRect(ctx, x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1), radius);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw clip name with clipping
 */
function drawClipName(ctx, clip, x, y, width, height, colors) {
  ctx.save();

  const hasGainBadge = typeof clip.gain === 'number' && Math.abs(clip.gain) >= 0.1 && width > 85;
  const hasMuteBadge = Boolean(clip.muted) && width > 70;
  const hasFrozenBadge = Boolean(clip.isFrozen) && width > 78;
  const rightReserve = (hasMuteBadge ? 42 : hasGainBadge ? 52 : 0) + (hasFrozenBadge ? 54 : 0) + 12;

  ctx.beginPath();
  ctx.rect(x + 6, y + 4, Math.max(0, width - rightReserve), 16);
  ctx.clip();

  ctx.fillStyle = colors.text;
  ctx.font = '11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 2;
  ctx.fillText(clip.name || 'Audio Clip', x + 8, y + 6);

  ctx.restore();

  let badgeRightX = x + width - 6;

  if (hasMuteBadge) {
    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.92)';
    ctx.font = 'bold 9px Inter, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('MUTE', badgeRightX, y + 6);
    ctx.restore();
    badgeRightX -= 36;
  } else if (hasGainBadge) {
    ctx.save();
    const sign = clip.gain > 0 ? '+' : '';
    ctx.fillStyle = clip.gain > 0 ? 'rgba(251, 191, 36, 0.95)' : 'rgba(148, 163, 184, 0.95)';
    ctx.font = 'bold 9px Inter, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(`${sign}${clip.gain.toFixed(1)}dB`, badgeRightX, y + 6);
    ctx.restore();
    badgeRightX -= 46;
  }

  if (hasFrozenBadge) {
    ctx.save();
    const pillW = 46;
    const pillH = 13;
    const pillX = badgeRightX - pillW;
    const pillY = y + 4;
    ctx.fillStyle = 'rgba(6, 182, 212, 0.28)';
    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.72)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.fillStyle = 'rgba(165, 243, 252, 0.98)';
    ctx.font = 'bold 8.5px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('❄ AUDIO', pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    ctx.restore();
  }
}

/**
 * Calculate if clip is in viewport (for culling)
 */
export function isClipInViewport(clip, visibleBeats) {
  const clipEndBeat = clip.startTime + clip.duration;
  return !(clipEndBeat < visibleBeats.start || clip.startTime > visibleBeats.end);
}

/**
 * Get clip bounds in pixels
 */
export function getClipBounds(clip, trackIndex, constants, viewport) {
  const x = clip.startTime * constants.PIXELS_PER_BEAT * viewport.zoomX;
  const y = trackIndex * 80 * viewport.zoomY + 4; // 80 is default track height
  const width = clip.duration * constants.PIXELS_PER_BEAT * viewport.zoomX;
  const height = 80 * viewport.zoomY - 8; // Leave padding

  return { x, y, width, height };
}
