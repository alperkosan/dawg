/**
 * Piano Roll Note Interactions V3 - Evolutionary Design
 *
 * Complete rewrite focused on predictability, performance, and UX excellence.
 *
 * @version 3.0.0
 */

import { useReducer, useCallback, useRef, useEffect, useMemo, useState } from 'react';
import { loadPianoRollPrefs, savePianoRollPrefs } from '@/features/piano_roll_v7/lib/pianoRollPrefs';
import {
    getCommandStack,
    AddNoteCommand,
    DeleteNotesCommand,
    UpdateNoteCommand,
    MoveNotesCommand,
    BatchCommand
} from '@/features/piano_roll_v7/lib/tools/CommandStack';
import { BatchUpdateNotesCommand } from '@/features/piano_roll_v7/lib/tools/MultiNoteCommand';
import { TOOL_TYPES } from '@/features/piano_roll_v7/lib/tools';
import { useArrangementStore } from '@/store/useArrangementStore';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { getPreviewManager } from '@/lib/audio/preview';
import EventBus from '@/lib/core/EventBus';
import { STEPS_PER_BEAT } from '@/lib/audio/audioRenderConfig.js';

const DEBUG = true;
const VERSION = '3.0.0';

// ===================================================================
// UTILITY FUNCTIONS
// ===================================================================

/**
 * Convert steps to Tone.js duration string
 * 1 step = 1/16 note = "16n"
 * 2 steps = 1/8 note = "8n"
 * 4 steps = 1/4 note = "4n"
 * 8 steps = 1/2 note = "2n"
 * 16 steps = 1 whole note = "1n"
 */
function stepsToDurationString(steps) {
    if (typeof steps !== 'number' || steps <= 0) return '16n';

    // Round to nearest valid duration
    if (steps <= 0.5) return '32n';
    if (steps <= 1) return '16n';
    if (steps <= 2) return '8n';
    if (steps <= 4) return '4n';
    if (steps <= 8) return '2n';
    if (steps <= 16) return '1n';

    // For longer durations, use multiples of whole notes
    // But keep it simple - just use "1n" for anything longer
    // (The actual length is stored in the `length` property)
    return '1n';
}

// ===================================================================
// STATE MACHINE
// ===================================================================

const Mode = {
    IDLE: 'idle',
    DRAG: 'drag',
    RESIZE: 'resize',
    PAINT: 'paint',
    ERASE: 'erase',
    AREA_SELECT: 'area_select',
    TIME_SELECT: 'time_select'
};

// ===================================================================
// INITIAL STATE
// ===================================================================

const RESIZE_HANDLE_PIXEL_TOLERANCE = 10; // px

const createInitialState = () => ({
    mode: Mode.IDLE,
    selection: new Set(),
    drag: null,      // { noteIds, start, originals, delta, isDuplicate }
    resize: null,    // { noteIds, handle, start, originals }
    areaSelect: null, // { type, start, end, path }
    timeRange: null, // { start, end } in steps
    hover: null,
    cursor: 'default',
    clipboard: null,
    undo: { canUndo: false, canRedo: false }
});

// ===================================================================
// ACTIONS
// ===================================================================

const Action = {
    SELECT: 'select',
    CLEAR_SELECTION: 'clear_selection',
    START_DRAG: 'start_drag',
    UPDATE_DRAG: 'update_drag',
    END_DRAG: 'end_drag',
    START_RESIZE: 'start_resize',
    UPDATE_RESIZE: 'update_resize',
    END_RESIZE: 'end_resize',
    START_AREA: 'start_area',
    UPDATE_AREA: 'update_area',
    END_AREA: 'end_area',
    START_TIME_SELECT: 'start_time_select',
    UPDATE_TIME_SELECT: 'update_time_select',
    END_TIME_SELECT: 'end_time_select',
    CLEAR_TIME_SELECT: 'clear_time_select',
    SET_TIME_RANGE: 'set_time_range',
    SET_HOVER: 'set_hover',
    SET_CURSOR: 'set_cursor',
    SET_MODE: 'set_mode',
    CLIPBOARD: 'clipboard',
    START_ERASE: 'start_erase',
    END_ERASE: 'end_erase',
    START_PAINT: 'start_paint',
    END_PAINT: 'end_paint'
};

// ===================================================================
// REDUCER
// ===================================================================

function reducer(state, action) {
    if (DEBUG && action.type !== "set_hover") {
        console.log(`🔄 [V3.${action.type}]`, action.payload);
    }

    switch (action.type) {
        case Action.SELECT: {
            const { noteIds, mode } = action.payload;
            const newSelection = new Set(state.selection);

            if (mode === 'toggle') {
                noteIds.forEach(id => {
                    if (newSelection.has(id)) newSelection.delete(id);
                    else newSelection.add(id);
                });
            } else if (mode === 'add') {
                noteIds.forEach(id => newSelection.add(id));
            } else {
                newSelection.clear();
                noteIds.forEach(id => newSelection.add(id));
            }

            return { ...state, selection: newSelection };
        }

        case Action.CLEAR_SELECTION:
            return { ...state, selection: new Set() };

        case Action.START_DRAG:
            return {
                ...state,
                mode: Mode.DRAG,
                drag: {
                    noteIds: action.payload.noteIds,
                    start: action.payload.start,
                    originals: action.payload.originals,
                    delta: { time: 0, pitch: 0 },
                    isDuplicate: action.payload.isDuplicate || false
                },
                cursor: action.payload.isDuplicate ? 'copy' : 'grabbing'
            };

        case Action.UPDATE_DRAG:
            if (!state.drag) return state;
            return {
                ...state,
                drag: { ...state.drag, delta: action.payload.delta }
            };

        case Action.END_DRAG:
            return {
                ...state,
                mode: Mode.IDLE,
                drag: null,
                cursor: 'default'
            };

        case Action.START_RESIZE:
            return {
                ...state,
                mode: Mode.RESIZE,
                resize: {
                    noteIds: action.payload.noteIds,
                    handle: action.payload.handle,
                    start: action.payload.start,
                    originals: action.payload.originals,
                    delta: 0 // ✅ FIX: Initialize delta to 0 to prevent undefined errors
                },
                cursor: action.payload.handle === 'left' ? 'w-resize' : 'e-resize'
            };

        case Action.UPDATE_RESIZE:
            if (!state.resize) return state;
            return {
                ...state,
                resize: { ...state.resize, delta: action.payload.delta }
            };

        case Action.END_RESIZE:
            return {
                ...state,
                mode: Mode.IDLE,
                resize: null,
                cursor: 'default'
            };

        case Action.START_AREA:
            return {
                ...state,
                mode: Mode.AREA_SELECT,
                areaSelect: {
                    type: action.payload.type,
                    start: action.payload.start,
                    end: action.payload.start,
                    path: action.payload.type === 'lasso' ? [action.payload.start] : null
                },
                cursor: 'crosshair'
            };

        case Action.UPDATE_AREA: {
            if (!state.areaSelect) return state;
            const updated = {
                ...state.areaSelect,
                end: action.payload.end
            };
            if (updated.type === 'lasso' && updated.path) {
                updated.path = [...updated.path, action.payload.end];
            }
            return { ...state, areaSelect: updated };
        }

        case Action.END_AREA:
            return {
                ...state,
                mode: Mode.IDLE,
                areaSelect: null,
                cursor: 'default'
            };

        case Action.START_TIME_SELECT:
            return {
                ...state,
                mode: Mode.TIME_SELECT,
                timeRange: { start: action.payload.start, end: action.payload.start },
                cursor: 'col-resize'
            };

        case Action.UPDATE_TIME_SELECT:
            if (!state.timeRange) return state;
            return {
                ...state,
                timeRange: { ...state.timeRange, end: action.payload.end }
            };

        case Action.END_TIME_SELECT:
            return {
                ...state,
                mode: Mode.IDLE,
                cursor: 'default'
            };

        case Action.CLEAR_TIME_SELECT:
            return {
                ...state,
                timeRange: null,
                mode: Mode.IDLE
            };

        case Action.SET_TIME_RANGE:
            return {
                ...state,
                timeRange: action.payload.range
            };

        case Action.SET_HOVER:
            return { ...state, hover: action.payload.noteId };

        case Action.SET_CURSOR:
            return { ...state, cursor: action.payload.cursor };

        case Action.SET_MODE:
            return { ...state, mode: action.payload.mode };

        case Action.CLIPBOARD:
            return { ...state, clipboard: action.payload.data };

        case Action.START_ERASE:
            return {
                ...state,
                mode: Mode.ERASE,
                cursor: 'erase'
            };

        case Action.END_ERASE:
            return {
                ...state,
                mode: Mode.IDLE,
                cursor: 'default'
            };

        case Action.START_PAINT:
            return {
                ...state,
                mode: Mode.PAINT,
                cursor: 'draw'
            };

        case Action.END_PAINT:
            return {
                ...state,
                mode: Mode.IDLE,
                cursor: 'default'
            };

        default:
            return state;
    }
}

// ===================================================================
// HOOK
// ===================================================================

export function useNoteInteractionsV3({
    engine,
    activeTool,
    snapValue,
    currentInstrument,
    loopRegion,
    setLoopRegion, // ✅ FL STUDIO FEATURE: Ctrl+L support
    keyboardPianoMode,
    // ✅ MIDI Recording
    isRecording = false,
    onRecordToggle = null,
    onNoteActive = null // ✅ Added for keyboard highlighting
}) {
    const [state, dispatch] = useReducer(reducer, null, createInitialState);
    const commandStackRef = useRef(null);
    const pressedKeysRef = useRef(new Set()); // Track pressed keys for Note Off events
    const lastPreviewedPitchRef = useRef(null); // Track last previewed pitch during drag
    const previewThrottleRef = useRef(null); // Throttle preview to avoid excessive calls

    // ✅ FL STUDIO INTENT MEMORY: Remember last edited/clicked note length & velocity
    const initialIntentPrefs = useMemo(() => loadPianoRollPrefs(), []);
    const lastNoteLengthRef = useRef(initialIntentPrefs.lastNoteLength);
    const lastNoteVelocityRef = useRef(initialIntentPrefs.lastNoteVelocity ?? 100);
    const [brushNoteTemplate, setBrushNoteTemplate] = useState({
        length: initialIntentPrefs.lastNoteLength,
        velocity: initialIntentPrefs.lastNoteVelocity ?? 100
    });

    const rememberNoteIntent = useCallback(({ length, velocity } = {}) => {
        const patch = {};
        let changed = false;

        if (typeof length === 'number' && Number.isFinite(length) && length >= 0.25 && length <= 64) {
            const normalizedLen = Math.round(length * 1000) / 1000;
            if (lastNoteLengthRef.current !== normalizedLen) {
                lastNoteLengthRef.current = normalizedLen;
                patch.lastNoteLength = normalizedLen;
                changed = true;
            }
        } else if (length === null && lastNoteLengthRef.current !== null) {
            lastNoteLengthRef.current = null;
            patch.lastNoteLength = null;
            changed = true;
        }

        if (typeof velocity === 'number' && Number.isFinite(velocity)) {
            const clampedVel = Math.max(1, Math.min(127, Math.round(velocity)));
            if (lastNoteVelocityRef.current !== clampedVel) {
                lastNoteVelocityRef.current = clampedVel;
                patch.lastNoteVelocity = clampedVel;
                changed = true;
            }
        }

        if (changed) {
            savePianoRollPrefs(patch);
            setBrushNoteTemplate({
                length: lastNoteLengthRef.current,
                velocity: lastNoteVelocityRef.current
            });
        }
    }, []);

    const resetNoteLengthIntent = useCallback(() => {
        rememberNoteIntent({ length: null });
    }, [rememberNoteIntent]);

    // ✅ Store selectors - use individual selectors to prevent re-render loops
    const activePatternId = useArrangementStore(state => state.activePatternId);
    const patterns = useArrangementStore(state => state.patterns);
    const updatePatternNotes = useArrangementStore(state => state.updatePatternNotes);

    // Initialize command stack
    useEffect(() => {
        commandStackRef.current = getCommandStack();
    }, []);

    // ===================================================================
    // NOTES
    // ===================================================================

    const notes = useMemo(() => {
        if (!activePatternId || !currentInstrument) return [];
        const pattern = patterns[activePatternId];
        const rawNotes = pattern?.data?.[currentInstrument.id] || [];

        // ✅ V3: Normalize notes - convert old format to new format
        const normalizedNotes = rawNotes.map(note => {
            if (!note || typeof note !== 'object') {
                return null;
            }

            // Convert old format to new format
            let normalized = { ...note };

            // Convert `time` to `startTime`
            if (normalized.time !== undefined && normalized.startTime === undefined) {
                normalized.startTime = normalized.time;
            }

            // Convert `duration` to `length` (Tone.js duration string to beats)
            if (normalized.duration !== undefined && normalized.length === undefined) {
                // Simple duration conversion (Tone.js notation to beats)
                const durationMap = {
                    '1n': 4,    // whole note = 4 beats
                    '2n': 2,    // half note = 2 beats
                    '4n': 1,    // quarter note = 1 beat
                    '8n': 0.5,  // eighth note = 0.5 beats
                    '16n': 0.25 // sixteenth note = 0.25 beats
                };
                normalized.length = durationMap[normalized.duration] || 1;
            }

            // ✅ FIX: Preserve visualLength for oval notes (visualLength < length)
            // Only collapse if visualLength equals length (not an oval note)
            if (normalized.visualLength !== undefined) {
                if (normalized.length === undefined) {
                    // No length set, use visualLength as length
                    normalized.length = normalized.visualLength;
                } else if (normalized.visualLength === normalized.length) {
                    // visualLength equals length, not an oval note - can be collapsed
                    // But keep it for now to preserve structure
                }
                // Otherwise, keep both visualLength and length (oval note)
            }

            // Convert pitch string to MIDI number (e.g., 'C4' -> 60)
            if (typeof normalized.pitch === 'string') {
                const noteMap = { 'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11 };
                const match = normalized.pitch.match(/^([A-G])#?(\d+)$/);
                if (match) {
                    const [, noteName, octave] = match;
                    const isSharp = normalized.pitch.includes('#');
                    normalized.pitch = (parseInt(octave) + 1) * 12 + noteMap[noteName] + (isSharp ? 1 : 0);
                } else {
                    console.warn('⚠️ Could not parse pitch:', normalized.pitch);
                    return null;
                }
            }

            return normalized;
        }).filter(Boolean);

        // Filter out invalid notes
        const validNotes = normalizedNotes.filter(note => {
            if (note.startTime === undefined || typeof note.startTime !== 'number') {
                console.warn('⚠️ Invalid note (bad startTime):', note);
                return false;
            }
            if (note.pitch === undefined || typeof note.pitch !== 'number') {
                console.warn('⚠️ Invalid note (bad pitch):', note);
                return false;
            }
            if (note.length === undefined || typeof note.length !== 'number') {
                console.warn('⚠️ Invalid note (bad length):', note);
                return false;
            }
            return true;
        });

        if (validNotes.length !== rawNotes.length) {
            console.warn(`⚠️ Normalized ${rawNotes.length} notes -> ${validNotes.length} valid notes`);
        }

        return validNotes;
    }, [patterns, activePatternId, currentInstrument, state.mode]); // Re-fetch when mode changes

    // ===================================================================
    // HELPERS - Coordinate conversion
    // ===================================================================

    const KEYBOARD_WIDTH = 80;
    const RULER_HEIGHT = 30;

    const getCoordinatesFromEvent = useCallback((e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        // Raw mouse coordinates relative to canvas
        const rawX = e.clientX - rect.left;
        const rawY = e.clientY - rect.top;

        // Adjust for grid area (exclude keyboard and ruler)
        const gridX = rawX - KEYBOARD_WIDTH;
        const gridY = rawY - RULER_HEIGHT;

        // Engine'den stepWidth ve keyHeight değerlerini kullan
        const stepWidth = engine.dimensions?.stepWidth || 40;
        const keyHeight = engine.dimensions?.keyHeight || 20;

        // Convert to piano roll coordinates with stable viewport values
        const stableScrollX = engine.viewport?.scrollX || 0;
        const stableScrollY = engine.viewport?.scrollY || 0;

        const time = (gridX + stableScrollX) / stepWidth;
        // ✅ FIX: Don't round pitch - keep decimal precision for accurate hit detection
        // This allows clicking anywhere within the note's vertical space
        const pitch = 127 - (gridY + stableScrollY) / keyHeight;

        return { time, pitch, x: rawX, y: rawY };
    }, [engine]);



    // ===================================================================
    // HELPERS - Store operations
    // ===================================================================

    // ✅ INTERNAL: Add notes without command (for undo/redo)
    const _addNotesToPattern = useCallback((newNotes) => {
        if (!activePatternId || !currentInstrument) return;

        // ✅ CRITICAL: Get fresh notes from store to avoid closure issues
        const getCurrentNotes = () => {
            const currentPattern = useArrangementStore.getState().patterns[activePatternId];
            return currentPattern?.data?.[currentInstrument.id] || [];
        };

        const currentNotes = getCurrentNotes();

        // ✅ FIX: Ensure time property is set for channel rack minipreview
        const normalizedNewNotes = newNotes.map(note => {
            if (note.time === undefined && note.startTime !== undefined) {
                return { ...note, time: note.startTime };
            }
            return note;
        });

        const updatedNotes = [...currentNotes, ...normalizedNewNotes];
        updatePatternNotes(activePatternId, currentInstrument.id, updatedNotes);

        // ✅ EVENT BUS: Notify audio engine immediately
        newNotes.forEach(note => {
            EventBus.emit('NOTE_ADDED', {
                patternId: activePatternId,
                instrumentId: currentInstrument.id,
                note
            });
        });
    }, [activePatternId, currentInstrument, updatePatternNotes]);

    // ✅ PUBLIC: Add notes with CommandStack (for undo/redo)
    const addNotesToPattern = useCallback((newNotes, skipUndo = false) => {
        if (!activePatternId || !currentInstrument) return;

        if (skipUndo) {
            // Direct add (for undo/redo)
            _addNotesToPattern(newNotes);
            return;
        }

        // ✅ COMMAND STACK: Create AddNoteCommand for each note
        const stack = commandStackRef.current;
        if (stack && newNotes.length > 0) {
            if (newNotes.length === 1) {
                // Single note - simple command
                const command = new AddNoteCommand(
                    newNotes[0],
                    (note) => _addNotesToPattern([note]),
                    (noteIds) => {
                        _deleteNotesFromPattern(noteIds);
                    }
                );
                stack.execute(command);
            } else {
                // Multiple notes - batch command
                const commands = newNotes.map(note =>
                    new AddNoteCommand(
                        note,
                        (note) => _addNotesToPattern([note]),
                        (noteIds) => {
                            _deleteNotesFromPattern(noteIds);
                        }
                    )
                );
                const batchCommand = new BatchCommand(commands, `Add ${newNotes.length} note(s)`);
                stack.execute(batchCommand);
            }
        } else {
            // Fallback if CommandStack not available
            _addNotesToPattern(newNotes);
        }
    }, [notes, activePatternId, currentInstrument, _addNotesToPattern]);

    // ✅ INTERNAL: Delete notes without command (reads fresh store state to avoid stale closures)
    const _deleteNotesFromPattern = useCallback((noteIds) => {
        if (!activePatternId || !currentInstrument) return;

        const freshNotes = useArrangementStore.getState().patterns[activePatternId]?.data?.[currentInstrument.id] || [];
        const notesToDelete = freshNotes.filter(n => noteIds.includes(n.id));
        const updatedNotes = freshNotes.filter(n => !noteIds.includes(n.id));
        updatePatternNotes(activePatternId, currentInstrument.id, updatedNotes);

        // ✅ EVENT BUS: Notify audio engine immediately
        notesToDelete.forEach(note => {
            EventBus.emit('NOTE_REMOVED', {
                patternId: activePatternId,
                instrumentId: currentInstrument.id,
                noteId: note.id,
                note
            });
        });
    }, [activePatternId, currentInstrument, updatePatternNotes]);

    // ✅ PUBLIC: Delete notes with CommandStack (for undo/redo)
    const deleteNotesFromPattern = useCallback((noteIds, skipUndo = false) => {
        if (!activePatternId || !currentInstrument) return;
        if (!noteIds || noteIds.length === 0) return;

        if (skipUndo) {
            // Direct delete (for undo/redo)
            _deleteNotesFromPattern(noteIds);
            return;
        }

        // ✅ COMMAND STACK: Create DeleteNotesCommand
        const stack = commandStackRef.current;
        const notesToDelete = notes.filter(n => noteIds.includes(n.id));

        if (stack && notesToDelete.length > 0) {
            const command = new DeleteNotesCommand(
                notesToDelete,
                (ids) => _deleteNotesFromPattern(ids),
                (notesArray) => _addNotesToPattern(notesArray)
            );
            stack.execute(command);
        } else {
            // Fallback if CommandStack not available
            _deleteNotesFromPattern(noteIds);
        }
    }, [notes, activePatternId, currentInstrument, _deleteNotesFromPattern, _addNotesToPattern]);



    // ===================================================================
    // HELPERS - Note queries
    // ===================================================================

    const findNoteAtPosition = useCallback((coords) => {
        const { keyHeight } = engine.dimensions || { keyHeight: 20 };

        // ✅ FIX: Calculate exact note boundaries matching renderer
        // Renderer: y = (127 - pitch) * keyHeight, height = keyHeight - 1
        // This means note is TOP-ALIGNED (not centered) at pitch
        // 
        // Pitch to Y conversion: pitch = 127 - y / keyHeight
        // Note at pitch 60, keyHeight 20:
        // - Top Y: (127 - 60) * 20 = 1340 → pitch = 60.0
        // - Bottom Y: 1340 + 19 = 1359 → pitch = 127 - 1359/20 = 59.05
        // - Range: [59.05, 60.0] (inclusive)
        //
        // Formula: bottomPitch = pitch - (keyHeight - 1) / keyHeight
        const pitchRange = 0.999; // Full row coverage matching Math.ceil(coords.pitch) with zero 1px dead seam between rows

        // ✅ WYSIWYG PRINCIPLE: Match noteRenderer's minimum rendered width (1 step)
        // so short/oval notes are clickable across their entire visible body
        const candidates = notes.filter(n => {
            const rawDisplayLength = n.visualLength !== undefined ? n.visualLength : n.length;
            const effectiveLength = Math.max(1, rawDisplayLength);
            const noteEndTime = n.startTime + effectiveLength;

            const timeMatch = coords.time >= n.startTime && coords.time <= noteEndTime;

            const notePitchMin = n.pitch - pitchRange;
            const notePitchMax = n.pitch;
            const pitchMatch = coords.pitch >= notePitchMin && coords.pitch <= notePitchMax;

            return timeMatch && pitchMatch;
        });

        // ✅ FIX: If multiple notes overlap, prefer:
        // 1. Selected notes (if any are selected)
        // 2. Notes with highest pitch (topmost)
        // 3. Notes with shortest length (most visible)
        if (candidates.length === 0) return null;
        if (candidates.length === 1) return candidates[0];

        // Check if any candidate is selected
        const selectedCandidates = candidates.filter(n => state.selection.has(n.id));
        if (selectedCandidates.length > 0) {
            // Prefer selected notes, then highest pitch
            return selectedCandidates.sort((a, b) => b.pitch - a.pitch)[0];
        }

        // Prefer highest pitch (topmost), then shortest note length
        return candidates.sort((a, b) => {
            if (Math.abs(b.pitch - a.pitch) > 0.1) {
                return b.pitch - a.pitch; // Higher pitch first
            }
            // If same pitch, prefer shorter length (more visible)
            return a.length - b.length;
        })[0];
    }, [notes, engine, state.selection]);

    const getResizeHandle = useCallback((coords, note) => {
        if (!note) return null;

        // ✅ OVAL & SHORT NOTES: Match rendered visual width (minimum 1 step)
        const rawDisplayLength = note.visualLength !== undefined ? note.visualLength : note.length;
        const effectiveLength = Math.max(1, rawDisplayLength);
        const noteEnd = note.startTime + effectiveLength;
        const stepWidth = engine?.dimensions?.stepWidth || 40;

        // Convert pixel tolerance into steps, but cap at 25% of note length on each side
        // so at least the middle 50% of even narrow drum notes is always grabbable!
        const pixelDerivedTolerance = RESIZE_HANDLE_PIXEL_TOLERANCE / Math.max(stepWidth, 4);
        const maxPerSide = effectiveLength * 0.25;
        const threshold = Math.min(maxPerSide, Math.min(0.35, Math.max(0.06, pixelDerivedTolerance)));

        // Only detect handles when cursor is actually inside (or on edge of) the note's time span
        if (coords.time < note.startTime - 0.02 || coords.time > noteEnd + 0.02) return null;

        if (coords.time - note.startTime <= threshold) return 'left';
        if (noteEnd - coords.time <= threshold) return 'right';
        return null;
    }, [engine]);

    // Parse numeric & triplet snap strings (e.g. "2.67T" -> 8/3, "1.33T" -> 4/3, "0.67T" -> 2/3)
    const numericSnapValue = useMemo(() => {
        if (typeof snapValue === 'number') return Number.isFinite(snapValue) ? snapValue : 0;
        if (typeof snapValue === 'string') {
            if (snapValue === '2.67T') return 8 / 3;
            if (snapValue === '1.33T') return 4 / 3;
            if (snapValue === '0.67T') return 2 / 3;
            const parsed = parseFloat(snapValue);
            return Number.isFinite(parsed) ? parsed : 0;
        }
        return 0;
    }, [snapValue]);

    const snapToGrid = useCallback((value, biasRatio = 0.8) => {
        if (numericSnapValue <= 0) return value;
        const clampedBias = Math.min(0.95, Math.max(0.05, biasRatio));
        const gridCenter = numericSnapValue * clampedBias;
        const gridPosition = (value % numericSnapValue + numericSnapValue) % numericSnapValue;

        if (gridPosition < gridCenter) {
            return Math.floor(value / numericSnapValue) * numericSnapValue;
        } else {
            return Math.ceil(value / numericSnapValue) * numericSnapValue;
        }
    }, [numericSnapValue]);

    // ===================================================================
    // SELECTION
    // ===================================================================

    const select = useCallback((noteIds, mode = 'replace') => {
        dispatch({
            type: Action.SELECT,
            payload: { noteIds: Array.isArray(noteIds) ? noteIds : [noteIds], mode }
        });
    }, []);

    const clearSelection = useCallback(() => {
        dispatch({ type: Action.CLEAR_SELECTION });
    }, []);

    // ===================================================================
    // DRAG & RESIZE - Must be defined before tool handlers
    // ===================================================================

    const startDrag = useCallback((noteIds, coords, isDuplicate, explicitNotes = []) => {
        const originals = new Map();
        noteIds.forEach(id => {
            // ✅ FIX: Check explicitNotes first (for newly created notes that aren't in store yet)
            let note = explicitNotes.find(n => n.id === id);

            // If not found in explicit notes, check store notes
            if (!note) {
                note = notes.find(n => n.id === id);
            }

            if (note) {
                originals.set(id, {
                    startTime: note.startTime,
                    pitch: note.pitch,
                    length: note.length,
                    visualLength: note.visualLength // ✅ FIX: Preserve visualLength for oval notes
                });
            }
        });

        if (isDuplicate) {
            // ✅ CRITICAL: Get fresh notes from store to avoid closure issues
            // The notes array in closure might be stale, so get current notes from store
            const getCurrentNotes = () => {
                if (!activePatternId || !currentInstrument) return notes;
                const currentPattern = useArrangementStore.getState().patterns[activePatternId];
                return currentPattern?.data?.[currentInstrument.id] || notes;
            };

            const currentNotes = getCurrentNotes();

            if (DEBUG) {
                console.log('🔄 [V3] Duplicate mode:', {
                    noteIdsCount: noteIds.length,
                    noteIds,
                    notesInStore: currentNotes.length,
                    notesInClosure: notes.length
                });
            }

            // Create duplicates with normalization
            const duplicates = noteIds.map(id => {
                // ✅ FIX: Use currentNotes from store instead of closure notes
                const note = currentNotes.find(n => n.id === id);
                if (!note) {
                    if (DEBUG) {
                        console.warn('⚠️ [V3] Note not found for duplicate:', id, {
                            availableIds: currentNotes.map(n => n.id).slice(0, 10)
                        });
                    }
                    return null;
                }

                // ✅ CRITICAL: Normalize note format (same as notes useMemo)
                let normalized = { ...note };

                // Convert `time` to `startTime`
                if (normalized.time !== undefined && normalized.startTime === undefined) {
                    normalized.startTime = normalized.time;
                }
                // Ensure both time and startTime exist
                if (normalized.startTime !== undefined && normalized.time === undefined) {
                    normalized.time = normalized.startTime;
                }

                // Convert `duration` to `length` if needed
                if (normalized.duration !== undefined && normalized.length === undefined) {
                    const durationMap = {
                        '1n': 4, '2n': 2, '4n': 1, '8n': 0.5, '16n': 0.25
                    };
                    normalized.length = durationMap[normalized.duration] || 1;
                }

                if (normalized.visualLength !== undefined) {
                    normalized.length = normalized.visualLength;
                    delete normalized.visualLength;
                }

                // Convert pitch string to MIDI number (e.g., 'C4' -> 60)
                if (typeof normalized.pitch === 'string') {
                    const noteMap = { 'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11 };
                    const match = normalized.pitch.match(/^([A-G])#?(\d+)$/);
                    if (match) {
                        const [, noteName, octave] = match;
                        const isSharp = normalized.pitch.includes('#');
                        normalized.pitch = (parseInt(octave) + 1) * 12 + noteMap[noteName] + (isSharp ? 1 : 0);
                    } else {
                        console.warn('⚠️ [V3] Could not parse pitch:', normalized.pitch);
                        normalized.pitch = 60; // Default to C4
                    }
                }

                // Create duplicate with new ID
                const duplicate = {
                    ...normalized,
                    id: `note_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
                };

                return duplicate;
            }).filter(Boolean);

            if (DEBUG) {
                console.log('✅ [V3] Created', duplicates.length, 'duplicates from', noteIds.length, 'noteIds');
                console.log('✅ [V3] Duplicate notes:', duplicates.map(d => ({ id: d.id, startTime: d.startTime, pitch: d.pitch })));
            }

            // ✅ CRITICAL: Add duplicates directly to pattern store
            // Don't use addNotesToPattern here because it creates individual commands
            // We'll add them directly and handle undo/redo in finalizeDrag
            _addNotesToPattern(duplicates);

            // ✅ CRITICAL: Get fresh notes from store to get the actual IDs after addition
            // Sometimes the IDs might be modified during addition
            const getFreshNotes = () => {
                if (!activePatternId || !currentInstrument) return [];
                const currentPattern = useArrangementStore.getState().patterns[activePatternId];
                return currentPattern?.data?.[currentInstrument.id] || [];
            };

            // Wait a tick for store to update, then get fresh note IDs
            // Use the duplicate IDs we created, but verify they exist in store
            const freshNotes = getFreshNotes();
            const duplicateIds = duplicates.map(d => d.id);

            // Verify all duplicates are in store
            const verifiedIds = duplicateIds.filter(id => freshNotes.some(n => n.id === id));

            if (DEBUG) {
                console.log('✅ [V3] Duplicates added:', {
                    expectedCount: duplicates.length,
                    duplicateIds,
                    verifiedCount: verifiedIds.length,
                    verifiedIds,
                    freshNotesCount: freshNotes.length
                });
            }

            // Update noteIds to verified duplicates for drag operation
            noteIds = verifiedIds.length > 0 ? verifiedIds : duplicateIds;

            if (DEBUG) {
                console.log('✅ [V3] Final noteIds for drag:', noteIds);
            }

            // Update originals - ✅ CRITICAL: Ensure all required properties are set
            originals.clear();
            duplicates.forEach(d => {
                // ✅ FIX: Validate and ensure startTime is a valid number
                if (d.startTime === undefined || d.startTime === null || isNaN(d.startTime)) {
                    console.error('❌ [V3] Duplicate note has invalid startTime:', d);
                    // Try to get from time property or use 0 as fallback
                    d.startTime = d.time !== undefined ? d.time : 0;
                }

                // ✅ FIX: Ensure pitch is a valid number
                if (d.pitch === undefined || d.pitch === null || isNaN(d.pitch)) {
                    console.error('❌ [V3] Duplicate note has invalid pitch:', d);
                    d.pitch = 60; // Default to C4
                }

                // ✅ FIX: Ensure length is a valid number
                if (d.length === undefined || d.length === null || isNaN(d.length)) {
                    console.error('❌ [V3] Duplicate note has invalid length:', d);
                    d.length = 1; // Default to 1 step
                }

                originals.set(d.id, {
                    startTime: d.startTime,
                    pitch: d.pitch,
                    length: d.length,
                    visualLength: d.visualLength // ✅ FIX: Preserve visualLength for oval notes
                });
            });

            // Select duplicates
            select(noteIds, 'replace');
        }

        dispatch({
            type: Action.START_DRAG,
            payload: { noteIds, start: coords, originals, isDuplicate }
        });

        if (DEBUG) {
            console.log('🎯 [V3] Drag started:', noteIds.length, 'notes');
        }
    }, [notes, addNotesToPattern, select, activePatternId, currentInstrument]);

    const startResize = useCallback((note, handle, coords) => {
        const noteIds = state.selection.has(note.id)
            ? Array.from(state.selection)
            : [note.id];

        const originals = new Map();
        noteIds.forEach(id => {
            const n = notes.find(n => n.id === id);
            if (n) {
                originals.set(id, {
                    startTime: n.startTime,
                    length: n.length,
                    visualLength: n.visualLength // ✅ FIX: Preserve visualLength for oval notes
                });
            }
        });

        dispatch({
            type: Action.START_RESIZE,
            payload: { noteIds, handle, start: coords, originals }
        });
    }, [state.selection, notes]);

    // ===================================================================
    // TOOL HANDLERS
    // ===================================================================

    const handleSelectTool = useCallback((e, coords, note) => {
        if (DEBUG) {
            console.log('🔍 [V3] Select tool:', {
                hasNote: !!note,
                altKey: e.altKey,
                coords
            });
        }

        if (!note) {
            // Empty area - start area selection
            const type = e.altKey ? 'lasso' : 'rect';

            if (DEBUG) {
                console.log('📦 [V3] Starting area selection:', type);
            }

            dispatch({
                type: Action.START_AREA,
                payload: { type, start: coords }
            });
            return;
        }

        // ✅ FL STUDIO INTENT: Clicking any note adopts its length & velocity for future painted notes
        rememberNoteIntent({
            length: note.visualLength !== undefined ? note.visualLength : note.length,
            velocity: note.velocity ?? 100
        });

        const isCtrl = e.ctrlKey || e.metaKey;
        const isShift = e.shiftKey;

        // ✅ FIX: Check for resize handle FIRST - if handle detected, always start resize
        // This works for both selected and unselected notes
        // If cursor is on resize handle, user clearly wants to resize, not move
        const handle = getResizeHandle(coords, note);
        if (handle) {
            // ✅ FIX: If note is not selected, select it first (for multi-resize if needed)
            if (!state.selection.has(note.id)) {
                select(note.id, 'replace');
            }
            startResize(note, handle, coords);
            return;
        }

        // Selection logic (only if not on resize handle)
        if (isCtrl) {
            // Toggle selection
            select(note.id, 'toggle');
            return; // Don't start drag on toggle
        }

        // Determine working notes
        let workingIds;
        if (isShift) {
            // ✅ FIX: Shift+drag = duplicate mode
            // CRITICAL: Shift basılıyken seçimi DEĞİŞTİRME, mevcut seçimi koru
            // Always duplicate ALL selected notes if any exist, otherwise duplicate clicked note
            const currentSelection = Array.from(state.selection);

            if (DEBUG) {
                console.log('🔍 [V3] Shift+drag:', {
                    selectionSize: state.selection.size,
                    currentSelection,
                    clickedNoteId: note.id,
                    isInSelection: state.selection.has(note.id)
                });
            }

            if (state.selection.size > 0) {
                // ✅ CRITICAL FIX: Shift basılıyken tıklama yapıldığında seçimi değiştirme
                // Tüm seçili notaları duplicate et (tıklanan nota seçili olsun ya da olmasın)
                workingIds = currentSelection;

                if (DEBUG) {
                    console.log('✅ [V3] Shift+drag: Duplicating all', workingIds.length, 'selected notes');
                }
            } else {
                // No selection, duplicate only clicked note
                select(note.id, 'replace');
                workingIds = [note.id];

                if (DEBUG) {
                    console.log('✅ [V3] Shift+drag: No selection, duplicating only clicked note');
                }
            }
        } else {
            // Normal drag: only move clicked note or selected notes
            if (state.selection.has(note.id)) {
                // Clicking selected note - keep selection
                workingIds = Array.from(state.selection);
            } else {
                // Clicking unselected note - replace selection
                select(note.id, 'replace');
                workingIds = [note.id];
            }
        }

        // Start drag (isShift determines if it's duplicate mode)
        if (DEBUG && isShift) {
            console.log('🚀 [V3] Starting shift+drag with', workingIds.length, 'notes:', workingIds);
        }
        startDrag(workingIds, coords, isShift);

    }, [state.selection, getResizeHandle, select, startResize, startDrag, rememberNoteIntent]);

    const handlePaintTool = useCallback((e, coords, note) => {
        const isCtrl = Boolean(e?.ctrlKey || e?.metaKey);
        const isShift = Boolean(e?.shiftKey);
        const isAlt = Boolean(e?.altKey);

        // ✅ SMART PAINT MODE (FL Studio style):
        // Clicking an existing note selects/adopts/moves/resizes it WITHOUT forcing a tool switch!
        if (note) {
            const noteLen = note.visualLength !== undefined ? note.visualLength : note.length;
            const noteVel = note.velocity ?? 100;

            // Adopt this note's length & velocity for subsequent painted notes
            rememberNoteIntent({ length: noteLen, velocity: noteVel });

            // 1. Edge resize handle takes highest priority
            const handle = getResizeHandle(coords, note);
            if (handle) {
                if (!state.selection.has(note.id)) {
                    select(note.id, 'replace');
                }
                startResize(note, handle, coords);
                return;
            }

            // 2. Ctrl/Cmd + Click: Multi-select toggle right inside Paint mode
            if (isCtrl) {
                select(note.id, 'toggle');
                return;
            }

            // 3. Audition clicked note
            if (!isShift && !isAlt) {
                getPreviewManager()?.previewNote?.(note.pitch, noteVel, 0.25);
            }

            // 4. Select & start drag (simple click selects + adopts; click-drag moves; Shift+drag duplicates)
            let workingIds;
            if (isShift) {
                if (state.selection.size > 0) {
                    workingIds = Array.from(state.selection);
                } else {
                    select(note.id, 'replace');
                    workingIds = [note.id];
                }
            } else if (state.selection.has(note.id)) {
                workingIds = Array.from(state.selection);
            } else {
                select(note.id, 'replace');
                workingIds = [note.id];
            }

            startDrag(workingIds, coords, isShift);
            return;
        }

        // ✅ FL STUDIO MARQUEE IN PAINT MODE: Ctrl/Cmd + Drag on empty area starts area selection!
        if (isCtrl && state.mode !== Mode.PAINT) {
            const type = isAlt ? 'lasso' : 'rect';
            dispatch({
                type: Action.START_AREA,
                payload: { type, start: coords }
            });
            return;
        }

        // Snap coordinates FIRST, then check if snapped position is empty
        const snappedTime = snapToGrid(coords.time);

        // Rows are top-aligned: row P spans coords.pitch in (P - 1, P], so ceil maps any click inside row P to P
        let finalPitch = Math.ceil(coords.pitch);

        // Clamp to valid MIDI range
        finalPitch = Math.max(0, Math.min(127, finalPitch));

        const finalTime = snappedTime;
        // ✅ INTENT MEMORY: Match last resized/clicked note length, falling back to active snap grid
        const fallbackGridLen = numericSnapValue > 0 ? numericSnapValue : 1;
        const lengthInSteps = lastNoteLengthRef.current ?? fallbackGridLen;
        const noteVelocity = lastNoteVelocityRef.current ?? 100;

        const existingNote = notes.find(n => {
            const displayLength = n.visualLength !== undefined ? n.visualLength : n.length;
            const noteEndTime = n.startTime + displayLength;
            const timeOverlap = finalTime >= n.startTime && finalTime < noteEndTime;
            const pitchOverlap = finalPitch === n.pitch;
            return timeOverlap && pitchOverlap;
        });

        if (existingNote) {
            return;
        }

        const newNote = {
            id: `note_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            startTime: finalTime,
            pitch: finalPitch,
            length: lengthInSteps,
            visualLength: lengthInSteps,
            time: finalTime,
            duration: stepsToDurationString(lengthInSteps),
            velocity: noteVelocity,
            muted: false
        };

        addNotesToPattern([newNote]);

        // Select the freshly painted note on click so velocity/properties/delete work right away
        if (state.mode !== Mode.PAINT) {
            select(newNote.id, 'replace');
        }

        // Start continuous brush PAINT mode
        dispatch({ type: Action.START_PAINT });

        // Audition at the remembered velocity
        getPreviewManager()?.previewNote?.(newNote.pitch, noteVelocity, 0.2);

    }, [state.selection, state.mode, getResizeHandle, select, startResize, startDrag, rememberNoteIntent, snapToGrid, numericSnapValue, addNotesToPattern, notes, getPreviewManager, dispatch]);

    const handleEraserTool = useCallback((e, coords, note) => {
        if (note) {
            deleteNotesFromPattern([note.id]);
        }
        // Enable continuous sweep-erase while dragging with the Eraser tool (exits cleanly on mouseup)
        dispatch({ type: Action.START_ERASE });
    }, [deleteNotesFromPattern, dispatch]);

    const handleChopperTool = useCallback((e, coords, note) => {
        // Find notes to slice
        // If clicking a specific note, slice it
        // If clicking empty space, maybe slice all selected notes at that time
        let notesToSlice = [];
        if (note) {
            notesToSlice = [note];
        } else if (state.selection.size > 0) {
            notesToSlice = notes.filter(n => state.selection.has(n.id));
        }

        if (notesToSlice.length === 0) return;

        // Snap slicing time
        const sliceTime = snapToGrid(coords.time);

        const newNotesToAdd = [];
        const notesToRemove = [];

        notesToSlice.forEach(n => {
            const noteEndTime = n.startTime + n.length;

            // Only slice if sliceTime is strictly within the note
            if (sliceTime > n.startTime && sliceTime < noteEndTime) {
                notesToRemove.push(n.id);

                // Note 1: start to sliceTime
                const note1 = {
                    ...n,
                    id: `note_${Date.now()}_1_${Math.random().toString(36).substr(2, 9)}`,
                    length: sliceTime - n.startTime,
                    visualLength: n.visualLength !== undefined ? Math.min(n.visualLength, sliceTime - n.startTime) : undefined
                };

                // Note 2: sliceTime to end
                const note2 = {
                    ...n,
                    id: `note_${Date.now()}_2_${Math.random().toString(36).substr(2, 9)}`,
                    startTime: sliceTime,
                    time: sliceTime,
                    length: noteEndTime - sliceTime,
                    visualLength: n.visualLength !== undefined ? Math.max(0, n.visualLength - (sliceTime - n.startTime)) : undefined
                };

                newNotesToAdd.push(note1, note2);
            }
        });

        if (newNotesToAdd.length > 0) {
            // Only restore notes that were actually removed (intersected sliceTime)
            const actuallySlicedNotes = notesToSlice.filter(n => notesToRemove.includes(n.id));
            const stack = commandStackRef.current;
            if (stack && activePatternId && currentInstrument) {
                const batchCommand = new BatchCommand([
                    {
                        execute: () => _deleteNotesFromPattern(notesToRemove),
                        undo: () => _addNotesToPattern(actuallySlicedNotes),
                        getDescription: () => `Slice ${actuallySlicedNotes.length} note(s)`
                    },
                    {
                        execute: () => _addNotesToPattern(newNotesToAdd),
                        undo: () => _deleteNotesFromPattern(newNotesToAdd.map(n => n.id)),
                        getDescription: () => `Add ${newNotesToAdd.length} sliced note(s)`
                    }
                ], `Slice ${actuallySlicedNotes.length} note(s)`);
                stack.execute(batchCommand);
            } else {
                deleteNotesFromPattern(notesToRemove);
                addNotesToPattern(newNotesToAdd);
            }
        }
    }, [state.selection, notes, snapToGrid, activePatternId, currentInstrument, deleteNotesFromPattern, addNotesToPattern, commandStackRef, _deleteNotesFromPattern, _addNotesToPattern]);

    // ===================================================================
    // MOUSE DOWN - Main entry point for mouse interactions
    // ===================================================================

    const handleMouseDown = useCallback((e) => {

        // ✅ RECORDING: Disable note editing during recording
        if (isRecording) {
            console.log('⚠️ Cannot edit notes while recording');
            return;
        }

        const coords = getCoordinatesFromEvent(e);
        const foundNote = findNoteAtPosition(coords);
        const isRulerClick = coords.y < RULER_HEIGHT;

        if (isRulerClick) {
            const snappedTime = Math.max(0, snapToGrid(coords.time));
            // Seek playhead when clicking Piano Roll ruler
            import('@/store/usePlaybackStore').then(({ usePlaybackStore }) => {
                usePlaybackStore.getState().jumpToStep?.(snappedTime);
            }).catch(() => {});
            dispatch({ type: Action.START_TIME_SELECT, payload: { start: snappedTime } });
            return;
        }

        const isRightClick = e.button === 2;

        if (DEBUG) {
            console.log('🎯 [V3] Mouse down:', {
                activeTool,
                foundNote: foundNote ? foundNote.id : null,
                coords: { time: coords.time.toFixed(2), pitch: Math.round(coords.pitch) },
                button: e.button
            });
        }

        // ✅ RIGHT CLICK DELETION (FL Studio style)
        if (isRightClick) {
            if (foundNote) {
                // Single right click on note: Delete instantly
                deleteNotesFromPattern([foundNote.id]);
            }
            // Start brush erase mode whether we clicked a note or not
            dispatch({ type: Action.START_ERASE });
            return;
        }

        // Tool-specific behavior (for Left Click)
        if (activeTool === TOOL_TYPES.SELECT) {
            if (foundNote && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
                // ✅ PREVIEW: Play note when clicking/selecting with short duration (300ms)
                getPreviewManager()?.previewNote?.(foundNote.pitch, foundNote.velocity || 100, 0.3);
            }
            handleSelectTool(e, coords, foundNote);
        } else if (activeTool === TOOL_TYPES.PAINT_BRUSH) {
            handlePaintTool(e, coords, foundNote);
        } else if (activeTool === TOOL_TYPES.ERASER) {
            handleEraserTool(e, coords, foundNote);
        } else if (activeTool === TOOL_TYPES.CHOPPER) {
            handleChopperTool(e, coords, foundNote);
        }
    }, [activeTool, keyboardPianoMode, getCoordinatesFromEvent, findNoteAtPosition, handleSelectTool, handlePaintTool, handleEraserTool, handleChopperTool, deleteNotesFromPattern, isRecording, dispatch, getPreviewManager]);

    // ===================================================================
    // FINALIZE & CURSOR - Must be defined before mouse handlers
    // ===================================================================

    const finalizeDrag = useCallback(() => {
        if (!state.drag || !state.drag.delta) return;

        const { noteIds, originals, delta, isDuplicate } = state.drag;

        // Check if moved — if Shift+Click duplicate didn't move, clean up the in-place duplicate clones!
        if (Math.abs(delta.time) < 0.001 && delta.pitch === 0) {
            if (isDuplicate && noteIds?.length > 0) {
                _deleteNotesFromPattern(noteIds);
            }
            dispatch({ type: Action.END_DRAG });
            return;
        }

        // ✅ CONSTRAINT SYSTEM: If any note hits a boundary, all notes stop together
        // This preserves relative positioning and prevents notes from separating

        // 1. Find the most restrictive constraint for all notes
        let constrainedDeltaTime = delta.time;
        let constrainedDeltaPitch = delta.pitch;

        noteIds.forEach(id => {
            const orig = originals.get(id);
            if (!orig) return;

            // Time constraint (can't go below 0)
            const minTimeAllowed = -orig.startTime;
            if (delta.time < minTimeAllowed) {
                constrainedDeltaTime = Math.max(constrainedDeltaTime, minTimeAllowed);
            }

            // Pitch constraint (0-127 range)
            const newPitch = orig.pitch + delta.pitch;
            if (newPitch < 0) {
                // How much can we move down before hitting 0?
                const maxDownMovement = -orig.pitch;
                constrainedDeltaPitch = Math.max(constrainedDeltaPitch, maxDownMovement);
            } else if (newPitch > 127) {
                // How much can we move up before hitting 127?
                const maxUpMovement = 127 - orig.pitch;
                constrainedDeltaPitch = Math.min(constrainedDeltaPitch, maxUpMovement);
            }
        });

        // 2. Apply constrained delta to fresh store notes (symmetric 0.5 nearest-grid snap matching live drag preview)
        const freshStoreNotes = (activePatternId && currentInstrument)
            ? (useArrangementStore.getState().patterns[activePatternId]?.data?.[currentInstrument.id] || notes)
            : notes;

        const updated = freshStoreNotes.map(note => {
            if (!noteIds.includes(note.id)) return note;

            const orig = originals.get(note.id);
            if (!orig) return note;

            let newTime = orig.startTime + constrainedDeltaTime;
            let newPitch = orig.pitch + constrainedDeltaPitch;

            // Symmetric nearest-grid snap (0.5) — identical to live drag preview (zero jump on drop!)
            newTime = numericSnapValue > 0
                ? snapToGrid(Math.max(0, newTime), 0.5)
                : Math.max(0, newTime);

            // Round pitch (should already be in range due to constraints)
            newPitch = Math.max(0, Math.min(127, Math.round(newPitch)));

            return { ...note, startTime: newTime, time: newTime, pitch: newPitch };
        });

        if (activePatternId && currentInstrument) {
            // ✅ COMMAND STACK: Create MoveNotesCommand
            const stack = commandStackRef.current;
            if (stack) {
                // Build original and new states maps
                const originalStates = new Map();
                const newStates = new Map();

                noteIds.forEach(id => {
                    const orig = originals.get(id);
                    const updatedNote = updated.find(n => n.id === id);
                    if (orig && updatedNote) {
                        originalStates.set(id, { startTime: orig.startTime, pitch: orig.pitch });
                        newStates.set(id, { startTime: updatedNote.startTime, pitch: updatedNote.pitch });
                    }
                });

                const updatePatternStoreFn = (statesMap) => {
                    const latestNotes = useArrangementStore.getState().patterns[activePatternId]?.data?.[currentInstrument.id] || notes;
                    const finalNotes = latestNotes.map(note => {
                        if (noteIds.includes(note.id)) {
                            const state = statesMap.get(note.id);
                            if (state) {
                                const updatedNote = {
                                    ...note,
                                    startTime: state.startTime,
                                    time: state.startTime,
                                    pitch: state.pitch
                                };
                                return updatedNote;
                            }
                        }
                        return note;
                    });
                    updatePatternNotes(activePatternId, currentInstrument.id, finalNotes);

                    // EventBus notifications
                    finalNotes.forEach(note => {
                        if (noteIds.includes(note.id)) {
                            // ✅ FIX: Get old note from originals map for stopping currently playing notes
                            const oldNote = originals.get(note.id);
                            EventBus.emit('NOTE_MODIFIED', {
                                patternId: activePatternId,
                                instrumentId: currentInstrument.id,
                                note,
                                oldNote: oldNote || note // ✅ FIX: Include old note for stopping currently playing notes
                            });
                        }
                    });
                };

                const command = new MoveNotesCommand(
                    noteIds,
                    originalStates,
                    newStates,
                    updatePatternStoreFn
                );
                stack.execute(command);
            } else {
                // Fallback if CommandStack not available
                // ✅ FIX: Ensure time property is set for channel rack
                const notesWithTime = updated.map(note => {
                    if (noteIds.includes(note.id) && (note.time === undefined || note.time !== note.startTime)) {
                        return { ...note, time: note.startTime };
                    }
                    return note;
                });
                updatePatternNotes(activePatternId, currentInstrument.id, notesWithTime);

                // ✅ EVENT BUS: Notify audio engine of modifications
                notesWithTime.forEach(note => {
                    if (noteIds.includes(note.id)) {
                        EventBus.emit('NOTE_MODIFIED', {
                            patternId: activePatternId,
                            instrumentId: currentInstrument.id,
                            note
                        });
                    }
                });
            }
        }

        if (DEBUG) {
            console.log('✅ [V3] Moved', noteIds.length, 'notes by', {
                original: delta,
                constrained: { time: constrainedDeltaTime, pitch: constrainedDeltaPitch }
            });
        }

        // ✅ PREVIEW: Play the first moved note to confirm new pitch (null-safe)
        if (updated.length > 0) {
            const primaryNote = updated.find(n => noteIds.includes(n.id));
            if (primaryNote) {
                getPreviewManager()?.previewNote?.(primaryNote.pitch, primaryNote.velocity || 100, 0.2);
            }
        }

        dispatch({ type: Action.END_DRAG });
    }, [state.drag, notes, snapToGrid, activePatternId, currentInstrument, updatePatternNotes, commandStackRef, dispatch, getPreviewManager, _deleteNotesFromPattern]);

    const finalizeResize = useCallback(() => {
        if (!state.resize) return;

        const { noteIds, handle, originals, delta } = state.resize;

        // ✅ FIX: Ensure delta is a valid number (default to 0 if undefined/null)
        const safeDelta = (typeof delta === 'number' && !isNaN(delta)) ? delta : 0;

        // ✅ CONSTRAINT SYSTEM: If any note hits a boundary, all notes stop together
        let constrainedDelta = safeDelta;

        if (handle === 'left') {
            // Left handle: can't move start time below 0
            noteIds.forEach(id => {
                const orig = originals.get(id);
                if (!orig) return;

                const minTimeAllowed = -orig.startTime;
                if (safeDelta < minTimeAllowed) {
                    constrainedDelta = Math.max(constrainedDelta, minTimeAllowed);
                }
            });
        }
        // Right handle: no constraint needed (can grow infinitely)

        // ✅ FIX: Get fresh notes from store to avoid closure issues
        const getCurrentNotes = () => {
            if (!activePatternId || !currentInstrument) return notes;
            const currentPattern = useArrangementStore.getState().patterns[activePatternId];
            return currentPattern?.data?.[currentInstrument.id] || notes;
        };

        const currentNotes = getCurrentNotes();
        const updated = currentNotes.map(note => {
            if (!noteIds.includes(note.id)) return note;

            const orig = originals.get(note.id);
            if (!orig) {
                console.warn(`⚠️ Resize: Original note not found in originals map: ${note.id}`, {
                    noteId: note.id,
                    noteIds: Array.from(noteIds),
                    originalsKeys: Array.from(originals.keys())
                });
                return note; // Return unchanged note if original not found
            }

            let newTime = orig.startTime;
            let newVisualLength = orig.visualLength !== undefined ? orig.visualLength : orig.length;
            let newLength = orig.length;

            // ✅ Detect oval note: visualLength < length means it's an oval note
            const isOvalNote = orig.visualLength !== undefined && orig.visualLength < orig.length;

            // ✅ Minimum length: Use numeric snap value as minimum (or 0.25 if no snap)
            const minLength = numericSnapValue > 0 ? numericSnapValue : 0.25;

            // ✅ FIX: Use visualLength for resize calculations (oval notes support)
            const resizableLength = orig.visualLength !== undefined ? orig.visualLength : orig.length;

            // ✅ FIX: For notes smaller than grid, preserve relative position instead of aggressive snapping
            const isNoteSmallerThanGrid = numericSnapValue > 0 && resizableLength < numericSnapValue;

            if (handle === 'left') {
                const originalEndTime = orig.startTime + resizableLength;
                const maxStartTime = Math.max(0, originalEndTime - minLength);
                let newStartTime = Math.max(0, Math.min(maxStartTime, orig.startTime + constrainedDelta));

                if (isNoteSmallerThanGrid) {
                    const snapThreshold = numericSnapValue * 0.1;
                    const gridPosition = (newStartTime % numericSnapValue + numericSnapValue) % numericSnapValue;
                    const distanceToPrevGrid = gridPosition;
                    const distanceToNextGrid = numericSnapValue - gridPosition;

                    if (distanceToPrevGrid < snapThreshold) {
                        newTime = Math.floor(newStartTime / numericSnapValue) * numericSnapValue;
                    } else if (distanceToNextGrid < snapThreshold) {
                        newTime = Math.ceil(newStartTime / numericSnapValue) * numericSnapValue;
                    } else {
                        newTime = newStartTime;
                    }
                } else {
                    newTime = snapToGrid(newStartTime, 0.5);
                }

                // Clamp snapped start time so left edge never teleports past the right edge!
                newTime = Math.max(0, Math.min(maxStartTime, newTime));

                // Calculate new visual length based on clamped start time
                let calculatedLength = Math.max(minLength, originalEndTime - newTime);

                if (isNoteSmallerThanGrid) {
                    newVisualLength = calculatedLength;
                } else {
                    newVisualLength = numericSnapValue > 0
                        ? Math.max(minLength, snapToGrid(calculatedLength, 0.5))
                        : calculatedLength;
                }
            } else {
                // ✅ Right handle: Snap end time, then calculate new length
                const originalEndTime = orig.startTime + resizableLength;
                let newEndTime = originalEndTime + constrainedDelta;

                // ✅ FIX: For notes smaller than grid, only snap if very close to grid line (use numericSnapValue!)
                let snappedEndTime;
                if (isNoteSmallerThanGrid) {
                    const snapThreshold = numericSnapValue * 0.1;
                    const gridPosition = (newEndTime % numericSnapValue + numericSnapValue) % numericSnapValue;
                    const distanceToPrevGrid = gridPosition;
                    const distanceToNextGrid = numericSnapValue - gridPosition;

                    if (distanceToPrevGrid < snapThreshold) {
                        snappedEndTime = Math.floor(newEndTime / numericSnapValue) * numericSnapValue;
                    } else if (distanceToNextGrid < snapThreshold) {
                        snappedEndTime = Math.ceil(newEndTime / numericSnapValue) * numericSnapValue;
                    } else {
                        snappedEndTime = newEndTime;
                    }
                } else {
                    snappedEndTime = numericSnapValue > 0
                        ? snapToGrid(Math.max(0, newEndTime), 0.5)
                        : Math.max(0, newEndTime);
                }

                // Calculate new visual length from snapped end time
                newVisualLength = Math.max(minLength, snappedEndTime - orig.startTime);
            }

            // ✅ RESIZE BEHAVIOR: When user manually resizes a note, it should no longer be oval
            // The resize action means "I want to control the exact duration"
            // So we sync length with visualLength, making it a normal (non-oval) note

            // ✅ FIX: Validate calculated values to prevent NaN
            const finalStartTime = (typeof newTime === 'number' && !isNaN(newTime) && isFinite(newTime))
                ? Math.max(0, newTime)
                : orig.startTime;
            const finalVisualLength = (typeof newVisualLength === 'number' && !isNaN(newVisualLength) && isFinite(newVisualLength) && newVisualLength > 0)
                ? newVisualLength
                : (orig.visualLength !== undefined ? orig.visualLength : orig.length);

            return {
                ...note,
                startTime: finalStartTime,
                visualLength: finalVisualLength,
                length: finalVisualLength // ✅ Sync length with visualLength (exit oval mode)
            };
        });

        if (activePatternId && currentInstrument) {
            // ✅ COMMAND STACK: Create UpdateNoteCommand for each resized note
            const stack = commandStackRef.current;
            if (stack && noteIds.length > 0) {
                if (noteIds.length === 1) {
                    // Single note - simple command
                    const noteId = noteIds[0];
                    const orig = originals.get(noteId);
                    const updatedNote = updated.find(n => n.id === noteId);
                    if (orig && updatedNote) {
                        const oldState = {
                            startTime: orig.startTime,
                            length: orig.length,
                            visualLength: orig.visualLength // ✅ FIX: Preserve visualLength for oval notes
                        };
                        const newState = {
                            startTime: updatedNote.startTime,
                            length: updatedNote.length,
                            visualLength: updatedNote.visualLength // ✅ FIX: Preserve visualLength for oval notes
                        };

                        const updateNoteFn = (id, state) => {
                            // ✅ FIX: Get fresh notes from store to avoid closure issues
                            const freshNotes = getCurrentNotes();
                            const finalNotes = freshNotes.map(n => {
                                if (n.id === id) {
                                    const updated = { ...n, ...state };
                                    // ✅ FIX: Ensure time property is set for channel rack
                                    if (updated.time === undefined || updated.time !== updated.startTime) {
                                        updated.time = updated.startTime;
                                    }
                                    return updated;
                                }
                                return n;
                            });
                            updatePatternNotes(activePatternId, currentInstrument.id, finalNotes);

                            // EventBus notification
                            const modifiedNote = finalNotes.find(n => n.id === id);
                            if (modifiedNote) {
                                EventBus.emit('NOTE_MODIFIED', {
                                    patternId: activePatternId,
                                    instrumentId: currentInstrument.id,
                                    note: modifiedNote,
                                    oldNote: orig // ✅ FIX: Include old note for stopping currently playing notes
                                });
                            }
                        };

                        const command = new UpdateNoteCommand(noteId, oldState, newState, updateNoteFn);
                        stack.execute(command);
                    }
                } else {
                    // Multiple notes - batch command
                    // ✅ FIX: Create a shared update function that updates all notes at once
                    // This prevents each command from overwriting previous updates
                    const allOldStates = new Map();
                    const allNewStates = new Map();

                    noteIds.forEach(noteId => {
                        const orig = originals.get(noteId);
                        const updatedNote = updated.find(n => n.id === noteId);
                        if (orig && updatedNote) {
                            allOldStates.set(noteId, {
                                startTime: orig.startTime,
                                length: orig.length,
                                visualLength: orig.visualLength // ✅ FIX: Preserve visualLength for oval notes
                            });
                            allNewStates.set(noteId, {
                                startTime: updatedNote.startTime,
                                length: updatedNote.length,
                                visualLength: updatedNote.visualLength // ✅ FIX: Preserve visualLength for oval notes
                            });
                        }
                    });

                    // ✅ FIX: Single update function that updates all notes at once
                    // This function will be called once for the entire batch
                    // ✅ FIX: Get fresh notes from store each time to avoid closure issues
                    const updateAllNotesFn = (statesToApply) => {
                        // ✅ FIX: Get fresh notes from store each time (not from closure)
                        const freshNotes = getCurrentNotes();

                        // Apply all updates at once
                        const finalNotes = freshNotes.map(n => {
                            const state = statesToApply.get(n.id);
                            if (state) {
                                const updated = { ...n, ...state };
                                // ✅ FIX: Ensure time property is set for channel rack
                                if (updated.time === undefined || updated.time !== updated.startTime) {
                                    updated.time = updated.startTime;
                                }
                                return updated;
                            }
                            return n;
                        });

                        // ✅ FIX: Ensure all notes are preserved (not just updated ones)
                        // This prevents notes from disappearing if they're not in statesToApply
                        const finalNotesMap = new Map(finalNotes.map(n => [n.id, n]));
                        freshNotes.forEach(note => {
                            if (!finalNotesMap.has(note.id)) {
                                finalNotesMap.set(note.id, note);
                            }
                        });
                        const allNotes = Array.from(finalNotesMap.values());

                        // Update pattern notes with all changes at once
                        updatePatternNotes(activePatternId, currentInstrument.id, allNotes);

                        // ✅ EVENT BUS: Notify audio engine of all modifications
                        finalNotes.forEach(note => {
                            if (noteIds.includes(note.id)) {
                                EventBus.emit('NOTE_MODIFIED', {
                                    patternId: activePatternId,
                                    instrumentId: currentInstrument.id,
                                    note
                                });
                            }
                        });
                    };

                    // Create commands with shared update function
                    const commands = Array.from(allOldStates.keys()).map(noteId => {
                        const oldState = allOldStates.get(noteId);
                        const newState = allNewStates.get(noteId);

                        // Each command stores its state, but uses shared update function
                        const updateNoteFn = (id, state) => {
                            // Create a map with all states for this operation
                            const statesMap = new Map();

                            // Determine which states to apply based on the state passed
                            // If state matches newState structure, we're executing
                            // If state matches oldState structure, we're undoing
                            const isNewState = state.startTime === newState.startTime &&
                                state.length === newState.length &&
                                state.visualLength === newState.visualLength;

                            if (isNewState) {
                                // Execute: apply all new states
                                allNewStates.forEach((s, nid) => statesMap.set(nid, s));
                            } else {
                                // Undo: apply all old states
                                allOldStates.forEach((s, nid) => statesMap.set(nid, s));
                            }

                            // Update all notes at once
                            updateAllNotesFn(statesMap);
                        };

                        return new UpdateNoteCommand(noteId, oldState, newState, updateNoteFn);
                    }).filter(Boolean);

                    if (commands.length > 0) {
                        // ✅ FIX: Create custom batch command that updates all notes at once
                        const batchCommand = new BatchCommand(commands, `Resize ${commands.length} note(s)`);

                        // Override execute to call updateAllNotesFn once with all new states
                        batchCommand.execute = function () {
                            // Update all notes at once with new states
                            updateAllNotesFn(allNewStates);
                            // Mark commands as executed for undo/redo tracking
                            this.commands.forEach(cmd => {
                                if (cmd.executed !== undefined) {
                                    cmd.executed = true;
                                }
                            });
                        };

                        // Override undo to call updateAllNotesFn once with all old states
                        batchCommand.undo = function () {
                            // Update all notes at once with old states
                            updateAllNotesFn(allOldStates);
                            // Mark commands as not executed
                            this.commands.forEach(cmd => {
                                if (cmd.executed !== undefined) {
                                    cmd.executed = false;
                                }
                            });
                        };

                        stack.execute(batchCommand);
                    }
                }
            } else {
                // Fallback if CommandStack not available
                updatePatternNotes(activePatternId, currentInstrument.id, updated);

                // ✅ EVENT BUS: Notify audio engine of modifications
                updated.forEach(note => {
                    if (noteIds.includes(note.id)) {
                        EventBus.emit('NOTE_MODIFIED', {
                            patternId: activePatternId,
                            instrumentId: currentInstrument.id,
                            note
                        });
                    }
                });
            }

            // ✅ FL STUDIO INTENT: Remember the resized note's new length for future painted notes!
            if (updated.length > 0) {
                const primaryNote = updated.find(n => noteIds.includes(n.id));
                if (primaryNote) {
                    const resizedLen = primaryNote.visualLength !== undefined ? primaryNote.visualLength : primaryNote.length;
                    rememberNoteIntent({ length: resizedLen });
                    getPreviewManager()?.previewNote?.(primaryNote.pitch, primaryNote.velocity || 100, 0.2);
                }
            }
        }
        dispatch({ type: Action.END_RESIZE });
    }, [state.resize, notes, snapToGrid, numericSnapValue, activePatternId, currentInstrument, updatePatternNotes, commandStackRef, dispatch, getPreviewManager, rememberNoteIntent]);

    const finalizeAreaSelection = useCallback(() => {
        if (!state.areaSelect) return;

        const { type, start, end, points } = state.areaSelect;
        let selected = [];

        if (type === 'rect') {
            const minTime = Math.min(start.time, end.time);
            const maxTime = Math.max(start.time, end.time);
            const minPitch = Math.min(start.pitch, end.pitch);
            const maxPitch = Math.max(start.pitch, end.pitch);

            selected = notes.filter(n => {
                const displayLength = n.visualLength !== undefined ? n.visualLength : n.length;
                const noteEnd = n.startTime + displayLength;
                // Row P visually spans [P - 1, P]
                return n.startTime < maxTime && noteEnd > minTime &&
                    n.pitch >= minPitch && (n.pitch - 1) <= maxPitch;
            }).map(n => n.id);
        } else if (type === 'lasso' && Array.isArray(points) && points.length >= 3) {
            // Ray-casting point-in-polygon check against note center
            const pointInPoly = (px, py, poly) => {
                let inside = false;
                for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                    const xi = poly[i].time, yi = poly[i].pitch;
                    const xj = poly[j].time, yj = poly[j].pitch;
                    const intersect = ((yi > py) !== (yj > py)) &&
                        (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-9) + xi);
                    if (intersect) inside = !inside;
                }
                return inside;
            };
            selected = notes.filter(n => {
                const displayLength = n.visualLength !== undefined ? n.visualLength : n.length;
                const centerTime = n.startTime + displayLength * 0.5;
                const centerPitch = n.pitch - 0.5;
                return pointInPoly(centerTime, centerPitch, points);
            }).map(n => n.id);
        }

        select(selected, 'replace');
        dispatch({ type: Action.END_AREA });

    }, [state.areaSelect, notes, select, dispatch]);

    const updateCursor = useCallback((note, coords) => {
        let cursor = 'default';

        if (state.mode === Mode.TIME_SELECT) {
            cursor = 'col-resize';
        } else if (state.mode === Mode.ERASE) {
            cursor = 'erase';
        } else if (state.mode === Mode.PAINT) {
            cursor = 'draw';
        } else if (state.mode === Mode.AREA_SELECT) {
            cursor = 'crosshair';
        } else if (state.mode === Mode.DRAG) {
            cursor = state.drag?.isDuplicate ? 'copy' : 'grabbing';
        } else if (state.mode === Mode.RESIZE) {
            cursor = state.resize?.handle === 'left' ? 'w-resize' : 'e-resize';
        } else if (coords && coords.y < RULER_HEIGHT) {
            cursor = 'pointer';
        } else if (coords && coords.x < KEYBOARD_WIDTH) {
            cursor = 'pointer';
        } else if (activeTool === TOOL_TYPES.SELECT && note) {
            const handle = getResizeHandle(coords, note);
            if (handle) {
                cursor = handle === 'left' ? 'w-resize' : 'e-resize';
            } else {
                cursor = 'grab';
            }
        } else if (activeTool === TOOL_TYPES.PAINT_BRUSH) {
            // Smart Paint cursor: edge -> resize, note body -> grab (select/move), empty -> draw stylus
            if (note) {
                const handle = getResizeHandle(coords, note);
                if (handle) {
                    cursor = handle === 'left' ? 'w-resize' : 'e-resize';
                } else {
                    cursor = 'grab';
                }
            } else {
                cursor = 'draw';
            }
        } else if (activeTool === TOOL_TYPES.ERASER) {
            cursor = 'erase';
        } else if (activeTool === TOOL_TYPES.CHOPPER || activeTool === TOOL_TYPES.SLICE) {
            cursor = 'slice';
        } else if (activeTool === TOOL_TYPES.SLIDE) {
            cursor = 'slide';
        }

        if (cursor !== state.cursor) {
            dispatch({ type: Action.SET_CURSOR, payload: { cursor } });
        }
    }, [state.mode, state.cursor, state.drag, state.resize, activeTool, getResizeHandle, dispatch]);

    // Reset stale cursor state immediately when activeTool changes (so toolbar/hotkey switches reflect without mouse movement)
    useEffect(() => {
        if (state.mode === Mode.IDLE) {
            dispatch({ type: Action.SET_CURSOR, payload: { cursor: 'default' } });
        }
    }, [activeTool, state.mode, dispatch]);

    // ===================================================================
    // MOUSE MOVE
    // ===================================================================

    const handleMouseMove = useCallback((e) => {
        // Safety guard: if buttons were released outside window/canvas, never stay stuck in ERASE or PAINT mode
        if (state.mode === Mode.ERASE && typeof e.buttons === 'number' && (e.buttons & 1) === 0 && (e.buttons & 2) === 0) {
            dispatch({ type: Action.END_ERASE });
            return;
        }
        if (state.mode === Mode.PAINT && typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
            dispatch({ type: Action.END_PAINT });
            return;
        }

        if (state.mode === Mode.TIME_SELECT) {
            const coords = getCoordinatesFromEvent(e);
            const snappedEnd = snapToGrid(coords.time);
            dispatch({ type: Action.UPDATE_TIME_SELECT, payload: { end: snappedEnd } });

            // ✅ SYNC: Update loop region in real-time
            if (setLoopRegion && state.timeRange) {
                const s = Math.min(state.timeRange.start, snappedEnd);
                const e = Math.max(state.timeRange.start, snappedEnd);
                if (Math.abs(e - s) > 0.1) {
                    setLoopRegion({ start: s, end: e });
                }
            }
            return;
        }

        const coords = getCoordinatesFromEvent(e);
        const isInGridArea = coords.x >= KEYBOARD_WIDTH && coords.y >= RULER_HEIGHT;
        const foundNote = isInGridArea ? findNoteAtPosition(coords) : null;

        // Update hover
        dispatch({
            type: Action.SET_HOVER,
            payload: { noteId: foundNote?.id || null }
        });

        // ✅ BRUSH ERASE (FL Studio style) - If in erase mode and hovering a note, delete it
        if (state.mode === Mode.ERASE) {
            if (foundNote) {
                deleteNotesFromPattern([foundNote.id]);
            }
            updateCursor(foundNote, coords);
            return;
        }

        // ✅ BRUSH PAINT (FL Studio style) - If in paint mode and hovering empty grid, create note
        if (state.mode === Mode.PAINT) {
            if (isInGridArea && !foundNote) {
                handlePaintTool(e, coords, null);
            }
            updateCursor(foundNote, coords);
            return;
        }

        // Handle drag
        if (state.mode === Mode.DRAG && state.drag) {
            const rawDeltaTime = coords.time - state.drag.start.time;
            const rawDeltaPitch = coords.pitch - state.drag.start.pitch;

            // ✅ IMPROVEMENT: Apply snap to grid during drag for real-time feedback
            // Calculate final positions for the first note (reference point)
            const firstNoteId = state.drag.noteIds[0];
            const firstNoteOriginal = state.drag.originals.get(firstNoteId);

            if (firstNoteOriginal) {
                // Calculate final position
                let finalTime = firstNoteOriginal.startTime + rawDeltaTime;
                let finalPitch = firstNoteOriginal.pitch + rawDeltaPitch;

                // Apply constraints first
                finalTime = Math.max(0, finalTime);
                finalPitch = Math.max(0, Math.min(127, finalPitch));

                // Snap symmetrically to nearest grid line (0.5 bias) during drag — equal feel left & right!
                const snappedTime = numericSnapValue > 0
                    ? snapToGrid(finalTime, 0.5)
                    : finalTime;

                // Calculate snapped delta (relative to original position)
                const snappedDeltaTime = snappedTime - firstNoteOriginal.startTime;
                const snappedDeltaPitch = Math.round(finalPitch) - firstNoteOriginal.pitch;

                // ✅ PREVIEW: Play note preview when pitch changes during drag
                const newPitch = Math.round(finalPitch);
                const lastPitch = lastPreviewedPitchRef.current;

                // Only preview if pitch changed and we have a valid instrument
                if (newPitch !== lastPitch && currentInstrument) {
                    // Throttle preview to avoid excessive calls (max once per 50ms)
                    const now = Date.now();
                    const lastPreviewTime = previewThrottleRef.current || 0;

                    if (now - lastPreviewTime > 50) {
                        // Get velocity from the first note being dragged
                        const firstNote = notes.find(n => n.id === firstNoteId);
                        const velocity = firstNote?.velocity || 100;

                        // ✅ FIX: Stop previous note if playing
                        if (lastPreviewedPitchRef.current !== null) {
                            try {
                                getPreviewManager().stopNote(lastPreviewedPitchRef.current);
                            } catch (e) {
                                // Ignore error if note already stopped
                            }
                        }

                        // ✅ FIX: Play sustained note (null duration)
                        // It will be stopped on pitch change or mouse up
                        getPreviewManager().previewNote(newPitch, velocity, null);

                        lastPreviewedPitchRef.current = newPitch;
                        previewThrottleRef.current = now;
                    }
                }

                dispatch({
                    type: Action.UPDATE_DRAG,
                    payload: { delta: { time: snappedDeltaTime, pitch: snappedDeltaPitch } }
                });
            } else {
                // Fallback to raw delta if original not found
                dispatch({
                    type: Action.UPDATE_DRAG,
                    payload: { delta: { time: rawDeltaTime, pitch: rawDeltaPitch } }
                });
            }
        } else {
            // Reset preview tracking when not dragging
            lastPreviewedPitchRef.current = null;
            previewThrottleRef.current = null;
        }

        // Handle resize
        if (state.mode === Mode.RESIZE && state.resize) {
            const deltaTime = coords.time - state.resize.start.time;

            dispatch({
                type: Action.UPDATE_RESIZE,
                payload: { delta: deltaTime }
            });
        }

        // Handle area selection
        if (state.mode === Mode.AREA_SELECT && state.areaSelect) {
            dispatch({
                type: Action.UPDATE_AREA,
                payload: { end: coords }
            });
        }

        // Update cursor
        updateCursor(foundNote, coords);

    }, [state.mode, state.drag, state.resize, state.areaSelect, state.timeRange, snapToGrid, setLoopRegion, getCoordinatesFromEvent, findNoteAtPosition, dispatch, deleteNotesFromPattern, handlePaintTool, notes, currentInstrument, getPreviewManager, lastPreviewedPitchRef, previewThrottleRef, updateCursor]);

    // ===================================================================
    // MOUSE UP
    // ===================================================================

    const handleMouseUp = useCallback(() => {
        if (state.mode === Mode.TIME_SELECT) {
            const range = state.timeRange;
            if (range && Math.abs(range.start - range.end) < 0.01) {
                dispatch({ type: Action.CLEAR_TIME_SELECT });
                // ✅ SYNC: Clear loop region on single click
                if (setLoopRegion) setLoopRegion(null);
            } else {
                dispatch({ type: Action.END_TIME_SELECT });
            }
            return;
        }

        // ✅ FIX: Stop any sustained preview note
        if (lastPreviewedPitchRef.current !== null) {
            try {
                getPreviewManager().stopNote(lastPreviewedPitchRef.current);
            } catch (e) {
                // Ignore
            }
            lastPreviewedPitchRef.current = null;
        }

        if (state.mode === Mode.DRAG && state.drag) {
            finalizeDrag();
            dispatch({
                type: Action.SET_CURSOR,
                payload: { cursor: activeTool === TOOL_TYPES.PAINT_BRUSH ? 'grab' : 'grab' }
            });
        } else if (state.mode === Mode.RESIZE && state.resize) {
            finalizeResize();
        } else if (state.mode === Mode.AREA_SELECT && state.areaSelect) {
            finalizeAreaSelection();
        } else if (state.mode === Mode.ERASE) {
            dispatch({ type: Action.END_ERASE });
        } else if (state.mode === Mode.PAINT) {
            dispatch({ type: Action.END_PAINT });
        }
    }, [state.mode, state.drag, state.resize, state.areaSelect, state.timeRange, activeTool, finalizeDrag, finalizeResize, finalizeAreaSelection, setLoopRegion]);

    // Global window mouseup & blur cleanup while any active gesture (ERASE/PAINT/DRAG/RESIZE/AREA/TIME_SELECT) is running
    // Guarantees releasing right-click or left-click outside the Piano Roll canvas NEVER leaves a mode or cursor stuck!
    useEffect(() => {
        if (state.mode === Mode.IDLE) return;
        const onWindowEnd = () => {
            handleMouseUp();
        };
        window.addEventListener('mouseup', onWindowEnd, true);
        window.addEventListener('blur', onWindowEnd);
        return () => {
            window.removeEventListener('mouseup', onWindowEnd, true);
            window.removeEventListener('blur', onWindowEnd);
        };
    }, [state.mode, handleMouseUp]);

    // ===================================================================
    // CLIPBOARD OPERATIONS - Must be defined before handleKeyDown
    // ===================================================================

    const copyNotes = useCallback(() => {
        const selectedNotes = notes.filter(n => state.selection.has(n.id));
        dispatch({ type: Action.CLIPBOARD, payload: { data: selectedNotes } });
    }, [notes, state.selection]);

    const cutNotes = useCallback(() => {
        const selectedNotes = notes.filter(n => state.selection.has(n.id));
        dispatch({ type: Action.CLIPBOARD, payload: { data: selectedNotes } });
        deleteNotesFromPattern(Array.from(state.selection));
        clearSelection();
    }, [notes, state.selection, deleteNotesFromPattern, clearSelection]);

    const pasteNotes = useCallback(() => {
        if (!state.clipboard || !state.clipboard.length) return;

        const newNotes = state.clipboard.map((n, index) => {
            const newStart = (n.startTime ?? n.time ?? 0) + 4;
            return {
                ...n,
                id: `note_${Date.now()}_${index}_${Math.random().toString(36).substr(2, 9)}`,
                startTime: newStart,
                time: newStart
            };
        });

        // ✅ COMMAND STACK: addNotesToPattern already uses CommandStack
        addNotesToPattern(newNotes);
        select(newNotes.map(n => n.id), 'replace');
    }, [state.clipboard, addNotesToPattern, select]);

    // ===================================================================
    // KEYBOARD
    // ===================================================================




    // ===================================================================
    // STUB METHODS - For compatibility with PianoRoll
    // ===================================================================

    // ✅ INTERNAL: Update note without command (for undo/redo)
    const _updateNote = useCallback((noteId, updates) => {
        if (!activePatternId || !currentInstrument) return;
        // ✅ FIX: Get fresh notes from store to avoid stale closure
        const currentPattern = useArrangementStore.getState().patterns[activePatternId];
        const currentNotes = currentPattern?.data?.[currentInstrument.id] || [];
        const updated = currentNotes.map(n =>
            n.id === noteId ? { ...n, ...updates } : n
        );
        updatePatternNotes(activePatternId, currentInstrument.id, updated);

        // EventBus notification
        const modifiedNote = updated.find(n => n.id === noteId);
        if (modifiedNote) {
            EventBus.emit('NOTE_MODIFIED', {
                patternId: activePatternId,
                instrumentId: currentInstrument.id,
                note: modifiedNote
            });
        }
    }, [activePatternId, currentInstrument, updatePatternNotes]);

    // ✅ INTERNAL: Batch update multiple notes without command (for undo/redo)
    const _updateNotes = useCallback((updatesMap) => {
        if (!activePatternId || !currentInstrument) return;
        // ✅ FIX: Get fresh notes from store to avoid stale closure
        const currentPattern = useArrangementStore.getState().patterns[activePatternId];
        const currentNotes = currentPattern?.data?.[currentInstrument.id] || [];
        const updated = currentNotes.map(n => {
            const updates = updatesMap.get(n.id);
            return updates ? { ...n, ...updates } : n;
        });
        updatePatternNotes(activePatternId, currentInstrument.id, updated);

        // ✅ FIX: Emit single NOTE_MODIFIED event for all notes (batch update)
        // This prevents multiple PlaybackManager reschedules
        const modifiedNotes = updated.filter(note => updatesMap.has(note.id));
        if (modifiedNotes.length > 0) {
            // Emit one event per note, but they'll be batched by the event system
            modifiedNotes.forEach(note => {
                EventBus.emit('NOTE_MODIFIED', {
                    patternId: activePatternId,
                    instrumentId: currentInstrument.id,
                    note: note
                });
            });
        }
    }, [activePatternId, currentInstrument, updatePatternNotes]);

    // ✅ PUBLIC: Update note with CommandStack (for undo/redo)
    const updateNote = useCallback((noteId, updates, skipUndo = false) => {
        if (!activePatternId || !currentInstrument) return;

        const targetNote = notes.find(n => n.id === noteId);
        if (!targetNote) return;

        if (skipUndo) {
            // Direct update (for undo/redo)
            _updateNote(noteId, updates);
            return;
        }

        // ✅ COMMAND STACK: Create UpdateNoteCommand
        const stack = commandStackRef.current;
        if (stack) {
            const oldState = { ...targetNote };
            const newState = { ...targetNote, ...updates };

            const command = new UpdateNoteCommand(
                noteId,
                oldState,
                newState,
                (id, state) => _updateNote(id, state)
            );
            stack.execute(command);
        } else {
            // Fallback if CommandStack not available
            _updateNote(noteId, updates);
        }
    }, [notes, activePatternId, currentInstrument, _updateNote]);

    const deleteNotes = useCallback((noteIds) => {
        deleteNotesFromPattern(noteIds);
    }, [deleteNotesFromPattern]);


    const updateNoteVelocity = useCallback((noteId, velocity, skipUndo = false) => {
        const clamped = Math.max(1, Math.min(127, Math.round(velocity)));
        rememberNoteIntent({ velocity: clamped });
        updateNote(noteId, { velocity: clamped }, skipUndo);
    }, [updateNote, rememberNoteIntent]);

    // ✅ BATCH ABSOLUTE VELOCITY UPDATE (live drag preview without undo spam + single undo commit on mouseup)
    const setNotesVelocityBatch = useCallback((velocityById, options = {}) => {
        const { skipUndo = false, initialVelocities = null } = options;
        if (!activePatternId || !currentInstrument) return;
        const entries = velocityById instanceof Map
            ? Array.from(velocityById.entries())
            : Object.entries(velocityById || {});
        if (entries.length === 0) return;

        // Remember last adjusted velocity for newly painted notes
        const lastVel = entries[entries.length - 1]?.[1];
        if (typeof lastVel === 'number') {
            rememberNoteIntent({ velocity: lastVel });
        }

        const currentPattern = useArrangementStore.getState().patterns[activePatternId];
        const currentNotes = currentPattern?.data?.[currentInstrument.id] || [];

        if (skipUndo || !commandStackRef.current) {
            const updatesMap = new Map();
            entries.forEach(([noteId, vel]) => {
                const clamped = Math.max(1, Math.min(127, Math.round(vel)));
                const existing = currentNotes.find(n => n.id === noteId);
                if (existing && (existing.velocity ?? 100) !== clamped) {
                    updatesMap.set(noteId, { velocity: clamped });
                }
            });
            if (updatesMap.size > 0) {
                _updateNotes(updatesMap);
            }
            return;
        }

        // Commit a single clean Undo/Redo entry for the entire velocity drag/draw gesture
        const noteUpdates = [];
        entries.forEach(([noteId, vel]) => {
            const note = currentNotes.find(n => n.id === noteId);
            if (!note) return;
            const clamped = Math.max(1, Math.min(127, Math.round(vel)));
            const origVel = initialVelocities?.get?.(noteId) ?? (note.velocity ?? 100);
            if (origVel === clamped) return;
            noteUpdates.push({
                noteId,
                oldState: { ...note, velocity: origVel },
                newState: { ...note, velocity: clamped }
            });
        });

        if (noteUpdates.length === 0) return;

        const batchCommand = new BatchUpdateNotesCommand(
            noteUpdates,
            (updatesMap) => {
                const latestPattern = useArrangementStore.getState().patterns[activePatternId];
                const latestNotes = latestPattern?.data?.[currentInstrument.id] || [];
                const updated = latestNotes.map(n => updatesMap.get(n.id) || n);
                updatePatternNotes(activePatternId, currentInstrument.id, updated);

                noteUpdates.forEach(({ noteId }) => {
                    const updatedNote = updated.find(n => n.id === noteId);
                    if (updatedNote) {
                        EventBus.emit('NOTE_MODIFIED', {
                            patternId: activePatternId,
                            instrumentId: currentInstrument.id,
                            note: updatedNote
                        });
                    }
                });
            },
            `Change velocity of ${noteUpdates.length} note(s)`
        );
        commandStackRef.current.execute(batchCommand);
    }, [activePatternId, currentInstrument, updatePatternNotes, _updateNotes, rememberNoteIntent]);

    // Mute the notes; when all of them are muted already, bring them back
    const toggleMute = useCallback((noteIds) => {
        if (!activePatternId || !currentInstrument || !commandStackRef.current) return;
        const readNotes = () => useArrangementStore.getState().patterns[activePatternId]?.data?.[currentInstrument.id] || [];
        const ids = new Set(noteIds);
        const targets = readNotes().filter(note => ids.has(note.id));
        if (targets.length === 0) return;

        const isMuted = targets.some(note => !note.isMuted);
        const changes = targets
            .filter(note => Boolean(note.isMuted) !== isMuted)
            .map(note => ({ noteId: note.id, oldState: { isMuted: !isMuted }, newState: { isMuted } }));

        commandStackRef.current.execute(new BatchUpdateNotesCommand(
            changes,
            (updates) => {
                const updated = readNotes().map(note => updates.has(note.id) ? { ...note, ...updates.get(note.id) } : note);
                updatePatternNotes(activePatternId, currentInstrument.id, updated);
                updated.filter(note => updates.has(note.id)).forEach(note => EventBus.emit('NOTE_MODIFIED', {
                    patternId: activePatternId,
                    instrumentId: currentInstrument.id,
                    note
                }));
            },
            `${isMuted ? 'Mute' : 'Unmute'} ${changes.length} note(s)`
        ));
    }, [activePatternId, currentInstrument, updatePatternNotes]);

    // ✅ BATCH: Update velocity of multiple notes at once (for Alt+wheel)
    const updateNotesVelocity = useCallback((noteIds, velocityChange) => {
        if (!activePatternId || !currentInstrument || noteIds.length === 0) return;

        // ✅ FIX: Get fresh notes from store to avoid stale closure
        const currentPattern = useArrangementStore.getState().patterns[activePatternId];
        const currentNotes = currentPattern?.data?.[currentInstrument.id] || [];
        const notesToUpdate = noteIds
            .map(noteId => currentNotes.find(n => n.id === noteId))
            .filter(Boolean);

        if (notesToUpdate.length === 0) return;

        // Remember adjusted velocity for subsequent painted notes
        const sampleNewVel = Math.max(1, Math.min(127, (notesToUpdate[0].velocity || 100) + velocityChange));
        rememberNoteIntent({ velocity: sampleNewVel });

        // ✅ COMMAND STACK: Use BatchUpdateNotesCommand for all velocity updates
        const stack = commandStackRef.current;
        if (stack) {
            // Prepare note updates for BatchUpdateNotesCommand
            const noteUpdates = notesToUpdate.map(note => {
                const oldState = { ...note };
                const currentVelocity = note.velocity || 100;
                const newVelocity = Math.max(1, Math.min(127, currentVelocity + velocityChange));
                const newState = { ...note, velocity: newVelocity };
                return { noteId: note.id, oldState, newState };
            });

            // Create batch update command
            // BatchUpdateNotesCommand expects updatePatternStoreFn to receive a Map of noteId -> full newState
            const batchCommand = new BatchUpdateNotesCommand(
                noteUpdates,
                (updatesMap) => {
                    // BatchUpdateNotesCommand passes Map<noteId, fullNewState>
                    // We need to update the pattern store with all notes at once
                    const currentPattern = useArrangementStore.getState().patterns[activePatternId];
                    const currentNotes = currentPattern?.data?.[currentInstrument.id] || [];
                    const updated = currentNotes.map(note => {
                        const newState = updatesMap.get(note.id);
                        return newState || note;
                    });
                    updatePatternNotes(activePatternId, currentInstrument.id, updated);

                    // Emit NOTE_MODIFIED events for all updated notes
                    noteUpdates.forEach(({ noteId }) => {
                        const updatedNote = updated.find(n => n.id === noteId);
                        if (updatedNote) {
                            EventBus.emit('NOTE_MODIFIED', {
                                patternId: activePatternId,
                                instrumentId: currentInstrument.id,
                                note: updatedNote
                            });
                        }
                    });
                },
                `Change velocity of ${notesToUpdate.length} note(s)`
            );

            stack.execute(batchCommand);
        } else {
            // Fallback if CommandStack not available - use batch update
            const updatesMap = new Map();
            notesToUpdate.forEach(note => {
                const currentVelocity = note.velocity || 100;
                const newVelocity = Math.max(1, Math.min(127, currentVelocity + velocityChange));
                updatesMap.set(note.id, { velocity: newVelocity });
            });
            _updateNotes(updatesMap);
        }
    }, [activePatternId, currentInstrument, updatePatternNotes, _updateNotes]);

    // ✅ QUANTIZE - Snap selected notes to grid
    const duplicateSelection = useCallback(() => {
        const stack = commandStackRef.current;
        if (!activePatternId || !currentInstrument) return;

        let notesToDuplicate = [];
        let offset = 0;
        let newTimeRange = null;

        if (state.timeRange && Math.abs(state.timeRange.start - state.timeRange.end) > 0.1) {
            // 1. Time selection based duplication (FL Studio Style)
            const minT = Math.min(state.timeRange.start, state.timeRange.end);
            const maxT = Math.max(state.timeRange.start, state.timeRange.end);
            offset = maxT - minT;

            notesToDuplicate = notes.filter(n => {
                // Return notes that START within the time range
                return n.startTime >= minT && n.startTime < maxT;
            });

            if (notesToDuplicate.length === 0) {
                // If no notes in range, just move the time selection forward
                dispatch({
                    type: Action.SET_TIME_RANGE,
                    payload: { range: { start: minT + offset, end: maxT + offset } }
                });
                return;
            }

            newTimeRange = { start: minT + offset, end: maxT + offset };
        } else if (state.selection.size > 0) {
            // 2. Selection based duplication
            notesToDuplicate = notes.filter(n => state.selection.has(n.id));
            const minStart = Math.min(...notesToDuplicate.map(n => n.startTime));
            const maxEnd = Math.max(...notesToDuplicate.map(n => n.startTime + n.length));

            // Smart offset: length of selection, snapped to nearest bar/beat if very close
            offset = maxEnd - minStart;
            if (Math.abs(offset - Math.round(offset)) < 0.05) {
                offset = Math.round(offset);
            }
        }

        if (notesToDuplicate.length === 0) return;

        // Create clones
        const clones = notesToDuplicate.map(n => ({
            ...n,
            id: `note_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            startTime: n.startTime + offset,
            time: (n.time !== undefined ? n.time : n.startTime) + offset
        }));

        const cloneIds = clones.map(c => c.id);

        // Execute via command stack
        if (stack) {
            const batchCommand = new BatchCommand(
                [
                    {
                        execute: () => _addNotesToPattern(clones),
                        undo: () => _deleteNotesFromPattern(cloneIds),
                        getDescription: () => `Duplicate ${clones.length} note(s)`
                    }
                ],
                `Duplicate ${clones.length} note(s)`
            );
            stack.execute(batchCommand);
        } else {
            _addNotesToPattern(clones);
        }

        // Select the new clones
        select(cloneIds, 'replace');

        // Move time selection forward if it existed
        if (newTimeRange) {
            dispatch({
                type: Action.SET_TIME_RANGE,
                payload: { range: newTimeRange }
            });
        }

    }, [state.timeRange, state.selection, notes, activePatternId, currentInstrument, _addNotesToPattern, _deleteNotesFromPattern, select]);

    const quantizeNotes = useCallback((noteIds = null, quantizeStart = true, quantizeEnd = false) => {
        if (!activePatternId || !currentInstrument) return;

        const notesToQuantize = noteIds
            ? notes.filter(n => noteIds.includes(n.id))
            : notes.filter(n => state.selection.has(n.id));
        if (notesToQuantize.length === 0) return;

        // ✅ COMMAND STACK: Create BatchCommand for quantize
        const stack = commandStackRef.current;
        if (stack) {
            const commands = notesToQuantize.map(note => {
                const oldState = { ...note };
                const updates = {};

                if (quantizeStart) {
                    const snappedStart = snapToGrid(note.startTime);
                    updates.startTime = snappedStart;
                    updates.time = snappedStart;
                }

                if (quantizeEnd) {
                    const noteEnd = note.startTime + note.length;
                    const snappedEnd = snapToGrid(noteEnd);
                    const minLen = numericSnapValue > 0 ? numericSnapValue : 0.25;
                    const newLen = Math.max(minLen, snappedEnd - (updates.startTime ?? note.startTime));
                    updates.length = newLen;
                    if (note.visualLength !== undefined) updates.visualLength = newLen;
                }

                if (Object.keys(updates).length === 0) return null;

                const newState = { ...note, ...updates };
                return new UpdateNoteCommand(
                    note.id,
                    oldState,
                    newState,
                    (id, state) => _updateNote(id, state)
                );
            }).filter(Boolean);

            if (commands.length > 0) {
                const batchCommand = new BatchCommand(commands, `Quantize ${commands.length} note(s)`);
                stack.execute(batchCommand);
            }
        } else {
            // Fallback if CommandStack not available
            notesToQuantize.forEach(note => {
                const updates = {};
                if (quantizeStart) {
                    const snappedStart = snapToGrid(note.startTime);
                    updates.startTime = snappedStart;
                    updates.time = snappedStart;
                }
                if (quantizeEnd) {
                    const noteEnd = note.startTime + note.length;
                    const snappedEnd = snapToGrid(noteEnd);
                    const minLen = numericSnapValue > 0 ? numericSnapValue : 0.25;
                    const newLen = Math.max(minLen, snappedEnd - (updates.startTime ?? note.startTime));
                    updates.length = newLen;
                    if (note.visualLength !== undefined) updates.visualLength = newLen;
                }
                if (Object.keys(updates).length > 0) {
                    _updateNote(note.id, updates);
                }
            });
        }
    }, [notes, state.selection, snapToGrid, numericSnapValue, activePatternId, currentInstrument, _updateNote]);

    // ===================================================================
    // RETURN API
    // ===================================================================

    // Keyboard Handlers
    const _handleKeyDownInternal = useCallback((e) => {
        // ✅ MUSICAL TYPING (Keyboard Piano) - Key Down
        if (keyboardPianoMode) {
            const KEYBOARD_TO_PITCH = {
                'z': 60, 's': 61, 'x': 62, 'd': 63, 'c': 64, 'v': 65, 'g': 66, 'b': 67, 'h': 68, 'n': 69, 'j': 70, 'm': 71,
                'a': 72, 'w': 73, 'f': 74, 'e': 75, 'k': 76, 't': 77, 'l': 78, 'y': 79, ';': 80, 'u': 81, "'": 82, 'o': 83,
                'q': 84, '2': 85, 'r': 86, '3': 87, 'i': 88, '5': 89, 'p': 90, '6': 91, '[': 92, '7': 93, ']': 94, '0': 95,
                '1': 96, '`': 97, '4': 98, '~': 99, '8': 100, '!': 101, '9': 102, '@': 103, '-': 104, '#': 105, '=': 106, '$': 107,
            };

            const key = e.key.toLowerCase();
            const pitch = KEYBOARD_TO_PITCH[key];

            // If it's a piano key and not in input field AND no modifiers (except Shift for higher octave if supported later)
            if (pitch !== undefined && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA' && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();

                // Prevent key repeat
                if (pressedKeysRef.current.has(key)) return true;
                pressedKeysRef.current.add(key);

                // ✅ SOUND PREVIEW: Play the note immediately (null-safe)
                try {
                    getPreviewManager()?.previewNote?.(pitch, 100, null); // null = sustain until key up
                    // ✅ HIGHLIGHT: Update piano roll highlight
                    if (onNoteActive) onNoteActive(pitch);
                } catch (err) {
                    console.error('🎹 Musical typing error:', err);
                }

                // ✅ RECORDING: Emit MIDI event for recording if active
                if (isRecording && typeof window !== 'undefined' && window.dispatchEvent) {
                    window.dispatchEvent(new CustomEvent('midi:keyboardNoteOn', {
                        detail: { pitch, velocity: 100, timestamp: performance.now() }
                    }));
                }
                return true; // Restore return for musical typing
            }
        }

        // ✅ RECORD TOGGLE - R key
        if (e.key === 'r' || e.key === 'R') {
            // Only if not in input field and record handler is available
            if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA' && onRecordToggle) {
                e.preventDefault();
                onRecordToggle();
                return true;
            }
        }

        // ✅ STOP RECORDING - Space key (only when recording)
        if (e.key === ' ' && isRecording && onRecordToggle) {
            // Only if not in input field
            if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
                e.preventDefault();
                onRecordToggle(); // Toggle will stop recording
                return true;
            }
        }

        const lowerKey = e.key.toLowerCase();

        // ✅ UNDO/REDO - Ctrl/Cmd + Z, Ctrl/Cmd + Shift + Z, Ctrl/Cmd + Y
        if ((e.ctrlKey || e.metaKey) && lowerKey === 'z' && !e.shiftKey) {
            e.preventDefault();
            const stack = commandStackRef.current;
            if (stack?.canUndo()) {
                stack.undo();
            }
            return true;
        }

        if ((e.ctrlKey || e.metaKey) && (lowerKey === 'y' || (lowerKey === 'z' && e.shiftKey))) {
            e.preventDefault();
            const stack = commandStackRef.current;
            if (stack?.canRedo()) {
                stack.redo();
            }
            return true;
        }

        // ✅ COPY/CUT/PASTE - Ctrl/Cmd + C, Ctrl/Cmd + X, Ctrl/Cmd + V
        if ((e.ctrlKey || e.metaKey) && lowerKey === 'c') {
            e.preventDefault();
            copyNotes();
            return true;
        }

        if ((e.ctrlKey || e.metaKey) && lowerKey === 'x') {
            e.preventDefault();
            cutNotes();
            return true;
        }

        if ((e.ctrlKey || e.metaKey) && lowerKey === 'v') {
            e.preventDefault();
            pasteNotes();
            return true;
        }

        // ✅ DUPLICATE - Ctrl/Cmd + D
        if ((e.ctrlKey || e.metaKey) && lowerKey === 'd') {
            e.preventDefault();

            let notesToDuplicate = [];
            let offset = 16; // Default: 1 bar (16 steps) ahead

            // ✅ LOOP REGION PRIORITY: Both loopRegion and notes use STEPS!
            if (loopRegion && loopRegion.start !== undefined && loopRegion.end !== undefined) {
                const loopStart = loopRegion.start;
                const loopEnd = loopRegion.end;

                notesToDuplicate = notes.filter(note => {
                    const noteEnd = note.startTime + (note.visualLength ?? note.length);
                    return note.startTime < loopEnd && noteEnd > loopStart;
                });

                offset = Math.max(1, loopEnd - loopStart);
            } else {
                // No loop region: use selected notes
                if (state.selection.size === 0) return false;
                notesToDuplicate = notes.filter(n => state.selection.has(n.id));
                if (notesToDuplicate.length === 0) return false;

                // ✅ SMART OFFSET: Calculate based on selection bounds
                const minStart = Math.min(...notesToDuplicate.map(n => n.startTime));
                const maxEnd = Math.max(...notesToDuplicate.map(n => n.startTime + n.length));
                const length = maxEnd - minStart;

                // Round to nearest bar (4 beats) if it's significant, otherwise nearest beat
                if (length <= 0) {
                    offset = 4;
                } else if (length <= 1) {
                    offset = 1;
                } else if (length <= 4) {
                    offset = 4;
                } else {
                    offset = Math.ceil(length / 4) * 4;
                }
            }

            if (notesToDuplicate.length === 0) {
                console.warn('⚠️ No notes to duplicate');
                return false;
            }

            // Create duplicated notes
            // ✅ FIX: Preserve ALL note properties including duration, extended properties, etc.
            const duplicatedNotes = notesToDuplicate.map(note => {
                const newStartTime = note.startTime + offset;
                const newTime = note.time !== undefined ? note.time + offset : newStartTime;

                // Create duplicate with all properties preserved
                const duplicate = {
                    ...note, // Spread all existing properties first
                    id: `note_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                    startTime: newStartTime,
                    time: newTime // ✅ FIX: Set time property for channel rack minipreview
                };

                // ✅ FIX: Explicitly preserve duration if it exists (for legacy compatibility)
                if (note.duration !== undefined) {
                    duplicate.duration = note.duration;
                }

                // ✅ FIX: Preserve all extended properties explicitly
                if (note.pitchBend !== undefined) duplicate.pitchBend = Array.isArray(note.pitchBend) ? [...note.pitchBend] : note.pitchBend;
                if (note.modWheel !== undefined && note.modWheel !== null) duplicate.modWheel = note.modWheel;
                if (note.aftertouch !== undefined && note.aftertouch !== null) duplicate.aftertouch = note.aftertouch;
                if (note.pan !== undefined && note.pan !== 0) duplicate.pan = note.pan;
                if (note.releaseVelocity !== undefined && note.releaseVelocity !== null) duplicate.releaseVelocity = note.releaseVelocity;
                if (note.slideTo !== undefined && note.slideTo !== null) duplicate.slideTo = note.slideTo;
                if (note.slideDuration !== undefined && note.slideDuration !== null) duplicate.slideDuration = note.slideDuration;
                if (note.isMuted !== undefined) duplicate.isMuted = note.isMuted;
                if (note.velocity !== undefined) duplicate.velocity = note.velocity;
                // visualLength deprecated - length already reflects actual duration

                return duplicate;
            });

            // ✅ COMMAND STACK: Create a custom command for duplicate that preserves all properties
            const stack = commandStackRef.current;
            if (stack && activePatternId && currentInstrument) {
                // Create a custom command that adds the duplicated notes directly
                const duplicateCommand = {
                    execute: () => {
                        _addNotesToPattern(duplicatedNotes);
                    },
                    undo: () => {
                        const noteIds = duplicatedNotes.map(n => n.id);
                        _deleteNotesFromPattern(noteIds);
                    },
                    getDescription: () => `Duplicate ${duplicatedNotes.length} note(s)`
                };
                stack.execute(duplicateCommand);
            } else {
                // Fallback if command stack not available
                _addNotesToPattern(duplicatedNotes);
            }

            // Select the duplicated notes
            select(duplicatedNotes.map(n => n.id), 'replace');
            return true;
        }

        // ✅ FL STUDIO FEATURE: Link Notes - Ctrl/Cmd + L
        // Extends each note's duration to the next note of the same pitch
        // If no next note exists, extends to pattern end
        if ((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'L')) {
            e.preventDefault();
            console.log('🎹 Ctrl+L pressed');

            if (!activePatternId || !currentInstrument) {
                console.warn('⚠️ Ctrl+L requires active pattern and instrument', { activePatternId, currentInstrument });
                return true;
            }

            // Get all notes (not just selected) for finding next notes
            const allNotes = notes;
            console.log('🎹 Ctrl+L: All notes:', allNotes.length, allNotes);
            if (allNotes.length === 0) {
                console.warn('⚠️ No notes to link');
                return true;
            }

            // Notes and pattern.length are BOTH in steps!
            const pattern = patterns[activePatternId];
            let patternLengthBeats;

            if (pattern?.length && typeof pattern.length === 'number') {
                patternLengthBeats = pattern.length;
            } else {
                const maxEndTime = Math.max(...allNotes.map(note =>
                    (note.startTime || 0) + (note.length || 1)
                ), 0);
                const STEPS_PER_BAR = 16;
                patternLengthBeats = Math.max(16, Math.ceil(maxEndTime / STEPS_PER_BAR) * STEPS_PER_BAR);
            }

            // Group notes by pitch
            const notesByPitch = new Map();
            allNotes.forEach(note => {
                // Support both 'pitch' and 'note' properties
                const pitch = note.pitch ?? note.note ?? 60;
                if (!notesByPitch.has(pitch)) {
                    notesByPitch.set(pitch, []);
                }
                notesByPitch.get(pitch).push(note);
            });

            // Sort notes by startTime for each pitch
            notesByPitch.forEach((pitchNotes, pitch) => {
                pitchNotes.sort((a, b) => (a.startTime || 0) - (b.startTime || 0));
            });

            // Update notes: extend each note to next note or pattern end
            const updatesMap = new Map();

            console.log('🎹 Ctrl+L: Pattern length (beats):', patternLengthBeats);
            console.log('🎹 Ctrl+L: Notes by pitch:', notesByPitch.size, 'pitches');

            notesByPitch.forEach((pitchNotes, pitch) => {
                console.log(`🎹 Ctrl+L: Pitch ${pitch}: ${pitchNotes.length} notes`);
                pitchNotes.forEach((note, index) => {
                    // Support both 'startTime' and 'time' properties
                    const noteStartTime = note.startTime ?? note.time ?? 0;
                    // Support both 'length' and 'duration' properties
                    let currentLength = note.length;
                    if (currentLength === undefined || currentLength === null) {
                        // Try to parse duration string if exists
                        if (note.duration && typeof note.duration === 'string') {
                            // Simple duration conversion (Tone.js notation to beats)
                            const durationMap = {
                                '1n': 4, '2n': 2, '4n': 1, '8n': 0.5, '16n': 0.25,
                                '1m': 4, '2m': 2, '4m': 1, '8m': 0.5, '16m': 0.25
                            };
                            currentLength = durationMap[note.duration] || 1;
                        } else if (typeof note.duration === 'number') {
                            currentLength = note.duration;
                        } else {
                            currentLength = 1;
                        }
                    }

                    let newLength;

                    if (index < pitchNotes.length - 1) {
                        // There's a next note: extend to next note's start
                        const nextNote = pitchNotes[index + 1];
                        const nextNoteStartTime = nextNote.startTime ?? nextNote.time ?? 0;
                        newLength = nextNoteStartTime - noteStartTime;
                        console.log(`  Note ${index}: start=${noteStartTime.toFixed(2)}, current=${currentLength.toFixed(2)}, next=${nextNoteStartTime.toFixed(2)}, new=${newLength.toFixed(2)}`);
                    } else {
                        // Last note: extend to pattern end
                        newLength = patternLengthBeats - noteStartTime;
                        console.log(`  Note ${index} (last): start=${noteStartTime.toFixed(2)}, current=${currentLength.toFixed(2)}, patternEnd=${patternLengthBeats.toFixed(2)}, new=${newLength.toFixed(2)}`);
                    }

                    // Ensure minimum length of 0.25 beats (1/16th note)
                    newLength = Math.max(0.25, newLength);

                    // Only update if length changed
                    const lengthDiff = Math.abs(newLength - currentLength);
                    if (lengthDiff > 0.01) {
                        // ✅ FIX: Update both length and visualLength to prevent oval notes
                        // When linking notes, they should be normal notes (not oval), so visualLength = length
                        updatesMap.set(note.id, {
                            length: newLength,
                            visualLength: newLength // ✅ Set visualLength = length to make it a normal note, not oval
                        });
                        console.log(`  ✅ Will update note ${note.id}: ${currentLength.toFixed(2)} → ${newLength.toFixed(2)} (diff: ${lengthDiff.toFixed(2)})`);
                    } else {
                        console.log(`  ⏭️ Skip note ${note.id}: length already correct (${currentLength.toFixed(2)})`);
                    }
                });
            });

            // Apply updates using CommandStack for undo/redo support
            console.log('🎹 Ctrl+L: Updates map:', updatesMap.size, Array.from(updatesMap.entries()));
            if (updatesMap.size > 0) {
                console.log('🎹 Ctrl+L: Applying updates via CommandStack...');

                // ✅ COMMAND STACK: Use BatchUpdateNotesCommand for undo/redo
                const stack = commandStackRef.current;
                if (stack && activePatternId && currentInstrument) {
                    // Convert updatesMap to array of {id, oldState, newState}
                    const updateCommands = [];
                    const currentNotes = notes;

                    updatesMap.forEach((updates, noteId) => {
                        const note = currentNotes.find(n => n.id === noteId);
                        if (note) {
                            updateCommands.push({
                                noteId: noteId, // ✅ BatchUpdateNotesCommand expects 'noteId', not 'id'
                                oldState: { ...note },
                                newState: { ...note, ...updates }
                            });
                        }
                    });

                    if (updateCommands.length > 0) {
                        // Create batch command
                        // BatchUpdateNotesCommand expects updatePatternStoreFn to receive a Map of noteId -> full newState
                        const batchCommand = new BatchUpdateNotesCommand(
                            updateCommands,
                            (updatesMap) => {
                                // BatchUpdateNotesCommand passes Map<noteId, fullNewState>
                                // We need to update the pattern store with all notes at once
                                const currentPattern = useArrangementStore.getState().patterns[activePatternId];
                                let currentNotes = currentPattern?.data?.[currentInstrument.id] || [];

                                // ✅ FIX: Ensure currentNotes is an array
                                if (!Array.isArray(currentNotes)) {
                                    console.error('❌ Ctrl+L: currentNotes is not an array:', currentNotes);
                                    currentNotes = [];
                                }

                                const updated = currentNotes.map(note => {
                                    const newState = updatesMap.get(note.id);
                                    return newState || note;
                                });

                                // ✅ FIX: Ensure updated is an array before passing to updatePatternNotes
                                if (!Array.isArray(updated)) {
                                    console.error('❌ Ctrl+L: updated is not an array:', updated);
                                    return;
                                }

                                updatePatternNotes(activePatternId, currentInstrument.id, updated);

                                // Emit NOTE_MODIFIED events for all updated notes
                                updateCommands.forEach(({ noteId }) => {
                                    const updatedNote = updated.find(n => n.id === noteId);
                                    if (updatedNote) {
                                        EventBus.emit('NOTE_MODIFIED', {
                                            patternId: activePatternId,
                                            instrumentId: currentInstrument.id,
                                            note: updatedNote
                                        });
                                    }
                                });
                            },
                            `Link ${updateCommands.length} note(s)`
                        );

                        stack.execute(batchCommand);
                        console.log(`✅ Ctrl+L: Linked ${updatesMap.size} notes (extended to next note or pattern end)`);
                    }
                } else {
                    // Fallback: Direct update if CommandStack not available
                    console.warn('⚠️ CommandStack not available, using direct update');
                    _updateNotes(updatesMap);
                    console.log(`✅ Ctrl+L: Linked ${updatesMap.size} notes (direct update)`);
                }
            } else {
                console.log('🎹 Ctrl+L: No notes needed linking (all notes already at correct length)');
            }
            return true;
        }

        // ✅ SEQUENTIAL DUPLICATE (LOOP REGION / TIME SELECTION) - Ctrl/Cmd + B
        if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
            e.preventDefault();
            duplicateSelection();
            return true;
        }

        // ✅ INVERT SELECTION - Ctrl/Cmd + I
        if ((e.ctrlKey || e.metaKey) && e.key === 'i') {
            e.preventDefault();
            const allNoteIds = notes.map(n => n.id);
            const invertedIds = allNoteIds.filter(id => !state.selection.has(id));
            select(invertedIds, 'replace');
            return true;
        }

        // Ctrl/Cmd + A - Select all (or all in loop region if loop region is set)
        if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
            e.preventDefault();

            // ✅ LOOP REGION AWARE: If loop region is set, select only notes within it
            if (loopRegion && loopRegion.start !== undefined && loopRegion.end !== undefined) {
                const notesInRegion = notes.filter(note => {
                    const noteEnd = note.startTime + note.length;
                    // Note overlaps with loop region if:
                    // - Note starts before region ends AND
                    // - Note ends after region starts
                    return note.startTime < loopRegion.end && noteEnd > loopRegion.start;
                });
                select(notesInRegion.map(n => n.id), 'replace');
            } else {
                // No loop region: select all notes
                select(notes.map(n => n.id), 'replace');
            }
            return true;
        }

        // M - mute the selected notes, or bring them back
        if (lowerKey === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
            if (state.selection.size === 0) return false;
            e.preventDefault();
            if (!e.repeat) toggleMute(Array.from(state.selection));
            return true;
        }

        // Delete/Backspace
        if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            if (state.selection.size === 0) return false;
            deleteNotesFromPattern(Array.from(state.selection));
            clearSelection();
            return true;
        }

        // ✅ ARROW KEYS - Move selected notes
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            // Alt + arrows is velocity (handled by the piano roll itself)
            if (state.selection.size > 0 && !(e.altKey && !e.ctrlKey && !e.metaKey)) {
                e.preventDefault();

                const selectedNotes = notes.filter(n => state.selection.has(n.id));
                if (selectedNotes.length === 0) return false;

                // Arrows: a semitone / a grid step. With Shift (or Ctrl/Cmd): an octave / a bar.
                const big = e.shiftKey || e.ctrlKey || e.metaKey;
                let pitchDelta = 0;
                let timeDelta = 0;
                if (e.key === 'ArrowUp') pitchDelta = big ? 12 : 1;
                else if (e.key === 'ArrowDown') pitchDelta = big ? -12 : -1;
                else if (e.key === 'ArrowRight') timeDelta = big ? 16 : (numericSnapValue || 1);
                else timeDelta = -(big ? 16 : (numericSnapValue || 1));

                // Stop the whole group at the edges so chords and rhythms keep their shape
                let low = 127, high = 0, first = Infinity;
                selectedNotes.forEach(n => {
                    low = Math.min(low, n.pitch);
                    high = Math.max(high, n.pitch);
                    first = Math.min(first, n.startTime);
                });
                if (pitchDelta) pitchDelta = Math.max(-low, Math.min(127 - high, pitchDelta));
                if (timeDelta) timeDelta = Math.max(-first, timeDelta);

                if (pitchDelta && selectedNotes.length === 1) {
                    getPreviewManager()?.previewNote?.(selectedNotes[0].pitch + pitchDelta, selectedNotes[0].velocity ?? 100, 0.2);
                }

                // Only update if there's a delta
                if (pitchDelta !== 0 || timeDelta !== 0) {
                    // ✅ COMMAND STACK: Use MoveNotesCommand for arrow key movement
                    const stack = commandStackRef.current;
                    if (stack && activePatternId && currentInstrument) {
                        const originalStates = new Map();
                        const newStates = new Map();

                        selectedNotes.forEach(note => {
                            const newTime = Math.max(0, note.startTime + timeDelta);
                            const newPitch = Math.max(0, Math.min(127, note.pitch + pitchDelta));

                            originalStates.set(note.id, { startTime: note.startTime, pitch: note.pitch });
                            newStates.set(note.id, { startTime: newTime, pitch: newPitch });
                        });

                        const updatePatternStoreFn = (statesMap) => {
                            const freshNotes = useArrangementStore.getState().patterns[activePatternId]?.data?.[currentInstrument.id] || [];
                            const finalNotes = freshNotes.map(note => {
                                const st = statesMap.get(note.id);
                                if (st) {
                                    return { ...note, startTime: st.startTime, time: st.startTime, pitch: st.pitch };
                                }
                                return note;
                            });
                            updatePatternNotes(activePatternId, currentInstrument.id, finalNotes);

                            // EventBus notifications
                            finalNotes.forEach(note => {
                                if (statesMap.has(note.id)) {
                                    EventBus.emit('NOTE_MODIFIED', {
                                        patternId: activePatternId,
                                        instrumentId: currentInstrument.id,
                                        note
                                    });
                                }
                            });
                        };

                        const command = new MoveNotesCommand(
                            Array.from(state.selection),
                            originalStates,
                            newStates,
                            updatePatternStoreFn
                        );
                        stack.execute(command);
                    } else {
                        // Fallback if CommandStack not available
                        const updated = notes.map(note => {
                            if (state.selection.has(note.id)) {
                                const nextStart = Math.max(0, note.startTime + timeDelta);
                                return {
                                    ...note,
                                    pitch: Math.max(0, Math.min(127, note.pitch + pitchDelta)),
                                    startTime: nextStart,
                                    time: nextStart
                                };
                            }
                            return note;
                        });
                        if (activePatternId && currentInstrument) {
                            updatePatternNotes(activePatternId, currentInstrument.id, updated);
                        }
                    }
                    return true;
                }
            }
            return false;
        }

        // Duplicate - Ctrl/Cmd + B (FL Studio style)
        if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
            e.preventDefault();
            duplicateSelection();
            return true;
        }

        // Escape
        if (e.key === 'Escape') {
            e.preventDefault();
            // ✅ Clear time selection and sync with loop region
            if (state.timeRange) {
                dispatch({ type: Action.CLEAR_TIME_SELECT });
            }
            // ✅ Always clear loop region if setLoopRegion is available
            if (setLoopRegion) setLoopRegion(null);

            // ✅ Clear note selection
            clearSelection();
            return true;
        }
        return false; // Event not handled
    }, [keyboardPianoMode, isRecording, notes, state.selection, state.timeRange, dispatch, setLoopRegion, select, clearSelection, deleteNotesFromPattern, copyNotes, cutNotes, pasteNotes, addNotesToPattern, loopRegion, activePatternId, currentInstrument, updatePatternNotes, onNoteActive, duplicateSelection, toggleMute, numericSnapValue]);

    // ✅ RECORDING: Handle keyboard Note Off events
    const _handleKeyUpInternal = useCallback((e) => {
        // ✅ MUSICAL TYPING (Keyboard Piano) - Key Up
        if (keyboardPianoMode) {
            const KEYBOARD_TO_PITCH = {
                'z': 60, 's': 61, 'x': 62, 'd': 63, 'c': 64, 'v': 65, 'g': 66, 'b': 67, 'h': 68, 'n': 69, 'j': 70, 'm': 71,
                'a': 72, 'w': 73, 'f': 74, 'e': 75, 'k': 76, 't': 77, 'l': 78, 'y': 79, ';': 80, 'u': 81, "'": 82, 'o': 83,
                'q': 84, '2': 85, 'r': 86, '3': 87, 'i': 88, '5': 89, 'p': 90, '6': 91, '[': 92, '7': 93, ']': 94, '0': 95,
                '1': 96, '`': 97, '4': 98, '~': 99, '8': 100, '!': 101, '9': 102, '@': 103, '-': 104, '#': 105, '=': 106, '$': 107,
            };

            const key = e.key.toLowerCase();
            const pitch = KEYBOARD_TO_PITCH[key];

            // If it's a piano key and not in input field AND no modifiers
            if (pitch !== undefined && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA' && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();

                // Remove from pressed keys
                pressedKeysRef.current.delete(key);

                // ✅ SOUND PREVIEW: Stop the note
                try {
                    getPreviewManager().stopNote(pitch);
                    // ✅ HIGHLIGHT: Update piano roll highlight (turn off)
                    if (onNoteActive) onNoteActive(null);
                } catch (err) { }

                // ✅ RECORDING: Emit MIDI Note Off event for recording if active
                if (isRecording && typeof window !== 'undefined' && window.dispatchEvent) {
                    window.dispatchEvent(new CustomEvent('midi:keyboardNoteOff', {
                        detail: { pitch, timestamp: performance.now() }
                    }));
                }
                return true;
            }
        }
        return false; // Event not handled
    }, [isRecording, keyboardPianoMode, onNoteActive]);

    // Release any held musical-typing notes on blur, unmount, or mode off (prevents stuck notes!)
    useEffect(() => {
        const releaseAllHeldKeys = () => {
            if (pressedKeysRef.current.size === 0) return;
            const pm = getPreviewManager();
            const KEYBOARD_TO_PITCH = {
                'z': 60, 's': 61, 'x': 62, 'd': 63, 'c': 64, 'v': 65, 'g': 66, 'b': 67, 'h': 68, 'n': 69, 'j': 70, 'm': 71,
                'a': 72, 'w': 73, 'f': 74, 'e': 75, 'k': 76, 't': 77, 'l': 78, 'y': 79, ';': 80, 'u': 81, "'": 82, 'o': 83,
                'q': 84, '2': 85, 'r': 86, '3': 87, 'i': 88, '5': 89, 'p': 90, '6': 91, '[': 92, '7': 93, ']': 94, '0': 95,
                '1': 96, '`': 97, '4': 98, '~': 99, '8': 100, '!': 101, '9': 102, '@': 103, '-': 104, '#': 105, '=': 106, '$': 107,
            };
            pressedKeysRef.current.forEach((k) => {
                const pitch = KEYBOARD_TO_PITCH[k];
                if (pitch !== undefined) {
                    try { pm?.stopNote?.(pitch); } catch {}
                }
            });
            pressedKeysRef.current.clear();
            if (onNoteActive) onNoteActive(null);
        };

        if (!keyboardPianoMode) {
            releaseAllHeldKeys();
        }
        window.addEventListener('blur', releaseAllHeldKeys);
        return () => {
            window.removeEventListener('blur', releaseAllHeldKeys);
            releaseAllHeldKeys();
        };
    }, [keyboardPianoMode, getPreviewManager, onNoteActive]);

    // Clear stale selection/timeRange when switching active pattern or instrument
    useEffect(() => {
        dispatch({ type: Action.CLEAR_SELECTION });
        dispatch({ type: Action.CLEAR_TIME_SELECT });
    }, [activePatternId, currentInstrument?.id]);

    // ✅ KEYBOARD SHORTCUTS REGISTRATION
    // Use CONTEXTUAL priority (50) for editing shortcuts so we don't hijack Arrangement/Mixer/CC Lanes,
    // and only intercept when Musical Typing is active OR Piano Roll is focused/active!
    useEffect(() => {
        const isPianoRollActiveOrFocused = (e) => {
            if (keyboardPianoMode) return true;
            const target = e?.target;
            if (target instanceof Element && target.closest('.piano-roll-v7, .piano-roll-container, [data-panel="piano-roll"]')) {
                return true;
            }
            const activeEl = document.activeElement;
            if (activeEl instanceof Element && activeEl.closest('.piano-roll-v7, .piano-roll-container, [data-panel="piano-roll"]')) {
                return true;
            }
            // If focus is in another specific panel (arrangement, mixer, channel-rack), don't hijack!
            if (activeEl instanceof Element && activeEl.closest('.arrangement-panel-v2, .mixer-panel, .channel-rack-container')) {
                return false;
            }
            return true;
        };

        ShortcutManager.registerContext('PIANO_ROLL_V3', keyboardPianoMode ? SHORTCUT_PRIORITY.MUSICAL_TYPING : SHORTCUT_PRIORITY.CONTEXTUAL, {
            onKeyDown: (e) => {
                if (!isPianoRollActiveOrFocused(e)) return false;
                return _handleKeyDownInternal(e);
            },
            onKeyUp: (e) => _handleKeyUpInternal(e)
        });
        return () => ShortcutManager.unregisterContext('PIANO_ROLL_V3');
    }, [_handleKeyDownInternal, _handleKeyUpInternal, keyboardPianoMode]);

    return {
        // State
        selectedNoteIds: state.selection,
        hoveredNoteId: state.hover,
        cursorState: state.cursor,
        dragState: state.drag,
        resizeState: state.resize,
        areaSelection: state.areaSelect,

        // Stub - compatibility
        selectionArea: state.areaSelect,
        isSelectingArea: state.mode === Mode.AREA_SELECT,
        isSelectingTimeRange: !!state.timeRange,
        timeRangeSelection: state.timeRange,
        previewNote: null,
        slicePreview: null,
        sliceRange: null,
        contextMenuState: null,

        // Handlers
        handleMouseDown,
        handleMouseMove,
        handleMouseUp,
        handleKeyDown: (e) => _handleKeyDownInternal(e),
        handleKeyUp: (e) => _handleKeyUpInternal(e),
        handleWheel: useCallback((e) => {
            // ✅ UX FIX 2: Shift + wheel: Change duration of hovered or selected notes
            if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                const coords = getCoordinatesFromEvent(e);
                const foundNote = findNoteAtPosition(coords);

                if (foundNote || state.selection.size > 0) {
                    const delta = -e.deltaY; // Positive = scroll up = increase
                    const step = 0.25; // 1/16th step increment
                    const change = delta > 0 ? step : -step;

                    if (foundNote && !state.selection.has(foundNote.id)) {
                        const baseLen = foundNote.visualLength ?? foundNote.length ?? 1;
                        const newLength = Math.max(0.25, baseLen + change);
                        rememberNoteIntent({ length: newLength });
                        _updateNote(foundNote.id, { length: newLength, visualLength: newLength });
                        return true;
                    } else if (state.selection.size > 0) {
                        const selectedNoteIds = Array.from(state.selection);
                        const updatesMap = new Map();
                        let lastUpdatedLen = null;
                        selectedNoteIds.forEach(noteId => {
                            const note = notes.find(n => n.id === noteId);
                            if (note) {
                                const baseLen = note.visualLength ?? note.length ?? 1;
                                const newLength = Math.max(0.25, baseLen + change);
                                lastUpdatedLen = newLength;
                                updatesMap.set(noteId, { length: newLength, visualLength: newLength });
                            }
                        });
                        if (updatesMap.size > 0) {
                            if (lastUpdatedLen !== null) {
                                rememberNoteIntent({ length: lastUpdatedLen });
                            }
                            _updateNotes(updatesMap);
                        }
                        return true; // Event handled
                    }
                }
            }

            // Alt + wheel: Change volume of selected notes
            // Note: preventDefault() is called in parent component (PianoRoll.jsx) using manual event listener
            if (e.altKey && state.selection.size > 0) {
                const delta = -e.deltaY; // Positive = scroll up = increase
                const step = e.shiftKey ? 1 : 5; // Shift = fine adjustment (1), normal (5)
                const change = delta > 0 ? step : -step;

                // ✅ FIX: Use batch update function to update all selected notes at once
                const selectedNoteIds = Array.from(state.selection);
                updateNotesVelocity(selectedNoteIds, change);

                return true; // Event handled
            }

            return false; // Event not handled, allow viewport scroll
        }, [state.selection, updateNotesVelocity, getCoordinatesFromEvent, findNoteAtPosition, notes, _updateNote, _updateNotes, rememberNoteIntent]),

        // Selection
        selectNote: select,
        deselectAll: clearSelection,
        brushNoteTemplate,
        resetNoteLengthIntent,

        // Operations
        updateNote,
        deleteNotes,
        cutNotes,
        copyNotes,
        pasteNotes,
        updateNoteVelocity,
        updateNotesVelocity, // ✅ BATCH: Update multiple notes velocity at once
        setNotesVelocityBatch, // ✅ BATCH: Live drag preview + single undo commit
        quantizeNotes,
        duplicateSelection,
        undo: () => (commandStackRef.current || getCommandStack()).undo(),
        redo: () => (commandStackRef.current || getCommandStack()).redo(),
        canUndo: (commandStackRef.current || getCommandStack()).canUndo(),
        canRedo: (commandStackRef.current || getCommandStack()).canRedo(),

        // Data
        notes,

        // Debug
        __version: VERSION,
        __state: DEBUG ? state : undefined
    };
}

export default useNoteInteractionsV3;
