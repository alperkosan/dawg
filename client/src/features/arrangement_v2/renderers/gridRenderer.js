/**
 * 🎨 GRID RENDERER - ARRANGEMENT V2 (Modern High-DPI Batched Renderer)
 *
 * - Alternating bar-band phrasing shading + alternating track lanes
 * - Crisp sub-pixel aligned (0.5px) batched vertical/horizontal strokes
 * - Visual feedback for muted / locked track lanes
 * - Theme-aware via StyleCache
 */

const FALLBACK_COLORS = {
  background: '#050507',
  trackLaneEven: 'rgba(242, 239, 234, 0.018)',
  trackLaneOdd: 'rgba(0, 0, 0, 0.14)',
  barBandAlt: 'rgba(242, 239, 234, 0.018)',
  gridLine: 'rgba(242, 239, 234, 0.045)',
  gridLineBeat: 'rgba(242, 239, 234, 0.09)',
  gridLineBar: 'rgba(242, 239, 234, 0.22)',
  trackBorder: 'rgba(242, 239, 234, 0.10)',
  lockedWash: 'rgba(0, 0, 0, 0.24)'
};

export function getZenithColors(styleCache) {
  if (!styleCache) {
    return FALLBACK_COLORS;
  }

  try {
    const bgPrimary = styleCache.get('--zenith-bg-primary') || FALLBACK_COLORS.background;
    const borderSubtle = styleCache.get('--zenith-border-subtle') || FALLBACK_COLORS.gridLine;
    const borderMedium = styleCache.get('--zenith-border-medium') || FALLBACK_COLORS.gridLineBeat;
    const borderStrong = styleCache.get('--zenith-border-strong') || FALLBACK_COLORS.gridLineBar;

    return {
      background: bgPrimary,
      trackLaneEven: FALLBACK_COLORS.trackLaneEven,
      trackLaneOdd: FALLBACK_COLORS.trackLaneOdd,
      barBandAlt: FALLBACK_COLORS.barBandAlt,
      gridLine: borderSubtle,
      gridLineBeat: borderMedium,
      gridLineBar: borderStrong,
      trackBorder: borderMedium,
      lockedWash: FALLBACK_COLORS.lockedWash
    };
  } catch {
    return FALLBACK_COLORS;
  }
}

const PIXELS_PER_BEAT = 48;
const DEFAULT_TRACK_HEIGHT = 80;

export function drawGrid(
  ctx,
  width,
  height,
  viewport,
  tracks,
  snapSize = 0.25,
  styleCache = null,
  uniformTrackHeight = null
) {
  const { offsetX, offsetY, zoomX, zoomY } = viewport;
  const pixelsPerBeat = PIXELS_PER_BEAT * zoomX;
  const resolvedTrackHeight =
    typeof uniformTrackHeight === 'number' && uniformTrackHeight > 0
      ? uniformTrackHeight
      : DEFAULT_TRACK_HEIGHT * zoomY;
  const colors = getZenithColors(styleCache);

  // 1. Base obsidian background
  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, width, height);

  // 2. Alternating bar-band phrasing shading (4-beat bars)
  drawBarBands(ctx, width, height, offsetX, pixelsPerBeat, colors);

  // 3. Alternating track lanes (+ subtle wash for muted/locked tracks)
  drawTrackLanes(ctx, width, height, tracks, offsetY, resolvedTrackHeight, colors);

  // 4. Batched vertical grid lines (subdivisions -> beats -> bars)
  drawVerticalGridLines(ctx, width, height, offsetX, pixelsPerBeat, snapSize, colors);

  // 5. Batched horizontal track dividers
  drawTrackBorders(ctx, width, height, tracks, offsetY, resolvedTrackHeight, colors);
}

/** Zoomed out, only every 2nd, 4th, 8th... bar keeps its line or number, so they stay `minPx` apart. */
export function barStepFor(pixelsPerBeat, minPx) {
  let step = 1;
  while (step * 4 * pixelsPerBeat < minPx && step < 1024) step *= 2;
  return step;
}

function drawBarBands(ctx, width, height, offsetX, pixelsPerBeat, colors) {
  const beatsPerBar = 4;
  const barWidth = beatsPerBar * pixelsPerBeat;
  if (barWidth < 8) return;

  const startBar = Math.floor(offsetX / barWidth);
  const endBar = Math.ceil((offsetX + width) / barWidth);

  ctx.fillStyle = colors.barBandAlt;
  for (let bar = startBar; bar <= endBar; bar++) {
    if (Math.abs(bar) % 2 === 1) {
      const x = bar * barWidth - offsetX;
      ctx.fillRect(x, 0, barWidth, height);
    }
  }
}

function drawTrackLanes(ctx, width, height, tracks, offsetY, trackHeight, colors) {
  let y = -offsetY;

  for (let index = 0; index < tracks.length; index++) {
    const track = tracks[index];

    if (y + trackHeight < 0) {
      y += trackHeight;
      continue;
    }
    if (y > height) break;

    ctx.fillStyle = index % 2 === 0 ? colors.trackLaneEven : colors.trackLaneOdd;
    ctx.fillRect(0, y, width, trackHeight);

    if (track.muted || track.locked) {
      ctx.fillStyle = colors.lockedWash;
      ctx.fillRect(0, y, width, trackHeight);
    }

    y += trackHeight;
  }
}

function drawVerticalGridLines(ctx, width, height, offsetX, pixelsPerBeat, snapSize, colors) {
  const beatsPerBar = 4;
  const startBeat = Math.floor(offsetX / pixelsPerBeat);
  const endBeat = Math.ceil((offsetX + width) / pixelsPerBeat) + 1;

  // Subdivisions (only when zoomed in enough to avoid visual clutter)
  if (pixelsPerBeat > 56 && snapSize > 0 && snapSize < 1) {
    const subdivisions = Math.min(8, Math.floor(1 / snapSize));
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = colors.gridLine;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.6;

    for (let beat = startBeat; beat < endBeat; beat++) {
      const beatX = beat * pixelsPerBeat - offsetX;
      for (let i = 1; i < subdivisions; i++) {
        const sx = Math.round(beatX + i * snapSize * pixelsPerBeat) + 0.5;
        if (sx >= 0 && sx <= width) {
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, height);
        }
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // Beat lines (non-bar beats)
  if (pixelsPerBeat >= 14) {
    ctx.beginPath();
    ctx.strokeStyle = colors.gridLineBeat;
    ctx.lineWidth = 1;
    for (let beat = startBeat; beat < endBeat; beat++) {
      if (beat % beatsPerBar === 0) continue;
      const x = Math.round(beat * pixelsPerBeat - offsetX) + 0.5;
      if (x >= 0 && x <= width) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
    }
    ctx.stroke();
  }

  // Bar lines (crisp architectural 1.5px rules)
  const beatsPerLine = beatsPerBar * barStepFor(pixelsPerBeat, 20);
  ctx.beginPath();
  ctx.strokeStyle = colors.gridLineBar;
  ctx.lineWidth = 1.5;
  for (let beat = startBeat; beat < endBeat; beat++) {
    if (beat % beatsPerLine !== 0) continue;
    const x = Math.round(beat * pixelsPerBeat - offsetX) + 0.5;
    if (x >= 0 && x <= width) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
  }
  ctx.stroke();
}

function drawTrackBorders(ctx, width, height, tracks, offsetY, trackHeight, colors) {
  let y = -offsetY;

  ctx.beginPath();
  ctx.strokeStyle = colors.trackBorder;
  ctx.lineWidth = 1;

  for (let i = 0; i < tracks.length; i++) {
    y += trackHeight;
    if (y < 0) continue;
    if (y > height) break;
    const alignedY = Math.round(y) + 0.5;
    ctx.moveTo(0, alignedY);
    ctx.lineTo(width, alignedY);
  }
  ctx.stroke();
}

export function beatsToPixels(beats, zoomX) {
  return beats * PIXELS_PER_BEAT * zoomX;
}

export function pixelsToBeats(pixels, zoomX) {
  return pixels / (PIXELS_PER_BEAT * zoomX);
}

export function snapToGrid(value, snapSize, enabled = true) {
  if (!enabled) return value;
  return Math.round(value / snapSize) * snapSize;
}
