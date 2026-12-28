import { wheelTurn } from '@/lib/ui/viewMotion';
import React, { useRef, useEffect, useCallback, useMemo } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { layoutVelocityStems, pickVelocityNotes, VELOCITY_RANGE, velocityAt, velocityTop } from '../utils/velocityStems';
import { css, noteTone, parseHex } from '../utils/noteColors';
import './VelocityLane.css';

const VELOCITY_LANE_HEIGHT = 100;
const KEYBOARD_WIDTH = 80;

// ✅ PHASE 1: Velocity lane tool types
const VELOCITY_TOOL_TYPES = {
    SELECT: 'select',
    DRAW: 'draw' // Drawing tool for freehand velocity editing
};

function VelocityLane({
    notes = [],
    selectedNoteIds = [],
    onNoteVelocityChange,
    onNotesVelocityChange, // ✅ BATCH: Update multiple notes velocity at once
    onNotesVelocityBatch, // ✅ BATCH: Set exact velocities with optional skipUndo + single undo on mouseup
    onNoteSelect,
    onNoteHover,
    onDeselectAll,
    noteColor = null,
    dimensions,
    viewport,
    activeTool = 'select',
    velocityTool = VELOCITY_TOOL_TYPES.SELECT, // ✅ PHASE 1: Velocity-specific tool
    brushSize = 2, // ✅ PHASE 1: Brush size in steps
    onVelocityToolChange // ✅ PHASE 1: Callback for tool change
}) {
    const { t } = useLocale();
    const canvasRef = useRef(null);
    const payloadRef = useRef({
        notes,
        selectedNoteIds,
        dimensions,
        viewport,
        activeTool
    });
    const dirtyRef = useRef(true);
    const lastViewportRef = useRef({ scrollX: 0, width: 0 });
    const hoveredNoteIdsRef = useRef(new Set());
    const groups = useMemo(
        () => layoutVelocityStems(notes, dimensions?.stepWidth || 0),
        [notes, dimensions?.stepWidth]
    );
    const groupsRef = useRef(groups);
    // ✅ PHASE 1: Drawing tool state
    const isDrawingRef = useRef(false);
    const drawingPathRef = useRef([]); // Array of {x, y, time} points
    const lastDrawingTimeRef = useRef(null);

    const markDirty = useCallback(() => {
        dirtyRef.current = true;
    }, []);

    useEffect(() => {
        groupsRef.current = groups;
        payloadRef.current = {
            notes,
            selectedNoteIds,
            dimensions,
            viewport,
            activeTool,
            noteColor
        };
        markDirty();
    }, [notes, groups, selectedNoteIds, dimensions, viewport, activeTool, noteColor, markDirty]);

    useEffect(() => {
        if (typeof ResizeObserver === 'undefined') return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const resizeObserver = new ResizeObserver(() => markDirty());
        resizeObserver.observe(canvas);
        return () => resizeObserver.disconnect();
    }, [markDirty]);

    useEffect(() => {
        const handleThemeChange = () => markDirty();
        window.addEventListener('themeChanged', handleThemeChange);
        return () => window.removeEventListener('themeChanged', handleThemeChange);
    }, [markDirty]);

    const renderVelocityLane = useCallback(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        const payload = payloadRef.current;
        if (!ctx || !payload.dimensions || !payload.viewport) return;

        const styles = getComputedStyle(document.documentElement);
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();

        if (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
            canvas.width = rect.width * dpr;
            canvas.height = rect.height * dpr;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.scale(dpr, dpr);
        }

        const bgPrimary = styles.getPropertyValue('--zenith-bg-primary').trim();
        ctx.fillStyle = bgPrimary || '#1a1d23';
        ctx.fillRect(0, 0, rect.width, rect.height);

        drawVelocityBars(ctx, {
            ...payload,
            groups: groupsRef.current,
            canvasHeight: rect.height
        });
    }, []);

    useEffect(() => {
        let rafId;
        const loop = () => {
            const payload = payloadRef.current;
            const vp = payload.viewport;
            if (vp) {
                const last = lastViewportRef.current;
                if (vp.scrollX !== last.scrollX || vp.width !== last.width) {
                    lastViewportRef.current = { scrollX: vp.scrollX, width: vp.width };
                    dirtyRef.current = true;
                }
            }

            if (dirtyRef.current) {
                dirtyRef.current = false;
                renderVelocityLane();
            }
            rafId = requestAnimationFrame(loop);
        };
        rafId = requestAnimationFrame(loop);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
        };
    }, [renderVelocityLane]);

    const drawVelocityBars = (ctx, { groups, selectedNoteIds, viewport, canvasHeight, noteColor: stemColor }) => {
        const styles = getComputedStyle(document.documentElement);
        const color = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
        const plain = color('--zenith-text-secondary', '#9ca3af');
        const strong = color('--zenith-accent-cool', '#ffffff');
        // The same paint as the notes above
        const own = parseHex(stemColor);
        const stem = own ? css(noteTone(own, parseHex(color('--zenith-bg-primary', '')) || [23, 22, 20])) : plain;
        const selected = new Set(selectedNoteIds);
        const hovered = hoveredNoteIdsRef.current;
        const left = viewport.scrollX;
        const right = left + viewport.width - KEYBOARD_WIDTH;

        ctx.save();
        ctx.translate(-left, 0);
        ctx.font = '500 11px Archivo, sans-serif';
        ctx.textAlign = 'center';

        for (const group of groups) {
            if (group.x > right) break;
            if (group.end < left) continue;

            // How long the notes are held: a quiet line on the floor of the lane
            ctx.globalAlpha = 0.25;
            ctx.fillStyle = plain;
            ctx.fillRect(group.x, canvasHeight - 2, Math.max(1, group.end - group.x - 2), 2);

            for (const { note, x, width } of group.stems) {
                const velocity = note.velocity ?? 100;
                const isHovered = hovered.has(note.id);
                const isStrong = isHovered || selected.has(note.id);
                const top = velocityTop(velocity, canvasHeight);

                ctx.fillStyle = isStrong ? strong : stem;
                ctx.globalAlpha = (isStrong ? 1 : 0.8) * (note.isMuted ? 0.35 : 1);
                ctx.fillRect(x, top, width, canvasHeight - top);

                // A number only where it can be read: a lone note, or the stem under the pointer
                const alone = group.stems.length === 1 && group.end - group.x >= 24;
                if (alone || (isHovered && hovered.size === 1)) {
                    ctx.fillStyle = isStrong ? strong : plain;
                    ctx.fillText(String(velocity), Math.max(x + width / 2, left + 12), top - 4);
                }
            }
        }

        ctx.restore();
    };

    // ✅ PHASE 1: Handle velocity drawing
    const handleDrawingMouseDown = useCallback((e) => {
        if (velocityTool !== VELOCITY_TOOL_TYPES.DRAW) return;
        // ✅ FIX: Allow drawing in all tools (paintBrush, etc.) - velocity lane should work independently

        const canvas = canvasRef.current;
        const rect = canvas.getBoundingClientRect();
        const clickX = e.clientX - rect.left + viewport.scrollX;
        const clickY = e.clientY - rect.top;
        const canvasHeight = canvas.height / (window.devicePixelRatio || 1);

        const velocity = velocityAt(clickY, canvasHeight);

        isDrawingRef.current = true;
        drawingPathRef.current = [{ x: clickX, y: clickY, time: Date.now(), velocity }];
        lastDrawingTimeRef.current = Date.now();

        const initialVelocities = new Map();
        const latestVelocities = new Map();
        const applyVelocityUpdates = (targetNotes, targetVel) => {
            const batch = new Map();
            targetNotes.forEach(note => {
                if (!initialVelocities.has(note.id)) {
                    initialVelocities.set(note.id, note.velocity ?? 100);
                }
                const prevSent = latestVelocities.get(note.id) ?? (note.velocity ?? 100);
                if (prevSent !== targetVel) {
                    latestVelocities.set(note.id, targetVel);
                    batch.set(note.id, targetVel);
                }
            });
            if (batch.size > 0) {
                if (onNotesVelocityBatch) {
                    onNotesVelocityBatch(batch, { skipUndo: true });
                } else {
                    batch.forEach((v, id) => onNoteVelocityChange?.(id, v));
                }
            }
        };

        // Apply velocity to notes at this position
        const { stepWidth } = dimensions;
        const clickTime = clickX / stepWidth;
        const affectedNotes = notes.filter(note => {
            const displayLength = note.visualLength !== undefined ? note.visualLength : note.length;
            const noteStart = note.startTime;
            const noteEnd = noteStart + displayLength;
            return clickTime >= noteStart - brushSize && clickTime <= noteEnd + brushSize;
        });

        applyVelocityUpdates(affectedNotes, velocity);

        const handleDrawingMouseMove = (moveEvent) => {
            if (!isDrawingRef.current) return;

            const currentX = moveEvent.clientX - rect.left + viewport.scrollX;
            const currentY = moveEvent.clientY - rect.top;
            const currentTime = Date.now();

            // Throttle drawing updates (every 20ms)
            if (currentTime - lastDrawingTimeRef.current < 20) return;
            lastDrawingTimeRef.current = currentTime;

            const nextVelocity = velocityAt(currentY, canvasHeight);

            drawingPathRef.current.push({ x: currentX, y: currentY, time: currentTime, velocity: nextVelocity });

            const pendingBatch = new Map();
            const collectAt = (timePos, vel) => {
                notes.forEach(note => {
                    const displayLength = note.visualLength !== undefined ? note.visualLength : note.length;
                    const noteStart = note.startTime;
                    const noteEnd = noteStart + displayLength;
                    if (timePos >= noteStart - brushSize && timePos <= noteEnd + brushSize) {
                        if (!initialVelocities.has(note.id)) {
                            initialVelocities.set(note.id, note.velocity ?? 100);
                        }
                        pendingBatch.set(note.id, vel);
                    }
                });
            };

            if (drawingPathRef.current.length >= 2) {
                const prevPoint = drawingPathRef.current[drawingPathRef.current.length - 2];
                const currentPoint = drawingPathRef.current[drawingPathRef.current.length - 1];
                const distance = Math.abs(currentPoint.x - prevPoint.x);
                const steps = Math.max(1, Math.floor(distance / (stepWidth * 0.5)));

                for (let i = 1; i <= steps; i++) {
                    const t = i / steps;
                    const interpX = prevPoint.x + (currentPoint.x - prevPoint.x) * t;
                    const interpVelocity = Math.round(prevPoint.velocity + (currentPoint.velocity - prevPoint.velocity) * t);
                    collectAt(interpX / stepWidth, interpVelocity);
                }
            }

            collectAt(currentX / stepWidth, nextVelocity);

            // Emit only genuinely changed notes in one single batch
            const diffBatch = new Map();
            pendingBatch.forEach((v, id) => {
                const prevSent = latestVelocities.get(id) ?? initialVelocities.get(id);
                if (prevSent !== v) {
                    latestVelocities.set(id, v);
                    diffBatch.set(id, v);
                }
            });

            if (diffBatch.size > 0) {
                if (onNotesVelocityBatch) {
                    onNotesVelocityBatch(diffBatch, { skipUndo: true });
                } else {
                    diffBatch.forEach((v, id) => onNoteVelocityChange?.(id, v));
                }
            }
        };

        const handleDrawingMouseUp = () => {
            isDrawingRef.current = false;
            drawingPathRef.current = [];
            lastDrawingTimeRef.current = null;
            document.removeEventListener('mousemove', handleDrawingMouseMove);
            document.removeEventListener('mouseup', handleDrawingMouseUp);

            if (onNotesVelocityBatch && latestVelocities.size > 0) {
                onNotesVelocityBatch(latestVelocities, { skipUndo: false, initialVelocities });
            }
        };

        document.addEventListener('mousemove', handleDrawingMouseMove);
        document.addEventListener('mouseup', handleDrawingMouseUp);
    }, [velocityTool, activeTool, notes, dimensions, viewport, brushSize, onNoteVelocityChange, onNotesVelocityBatch]);

    // Handle mouse interactions
    const handleMouseDown = useCallback((e) => {
        // ✅ PHASE 1: Check if drawing tool is active
        if (velocityTool === VELOCITY_TOOL_TYPES.DRAW) {
            return handleDrawingMouseDown(e);
        }

        // ✅ FIX: Allow velocity lane interactions in all tools - velocity lane should work independently
        // Velocity lane can be used to adjust velocity even when painting notes

        const canvas = canvasRef.current;
        const rect = canvas.getBoundingClientRect();
        const clickX = e.clientX - rect.left + viewport.scrollX;
        const clickY = e.clientY - rect.top;

        // One stem, or the whole chord when grabbed further along the held notes
        const picked = pickVelocityNotes(groups, clickX);

        if (picked.length > 0) {
            const selected = new Set(selectedNoteIds);
            const pickedIds = picked.map(note => note.id);
            const isAlreadySelected = pickedIds.every(id => selected.has(id));

            if (e.ctrlKey || e.metaKey) {
                onNoteSelect?.(pickedIds, 'toggle');
            } else if (!isAlreadySelected) {
                onNoteSelect?.(pickedIds, 'replace');
            }

            // Grabbing part of a selection moves the whole selection together
            const notesToAdjust = isAlreadySelected ? notes.filter(note => selected.has(note.id)) : picked;

            const startVelocities = notesToAdjust.map(note => ({
                id: note.id,
                velocity: note.velocity ?? 100
            }));
            const initialVelocities = new Map(startVelocities.map(s => [s.id, s.velocity]));
            const lastSentVelocities = new Map(startVelocities.map(s => [s.id, s.velocity]));
            const startY = clickY;
            let didChange = false;
            let lastEmitTime = 0;
            let latestClientY = e.clientY;

            const computeDiffForClientY = (clientY) => {
                const currentY = clientY - rect.top;
                const deltaY = startY - currentY; // Inverted: up = increase velocity
                const velocityChange = (deltaY / (rect.height * VELOCITY_RANGE)) * 127; // the stem follows the pointer

                const diffBatch = new Map();
                notesToAdjust.forEach((note, index) => {
                    const startVel = startVelocities[index].velocity;
                    const newVelocity = Math.max(1, Math.min(127, Math.round(startVel + velocityChange)));
                    if (lastSentVelocities.get(note.id) !== newVelocity) {
                        lastSentVelocities.set(note.id, newVelocity);
                        diffBatch.set(note.id, newVelocity);
                        didChange = true;
                    }
                });
                return diffBatch;
            };

            const handleMouseMove = (moveEvent) => {
                latestClientY = moveEvent.clientY;
                const now = performance.now();
                if (now - lastEmitTime < 16) return;

                const diffBatch = computeDiffForClientY(latestClientY);
                if (diffBatch.size > 0) {
                    lastEmitTime = now;
                    if (onNotesVelocityBatch) {
                        onNotesVelocityBatch(diffBatch, { skipUndo: true });
                    } else {
                        diffBatch.forEach((v, id) => onNoteVelocityChange?.(id, v));
                    }
                }
            };

            const handleMouseUp = (upEvent) => {
                document.removeEventListener('mousemove', handleMouseMove);
                document.removeEventListener('mouseup', handleMouseUp);

                // Flush final pointer position so fast flicks never lose the last pixel
                const finalDiff = computeDiffForClientY(upEvent?.clientY ?? latestClientY);
                if (finalDiff.size > 0 && !onNotesVelocityBatch) {
                    finalDiff.forEach((v, id) => onNoteVelocityChange?.(id, v));
                }

                // Commit single clean Undo/Redo step for the entire drag gesture
                if (didChange && onNotesVelocityBatch) {
                    onNotesVelocityBatch(lastSentVelocities, { skipUndo: false, initialVelocities });
                }
            };

            document.addEventListener('mousemove', handleMouseMove);
            document.addEventListener('mouseup', handleMouseUp);
        } else {
            // ✅ DESELECT ALL - Clicking on empty area
            if (!e.ctrlKey && !e.metaKey) {
                onDeselectAll?.();
            }
        }
    }, [velocityTool, notes, groups, selectedNoteIds, viewport, onNoteVelocityChange, onNotesVelocityBatch, onNoteSelect, onDeselectAll, handleDrawingMouseDown]);

    const setHovered = useCallback((ids) => {
        const current = hoveredNoteIdsRef.current;
        if (ids.length === current.size && ids.every(id => current.has(id))) return;
        hoveredNoteIdsRef.current = new Set(ids);
        onNoteHover?.(ids.length === 1 ? ids[0] : null);
        markDirty();
    }, [markDirty, onNoteHover]);

    const handleMouseMove = useCallback((e) => {
        if (e.buttons) return; // while dragging, keep what was grabbed lit
        const rect = canvasRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left + viewport.scrollX;
        setHovered(pickVelocityNotes(groups, x).map(note => note.id));
    }, [groups, viewport, setHovered]);

    const handleMouseLeave = useCallback(() => setHovered([]), [setHovered]);

    // ✅ FIX: Handle wheel events with preventDefault using manual event listener
    // React's onWheel is passive by default, so we need to use addEventListener with { passive: false }
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const wheelHandler = (e) => {
            if (e.altKey && selectedNoteIds.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                
                const delta = -wheelTurn(e); // Positive = scroll up = increase
                const step = e.shiftKey ? 1 : 5; // Shift = fine adjustment (1), normal (5)
                const change = delta > 0 ? step : -step;
                
                // ✅ FIX: Use batch update function if available, otherwise fallback to individual updates
                if (onNotesVelocityChange) {
                    onNotesVelocityChange(selectedNoteIds, change);
                } else {
                    // Fallback: update individually
                    selectedNoteIds.forEach(noteId => {
                        const note = notes.find(n => n.id === noteId);
                        if (note) {
                            const currentVelocity = note.velocity || 100;
                            const newVelocity = Math.max(1, Math.min(127, currentVelocity + change));
                            onNoteVelocityChange?.(noteId, newVelocity);
                        }
                    });
                }
            }
        };

        canvas.addEventListener('wheel', wheelHandler, { passive: false });

        return () => {
            canvas.removeEventListener('wheel', wheelHandler);
        };
    }, [selectedNoteIds, notes, onNoteVelocityChange, onNotesVelocityChange]);

    return (
        <div className="velocity-lane">
            <div className="velocity-lane-label">
                <span className="velocity-lane-title">{t('pr.velocity')}</span>
                {onVelocityToolChange && (
                    <div className="velocity-lane-modes">
                        <button
                            type="button"
                            className={`velocity-mode-btn ${velocityTool === VELOCITY_TOOL_TYPES.SELECT ? 'is-active' : ''}`}
                            onClick={() => onVelocityToolChange(VELOCITY_TOOL_TYPES.SELECT)}
                            title={t('pr.velSelect')}
                        >
                            {t('pr.velSelect')}
                        </button>
                        <button
                            type="button"
                            className={`velocity-mode-btn ${velocityTool === VELOCITY_TOOL_TYPES.DRAW ? 'is-active' : ''}`}
                            onClick={() => onVelocityToolChange(VELOCITY_TOOL_TYPES.DRAW)}
                            title={t('pr.velDraw')}
                        >
                            {t('pr.velDraw')}
                        </button>
                    </div>
                )}
            </div>
            <canvas
                ref={canvasRef}
                className="velocity-lane-canvas"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseLeave={handleMouseLeave}
                style={{
                    width: '100%',
                    height: VELOCITY_LANE_HEIGHT,
                    cursor: velocityTool === VELOCITY_TOOL_TYPES.DRAW
                        ? CURSORS.draw
                        : CURSORS.pointer
                }}
            />
        </div>
    );
}

// ✅ PHASE 1: Export velocity tool types (before default export)
export { VELOCITY_TOOL_TYPES };

// Memoize component to prevent unnecessary re-renders during playback
export default React.memo(VelocityLane, (prevProps, nextProps) => {
    // Custom comparison for performance
    return (
        prevProps.notes === nextProps.notes &&
        prevProps.noteColor === nextProps.noteColor &&
        prevProps.selectedNoteIds === nextProps.selectedNoteIds &&
        prevProps.activeTool === nextProps.activeTool &&
        prevProps.velocityTool === nextProps.velocityTool &&
        prevProps.brushSize === nextProps.brushSize &&
        prevProps.onNoteVelocityChange === nextProps.onNoteVelocityChange &&
        prevProps.onNotesVelocityBatch === nextProps.onNotesVelocityBatch &&
        prevProps.onNoteSelect === nextProps.onNoteSelect &&
        prevProps.onDeselectAll === nextProps.onDeselectAll &&
        prevProps.dimensions === nextProps.dimensions &&
        prevProps.viewport === nextProps.viewport
    );
});