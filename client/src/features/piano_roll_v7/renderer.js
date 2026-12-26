// src/features/piano_roll_v7/renderer.js
import { premiumNoteRenderer } from './renderers/noteRenderer.js';
import { globalStyleCache } from '../../lib/rendering/StyleCache.js';
import { groove, ink, lift, onLight, shade } from '@/lib/rendering/themeInk';
import { horizontals, scaleOf, snap, verticals } from '@/lib/rendering/crisp';
import { BARS_PER_PHRASE, barStepFor } from '@/lib/rendering/timeGrid';
import { padAt } from '@/lib/audio/instruments/sample/pads';
import { isInView } from './utils/ghostNotes.js';
import { crispScroll, gridLines, rowLines } from './utils/gridLines.js';
import { css, mix, parseHex } from './utils/noteColors.js';
import { noteBox } from './utils/noteShape.js';

const RULER_HEIGHT = 30;
const KEYBOARD_WIDTH = 80;
const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// Rank is told by strength alone: every line is one crisp pixel
const GRID_INK = { octave: 0.2, row: 0.07 };

// Export drawPlayhead for separate playhead layer rendering
export { drawPlayhead };

// Main rendering function (backward compatible)
export function drawPianoRoll(ctx, engine) {
    drawPianoRollStatic(ctx, engine);

    // Draw playhead if playback data exists
    if (engine.playhead || engine.isPlaying !== undefined) {
        drawPlayhead(ctx, engine);
    }
}

// Static rendering (everything except playhead) - for performance optimization
export function drawPianoRollStatic(ctx, engine) {
    drawPianoRollBackground(ctx, engine);
    drawPianoRollForeground(ctx, engine);
}

export function drawPianoRollBackground(ctx, engine) {
    const { viewport } = engine;
    if (!viewport || viewport.width === 0 || viewport.height === 0) return;

    const bgPrimary = globalStyleCache.get('--zenith-bg-primary');
    ctx.clearRect(0, 0, viewport.width, viewport.height);
    ctx.fillStyle = bgPrimary || '#181A20';
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    drawGrid(ctx, engine);
    drawGhostNotes(ctx, engine);
    drawTimeline(ctx, engine);
    drawTimeRangeSelection(ctx, engine); // ✅ Time-based selection (drawn before keys)
    drawLoopRegionOnTimeline(ctx, engine);
    drawKeyboard(ctx, engine);
    drawCornerAndBorders(ctx, engine);
}

export function drawPianoRollForeground(ctx, engine) {
    const { viewport } = engine;
    if (!viewport || viewport.width === 0 || viewport.height === 0) return;

    drawNotes(ctx, engine); // Premium note rendering
    drawSelectionArea(ctx, engine); // Selection area overlay
}

function drawGrid(ctx, { viewport, dimensions, snapValue, scaleHighlight = null, activeKeyboardNote = null, pads = null }) {
    // On a drum kit the rows that stand out are the ones with a drum
    if (pads) scaleHighlight = { getScale: () => pads, isNoteInScale: (note) => Boolean(padAt(pads, note)) };

    // ✅ OPTIMIZED: No getComputedStyle() call - using StyleCache
    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();
    const scale = scaleOf(ctx);
    ctx.translate(crispScroll(KEYBOARD_WIDTH, viewport.scrollX, scale), crispScroll(RULER_HEIGHT, viewport.scrollY, scale));

    const { stepWidth, keyHeight } = dimensions;

    const fillRow = (key) => {
        const y = snap(key * keyHeight, scale);
        ctx.fillRect(0, y, dimensions.totalWidth, snap((key + 1) * keyHeight, scale) - y);
    };

    // ✅ Scale highlighting rows depend ONLY on vertical keyHeight (never vanish on horizontal zoom out!)
    if (scaleHighlight && scaleHighlight.getScale() && keyHeight >= 8) {
        const { startKey, endKey } = viewport.visibleKeys;

        for (let i = startKey; i <= endKey; i++) {
            const midiNote = 127 - i;
            const isInScale = scaleHighlight.isNoteInScale(midiNote);
            ctx.fillStyle = isInScale ? lift(0.045) : shade(0.22);
            fillRow(i);
        }
    }

    // Draw black key rows (piano key colors) — vertical keyHeight-driven
    if (keyHeight >= 8 && !scaleHighlight) {
        const bgSecondary = globalStyleCache.get('--zenith-bg-secondary');
        ctx.fillStyle = bgSecondary || '#202229';
        ctx.globalAlpha = 1.0;
        const { startKey, endKey } = viewport.visibleKeys;
        for (let i = startKey; i <= endKey; i++) {
            const midi = 127 - i;
            if ([1, 3, 6, 8, 10].includes(midi % 12)) {
                fillRow(i);
            }
        }
        ctx.globalAlpha = 1.0;
    }

    // Rows depend only on the vertical zoom
    if (keyHeight >= 8) {
        const { rows, octaves } = rowLines(viewport.visibleKeys);
        const toY = (key) => key * keyHeight;
        horizontals(ctx, rows.map(toY), 0, dimensions.totalWidth, groove(GRID_INK.row));
        horizontals(ctx, octaves.map(toY), 0, dimensions.totalWidth, groove(GRID_INK.octave));
    }

    for (const { ink: strength, at } of gridLines(viewport.visibleSteps, snapValue, stepWidth)) {
        verticals(ctx, at.map((step) => step * stepWidth), 0, dimensions.totalHeight, groove(strength));
    }

    // ✅ KEYBOARD PREVIEW HIGHLIGHT: Show which note is being previewed
    if (activeKeyboardNote !== null && activeKeyboardNote !== undefined) {
        const previewKey = 127 - activeKeyboardNote;
        const previewY = previewKey * keyHeight;

        // Only draw if the preview note is in visible range
        if (previewKey >= viewport.visibleKeys.startKey && previewKey <= viewport.visibleKeys.endKey) {
            const accentCoolRgb = globalStyleCache.get('--zenith-accent-cool-rgb') || '78, 205, 196';
            ctx.fillStyle = `rgba(${accentCoolRgb}, 0.2)`;
            ctx.globalAlpha = 0.25;
            ctx.fillRect(0, previewY, dimensions.totalWidth, keyHeight);

            // Draw top and bottom borders
            ctx.globalAlpha = 0.7;
            ctx.strokeStyle = `rgba(${accentCoolRgb}, 0.85)`;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(0, previewY);
            ctx.lineTo(dimensions.totalWidth, previewY);
            ctx.moveTo(0, previewY + keyHeight);
            ctx.lineTo(dimensions.totalWidth, previewY + keyHeight);
            ctx.stroke();

            ctx.globalAlpha = 1.0;
        }
    }

    ctx.restore();
}

/**
 * The other instruments' notes: a shade on the ground with a hint of their colour, there when looked for and
 * never in front of the notes being written. Only a picture: nothing here can be clicked.
 */
function drawGhostNotes(ctx, { viewport, dimensions, ghosts }) {
    if (!ghosts?.length) return;

    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();
    const scale = scaleOf(ctx);
    ctx.translate(crispScroll(KEYBOARD_WIDTH, viewport.scrollX, scale), crispScroll(RULER_HEIGHT, viewport.scrollY, scale));

    const fallback = parseHex(globalStyleCache.get('--zenith-accent-cold')) || [111, 120, 145];
    const neutral = parseHex(globalStyleCache.get('--zenith-text-primary')) || [242, 239, 234];
    // Channels that play the same note would add up to a solid one
    const drawn = new Set();
    for (const { color, notes } of ghosts) {
        ctx.fillStyle = css(mix(neutral, parseHex(color) || fallback, 0.3), 0.13);
        for (const note of notes) {
            const place = `${note.pitch}:${note.startTime}`;
            if (drawn.has(place) || !isInView(note, viewport, dimensions.stepWidth)) continue;
            drawn.add(place);
            const { x, y, width, height } = noteBox(note, dimensions, scale);
            ctx.fillRect(x, y, width, height);
        }
    }
    ctx.restore();
}

function drawTimeline(ctx, { viewport, dimensions }) {
    // ✅ SINGLE CLEAN PIXEL-ADAPTIVE RULER (zero overlapping numbers at any zoom level!)
    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, 0);
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.clip();
    ctx.translate(crispScroll(KEYBOARD_WIDTH, viewport.scrollX, scaleOf(ctx)), 0);

    const bgSecondary = globalStyleCache.get('--zenith-bg-secondary');
    ctx.fillStyle = bgSecondary || '#202229';
    ctx.fillRect(viewport.scrollX, 0, viewport.width - KEYBOARD_WIDTH + 2, RULER_HEIGHT);

    const { startStep, endStep } = viewport.visibleSteps;
    const stepWidth = dimensions.stepWidth;
    const beatPixelWidth = stepWidth * 4;

    // Numbers never collide, and those of a phrase are the firm ones, as in the arrangement
    const barLabelInterval = barStepFor(beatPixelWidth, 30);
    const phrase = Math.max(BARS_PER_PHRASE, barLabelInterval);

    const firstBar = Math.max(0, Math.floor(startStep / 16));
    const lastBar = Math.ceil(endStep / 16);

    const barTicks = [];
    const beatTicks = [];
    const barLabels = [];
    const beatLabels = [];

    const showBeatTicks = beatPixelWidth >= 20;
    const showBeatLabels = beatPixelWidth >= 48;

    for (let bar = firstBar; bar <= lastBar; bar++) {
        const barStep = bar * 16;
        const barX = barStep * stepWidth;
        if (bar % barLabelInterval === 0) {
            barTicks.push(barX);
            barLabels.push({ x: barX, text: String(bar + 1), firm: bar % phrase === 0 });
        }

        if (showBeatTicks) {
            for (let beat = 1; beat < 4; beat++) {
                const bx = (barStep + beat * 4) * stepWidth;
                beatTicks.push(bx);
                if (showBeatLabels) {
                    beatLabels.push({ x: bx, text: `${bar + 1}.${beat + 1}` });
                }
            }
        }
    }

    // Ticks stand on the grid lines below them
    verticals(ctx, beatTicks, RULER_HEIGHT - 6, 6, ink(0.3));
    verticals(ctx, barTicks, RULER_HEIGHT - 12, 12, ink(0.5));

    // Draw bar numbers (always crisp, left-aligned just past the bar line)
    if (barLabels.length > 0) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const { x, text, firm } of barLabels) {
            ctx.font = `${firm ? 600 : 400} 11px Archivo, sans-serif`;
            ctx.fillStyle = globalStyleCache.get(firm ? '--zenith-text-primary' : '--zenith-text-secondary') || '#e2e8f0';
            ctx.fillText(text, x + 5, 11);
        }
    }

    // Draw subtle beat sub-labels when zoomed in closely
    if (beatLabels.length > 0) {
        ctx.font = '500 9.5px Archivo, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const textTertiary = globalStyleCache.get('--zenith-text-tertiary');
        ctx.fillStyle = textTertiary || 'rgba(148, 163, 184, 0.65)';
        for (const { x, text } of beatLabels) {
            ctx.fillText(text, x + 4, 13);
        }
    }

    ctx.restore();
}

// ✅ LOOP REGION ON TIMELINE - Visual indicator on ruler
// ✅ Draw time range selection on timeline (for time-based selection)
function drawTimeRangeSelection(ctx, engine) {
    const { isSelectingTimeRange, timeRangeSelection, viewport, dimensions } = engine;

    if (!isSelectingTimeRange || !timeRangeSelection) return;

    // ✅ FIX: Use start/end to match hook properties
    const { start, end } = timeRangeSelection;
    if (start === undefined || end === undefined) return;

    const minTime = Math.min(start, end);
    const maxTime = Math.max(start, end);
    const { stepWidth } = dimensions;

    ctx.save();

    // Initial translation for the entire piano roll area (excluding keyboard)
    ctx.translate(KEYBOARD_WIDTH, 0);

    // Clip to the grid area (excluding keyboard, including ruler)
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height);
    ctx.clip();

    // Translate by scroll for world coordinates
    ctx.translate(-viewport.scrollX, 0);

    const startX = minTime * stepWidth;
    const endX = maxTime * stepWidth;
    const width = endX - startX;

    // Only draw if visible
    const visibleStartX = viewport.scrollX;
    const visibleEndX = viewport.scrollX + (viewport.width - KEYBOARD_WIDTH);

    if (endX < visibleStartX || startX > visibleEndX) {
        ctx.restore();
        return;
    }

    // Theme-reactive time range selection palette
    const accentHotRgb = globalStyleCache.get('--zenith-accent-hot-rgb') || '255, 107, 53';
    const gridOverlayColor = `rgba(${accentHotRgb}, 0.07)`;
    const gridBorderColor = `rgba(${accentHotRgb}, 0.45)`;
    const rulerColor = `rgba(${accentHotRgb}, 0.28)`;
    const rulerBorderColor = `rgba(${accentHotRgb}, 0.85)`;

    // 1. Draw Grid Overlay (Full height below ruler)
    ctx.fillStyle = gridOverlayColor;
    ctx.fillRect(startX, RULER_HEIGHT, width, viewport.height - RULER_HEIGHT);

    // 2. Draw Ruler Selection
    ctx.fillStyle = rulerColor;
    ctx.fillRect(startX, 0, width, RULER_HEIGHT);

    // 3. Draw Borders
    ctx.strokeStyle = rulerBorderColor;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(startX, 0, width, RULER_HEIGHT);

    // Vertical lines extending through grid
    ctx.strokeStyle = gridBorderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(startX, RULER_HEIGHT);
    ctx.lineTo(startX, viewport.height);
    ctx.moveTo(endX, RULER_HEIGHT);
    ctx.lineTo(endX, viewport.height);
    ctx.stroke();

    ctx.restore();
}

function drawLoopRegionOnTimeline(ctx, engine) {
    const { loopRegion, viewport, dimensions } = engine;
    if (!loopRegion || !dimensions) return;

    // ✅ FL STUDIO STYLE: Sync loop region visualization with time selection
    const { start, end } = loopRegion;
    const { stepWidth } = dimensions;

    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, 0);

    // Clip to piano roll area
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height);
    ctx.clip();

    ctx.translate(-viewport.scrollX, 0);

    const startX = start * stepWidth;
    const endX = end * stepWidth;
    const width = endX - startX;

    // Only render if visible
    const visibleStartX = viewport.scrollX;
    const visibleEndX = viewport.scrollX + (viewport.width - KEYBOARD_WIDTH);

    if (endX < visibleStartX || startX > visibleEndX) {
        ctx.restore();
        return;
    }

    // Theme-reactive loop region palette
    const accentWarmRgb = globalStyleCache.get('--zenith-accent-warm-rgb') || '255, 182, 39';
    const overlayColor = `rgba(${accentWarmRgb}, 0.06)`;
    const rulerColor = `rgba(${accentWarmRgb}, 0.22)`;
    const borderColor = `rgba(${accentWarmRgb}, 0.5)`;

    // 1. Grid Overlay
    ctx.fillStyle = overlayColor;
    ctx.fillRect(startX, RULER_HEIGHT, width, viewport.height - RULER_HEIGHT);

    // 2. Ruler Highlight
    ctx.fillStyle = rulerColor;
    ctx.fillRect(startX, 0, width, RULER_HEIGHT);

    // 3. Borders (Vertical lines through grid)
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(startX, 0);
    ctx.lineTo(startX, viewport.height);
    ctx.moveTo(endX, 0);
    ctx.lineTo(endX, viewport.height);
    ctx.stroke();

    ctx.restore();
}

/** From the back of the key to its edge: in shade, so the keys frame the notes instead of outshining them */
const IVORY = ['#8F8A81', '#C2BCB1'];
const KEY_GAP = 'rgba(5, 5, 7, 0.28)';
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);
const BLACK_KEY_LENGTH = 48;

function drawKeyboard(ctx, { viewport, dimensions, activeKeyboardNote, pads }) {
    // ✅ Keyboard rendering & labels depend ONLY on vertical keyHeight — NEVER on horizontal zoom/LOD!
    ctx.save();
    ctx.translate(0, RULER_HEIGHT);
    ctx.beginPath();
    ctx.rect(0, 0, KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();
    ctx.translate(0, crispScroll(RULER_HEIGHT, viewport.scrollY, scaleOf(ctx)));

    const { startKey, endKey } = viewport.visibleKeys;
    const keyHeight = dimensions.keyHeight;
    // Black keys stay black on a light theme too
    const ink = globalStyleCache.get(onLight() ? '--zenith-text-primary' : '--zenith-bg-primary') || '#050507';
    const active = globalStyleCache.get('--zenith-accent-hot') || '#D9462F';

    // A real keyboard lying on its side: ivory to the edge, shorter black keys on top
    const ivory = ctx.createLinearGradient(0, 0, KEYBOARD_WIDTH, 0);
    IVORY.forEach((color, i) => ivory.addColorStop(i, color));
    ctx.fillStyle = (onLight() && globalStyleCache.get('--zenith-bg-tertiary')) || ivory;
    ctx.fillRect(0, startKey * keyHeight, KEYBOARD_WIDTH, (endKey - startKey + 1) * keyHeight);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let key = startKey; key <= endKey; key++) {
        const y = key * keyHeight;
        const midiNote = 127 - key;
        const pitchClass = midiNote % 12;
        const isActive = midiNote === activeKeyboardNote;

        // A drum kit: a named key for each drum, nothing where no drum is. Keys that play an 808 in tune stay a piano
        const pad = padAt(pads, midiNote);
        if (pads && (!pad || pad.note === midiNote)) {
            ctx.fillStyle = isActive ? active : ink;
            ctx.globalAlpha = isActive ? 1 : pad ? 0 : 0.5;
            ctx.fillRect(0, y, KEYBOARD_WIDTH, keyHeight);
            ctx.globalAlpha = 1;
            if (!pad) continue;
            ctx.fillStyle = KEY_GAP;
            ctx.fillRect(0, Math.round(y + keyHeight) - 1, KEYBOARD_WIDTH, 1);
            if (keyHeight < 9) continue;
            ctx.font = `600 ${keyHeight >= 15 ? 11 : 9}px Archivo, sans-serif`;
            ctx.fillStyle = ink;
            ctx.globalAlpha = pad.muted ? 0.4 : 1;
            ctx.fillText(pad.name, KEYBOARD_WIDTH - 6, y + keyHeight / 2 + 1, KEYBOARD_WIDTH - 12);
            ctx.globalAlpha = 1;
            continue;
        }

        if (BLACK_KEYS.has(pitchClass)) {
            // The gap between two white keys runs under the middle of the black one
            ctx.fillStyle = KEY_GAP;
            ctx.fillRect(0, Math.round(y + keyHeight / 2), KEYBOARD_WIDTH, 1);
            ctx.fillStyle = isActive ? active : ink;
            ctx.beginPath();
            ctx.roundRect(0, y + 1, BLACK_KEY_LENGTH, keyHeight - 2, [0, 2, 2, 0]);
            ctx.fill();
            continue;
        }

        if (isActive) {
            ctx.fillStyle = active;
            ctx.fillRect(0, y, KEYBOARD_WIDTH, keyHeight);
        }
        // E-F and B-C have no black key between them
        if (pitchClass === 0 || pitchClass === 5) {
            ctx.fillStyle = KEY_GAP;
            ctx.fillRect(0, Math.round(y + keyHeight) - 1, KEYBOARD_WIDTH, 1);
        }
        const isC = pitchClass === 0;
        if (keyHeight >= (isC ? 9 : 15)) {
            ctx.font = `${isC ? 700 : 500} ${keyHeight >= 15 ? 11 : 9}px Archivo, sans-serif`;
            ctx.fillStyle = ink;
            ctx.globalAlpha = isC ? 1 : 0.5;
            ctx.fillText(isC ? `C${midiNote / 12 - 1}` : NOTES[pitchClass], KEYBOARD_WIDTH - 6, y + keyHeight / 2 + 1);
            ctx.globalAlpha = 1;
        }
    }
    ctx.restore();
}

function drawNotes(ctx, engine) {
    // Get real notes from engine data
    const notes = engine.notes || [];
    const selectedNoteIds = engine.selectedNoteIds || new Set();
    const hoveredNoteId = engine.hoveredNoteId || null;
    const activeTool = engine.activeTool || 'select';
    const dragState = engine.dragState || null;

    // Don't render if no notes
    if (notes.length === 0) return;

    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.beginPath();
    ctx.rect(0, 0, engine.viewport.width - KEYBOARD_WIDTH, engine.viewport.height - RULER_HEIGHT);
    ctx.clip();
    const scale = scaleOf(ctx);
    ctx.translate(crispScroll(KEYBOARD_WIDTH, engine.viewport.scrollX, scale), crispScroll(RULER_HEIGHT, engine.viewport.scrollY, scale));

    // Render real notes using premium renderer with dragState for visual feedback
    premiumNoteRenderer.renderNotes(
        ctx,
        notes,
        engine.dimensions,
        engine.viewport,
        selectedNoteIds,
        hoveredNoteId,
        activeTool,
        dragState,
        engine.snapValue,
        engine.lod || 0,
        engine.noteColor,
        engine.pads
    );

    // Render preview note if exists
    if (engine.previewNote) {
        premiumNoteRenderer.renderPreviewNote(
            ctx,
            engine.previewNote,
            engine.dimensions,
            engine.viewport,
            engine.noteColor
        );
    }

    ctx.restore();
}

function drawSelectionArea(ctx, engine) {
    const { selectionArea, isSelectingArea, viewport, dimensions } = engine;

    if (!isSelectingArea || !selectionArea) return;

    // ✅ OPTIMIZED: Using StyleCache
    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();

    const accentCoolRgb = globalStyleCache.get('--zenith-accent-cool-rgb') || '242, 239, 234';
    ctx.fillStyle = `rgba(${accentCoolRgb}, 0.08)`;
    ctx.strokeStyle = `rgba(${accentCoolRgb}, 0.8)`;
    ctx.lineWidth = 1;

    // ✅ Lasso mode: Draw freehand polygon
    if (selectionArea.type === 'lasso' && selectionArea.path && selectionArea.path.length > 1) {
        const screenPath = selectionArea.path.map(point => ({
            x: point.time * dimensions.stepWidth - viewport.scrollX,
            y: (127 - point.pitch) * dimensions.keyHeight - viewport.scrollY
        }));

        ctx.beginPath();
        ctx.moveTo(screenPath[0].x, screenPath[0].y);
        for (let i = 1; i < screenPath.length; i++) {
            ctx.lineTo(screenPath[i].x, screenPath[i].y);
        }
        ctx.closePath();

        ctx.fill();
        ctx.stroke();

        ctx.restore();
        return;
    }

    // ✅ Rectangular mode
    const { start, end } = selectionArea;
    const startX = start.time * dimensions.stepWidth - viewport.scrollX;
    const startY = (127 - start.pitch) * dimensions.keyHeight - viewport.scrollY;
    const endX = end.time * dimensions.stepWidth - viewport.scrollX;
    const endY = (127 - end.pitch) * dimensions.keyHeight - viewport.scrollY;

    const x = Math.min(startX, endX);
    const y = Math.min(startY, endY);
    const width = Math.abs(endX - startX);
    const height = Math.abs(endY - startY);

    if (width < 3 || height < 3) {
        ctx.restore();
        return;
    }

    ctx.fillRect(x, y, width, height);
    ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(width), Math.round(height));

    ctx.restore();
}

function drawPlayhead(ctx, engine) {
    const { viewport, dimensions, playhead } = engine;
    if (!playhead || playhead.position == null) return;

    ctx.save();

    // Translate to timeline area (skip keyboard area and ruler)
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);

    // Clip to timeline area
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();

    // Apply scroll offset
    ctx.translate(-viewport.scrollX, 0); // Only horizontal scroll for playhead

    const { stepWidth } = dimensions;
    const playheadX = playhead.position * stepWidth;

    // Only draw if playhead is in visible area
    const playheadScreenX = playheadX - viewport.scrollX;
    if (playheadScreenX < -5 || playheadScreenX > viewport.width - KEYBOARD_WIDTH + 5) {
        ctx.restore();
        return;
    }

    const isRecording = engine.isRecording || false;
    const playheadColor = isRecording
        ? (globalStyleCache.get('--zenith-error') || '#EF4444')
        : (globalStyleCache.get('--zenith-accent-cool') || '#F2EFEA');

    // Main vertical line
    ctx.strokeStyle = playheadColor;
    ctx.lineWidth = isRecording ? 2 : 1.5;
    ctx.globalAlpha = 0.9;

    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, viewport.height - RULER_HEIGHT);
    ctx.stroke();

    ctx.restore();
}

// ✅ GHOST PLAYHEAD - Show preview position on hover
function drawGhostPlayhead(ctx, engine) {
    const { viewport, dimensions, ghostPosition } = engine;
    if (ghostPosition == null || ghostPosition === undefined) return;

    ctx.save();

    // Translate to timeline area (skip keyboard area and ruler)
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);

    // Clip to timeline area
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();

    // Apply scroll offset
    ctx.translate(-viewport.scrollX, 0); // Only horizontal scroll for ghost playhead

    const { stepWidth } = dimensions;
    const ghostX = ghostPosition * stepWidth;

    // Only draw if ghost is in visible area (ghostX is already in world coordinates)
    if (ghostX < viewport.scrollX - 5 || ghostX > viewport.scrollX + viewport.width - KEYBOARD_WIDTH + 5) {
        ctx.restore();
        return;
    }

    // Theme-reactive ghost playhead
    const accentCoolRgb = globalStyleCache.get('--zenith-accent-cool-rgb') || '78, 205, 196';
    const ghostColor = `rgba(${accentCoolRgb}, 0.5)`;
    const lineWidth = 2;

    // Main vertical line
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = 0.6;

    // Add subtle glow
    ctx.shadowColor = ghostColor;
    ctx.shadowBlur = 6;

    ctx.beginPath();
    ctx.moveTo(ghostX, 0);
    ctx.lineTo(ghostX, viewport.height - RULER_HEIGHT);
    ctx.stroke();

    // Reset shadow
    ctx.shadowBlur = 0;

    ctx.restore();
}

// ✅ SLICE PREVIEW - Show slice line when hovering with slice tool
function drawSlicePreview(ctx, engine) {
    const { slicePreview, viewport, dimensions } = engine;
    if (!slicePreview || !viewport || !dimensions) return;

    ctx.save();

    // Translate to grid area (skip keyboard and ruler)
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);

    // Clip to grid area
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();

    // Apply scroll offset
    ctx.translate(-viewport.scrollX, -viewport.scrollY);

    const sliceX = slicePreview.x;

    // Only draw if slice line is in visible area
    const sliceScreenX = sliceX - viewport.scrollX;
    if (sliceScreenX < -5 || sliceScreenX > viewport.width - KEYBOARD_WIDTH + 5) {
        ctx.restore();
        return;
    }

    // Theme-reactive slice line
    const sliceColor = globalStyleCache.get('--zenith-accent-hot') || '#ff6b35';
    const lineWidth = 2;

    // Main vertical slice line with glow
    ctx.strokeStyle = sliceColor;
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = 0.8;

    // Glow effect
    ctx.shadowColor = sliceColor;
    ctx.shadowBlur = 6;

    ctx.beginPath();
    ctx.moveTo(sliceX, viewport.scrollY);
    ctx.lineTo(sliceX, viewport.scrollY + viewport.height - RULER_HEIGHT);
    ctx.stroke();

    // Reset shadow
    ctx.shadowBlur = 0;

    // Add small indicator at mouse level
    ctx.fillStyle = sliceColor;
    ctx.globalAlpha = 1.0;
    const indicatorSize = 6;

    // Draw diamond indicator
    ctx.beginPath();
    ctx.moveTo(sliceX, viewport.scrollY + 50); // Arbitrary Y position for indicator
    ctx.lineTo(sliceX - indicatorSize / 2, viewport.scrollY + 50 - indicatorSize / 2);
    ctx.lineTo(sliceX, viewport.scrollY + 50 - indicatorSize);
    ctx.lineTo(sliceX + indicatorSize / 2, viewport.scrollY + 50 - indicatorSize / 2);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
}

// ✅ VERTICAL SLICE RANGE - Show pitch range selection at slice line
function drawSliceRange(ctx, engine) {
    // ✅ OPTIMIZED: Using StyleCache
    const { sliceRange, viewport, dimensions } = engine;
    if (!sliceRange || !viewport || !dimensions) return;

    ctx.save();

    // Translate to grid area (skip keyboard and ruler)
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);

    // Clip to grid area
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();

    // Apply scroll offset
    ctx.translate(-viewport.scrollX, -viewport.scrollY);

    // Calculate vertical range boundaries
    const { actualStartY, actualEndY, x } = sliceRange;
    const rangeStartY = actualStartY || Math.min(sliceRange.startY, sliceRange.endY);
    const rangeEndY = actualEndY || Math.max(sliceRange.startY, sliceRange.endY);
    const rangeHeight = rangeEndY - rangeStartY;
    const sliceX = x;

    // Only draw if range has meaningful height
    if (rangeHeight < 4) {
        ctx.restore();
        return;
    }

    // Theme-reactive vertical slice range
    const rangeColor = globalStyleCache.get('--zenith-accent-hot') || '#ff6b35';
    const rangeWidth = 60; // Fixed width for the range indicator

    // Adjust Y positions relative to viewport
    const adjustedStartY = rangeStartY - viewport.scrollY;
    const adjustedEndY = rangeEndY - viewport.scrollY;
    const adjustedHeight = adjustedEndY - adjustedStartY;

    // Semi-transparent background fill
    ctx.fillStyle = rangeColor;
    ctx.globalAlpha = 0.2;
    ctx.fillRect(sliceX - rangeWidth / 2, adjustedStartY, rangeWidth, adjustedHeight);

    // ✅ 90-degree diagonal pattern overlay (vertical version)
    ctx.strokeStyle = rangeColor;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.4;

    const patternSpacing = 8; // Distance between diagonal lines
    const patternAngle = Math.PI / 4; // 45 degrees

    ctx.beginPath();

    // Draw diagonal lines across the range (vertical pattern)
    for (let offset = -rangeWidth; offset < adjustedHeight + rangeWidth; offset += patternSpacing) {
        const startY = adjustedStartY + offset;
        const startX = sliceX - rangeWidth / 2;
        const endY = startY + Math.sin(patternAngle) * rangeWidth;
        const endX = startX + Math.cos(patternAngle) * rangeWidth;

        // Only draw lines that intersect with the range
        if (endY >= adjustedStartY && startY <= adjustedEndY) {
            ctx.moveTo(startX, Math.max(startY, adjustedStartY));
            ctx.lineTo(Math.min(endX, sliceX + rangeWidth / 2), Math.min(endY, adjustedEndY));
        }
    }

    ctx.stroke();

    // Vertical slice line (main slice position)
    ctx.strokeStyle = rangeColor;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.9;

    ctx.beginPath();
    ctx.moveTo(sliceX, viewport.scrollY);
    ctx.lineTo(sliceX, viewport.scrollY + viewport.height - RULER_HEIGHT);
    ctx.stroke();

    // Range boundary lines (horizontal)
    ctx.strokeStyle = rangeColor;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.8;

    // Top boundary
    ctx.beginPath();
    ctx.moveTo(sliceX - rangeWidth / 2, adjustedStartY);
    ctx.lineTo(sliceX + rangeWidth / 2, adjustedStartY);
    ctx.stroke();

    // Bottom boundary
    ctx.beginPath();
    ctx.moveTo(sliceX - rangeWidth / 2, adjustedEndY);
    ctx.lineTo(sliceX + rangeWidth / 2, adjustedEndY);
    ctx.stroke();

    // Range info text
    if (adjustedHeight > 30) {
        const { actualStartPitch, actualEndPitch } = sliceRange;
        const pitchRange = Math.abs((actualStartPitch || sliceRange.startPitch) -
            (actualEndPitch || sliceRange.endPitch));

        ctx.fillStyle = rangeColor;
        ctx.globalAlpha = 1.0;
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';

        // Background for text readability
        const textY = adjustedStartY + adjustedHeight / 2;
        const bgOverlay = globalStyleCache.get('--zenith-bg-overlay');
        ctx.fillStyle = bgOverlay || 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(sliceX - 25, textY - 8, 50, 16);

        ctx.fillStyle = rangeColor;
        ctx.fillText(
            `${Math.round(pitchRange)} notes`,
            sliceX,
            textY + 4
        );
    }

    ctx.restore();
}

function drawCornerAndBorders(ctx, { viewport }) {
    // ✅ OPTIMIZED: Using StyleCache
    const bgTertiary = globalStyleCache.get('--zenith-bg-tertiary');
    const borderMedium = globalStyleCache.get('--zenith-border-medium');
    ctx.fillStyle = bgTertiary || '#2d3748';
    ctx.fillRect(0, 0, KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.strokeStyle = borderMedium || '#4a5568';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(KEYBOARD_WIDTH, 0);
    ctx.lineTo(KEYBOARD_WIDTH, viewport.height);
    ctx.moveTo(0, RULER_HEIGHT);
    ctx.lineTo(viewport.width, RULER_HEIGHT);
    ctx.stroke();
}