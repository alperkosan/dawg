/**
 * 🎹 PATTERN CLIP RENDERER - ARRANGEMENT V2
 *
 * Renders pattern/MIDI clips with mini piano roll preview
 * - MIDI note preview (simplified blocks)
 * - Note range indicator
 * - Pattern name and loop count
 * - Zenith theme styling
 */

import { globalStyleCache } from '@/lib/rendering/StyleCache';

// ============================================================================
// CONSTANTS
// ============================================================================

const PIXELS_PER_BEAT = 48;
const CLIP_CORNER_RADIUS = 7;

/**
 * Trace a smooth anti-aliased rounded rectangle path
 */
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

function parseRgbTriplet(triplet, fallback = [255, 182, 39]) {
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
 * ✅ Generate pattern clip colors dynamically from custom clip/track color or active Zenith theme
 */
function getPatternClipColors(clip, track) {
  const customRgb = parseHexToRgb(clip?.color) || parseHexToRgb(track?.color);
  const [r, g, b] = customRgb || parseRgbTriplet(globalStyleCache.get('--zenith-accent-warm-rgb'), [217, 155, 67]);
  const bgPrimary = globalStyleCache.get('--zenith-bg-secondary') || '#0B0B0F';
  const [br, bg, bb] = parseHexToRgb(bgPrimary) || [11, 11, 15];

  const lighten = (val) => Math.min(255, val + 42);

  return {
    baseDark: `rgba(${br}, ${bg}, ${bb}, 0.86)`,
    background: `rgba(${r}, ${g}, ${b}, 0.14)`,
    topAccent: `rgba(${r}, ${g}, ${b}, 0.94)`,
    topAccentSelected: `rgba(${lighten(r)}, ${lighten(g)}, ${lighten(b)}, 1)`,
    border: `rgba(${r}, ${g}, ${b}, 0.44)`,
    borderHover: `rgba(${lighten(r)}, ${lighten(g)}, ${lighten(b)}, 0.82)`,
    borderSelected: 'rgba(242, 239, 234, 0.96)',
    borderSelectedHalo: `rgba(${r}, ${g}, ${b}, 0.32)`,
    borderSelectedInner: `rgba(${lighten(r)}, ${lighten(g)}, ${lighten(b)}, 0.55)`,
    text: 'rgba(242, 239, 234, 0.94)',
    notes: `rgba(${lighten(r)}, ${lighten(g)}, ${lighten(b)}, 0.92)`,
    notesBorder: `rgba(${r}, ${g}, ${b}, 0.5)`,
    header: `rgba(${r}, ${g}, ${b}, 0.22)`,
    headerSelected: `rgba(${r}, ${g}, ${b}, 0.34)`,
    sheen: 'rgba(255, 255, 255, 0.12)',
    loopIndicator: 'rgba(242, 239, 234, 0.86)',
    loopSeam: `rgba(${r}, ${g}, ${b}, 0.35)`,
    gradientTop: `rgba(${r}, ${g}, ${b}, 0.16)`,
    gradientBottom: `rgba(${r}, ${g}, ${b}, 0.04)`,
    densityBase: `rgba(${r}, ${g}, ${b}, 0.35)`
  };
}

// MIDI note range (C1 to C7)
const MIN_MIDI_NOTE = 24;  // C1
const MAX_MIDI_NOTE = 96;  // C7
const MIDI_NOTE_RANGE = MAX_MIDI_NOTE - MIN_MIDI_NOTE;

// ============================================================================
// PATTERN CLIP RENDERER
// ============================================================================

/**
 * Render pattern/MIDI clip with note preview
 * @param {CanvasRenderingContext2D} ctx - Canvas context
 * @param {Object} pattern - Pattern data with notes
 * @param {Object} clip - Clip data
 * @param {number} x - X position
 * @param {number} y - Y position
 * @param {number} width - Clip width
 * @param {number} height - Clip height
 * @param {boolean} isSelected - Is clip selected
 * @param {number} lod - Level of detail (0-4)
 * @param {Object} track - Track data (for color inheritance)
 */
export function renderPatternClip(ctx, pattern, clip, x, y, width, height, isSelected, lod = 2, track = null, options = {}) {
  if (width <= 0.5 || height <= 0.5) return;
  ctx.save();

  const { isHovered = false, isDraggingOrigin = false } = options;
  const colors = getPatternClipColors(clip, track);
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

  // Draw clip background
  drawClipBackground(ctx, x, y, width, height, isSelected, isHovered, colors);

  // Draw header with pattern name, loop count & mute badge
  const headerHeight = 19;
  drawClipHeader(ctx, clip, x, y, width, headerHeight, colors, isSelected);

  // Draw MIDI preview (if pattern has notes and clip is large enough)
  if (pattern && pattern.notes && pattern.notes.length > 0 && height > 30) {
    const previewY = y + headerHeight;
    const previewHeight = height - headerHeight - 4;
    drawMIDIPreview(ctx, pattern, clip, x, previewY, width, previewHeight, lod, colors);
  } else {
    drawEmptyPatternPlaceholder(ctx, x, y + headerHeight, width, height - headerHeight - 4, colors);
  }

  // Muted diagonal hatch overlay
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

  // Subtle top specular highlight along rounded top edge
  ctx.fillStyle = colors.sheen;
  ctx.fillRect(x, y, width, 1);

  ctx.restore();

  // Draw smooth rounded clip border + selection halo / hover lift
  drawClipBorder(ctx, x, y, width, height, isSelected, isHovered, colors, radius);

  ctx.restore();
}

/**
 * Draw clip background with gradient
 */
function drawClipBackground(ctx, x, y, width, height, isSelected, isHovered, colors) {
  // Matte obsidian base keeps clip readable over any grid/bar band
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
}

function drawClipHeader(ctx, clip, x, y, width, height, colors, isSelected = false) {
  ctx.fillStyle = isSelected ? colors.headerSelected : colors.header;
  ctx.fillRect(x, y, width, height);

  // Crisp top identity stripe (brighter & taller when selected)
  ctx.fillStyle = isSelected ? colors.topAccentSelected : colors.topAccent;
  ctx.fillRect(x, y, width, isSelected ? 2.5 : 2);

  if (width > 40) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 6, y + 3, Math.max(0, width - 42), height - 4);
    ctx.clip();

    ctx.fillStyle = colors.text;
    ctx.font = '600 10.5px "JetBrains Mono", Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(clip.name || 'Pattern', x + 8, y + height / 2 + 1);
    ctx.restore();
  }

  if (clip.muted && width > 65) {
    ctx.save();
    ctx.fillStyle = 'rgba(217, 70, 47, 0.95)';
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('MUTE', x + width - 7, y + height / 2 + 1);
    ctx.restore();
  } else if (clip.loopCount && clip.loopCount > 1 && width > 60) {
    ctx.save();
    ctx.fillStyle = colors.loopIndicator;
    ctx.font = '700 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`×${clip.loopCount}`, x + width - 7, y + height / 2 + 1);
    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, Math.round(y + height) - 0.5);
  ctx.lineTo(x + width, Math.round(y + height) - 0.5);
  ctx.stroke();
}

/**
 * Draw MIDI note preview (simplified piano roll)
 */
function drawMIDIPreview(ctx, pattern, clip, x, y, width, height, lod, colors) {
  const notes = pattern.notes || [];
  if (notes.length === 0) return;

  // Calculate note range from pattern
  const noteRange = calculateNoteRange(notes);
  const minNote = noteRange.min;
  const maxNote = noteRange.max;
  const noteSpan = Math.max(1, maxNote - minNote);

  // Calculate true pattern duration in beats (tiling when clip is resized longer instead of stretching!)
  const patternSteps = pattern.settings?.length || pattern.length || 64;
  const patternDuration = Math.max(0.25, pattern.lengthBeats || (patternSteps / 4));
  const timeScale = width / Math.max(0.001, clip.duration); // Pixels per beat

  // LOD-based rendering
  const shouldDrawIndividualNotes = lod <= 2;

  if (shouldDrawIndividualNotes) {
    drawNoteBlocks(ctx, notes, clip, minNote, maxNote, noteSpan, timeScale, patternDuration, x, y, width, height, colors);
  } else {
    drawNoteDensity(ctx, notes, clip, timeScale, patternDuration, x, y, width, height, colors);
  }

  // Draw note range indicator (only if clip is wide enough)
  if (width > 80) {
    drawNoteRangeIndicator(ctx, noteRange, x, y, width, height);
  }
}

/**
 * Draw individual note blocks (supports split patternOffset + loop tiling seams!)
 */
function drawNoteBlocks(ctx, notes, clip, minNote, maxNote, noteSpan, timeScale, patternDuration, x, y, width, height, colors) {
  ctx.save();

  ctx.beginPath();
  ctx.rect(x + 2, y, width - 4, height);
  ctx.clip();

  // patternOffset is stored in 16th-note steps (4 steps = 1 beat)
  const offsetBeats = (clip.patternOffset || 0) / 4;
  const totalSpanBeats = clip.duration + offsetBeats;
  const repeats = Math.max(1, Math.ceil(totalSpanBeats / patternDuration));

  // Draw subtle loop-repeat vertical seams
  if (repeats > 1) {
    ctx.save();
    ctx.strokeStyle = colors.loopSeam || 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    for (let rep = 1; rep < repeats; rep++) {
      const seamBeat = (rep * patternDuration) - offsetBeats;
      if (seamBeat > 0 && seamBeat < clip.duration) {
        const seamX = x + (seamBeat * timeScale);
        ctx.beginPath();
        ctx.moveTo(seamX, y);
        ctx.lineTo(seamX, y + height);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Draw notes for each tiled pattern repeat, shifted by -offsetBeats
  for (let rep = 0; rep < repeats; rep++) {
    const loopOffsetBeats = (rep * patternDuration) - offsetBeats;

    notes.forEach(note => {
      const noteStartBeats = note.time + loopOffsetBeats;
      const noteDur = note.duration || 0.25;
      if (noteStartBeats + noteDur <= 0 || noteStartBeats >= clip.duration) return;

      const noteX = x + (noteStartBeats * timeScale);
      const noteWidth = Math.max(2, noteDur * timeScale);

      if (noteX + noteWidth < x || noteX > x + width) return;

      const normalizedPitch = (note.note - minNote) / noteSpan;
      const noteY = y + height - (normalizedPitch * (height - 4)) - 4;
      const noteHeight = Math.max(2, height / Math.max(12, noteSpan));

      ctx.fillStyle = colors.notes;
      ctx.fillRect(noteX, noteY, noteWidth, noteHeight);

      if (noteWidth > 4 && noteHeight > 4) {
        ctx.strokeStyle = colors.notesBorder;
        ctx.lineWidth = 0.5;
        ctx.strokeRect(noteX, noteY, noteWidth, noteHeight);
      }
    });
  }

  ctx.restore();
}

/**
 * Draw note density heatmap (for very zoomed out view)
 * Honors clip.patternOffset (16th-note steps) and true patternDuration tiling!
 */
function drawNoteDensity(ctx, notes, clip, timeScale, patternDuration, x, y, width, height, colors) {
  const bucketCount = Math.max(1, Math.min(Math.floor(width), 50)); // Max 50 buckets
  const buckets = new Array(bucketCount).fill(0);
  const offsetBeats = (clip.patternOffset || 0) / 4;
  const totalSpanBeats = clip.duration + offsetBeats;
  const safePatternDuration = Math.max(0.25, patternDuration || clip.duration || 4);
  const repeats = Math.max(1, Math.ceil(totalSpanBeats / safePatternDuration));

  // Count notes per visible time bucket, shifted by -offsetBeats
  for (let rep = 0; rep < repeats; rep++) {
    const loopOffsetBeats = (rep * safePatternDuration) - offsetBeats;

    notes.forEach(note => {
      const noteStartBeats = note.time + loopOffsetBeats;
      if (noteStartBeats < 0 || noteStartBeats >= clip.duration) return;
      const bucketIndex = Math.floor((noteStartBeats / Math.max(0.001, clip.duration)) * bucketCount);

      if (bucketIndex >= 0 && bucketIndex < bucketCount) {
        buckets[bucketIndex]++;
      }
    });
  }

  // Find max density for normalization
  const maxDensity = Math.max(...buckets, 1);

  // Draw density bars
  const bucketWidth = width / bucketCount;

  // Extract RGB from colors.densityBase
  const rgbaMatch = colors.densityBase.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  const r = rgbaMatch ? rgbaMatch[1] : 255;
  const g = rgbaMatch ? rgbaMatch[2] : 182;
  const b = rgbaMatch ? rgbaMatch[3] : 39;

  ctx.save();
  buckets.forEach((density, i) => {
    const intensity = density / maxDensity;
    const barHeight = intensity * height * 0.8;
    const barX = x + (i * bucketWidth);
    const barY = y + height - barHeight;

    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.3 + intensity * 0.5})`;
    ctx.fillRect(barX, barY, Math.max(1, bucketWidth - 1), barHeight);
  });
  ctx.restore();
}

/**
 * Draw note range indicator (left side)
 */
function drawNoteRangeIndicator(ctx, noteRange, x, y, width, height) {
  ctx.save();

  // Note names
  const minNoteName = getMIDINoteName(noteRange.min);
  const maxNoteName = getMIDINoteName(noteRange.max);

  // Background for text
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(x + 2, y + 2, 24, height - 4);

  // High note label
  ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
  ctx.font = '9px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(maxNoteName, x + 4, y + 4);

  // Low note label
  ctx.textBaseline = 'bottom';
  ctx.fillText(minNoteName, x + 4, y + height - 4);

  ctx.restore();
}

/**
 * Draw placeholder for empty pattern
 */
function drawEmptyPatternPlaceholder(ctx, x, y, width, height, colors) {
  ctx.save();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.font = '10px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Empty Pattern', x + width / 2, y + height / 2);

  ctx.restore();
}

/**
 * Draw smooth rounded clip border with crisp selection halo & hover state
 */
function drawClipBorder(ctx, x, y, width, height, isSelected, isHovered, colors, radius = CLIP_CORNER_RADIUS) {
  ctx.save();
  ctx.lineJoin = 'round';
  if (isSelected) {
    // Subtle outer accent halo (crisp studio ring, zero muddy blur)
    ctx.strokeStyle = colors.borderSelectedHalo;
    ctx.lineWidth = 3.5;
    traceRoundedRect(ctx, x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1), radius);
    ctx.stroke();

    // Primary high-contrast ivory frame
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

// ============================================================================
// UTILITIES
// ============================================================================

/**
 * Calculate note range (min/max MIDI note numbers)
 */
function calculateNoteRange(notes) {
  if (!notes || notes.length === 0) {
    return { min: 60, max: 72 }; // Default C4-C5
  }

  let min = 127;
  let max = 0;

  notes.forEach(note => {
    if (note.note < min) min = note.note;
    if (note.note > max) max = note.note;
  });

  // Expand range slightly for better visualization
  min = Math.max(0, min - 2);
  max = Math.min(127, max + 2);

  return { min, max };
}

/**
 * Get MIDI note name (e.g., "C4", "F#5")
 */
function getMIDINoteName(midiNote) {
  const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const octave = Math.floor(midiNote / 12) - 1;
  const noteName = noteNames[midiNote % 12];
  return `${noteName}${octave}`;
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
