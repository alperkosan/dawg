/**
 * Channel Rack Grid Renderer (OffscreenCanvas Worker)
 * Modern Tactile Hardware Step-Pad Aesthetic — Zero shadowBlur overhead, crisp DPR alignment
 */

import { cellOf, showsAsPads } from '../../../utils/stepCells.js';
import { velocityOf } from '../../../utils/velocity.js';
import { hair, horizontals, scaleOf, snap, verticals } from '../../crisp.js';
import { ROW_HEIGHT, STEP_WIDTH } from '../../channelRackMetrics.js';

const BUFFER_STEPS = 32;
const BUFFER_ROWS = 2;
const PAD_HEIGHT = 28;
const PAD_Y_OFFSET = Math.round((ROW_HEIGHT - PAD_HEIGHT) / 2);
const PAD_INSET_X = 1;
const PAD_WIDTH = STEP_WIDTH - PAD_INSET_X * 2;
const PAD_RADIUS = 3;
/** What repeats by itself stands back behind what was written */
const REPEATED = 0.45;
/** From this velocity a pad is full; quieter hits stand lower in it, louder ones get a bright cap */
const FULL_VELOCITY = 100;

const DEFAULT_PALETTE = {
  bgPrimary: '#050507',
  bgSecondary: '#0B0B0F',
  bgTertiary: '#131319',
  borderSubtle: 'rgba(242, 239, 234, 0.06)',
  borderMedium: 'rgba(242, 239, 234, 0.13)',
  borderStrong: 'rgba(242, 239, 234, 0.26)',
  accentCool: '#F2EFEA',
  accentHot: '#D9462F',
  overlayLight: 'rgba(242, 239, 234, 0.04)',
  overlayHeavy: 'rgba(5, 5, 7, 0.58)',
  // Light themes: a wash that lifts, and what shading is made of
  lift: '255, 255, 255',
  shade: 1,
  shadeRgb: '0, 0, 0'
};

const padRows = new WeakMap();

/** The answer for a list of notes stays the same until the list is another one, and it is asked on every frame */
const isPadRow = (notes, instrument) => {
  const key = `${Boolean(instrument.kit)}|${Boolean(instrument.holds)}`;
  let known = padRows.get(notes);
  if (known?.key !== key) padRows.set(notes, known = { key, pads: showsAsPads(notes, instrument) });
  return known.pads;
};

export const channelRackGridRenderer = {
  create(initialState = {}) {
    let state = {
      instruments: [],
      notesData: {},
      totalSteps: 256,
      patternLength: null,
      viewportWidth: 0,
      viewportHeight: 0,
      scrollX: 0,
      scrollY: 0,
      palette: { ...DEFAULT_PALETTE, ...(initialState.palette || {}) },
      hoveredCell: null,
      devicePixelRatio: initialState.devicePixelRatio || 1,
      ...initialState
    };

    const updateState = (nextState = {}) => {
      const { notesPatch, notesRemove, ...rest } = nextState;

      if (notesPatch && typeof notesPatch === 'object') {
        state.notesData = { ...(state.notesData || {}) };
        Object.entries(notesPatch).forEach(([instrumentId, notes]) => {
          state.notesData[instrumentId] = Array.isArray(notes) ? notes : [];
        });
      }

      if (Array.isArray(notesRemove) && notesRemove.length) {
        if (!state.notesData) {
          state.notesData = {};
        }
        notesRemove.forEach((instrumentId) => {
          delete state.notesData[instrumentId];
        });
      }

      const nextPalette = rest.palette
        ? { ...state.palette, ...rest.palette }
        : state.palette;
      state = { ...state, ...rest, palette: nextPalette };
    };

    const render = (canvas, ctx) => {
      const bounds = calculateVisibleBounds(state);
      const styles = state.palette || DEFAULT_PALETTE;

      if (!state.viewportWidth || !state.viewportHeight) {
        return;
      }

      const dpr = state.devicePixelRatio || self.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(state.viewportWidth * dpr));
      const height = Math.max(1, Math.round(state.viewportHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) { // setting a size allocates a new bitmap
        canvas.width = width;
        canvas.height = height;
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, state.viewportWidth, state.viewportHeight);

      ctx.fillStyle = styles.bgPrimary;
      ctx.fillRect(0, 0, state.viewportWidth, state.viewportHeight);

      drawRowAndBarBands(ctx, bounds, styles, state.viewportWidth, state.viewportHeight);
      drawGridLines(ctx, bounds, styles, state.viewportWidth, state.viewportHeight);
      drawHardwareStepPads(ctx, state, bounds, styles);
      drawNotesLayer(ctx, state, bounds, styles);
      if (state.hoveredCell) {
        drawHoveredCell(ctx, state.hoveredCell, bounds, styles, state);
      }
      drawPatternOverlay(ctx, state.patternLength, state.totalSteps, bounds.scrollX, state.viewportWidth, state.viewportHeight, styles);

      ctx.restore();
    };

    return (canvas, ctx, patches) => {
      patches.forEach(updateState);
      render(canvas, ctx);
    };
  }
};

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

function calculateVisibleBounds(state) {
  const { scrollX, scrollY, instruments, totalSteps, viewportWidth, viewportHeight } = state;
  const startRow = Math.max(0, Math.floor(scrollY / ROW_HEIGHT) - BUFFER_ROWS);
  const endRow = Math.min(instruments.length, Math.ceil((scrollY + viewportHeight) / ROW_HEIGHT) + BUFFER_ROWS);
  const startStep = Math.max(0, Math.floor(scrollX / STEP_WIDTH) - BUFFER_STEPS);
  const endStep = Math.min(totalSteps, Math.ceil((scrollX + viewportWidth) / STEP_WIDTH) + BUFFER_STEPS);
  return { startRow, endRow, startStep, endStep, scrollX, scrollY, viewportWidth, viewportHeight };
}

function drawRowAndBarBands(ctx, bounds, styles, width, height) {
  const { startRow, endRow, startStep, endStep, scrollX, scrollY } = bounds;

  // Alternating horizontal channel lanes
  for (let row = startRow; row < endRow; row++) {
    const y = row * ROW_HEIGHT - scrollY;
    ctx.fillStyle = row % 2 === 0 ? styles.bgSecondary : styles.bgPrimary;
    ctx.fillRect(0, y, width, ROW_HEIGHT);
  }

  // Every other bar lies on a slightly lighter ground
  const startBar = Math.floor(startStep / 16);
  const endBar = Math.ceil(endStep / 16);
  const barWidth = 16 * STEP_WIDTH;
  ctx.fillStyle = `rgba(${styles.lift}, 0.022)`;
  for (let bar = startBar; bar <= endBar; bar++) {
    if (bar % 2 === 1) ctx.fillRect(bar * barWidth - scrollX, 0, barWidth, height);
  }
}

function drawGridLines(ctx, bounds, styles, width, height) {
  const { startRow, endRow, startStep, endStep, scrollX, scrollY } = bounds;

  const rows = [];
  for (let row = startRow; row <= endRow; row++) rows.push(row * ROW_HEIGHT - scrollY - hair(scaleOf(ctx)));
  horizontals(ctx, rows, 0, width, styles.borderSubtle);

  const beats = [];
  const bars = [];
  for (let step = Math.floor(startStep / 4) * 4; step <= endStep; step += 4) {
    (step % 16 ? beats : bars).push(step * STEP_WIDTH - scrollX);
  }
  verticals(ctx, beats, 0, height, withAlpha(styles.borderMedium, 0.085));
  verticals(ctx, bars, 0, height, withAlpha(styles.borderStrong, 0.24));
}

function drawHardwareStepPads(ctx, state, bounds, styles) {
  const { instruments, notesData } = state;
  const { startRow, endRow, startStep, endStep, scrollX, scrollY, viewportWidth } = bounds;

  // Beats 1 and 3 light, 2 and 4 dark: the place in the bar is read without counting
  const beatEvenFill = `rgba(${styles.lift}, 0.15)`;
  const beatOddFill = `rgba(${styles.lift}, 0.055)`;

  for (let row = startRow; row < endRow; row++) {
    const instrument = instruments[row];
    if (!instrument) continue;
    const notes = notesData[instrument.id] || [];
    if (!isPadRow(notes, instrument)) continue;

    const padY = row * ROW_HEIGHT - scrollY + PAD_Y_OFFSET;

    for (let step = startStep; step < endStep; step++) {
      const padX = step * STEP_WIDTH - scrollX + PAD_INSET_X;
      if (padX + PAD_WIDTH < 0 || padX > viewportWidth) continue;

      const beatGroup = Math.floor(step / 4) % 2;
      const isEvenBeat = beatGroup === 0;

      traceRoundedRect(ctx, padX, padY, PAD_WIDTH, PAD_HEIGHT, PAD_RADIUS);
      ctx.fillStyle = isEvenBeat ? beatEvenFill : beatOddFill;
      ctx.globalAlpha = instrument.cycle && step >= instrument.cycle ? REPEATED : 1;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Where a row with a length of its own begins again
    if (instrument.cycle) {
      const ends = [];
      for (let step = instrument.cycle; step < endStep; step += instrument.cycle) ends.push(step * STEP_WIDTH - scrollX - 1);
      ctx.fillStyle = instrument.color || styles.accentCool;
      ends.forEach((x, i) => { ctx.globalAlpha = i ? 0.35 : 0.9; ctx.fillRect(x, padY - 2, 2, PAD_HEIGHT + 4); });
      ctx.globalAlpha = 1;
    }
  }
}

function drawNotesLayer(ctx, state, bounds, styles) {
  const { instruments, notesData } = state;
  const { startRow, endRow, startStep, endStep, scrollX, scrollY, viewportWidth } = bounds;

  for (let row = startRow; row < endRow; row++) {
    const instrument = instruments[row];
    if (!instrument) continue;
    const notes = notesData[instrument.id] || [];
    if (!notes.length) continue;

    const rowY = row * ROW_HEIGHT - scrollY;
    const padColor = instrument.color || styles.accentCool;
    const isMuted = Boolean(instrument.isMuted);

    if (isPadRow(notes, instrument)) {
      drawSequencerNotes(ctx, notes, rowY, scrollX, startStep, endStep, viewportWidth, padColor, isMuted);
    } else {
      drawMiniPreviewNotes(ctx, notes, rowY, scrollX, viewportWidth, startStep, endStep, padColor, isMuted, styles, instrument.kit);
    }
  }
}

function drawSequencerNotes(ctx, notes, rowY, scrollX, startStep, endStep, viewportWidth, padColor, isMuted) {
  ctx.save();
  const scale = scaleOf(ctx);
  const padY = rowY + PAD_Y_OFFSET;
  if (isMuted) {
    ctx.globalAlpha = 0.42;
  }

  const swings = notes.some((note) => note.late);
  const places = swings ? notes.map((note) => cellOf(note) + note.late).sort((a, b) => a - b) : null;
  for (const note of notes) {
    const step = cellOf(note);
    if (step < startStep || step > endStep) continue;
    // With swing a hit stands where it is heard, and gives way to the next one
    const place = step + (note.late || 0), next = places?.find((x) => x > place + 1e-6) ?? Infinity;
    const padX = snap(place * STEP_WIDTH - scrollX + PAD_INSET_X, scale);
    const width = Math.min(PAD_WIDTH, Math.max(4, (next - place) * STEP_WIDTH - PAD_INSET_X * 2));
    if (padX + width < 0 || padX > viewportWidth) continue;
    ctx.globalAlpha = (isMuted ? 0.42 : 1) * (note.repeat ? REPEATED : 1);

    // What a quiet hit leaves of its pad stays dim
    traceRoundedRect(ctx, padX, padY, width, PAD_HEIGHT, PAD_RADIUS);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = withAlpha(padColor, 0.3);
    ctx.fillRect(padX, padY, width, PAD_HEIGHT);
    if (!note.isMuted) drawHit(ctx, padX, padY, width, note, padColor, scale);
    ctx.restore();

    // A hit that is muted in the piano roll is hollow here too
    if (note.isMuted) {
      traceRoundedRect(ctx, padX + 0.75, padY + 0.75, width - 1.5, PAD_HEIGHT - 1.5, PAD_RADIUS);
      ctx.strokeStyle = padColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  ctx.restore();
}

/** Stands as high as the hit is loud, with a bright edge where it starts to be quieter than full */
function drawHit(ctx, x, padY, width, note, color, scale) {
  const top = snap(padY + PAD_HEIGHT * (1 - padLevel(note.velocity)), scale);
  ctx.fillStyle = color;
  ctx.fillRect(x, top, width, padY + PAD_HEIGHT - top);
  ctx.fillStyle = `rgba(255, 255, 255, ${velocityOf(note) > FULL_VELOCITY ? 0.85 : 0.3})`;
  ctx.fillRect(x, top, width, 2);
}

/**
 * Hits on one pitch that do not sit on the steps: at the moment they sound, each until the next one or its end.
 * As high as on the pads, so a roll or a loose hat is read like the rows around it.
 */
function drawFreeHits(ctx, notes, padY, scrollX, viewportWidth, color, scale) {
  const sorted = [...notes].sort((a, b) => getNoteStart(a) - getNoteStart(b));
  sorted.forEach((note, i) => {
    const start = getNoteStart(note);
    const next = i + 1 < sorted.length ? getNoteStart(sorted[i + 1]) : Infinity;
    const x = snap(start * STEP_WIDTH - scrollX, scale);
    const end = snap(Math.min(start + getNoteLength(note, true), next) * STEP_WIDTH - scrollX, scale);
    if (end < 0 || x > viewportWidth) return;
    const width = Math.max(2, end - x - 2);
    if (note.isMuted) {
      ctx.fillStyle = withAlpha(color, 0.3);
      ctx.fillRect(x, padY + PAD_HEIGHT / 2, width, PAD_HEIGHT / 2);
    } else {
      drawHit(ctx, x, padY, width, note, color, scale);
    }
  });
}

/** How much of the pad a hit fills; even the quietest one can be seen */
export function padLevel(velocity) {
  return Math.max(0.18, Math.min(1, velocityOf({ velocity }) / FULL_VELOCITY));
}

function drawMiniPreviewNotes(ctx, notes, rowY, scrollX, viewportWidth, startStep, endStep, padColor, isMuted, styles, kit) {
  // A kit has no melody to draw: its drums lie on lines of their own, one below the other
  const lanes = kit ? [...new Set(notes.map(getNotePitch))].sort((a, b) => a - b) : null;
  const heightOf = (note) => (lanes ? lanes.indexOf(getNotePitch(note)) : getNotePitch(note));
  let minPitch = 127;
  let maxPitch = 0;

  notes.forEach(note => {
    const midi = heightOf(note);
    if (midi < minPitch) minPitch = midi;
    if (midi > maxPitch) maxPitch = midi;
  });

  const pitchPadding = lanes ? 1 : 4;
  minPitch = Math.max(lanes ? -1 : 0, minPitch - pitchPadding);
  maxPitch = Math.min(127, maxPitch + pitchPadding);
  const pitchRange = Math.max(1, maxPitch - minPitch);

  const previewY = rowY + 5;
  const previewHeight = ROW_HEIGHT - 10;

  ctx.save();
  // Subtle recessed well for melodic Piano Roll preview
  ctx.fillStyle = `rgba(${styles.shadeRgb}, ${0.14 * styles.shade})`;
  ctx.fillRect(0, previewY - 1, viewportWidth, previewHeight + 2);

  if (isMuted) {
    ctx.globalAlpha = 0.42;
  }

  if (!lanes && notes.every((note) => getNotePitch(note) === getNotePitch(notes[0]))) {
    drawFreeHits(ctx, notes, rowY + PAD_Y_OFFSET, scrollX, viewportWidth, padColor || styles.accentCool, scaleOf(ctx));
    ctx.restore();
    return;
  }

  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    const step = getNoteStart(note);
    const visualDuration = getNoteLength(note, true);
    const actualDuration = getNoteLength(note, false);

    if (step + actualDuration < startStep || step > endStep) continue;

    const midi = heightOf(note);
    const normalizedPitch = (midi - minPitch) / pitchRange;
    const noteY = previewY + previewHeight * (1 - normalizedPitch);
    const noteHeight = Math.max(3, Math.min(6, previewHeight / pitchRange));
    const noteX = step * STEP_WIDTH - scrollX + 1;
    const noteWidth = Math.max(3, visualDuration * STEP_WIDTH - 2);

    if (noteX + noteWidth < 0 || noteX > viewportWidth) continue;

    traceRoundedRect(ctx, noteX, noteY - noteHeight / 2, noteWidth, noteHeight, 1.5);
    ctx.globalAlpha = (isMuted ? 0.42 : 1) * (note.repeat ? REPEATED : 1);
    ctx.fillStyle = note.isMuted ? withAlpha(padColor || styles.accentCool, 0.3) : padColor || styles.accentCool;
    ctx.fill();
  }

  ctx.restore();
}

function drawHoveredCell(ctx, hoveredCell, bounds, styles, state) {
  const { row, step, instrumentId } = hoveredCell;
  if (row == null || step == null) return;
  const { startRow, endRow, startStep, endStep, scrollX, scrollY, viewportWidth, viewportHeight } = bounds;
  if (row < startRow || row >= endRow || step < startStep || step > endStep) return;

  const instrument = state.instruments[row];
  if (!instrument) return;

  const notes = state.notesData[instrumentId] || [];
  if (!isPadRow(notes, instrument)) return;

  const there = notes.find((n) => cellOf(n) === step);
  const padX = (step + (there?.late || 0)) * STEP_WIDTH - scrollX + PAD_INSET_X;
  const padY = row * ROW_HEIGHT - scrollY + PAD_Y_OFFSET;
  if (padX > viewportWidth || padY > viewportHeight) return;

  const noteExists = Boolean(there);
  const padColor = instrument.color || styles.accentCool;

  ctx.save();
  traceRoundedRect(ctx, padX + 0.5, padY + 0.5, PAD_WIDTH - 1, PAD_HEIGHT - 1, PAD_RADIUS);

  if (noteExists) {
    // Subtle brightness ring on active pad hover
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  } else {
    // Clean translucent hardware preview pad (no jagged dashed glow)
    ctx.fillStyle = withAlpha(padColor, 0.22);
    ctx.fill();
    ctx.strokeStyle = withAlpha(padColor, 0.72);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawPatternOverlay(ctx, patternLength, totalSteps, scrollX, width, height, styles = DEFAULT_PALETTE) {
  if (patternLength === null || !Number.isFinite(patternLength)) return;
  const normalized = Math.max(0, Math.min(patternLength, totalSteps));
  if (normalized < totalSteps) {
    const dimStartWorld = normalized * STEP_WIDTH;
    const visibleEnd = scrollX + width;
    if (visibleEnd > dimStartWorld) {
      const startX = Math.max(0, dimStartWorld - scrollX);
      const dimWidth = width - startX;
      if (dimWidth > 0) {
        ctx.fillStyle = styles?.overlayHeavy || DEFAULT_PALETTE.overlayHeavy;
        ctx.fillRect(startX, 0, dimWidth, height);

        // Crisp loop-end boundary marker
        if (dimStartWorld >= scrollX && dimStartWorld <= visibleEnd) {
          verticals(ctx, [dimStartWorld - scrollX], 0, height, withAlpha(styles?.accentHot || DEFAULT_PALETTE.accentHot, 0.65));
        }
      }
    }
  }
}

/** Where the note is heard: what it is written at, and its swing */
function getNoteStart(note) {
  if (!note) return 0;
  const late = note.late || 0;
  if (typeof note.startTime === 'number') return note.startTime + late;
  if (typeof note.time === 'number') return note.time + late;
  return 0;
}

function getNoteLength(note, useVisual = false) {
  if (!note) return 1;
  if (useVisual && typeof note.visualLength === 'number' && note.visualLength > 0) return note.visualLength;
  if (!useVisual && typeof note.length === 'number' && note.length > 0) return note.length;
  if (typeof note.length === 'number' && note.length > 0) return note.length;
  if (typeof note.visualLength === 'number' && note.visualLength > 0) return note.visualLength;
  if (note.duration) {
    const match = /(\d+)/.exec(String(note.duration));
    if (match) {
      const value = parseInt(match[1], 10);
      if (!Number.isNaN(value) && value > 0) {
        return Math.max(1, Math.round((4 / value) * 4));
      }
    }
  }
  return 1;
}

function getNotePitch(note) {
  if (!note) return 72;
  if (typeof note.pitch === 'number') return note.pitch;
  if (typeof note.pitch === 'string') return pitchToMidi(note.pitch);
  return 72;
}

const NOTE_MAP = {
  C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5, 'F#': 6, GB: 6,
  G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11
};

function pitchToMidi(pitch) {
  if (typeof pitch !== 'string') return 72;
  const noteName = pitch.replace(/[0-9-]/g, '').toUpperCase();
  const octave = parseInt(pitch.replace(/[^0-9-]/g, ''), 10);
  const base = NOTE_MAP[noteName];
  const octaveValue = Number.isNaN(octave) ? 5 : octave + 1;
  if (typeof base !== 'number') return 72;
  return octaveValue * 12 + base;
}

function withAlpha(color, alpha) {
  if (!color) return `rgba(255,255,255,${alpha})`;
  if (color.startsWith('#')) {
    const hex = color.length === 4
      ? color.slice(1).split('').map(ch => ch + ch).join('')
      : color.slice(1);
    const int = parseInt(hex, 16);
    const r = (int >> 16) & 255;
    const g = (int >> 8) & 255;
    const b = int & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (color.startsWith('rgb')) {
    const match = color.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (match) {
      return `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${alpha})`;
    }
  }
  return color;
}
