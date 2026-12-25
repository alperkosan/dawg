/**
 * Channel Rack Grid Renderer (OffscreenCanvas Worker)
 * Modern Tactile Hardware Step-Pad Aesthetic — Zero shadowBlur overhead, crisp DPR alignment
 */

import { cellOf, padParts } from '../../../utils/stepCells.js';

const STEP_WIDTH = 16;
const ROW_HEIGHT = 64;
const BUFFER_STEPS = 32;
const BUFFER_ROWS = 2;
const PAD_HEIGHT = 28;
const PAD_Y_OFFSET = Math.round((ROW_HEIGHT - PAD_HEIGHT) / 2);
const PAD_INSET_X = 1.5;
const PAD_WIDTH = STEP_WIDTH - PAD_INSET_X * 2;
const PAD_RADIUS = 3.5;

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

  // Subtle alternating bar-band phrasing wash
  const startBar = Math.floor(startStep / 16);
  const endBar = Math.ceil(endStep / 16);
  ctx.fillStyle = `rgba(${styles.lift}, 0.016)`;
  for (let bar = startBar; bar <= endBar; bar++) {
    if (bar % 2 === 1) {
      const bx = bar * 16 * STEP_WIDTH - scrollX;
      const bw = 16 * STEP_WIDTH;
      if (bx + bw >= 0 && bx <= width) {
        ctx.fillRect(bx, 0, bw, height);
      }
    }
  }
}

function drawGridLines(ctx, bounds, styles, width, height) {
  const { startRow, endRow, startStep, endStep, scrollX, scrollY } = bounds;

  // Horizontal row dividers
  ctx.beginPath();
  ctx.strokeStyle = styles.borderSubtle;
  ctx.lineWidth = 1;
  for (let row = startRow; row <= endRow; row++) {
    const y = Math.round(row * ROW_HEIGHT - scrollY) + 0.5;
    if (y >= -ROW_HEIGHT && y <= height) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
  }
  ctx.stroke();

  const startBar = Math.floor(startStep / 16);
  const endBar = Math.ceil(endStep / 16);

  // Beat dividers (whisper-soft 1px hairlines so pads stay calm and readable)
  ctx.beginPath();
  ctx.strokeStyle = withAlpha(styles.borderMedium, 0.085);
  ctx.lineWidth = 1;
  for (let bar = startBar; bar <= endBar; bar++) {
    const barStep = bar * 16;
    for (let beat = 1; beat < 4; beat++) {
      const beatX = Math.round((barStep + beat * 4) * STEP_WIDTH - scrollX) + 0.5;
      if (beatX >= 0 && beatX <= width) {
        ctx.moveTo(beatX, 0);
        ctx.lineTo(beatX, height);
      }
    }
  }
  ctx.stroke();

  // Bar lines (meaningful yet smooth emphasis — clearly stronger than beats without harsh white stripes)
  ctx.beginPath();
  ctx.strokeStyle = withAlpha(styles.borderStrong, 0.24);
  ctx.lineWidth = 1.25;
  for (let bar = startBar; bar <= endBar; bar++) {
    const x = Math.round(bar * 16 * STEP_WIDTH - scrollX) + 0.5;
    if (x < -STEP_WIDTH || x > width) continue;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  ctx.stroke();

  // Subtle soft feather adjacent to bar start for smoother visual transition into each measure
  ctx.beginPath();
  ctx.strokeStyle = withAlpha(styles.borderStrong, 0.06);
  ctx.lineWidth = 1;
  for (let bar = startBar; bar <= endBar; bar++) {
    const x = Math.round(bar * 16 * STEP_WIDTH - scrollX) + 1.5;
    if (x < -STEP_WIDTH || x > width) continue;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  ctx.stroke();
}

function drawHardwareStepPads(ctx, state, bounds, styles) {
  const { instruments, notesData } = state;
  const { startRow, endRow, startStep, endStep, scrollX, scrollY, viewportWidth } = bounds;

  const beatEvenFill = `rgba(${styles.lift}, 0.048)`;
  const beatOddFill = `rgba(${styles.lift}, 0.022)`;
  const beatEvenBorder = `rgba(${styles.lift}, 0.08)`;
  const beatOddBorder = `rgba(${styles.lift}, 0.045)`;

  for (let row = startRow; row < endRow; row++) {
    const instrument = instruments[row];
    if (!instrument) continue;
    const notes = notesData[instrument.id] || [];
    if (!isStepSequencerRow(notes, instrument)) continue;

    const padY = row * ROW_HEIGHT - scrollY + PAD_Y_OFFSET;

    for (let step = startStep; step < endStep; step++) {
      const padX = step * STEP_WIDTH - scrollX + PAD_INSET_X;
      if (padX + PAD_WIDTH < 0 || padX > viewportWidth) continue;

      const beatGroup = Math.floor(step / 4) % 2;
      const isEvenBeat = beatGroup === 0;

      traceRoundedRect(ctx, padX, padY, PAD_WIDTH, PAD_HEIGHT, PAD_RADIUS);
      ctx.fillStyle = isEvenBeat ? beatEvenFill : beatOddFill;
      ctx.fill();
      ctx.strokeStyle = isEvenBeat ? beatEvenBorder : beatOddBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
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

    if (isStepSequencerRow(notes, instrument)) {
      drawSequencerNotes(ctx, notes, rowY, scrollX, startStep, endStep, viewportWidth, padColor, isMuted);
    } else {
      drawMiniPreviewNotes(ctx, notes, rowY, scrollX, viewportWidth, startStep, endStep, padColor, isMuted, styles, instrument.kit);
    }
  }
}

function drawSequencerNotes(ctx, notes, rowY, scrollX, startStep, endStep, viewportWidth, padColor, isMuted) {
  ctx.save();
  const padY = rowY + PAD_Y_OFFSET;
  if (isMuted) {
    ctx.globalAlpha = 0.42;
  }

  const cells = new Map();
  for (const note of notes) {
    const step = cellOf(note);
    if (step < startStep || step > endStep) continue;
    if (!cells.has(step)) cells.set(step, []);
    cells.get(step).push(note);
  }

  for (const [step, cellNotes] of cells) {
    const padX = step * STEP_WIDTH - scrollX + PAD_INSET_X;
    if (padX + PAD_WIDTH < 0 || padX > viewportWidth) continue;

    // The pad keeps its place on the grid; what lies before a late hit stays dim
    traceRoundedRect(ctx, padX, padY, PAD_WIDTH, PAD_HEIGHT, PAD_RADIUS);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = withAlpha(padColor, 0.28);
    ctx.fillRect(padX, padY, PAD_WIDTH, PAD_HEIGHT);
    for (const { note, from, to } of padParts(cellNotes, step)) {
      const rawVel = typeof note.velocity === 'number' ? note.velocity : 100;
      const velNorm = rawVel <= 1 ? rawVel : Math.min(1, rawVel / 127);
      const gap = to < 1 ? 1 : 0;
      ctx.fillStyle = withAlpha(padColor, 0.65 + velNorm * 0.35);
      ctx.fillRect(padX + from * PAD_WIDTH, padY, Math.max(1, (to - from) * PAD_WIDTH - gap), PAD_HEIGHT);
    }
    ctx.restore();

    // Subtle crisp top bevel sheen (gives hardware pad depth without muddy shadowBlur)
    traceRoundedRect(ctx, padX, padY, PAD_WIDTH, PAD_HEIGHT, PAD_RADIUS);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(padX, padY, PAD_WIDTH, 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.fillRect(padX, padY + PAD_HEIGHT - 2, PAD_WIDTH, 2);
    ctx.restore();

    // Crisp micro-outline
    traceRoundedRect(ctx, padX + 0.5, padY + 0.5, PAD_WIDTH - 1, PAD_HEIGHT - 1, PAD_RADIUS);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.restore();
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

  const previewY = rowY + 6;
  const previewHeight = ROW_HEIGHT - 12;

  ctx.save();
  // Subtle recessed well for melodic Piano Roll preview
  ctx.fillStyle = `rgba(${styles.shadeRgb}, ${0.28 * styles.shade})`;
  ctx.fillRect(0, previewY - 1, viewportWidth, previewHeight + 2);

  if (isMuted) {
    ctx.globalAlpha = 0.42;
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
    ctx.fillStyle = padColor || styles.accentCool;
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
  if (!isStepSequencerRow(notes, instrument)) return;

  const padX = step * STEP_WIDTH - scrollX + PAD_INSET_X;
  const padY = row * ROW_HEIGHT - scrollY + PAD_Y_OFFSET;
  if (padX > viewportWidth || padY > viewportHeight) return;

  const noteExists = notes.some(n => cellOf(n) === step);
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
          const lineX = Math.round(dimStartWorld - scrollX) + 0.5;
          ctx.strokeStyle = withAlpha(styles?.accentHot || DEFAULT_PALETTE.accentHot, 0.65);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(lineX, 0);
          ctx.lineTo(lineX, height);
          ctx.stroke();
        }
      }
    }
  }
}

function isStepSequencerRow(notes, instrument) {
  if (instrument?.kit) return false;
  if (!notes || !notes.length) return true;
  for (let i = 0; i < notes.length; i++) {
    const midi = getNotePitch(notes[i]);
    if (midi !== 60 && midi !== 72) {
      return false;
    }
  }
  return true;
}

function getNoteStart(note) {
  if (!note) return 0;
  if (typeof note.startTime === 'number') return note.startTime;
  if (typeof note.time === 'number') return note.time;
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
