import { padAt } from '@/lib/audio/instruments/sample/pads';
import { globalStyleCache } from '../../../lib/rendering/StyleCache.js';
import { hair, scaleOf } from '@/lib/rendering/crisp';
import { parseHex, mix, css, inkOn, noteEdge, noteShine, noteTone, selectedTone, velocityFill } from '../utils/noteColors.js';
import { noteBox } from '../utils/noteShape.js';

const KEYBOARD_WIDTH = 80;
const RULER_HEIGHT = 30;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const RADIUS = 2;
const WHITE = [255, 255, 255];

const themeRgb = (name, fallback) => parseHex(globalStyleCache.get(name)) || fallback;

/** The note where the running drag or resize would drop it. */
function dragged(note, dragState, snap) {
    const original = dragState.originalNotes?.get(note.id);
    if (!original) return note;
    const { deltaTime = 0, deltaPitch = 0 } = dragState.currentDelta;

    if (dragState.type === 'moving') {
        // deltaTime is already snapped, so the preview matches the drop
        return {
            ...note,
            startTime: Math.max(0, original.startTime + deltaTime),
            pitch: Math.max(0, Math.min(127, Math.round(original.pitch + deltaPitch)))
        };
    }
    if (dragState.type !== 'resizing') return note;

    const toGrid = (value) => (snap > 0 ? Math.round(value / snap) * snap : value);
    const minLength = snap > 0 ? snap : 0.25;
    const end = original.startTime + (original.visualLength || original.length);
    let startTime = original.startTime;
    let visualLength;
    if (dragState.resizeHandle === 'left') {
        startTime = Math.max(0, toGrid(Math.max(0, original.startTime + deltaTime)));
        visualLength = Math.max(minLength, toGrid(end - startTime));
    } else {
        visualLength = Math.max(minLength, toGrid(Math.max(0, end + deltaTime) - original.startTime));
    }
    // A note that shows shorter than it sounds keeps its sounding length
    const keepsLength = note.visualLength !== undefined && note.length !== note.visualLength;
    return { ...note, startTime, visualLength, length: keepsLength ? note.length : visualLength };
}

export class PremiumNoteRenderer {
    renderNotes(ctx, notes, dimensions, viewport, selectedNoteIds, hoveredNoteId, activeTool = 'select', dragState = null, snapValue = 1, lod = 0, noteColor = null, pads = null) {
        const palette = this.palette(noteColor);
        const scale = scaleOf(ctx);
        const draggedIds = dragState?.currentDelta
            ? new Set(dragState.noteIds || [dragState.noteId])
            : null;

        this.renderSlideConnections(ctx, notes, dimensions, viewport, css(palette.color));

        ctx.save();
        ctx.font = '500 11px Archivo, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';

        const draw = (note) => this.renderNote(ctx, draggedIds?.has(note.id) ? dragged(note, dragState, snapValue) : note, dimensions, viewport, palette, {
            isSelected: selectedNoteIds.has(note.id),
            isHovered: hoveredNoteId === note.id,
            isEraserTarget: activeTool === 'eraser' && hoveredNoteId === note.id,
            lod,
            pads,
            scale
        });
        // The selection lies on top
        for (const note of notes) if (!selectedNoteIds.has(note.id)) draw(note);
        if (selectedNoteIds.size > 0) for (const note of notes) if (selectedNoteIds.has(note.id)) draw(note);

        ctx.restore();
    }

    palette(noteColor) {
        const background = themeRgb('--zenith-bg-primary', [5, 5, 7]);
        const light = themeRgb('--zenith-text-primary', [242, 239, 234]);
        const color = noteTone(parseHex(noteColor) || themeRgb('--zenith-accent-cold', [111, 120, 145]), background);
        return {
            background,
            light,
            color,
            selected: selectedTone(color, light),
            erase: themeRgb('--zenith-accent-hot', [217, 70, 47])
        };
    }

    renderNote(ctx, note, dimensions, viewport, palette, { isSelected, isHovered, isEraserTarget, lod, pads, scale }) {
        const { x, y, width, height } = noteBox(note, dimensions, scale);
        if (!Number.isFinite(x + y + width) || !(height > 0)) return;
        if (x + width < viewport.scrollX || x > viewport.scrollX + viewport.width ||
            y + height < viewport.scrollY || y > viewport.scrollY + viewport.height) return;

        let fill = isSelected ? palette.selected : velocityFill(palette.color, palette.background, note.velocity ?? 100);
        if (isHovered && !isSelected) fill = mix(fill, WHITE, 0.18);

        const box = (inset) => {
            ctx.beginPath();
            ctx.roundRect(x + inset, y + inset, Math.max(1, width - inset * 2), Math.max(1, height - inset * 2), Math.min(RADIUS, width / 2));
        };

        // Muted notes, and the one the eraser is about to take, are hollow
        const hollow = isEraserTarget || note.isMuted || note.muted;
        if (hollow) {
            const line = isEraserTarget ? palette.erase : fill;
            box(0);
            ctx.fillStyle = css(mix(palette.background, line, 0.18));
            ctx.fill();
            box(0.75);
            ctx.strokeStyle = css(line);
            ctx.lineWidth = 1.5;
            ctx.stroke();
        } else if (width < 5 || height < 7) {
            box(0);
            ctx.fillStyle = css(fill);
            ctx.fill();
        } else {
            const rim = hair(scale);
            box(0);
            ctx.fillStyle = css(noteEdge(fill));
            ctx.fill();
            box(rim);
            ctx.fillStyle = css(fill);
            ctx.fill();
            ctx.fillStyle = css(noteShine(fill));
            ctx.fillRect(x + rim * 2, y + rim, width - rim * 4, rim);
        }
        if (lod >= 3) return;

        const ink = hollow ? (isEraserTarget ? palette.erase : fill) : inkOn(fill, palette.background, palette.light);

        // Sounds longer than it shows: the end is left open
        if (note.visualLength !== undefined && note.visualLength < note.length && width > 10) {
            ctx.fillStyle = css(ink, 0.45);
            ctx.fillRect(x + width - 4, y + 3, 1.5, height - 6);
        }

        if (width >= 34 && height >= 14) {
            // Follow the left edge, so a long note keeps its name while scrolling
            const textX = Math.min(Math.max(x + 6, viewport.scrollX + 6), x + width - 28);
            ctx.fillStyle = css(ink);
            const drum = padAt(pads, note.pitch);
            ctx.fillText(drum?.note === note.pitch ? drum.name : this.pitchToNoteName(note.pitch), textX, y + height / 2 + 1, x + width - textX - 4);
        }

        // Grips where the note can be stretched
        if (isHovered && !hollow && width >= 24) {
            ctx.fillStyle = css(ink, 0.55);
            ctx.fillRect(x + 2, y + 4, 1.5, height - 8);
            ctx.fillRect(x + width - 3.5, y + 4, 1.5, height - 8);
        }
    }

    // The note about to be drawn
    renderPreviewNote(ctx, note, dimensions, viewport, noteColor = null) {
        ctx.save();
        ctx.globalAlpha = 0.4;
        this.renderNote(ctx, note, dimensions, viewport, this.palette(noteColor), { lod: 3, scale: scaleOf(ctx) });
        ctx.restore();
    }

    pitchToNoteName(pitch) {
        return `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
    }

    // ✅ FL Studio-style: Render slide indicator for notes with slideEnabled
    renderSlideConnections(ctx, notes, dimensions, viewport, lineColor) {
        const { stepWidth, keyHeight } = dimensions;

        // ✅ FIX: Context is already translated by drawNotes (KEYBOARD_WIDTH, RULER_HEIGHT, -scrollX, -scrollY)
        // So we don't need to translate again, but we need to account for visibility correctly

        // ✅ FL Studio-style: Find notes with slideEnabled
        const slideNotes = notes.filter(n =>
            n.slideEnabled === true &&
            n.slideTargetPitch !== undefined &&
            n.slideTargetPitch !== null &&
            n.slideDuration !== undefined &&
            n.slideDuration > 0
        );

        if (slideNotes.length === 0) return;

        slideNotes.forEach(note => {
            // Convert note pitch to MIDI number if needed
            let sourcePitch = note.pitch;
            if (typeof sourcePitch === 'string') {
                const noteMap = { 'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11 };
                const match = sourcePitch.match(/([A-G]#?)(\d+)/);
                if (match) {
                    const [, noteName, octave] = match;
                    sourcePitch = (parseInt(octave) + 1) * 12 + (noteMap[noteName] || 0);
                } else {
                    return; // Invalid pitch
                }
            }

            // Ensure targetPitch is a number
            let targetPitch = note.slideTargetPitch;
            if (typeof targetPitch !== 'number') {
                targetPitch = parseInt(targetPitch);
                if (isNaN(targetPitch) || targetPitch < 0 || targetPitch > 127) {
                    return; // Invalid target pitch
                }
            }

            // ✅ FL Studio-style: Slide is from note end to target pitch (not to another note)
            // Calculate positions (in translated coordinate space where scrollX/scrollY are already applied)
            const startX = note.startTime * stepWidth;
            // Use sourcePitch (already converted to MIDI number) for Y position
            const startY = (127 - sourcePitch) * keyHeight;

            // Use visualLength for display length
            const displayLength = note.visualLength !== undefined ? note.visualLength : note.length;
            const noteEndX = startX + (displayLength * stepWidth);

            // Slide duration in steps
            const slideDurationSteps = note.slideDuration || 1;
            const slideEndX = noteEndX + (slideDurationSteps * stepWidth);

            // Target pitch position (Y coordinate)
            const targetY = (127 - targetPitch) * keyHeight;

            // Calculate center Y positions for slide line
            const centerY1 = startY + keyHeight / 2;
            const centerY2 = targetY + keyHeight / 2;

            // ✅ FIX: Visibility check - context is already translated by drawNotes (-scrollX, -scrollY)
            // So positions are in note coordinate space, but we need to check against viewport bounds
            // Visible area in note space: scrollX to scrollX+visibleWidth, scrollY to scrollY+visibleHeight
            const visibleStartX = viewport.scrollX;
            const visibleEndX = viewport.scrollX + (viewport.width - KEYBOARD_WIDTH);
            const visibleStartY = viewport.scrollY;
            const visibleEndY = viewport.scrollY + (viewport.height - RULER_HEIGHT);

            // Check if slide line intersects visible area
            const minX = Math.min(noteEndX, slideEndX);
            const maxX = Math.max(noteEndX, slideEndX);
            const minY = Math.min(centerY1, centerY2);
            const maxY = Math.max(centerY1, centerY2);

            if (maxX < visibleStartX || minX > visibleEndX ||
                maxY < visibleStartY || minY > visibleEndY) {
                return; // Not visible
            }

            ctx.strokeStyle = lineColor;
            ctx.lineWidth = 1.5;

            // ✅ FL Studio-style: Draw line from note end to target pitch
            // Draw curved line (bezier curve for smooth visual)
            ctx.beginPath();
            ctx.moveTo(noteEndX, centerY1);

            // Control points for smooth curve
            const controlX1 = noteEndX + (slideEndX - noteEndX) * 0.3;
            const controlX2 = slideEndX - (slideEndX - noteEndX) * 0.3;
            ctx.bezierCurveTo(
                controlX1, centerY1,
                controlX2, centerY2,
                slideEndX, centerY2
            );
            ctx.stroke();

            // Draw arrow head at target pitch position
            const arrowSize = 6;
            const angle = Math.atan2(centerY2 - centerY1, slideEndX - noteEndX);

            ctx.save();
            ctx.translate(slideEndX, centerY2);
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(-arrowSize, -arrowSize / 2);
            ctx.lineTo(-arrowSize, arrowSize / 2);
            ctx.closePath();
            ctx.fillStyle = lineColor;
            ctx.fill();
            ctx.restore();
        });
    }
}

export const premiumNoteRenderer = new PremiumNoteRenderer();
