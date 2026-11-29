// src/features/piano_roll_v7/renderer.js
import { premiumNoteRenderer } from './renderers/noteRenderer.js';
import { globalStyleCache } from '../../lib/rendering/StyleCache.js';

const RULER_HEIGHT = 30;
const KEYBOARD_WIDTH = 80;
const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// ✅ PERFORMANCE: Reusable arrays for grid batching (avoids allocation every frame)
const gridBatchArrays = {
    barLines: [],
    beatLines: [],
    snapLines: [],
    otherLines: []
};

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

function drawGrid(ctx, { viewport, dimensions, lod, snapValue, qualityLevel = 'high', scaleHighlight = null, activeKeyboardNote = null }) {

    // ✅ OPTIMIZED: No getComputedStyle() call - using StyleCache
    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();
    ctx.translate(-viewport.scrollX, -viewport.scrollY);

    const { stepWidth, keyHeight } = dimensions;

    // ⚡ ADAPTIVE: Skip black keys in low quality mode
    const skipBlackKeys = qualityLevel === 'low' && lod >= 2;

    // ✅ Scale highlighting rows depend ONLY on vertical keyHeight (never vanish on horizontal zoom out!)
    if (scaleHighlight && scaleHighlight.getScale() && keyHeight >= 8) {
        const { startKey, endKey } = viewport.visibleKeys;

        for (let i = startKey; i <= endKey; i++) {
            const midiNote = 127 - i;
            const isInScale = scaleHighlight.isNoteInScale(midiNote);
            const y = i * keyHeight;

            if (isInScale) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
                ctx.fillRect(0, y, dimensions.totalWidth, keyHeight);
            } else {
                ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
                ctx.fillRect(0, y, dimensions.totalWidth, keyHeight);
            }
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
                ctx.fillRect(0, i * keyHeight, dimensions.totalWidth, keyHeight);
            }
        }
        ctx.globalAlpha = 1.0;
    }

    const { startStep, endStep } = viewport.visibleSteps;

    // snapValue bir ölçü içindeki step sayısını belirtir (16 = bar, 4 = beat, 1 = 16th note)
    // Kullanıcı snap ayarı seçtiyse o ayara göre grid çiz
    let gridStepIncrement = snapValue || 1;

    // Triplet detection - check if current snap is a triplet value
    const isTripletSnap = typeof snapValue === 'string' && snapValue.endsWith('T');

    // ✅ FIX: Use exact fraction-based calculations for triplets to avoid floating point errors
    if (isTripletSnap) {
        // Parse triplet value once and cache it (e.g., "0.333333T" → 4/3 = 1.333...)
        const baseValue = parseFloat(snapValue.replace('T', ''));
        // Detect common triplet fractions and use exact values
        if (Math.abs(baseValue - 1.333333) < 0.01) {
            gridStepIncrement = 4 / 3; // Triplet quarter note (exact)
        } else if (Math.abs(baseValue - 0.666666) < 0.01) {
            gridStepIncrement = 2 / 3; // Triplet eighth note (exact)
        } else if (Math.abs(baseValue - 0.333333) < 0.01) {
            gridStepIncrement = 1 / 3; // Triplet sixteenth note (exact)
        } else {
            gridStepIncrement = baseValue; // Fallback for other triplet values
        }
    }

    // ⚡ ADAPTIVE: Increase LOD aggressiveness in low quality mode
    const qualityLodBoost = qualityLevel === 'low' ? 1 : (qualityLevel === 'medium' ? 0.5 : 0);

    // ✅ FIX: LOD bazlı minimum grid increment - triplet için daha az agresif
    let lodStepIncrement = 1;
    if (isTripletSnap) {
        // ✅ Triplet mode: LESS aggressive reduction to keep triplets visible longer
        const effectiveLod = lod + qualityLodBoost;
        if (effectiveLod >= 5) lodStepIncrement = 16; // Sadece bar'lar (çok uzakta)
        else if (effectiveLod >= 4) lodStepIncrement = 8; // Yarım nota seviyesi
        else if (effectiveLod >= 3) lodStepIncrement = 4; // Beat seviyesi
        else if (effectiveLod >= 2) lodStepIncrement = gridStepIncrement * 3; // Her 3. triplet (beat aligned)
        else lodStepIncrement = gridStepIncrement; // Tüm triplet'ler (LOD 0-1)
    } else {
        // Regular mode - daha agresif LOD azaltması
        const effectiveLod = lod + qualityLodBoost;
        if (effectiveLod >= 4) lodStepIncrement = 16; // Sadece bar'lar
        else if (effectiveLod >= 3) lodStepIncrement = Math.max(8, gridStepIncrement * 4); // Yarım nota seviyesi
        else if (effectiveLod >= 2) lodStepIncrement = Math.max(4, gridStepIncrement * 2); // Beat seviyesi
        else lodStepIncrement = gridStepIncrement; // Tüm grid'ler
    }

    // ✅ FIX: Keep active snap grid lines visible whenever they have >= 10px spacing
    // so notes never appear to snap onto "invisible" mid-cell positions!
    const snapSpacingPx = gridStepIncrement * stepWidth;
    let effectiveStepIncrement;
    if (snapSpacingPx >= 10) {
        effectiveStepIncrement = gridStepIncrement;
    } else if (isTripletSnap) {
        effectiveStepIncrement = lod >= 3 ? lodStepIncrement : gridStepIncrement;
    } else {
        effectiveStepIncrement = lod >= 2 ? lodStepIncrement : gridStepIncrement;
    }
    const startLine = Math.floor(startStep / effectiveStepIncrement) * effectiveStepIncrement;

    // ✅ PERFORMANCE: Reuse arrays instead of creating new ones every frame
    const barLines = gridBatchArrays.barLines;
    const beatLines = gridBatchArrays.beatLines;
    const snapLines = gridBatchArrays.snapLines;
    const otherLines = gridBatchArrays.otherLines;

    // Clear arrays (much faster than creating new arrays)
    barLines.length = 0;
    beatLines.length = 0;
    snapLines.length = 0;
    otherLines.length = 0;

    // Precision-safe loop için integer counter kullan
    const startCounter = Math.floor(startLine / effectiveStepIncrement);
    const endCounter = Math.ceil(endStep / effectiveStepIncrement);

    for (let counter = startCounter; counter < endCounter; counter++) {
        const step = counter * effectiveStepIncrement;
        if (step >= endStep) break; // Güvenlik kontrolü

        const x = step * stepWidth;
        const isBar = Math.abs(step % 16) < 0.001;
        const isBeat = Math.abs(step % 4) < 0.001;
        // Floating point safe snap grid detection
        const isSnapGridLine = Math.abs(step % gridStepIncrement) < 0.01;

        if (isBar) {
            barLines.push(x);
        } else if (isBeat && gridStepIncrement <= 4 && !isTripletSnap && lod < 3) {
            beatLines.push(x);
        } else if (isSnapGridLine) {
            // Snap grid lines - triplet mode'da LOD-aware hierarchy
            if (isTripletSnap) {
                // ✅ FIX: Use exact integer-based triplet beat detection
                // Calculate subdivision index using exact fraction math
                const exactSubdivisionIndex = step / gridStepIncrement;
                const subdivisionIndex = Math.round(exactSubdivisionIndex);
                // Check if we're on an exact triplet subdivision (within tolerance for floating point)
                const isExactSubdivision = Math.abs(exactSubdivisionIndex - subdivisionIndex) < 0.001;
                // Every 3rd triplet subdivision is a beat
                const isTripletBeat = isExactSubdivision && (subdivisionIndex % 3 === 0);

                // Triplet beat hierarchy
                if (isTripletBeat) {
                    snapLines.push(x);
                } else if (lod < 2) {
                    snapLines.push(x);
                } else {
                    // Yüksek LOD'da triplet subdivision'ları skip et
                    continue;
                }
            } else {
                // Regular snap grid lines — keep visible whenever spacing >= 10px
                if (snapSpacingPx < 10) {
                    if (lod >= 3 && gridStepIncrement < 4) {
                        continue;
                    } else if (lod >= 2 && gridStepIncrement < 2) {
                        continue;
                    }
                }
                snapLines.push(x);
            }
        } else {
            // Diğer grid lines - LOD bazlı aggressive filtreleme
            if (isTripletSnap && lod >= 2) {
                continue;
            } else if (!isTripletSnap && lod >= 3) {
                continue;
            }
            otherLines.push(x);
        }
    }

    // ⚡ PERFORMANCE: Draw all lines of same type in one batch
    const gridHeight = dimensions.totalHeight;

    // Draw bar lines (thickest)
    if (barLines.length > 0) {
        ctx.beginPath();
        const borderStrong = globalStyleCache.get('--zenith-border-strong');
        ctx.strokeStyle = borderStrong || `rgba(180, 188, 208, ${lod > 2 ? 0.4 : 0.7})`;
        ctx.lineWidth = lod > 2 ? 1.2 : 1.5;
        for (const x of barLines) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, gridHeight);
        }
        ctx.stroke();
    }

    // Draw beat lines
    if (beatLines.length > 0) {
        ctx.beginPath();
        const borderMedium = globalStyleCache.get('--zenith-border-medium');
        ctx.strokeStyle = borderMedium || `rgba(100, 110, 140, ${lod > 2 ? 0.3 : 0.5})`;
        ctx.lineWidth = 0.8;
        for (const x of beatLines) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, gridHeight);
        }
        ctx.stroke();
    }

    // Draw snap lines
    if (snapLines.length > 0) {
        ctx.beginPath();
        const borderMedium = globalStyleCache.get('--zenith-border-medium');
        ctx.strokeStyle = borderMedium || `rgba(120, 130, 150, ${lod > 2 ? 0.2 : 0.4})`;
        ctx.lineWidth = 0.6;
        for (const x of snapLines) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, gridHeight);
        }
        ctx.stroke();
    }

    // Draw other lines (thinnest)
    if (otherLines.length > 0) {
        ctx.beginPath();
        const borderSubtle = globalStyleCache.get('--zenith-border-subtle');
        ctx.strokeStyle = borderSubtle || `rgba(80, 88, 112, ${lod >= 2 ? 0.05 : 0.3})`;
        ctx.lineWidth = lod >= 2 ? 0.2 : 0.4;
        for (const x of otherLines) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, gridHeight);
        }
        ctx.stroke();
    }

    // ⚡ PERFORMANCE: Batch horizontal grid lines (vertical keyHeight-driven — never vanish on horizontal zoom out!)
    if (keyHeight >= 8) {
        const { startKey, endKey } = viewport.visibleKeys;
        ctx.beginPath();
        const borderMedium = globalStyleCache.get('--zenith-border-medium');
        ctx.strokeStyle = borderMedium || 'rgba(100, 116, 139, 0.26)';
        ctx.lineWidth = 0.5;
        const gridWidth = dimensions.totalWidth;
        for (let key = startKey; key <= endKey; key++) {
            const y = key * keyHeight;
            ctx.moveTo(0, y);
            ctx.lineTo(gridWidth, y);
        }
        ctx.stroke();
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

function drawTimeline(ctx, { viewport, dimensions }) {
    // ✅ SINGLE CLEAN PIXEL-ADAPTIVE RULER (zero overlapping numbers at any zoom level!)
    ctx.save();
    ctx.translate(KEYBOARD_WIDTH, 0);
    ctx.beginPath();
    ctx.rect(0, 0, viewport.width - KEYBOARD_WIDTH, RULER_HEIGHT);
    ctx.clip();
    ctx.translate(-viewport.scrollX, 0);

    const bgSecondary = globalStyleCache.get('--zenith-bg-secondary');
    ctx.fillStyle = bgSecondary || '#202229';
    ctx.fillRect(viewport.scrollX, 0, viewport.width - KEYBOARD_WIDTH + 2, RULER_HEIGHT);

    const { startStep, endStep } = viewport.visibleSteps;
    const stepWidth = dimensions.stepWidth;
    const barPixelWidth = stepWidth * 16;
    const beatPixelWidth = stepWidth * 4;

    // Choose clean bar label interval purely from pixel width so numbers never collide
    let barLabelInterval = 1;
    if (barPixelWidth < 14) barLabelInterval = 16;
    else if (barPixelWidth < 26) barLabelInterval = 8;
    else if (barPixelWidth < 46) barLabelInterval = 4;
    else if (barPixelWidth < 80) barLabelInterval = 2;

    const firstBar = Math.max(0, Math.floor(startStep / 16));
    const lastBar = Math.ceil(endStep / 16);

    const barTicks = [];
    const beatTicks = [];
    const barLabels = [];
    const beatLabels = [];

    const showBeatTicks = beatPixelWidth >= 14;
    const showBeatLabels = beatPixelWidth >= 48;

    for (let bar = firstBar; bar <= lastBar; bar++) {
        const barStep = bar * 16;
        const barX = barStep * stepWidth;
        barTicks.push(barX);

        if (bar % barLabelInterval === 0) {
            barLabels.push({ x: barX, text: String(bar + 1) });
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

    // Draw bar tick marks
    if (barTicks.length > 0) {
        ctx.beginPath();
        const borderStrong = globalStyleCache.get('--zenith-border-strong');
        ctx.strokeStyle = borderStrong || 'rgba(148, 163, 184, 0.75)';
        ctx.lineWidth = 1;
        for (const x of barTicks) {
            ctx.moveTo(x, RULER_HEIGHT - 12);
            ctx.lineTo(x, RULER_HEIGHT);
        }
        ctx.stroke();
    }

    // Draw beat tick marks
    if (beatTicks.length > 0) {
        ctx.beginPath();
        const borderMedium = globalStyleCache.get('--zenith-border-medium');
        ctx.strokeStyle = borderMedium || 'rgba(100, 116, 139, 0.5)';
        ctx.lineWidth = 0.75;
        for (const x of beatTicks) {
            ctx.moveTo(x, RULER_HEIGHT - 6);
            ctx.lineTo(x, RULER_HEIGHT);
        }
        ctx.stroke();
    }

    // Draw bar numbers (always crisp, left-aligned just past the bar line)
    if (barLabels.length > 0) {
        ctx.font = '600 11px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const textPrimary = globalStyleCache.get('--zenith-text-primary');
        ctx.fillStyle = textPrimary || '#e2e8f0';
        for (const { x, text } of barLabels) {
            ctx.fillText(text, x + 5, 11);
        }
    }

    // Draw subtle beat sub-labels when zoomed in closely
    if (beatLabels.length > 0) {
        ctx.font = '500 9.5px Inter, sans-serif';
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

function drawKeyboard(ctx, { viewport, dimensions, activeKeyboardNote }) {
    // ✅ Keyboard rendering & labels depend ONLY on vertical keyHeight — NEVER on horizontal zoom/LOD!
    ctx.save();
    ctx.translate(0, RULER_HEIGHT);
    ctx.beginPath();
    ctx.rect(0, 0, KEYBOARD_WIDTH, viewport.height - RULER_HEIGHT);
    ctx.clip();
    ctx.translate(0, -viewport.scrollY);
    const bgTertiary = globalStyleCache.get('--zenith-bg-tertiary');
    ctx.fillStyle = bgTertiary || '#2d3748';
    ctx.fillRect(0, 0, KEYBOARD_WIDTH, dimensions.totalHeight);

    const { startKey, endKey } = viewport.visibleKeys;
    const keyHeight = dimensions.keyHeight;
    const bgPrimary = globalStyleCache.get('--zenith-bg-primary');
    const textPrimary = globalStyleCache.get('--zenith-text-primary');
    const accentCool = globalStyleCache.get('--zenith-accent-cool');

    const showAllLabels = keyHeight >= 15;
    const showOctaveLabels = keyHeight >= 9;

    for (let key = startKey; key <= endKey; key++) {
        const y = key * keyHeight;
        const midiNote = 127 - key;
        const pitchClass = midiNote % 12;
        const isBlack = [1, 3, 6, 8, 10].includes(pitchClass);
        const isC = pitchClass === 0;
        const isActive = activeKeyboardNote !== null && activeKeyboardNote !== undefined && midiNote === activeKeyboardNote;

        if (isActive) {
            ctx.fillStyle = accentCool || '#3b82f6';
            ctx.globalAlpha = isBlack ? 0.85 : 0.65;
            ctx.fillRect(0, y, KEYBOARD_WIDTH, keyHeight);
            ctx.globalAlpha = 1.0;
        } else {
            ctx.fillStyle = isBlack ? '#111318' : '#eceff4';
            ctx.fillRect(0, y, KEYBOARD_WIDTH, keyHeight);
        }

        // Draw crisp note labels based purely on vertical keyHeight
        if (showAllLabels || (showOctaveLabels && isC)) {
            const octave = Math.floor(midiNote / 12) - 1;
            const noteName = NOTES[pitchClass];
            const pitchLabel = `${noteName}${octave}`;

            const fontSize = keyHeight >= 22 ? 10.5 : keyHeight >= 15 ? 9.5 : 8.5;
            ctx.font = `${isC ? '700' : '500'} ${fontSize}px Inter, sans-serif`;
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';

            const labelX = KEYBOARD_WIDTH - 6;
            const labelY = y + keyHeight / 2;

            if (isBlack) {
                ctx.fillStyle = textPrimary || '#e2e8f0';
                ctx.globalAlpha = 0.88;
            } else {
                ctx.fillStyle = bgPrimary || '#14171f';
                ctx.globalAlpha = isC ? 0.95 : 0.72;
            }
            ctx.fillText(pitchLabel, labelX, labelY);
            ctx.globalAlpha = 1.0;
        }
    }

    // Batch keyboard borders
    if (keyHeight >= 8) {
        ctx.beginPath();
        const borderMedium = globalStyleCache.get('--zenith-border-medium');
        ctx.strokeStyle = borderMedium || 'rgba(74, 85, 104, 0.7)';
        ctx.lineWidth = 0.75;
        for (let key = startKey; key <= endKey; key++) {
            const y = key * keyHeight;
            ctx.moveTo(0, y);
            ctx.lineTo(KEYBOARD_WIDTH, y);
        }
        ctx.stroke();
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
    ctx.translate(-engine.viewport.scrollX, -engine.viewport.scrollY);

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
        engine.lod || 0
    );

    // Render preview note if exists
    if (engine.previewNote) {
        premiumNoteRenderer.renderPreviewNote(
            ctx,
            engine.previewNote,
            engine.dimensions,
            engine.viewport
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

    const time = Date.now() * 0.002;
    const dashOffset = (time * 20) % 16;
    const accentCoolRgb = globalStyleCache.get('--zenith-accent-cool-rgb') || '78, 205, 196';
    const selectionColor = `rgba(${accentCoolRgb}, 0.12)`;
    const selectionBorder = `rgba(${accentCoolRgb}, 0.85)`;
    const selectionGlow = `rgba(${accentCoolRgb}, 0.4)`;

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

        ctx.fillStyle = selectionColor;
        ctx.fill();

        ctx.shadowColor = selectionGlow;
        ctx.shadowBlur = 6;
        ctx.strokeStyle = selectionBorder;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([8, 4]);
        ctx.lineDashOffset = -dashOffset;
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

    ctx.fillStyle = selectionColor;
    ctx.fillRect(x, y, width, height);

    ctx.shadowColor = selectionGlow;
    ctx.shadowBlur = 6;
    ctx.strokeStyle = selectionBorder;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 4]);
    ctx.lineDashOffset = -dashOffset;
    ctx.strokeRect(x, y, width, height);

    // Corner indicators (Red)
    const cornerSize = Math.min(8, width * 0.1, height * 0.1);
    ctx.fillStyle = selectionBorder;
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    // Top-left
    ctx.fillRect(x, y, cornerSize, 2);
    ctx.fillRect(x, y, 2, cornerSize);
    // Top-right
    ctx.fillRect(x + width - cornerSize, y, cornerSize, 2);
    ctx.fillRect(x + width - 2, y, 2, cornerSize);
    // Bottom-left
    ctx.fillRect(x, y + height - 2, cornerSize, 2);
    ctx.fillRect(x, y + height - cornerSize, 2, cornerSize);
    // Bottom-right
    ctx.fillRect(x + width - cornerSize, y + height - 2, cornerSize, 2);
    ctx.fillRect(x + width - 2, y + height - cornerSize, 2, cornerSize);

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

    // Theme-reactive playhead
    const isRecording = engine.isRecording || false;
    const errorColor = globalStyleCache.get('--zenith-error') || '#EF4444';
    const accentCool = globalStyleCache.get('--zenith-accent-cool') || '#4ECDC4';
    const accentWarm = globalStyleCache.get('--zenith-accent-warm') || '#FFB627';
    const playheadColor = isRecording ? errorColor : (playhead.isPlaying ? accentCool : accentWarm);
    const lineWidth = isRecording ? 3 : 2; // Thicker line when recording
    const arrowSize = 8;

    // Main vertical line
    ctx.strokeStyle = playheadColor;
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = 0.9;

    // Add glow effect when playing or recording
    if (playhead.isPlaying || isRecording) {
        ctx.shadowColor = playheadColor;
        ctx.shadowBlur = isRecording ? 12 : 8; // Stronger glow when recording
    }

    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, viewport.height - RULER_HEIGHT);
    ctx.stroke();

    // Reset shadow
    ctx.shadowBlur = 0;

    /* Arrow indicator at top
    ctx.fillStyle = playheadColor;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX - arrowSize/2, arrowSize);
    ctx.lineTo(playheadX + arrowSize/2, arrowSize);
    ctx.closePath();
    ctx.fill();

    // Position text (optional, for debug)
    if (playhead.isPlaying) {
        ctx.fillStyle = playheadColor;
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${playhead.position.toFixed(1)}`, playheadX, arrowSize + 15);
    }
    */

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