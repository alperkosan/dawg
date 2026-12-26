
// src/features/piano_roll_v5/usePianoRollEngine.js
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { uiUpdateManager, UPDATE_PRIORITIES, UPDATE_FREQUENCIES } from '@/lib/core/UIUpdateManager.js';
import { setGlobalCursor, clearGlobalCursor } from '@/lib/ui/cursorSystem';
import { isTrackpad, moveView, settleZoom, wheelAxis, wheelZoom, zoomTo } from '@/lib/ui/viewMotion';


// --- SABİTLER VE LİMİTLER ---
const RULER_HEIGHT = 30;
const KEYBOARD_WIDTH = 80;
const TOTAL_KEYS = 128;
const STEPS_PER_BAR = 16;
const TOTAL_BARS = 1000;
const BASE_STEP_WIDTH = 20; // 100% zoom = 320px/bar (~3-4 bars comfortably visible)
const BASE_KEY_HEIGHT = 20; // 100% vertical zoom = 20px/key (~1.5-2 octaves visible)
const MIN_ZOOM_X = 0.15;    // ~20 bars visible without collapsing notes to dust
const MAX_ZOOM_X = 6.0;     // 120px/step for surgical 1/64 editing
const MIN_ZOOM_Y = 0.6;     // 12px/key compact overview
const MAX_ZOOM_Y = 2.2;     // 44px/key detailed view

export function usePianoRollEngine(containerRef, playbackControls = {}) {
    const {
        setTransportPosition,
        initialSnapValue = 4,
        initialZoomX = 1.0,
        initialZoomY = 1.0,
    } = playbackControls;

    const clampedInitialZoomX = Math.max(MIN_ZOOM_X, Math.min(MAX_ZOOM_X, initialZoomX || 1.0));
    const clampedInitialZoomY = Math.max(MIN_ZOOM_Y, Math.min(MAX_ZOOM_Y, initialZoomY || 1.0));

    const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
    const [snapValue, setSnapValue] = useState(initialSnapValue);

    const viewportRef = useRef({
        scrollX: 0, scrollY: 0, zoomX: clampedInitialZoomX, zoomY: clampedInitialZoomY,
        targetScrollX: 0, targetScrollY: 0, targetZoomX: clampedInitialZoomX, targetZoomY: clampedInitialZoomY
    });

    const hasSetInitialScrollRef = useRef(false);

    const [, setRenderTrigger] = useState(0);
    const isPanningRef = useRef(false);
    const lastMousePosRef = useRef({ x: 0, y: 0 });
    const isSettingLoopRef = useRef(false);
    const loopStartPointRef = useRef(0);
    const { setLoopRegion } = usePlaybackStore.getState();

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        const resizeObserver = new ResizeObserver(entries => {
            const { width, height } = entries[0].contentRect;
            setViewportSize({ width, height });

            // Set initial scroll to C4 (MIDI note 60) on first load
            if (!hasSetInitialScrollRef.current && width > 0 && height > 0) {
                const C4_MIDI_NOTE = 60;
                const keyHeight = BASE_KEY_HEIGHT * viewportRef.current.zoomY;
                const totalHeight = TOTAL_KEYS * keyHeight;

                // Calculate Y position of C4 (piano keys are inverted: 127 at top, 0 at bottom)
                const c4YPosition = (127 - C4_MIDI_NOTE) * keyHeight;

                // Center C4 in viewport
                const initialScrollY = c4YPosition - ((height - RULER_HEIGHT) / 2);
                const maxScrollY = Math.max(0, totalHeight - (height - RULER_HEIGHT));
                const clampedScrollY = Math.max(0, Math.min(maxScrollY, initialScrollY));

                viewportRef.current.scrollY = clampedScrollY;
                viewportRef.current.targetScrollY = clampedScrollY;
                hasSetInitialScrollRef.current = true;

                setRenderTrigger(Date.now());
            }
        });
        resizeObserver.observe(container);
        setViewportSize({ width: container.clientWidth, height: container.clientHeight });
        return () => resizeObserver.disconnect();
    }, [containerRef]);

    useEffect(() => {
        console.log('🎹 PianoRoll: Starting UIUpdateManager-based viewport animation');

        // Subscribe to UIUpdateManager for smooth viewport animations
        const unsubscribe = uiUpdateManager.subscribe(
            'piano-roll-viewport-animation',
            () => {
                if (moveView(viewportRef.current)) setRenderTrigger(Date.now());
            },
            UPDATE_PRIORITIES.LOW, // Can defer if frame budget exceeded
            UPDATE_FREQUENCIES.REALTIME // 60fps attempt - frame budget protects
        );

        return () => {
            unsubscribe();
            console.log('🎹 PianoRoll: Stopped UIUpdateManager-based viewport animation');
        };
    }, []);

    const zoomLimits = useCallback((axis) => (axis === 'x'
        ? { min: MIN_ZOOM_X, max: MAX_ZOOM_X, size: TOTAL_BARS * STEPS_PER_BAR * BASE_STEP_WIDTH, visible: Math.max(1, viewportSize.width - KEYBOARD_WIDTH) }
        : { min: MIN_ZOOM_Y, max: MAX_ZOOM_Y, size: TOTAL_KEYS * BASE_KEY_HEIGHT, visible: Math.max(1, viewportSize.height - RULER_HEIGHT) }
    ), [viewportSize.width, viewportSize.height]);

    const handleWheel = useCallback((e) => {
        // Ctrl + wheel zooms the time, with Shift or Alt the key height: as in the arrangement (viewMotion)
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const vp = viewportRef.current;
            const axis = wheelAxis(e);
            const rect = containerRef.current.getBoundingClientRect();
            const at = axis === 'x' ? e.clientX - rect.left - KEYBOARD_WIDTH : e.clientY - rect.top - RULER_HEIGHT;
            const zoom = (axis === 'x' ? vp.targetZoomX : vp.targetZoomY) * wheelZoom(e);
            zoomTo(vp, axis, zoom, Math.max(0, at), zoomLimits(axis));
            return;
        }

        // ✅ UX FIX: Don't scroll when Alt is pressed (used for velocity adjustment)
        // But only if Ctrl is not pressed (Ctrl has priority)
        if (e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        e.preventDefault();
        const { deltaX, deltaY } = e;
        const vp = viewportRef.current;
        delete vp.held;

        // ✅ UX FIX: Shift + Mouse Wheel scrolls horizontally on Windows/Linux mice where deltaX is 0
        if (e.shiftKey && Math.abs(deltaX) < 1) {
            vp.targetScrollX += deltaY;
        } else {
            vp.targetScrollX += deltaX;
            vp.targetScrollY += deltaY;
        }

        const totalWidth = TOTAL_BARS * STEPS_PER_BAR * BASE_STEP_WIDTH * vp.targetZoomX;
        const totalHeight = TOTAL_KEYS * BASE_KEY_HEIGHT * vp.targetZoomY;
        const maxScrollX = Math.max(0, totalWidth - (viewportSize.width - KEYBOARD_WIDTH));
        const maxScrollY = Math.max(0, totalHeight - (viewportSize.height - RULER_HEIGHT));
        vp.targetScrollX = Math.max(0, Math.min(maxScrollX, vp.targetScrollX));
        vp.targetScrollY = Math.max(0, Math.min(maxScrollY, vp.targetScrollY));

        if (isTrackpad(e)) {
            vp.scrollX = vp.targetScrollX;
            vp.scrollY = vp.targetScrollY;
            setRenderTrigger(n => n + 1);
        }
    }, [containerRef, zoomLimits, viewportSize.width, viewportSize.height]);

    const handleMouseDown = useCallback((e) => {
        const { offsetY, offsetX, button } = e;
        const vp = viewportRef.current;
        if (offsetY <= RULER_HEIGHT && button === 0) {
            const mouseX = offsetX - KEYBOARD_WIDTH;
            // ✅ FIX: scrollX is in screen coordinates
            // After translate(-scrollX), screen x=mouseX corresponds to world x=scrollX + mouseX
            // But scrollX is screen, so worldX = scrollX + mouseX (both screen, but after translate they map to world)
            // Actually, after translate(-scrollX), screen x=0 maps to world x=scrollX
            // So screen x=mouseX maps to world x=scrollX + mouseX
            // But scrollX is screen pixels, so we need to convert to world: worldX = (scrollX + mouseX) / zoomX * BASE_STEP_WIDTH / BASE_STEP_WIDTH
            // Actually simpler: worldX = scrollX + mouseX (after translate, 1:1 mapping)
            // Then convert to step: step = worldX / stepWidth = (scrollX + mouseX) / (BASE_STEP_WIDTH * zoomX)
            const worldX = vp.scrollX + mouseX; // After translate, screen and world are 1:1
            const stepWidth = BASE_STEP_WIDTH * vp.zoomX;
            const step = Math.floor(worldX / stepWidth);

            // ✅ UNIFIED TIMELINE CONTROL: Use TransportController for consistent behavior
            try {
                // Use the new TransportController via AudioContextService
                const transportController = AudioContextService.getTransportController();
                transportController.jumpToStep(step, { updateUI: true });
            } catch (error) {
                console.warn('TransportController not available, using fallback:', error);

                // Fallback to legacy behavior
                if (setTransportPosition) {
                    const beatPosition = step / 4;
                    const bar = Math.floor(beatPosition / 4);
                    const beat = Math.floor(beatPosition % 4);
                    const tick = Math.floor((beatPosition % 1) * 480);
                    const transportPos = `${bar + 1}:${beat + 1}:${tick} `;
                    setTransportPosition(transportPos, step);
                } else {
                    isSettingLoopRef.current = true;
                    loopStartPointRef.current = step;
                    setLoopRegion(step, step + 1);
                }
            }
            return;
        }
        if (button === 1) {
            isPanningRef.current = true;
            lastMousePosRef.current = { x: e.clientX, y: e.clientY };
            setGlobalCursor('grabbing');
        }
    }, [setLoopRegion, setTransportPosition]);

    const handleMouseMove = useCallback((e) => {
        const vp = viewportRef.current;
        if (isSettingLoopRef.current) {
            const { offsetX } = e;
            const mouseX = offsetX - KEYBOARD_WIDTH;
            // ✅ FIX: scrollX is in screen coordinates
            // After translate(-scrollX), screen x=mouseX corresponds to world x=scrollX + mouseX
            const worldX = vp.scrollX + mouseX; // After translate, screen and world are 1:1
            const stepWidth = BASE_STEP_WIDTH * vp.zoomX;
            const currentStep = Math.floor(worldX / stepWidth);
            setLoopRegion(loopStartPointRef.current, currentStep);
            return;
        }
        if (isPanningRef.current) {
            const deltaX = e.clientX - lastMousePosRef.current.x;
            const deltaY = e.clientY - lastMousePosRef.current.y;
            lastMousePosRef.current = { x: e.clientX, y: e.clientY };
            // ✅ FIX: scrollX is in screen coordinates, pan by delta directly
            vp.targetScrollX -= deltaX;
            vp.targetScrollY -= deltaY;
            const totalWidth = TOTAL_BARS * STEPS_PER_BAR * BASE_STEP_WIDTH * vp.targetZoomX;
            const totalHeight = TOTAL_KEYS * BASE_KEY_HEIGHT * vp.targetZoomY;
            const maxScrollX = Math.max(0, totalWidth - (viewportSize.width - KEYBOARD_WIDTH));
            const maxScrollY = Math.max(0, totalHeight - (viewportSize.height - RULER_HEIGHT));
            vp.targetScrollX = Math.max(0, Math.min(maxScrollX, vp.targetScrollX));
            vp.targetScrollY = Math.max(0, Math.min(maxScrollY, vp.targetScrollY));
            // The canvas stays under the hand
            vp.scrollX = vp.targetScrollX;
            vp.scrollY = vp.targetScrollY;
            setRenderTrigger(n => n + 1);
        }
    }, [viewportSize.width, viewportSize.height, setLoopRegion]);

    const handleMouseUp = useCallback((e) => {
        if (isSettingLoopRef.current) isSettingLoopRef.current = false;
        if (e?.button === 1 || isPanningRef.current) {
            isPanningRef.current = false;
            clearGlobalCursor();
        }
    }, []);

    useEffect(() => () => {
        if (isPanningRef.current) {
            isPanningRef.current = false;
            clearGlobalCursor();
        }
    }, []);

    useEffect(() => {
        const container = containerRef.current;
        if (container) container.addEventListener('wheel', handleWheel, { passive: false });
        return () => { if (container) container.removeEventListener('wheel', handleWheel); };
    }, [containerRef, handleWheel]);

    const viewportData = viewportRef.current;

    const dimensions = useMemo(() => {
        const stepWidth = BASE_STEP_WIDTH * viewportData.zoomX;
        const keyHeight = BASE_KEY_HEIGHT * viewportData.zoomY;
        const totalSteps = TOTAL_BARS * STEPS_PER_BAR;
        return {
            keyHeight, stepWidth,
            baseStepWidth: BASE_STEP_WIDTH,
            baseKeyHeight: BASE_KEY_HEIGHT,
            totalKeys: TOTAL_KEYS, totalSteps,
            totalWidth: totalSteps * stepWidth,
            totalHeight: TOTAL_KEYS * keyHeight,
        };
    }, [viewportData.zoomX, viewportData.zoomY]);

    const lod = useMemo(() => {
        const stepWidth = BASE_STEP_WIDTH * viewportData.zoomX;
        if (stepWidth < 2.5) return 4;  // Ultra zoomed out (~25+ bars)
        if (stepWidth < 5) return 3;    // Far out (~12-25 bars)
        if (stepWidth < 10) return 2;   // Overview (~6-12 bars)
        if (stepWidth < 18) return 1;   // Standard (~3-6 bars)
        return 0;                       // Detailed (<=3 bars)
    }, [viewportData.zoomX]);

    const visibleSteps = useMemo(() => {
        if (!dimensions.stepWidth) return { startStep: 0, endStep: 0 };
        // ⚡ PERFORMANCE: Minimal buffer (1 step each side) for edge cases only
        const buffer = 1;
        const start = Math.floor(viewportData.scrollX / dimensions.stepWidth) - buffer;
        const end = Math.ceil((viewportData.scrollX + viewportSize.width) / dimensions.stepWidth) + buffer;
        return {
            startStep: Math.max(0, start),
            endStep: Math.min(dimensions.totalSteps, end),
        };
    }, [viewportData.scrollX, viewportSize.width, dimensions.stepWidth, dimensions.totalSteps]);

    const visibleKeys = useMemo(() => {
        if (!dimensions.keyHeight) return { startKey: 0, endKey: 0 };
        // ⚡ PERFORMANCE: Minimal buffer (1 key each side) for edge cases only
        const buffer = 1;
        const start = Math.floor(viewportData.scrollY / dimensions.keyHeight) - buffer;
        const end = Math.ceil((viewportData.scrollY + viewportSize.height) / dimensions.keyHeight) + buffer;
        return {
            startKey: Math.max(0, start),
            endKey: Math.min(dimensions.totalKeys - 1, end),
        };
    }, [viewportData.scrollY, viewportSize.height, dimensions.keyHeight, dimensions.totalKeys]);

    // --- Touch handling for 2-finger zoom/pan ---
    const lastTouchRef = useRef({ dist: 0, x: 0, y: 0 });

    const handleTouchStart = useCallback((e) => {
        if (e.touches.length === 2) {
            e.preventDefault();
            const t1 = e.touches[0];
            const t2 = e.touches[1];
            const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
            const cx = (t1.clientX + t2.clientX) / 2;
            const cy = (t1.clientY + t2.clientY) / 2;
            lastTouchRef.current = { dist, x: cx, y: cy };
        }
    }, []);

    const handleTouchMove = useCallback((e) => {
        // Prevent default scrolling for all touch events in canvas
        if (e.cancelable) e.preventDefault();

        if (e.touches.length === 2) {
            const vp = viewportRef.current;
            const t1 = e.touches[0];
            const t2 = e.touches[1];

            const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
            const cx = (t1.clientX + t2.clientX) / 2;
            const cy = (t1.clientY + t2.clientY) / 2;

            // Pan
            const dx = cx - lastTouchRef.current.x;
            const dy = cy - lastTouchRef.current.y;

            // Apply pan
            settleZoom(vp);
            vp.scrollX = vp.targetScrollX = Math.max(0, vp.targetScrollX - dx);
            vp.scrollY = vp.targetScrollY = Math.max(0, vp.targetScrollY - dy);

            // Zoom
            if (lastTouchRef.current.dist > 0) {
                const scale = dist / lastTouchRef.current.dist;

                // Limit zoom speed
                const smoothedScale = 1 + (scale - 1) * 0.8;

                // What lies between the fingers stays between them
                const rect = containerRef.current.getBoundingClientRect();
                zoomTo(vp, 'x', vp.targetZoomX * smoothedScale, Math.max(0, cx - rect.left - KEYBOARD_WIDTH), zoomLimits('x'));
                zoomTo(vp, 'y', vp.targetZoomY * smoothedScale, Math.max(0, cy - rect.top - RULER_HEIGHT), zoomLimits('y'));
            }

            lastTouchRef.current = { dist, x: cx, y: cy };
            setRenderTrigger(Date.now());
        }
    }, [containerRef, zoomLimits]);

    const handleTouchEnd = useCallback((e) => {
        // Cleanup if needed
    }, []);

    // ✅ Programmatic viewport control (scroll + zoom + fit-to-notes)
    const updateViewport = useCallback(({ scrollX, scrollY, zoomX, zoomY, smooth = true }) => {
        const vp = viewportRef.current;
        let instantChanged = false;

        // Only the zoom is given: towards the middle of what is on screen
        if (scrollX === undefined && scrollY === undefined && smooth) {
            if (Number.isFinite(zoomX)) zoomTo(vp, 'x', zoomX, zoomLimits('x').visible / 2, zoomLimits('x'));
            if (Number.isFinite(zoomY)) zoomTo(vp, 'y', zoomY, zoomLimits('y').visible / 2, zoomLimits('y'));
            return;
        }
        delete vp.held;

        let nextZoomX = vp.targetZoomX;
        let nextZoomY = vp.targetZoomY;

        if (zoomX !== undefined && Number.isFinite(zoomX)) {
            nextZoomX = Math.max(MIN_ZOOM_X, Math.min(MAX_ZOOM_X, zoomX));
            if (smooth) {
                vp.targetZoomX = nextZoomX;
            } else {
                vp.zoomX = nextZoomX;
                vp.targetZoomX = nextZoomX;
                instantChanged = true;
            }
        }
        if (zoomY !== undefined && Number.isFinite(zoomY)) {
            nextZoomY = Math.max(MIN_ZOOM_Y, Math.min(MAX_ZOOM_Y, zoomY));
            if (smooth) {
                vp.targetZoomY = nextZoomY;
            } else {
                vp.zoomY = nextZoomY;
                vp.targetZoomY = nextZoomY;
                instantChanged = true;
            }
        }

        const effectiveTotalWidth = TOTAL_BARS * STEPS_PER_BAR * BASE_STEP_WIDTH * nextZoomX;
        const effectiveTotalHeight = TOTAL_KEYS * BASE_KEY_HEIGHT * nextZoomY;

        if (scrollX !== undefined && Number.isFinite(scrollX)) {
            const maxScrollX = Math.max(0, effectiveTotalWidth - Math.max(1, viewportSize.width - KEYBOARD_WIDTH));
            const clampedScrollX = Math.max(0, Math.min(maxScrollX, scrollX));

            if (smooth) {
                vp.targetScrollX = clampedScrollX;
            } else {
                vp.scrollX = clampedScrollX;
                vp.targetScrollX = clampedScrollX;
                instantChanged = true;
            }
        }
        if (scrollY !== undefined && Number.isFinite(scrollY)) {
            const maxScrollY = Math.max(0, effectiveTotalHeight - Math.max(1, viewportSize.height - RULER_HEIGHT));
            const clampedScrollY = Math.max(0, Math.min(maxScrollY, scrollY));

            if (smooth) {
                vp.targetScrollY = clampedScrollY;
            } else {
                vp.scrollY = clampedScrollY;
                vp.targetScrollY = clampedScrollY;
                instantChanged = true;
            }
        }

        if (instantChanged || smooth) {
            setRenderTrigger(Date.now());
        }
    }, [viewportSize, zoomLimits]);

    // Attach non-passive listeners for touch
    useEffect(() => {
        const container = containerRef.current;
        if (container) {
            container.addEventListener('touchstart', handleTouchStart, { passive: false });
            container.addEventListener('touchmove', handleTouchMove, { passive: false });
            container.addEventListener('touchend', handleTouchEnd);
            return () => {
                container.removeEventListener('touchstart', handleTouchStart);
                container.removeEventListener('touchmove', handleTouchMove);
                container.removeEventListener('touchend', handleTouchEnd);
            };
        }
    }, [containerRef, handleTouchStart, handleTouchMove, handleTouchEnd]);

    return {
        viewport: { ...viewportData, width: viewportSize.width, height: viewportSize.height, visibleSteps, visibleKeys },
        dimensions,
        lod,
        snapValue,
        setSnapValue,
        eventHandlers: {
            onMouseDown: handleMouseDown,
            onMouseMove: handleMouseMove,
            onMouseUp: handleMouseUp,
            onMouseLeave: handleMouseUp,
            // Touch events are attached via ref/effect, but we can expose them if needed 
            // via React props if we prefer that over addEventListener
            // But addEventListener { passive: false } is required for e.preventDefault()
            updateViewport
        }
    };
}