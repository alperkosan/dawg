import { clampVelocity, velocityOf } from '@/lib/utils/velocity';
import { inRackOrder } from '@/lib/utils/channelOrder';
import React, { useRef, useEffect, useLayoutEffect, useState, useMemo, useCallback } from 'react';
import { BASE_STEP_WIDTH, MAX_ZOOM_X, MAX_ZOOM_Y, usePianoRollEngine } from './usePianoRollEngine';
import { followsSession } from '@/features/sessions/useSessions';
import { useSessionGrid } from '@/features/sessions/sharedView';
import { useNoteInteractionsV3 } from './hooks/useNoteInteractionsV3'; // ✅ V3 ACTIVE
import { usePatternRuler } from './hooks/usePatternRuler';
import { snapSteps } from './utils/gridLines';
import { MarkerEditor } from '@/components/timeline/MarkerEditor';
import { ViewBar } from '@/components/timeline/ViewBar';
import { ScaleCorner } from '@/components/timeline/ScaleCorner';
import { leastShown, patternSpan, visibleRange } from '@/lib/ui/viewRange';
import { ink } from '@/lib/rendering/themeInk';
import { neighbourMarker, newMarker, patternMarkers } from '@/lib/utils/markers';
import { clipPlace, patternSegments, songStepAt } from '@/lib/utils/clipPlace';
import { useArrangementTexts } from '@/features/arrangement_v2/arrangementTexts';
import { drawPianoRollBackground, drawPianoRollForeground, drawPlayhead } from './renderer';
import { uiUpdateManager, UPDATE_PRIORITIES, UPDATE_FREQUENCIES } from '@/lib/core/UIUpdateManager';
import { performanceMonitor } from '@/utils/PerformanceMonitor';
import Toolbar from './components/Toolbar';
import VelocityLane, { VELOCITY_TOOL_TYPES } from './components/VelocityLane';
import { noteControls } from '@/lib/audio/noteExpression';
import CCLanes from './components/CCLanes';
import { FIRST_PAD, PAD_COUNT } from '@/lib/audio/instruments/sample/pads';
import NotePropertiesPanel from './components/NotePropertiesPanel';
import ShortcutsPanel from './components/ShortcutsPanel';
// Removed: ScaleSelectorPanel - scale highlighting is now always enabled with default C Major
import { usePanelsStore } from '@/store/usePanelsStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useShallow } from 'zustand/react/shallow';
import { getToolManager, TOOL_TYPES, TOOL_SHORTCUTS } from './lib/tools/PianoRollToolManager';
import { getCommandStack, ReplaceCommand, SetLoopCommand } from './lib/tools/CommandStack';
import { loadPianoRollPrefs, savePianoRollPrefs } from './lib/pianoRollPrefs';
import { ghostChannels, repeatsOf } from './utils/ghostNotes';
import { useLocale } from '@/store/useLocaleStore';
import { useRollTouch } from './hooks/useRollTouch';
import { useCompactStudio } from '@/hooks/useCompactStudio';
import { Mic, Plus } from 'lucide-react';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { getScaleSystem } from '@/lib/music/ScaleSystem';
import { patternSteps } from '@/lib/automation/automationValues';
import EventBus from '@/lib/core/EventBus.js';
import { getPreviewManager } from '@/lib/audio/preview';
import { PANEL_IDS } from '@/config/constants';
import { useMidiRecording } from './hooks/useMidiRecording';
import { HumLayer } from './hum/HumLayer';
import { HumStrip } from './hum/HumStrip';
import { useHum } from './hum/useHum';
import { useTypedNotes } from '@/hooks/useTypedNotes';
import { MIDIRecorder } from '@/lib/midi/MIDIRecorder';
import { CountInOverlay } from '@/components/midi/CountInOverlay';
import { CURSORS, getCursorCssValue } from '@/lib/ui/cursorSystem';
import { AudioContextService } from '@/lib/services/AudioContextService';
// ✅ REMOVED: Complex cursor manager - using simple CSS cursors now
// ✅ NEW TIMELINE SYSTEM
import { useTimelineStore } from '@/store/TimelineStore';
import TimelineCoordinateSystem from '@/lib/timeline/TimelineCoordinateSystem';
import TimelineRenderer from './renderers/timelineRenderer';
import './PianoRoll_v5.css';

const KEYBOARD_WIDTH = 80;
const RULER_HEIGHT = 30;

const resizeCanvasToDisplay = (canvas, ctx) => {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    // Whole pixels, or the browser stretches the drawing and blurs it
    const scaledWidth = Math.round(width * dpr);
    const scaledHeight = Math.round(height * dpr);

    if (canvas.width !== scaledWidth || canvas.height !== scaledHeight) {
        canvas.width = scaledWidth;
        canvas.height = scaledHeight;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width, height };
};

const clampRectToViewport = (rect, viewportWidth, viewportHeight) => {
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;

    const x = Math.max(0, rect.x);
    const y = Math.max(0, rect.y);
    const right = Math.min(viewportWidth, rect.x + rect.width);
    const bottom = Math.min(viewportHeight, rect.y + rect.height);

    if (right <= x || bottom <= y) return null;

    return {
        x,
        y,
        width: right - x,
        height: bottom - y
    };
};

const expandRect = (rect, padding = 12) => ({
    x: rect.x - padding,
    y: rect.y - padding,
    width: rect.width + padding * 2,
    height: rect.height + padding * 2
});

const clearCanvasRef = (canvasRef) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
};

const noteToScreenRect = (note, viewport, dimensions) => {
    if (!note || !dimensions?.stepWidth || !dimensions?.keyHeight || !viewport) return null;

    const stepWidth = dimensions.stepWidth;
    const keyHeight = dimensions.keyHeight;
    const scrollX = viewport.scrollX || 0;
    const scrollY = viewport.scrollY || 0;
    const startTime = note.startTime ?? 0;
    const pitch = note.pitch ?? 0;
    const visualLength = note.visualLength ?? note.length ?? 0.25;

    const x = KEYBOARD_WIDTH + (startTime * stepWidth - scrollX);
    const y = RULER_HEIGHT + ((127 - pitch) * keyHeight - scrollY);
    const width = Math.max(1, visualLength * stepWidth);
    const height = Math.max(1, keyHeight);

    return { x, y, width, height };
};

const computeDragDirtyRegion = (dragState, viewport, dimensions, notesById, snapValue) => {
    if (!dragState || !dragState.noteIds || dragState.noteIds.length === 0) return null;
    if (!viewport || !dimensions || !notesById) return null;

    const rects = [];
    const { noteIds, originalNotes, currentDelta = {}, resizeHandle } = dragState;
    const deltaTime = currentDelta.deltaTime || 0;
    const deltaPitch = currentDelta.deltaPitch || 0;
    const snap = typeof snapValue === 'number' && snapValue > 0 ? snapValue : null;

    const getBaseNote = (noteId) => {
        const live = notesById.get(noteId);
        const original = originalNotes?.get(noteId);
        if (!live && !original) return null;
        return {
            startTime: original?.startTime ?? live?.startTime ?? 0,
            pitch: original?.pitch ?? live?.pitch ?? 0,
            length: original?.length ?? live?.length ?? 0.25,
            visualLength: original?.visualLength ?? live?.visualLength ?? original?.length ?? live?.length ?? 0.25
        };
    };

    noteIds.forEach(noteId => {
        const base = getBaseNote(noteId);
        if (!base) return;

        rects.push(noteToScreenRect(base, viewport, dimensions));

        const mutated = { ...base };
        if (dragState.type === 'moving') {
            // deltaTime is already symmetrically snapped in useNoteInteractionsV3
            mutated.startTime = Math.max(0, base.startTime + deltaTime);
            mutated.pitch = Math.max(0, Math.min(127, base.pitch + deltaPitch));
        } else if (dragState.type === 'resizing') {
            const minLength = snap || 0.25;
            const originalEnd = base.startTime + (base.visualLength || base.length);

            if (resizeHandle === 'left') {
                let newStart = base.startTime + deltaTime;
                if (snap) newStart = Math.round(newStart / snap) * snap;
                newStart = Math.max(0, newStart);
                const newLength = Math.max(minLength, originalEnd - newStart);
                mutated.startTime = newStart;
                mutated.visualLength = newLength;
                mutated.length = newLength;
            } else {
                let newEnd = originalEnd + deltaTime;
                if (snap) newEnd = Math.round(newEnd / snap) * snap;
                const newLength = Math.max(minLength, newEnd - base.startTime);
                mutated.visualLength = newLength;
                mutated.length = newLength;
            }
        }

        rects.push(noteToScreenRect(mutated, viewport, dimensions));
    });

    const filtered = rects.filter(Boolean);
    if (!filtered.length) return null;

    const union = filtered.reduce(
        (acc, rect) => ({
            minX: Math.min(acc.minX, rect.x),
            minY: Math.min(acc.minY, rect.y),
            maxX: Math.max(acc.maxX, rect.x + rect.width),
            maxY: Math.max(acc.maxY, rect.y + rect.height)
        }),
        { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    );

    if (!isFinite(union.minX) || !isFinite(union.minY) || !isFinite(union.maxX) || !isFinite(union.maxY)) {
        return null;
    }

    const padded = expandRect({
        x: union.minX,
        y: union.minY,
        width: union.maxX - union.minX,
        height: union.maxY - union.minY
    }, 24);

    return clampRectToViewport(padded, viewport.width, viewport.height);
};

const selectPianoRollVisibility = (state) => {
    const panel = state.panels?.[PANEL_IDS.PIANO_ROLL];
    if (!panel) return true;
    const isOpen = panel.isOpen && !panel.isMinimized;
    if (!isOpen) return false;
    if (state.behindFullscreen?.includes(PANEL_IDS.PIANO_ROLL)) {
        return false;
    }
    return true;
};

function PianoRoll({ isVisible: panelVisibleProp = true }) {
    const containerRef = useRef(null);
    const gridCanvasRef = useRef(null);
    const notesCanvasRef = useRef(null);
    const playheadCanvasRef = useRef(null); // NEW: Separate playhead layer
    const backgroundDirtyRef = useRef(true);
    const notesDirtyRef = useRef(true);
    const notesDirtyRegionRef = useRef(null);

    const markBackgroundDirty = useCallback(() => {
        backgroundDirtyRef.current = true;
    }, []);

    const markNotesDirty = useCallback((clipRegion) => {
        if (!clipRegion) {
            notesDirtyRegionRef.current = null;
        } else if (!notesDirtyRegionRef.current) {
            notesDirtyRegionRef.current = { ...clipRegion };
        } else {
            const current = notesDirtyRegionRef.current;
            const minX = Math.min(current.x, clipRegion.x);
            const minY = Math.min(current.y, clipRegion.y);
            const maxX = Math.max(current.x + current.width, clipRegion.x + clipRegion.width);
            const maxY = Math.max(current.y + current.height, clipRegion.y + clipRegion.height);
            notesDirtyRegionRef.current = {
                x: minX,
                y: minY,
                width: maxX - minX,
                height: maxY - minY
            };
        }
        notesDirtyRef.current = true;
    }, []);

    // ✅ UNIFIED TRANSPORT SYSTEM - Get playback controls first
    const playbackMode = usePlaybackStore(state => state.playbackMode);
    const isPlaying = usePlaybackStore(state => state.isPlaying);
    const restingStep = usePlaybackStore(state => state.isPlaying ? null : state.currentStep);
    const setTransportPosition = usePlaybackStore(state => state.setTransportPosition);
    const followPlayheadMode = usePlaybackStore(state => state.followPlayheadMode);
    const bpm = usePlaybackStore(state => state.bpm);

    const { t } = useLocale();
    const initialPrefsRef = useRef(null);
    if (!initialPrefsRef.current) {
        initialPrefsRef.current = loadPianoRollPrefs();
    }
    const initialPrefs = initialPrefsRef.current;

    // Pass transport position setter + saved snap/zoom to engine
    const contentEndRef = useRef(0);
    const { snapValue, setSnapValue: setEngineSnapValue, ...engine } = usePianoRollEngine(containerRef, {
        setTransportPosition,
        initialSnapValue: initialPrefs.snapValue,
        initialZoomX: initialPrefs.zoomX,
        initialZoomY: initialPrefs.zoomY,
        contentEndRef,
    });

    const setSnapValue = useCallback((nextSnap) => {
        setEngineSnapValue(nextSnap);
        savePianoRollPrefs({ snapValue: nextSnap });
    }, [setEngineSnapValue]);

    // ✅ Store engine ref for avoiding stale closure (used by timeline and playhead)
    const engineRef = useRef(engine);
    useLayoutEffect(() => {
        engineRef.current = engine;
        markBackgroundDirty();
        markNotesDirty();
    }, [engine, markBackgroundDirty, markNotesDirty]);

    const requestViewportUpdate = useCallback((values) => {
        const engineInstance = engineRef.current;
        if (!engineInstance?.eventHandlers?.updateViewport) return;
        engineInstance.eventHandlers.updateViewport(values);
    }, []);

    // Toolbar state (hydrated from persisted user prefs)
    const [activeTool, setActiveTool] = useState(() => getToolManager().getActiveTool());
    const [historyInfo, setHistoryInfo] = useState(() => getCommandStack().getHistoryInfo());

    // ✅ PHASE 1: Velocity lane tool state
    const [velocityTool, setVelocityTool] = useState(VELOCITY_TOOL_TYPES.SELECT);
    const velocityBrushSize = 2; // Brush size in steps
    const [showVelocityLane, setShowVelocityLaneState] = useState(initialPrefs.showVelocityLane);

    // Performance monitoring (hidden by default; toggle with Ctrl+Shift+D)
    const [fps, setFps] = useState(60);
    const [showPerf, setShowPerf] = useState(false);
    const [qualityLevel, setQualityLevel] = useState('high');

    // ✅ GHOST PLAYHEAD STATE
    const [ghostPosition, setGhostPosition] = useState(null);

    // Get data from persistent stores
    const pianoRollInstrumentId = usePanelsStore(state => state.pianoRollInstrumentId);
    const storeVisibility = usePanelsStore(selectPianoRollVisibility);
    const isPianoRollVisible = panelVisibleProp && storeVisibility;
    const allInstruments = useInstrumentsStore(state => state.instruments), channelOrder = useInstrumentsStore(state => state.channelOrder);
    const instruments = useMemo(() => inRackOrder(allInstruments, channelOrder), [allInstruments, channelOrder]); // listed as in the rack
    // ✅ Optimized Store access
    const activePatternId = useArrangementStore(state => state.activePatternId);
    const patterns = useArrangementStore(state => state.patterns);

    const currentInstrument = useMemo(() => {
        if (!instruments.length) return null;
        if (pianoRollInstrumentId) {
            const found = instruments.find(inst => inst.id === pianoRollInstrumentId);
            if (found) return found;
        }
        if (initialPrefs.lastInstrumentId) {
            const remembered = instruments.find(inst => inst.id === initialPrefs.lastInstrumentId);
            if (remembered) return remembered;
        }
        return instruments[0] || null;
    }, [instruments, pianoRollInstrumentId, initialPrefs.lastInstrumentId]);

    const pads = currentInstrument?.pads; // a drum kit names its keys
    const homePitch = pads ? FIRST_PAD + PAD_COUNT / 2 : 60;

    // Same colour as the channel rack: the mixer channel's, else the instrument's own
    const noteColor = useMixerStore(state =>
        state.mixerTracks?.find(track => track.id === currentInstrument?.mixerTrackId)?.color
    ) || currentInstrument?.color || null;
    const coloredInstrument = useMemo(
        () => currentInstrument && { ...currentInstrument, color: noteColor },
        [currentInstrument, noteColor]
    );

    // Auto-sync store when Piano Roll opens without an explicitly chosen instrument
    useEffect(() => {
        if (!currentInstrument) return;
        if (pianoRollInstrumentId !== currentInstrument.id) {
            usePanelsStore.setState({ pianoRollInstrumentId: currentInstrument.id });
        }
        if (!usePanelsStore.getState().sharingSession) savePianoRollPrefs({ lastInstrumentId: currentInstrument.id });
    }, [currentInstrument, pianoRollInstrumentId]);

    // Subscribe to CommandStack for live Undo / Redo toolbar state
    useEffect(() => {
        const stack = getCommandStack();
        setHistoryInfo(stack.getHistoryInfo());
        return stack.subscribe((info) => setHistoryInfo(info));
    }, []);

    // Persist viewport zoomX & zoomY when user zooms with Ctrl+Wheel / Ctrl+Alt+Wheel (debounced)
    const liveZoomX = engine.viewport?.zoomX || 1.0;
    const liveZoomY = engine.viewport?.zoomY || 1.0;
    useEffect(() => {
        const timer = setTimeout(() => {
            if (usePanelsStore.getState().sharingSession) return;
            savePianoRollPrefs({
                zoomX: Number(liveZoomX.toFixed(2)),
                zoomY: Number(liveZoomY.toFixed(2)),
            });
        }, 300);
        return () => clearTimeout(timer);
    }, [liveZoomX, liveZoomY]);

    // What the other instruments play in this pattern, shown under the edited notes
    const [showGhostNotes, setShowGhostNotes] = useState(initialPrefs.showGhostNotes);
    const toggleGhostNotes = useCallback(() => {
        savePianoRollPrefs({ showGhostNotes: !showGhostNotes });
        setShowGhostNotes(!showGhostNotes);
    }, [showGhostNotes]);
    const mutedTracks = useMixerStore(state => state.mutedChannels);
    const trackColors = useMixerStore(useShallow(state =>
        Object.fromEntries((state.mixerTracks || []).map(track => [track.id, track.color]))
    ));
    const patternData = patterns?.[activePatternId]?.data;
    // and, behind them as well, what this one repeats by itself (lib/audio/rowCycles)
    const openPattern = patterns?.[activePatternId];
    const ghosts = useMemo(() => {
        const own = repeatsOf(openPattern, instruments, currentInstrument, trackColors);
        return [...own, ...(showGhostNotes ? ghostChannels(patternData, instruments, currentInstrument?.id, mutedTracks, trackColors) : [])];
    }, [showGhostNotes, openPattern, patternData, instruments, currentInstrument, mutedTracks, trackColors]);
    useEffect(() => markBackgroundDirty(), [ghosts, markBackgroundDirty]);

    // Compute per-instrument note counts for Instrument Switcher dropdown
    const noteCountByInstrument = useMemo(() => {
        const activePat = activePatternId ? patterns?.[activePatternId] : null;
        const data = activePat?.data || {};
        const counts = {};
        Object.entries(data).forEach(([instId, list]) => {
            counts[instId] = Array.isArray(list) ? list.length : 0;
        });
        return counts;
    }, [activePatternId, patterns]);

    const activePatternName = useMemo(() => {
        const activePat = activePatternId ? patterns?.[activePatternId] : null;
        return activePat?.name || activePatternId || 'Pattern 1';
    }, [activePatternId, patterns]);

    // The part of this pattern that is repeated, { start, end } in steps
    const loopRegion = useArrangementStore((state) => state.patterns[activePatternId]?.settings?.loop) || null;
    const setLoopRegion = useCallback((loop) => useArrangementStore.getState().setPatternLoop(activePatternId, loop), [activePatternId]);
    // One step to undo; a drag shows the loop on its way and becomes a step when it ends
    const rememberLoop = useCallback((before, after) => {
        if (before?.start === after?.start && before?.end === after?.end) return;
        getCommandStack().execute(new SetLoopCommand(before, after, setLoopRegion));
    }, [setLoopRegion]);
    const endLoopDrag = useCallback((before) => {
        rememberLoop(before, useArrangementStore.getState().patterns[activePatternId]?.settings?.loop || null);
    }, [activePatternId, rememberLoop]);
    const loopEnabled = usePlaybackStore((state) => state.loopEnabled);

    // Names for places in this pattern
    const timelineTexts = useArrangementTexts();
    const markers = useArrangementStore((state) => patternMarkers(state.patterns[activePatternId]));
    const [editedMarker, setEditedMarker] = useState(null); // { id, x, y }
    const changeMarkers = useCallback((change, description) => {
        const before = patternMarkers(useArrangementStore.getState().patterns[activePatternId]);
        const put = (list) => useArrangementStore.getState().setPatternMarkers(activePatternId, list);
        getCommandStack().execute(new ReplaceCommand(before, change(before), put, description));
    }, [activePatternId]);
    const addMarker = useCallback((time) => {
        const marker = newMarker(time, timelineTexts.marker.numbered(markers.length + 1));
        changeMarkers((list) => [...list, marker], 'Add marker');
        return marker.id;
    }, [changeMarkers, markers.length, timelineTexts]);
    const updateMarker = useCallback((id, changes) => {
        changeMarkers((list) => list.map((m) => (m.id === id ? { ...m, ...changes } : m)), 'Change marker');
    }, [changeMarkers]);
    const openedClipId = usePanelsStore(state => state.pianoRollClipId);
    const clips = useArrangementStore(state => playbackMode === 'song' ? state.arrangementClips : null);
    const tracks = useArrangementStore(state => playbackMode === 'song' ? state.arrangementTracks : null);
    const pattern = patterns[activePatternId];
    const segments = useMemo(() => clips && patternSegments(clips, tracks, activePatternId, pattern),
        [clips, tracks, activePatternId, pattern]);

    // One clock for the canvas, follow and gestures. The store's playing tick is throttled to 10 Hz.
    const patternPlace = useCallback(() => {
        const live = window.audioEngine?.transport?.getCurrentStep?.();
        const step = Number.isFinite(live) ? live : usePlaybackStore.getState().currentStep;
        return segments ? clipPlace(segments, step, openedClipId) : { step };
    }, [segments, openedClipId]);
    const seekRuler = (step) => {
        if (followsSession()) return;
        const place = patternPlace();
        const playback = usePlaybackStore.getState();
        if (!place?.segment) return playback.seekPattern(step);
        const target = songStepAt(place, step);
        if (target !== null) return playback.seekSongClip(target);
    };
    const markPlayhead = () => {
        const grid = snapSteps(snapValue);
        const at = patternPlace()?.step ?? 0;
        addMarker(grid > 0 ? Math.round(at / grid) * grid : at);
    };
    const goToMarker = (forward) => {
        const target = neighbourMarker(markers, patternPlace()?.step ?? 0, forward);
        if (target) seekRuler(target.time);
    };

    // ✅ SHORTCUTS PANEL STATE
    const [showShortcuts, setShowShortcuts] = useState(false);

    // ✅ PHASE 2: CC LANES STATE
    const [showCCLanes, setShowCCLanesState] = useState(initialPrefs.showCCLanes);

    // ✅ PHASE 2: NOTE PROPERTIES PANEL STATE
    const [showNoteProperties, setShowNotePropertiesState] = useState(initialPrefs.showNoteProperties);
    const [propertiesPanelCollapsed, setPropertiesPanelCollapsed] = useState(false);

    const setShowVelocityLane = useCallback((val) => {
        setShowVelocityLaneState(prev => {
            const next = typeof val === 'function' ? val(prev) : val;
            savePianoRollPrefs({ showVelocityLane: next });
            return next;
        });
    }, []);

    const setShowCCLanes = useCallback((val) => {
        setShowCCLanesState(prev => {
            const next = typeof val === 'function' ? val(prev) : val;
            savePianoRollPrefs({ showCCLanes: next });
            return next;
        });
    }, []);

    const setShowNoteProperties = useCallback((val) => {
        setShowNotePropertiesState(prev => {
            const next = typeof val === 'function' ? val(prev) : val;
            savePianoRollPrefs({ showNoteProperties: next });
            return next;
        });
    }, []);

    // ✅ SCALE HIGHLIGHTING STATE (hydrated from user prefs)
    const [scaleVersion, setScaleVersion] = useState(0);
    const [scaleHighlightEnabled, setScaleHighlightEnabledState] = useState(initialPrefs.scaleHighlightEnabled);

    const setScaleHighlightEnabled = useCallback((val) => {
        setScaleHighlightEnabledState(prev => {
            const next = typeof val === 'function' ? val(prev) : val;
            savePianoRollPrefs({ scaleHighlightEnabled: next });
            return next;
        });
    }, []);

    // Get singleton instance
    const scaleSystem = getScaleSystem();

    // The scale belongs to the project; one that has none starts with the last scale the user picked
    useEffect(() => {
        const follow = () => {
            if (scaleSystem.getScale()) {
                setScaleVersion(v => v + 1);
                return;
            }
            const { scaleRoot, scaleType } = loadPianoRollPrefs();
            scaleSystem.setScale(scaleRoot, scaleType); // calls back with the scale in place
        };
        const stop = scaleSystem.onChange(follow);
        follow();
        return stop;
    }, [scaleSystem]);

    // ✅ MIDI RECORDING STATE
    // ✅ MIDI RECORDING HOOK
    const {
        isRecording,
        isCountingIn,
        countInBars,
        toggleRecording,
        setIsCountingIn
    } = useMidiRecording({
        currentInstrument,
        loopRegion,
        loopEnabled
    });


    // ✅ Listen for double-click events to open Note Properties Panel
    useEffect(() => {
        const handleOpenNoteProperties = () => {
            setShowNoteProperties(true);
            setPropertiesPanelCollapsed(false);
        };

        EventBus.on('pianoRoll:openNoteProperties', handleOpenNoteProperties);
        return () => EventBus.off('pianoRoll:openNoteProperties', handleOpenNoteProperties);
    }, []);

    // ✅ KEYBOARD PIANO MODE STATE (settings persisted)
    const keyboardPianoMode = usePlaybackStore(state => state.keyboardPianoMode);
    const setKeyboardPianoMode = usePlaybackStore(state => state.setKeyboardPianoMode);
    const [keyboardPianoSettings, setKeyboardPianoSettingsState] = useState(initialPrefs.keyboardPianoSettings);
    const setKeyboardPianoSettings = useCallback((nextSettings) => {
        setKeyboardPianoSettingsState(nextSettings);
        savePianoRollPrefs({ keyboardPianoSettings: nextSettings });
    }, []);

    // ✅ REMOVED: Cursor manager state - using simple CSS cursors now

    // ✅ TIMELINE SYSTEM STATE
    // timelineStore call removed as it's passed to constructors
    const [timelineRenderer, setTimelineRenderer] = useState(null);

    // ✅ TIMELINE SYSTEM - Initialize timeline infrastructure
    useEffect(() => {
        const coordinateSystem = new TimelineCoordinateSystem(useTimelineStore);
        const renderer = new TimelineRenderer(useTimelineStore, coordinateSystem);

        setTimelineRenderer(renderer);

        // Initialize with default time signature and tempo
        // (already set in TimelineStore defaults)

        console.log('🎵 Timeline System initialized');

        return () => {
            // Cleanup if needed
            coordinateSystem.clearCache();
        };
    }, []);

    // ✅ PHASE 1: Follow Playhead Mode - Auto-scroll during playback
    const userInteractionRef = useRef(false);
    const holdFollowRef = useRef(null);

    const follow = useCallback((step) => {
        if (followPlayheadMode === 'OFF' || userInteractionRef.current || followsSession()) return;
        const { viewport, dimensions, eventHandlers } = engineRef.current;
        const width = viewport.width - KEYBOARD_WIDTH;
        if (width <= 0) return;
        const x = step * dimensions.stepWidth;
        let scrollX = viewport.scrollX;
        if (followPlayheadMode === 'CONTINUOUS') {
            const centered = Math.max(0, x - width / 2);
            if (Math.abs(scrollX - centered) > 100) scrollX = centered;
        } else if (followPlayheadMode === 'PAGE' && (x < scrollX || x > scrollX + width * 0.8)) {
            // Jump straight to the sounding page even after a large offset or a loop wrap.
            scrollX = Math.max(0, x - width * 0.1);
        }
        if (scrollX !== viewport.scrollX) eventHandlers.updateViewport({ scrollX, smooth: false });
    }, [followPlayheadMode]);

    // Track user interaction to pause follow mode temporarily
    useEffect(() => {
        let resumeTimer = 0; // counts from the last move of the hand, not from the first
        const handleUserScroll = () => {
            userInteractionRef.current = true;
            clearTimeout(resumeTimer);
            resumeTimer = setTimeout(() => {
                userInteractionRef.current = false;
            }, 2000);
        };

        holdFollowRef.current = handleUserScroll;

        const container = containerRef.current;
        if (container) {
            container.addEventListener('wheel', handleUserScroll);
            container.addEventListener('mousedown', handleUserScroll);
            return () => {
                clearTimeout(resumeTimer);
                container.removeEventListener('wheel', handleUserScroll);
                container.removeEventListener('mousedown', handleUserScroll);
            };
        }
    }, []);

    // ✅ REMOVED: Complex cursor manager - using simple CSS cursors now

    // ✅ TOOL MANAGER - Subscribe to tool changes
    useEffect(() => {
        const toolManager = getToolManager();

        // Set initial tool
        setActiveTool(toolManager.getActiveTool());

        // Subscribe to tool changes
        const unsubscribe = toolManager.subscribe((event, data) => {
            if (event === 'tool-changed') {
                setActiveTool(data.tool);
            }
        });

        return unsubscribe;
    }, []);

    useEffect(() => {
        const interval = setInterval(() => {
            const metrics = performanceMonitor.getMetrics();
            setFps(metrics.currentFps);
        }, 100); // Update FPS display 10 times per second

        return () => clearInterval(interval);
    }, []);

    // ⚡ ADAPTIVE PERFORMANCE: Listen for quality changes
    useEffect(() => {
        const handleQualityChange = (event) => {
            const { quality } = event.detail;
            setQualityLevel(quality);
        };

        window.addEventListener('ui-quality-change', handleQualityChange);
        return () => window.removeEventListener('ui-quality-change', handleQualityChange);
    }, []);


    // ✅ Setup PreviewManager to use AudioEngine's instrument directly
    useEffect(() => {
        if (!currentInstrument) return;

        let cancelled = false;

        const setupPreview = async () => {
            // ... logic refactored to use AudioEngineGlobal if possible
            // For now, restoring context
            try {
                // Dynamic import to avoid circular dep if needed, or just cleaner
                const { getPreviewManager } = await import('@/lib/audio/preview');
                const { AudioEngineGlobal } = await import('@/lib/core/AudioEngineGlobal');

                if (cancelled) return;

                const audioEngine = AudioEngineGlobal.get();
                if (audioEngine?.audioContext) {
                    const previewManager = getPreviewManager(audioEngine.audioContext, audioEngine);
                    await previewManager.setInstrument(currentInstrument);
                }
            } catch (err) {
                if (!cancelled) console.error('Failed to setup preview:', err);
            }
        };

        setupPreview();

        return () => {
            cancelled = true;
        };
    }, [currentInstrument]);



    // ✅ KEYBOARD PREVIEW - Track active keyboard preview note
    const activeKeyboardNoteRef = useRef(null);
    const [activeKeyboardNote, setActiveKeyboardNote] = useState(null);
    const typedNotes = useTypedNotes(currentInstrument?.id);
    const compact = useCompactStudio();
    const [touchPan, setTouchPan] = useState(true);
    const panMode = compact && touchPan;


    // ✅ KEYBOARD PREVIEW - Start note when mouse down on keyboard
    const handleKeyboardMouseDown = useCallback((e) => {
        if (!currentInstrument || !engine.dimensions) return;

        const rect = e.currentTarget.getBoundingClientRect();
        const y = e.clientY - rect.top;

        // Check if click is in keyboard area
        const x = e.clientX - rect.left;
        if (x > KEYBOARD_WIDTH || y < RULER_HEIGHT) return;

        // Calculate MIDI note from Y position
        const gridY = y - RULER_HEIGHT;
        const scrollY = engine.viewport?.scrollY || 0;
        const keyHeight = engine.dimensions.keyHeight || 20;
        const keyIndex = Math.floor((gridY + scrollY) / keyHeight);
        const midiNote = 127 - keyIndex;

        // Validate MIDI range
        if (midiNote < 0 || midiNote > 127) return;

        // Stop previous note if any
        if (activeKeyboardNoteRef.current !== null) {
            try {
                getPreviewManager().stopNote(activeKeyboardNoteRef.current);
            } catch (error) {
                console.error('Error stopping previous keyboard note:', error);
            }
        }

        // Start playing the note (sustain indefinitely until mouse up)
        try {
            getPreviewManager().previewNote(midiNote, 100, null); // null = sustain until stopped
            activeKeyboardNoteRef.current = midiNote;
            setActiveKeyboardNote(midiNote); // ✅ Update state for visual feedback
        } catch (error) {
            console.error('Keyboard preview error:', error);
        }
    }, [currentInstrument, engine]);

    // ✅ KEYBOARD PREVIEW - Stop note when mouse up
    const handleKeyboardMouseUp = useCallback(() => {
        if (activeKeyboardNoteRef.current !== null) {
            try {
                getPreviewManager().stopNote(activeKeyboardNoteRef.current);
                activeKeyboardNoteRef.current = null;
                setActiveKeyboardNote(null); // ✅ Clear visual feedback
            } catch (error) {
                console.error('Error stopping keyboard note:', error);
            }
        }
    }, []);

    // ✅ MOMENTARY TOOLS (FL Studio style: hold key to switch tool temporarily)
    const previousToolRef = useRef(null);
    const momentaryKeyRef = useRef(null);
    const keyDownTimeRef = useRef(0);

    const ruler = usePatternRuler({ containerRef, engine, snap: snapSteps(snapValue), loop: loopRegion, onLoop: setLoopRegion, onLoopEnd: endLoopDrag,
        markers, unnamed: timelineTexts.marker.unnamed, onMarker: (id, time) => updateMarker(id, { time }),
        onMarkerMenu: (e, id, time) => setEditedMarker({ id: id ?? addMarker(time), x: e.clientX, y: e.clientY }),
        onSeek: seekRuler });
    const rulerMarks = ruler.marks;

    // ✅ V3 Hook - Evolutionary design, zero race conditions
    const noteInteractions = useNoteInteractionsV3({
        engine,
        activeTool,
        snapValue,
        currentInstrument,
        loopRegion,
        setLoopRegion,
        rememberLoop,
        markPlayhead,
        goToMarker,
        // ✅ MIDI Recording
        isRecording: isRecording || isCountingIn,
        onRecordToggle: toggleRecording
    });

    const touchNotes = useRollTouch(containerRef, {
        instrumentId: currentInstrument?.id, visible: isPianoRollVisible,
        engine, notes: noteInteractions, ruler, pan: panMode,
        left: KEYBOARD_WIDTH, top: RULER_HEIGHT,
    });
    const activeKeyboardNotes = useMemo(() => {
        const pitches = new Set([...typedNotes, ...touchNotes]);
        if (activeKeyboardNote !== null) pitches.add(activeKeyboardNote);
        return pitches;
    }, [typedNotes, touchNotes, activeKeyboardNote]);
    useEffect(() => { backgroundDirtyRef.current = true; }, [activeKeyboardNotes]);

    const {
        notes,
        selectedNoteIds,
        hoveredNoteId: gridHoveredNoteId,
        selectionArea,
        isSelectingArea,
        previewNote,
        slicePreview,
        sliceRange,
        dragState: rawDragState,
        resizeState: rawResizeState
    } = noteInteractions;

    useSessionGrid('piano-roll', {
        surface: containerRef, engine, left: KEYBOARD_WIDTH, top: RULER_HEIGHT,
        selection: selectedNoteIds, notes, select: noteInteractions.selectNote,
    });

    // Pointing at a velocity stem lights up its note in the grid
    const [laneHoveredNoteId, setLaneHoveredNoteId] = useState(null);
    const hoveredNoteId = laneHoveredNoteId || gridHoveredNoteId;

    // ✅ FIX: Memoize selectedNoteIds array early to prevent initialization errors
    const selectedNoteIdsArray = useMemo(
        () => Array.from(selectedNoteIds || []),
        [selectedNoteIds]
    );

    // ✅ VELOCITY LANE HANDLER - Define early to prevent initialization errors
    const handleNoteVelocityChange = useCallback((noteId, newVelocity) => {
        // Update note velocity via note interactions
        noteInteractions.updateNoteVelocity?.(noteId, newVelocity);
    }, [noteInteractions]);

    // ✅ BATCH: Set exact velocities for multiple notes (live drag preview + single undo on mouseup)
    const handleNotesVelocityBatch = useCallback((velocityById, options) => {
        if (noteInteractions.setNotesVelocityBatch) {
            noteInteractions.setNotesVelocityBatch(velocityById, options);
        }
    }, [noteInteractions]);

    // ✅ BATCH: Update velocity of multiple notes at once (for Alt+wheel in velocity lane)
    const handleNotesVelocityChange = useCallback((noteIds, velocityChange) => {
        // Update notes velocity via note interactions batch function
        if (noteInteractions.updateNotesVelocity) {
            noteInteractions.updateNotesVelocity(noteIds, velocityChange);
        } else {
            // Fallback: update individually
            noteIds.forEach(noteId => {
                const note = noteInteractions.notes.find(n => n.id === noteId);
                if (note) {
                    const newVelocity = clampVelocity(velocityOf(note) + velocityChange);
                    noteInteractions.updateNoteVelocity?.(noteId, newVelocity);
                }
            });
        }
    }, [noteInteractions]);

    // ✅ KEYBOARD SHORTCUTS MIGRATION
    useEffect(() => {
        const handleKeyDown = (e) => {
            // Don't interfere with text inputs or selects
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
                return false;
            }

            // Ctrl+Shift+D: Toggle hidden developer performance overlay
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
                e.preventDefault();
                setShowPerf(prev => !prev);
                return true;
            }

            // ✅ IGNORE ALL SHORTCUTS when keyboard piano mode is active
            if (keyboardPianoMode) {
                return false;
            }

            // ✅ TAB: Instant toggle between last two core tools (e.g. Paint <-> Select)
            if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                getToolManager().toggleQuickTool();
                return true;
            }

            // ✅ MOMENTARY / INSTANT TOOLS - KEY DOWN (tap to switch, hold >300ms to peek)
            if (!e.ctrlKey && !e.metaKey && !e.altKey && !momentaryKeyRef.current) {
                const key = e.key.toLowerCase();
                let targetTool = null;

                if (key === 'b') targetTool = TOOL_TYPES.PAINT_BRUSH;
                else if (key === 'v') targetTool = TOOL_TYPES.SELECT;
                else if (key === 'e') targetTool = TOOL_TYPES.ERASER;
                else if (key === 'g') targetTool = TOOL_TYPES.SLIDE;
                else if (key === 'c') targetTool = TOOL_TYPES.CHOPPER;

                if (targetTool && targetTool !== activeTool) {
                    previousToolRef.current = activeTool;
                    momentaryKeyRef.current = e.key;
                    keyDownTimeRef.current = Date.now();
                    getToolManager().setActiveTool(targetTool);
                    return true;
                }
            }

            // Alt + Up/Down: velocity of the selected notes (Shift for fine steps)
            if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && selectedNoteIds?.size > 0) {
                e.preventDefault();
                const step = e.shiftKey ? 1 : 5;
                handleNotesVelocityChange(Array.from(selectedNoteIds), e.key === 'ArrowUp' ? step : -step);
                return true;
            }

            // The same keys as in the arrangement: + and - for the time, with Shift for the key height, Ctrl+0 as it was
            const view = engineRef.current?.eventHandlers;
            if (view && !e.altKey && ['+', '=', '-', '_'].includes(e.key)) {
                e.preventDefault();
                const closer = e.key === '+' || e.key === '=';
                const tall = e.shiftKey && !e.ctrlKey && !e.metaKey;
                holdFollowRef.current?.();
                view.zoomBy(tall ? 'y' : 'x', (tall ? 1.18 : 1.25) ** (closer ? 1 : -1));
                return true;
            }
            if (view && (e.ctrlKey || e.metaKey) && e.key === '0') {
                e.preventDefault();
                view.updateViewport({ zoomX: 1, zoomY: 1 });
                return true;
            }

            // ? or H key: Toggle shortcuts panel
            if ((e.key === '?' || e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey && !e.altKey) {
                setShowShortcuts(prev => !prev);
                e.preventDefault();
                return true;
            }

            const toolManager = getToolManager();
            const toolHandled = toolManager.handleKeyPress(e);
            if (toolHandled) return true;

            return false;
        };

        const handleKeyUp = (e) => {
            // ✅ MOMENTARY TOOLS - KEY UP
            if (momentaryKeyRef.current && e.key === momentaryKeyRef.current) {
                const holdDuration = Date.now() - keyDownTimeRef.current;

                if (holdDuration > 300) {
                    if (previousToolRef.current) {
                        getToolManager().setActiveTool(previousToolRef.current);
                    }
                }

                momentaryKeyRef.current = null;
                previousToolRef.current = null;
                return true;
            }
            return false;
        };

        ShortcutManager.registerContext('PIANO_ROLL', SHORTCUT_PRIORITY.CONTEXTUAL, {
            onKeyDown: handleKeyDown,
            onKeyUp: handleKeyUp
        });

        return () => ShortcutManager.unregisterContext('PIANO_ROLL');
    }, [keyboardPianoMode, selectedNoteIds, handleNotesVelocityChange, activeTool]);

    const rendererDragState = useMemo(() => {
        if (rawDragState && rawDragState.noteIds) {
            const ds = rawDragState;
            return {
                type: 'moving',
                noteIds: ds.noteIds,
                originalNotes: ds.originals,
                currentDelta: ds.delta ? {
                    deltaTime: ds.delta.time || 0,
                    deltaPitch: ds.delta.pitch || 0
                } : { deltaTime: 0, deltaPitch: 0 }
            };
        }

        if (rawResizeState && (rawResizeState.noteIds || rawResizeState.noteId)) {
            const rs = rawResizeState;
            return {
                type: 'resizing',
                noteIds: rs.noteIds || (rs.noteId ? [rs.noteId] : []),
                originalNotes: rs.originals,
                resizeHandle: rs.handle,
                currentDelta: rs.delta ? { deltaTime: rs.delta } : { deltaTime: 0 }
            };
        }

        return null;
    }, [rawDragState, rawResizeState]);

    const notesById = useMemo(() => {
        const map = new Map();
        notes.forEach(note => map.set(note.id, note));
        return map;
    }, [notes]);

    const viewportData = engine.viewport || { scrollX: 0, scrollY: 0, width: 0, height: 0, zoomX: 1, zoomY: 1 };
    const dimensionsData = engine.dimensions || { stepWidth: 0, keyHeight: 0 };

    const dragDirtyRegion = useMemo(() => computeDragDirtyRegion(
        rendererDragState,
        viewportData,
        dimensionsData,
        notesById,
        snapValue
    ), [
        rendererDragState,
        notesById,
        viewportData.scrollX,
        viewportData.scrollY,
        viewportData.width,
        viewportData.height,
        dimensionsData.stepWidth,
        dimensionsData.keyHeight,
        snapValue
    ]);

    const paintBackgroundLayer = useCallback(() => {
        const canvas = gridCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        resizeCanvasToDisplay(canvas, ctx);

        const payload = {
            ...engineRef.current,
            snapValue,
            scaleHighlight: scaleHighlightEnabled ? getScaleSystem() : null,
            pads,
            ghosts,
            loopRegion,
            loopEnabled,
            markers: rulerMarks,
            activeKeyboardNotes,  // ✅ Add for keyboard preview highlight
        };

        drawPianoRollBackground(ctx, payload);
        if (timelineRenderer) {
            timelineRenderer.render(ctx, payload);
        }
    }, [pads, ghosts, loopRegion, loopEnabled, rulerMarks, activeKeyboardNotes, scaleVersion, scaleHighlightEnabled, snapValue, timelineRenderer]);

    const paintNotesLayer = useCallback((clipRect) => {
        const canvas = notesCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const { width, height } = resizeCanvasToDisplay(canvas, ctx);
        if (!width || !height) return;

        const payload = {
            ...engineRef.current,
            snapValue,
            notes,
            selectedNoteIds,
            hoveredNoteId,
            selectionArea,
            isSelectingArea,
            previewNote,
            slicePreview,
            sliceRange,
            qualityLevel,
            ghostPosition,
            activeTool,
            noteColor,
            loopRegion,
            dragState: rendererDragState,
            scaleHighlight: scaleHighlightEnabled ? scaleSystem : null,
            pads,
            activeKeyboardNotes
        };

        if (clipRect && clipRect.width > 0 && clipRect.height > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
            ctx.clip();
            ctx.clearRect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
            drawPianoRollForeground(ctx, payload);
            ctx.restore();
        } else {
            ctx.clearRect(0, 0, width, height);
            drawPianoRollForeground(ctx, payload);
        }
    }, [
        pads,
        activeKeyboardNotes,
        activeTool,
        ghostPosition,
        isSelectingArea,
        loopRegion,
        notes,
        previewNote,
        rendererDragState,
        scaleVersion,
        scaleHighlightEnabled,
        selectedNoteIds,
        selectionArea,
        slicePreview,
        sliceRange,
        snapValue,
        hoveredNoteId,
        noteColor,
        qualityLevel
    ]);

    useEffect(() => {
        if (!isPianoRollVisible) {
            clearCanvasRef(gridCanvasRef);
            clearCanvasRef(notesCanvasRef);
            backgroundDirtyRef.current = true;
            notesDirtyRef.current = true;
            notesDirtyRegionRef.current = null;
            return;
        }
        markBackgroundDirty();
        markNotesDirty();
    }, [isPianoRollVisible, markBackgroundDirty, markNotesDirty]);

    useEffect(() => {
        markBackgroundDirty();
        markNotesDirty(); // ✅ FIX: Ensure notes are redrawn on zoom/scroll/resize
    }, [
        viewportData.scrollX,
        viewportData.scrollY,
        viewportData.width,
        viewportData.height,
        viewportData.zoomX,
        viewportData.zoomY,
        dimensionsData.stepWidth,
        dimensionsData.keyHeight,
        markBackgroundDirty,
        markNotesDirty // ✅ FIX: Also mark notes dirty on viewport changes (resize clears canvas)
    ]);

    useEffect(() => {
        markNotesDirty();
    }, [
        notes,
        selectedNoteIds,
        hoveredNoteId,
        selectionArea,
        isSelectingArea,
        previewNote,
        slicePreview,
        sliceRange,
        rendererDragState,
        scaleVersion,
        activeTool,
        loopRegion,
        activeKeyboardNotes,
        ghostPosition,
        noteColor,
        qualityLevel,
        markNotesDirty
    ]);

    useEffect(() => {
        markBackgroundDirty();
    }, [loopRegion, loopEnabled, rulerMarks, timelineTexts, markBackgroundDirty]);

    // ✅ THEME SYNC: Repaint Piano Roll canvas layers immediately when theme changes
    useEffect(() => {
        const handleThemeChange = () => {
            markBackgroundDirty();
            markNotesDirty();
        };
        window.addEventListener('themeChanged', handleThemeChange);
        return () => window.removeEventListener('themeChanged', handleThemeChange);
    }, [markBackgroundDirty, markNotesDirty]);

    useEffect(() => {
        // ✅ FIX: During drag/resize, render entire canvas to show all notes
        // Dirty region optimization causes other notes to disappear
        if (dragDirtyRegion) {
            markNotesDirty(); // Render entire canvas, not just dirty region
        }

    }, [dragDirtyRegion, markNotesDirty]);

    useEffect(() => {
        if (!isPianoRollVisible) return;
        let rafId;
        const loop = () => {
            if (backgroundDirtyRef.current) {
                backgroundDirtyRef.current = false;
                paintBackgroundLayer();
            }
            if (notesDirtyRef.current) {
                notesDirtyRef.current = false;
                const region = notesDirtyRegionRef.current;
                notesDirtyRegionRef.current = null;
                paintNotesLayer(region);
            }
            rafId = requestAnimationFrame(loop);
        };
        rafId = requestAnimationFrame(loop);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
        };
    }, [isPianoRollVisible, paintBackgroundLayer, paintNotesLayer]);

    // Unified DAWG Studio Cursor mapping (matches Arrangement V2, Sample Editor, Mixer)
    const currentCursor = useMemo(() => {
        const cursorState = noteInteractions.cursorState;
        if (cursorState && cursorState !== 'default') {
            return getCursorCssValue(cursorState);
        }
        // Fallback to active tool semantic cursor when idle on empty grid
        if (activeTool === TOOL_TYPES.PAINT_BRUSH) return CURSORS.draw;
        if (activeTool === TOOL_TYPES.ERASER) return CURSORS.erase;
        if (activeTool === TOOL_TYPES.CHOPPER || activeTool === TOOL_TYPES.SLICE) return CURSORS.slice;
        if (activeTool === TOOL_TYPES.SLIDE) return CURSORS.slide;
        return CURSORS.default;
    }, [noteInteractions.cursorState, activeTool]);

    const gridViewportWidth = Math.max(0, (engine.viewport?.width || 0) - KEYBOARD_WIDTH);
    const gridViewportHeight = Math.max(0, (engine.viewport?.height || 0) - RULER_HEIGHT);
    // Notes added, moved or removed redraw the map; dragging one is shown by the roll itself
    const rollNotes = noteInteractions.notes;
    const paintNotes = useCallback((ctx, width, height, span) => {
        ctx.clearRect(-20, 0, width + 40, height);
        if (!rollNotes?.length) return;
        const pitches = rollNotes.map((note) => note.pitch);
        // At least an octave, or a single line would fill the bar
        const top = Math.max(Math.max(...pitches), Math.min(...pitches) + 11);
        const row = (height - 4) / (top - Math.min(...pitches) + 1);
        const scale = (width / span) * BASE_STEP_WIDTH;
        ctx.fillStyle = currentInstrument?.color || ink(0.7);
        for (const note of rollNotes) {
            const length = note.visualLength ?? note.length ?? 1;
            ctx.fillRect(note.startTime * scale, 2 + (top - note.pitch) * row, Math.max(1.5, length * scale - 0.5), Math.max(1.5, row));
        }
    }, [rollNotes, currentInstrument?.color]);
    const { scrollX = 0, scrollY = 0, zoomX = 1, zoomY = 1 } = engine.viewport || {};
    const rangeX = visibleRange(scrollX, zoomX, Math.max(1, gridViewportWidth));
    const rangeY = visibleRange(scrollY, zoomY, Math.max(1, gridViewportHeight));
    const notesEnd = useMemo(() => (rollNotes || []).reduce((end, note) => Math.max(end, note.startTime + (note.visualLength ?? note.length ?? 1)), 0), [rollNotes]);
    contentEndRef.current = notesEnd;
    const mapSteps = patternSpan(notesEnd);
    // The wheel over the bars and the lanes under the notes means the notes
    const wheelBeside = useCallback((e) => {
        holdFollowRef.current?.();
        engineRef.current?.eventHandlers.onMapWheel(e);
    }, []);
    const lanesRef = useRef(null);
    useEffect(() => {
        const lanes = lanesRef.current;
        if (!lanes) return undefined;
        const onWheel = (e) => {
            if (e.defaultPrevented || e.altKey) return; // Alt changes the velocity
            if (e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) wheelBeside(e);
        };
        lanes.addEventListener('wheel', onWheel, { passive: false });
        return () => lanes.removeEventListener('wheel', onWheel);
    }, [wheelBeside]);
    const showViewRange = (axis, range, edge) => {
        holdFollowRef.current?.();
        return engine.eventHandlers.onRange(axis, range, edge);
    };

    // ✅ REGISTER PIANO ROLL TIMELINE with TimelineController
    // Note: engineRef is defined later in the file and used here via closure
    useEffect(() => {
        if (!containerRef.current || !engine.dimensions.stepWidth) return;

        try {
            const transportController = AudioContextService.getTransportController();

            // Calculate ruler element bounds (top 30px of container)
            // ✅ Custom position calculation for piano roll (accounts for scroll/zoom)
            // Use engineRef to always get the LATEST engine state (avoid stale closure)
            const calculatePosition = (mouseX, mouseY) => {
                const { viewport, dimensions } = engineRef.current;

                // ✅ IGNORE RULER: If mouse is in ruler area (0-30px), return null
                // This prevents TimelineController from reacting to ruler clicks/scrubs
                // mouseY is relative to element (client - top)
                if (mouseY <= 30) return null;

                // We need to translate mouseX (from element rect) to canvas coordinates
                // Since container is the basis, x is already relative.
                const canvasX = mouseX - 80; // KEYBOARD_WIDTH is 80

                if (canvasX < 0) return null;

                // We need to add scrollX (which is in world space) to canvasX (screen space)
                const worldX = viewport.scrollX + canvasX;

                // ✅ IMPORTANT: dimensions.stepWidth is the RENDERED step width (already includes zoom)
                const stepWidth = dimensions.stepWidth;

                // Convert world pixels to steps
                const step = Math.floor(worldX / stepWidth);

                return Math.max(0, Math.min(dimensions.totalSteps - 1, step));
            };

            // Register piano roll timeline for ghost playhead
            transportController.registerTimeline('piano-roll-timeline', containerRef.current, {
                stepWidth: engine.dimensions.stepWidth,
                totalSteps: engine.dimensions.totalSteps,
                enableInteraction: false, // ✅ Disable scrubbing/seeking in Piano Roll grid
                onGhostPositionChange: (pos) => {
                    setGhostPosition(pos);
                    // Also trigger redraw if needed
                    if (pos !== ghostPosition) {
                        markBackgroundDirty();
                    }
                },
                calculatePosition: calculatePosition
            });

            console.log('✅ Piano Roll timeline registered');

            return () => {
                const transportController = AudioContextService.getTransportController();
                transportController.unregisterElement('piano-roll-timeline');
                console.log('🧹 Piano Roll timeline cleanup');
            };

        } catch (error) {
            console.warn('TransportController not available:', error);
        }
        // ✅ FIX: Empty deps - only register once, calculatePosition uses latest engine from scope
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []); // Only register once on mount

    const { width, height } = engine.viewport;
    const { stepWidth } = engine.dimensions;
    useLayoutEffect(() => {
        const canvas = playheadCanvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!ctx) return;
        const draw = () => {
            const { width: w, height: h } = resizeCanvasToDisplay(canvas, ctx);
            ctx.clearRect(0, 0, w, h);
            const place = patternPlace();
            if (!place || !w || !h) return;
            const { viewport, dimensions } = engineRef.current;
            drawPlayhead(ctx, {
                viewport, dimensions, isRecording,
                playhead: { position: place.step, segment: place.segment }
            });
            if (isPlaying) follow(place.step);
        };
        draw();
        if (isPlaying) return uiUpdateManager.subscribe('piano-roll-playhead', draw,
            UPDATE_PRIORITIES.CRITICAL, UPDATE_FREQUENCIES.REALTIME);
    }, [patternPlace, isPlaying, isRecording, restingStep, follow, scrollX, width, height, stepWidth, isPianoRollVisible]);

    // Toolbar handlers
    const handleToolChange = useCallback((tool) => {
        setTouchPan(false);
        getToolManager().setActiveTool(tool);
        setActiveTool(tool);
    }, []);

    /** @param [shown] other notes than the ones of the roll */
    const handleFitToNotes = useCallback((shown) => {
        const currentEngine = engineRef.current;
        if (!currentEngine?.viewport || !currentEngine?.dimensions) return;
        const gridW = Math.max(200, (currentEngine.viewport.width || 800) - KEYBOARD_WIDTH);
        const gridH = Math.max(160, (currentEngine.viewport.height || 400) - RULER_HEIGHT);
        const baseStepW = currentEngine.dimensions.baseStepWidth || 20;
        const baseKeyH = currentEngine.dimensions.baseKeyHeight || 20;
        const currentNotes = Array.isArray(shown) ? shown : noteInteractions.notes || [];

        if (currentNotes.length === 0) {
            const c4Y = (127 - homePitch) * baseKeyH - gridH / 2;
            requestViewportUpdate({ zoomX: 1.0, zoomY: 1.0, scrollX: 0, scrollY: Math.max(0, c4Y), smooth: true });
            savePianoRollPrefs({ zoomX: 1.0, zoomY: 1.0 });
            return;
        }

        let minPitch = 127;
        let maxPitch = 0;
        let minTime = Infinity;
        let maxTime = 0;

        currentNotes.forEach((n) => {
            if (typeof n.pitch === 'number') {
                if (n.pitch < minPitch) minPitch = n.pitch;
                if (n.pitch > maxPitch) maxPitch = n.pitch;
            }
            const start = n.startTime ?? 0;
            const len = n.visualLength ?? n.length ?? 1;
            if (start < minTime) minTime = start;
            if (start + len > maxTime) maxTime = start + len;
        });

        // Comfortably frame pitch range (at least 14 keys tall so keys never become giant bricks!)
        const pitchSpan = Math.max(14, (maxPitch - minPitch) + 6);
        const targetZoomY = Math.max(0.75, Math.min(1.4, gridH / (pitchSpan * baseKeyH)));
        const targetKeyH = baseKeyH * targetZoomY;
        const midPitch = (minPitch + maxPitch) / 2;
        const targetScrollY = Math.max(0, (127 - midPitch) * targetKeyH - gridH / 2);

        // Comfortably frame time span (minimum 1 bar = 16 steps)
        const spanSteps = Math.max(16, (maxTime - minTime) + 4);
        const targetZoomX = Math.max(0.25, Math.min(2.5, gridW / (spanSteps * baseStepW)));
        const targetStepWidth = baseStepW * targetZoomX;
        const targetScrollX = Math.max(0, (minTime - 1) * targetStepWidth);

        const nextZoomX = Number(targetZoomX.toFixed(2));
        const nextZoomY = Number(targetZoomY.toFixed(2));
        requestViewportUpdate({
            zoomX: nextZoomX,
            zoomY: nextZoomY,
            scrollX: targetScrollX,
            scrollY: targetScrollY,
            smooth: true
        });
        savePianoRollPrefs({ zoomX: nextZoomX, zoomY: nextZoomY });
    }, [noteInteractions.notes, homePitch, requestViewportUpdate]);

    // From the voice to notes (hum/)
    const hasPitch = Boolean(currentInstrument) && !pads && !currentInstrument.slices?.length;
    const rollKey = scaleHighlightEnabled ? scaleSystem.getScale() : null;
    const hum = useHum({
        instrumentId: currentInstrument?.id, patternId: activePatternId, bpm, rollKey,
        startStep: Math.floor((restingStep || 0) / 16) * 16,
        written: (rollNotes || []).map((note) => note.pitch),
        onDraft: (draft) => draft.length && handleFitToNotes(draft),
        onTake: (taken) => {
            const added = taken.map((note, i) => ({ ...note, id: `hum_${Date.now().toString(36)}_${i}`, time: note.startTime, visualLength: note.length, muted: false }));
            noteInteractions.addNotes(added);
            handleToolChange('select');
            noteInteractions.selectNote(added.map((note) => note.id));
        }
    });
    const hasBeat = Object.values(patternData || {}).some((list) => list?.length);
    // The roll follows the voice: a page on when it reaches the end, up or down when it leaves the keys on screen
    const showVoice = useCallback((step, pitch) => {
        const { viewport, dimensions } = engineRef.current || {};
        if (!viewport?.width || !dimensions?.stepWidth) return;
        const wide = viewport.width - KEYBOARD_WIDTH, tall = viewport.height - RULER_HEIGHT, x = step * dimensions.stepWidth, moved = {};
        if (x < viewport.scrollX || x > viewport.scrollX + wide * 0.96) moved.scrollX = Math.max(0, x - wide * 0.06);
        const y = pitch === null ? null : (127.5 - pitch) * dimensions.keyHeight;
        if (y !== null && (y < viewport.scrollY + 20 || y > viewport.scrollY + tall - 20)) moved.scrollY = Math.max(0, y - tall / 2);
        if (Object.keys(moved).length) requestViewportUpdate({ ...moved, smooth: false });
    }, [requestViewportUpdate]);

    // Auto-center vertical view on notes (or C4) when switching instrument
    const lastCenteredInstRef = useRef(null);
    const viewTouchedRef = useRef(false);
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        const touch = () => { viewTouchedRef.current = true; };
        container.addEventListener('pointerdown', touch, true);
        container.addEventListener('wheel', touch, { capture: true, passive: true });
        return () => {
            container.removeEventListener('pointerdown', touch, true);
            container.removeEventListener('wheel', touch, { capture: true });
        };
    }, []);
    useEffect(() => {
        const instId = currentInstrument?.id;
        if (followsSession()) {
            lastCenteredInstRef.current = instId;
            viewTouchedRef.current = true;
            return;
        }
        if (!instId || (instId === lastCenteredInstRef.current && viewTouchedRef.current)) return;
        const currentEngine = engineRef.current;
        if (!currentEngine?.viewport?.height || !currentEngine?.dimensions?.keyHeight) return;

        lastCenteredInstRef.current = instId;
        viewTouchedRef.current = false;
        const activePat = activePatternId ? patterns?.[activePatternId] : null;
        const rawList = activePat?.data?.[instId];
        const gridH = Math.max(160, currentEngine.viewport.height - RULER_HEIGHT);
        const keyH = currentEngine.dimensions.keyHeight || 20;

        let targetPitch = homePitch;
        if (!pads && Array.isArray(rawList) && rawList.length > 0) {
            const pitches = rawList
                .map((n) => (typeof n?.pitch === 'number' ? n.pitch : null))
                .filter((p) => p !== null);
            if (pitches.length > 0) {
                const minP = Math.min(...pitches);
                const maxP = Math.max(...pitches);
                targetPitch = (minP + maxP) / 2;
            }
        }
        const targetScrollY = Math.max(0, (127 - targetPitch) * keyH - gridH / 2);
        requestViewportUpdate({ scrollY: targetScrollY, smooth: false });
        // Runs when the instrument changes, and on a resize until the user first touches
        // the grid. Never on an edit: the view must not move under the hand.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentInstrument?.id, viewportData.height, requestViewportUpdate]);

    const handleSelectInstrument = useCallback((inst) => {
        if (!inst) return;
        const panels = usePanelsStore.getState();
        panels.openPianoRollForInstrument(inst, panels.pianoRollClipId);
        savePianoRollPrefs({ lastInstrumentId: inst.id });
    }, []);

    const handleEditInstrument = useCallback((inst) => {
        if (!inst) return;
        usePanelsStore.getState().handleEditInstrument(inst);
    }, []);

    const handleUndo = useCallback(() => {
        getCommandStack().undo();
    }, []);

    const handleRedo = useCallback(() => {
        getCommandStack().redo();
    }, []);

    // ✅ NOTE: handleNoteVelocityChange is now defined earlier (after selectedNoteIdsArray)

    // ✅ PHASE 4: Handle scroll from CC Lanes to sync Piano Roll viewport
    const handleCCLanesScroll = useCallback((_deltaX, deltaY) => {
        const currentEngine = engineRef.current;
        if (!currentEngine || !currentEngine.eventHandlers?.updateViewport) return;

        // Update viewport scroll (horizontal scroll from vertical wheel)
        const scrollSpeed = 1.0;
        const newScrollX = Math.max(0, currentEngine.viewport.scrollX + (deltaY * scrollSpeed));

        // ✅ FIX: Use updateViewport instead of direct mutation to ensure reactive updates
        // This ensures VelocityLane and CCLanes stay synchronized
        currentEngine.eventHandlers.updateViewport({ scrollX: newScrollX, smooth: false });
    }, []);

    // ✅ PHASE 2: NOTE PROPERTIES HANDLERS
    // ✅ FIX: Calculate selectedNote on every render to ensure it updates when notes change
    // Don't use useMemo here - we want it to recalculate whenever notes array changes
    const selectedNote = (() => {
        if (selectedNoteIds.size === 1) {
            const noteId = Array.from(selectedNoteIds)[0];
            const note = noteInteractions.notes.find(n => n.id === noteId);
            return note || null;
        }
        return null;
    })();

    const { changeSettings } = noteInteractions;
    const selectedNoteId = selectedNote?.id;
    const handleNoteSettings = useCallback((updates, before) => {
        changeSettings(selectedNoteId, updates, before);
    }, [changeSettings, selectedNoteId]);
    const liveInstrument = currentInstrument && AudioContextService.getAudioEngine()?.instruments?.get(currentInstrument.id);

    // ✅ REMOVED: Cursor manager cleanup - using simple CSS cursors now
    // ✅ NOTE: selectedNoteIdsArray is now defined earlier (after noteInteractions destructuring)

    const noteActions = useMemo(() => ({
        onQuantize: () => {
            // Quantize selected notes to grid
            if (selectedNoteIds.size === 0) return;

            const notesToQuantize = noteInteractions.notes.filter(n =>
                selectedNoteIds.has(n.id)
            );

            const numSnap = snapValue === '2.67T' ? 8 / 3
                : snapValue === '1.33T' ? 4 / 3
                : snapValue === '0.67T' ? 2 / 3
                : (Number(snapValue) || 1);

            notesToQuantize.forEach(note => {
                const quantizedTime = Math.round(note.startTime / numSnap) * numSnap;
                noteInteractions.updateNote(note.id, { startTime: quantizedTime, time: quantizedTime });
            });

            console.log(`✨ Quantized ${notesToQuantize.length} notes to grid: ${snapValue}`);
        },
        onHumanize: () => {
            // Add subtle randomization to timing and velocity
            if (selectedNoteIds.size === 0) return;

            const notesToHumanize = noteInteractions.notes.filter(n =>
                selectedNoteIds.has(n.id)
            );

            const numSnap = snapValue === '2.67T' ? 8 / 3
                : snapValue === '1.33T' ? 4 / 3
                : snapValue === '0.67T' ? 2 / 3
                : (Number(snapValue) || 1);

            notesToHumanize.forEach(note => {
                // ±5% timing variation
                const timingVariation = (Math.random() - 0.5) * 0.1 * numSnap;
                const newTime = Math.max(0, note.startTime + timingVariation);

                // ±10% velocity variation
                const velocityVariation = (Math.random() - 0.5) * 0.2;
                const newVelocity = clampVelocity(velocityOf(note) + velocityVariation * 127);

                noteInteractions.updateNote(note.id, {
                    startTime: newTime,
                    time: newTime,
                    velocity: newVelocity
                });
            });

            console.log(`🎲 Humanized ${notesToHumanize.length} notes`);
        },
        onVelocityFadeIn: () => {
            // Linear fade in (0 to 100% velocity)
            if (selectedNoteIds.size === 0) return;

            const notesToFade = noteInteractions.notes
                .filter(n => selectedNoteIds.has(n.id))
                .sort((a, b) => a.startTime - b.startTime);

            const count = notesToFade.length;
            notesToFade.forEach((note, index) => {
                const ratio = index / Math.max(1, count - 1);
                const newVelocity = Math.round(20 + ratio * 107); // 20-127 range
                noteInteractions.updateNote(note.id, { velocity: newVelocity });
            });

            console.log(`📈 Applied fade in to ${count} notes`);
        },
        onVelocityFadeOut: () => {
            // Linear fade out (100% to 0 velocity)
            if (selectedNoteIds.size === 0) return;

            const notesToFade = noteInteractions.notes
                .filter(n => selectedNoteIds.has(n.id))
                .sort((a, b) => a.startTime - b.startTime);

            const count = notesToFade.length;
            notesToFade.forEach((note, index) => {
                const ratio = 1 - (index / Math.max(1, count - 1));
                const newVelocity = Math.round(20 + ratio * 107); // 127-20 range
                noteInteractions.updateNote(note.id, { velocity: newVelocity });
            });

            console.log(`📉 Applied fade out to ${count} notes`);
        },
        onVelocityNormalize: () => {
            // Normalize all velocities to 80% (100 in MIDI)
            if (selectedNoteIds.size === 0) return;

            const notesToNormalize = noteInteractions.notes.filter(n =>
                selectedNoteIds.has(n.id)
            );

            notesToNormalize.forEach(note => {
                noteInteractions.updateNote(note.id, { velocity: 100 });
            });

            console.log(`⚖️ Normalized ${notesToNormalize.length} notes to velocity 100`);
        }
    }), [noteInteractions, snapValue]);

    // ✅ REMOVED: Global keyboard shortcuts now handled by TransportManager
    // No need for component-level spacebar handling

    // ✅ FIX: Handle wheel events with preventDefault using manual event listener
    // React's onWheel is passive by default, so we need to use addEventListener with { passive: false }
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const wheelHandler = (e) => {
            // ✅ UX FIX 3: Don't handle wheel during drag/resize
            if (rawDragState || rawResizeState) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }

            // ✅ UX FIX 1 & 5: Ctrl + wheel (zoom) has priority over Alt
            // This allows Ctrl + Alt + wheel to work for zoom
            if (e.ctrlKey || e.metaKey) {
                // Let engine handle zoom (don't prevent if Ctrl is pressed)
                if (engine.eventHandlers?.onWheel) {
                    engine.eventHandlers.onWheel(e);
                }
                return;
            }

            // ✅ UX FIX: Alt + wheel: Handle velocity change for selected notes (works everywhere)
            // Prevent scroll when Alt is pressed
            if (e.altKey && selectedNoteIds.size > 0 && noteInteractions.handleWheel) {
                const handled = noteInteractions.handleWheel(e);
                if (handled) {
                    // Event was handled by note interactions (velocity change)
                    // Don't pass to viewport scroll
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
            }

            // ✅ UX FIX: If Alt is pressed (even without selection), prevent scroll
            // This prevents accidental scrolling while trying to adjust velocity
            if (e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }

            const rect = container.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            const isInGrid = x > 80 && y > 30;

            // Check if wheel event should be handled by note interactions
            if (isInGrid && noteInteractions.handleWheel) {
                const handled = noteInteractions.handleWheel(e);
                if (handled) {
                    // Event was handled by note interactions (e.g., velocity change)
                    // Don't pass to viewport scroll
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
            }

            // Default: viewport scroll (only if note interactions didn't handle it and Alt is not pressed)
            if (engine.eventHandlers?.onWheel) {
                engine.eventHandlers.onWheel(e);
            }
        };

        // ✅ UX FIX: Use capture phase to handle Alt+wheel before engine's scroll handler
        container.addEventListener('wheel', wheelHandler, { passive: false, capture: true });

        return () => {
            container.removeEventListener('wheel', wheelHandler, { capture: true });
        };
    }, [selectedNoteIds, noteInteractions, engine]);

    // Only the tools that need a word of explanation get one
    const activeToolHint = [TOOL_TYPES.PAINT_BRUSH, TOOL_TYPES.SELECT, TOOL_TYPES.ERASER].includes(activeTool)
        ? null
        : t(activeTool === TOOL_TYPES.SLIDE ? 'pr.hint.slide' : 'pr.hint.transform');

    // Format learned brush note length in musical terms (16 steps = Bar, 4 = 1/4, 2 = 1/8, 1 = 1/16, 0.5 = 1/32)
    const formatNoteLengthLabel = (steps) => {
        if (steps == null) {
            // Follows the grid
            const triplets = { '2.67T': '1/4T', '1.33T': '1/8T', '0.67T': '1/16T' };
            return triplets[snapValue] || formatNoteLengthLabel(Number(snapValue) || 1);
        }
        const map = { 16: 'Bar', 8: '1/2', 4: '1/4', 2: '1/8', 1: '1/16', 0.5: '1/32', 0.25: '1/64' };
        if (map[steps]) return map[steps];
        return `${Number(steps.toFixed(2))} st`;
    };
    const brushTpl = noteInteractions.brushNoteTemplate || { length: null, velocity: 100 };

    return (
        <div className="prv5-container piano-roll-v7" data-panel="piano-roll">
            {/* ✅ Count-in Overlay */}
            <CountInOverlay
                isCountingIn={isCountingIn}
                countInBars={countInBars}
                bpm={bpm}
                onComplete={() => {
                    setIsCountingIn(false);
                }}
            />

            <Toolbar
                currentInstrument={coloredInstrument}
                instruments={instruments}
                noteCountByInstrument={noteCountByInstrument}
                onSelectInstrument={handleSelectInstrument}
                onEditInstrument={handleEditInstrument}
                snapValue={snapValue}
                onSnapChange={setSnapValue}
                activeTool={activeTool}
                onToolChange={handleToolChange}
                compact={compact}
                touchPan={touchPan}
                onTouchPan={() => setTouchPan(true)}
                onFitToNotes={handleFitToNotes}
                selectedCount={selectedNoteIds.size}
                canUndo={historyInfo.canUndo}
                canRedo={historyInfo.canRedo}
                onUndo={handleUndo}
                onRedo={handleRedo}
                lastUndoLabel={historyInfo.lastCommand}
                nextRedoLabel={historyInfo.nextRedoCommand}
                keyboardPianoMode={keyboardPianoMode}
                onKeyboardPianoModeChange={setKeyboardPianoMode}
                keyboardPianoSettings={keyboardPianoSettings}
                onKeyboardPianoSettingsChange={setKeyboardPianoSettings}
                showGhostNotes={showGhostNotes}
                onGhostNotesToggle={toggleGhostNotes}
                showVelocityLane={showVelocityLane}
                onShowVelocityLaneChange={setShowVelocityLane}
                showCCLanes={showCCLanes}
                onShowCCLanesChange={setShowCCLanes}
                showNoteProperties={showNoteProperties}
                onShowNotePropertiesChange={setShowNoteProperties}
                scaleHighlight={scaleSystem}
                scaleHighlightEnabled={scaleHighlightEnabled}
                onScaleChange={(root, scaleType) => {
                    scaleSystem.setScale(root, scaleType);
                    savePianoRollPrefs({ scaleRoot: root, scaleType });
                }}
                onScaleHighlightToggle={() => setScaleHighlightEnabled(prev => !prev)}
                isRecording={isRecording || isCountingIn}
                onRecordToggle={async () => {
                    if (!(await toggleRecording())) return;
                    // For this take only: the switch in the header is the user's own setting
                    usePlaybackStore.setState({ keyboardPianoMode: true });
                    handleToolChange('select');
                }}
                onHum={currentInstrument ? hum.open : null}
                humRefused={hasPitch ? null : t('pr.hum.noKeys')}
                onQuantizeSelected={noteActions.onQuantize}
                onHumanizeSelected={noteActions.onHumanize}
                onGlueSelected={noteInteractions.glueSelection}
                onToggleShortcuts={() => setShowShortcuts(prev => !prev)}
            />
            <div className="prv5-map-row">
            <ViewBar
                className="prv5-map"
                onWheel={wheelBeside}
                range={rangeX}
                total={mapSteps * BASE_STEP_WIDTH}
                least={leastShown(mapSteps * BASE_STEP_WIDTH, Math.max(1, gridViewportWidth), MAX_ZOOM_X)}
                onRange={(range, edge) => showViewRange('x', range, edge)}
                paint={paintNotes}
                title={timelineTexts.noteMap}
            />
            <ScaleCorner
                scale={zoomY}
                min={engine.eventHandlers.limitsOf('y').min}
                max={MAX_ZOOM_Y}
                onScale={(scale) => showViewRange('y', { from: rangeY.from, to: rangeY.from + gridViewportHeight / scale }, 'end')}
                title={timelineTexts.keyCorner}
            />
            </div>
            {hum.phase !== 'closed' && <HumStrip hum={hum} rollKey={rollKey} hasBeat={hasBeat} patternEnd={hasBeat ? patternSteps(openPattern) : Infinity} />}
            <div className="prv5-stage">
            <div
                ref={containerRef}
                className="prv5-canvas-container"
                data-tool={panMode ? 'pan' : activeTool}
                style={{ cursor: ruler.cursor || (panMode ? CURSORS.grab : currentCursor) }}
                tabIndex={0}
                onMouseDown={(e) => {
                    if (e.button === 1) {
                        e.preventDefault();
                        engine.eventHandlers.onMouseDown?.(e);
                        return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = e.clientX - rect.left;
                    const y = e.clientY - rect.top;
                    const isInRuler = y <= 30;
                    const isInKeyboard = x <= 80 && y > 30;
                    const isInGrid = x > 80 && y > 30;

                    if (isInRuler) {
                        e.stopPropagation(); // ✅ Prevent TimelineController scrubbing
                        ruler.press(e);
                    } else if (isInKeyboard) {
                        // ✅ Keyboard preview - start playing note on mouse down
                        handleKeyboardMouseDown(e);
                    } else if (isInGrid && panMode && e.button === 0) {
                        e.preventDefault();
                        engine.eventHandlers.onMouseDown(e, true);
                    } else if (isInGrid) {
                        noteInteractions.handleMouseDown(e);
                    }
                }}
                onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const y = e.clientY - rect.top;
                    const isInRuler = y <= 30;

                    if (isInRuler) {
                        e.stopPropagation(); // ✅ Prevent TimelineController scrubbing
                    }
                    ruler.hover(e);
                    // The ruler has its own pointer; the keys and the grid share the tools'
                    if (!panMode && !isInRuler && !ruler.isDragging) noteInteractions.handleMouseMove(e);
                }}
                onMouseUp={(e) => {
                    // ✅ Stop keyboard preview note if active
                    handleKeyboardMouseUp();
                    noteInteractions.handleMouseUp(e);
                }}
                onMouseLeave={(e) => {
                    // ✅ Stop keyboard preview note if mouse leaves canvas
                    handleKeyboardMouseUp();
                    noteInteractions.handleMouseUp(e);
                }}
                onKeyDown={(e) => {
                    // Delegate all keyboard shortcuts to noteInteractions handler

                    if (noteInteractions.handleKeyDown(e)) {
                        return;
                    }
                }}
                onKeyUp={(e) => {
                    // ✅ RECORDING: Handle keyboard Note Off events
                    if (noteInteractions.handleKeyUp) {
                        noteInteractions.handleKeyUp(e);
                    }
                }}
                onDoubleClick={(e) => ruler.isOnRuler(e) && ruler.act(e)}
                onContextMenu={(e) => {
                    e.preventDefault();
                    if (ruler.isOnRuler(e)) ruler.act(e);
                }}
            >
                <canvas ref={gridCanvasRef} className="prv5-canvas prv5-canvas-grid" />
                <canvas ref={notesCanvasRef} className="prv5-canvas prv5-canvas-notes" />
                <canvas ref={playheadCanvasRef} className="prv5-canvas prv5-canvas-playhead" />
                {hum.phase !== 'closed' && <HumLayer hum={hum} viewport={engine.viewport} dimensions={engine.dimensions} color={noteColor} onPlace={showVoice} />}
                {hum.phase === 'closed' && hasPitch && !notes.length && !isRecording && !isCountingIn && (
                    <button type="button" className="prv7-hum-invite" onMouseDown={(e) => e.stopPropagation()} onClick={hum.open}>
                        <Mic size={14} />{t('pr.hum.invite')}
                    </button>
                )}

                {markers.filter((m) => m.id === editedMarker?.id).map((marker) => (
                    <MarkerEditor
                        key={marker.id}
                        marker={marker}
                        at={editedMarker}
                        place={`${Math.floor(marker.time / 16) + 1}:${Math.floor((marker.time % 16) / 4) + 1}`}
                        texts={timelineTexts}
                        onChange={(changes) => updateMarker(marker.id, changes)}
                        onJump={() => seekRuler(marker.time)}
                        onRemove={() => changeMarkers((list) => list.filter((m) => m.id !== marker.id), 'Remove marker')}
                        onClose={() => setEditedMarker(null)}
                    />
                ))}

                {/* ✅ Empty project overlay when no instrument exists */}
                {!currentInstrument && (
                    <div className="prv7-empty-overlay">
                        <div className="prv7-empty-card">
                            <h3>{t('pr.emptyTitle')}</h3>
                            <p>{t('pr.emptySubtitle')}</p>
                            <button
                                type="button"
                                className="prv7-empty-cta"
                                onClick={() => usePanelsStore.getState().setInstrumentPickerOpen(true)}
                            >
                                <Plus size={15} />
                                <span>{t('pr.addInstrumentCta')}</span>
                            </button>
                        </div>
                    </div>
                )}

                {/* Developer performance HUD (hidden by default — toggle with Ctrl+Shift+D) */}
                {showPerf && (
                    <div className="prv5-debug-overlay">
                        <div style={{
                            fontSize: '13px',
                            fontWeight: 'bold',
                            color: fps >= 55 ? '#00ff88' : fps >= 40 ? '#ffaa00' : '#ff4444'
                        }}>
                            FPS: {fps}
                        </div>
                        <div>Scroll: {Math.round(engine.viewport.scrollX)}, {Math.round(engine.viewport.scrollY)}</div>
                        <div>Zoom: {engine.viewport.zoomX.toFixed(2)}x, {engine.viewport.zoomY.toFixed(2)}y</div>
                        <div>LOD: {engine.lod} | Quality: {qualityLevel.toUpperCase()}</div>
                        <div>Min: {Math.round(performanceMonitor.metrics.minFps)} | Max: {Math.round(performanceMonitor.metrics.maxFps)} | Drop: {performanceMonitor.metrics.droppedFrames}</div>
                    </div>
                )}
            </div>
            <ViewBar
                orientation="vertical"
                className="prv5-height-bar"
                zooms={false}
                inside
                onWheel={wheelBeside}
                range={rangeY}
                total={engine.dimensions.totalHeight / zoomY}
                onRange={(range, edge) => showViewRange('y', range, edge)}
                title={timelineTexts.keyBar}
            />
            </div>

            {/* The lanes scroll among themselves, so the status bar and the grid always stay */}
            <div className="prv7-lanes" ref={lanesRef}>
            {/* ✅ VELOCITY LANE (toggleable, persisted) */}
            {showVelocityLane && (
                <VelocityLane
                    noteColor={noteColor}
                    notes={noteInteractions.notes}
                    selectedNoteIds={selectedNoteIdsArray || []}
                    onNoteVelocityChange={handleNoteVelocityChange}
                    onNotesVelocityChange={handleNotesVelocityChange}
                    onNotesVelocityBatch={handleNotesVelocityBatch}
                    onNoteSelect={noteInteractions.selectNote}
                    onNoteHover={setLaneHoveredNoteId}
                    onDeselectAll={noteInteractions.deselectAll}
                    dimensions={engine.dimensions}
                    viewport={engine.viewport}
                    activeTool={activeTool}
                    velocityTool={velocityTool}
                    brushSize={velocityBrushSize}
                    onVelocityToolChange={setVelocityTool}
                />
            )}

            {/* ✅ PHASE 2: CC LANES */}
            {showCCLanes && activePatternId && currentInstrument && (
                <CCLanes
                    key={`${activePatternId}.${currentInstrument.id}`}
                    patternId={activePatternId}
                    instrumentId={currentInstrument.id}
                    onScroll={handleCCLanesScroll}
                    dimensions={engine.dimensions}
                    viewport={engine.viewport}
                    activeTool={activeTool}
                    snapValue={snapValue}
                />
            )}
            </div>

            {showNoteProperties && (
                <NotePropertiesPanel
                    selectedNote={selectedNote}
                    controls={noteControls(currentInstrument, liveInstrument)}
                    onChange={handleNoteSettings}
                    collapsed={propertiesPanelCollapsed}
                    onToggleCollapse={() => setPropertiesPanelCollapsed(prev => !prev)}
                    allNotes={noteInteractions.notes}
                />
            )}

            {/* ✅ STUDIO STATUS BAR */}
            <div className="prv7-statusbar">
                <span className="prv7-status-item">{activePatternName}</span>
                <span className="prv7-status-item">
                    {selectedNoteIds.size > 0
                        ? `${selectedNoteIds.size} / ${noteInteractions.notes.length} ${t('pr.selected')}`
                        : `${noteInteractions.notes.length} ${t('pr.notesCount')}`}
                </span>
                {activeToolHint && <span className="prv7-status-tip">{activeToolHint}</span>}
                <button
                    type="button"
                    className="prv7-status-brush"
                    disabled={brushTpl.length == null}
                    onClick={() => noteInteractions.resetNoteLengthIntent?.()}
                    title={brushTpl.length != null ? t('pr.brushResetHint') : t('pr.brushAutoHint')}
                >
                    {t('pr.brushLen')}: {formatNoteLengthLabel(brushTpl.length)}, {brushTpl.velocity}
                </button>
            </div>

            {/* ✅ SHORTCUTS PANEL */}
            <ShortcutsPanel
                isOpen={showShortcuts}
                onClose={() => setShowShortcuts(false)}
            />
        </div>
    );
}

export default PianoRoll;
