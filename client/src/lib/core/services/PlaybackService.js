/**
 * PlaybackService - Extracted from PlaybackManager
 * 
 * Handles playback state and control:
 * - Play/Stop/Pause/Resume
 * - Loop configuration
 * - Position tracking
 * - Mode switching (Pattern/Song)
 * 
 * @module lib/core/services/PlaybackService
 */

import { logger, NAMESPACES } from '../../utils/debugLogger.js';
import { prepareNotes } from '../utils/channelNotes.js';
import { idleDetector } from '../../utils/IdleDetector.js';
import { calculatePatternLoopLength, calculateArrangementLoopLength } from '../../utils/patternUtils.js';
import EventBus from '../EventBus.js';
import { PlaybackServiceAdapter } from './PlaybackServiceAdapter.js';
import { initSchedulerDiagnostics } from '../scheduling/SchedulerDiagnostics.js';

export class PlaybackService {
    /**
     * @param {NativeAudioEngine} engine - Parent audio engine
     */
    constructor(engine) {
        this.engine = engine;

        // ✅ UNIFIED TRANSPORT: isPlaying/isPaused now delegated to transport (SAB)
        // Local fields are fallbacks only
        this._fallbackIsPlaying = false;
        this._fallbackIsPaused = false;
        // ✅ CRITICAL FIX: Position now reads from Transport (Single Source of Truth)
        this._currentPosition = 0; // Backing field for fallback only
        this.startTime = 0;

        // ✅ SCHEDULER SERVICE: Backing field (can be set by PlaybackFacade or use engine's lazy getter)
        this._schedulerService = null;

        // Mode
        this.playbackMode = 'pattern'; // 'pattern' | 'song'

        // ✅ CRITICAL FIX: Loop settings now read from Transport (Single Source of Truth)
        // Keeping backing fields for fallback only
        this.loopSettings = {
            start: 0,
            end: 64,
            length: 64,
            enabled: true,
            auto: true
        };

        // Active pattern
        this.activePatternId = null;

        // ✅ PHASE 0 FIX: Tick-based loop restart deduplication
        this._lastHandledLoopTick = -1; // Track last handled loop boundary tick

        // Position update rate
        this.positionUpdateRate = 60; // Hz
        this._positionInterval = null;

        // ✅ PHASE 2.2: Scheduling optimizer for debounced scheduling
        this.schedulingOptimizer = this.engine.schedulingOptimizer;

        // Event listeners
        this._listeners = new Map();
        this._boundHandleLoopRestart = this._handleLoopRestart.bind(this);
        this._pendingBpmChange = null;

        // Re-entrancy & anti-click master gain restoration state
        this._isStartingPlayback = false;
        this._savedMasterGain = null;
        this._seekRestoreEndTime = 0;
        this._stopRestoreTimer = null;
        this._seekGainCleanupTimer = null;

        // ✅ LIVE NOTE SCHEDULING: Bind global events for immediate note scheduling
        this._bindGlobalEvents();

        // ===== NEW: CONTINUOUS SCHEDULER ADAPTER =====
        // Will be initialized by PlaybackFacade after schedulerService is set
        this.schedulerAdapter = null;

        // ===== DIAGNOSTICS =====
        // Will be initialized after schedulerAdapter is set
        this._diagnosticsInitialized = false;
    }

    /**
     * Initialize ContinuousScheduler adapter
     * Called by PlaybackFacade after schedulerService is set
     */
    initializeSchedulerAdapter() {
        if (this.schedulerAdapter) {
            console.warn('⚠️ [PlaybackService] SchedulerAdapter already initialized');
            return;
        }

        this.schedulerAdapter = new PlaybackServiceAdapter(this);
        console.log('✨ [PlaybackService] ContinuousScheduler adapter initialized');

        // Initialize diagnostics after adapter is ready
        if (!this._diagnosticsInitialized) {
            initSchedulerDiagnostics(this);
            this._diagnosticsInitialized = true;
        }
    }

    // ✅ UNIFIED TRANSPORT: SAB-backed getters (delegate to NativeTransportSystem)
    get isPlaying() {
        return this.transport?.isPlaying ?? this._fallbackIsPlaying;
    }

    set isPlaying(value) {
        this._fallbackIsPlaying = value;
    }

    get isPaused() {
        return this.transport?.isPaused ?? this._fallbackIsPaused;
    }

    set isPaused(value) {
        this._fallbackIsPaused = value;
    }

    // =================== SINGLE SOURCE OF TRUTH GETTERS ===================

    /**
     * Get current playback position in steps
     * @returns {number} Current position (derived from Transport)
     */
    get currentPosition() {
        // Read from Transport (single source of truth) — use ?? so step 0 is not treated as falsy!
        const transportStep = this.transport?.getCurrentStep?.();
        return transportStep !== undefined && transportStep !== null ? transportStep : (this._currentPosition ?? 0);
    }

    /**
     * Set current position (updates Transport)
     * @param {number} value - Position in steps
     */
    set currentPosition(value) {
        this._currentPosition = value;
        // Also update Transport if available
        if (this.transport?.setPosition) {
            this.transport.setPosition(value);
        }
    }

    /**
     * Get audio context from parent engine
     */
    get audioContext() {
        return this.engine.audioContext;
    }

    /**
     * Get transport from parent engine
     */
    get transport() {
        return this.engine.transport;
    }

    /**
     * Get scheduler service (from backing field or parent engine)
     * @returns {SchedulerService}
     */
    get schedulerService() {
        // Check backing field first (set by PlaybackFacade)
        if (this._schedulerService) {
            return this._schedulerService;
        }
        // Fallback to engine's lazy getter
        return this.engine.schedulerService;
    }

    /**
     * Set scheduler service (used by PlaybackFacade)
     * @param {SchedulerService} value
     */
    set schedulerService(value) {
        this._schedulerService = value;
    }

    /**
     * Start playback
     * @param {number} startStep - Step to start from (null = use current position)
     * @returns {Promise<this>}
     */
    async play(startStep = null) {
        if (!this.engine.isInitialized) {
            logger.warn(NAMESPACES.AUDIO, 'Cannot play: engine not initialized');
            return this;
        }

        if (this._isStartingPlayback) {
            logger.debug(NAMESPACES.AUDIO, 'play() ignored while start is already in progress');
            return this;
        }

        // If already playing: honor explicit startStep as a clean live seek; otherwise no-op
        if (this.isPlaying) {
            if (startStep !== null && startStep !== undefined) {
                return this.jumpToStep(startStep);
            }
            return this;
        }

        this._isStartingPlayback = true;

        try {
            // ✅ PHASE 1.1: Update loop settings before playback
            this._updateLoopSettings();

            // Cancel any pending anti-click stop/seek fade-restore before starting playback
            this._cancelPendingStopRestore();

            // ✅ PHASE 1.3: Improved position management
            let playPosition = this.currentPosition;

            if (startStep !== null && startStep !== undefined) {
                playPosition = Math.max(0, startStep);
                this._jumpToStep(playPosition);
            } else {
                playPosition = this.currentPosition;
            }

            // ✅ PHASE 1.4: Resume AudioContext if suspended
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
                logger.debug(NAMESPACES.AUDIO, 'AudioContext resumed for playback');
                await new Promise(resolve => setTimeout(resolve, 5)); // 5ms stability delay
            }

            // Right after opening a project some sounds may still be recording the notes of this song
            await prepareNotes(this.engine.instruments || [], 800);

            // Abort cleanly if stop()/pause() was called while awaiting AudioContext.resume()
            if (!this._isStartingPlayback) {
                return this;
            }

            this.startTime = this.audioContext.currentTime;
            // ✅ UNIFIED: State now comes from SAB via getters
            this._fallbackIsPlaying = true;
            this._fallbackIsPaused = false;

            // ✅ CRITICAL: Prevent idle mode during playback
            idleDetector.setPlaying(true);

            // ✅ PHASE 1.2: Calculate ADC pre-delay for plugin latency compensation
            const startDelay = this.getStartDelay();
            const adjustedStartTime = this.audioContext.currentTime + startDelay;

            logger.debug(NAMESPACES.AUDIO, 'ADC pre-delay:', {
                preDelay: startDelay.toFixed(3),
                startTime: adjustedStartTime.toFixed(3)
            });

            // Start transport with adjusted time (set position BEFORE start so pre-roll anchor is preserved!)
            if (this.transport) {
                // Use stored bound reference so .off() actually removes previous listener
                this.transport.off('loop', this._boundHandleLoopRestart);
                this.transport.on('loop', this._boundHandleLoopRestart);
                logger.debug(NAMESPACES.AUDIO, '✅ Loop restart listener registered');

                if (this.transport.setPosition) {
                    this.transport.setPosition(playPosition);
                }

                this.transport.start(adjustedStartTime);
            }

            // ✅ CRITICAL FIX: Schedule notes for playback
            // This was missing - PlaybackManager calls _scheduleContent() but facade didn't

            // ✅ CRITICAL: Skip old scheduling if ContinuousScheduler is active
            if (this.schedulerAdapter?.useContinuousScheduler) {
                // ContinuousScheduler handles ALL scheduling
                // Old SchedulerService is only used for event execution (started by adapter)
                logger.info(NAMESPACES.AUDIO, '✅ ContinuousScheduler active - skipping old pattern scheduling');
            } else if (this.schedulerService) {
                // OLD SYSTEM: Only runs if ContinuousScheduler is disabled
                logger.info(NAMESPACES.AUDIO, '🎵 Scheduling notes for playback...');
                try {
                    // ✅ CRITICAL: Start the scheduler tick loop
                    // This processes scheduled events in the lookahead window
                    this.schedulerService.start();

                    // Get active pattern/arrangement from store
                    const { useArrangementStore } = await import('@/store/useArrangementStore');
                    const arrangementStore = useArrangementStore.getState();
                    const currentBPM = this.engine.transport?.bpm || 120;

                    // ✅ PHASE 3: Detect pattern vs song mode
                    const currentMode = this.playbackMode || 'pattern';

                    if (currentMode === 'song') {
                        // ✅ PHASE 3: Song/arrangement mode
                        const arrangementClips = arrangementStore.arrangementClips || [];
                        const arrangementTracks = arrangementStore.arrangementTracks || [];
                        const patterns = arrangementStore.patterns || {};

                        if (arrangementClips.length > 0) {
                            const songData = {
                                clips: arrangementClips,
                                tracks: arrangementTracks,
                                patterns: patterns
                            };

                            await this.schedulerService.scheduleSong(
                                songData,
                                adjustedStartTime,
                                currentBPM
                            );
                            logger.info(NAMESPACES.AUDIO, `✅ Scheduled ${arrangementClips.length} clips for song mode`);
                        } else {
                            logger.warn(NAMESPACES.AUDIO, '⚠️ No clips in arrangement');
                        }
                    } else {
                        // Pattern mode (default)
                        const activePatternId = arrangementStore.activePatternId;
                        const activePattern = arrangementStore.patterns[activePatternId];

                        if (activePattern && activePattern.data) {
                            // ✅ DEBUG: Log the actual playPosition value and its source
                            logger.debug(NAMESPACES.AUDIO, `🔍 DEBUG play() - playPosition analysis:`, {
                                playPosition,
                                currentPosition: this.currentPosition,
                                transportStep: this.transport?.getCurrentStep?.(),
                                expectedStepsAt0_3375beats: 0.3375 * 4, // Should be 1.35
                                expectedStepsAt1_7375beats: 1.7375 * 4  // Should be 6.95
                            });

                            // ✅ FIX: Pass playPosition to skip notes before current position
                            // This ensures resume plays from the correct step, not from step 0
                            this.schedulerService.schedulePattern(
                                activePatternId,
                                activePattern,
                                adjustedStartTime,  // ✅ Use adjusted time for latency compensation
                                currentBPM,
                                playPosition        // ✅ NEW: Pass current step to filter notes
                            );
                            logger.info(NAMESPACES.AUDIO, `✅ Scheduled pattern ${activePatternId} for playback from step ${playPosition}`);
                        } else {
                            logger.warn(NAMESPACES.AUDIO, '⚠️ No active pattern to schedule');
                        }
                    }
                } catch (error) {
                    logger.error(NAMESPACES.AUDIO, 'Failed to schedule notes:', error);
                }
            } // END: Old scheduling system

            // Start position tracking
            this._startPositionTracking();

            // ===== NEW: START CONTINUOUS SCHEDULER =====
            if (this.schedulerAdapter) {
                this.schedulerAdapter.onPlayStart();
            }

            // Emit event
            this._emit('play', { startStep: playPosition, time: this.startTime });

            logger.info(NAMESPACES.AUDIO, `Playback started at step ${playPosition} (mode: ${this.playbackMode || 'pattern'})`);
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, 'Failed to start playback:', error);
        } finally {
            this._isStartingPlayback = false;
        }

        return this;
    }

    /**
     * Stop playback
     * @returns {this}
     */
    stop() {
        // Cancel any in-flight play()/resume() awaiting AudioContext.resume()
        this._isStartingPlayback = false;

        const wasActive = this.isPlaying || this.isPaused;
        const wasNonZero = this.currentPosition !== 0;

        // Even when already stopped at step 0, Stop acts as FL-style Panic / Tail Flush
        // so stray ringing preview notes or reverb/delay tails are silenced immediately.
        if (!wasActive && !wasNonZero) {
            try {
                this._stopAllSounds();
                this._flushAllEffectTailsWithAntiClick();
            } catch (error) {
                logger.error(NAMESPACES.AUDIO, 'Failed to panic-flush on idle stop():', error);
            }
            return this;
        }

        try {
            // ✅ CRITICAL: Stop scheduler FIRST to prevent new notes
            if (this.schedulerService) {
                this.schedulerService.stop();
                logger.debug(NAMESPACES.AUDIO, 'Scheduler stopped on stop()');
            }

            // Stop ContinuousScheduler & active audio clips before flushing effects
            if (this.schedulerAdapter) {
                this.schedulerAdapter.onPlayStop();
            }

            // Stop transport
            if (this.transport) {
                this.transport.stop();

                // ✅ FIX #2: Cleanup loop listener on stop (use stored bound reference)
                this.transport.off('loop', this._boundHandleLoopRestart);
            }

            // Stop all instrument voices & built-in synth FX tails immediately,
            // then flush all mixer insert effect tails with an anti-click master dip.
            this._stopAllSounds();
            this._flushAllEffectTailsWithAntiClick();

            // Reset state
            // ✅ UNIFIED: State now comes from SAB via getters
            this._fallbackIsPlaying = false;
            this._fallbackIsPaused = false;
            this.currentPosition = 0;

            // ✅ CRITICAL: Re-enable idle detection
            idleDetector.setPlaying(false);

            // Stop position tracking
            this._stopPositionTracking();

            // Emit event
            this._emit('stop', { time: this.audioContext?.currentTime });

            logger.info(NAMESPACES.AUDIO, 'Playback stopped');
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, 'Failed to stop playback:', error);
        }

        return this;
    }

    /**
     * Pause playback
     * @returns {this}
     */
    pause() {
        this._isStartingPlayback = false;
        if (!this.isPlaying) {
            return this;
        }

        try {
            // Stop scheduler & ContinuousScheduler (including active audio clips) FIRST
            if (this.schedulerService) {
                this.schedulerService.stop();
                logger.debug(NAMESPACES.AUDIO, 'Scheduler stopped on pause');
            }

            if (this.schedulerAdapter) {
                this.schedulerAdapter.onPlayPause();
            }

            // Pause transport (preserves exact currentPosition for Resume)
            if (this.transport) {
                this.transport.pause();
            }

            // Immediately stop active instrument voices & flush effect tails click-freely
            // so pausing in Song/Pattern mode leaves mixer meters completely silent.
            this._stopAllSounds();
            this._flushAllEffectTailsWithAntiClick();

            // ✅ UNIFIED: State now comes from SAB via getters
            this._fallbackIsPlaying = false;
            this._fallbackIsPaused = true;

            // Emit event
            this._emit('pause', { position: this.currentPosition });

            logger.info(NAMESPACES.AUDIO, `Playback paused at position ${this.currentPosition}`);
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, 'Failed to pause playback:', error);
        }

        return this;
    }

    /**
     * Resume playback from paused position
     * @returns {this}
     */
    async resume() {
        if (!this.isPaused || this._isStartingPlayback) {
            return this;
        }

        this._isStartingPlayback = true;

        try {
            // Cancel any pending anti-click pause/seek fade-restore before resuming audio
            this._cancelPendingStopRestore();

            if (this.audioContext?.state === 'suspended') {
                await this.audioContext.resume();
                await new Promise(resolve => setTimeout(resolve, 5));
            }

            if (!this._isStartingPlayback) {
                return this;
            }

            // ✅ Update loop settings
            await this._updateLoopSettings();

            const resumePosition = this.currentPosition;

            // ✅ Calculate ADC pre-delay for latency compensation
            const startDelay = this.getStartDelay();
            const adjustedStartTime = this.audioContext.currentTime + startDelay;

            // Resume transport (set position BEFORE start so pre-roll anchor is preserved)
            if (this.transport) {
                this.transport.off('loop', this._boundHandleLoopRestart);
                this.transport.on('loop', this._boundHandleLoopRestart);
                if (this.transport.setPosition) {
                    this.transport.setPosition(resumePosition);
                }
                this.transport.start(adjustedStartTime);
            }

            // ✅ UNIFIED: State now comes from SAB via getters
            this._fallbackIsPlaying = true;
            this._fallbackIsPaused = false;
            this.startTime = this.audioContext.currentTime;
            idleDetector.setPlaying(true);

            // ✅ CRITICAL: Skip legacy scheduler if ContinuousScheduler is active (matches play()!)
            if (this.schedulerAdapter?.useContinuousScheduler) {
                logger.debug(NAMESPACES.AUDIO, '✅ ContinuousScheduler active - skipping legacy resume scheduling');
            } else if (this.schedulerService) {
                logger.info(NAMESPACES.AUDIO, '🎵 Rescheduling notes after resume...');

                // ✅ FIX: Clear all previously scheduled events before rescheduling
                // Without this, events stack up after each pause/resume cycle
                this.schedulerService.cancelAll();

                this.schedulerService.start();

                const { useArrangementStore } = await import('@/store/useArrangementStore');
                const arrangementStore = useArrangementStore.getState();
                const currentBPM = this.engine.transport?.bpm || 120;
                const currentMode = this.playbackMode || 'pattern';

                if (currentMode === 'song') {
                    // Song mode
                    const arrangementClips = arrangementStore.arrangementClips || [];
                    const arrangementTracks = arrangementStore.arrangementTracks || [];
                    const patterns = arrangementStore.patterns || {};

                    if (arrangementClips.length > 0) {
                        const songData = {
                            clips: arrangementClips,
                            tracks: arrangementTracks,
                            patterns: patterns
                        };

                        await this.schedulerService.scheduleSong(
                            songData,
                            adjustedStartTime,
                            currentBPM
                        );
                        logger.info(NAMESPACES.AUDIO, `✅ Rescheduled song for resume`);
                    }
                } else {
                    // Pattern mode
                    const activePatternId = arrangementStore.activePatternId;
                    const activePattern = arrangementStore.patterns[activePatternId];

                    if (activePattern && activePattern.data) {
                        // ✅ DEBUG: Log the actual resumePosition value and its source
                        logger.debug(NAMESPACES.AUDIO, `🔍 DEBUG resume() - resumePosition analysis:`, {
                            resumePosition,
                            currentPosition: this.currentPosition,
                            transportStep: this.transport?.getCurrentStep?.(),
                            expectedStepsAt0_3375beats: 0.3375 * 4, // Should be 1.35
                            expectedStepsAt1_7375beats: 1.7375 * 4  // Should be 6.95
                        });

                        // ✅ FIX: Pass resumePosition to skip notes before current position
                        this.schedulerService.schedulePattern(
                            activePatternId,
                            activePattern,
                            adjustedStartTime,
                            currentBPM,
                            resumePosition  // ✅ Pass current step to filter already-played notes
                        );
                        logger.info(NAMESPACES.AUDIO, `✅ Rescheduled pattern ${activePatternId} for resume from step ${resumePosition}`);
                    }
                }
            }

            // Restart position tracking
            this._startPositionTracking();

            // ===== NEW: RESUME CONTINUOUS SCHEDULER =====
            if (this.schedulerAdapter) {
                this.schedulerAdapter.onPlayResume();
            }

            // Emit event
            this._emit('resume', { position: resumePosition });

            logger.info(NAMESPACES.AUDIO, `Playback resumed from position ${resumePosition}`);
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, 'Failed to resume playback:', error);
        } finally {
            this._isStartingPlayback = false;
        }

        return this;
    }

    /**
     * Set playback mode
     * @param {'pattern'|'song'} mode 
     * @returns {this}
     */
    setPlaybackMode(mode) {
        if (mode !== 'pattern' && mode !== 'song') {
            logger.warn(NAMESPACES.AUDIO, `Invalid playback mode: ${mode}`);
            return this;
        }

        const wasPlaying = this.isPlaying;

        if (wasPlaying) {
            this.stop();
        }

        this.playbackMode = mode;
        this._updateLoopSettings();
        this.schedulerAdapter?.onModeChange?.(mode);

        this._emit('modeChange', { mode });

        logger.info(NAMESPACES.AUDIO, `Playback mode set to: ${mode}`);

        return this;
    }

    /**
     * Get current playback mode
     * @returns {'pattern'|'song'}
     */
    getPlaybackMode() {
        return this.playbackMode;
    }

    /**
     * Set loop points
     * @param {number} startStep 
     * @param {number} endStep 
     * @returns {this}
     */
    setLoopPoints(startStep, endStep) {
        this.loopSettings.start = Math.max(0, startStep);
        this.loopSettings.end = Math.max(this.loopSettings.start + 1, endStep);
        this.loopSettings.length = this.loopSettings.end - this.loopSettings.start;
        this.loopSettings.auto = false;

        this._emit('loopChange', { ...this.loopSettings });

        return this;
    }

    /**
     * Set loop enabled state
     * @param {boolean} enabled 
     * @returns {this}
     */
    setLoopEnabled(enabled) {
        this.loopSettings.enabled = enabled;

        if (this.transport) {
            this.transport.setLoopEnabled(enabled);
        }

        this._emit('loopChange', { ...this.loopSettings });

        return this;
    }

    /**
     * Set BPM (Beats Per Minute)
     * @param {number} bpm - Beats per minute
     * @returns {this}
     */
    setBPM(bpm) {
        logger.info(NAMESPACES.AUDIO, `🎵 PlaybackService.setBPM(${bpm}) called`);

        if (this.transport) {
            this.transport.setBPM(bpm);
        }

        this._emit('bpmChange', { bpm });
        logger.info(NAMESPACES.AUDIO, `BPM set to ${bpm}`);

        return this;
    }

    /**
     * Enable automatic loop based on content
     * @returns {this}
     */
    enableAutoLoop() {
        this.loopSettings.auto = true;
        this._updateLoopSettings();

        return this;
    }

    /**
     * Jump to a specific step
     * @param {number} step 
     * @returns {this}
     */
    async jumpToStep(step) {
        const clampedStep = Math.max(0, step);
        this._currentPosition = clampedStep;

        if (this.isPlaying) {
            const now = this.audioContext?.currentTime || 0;
            // 15ms pre-roll places the new beat 1ms AFTER the 14ms anti-click masterGain dip restores to unity
            const seekStartAnchor = now + this.getStartDelay(0.015);

            // 1. Click-free 14ms masterGain dip-and-restore (preserves pre-scrub gain across rapid scrubs)
            this._dipMasterGainForSeek();

            // 2. Immediately cancel old scheduled notes, stop active audio clips, silence ringing voices,
            //    and flush reverb/delay/convolver tails from the previous section
            this.schedulerService?.cancelAll?.(true, true);
            this.schedulerAdapter?.continuousScheduler?.audioClipScheduler?.stopAll?.();
            this._stopAllSounds();
            this._flushAllEffectTails();

            // 3. Anchor transport ONCE at the exact seek pre-roll timestamp
            if (this.transport) {
                this.transport.setPosition(clampedStep, seekStartAnchor);
            }

            // 4. Reschedule from the new position
            if (this.schedulerAdapter?.useContinuousScheduler) {
                this.schedulerAdapter.onSeek(clampedStep, 'jumpToStep');
            } else if (this.schedulerService) {
                logger.info(NAMESPACES.AUDIO, `🔄 Rescheduling notes after jump to step ${clampedStep}`);

                const maxLatency = this.engine.latencyCompensator?.getMaxLatencySeconds() || 0;
                const adjustedStartTime = Math.max(seekStartAnchor, now + maxLatency + 0.020);

                const { useArrangementStore } = await import('@/store/useArrangementStore');
                const arrangementStore = useArrangementStore.getState();
                const currentBPM = this.engine.transport?.bpm || 120;
                const currentMode = this.playbackMode || 'pattern';

                if (currentMode === 'song') {
                    const arrangementClips = arrangementStore.arrangementClips || [];
                    const arrangementTracks = arrangementStore.arrangementTracks || [];
                    const patterns = arrangementStore.patterns || {};

                    if (arrangementClips.length > 0) {
                        const songData = {
                            clips: arrangementClips,
                            tracks: arrangementTracks,
                            patterns: patterns
                        };

                        await this.schedulerService.scheduleSong(
                            songData,
                            adjustedStartTime,
                            currentBPM,
                            clampedStep
                        );
                        logger.info(NAMESPACES.AUDIO, `✅ Rescheduled song from step ${clampedStep}`);
                    }
                } else {
                    const activePatternId = arrangementStore.activePatternId;
                    const activePattern = arrangementStore.patterns[activePatternId];

                    if (activePattern && activePattern.data) {
                        this.schedulerService.schedulePattern(
                            activePatternId,
                            activePattern,
                            adjustedStartTime,
                            currentBPM,
                            clampedStep
                        );
                        logger.info(NAMESPACES.AUDIO, `✅ Rescheduled pattern ${activePatternId} from step ${clampedStep}`);
                    }
                }
            }
        } else if (this.transport) {
            this.transport.setPosition(clampedStep);
        }

        const formatted = this.transport?.formatPosition?.(this.transport.currentTick) || '1:1:1';
        this._emit('positionUpdate', { step: clampedStep, formatted });

        return this;
    }

    /**
     * Jump to a specific bar
     * @param {number} bar - Bar number (1-indexed)
     * @returns {this}
     */
    jumpToBar(bar) {
        const stepsPerBar = 16; // Assuming 16 steps per bar
        const step = (bar - 1) * stepsPerBar;
        return this.jumpToStep(step);
    }

    /**
     * Get current position
     * @returns {number}
     */
    getCurrentPosition() {
        return this.currentPosition;
    }

    /**
     * Get loop info
     * @returns {Object}
     */
    getLoopInfo() {
        return { ...this.loopSettings };
    }

    /**
     * Get playback status
     * @returns {Object}
     */
    getPlaybackStatus() {
        return {
            isPlaying: this.isPlaying,
            isPaused: this.isPaused,
            currentPosition: this.currentPosition,
            playbackMode: this.playbackMode,
            loopSettings: { ...this.loopSettings }
        };
    }

    /**
     * Add event listener
     * @param {string} event 
     * @param {Function} callback 
     */
    on(event, callback) {
        if (!this._listeners.has(event)) {
            this._listeners.set(event, new Set());
        }
        this._listeners.get(event).add(callback);
    }

    /**
     * Remove event listener
     * @param {string} event 
     * @param {Function} callback 
     */
    off(event, callback) {
        if (this._listeners.has(event)) {
            this._listeners.get(event).delete(callback);
        }
    }

    // =================== PRIVATE METHODS ===================

    /**
     * Emit event to listeners
     * @private
     */
    _emit(event, data) {
        if (this._listeners.has(event)) {
            this._listeners.get(event).forEach(callback => {
                try {
                    callback(data);
                } catch (error) {
                    logger.error(NAMESPACES.AUDIO, `Listener error for ${event}:`, error);
                }
            });
        }
    }

    /**
     * Update loop settings based on mode
     * @private
     */
    _updateLoopSettings() {
        if (!this.loopSettings.auto) {
            return;
        }

        if (this.playbackMode === 'pattern') {
            // Get pattern length from store or default
            const patternLength = this._getPatternLength();
            this.loopSettings.start = 0;
            this.loopSettings.end = patternLength;
            this.loopSettings.length = patternLength;
        } else {
            // Song mode - respect active arrangement loop region if present, else use song length
            let customStart = null;
            let customEnd = null;
            try {
                const arrState = typeof window !== 'undefined' && window.__stores?.useArrangementStore?.getState?.();
                const loopRegions = arrState?.arrangementLoopRegions || [];
                if (loopRegions.length > 0) {
                    const activeRegion = loopRegions[0];
                    if (activeRegion && activeRegion.endTime > activeRegion.startTime) {
                        customStart = Math.max(0, activeRegion.startTime * 4);
                        customEnd = Math.max(customStart + 4, activeRegion.endTime * 4);
                    }
                }
            } catch { /* fallback */ }

            if (customStart !== null && customEnd !== null) {
                this.loopSettings.start = customStart;
                this.loopSettings.end = customEnd;
                this.loopSettings.length = customEnd - customStart;
            } else {
                const songLength = this._getSongLength();
                this.loopSettings.start = 0;
                this.loopSettings.end = songLength;
                this.loopSettings.length = songLength;
            }
        }

        if (this.transport) {
            this.transport.setLoopPoints(this.loopSettings.start, this.loopSettings.end);
        }
    }

    /**
     * Get active pattern length in steps from store (supports 16/32/48/64/128+ step patterns)
     * @private
     */
    _getPatternLength() {
        try {
            const arrState = typeof window !== 'undefined' && window.__stores?.useArrangementStore?.getState?.();
            if (arrState) {
                const activePattern = arrState.patterns?.[arrState.activePatternId];
                if (activePattern) {
                    return calculatePatternLoopLength(activePattern);
                }
            }
        } catch { /* fallback */ }

        // Preserve existing transport loop length if already configured
        if (this.transport?.loopEndTick && this.transport?.ticksPerStep) {
            const existingSteps = Math.round(this.transport.loopEndTick / this.transport.ticksPerStep);
            if (existingSteps > 0) return existingSteps;
        }
        return 64;
    }

    /**
     * Get arrangement song length in steps from store
     * @private
     */
    _getSongLength() {
        try {
            const arrState = typeof window !== 'undefined' && window.__stores?.useArrangementStore?.getState?.();
            if (arrState) {
                return calculateArrangementLoopLength(arrState.arrangementClips || [], 'beats');
            }
        } catch { /* fallback */ }
        return 256;
    }

    getStartDelay(safety = this._calculateAdaptiveSafetyBuffer()) {
        const latency = this.schedulerAdapter?.continuousScheduler?.prepareTiming?.()
            ?? this.engine.latencyCompensator?.getMaxLatencySeconds?.() ?? 0;
        return Math.max(0.010, safety + latency);
    }

    /**
     * ✅ OPTIMIZATION #1: Calculate adaptive safety buffer based on BPM
     * Higher BPM = tighter timing = smaller buffer
     * @returns {number} Safety buffer in seconds
     * @private
     */
    _calculateAdaptiveSafetyBuffer() {
        const currentBPM = this.engine.transport?.bpm || 120;

        // BPM factor: normalize to 120 BPM baseline
        // 60 BPM → 2.0x buffer
        // 120 BPM → 1.0x buffer  
        // 240 BPM → 0.5x buffer
        const bpmFactor = Math.max(0.5, Math.min(2.0, 120 / currentBPM));

        // Base buffer: 30ms @ 120 BPM
        // Range: 15ms @ 240+ BPM to 60ms @ 60 BPM
        const baseBuffer = 0.030; // 30ms
        const adaptiveBuffer = baseBuffer * bpmFactor;

        logger.debug(NAMESPACES.AUDIO,
            `Adaptive safety buffer: ${(adaptiveBuffer * 1000).toFixed(1)}ms @ ${currentBPM} BPM`
        );

        return adaptiveBuffer;
    }

    /**
     * Start position tracking interval
     * @private
     */
    _startPositionTracking() {
        if (this._positionInterval) {
            return;
        }

        const intervalMs = 1000 / this.positionUpdateRate;

        this._positionInterval = setInterval(() => {
            if (this.transport && this.isPlaying) {
                // Read position WITHOUT invoking the setter (calling transport.setPosition 60Hz caused SAB seek spam & loop teleport!)
                const step = this.transport.getCurrentStep?.() ?? this._currentPosition ?? 0;
                this._currentPosition = step;
                const formatted = this.transport.formatPosition?.(this.transport.currentTick) || '1:1:1';
                this._emit('positionUpdate', {
                    step,
                    formatted,
                    time: this.audioContext?.currentTime
                });
            }
        }, intervalMs);
    }

    /**
     * Stop position tracking interval
     * @private
     */
    _stopPositionTracking() {
        if (this._positionInterval) {
            clearInterval(this._positionInterval);
            this._positionInterval = null;
        }
    }

    /**
     * Stop all sounds immediately (voices + sympathetic resonance + built-in synth FX tails)
     * @private
     */
    _stopAllSounds() {
        const instruments = this.engine.instruments || this.engine.instrumentService?.instruments;
        if (instruments) {
            instruments.forEach(instrument => {
                if (!instrument) return;
                if (typeof instrument.stopAll === 'function') {
                    instrument.stopAll();
                } else if (typeof instrument.stopAllVoices === 'function') {
                    instrument.stopAllVoices();
                } else if (typeof instrument.allNotesOff === 'function') {
                    instrument.allNotesOff();
                }
            });
        }
    }

    /**
     * Flush delay/reverb/granular tails across all MixerInserts (including master & send buses)
     * and built-in instrument FX chains (SynthMasterFX convolver/delay/chorus).
     * @private
     */
    _flushAllEffectTails() {
        const instruments = this.engine?.instruments || this.engine?.instrumentService?.instruments;
        if (instruments && typeof instruments.forEach === 'function') {
            instruments.forEach(instrument => {
                if (typeof instrument?.effects?.flushTails === 'function') {
                    try {
                        instrument.effects.flushTails();
                    } catch { /* ignore */ }
                }
            });
        }

        const inserts = this.engine?.mixerInserts || this.engine?.mixerService?.mixerInserts;
        if (!inserts || typeof inserts.forEach !== 'function') return;
        inserts.forEach(insert => {
            if (insert && typeof insert.flushEffects === 'function') {
                insert.flushEffects();
            }
        });
    }

    /**
     * Click-free 14ms masterGain dip-and-restore for live seeks during playback.
     * Pure Web Audio AudioParam automation guarantees restoration to pre-seek unity even under
     * rapid timeline scrubbing without ever latching masterGain muted.
     * @private
     */
    _dipMasterGainForSeek() {
        const ctx = this.audioContext;
        const masterGainNode = this.engine?.masterGain || this.engine?.mixerService?.masterGain;
        if (!ctx || !masterGainNode?.gain) {
            return;
        }

        if (this._stopRestoreTimer) {
            clearTimeout(this._stopRestoreTimer);
            this._stopRestoreTimer = null;
        }
        if (this._seekGainCleanupTimer) {
            clearTimeout(this._seekGainCleanupTimer);
            this._seekGainCleanupTimer = null;
        }

        const now = ctx.currentTime;
        const gainParam = masterGainNode.gain;
        if (this._savedMasterGain === null || this._savedMasterGain === undefined) {
            const currentVal = typeof gainParam.value === 'number' && gainParam.value > 0.01 ? gainParam.value : 1.0;
            this._savedMasterGain = currentVal;
        }
        const restoreVal = this._savedMasterGain;

        try {
            if (typeof gainParam.cancelAndHoldAtTime === 'function') {
                gainParam.cancelAndHoldAtTime(now);
            } else {
                gainParam.cancelScheduledValues(now);
                gainParam.setValueAtTime(typeof gainParam.value === 'number' ? gainParam.value : restoreVal, now);
            }
            gainParam.linearRampToValueAtTime(0.0001, now + 0.004);
            gainParam.setValueAtTime(0.0001, now + 0.009);
            gainParam.linearRampToValueAtTime(restoreVal, now + 0.014);
        } catch {
            try { gainParam.value = restoreVal; } catch { /* ignore */ }
        }

        this._seekRestoreEndTime = now + 0.015;
        this._seekGainCleanupTimer = setTimeout(() => {
            this._seekGainCleanupTimer = null;
            if (this.audioContext && this.audioContext.currentTime >= this._seekRestoreEndTime) {
                this._savedMasterGain = null;
            }
        }, 30);
    }

    /**
     * Click-free stop flush: dip masterGain briefly over 8ms while voices fade & effect
     * buffers reset, run a second tail flush once 8ms voice fades finish, then restore unity.
     * @private
     */
    _flushAllEffectTailsWithAntiClick() {
        // Always flush synchronously first (also covers headless/unit tests)
        this._flushAllEffectTails();

        const ctx = this.audioContext;
        const masterGainNode = this.engine?.masterGain || this.engine?.mixerService?.masterGain;
        if (!ctx || !masterGainNode?.gain) {
            return;
        }

        if (this._stopRestoreTimer) {
            clearTimeout(this._stopRestoreTimer);
            this._stopRestoreTimer = null;
        }
        if (this._seekGainCleanupTimer) {
            clearTimeout(this._seekGainCleanupTimer);
            this._seekGainCleanupTimer = null;
        }

        const now = ctx.currentTime;
        const gainParam = masterGainNode.gain;
        if (this._savedMasterGain === undefined || this._savedMasterGain === null) {
            const currentVal = typeof gainParam.value === 'number' && gainParam.value > 0.01 ? gainParam.value : 1.0;
            this._savedMasterGain = currentVal;
        }

        try {
            if (typeof gainParam.cancelAndHoldAtTime === 'function') {
                gainParam.cancelAndHoldAtTime(now);
            } else {
                gainParam.cancelScheduledValues(now);
                gainParam.setValueAtTime(gainParam.value, now);
            }
            gainParam.linearRampToValueAtTime(0.0001, now + 0.008);
        } catch { /* ignore mock AudioParam limitations */ }

        this._stopRestoreTimer = setTimeout(() => {
            this._stopRestoreTimer = null;
            // Second flush after 8ms voice fades finish so zero fade-out energy lingers in reverb/delay tanks
            this._flushAllEffectTails();
            const restoreVal = this._savedMasterGain ?? 1.0;
            this._savedMasterGain = null;
            if (this.audioContext && masterGainNode?.gain) {
                const t = this.audioContext.currentTime;
                try {
                    masterGainNode.gain.cancelScheduledValues(t);
                    masterGainNode.gain.setValueAtTime(0.0001, t);
                    masterGainNode.gain.linearRampToValueAtTime(restoreVal, t + 0.006);
                } catch {
                    masterGainNode.gain.value = restoreVal;
                }
            }
        }, 28);
    }

    /**
     * Cancel any pending post-Stop/Seek master fade restoration (called when Play/Resume starts immediately)
     * @private
     */
    _cancelPendingStopRestore() {
        if (this._stopRestoreTimer) {
            clearTimeout(this._stopRestoreTimer);
            this._stopRestoreTimer = null;
        }
        if (this._seekGainCleanupTimer) {
            clearTimeout(this._seekGainCleanupTimer);
            this._seekGainCleanupTimer = null;
        }
        const restoreVal = this._savedMasterGain;
        this._savedMasterGain = null;
        if (restoreVal !== undefined && restoreVal !== null) {
            const masterGainNode = this.engine?.masterGain || this.engine?.mixerService?.masterGain;
            if (this.audioContext && masterGainNode?.gain) {
                const t = this.audioContext.currentTime;
                try {
                    masterGainNode.gain.cancelScheduledValues(t);
                    masterGainNode.gain.setValueAtTime(masterGainNode.gain.value, t);
                    masterGainNode.gain.linearRampToValueAtTime(restoreVal, t + 0.004);
                } catch {
                    masterGainNode.gain.value = restoreVal;
                }
            }
        }
    }

    /**
     * Release all notes gracefully
     * @private
     */
    _releaseAllNotes() {
        const instruments = this.engine.instruments || this.engine.instrumentService?.instruments;
        if (instruments) {
            instruments.forEach(instrument => {
                if (typeof instrument.allNotesOff === 'function') {
                    instrument.allNotesOff();
                }
            });
        }
    }

    /**
     * Handle loop restart event from transport
     * Reschedules the pattern from the loop start position
     * @private
     * @param {Object} event - Loop event data {fromTick, toTick, time, nextLoopStartTime}
     */
    async _handleLoopRestart(event) {
        // ===== NEW: NOTIFY CONTINUOUS SCHEDULER (NATURAL HANDLING) =====
        // With ContinuousScheduler, loop restart is automatic - it detects position jump
        // This hook is informational only, no reschedule needed
        if (this.schedulerAdapter) {
            this.schedulerAdapter.onLoopRestart(event);

            // ✅ CRITICAL: If ContinuousScheduler is enabled, SKIP old reschedule logic
            // ContinuousScheduler handles loop restart naturally via position jump detection
            if (this.schedulerAdapter.useContinuousScheduler) {
                logger.debug(NAMESPACES.AUDIO, 'Loop restart handled by ContinuousScheduler');
                return; // Early exit - don't run old reschedule code
            }
        }

        if (!this.isPlaying || !this.schedulerService) {
            return;
        }

        // ✅ PHASE 0 FIX: Tick-based deduplication instead of timeout-based debounce
        // Loop boundary is identified by tick position, not time
        // Multiple listeners/cascade calls for SAME tick = duplicate, reject immediately
        const currentLoopTick = event?.fromTick ?? this.engine?.transport?.currentTick ?? 0;

        if (this._lastHandledLoopTick === currentLoopTick) {
            // Silent skip - already handled this exact loop boundary
            // No log spam, this is expected behavior when multiple listeners cascade
            return;
        }
        this._lastHandledLoopTick = currentLoopTick;

        const loopStartTimestamp = performance.now();
        console.log(`\n🎬 [LOOP RESTART START] @ ${loopStartTimestamp.toFixed(1)}ms`);

        try {
            logger.debug(NAMESPACES.AUDIO, '🔁 Loop restart detected - rescheduling pattern');

            // ✅ FIX #1: Clear active note tracking BEFORE cancelAll
            // This prevents false-positive overlap detection in next iteration
            // Try multiple paths to find noteScheduler instance
            const noteScheduler =
                this.engine?.noteScheduler ||              // Direct engine reference
                this.engine?.playbackManager?.noteScheduler || // Via PlaybackManager
                this.schedulerService?.noteScheduler;       // Via SchedulerService

            if (noteScheduler && typeof noteScheduler.clearActiveNotes === 'function') {
                noteScheduler.clearActiveNotes();
                logger.debug(NAMESPACES.AUDIO, '🧹 Active note map cleared for loop restart');
            } else {
                logger.warn(NAMESPACES.AUDIO, '⚠️ Could not find noteScheduler to clear active notes');
            }

            // Cancel all currently scheduled events (they're from the previous loop)
            this.schedulerService.cancelAll();

            // Calculate time for new loop iteration
            const maxLatency = this.engine.latencyCompensator?.getMaxLatencySeconds() || 0;
            const adaptiveBuffer = this._calculateAdaptiveSafetyBuffer();

            // ✅ FIX: Loop restart needs minimum 20ms buffer to prevent first note lag
            // Adaptive buffer can be too small (15ms @ 240 BPM) for loop restart reschedule
            const safetyBuffer = Math.max(0.020, adaptiveBuffer); // Min 20ms for loop restart
            const startDelay = Math.max(0.010, maxLatency + safetyBuffer);
            const adjustedStartTime = this.audioContext.currentTime + startDelay;

            console.log(`⏱️ [LOOP TIMING] Buffer: ${(safetyBuffer * 1000).toFixed(1)}ms, Delay: ${(startDelay * 1000).toFixed(1)}ms, StartTime: ${adjustedStartTime.toFixed(3)}s`);

            // Get pattern data
            const { useArrangementStore } = await import('@/store/useArrangementStore');
            const arrangementStore = useArrangementStore.getState();
            const currentBPM = this.engine.transport?.bpm || 120;
            const currentMode = this.playbackMode || 'pattern';

            if (currentMode === 'song') {
                // Song mode
                const arrangementClips = arrangementStore.arrangementClips || [];
                const arrangementTracks = arrangementStore.arrangementTracks || [];
                const patterns = arrangementStore.patterns || {};

                if (arrangementClips.length > 0) {
                    const songData = {
                        clips: arrangementClips,
                        tracks: arrangementTracks,
                        patterns: patterns
                    };

                    await this.schedulerService.scheduleSong(
                        songData,
                        adjustedStartTime,
                        currentBPM
                    );
                    logger.debug(NAMESPACES.AUDIO, '✅ Rescheduled song for loop restart');
                }
            } else {
                // Pattern mode
                const activePatternId = arrangementStore.activePatternId;
                const activePattern = arrangementStore.patterns[activePatternId];

                if (activePattern && activePattern.data) {
                    // Reschedule from loop start (step 0 of the loop)
                    this.schedulerService.schedulePattern(
                        activePatternId,
                        activePattern,
                        adjustedStartTime,
                        currentBPM,
                        0  // Start from beginning of loop
                    );
                    logger.debug(NAMESPACES.AUDIO, `✅ Rescheduled pattern ${activePatternId} for loop restart`);
                }
            }
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, 'Failed to reschedule on loop restart:', error);
            console.error('❌ [LOOP RESTART ERROR]', error);
        } finally {
            // ✅ PHASE 0 FIX: No timeout needed with tick-based deduplication
            const loopEndTimestamp = performance.now();
            const duration = loopEndTimestamp - loopStartTimestamp;
            console.log(`✅ [LOOP RESTART END] Tick ${currentLoopTick.toFixed(1)}, Duration: ${duration.toFixed(1)}ms\n`);
        }
    }

    /**
     * Jump to specific step (internal helper before transport start)
     * @param {number} step - Step to jump to
     * @private
     */
    _jumpToStep(step) {
        this._currentPosition = step;
        this._emit('positionChange', { position: step });
        logger.debug(NAMESPACES.AUDIO, `Jumped to step ${step}`);
    }

    /**
     * Dispose the service
     */
    dispose() {
        this.stop();
        this._cancelPendingStopRestore();
        this._stopPositionTracking();
        this._unbindGlobalEvents();

        // ✅ FIX #2: Cleanup loop listener on dispose (use stored bound reference)
        if (this.transport) {
            this.transport.off('loop', this._boundHandleLoopRestart);
        }

        this._listeners.clear();
        logger.info(NAMESPACES.AUDIO, 'PlaybackService disposed');
    }

    // =================== LIVE NOTE SCHEDULING ===================

    /**
     * Bind global EventBus events for live note scheduling
     * @private
     */
    _bindGlobalEvents() {
        // Store bound handlers for cleanup
        this._boundHandlers = {
            noteAdded: this._handleNoteAdded.bind(this),
            notesAdded: this._handleNotesAdded.bind(this), // ✅ FIX: Bind the bulk handler
            noteRemoved: this._handleNoteRemoved.bind(this),
            noteModified: this._handleNoteModified.bind(this),
            bpmChanged: this._handleBpmChange.bind(this) // ✅ NEW: BPM change handler
        };

        EventBus.on('NOTE_ADDED', this._boundHandlers.noteAdded);
        EventBus.on('NOTES_ADDED', this._boundHandlers.notesAdded); // ✅ NEW: Bulk handler
        EventBus.on('NOTE_REMOVED', this._boundHandlers.noteRemoved);
        EventBus.on('NOTE_MODIFIED', this._boundHandlers.noteModified);
        EventBus.on('transport:bpmChanged', this._boundHandlers.bpmChanged); // ✅ NEW: BPM sync

        logger.debug(NAMESPACES.AUDIO, '✅ PlaybackService: Global event handlers bound');
    }

    /**
     * Unbind global EventBus events
     * @private
     */
    _unbindGlobalEvents() {
        if (this._boundHandlers) {
            EventBus.off('NOTE_ADDED', this._boundHandlers.noteAdded);
            EventBus.off('NOTES_ADDED', this._boundHandlers.notesAdded);
            EventBus.off('NOTE_REMOVED', this._boundHandlers.noteRemoved);
            EventBus.off('NOTE_MODIFIED', this._boundHandlers.noteModified);
            EventBus.off('transport:bpmChanged', this._boundHandlers.bpmChanged);
            this._boundHandlers = null;
        }
    }

    /**
     * Handle BPM change during playback
     * Reschedules notes with new tempo timing
     * @param {Object} data - { bpm, oldBpm }
     * @private
     */
    async _handleBpmChange(data) {
        const { bpm, oldBpm } = data;

        // Only reschedule if actively playing
        if (!this.isPlaying || this.isPaused) {
            logger.debug(NAMESPACES.AUDIO, `⏱️ BPM changed ${oldBpm} → ${bpm} (not playing, skip reschedule)`);
            return;
        }

        // Trailing-edge debounce so rapid BPM drags always reschedule at the final BPM
        if (this._isHandlingBpmChange) {
            this._pendingBpmChange = data;
            return;
        }
        this._isHandlingBpmChange = true;
        this._pendingBpmChange = null;

        try {
            logger.info(NAMESPACES.AUDIO, `⏱️ BPM changed ${oldBpm} → ${bpm} - rescheduling notes`);

            if (this.schedulerAdapter?.useContinuousScheduler) {
                this.schedulerAdapter.onBpmChange(bpm);
            } else if (this.schedulerService) {
                this.schedulerService.cancelAll();

                const maxLatency = this.engine.latencyCompensator?.getMaxLatencySeconds() || 0;
                const safetyBuffer = 0.010;
                const startDelay = Math.max(0.010, maxLatency + safetyBuffer);
                const adjustedStartTime = this.audioContext.currentTime + startDelay;

                const currentStep = this.transport?.getCurrentStep?.() ?? this._currentPosition ?? 0;

                const { useArrangementStore } = await import('@/store/useArrangementStore');
                const arrangementStore = useArrangementStore.getState();
                const currentMode = this.playbackMode || 'pattern';

                if (currentMode === 'song') {
                    const arrangementClips = arrangementStore.arrangementClips || [];
                    const arrangementTracks = arrangementStore.arrangementTracks || [];
                    const patterns = arrangementStore.patterns || {};

                    if (arrangementClips.length > 0) {
                        const songData = {
                            clips: arrangementClips,
                            tracks: arrangementTracks,
                            patterns: patterns
                        };
                        await this.schedulerService.scheduleSong(songData, adjustedStartTime, bpm, currentStep);
                    }
                } else {
                    const activePatternId = arrangementStore.activePatternId;
                    const activePattern = arrangementStore.patterns[activePatternId];

                    if (activePattern && activePattern.data) {
                        this.schedulerService.schedulePattern(
                            activePatternId,
                            activePattern,
                            adjustedStartTime,
                            bpm,
                            currentStep
                        );
                    }
                }
            }
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, 'Failed to reschedule on BPM change:', error);
        } finally {
            setTimeout(() => {
                this._isHandlingBpmChange = false;
                if (this._pendingBpmChange) {
                    const next = this._pendingBpmChange;
                    this._pendingBpmChange = null;
                    this._handleBpmChange(next);
                }
            }, 50);
        }
    }

    /**
     * Handle NOTE_ADDED event - schedule new note immediately during playback
     * @param {Object} data - {patternId, instrumentId, note}
     * @private
     */
    async _handleNoteAdded(data) {
        await this._handleNotesAdded({ ...data, notes: [data.note] });
    }

    /**
     * Handle NOTES_ADDED event - schedule multiple new notes immediately
     * @param {Object} data - {patternId, instrumentId, notes}
     * @private
     */
    async _handleNotesAdded(data) {
        const { patternId, instrumentId, notes } = data;

        // Optimize: Single import for bulk operation
        const { useArrangementStore } = await import('@/store/useArrangementStore');
        const arrangementStore = useArrangementStore.getState();

        if (patternId !== arrangementStore.activePatternId) {
            return;
        }

        // ✅ CRITICAL: Skip old immediate scheduling if ContinuousScheduler is active
        // ContinuousScheduler handles all scheduling via dirty flag system
        if (this.schedulerAdapter?.useContinuousScheduler) {
            // ContinuousScheduler will pick up changes automatically via dirty flag
            // No immediate scheduling needed - adapter already called markDirty()
            console.log(`✅ [PlaybackService] Note added - delegating to ContinuousScheduler`);
            return;
        }

        // ✅ LIVE SCHEDULING: If playing and not paused, schedule immediately (OLD SYSTEM)
        if (this.isPlaying && !this.isPaused && notes && notes.length > 0) {
            console.log(`✅ Playback active - scheduling ${notes.length} notes immediately`);
            notes.forEach(note => {
                this._scheduleNewNoteImmediate(instrumentId, note);
            });
        }
    }

    /**
     * Handle NOTE_REMOVED event - cancel scheduled note during playback
     * @param {Object} data - {patternId, instrumentId, noteId, note}
     * @private
     */
    async _handleNoteRemoved(data) {
        const { patternId, instrumentId, noteId, note } = data;

        // Only handle active pattern
        const { useArrangementStore } = await import('@/store/useArrangementStore');
        const arrangementStore = useArrangementStore.getState();
        if (patternId !== arrangementStore.activePatternId) return;

        console.log('🎵 PlaybackService._handleNoteRemoved:', { instrumentId, noteId });

        // ✅ CRITICAL: Skip old note removal if ContinuousScheduler is active
        // ContinuousScheduler handles all scheduling via dirty flag system
        if (this.schedulerAdapter?.useContinuousScheduler) {
            // ContinuousScheduler will pick up changes automatically via dirty flag
            console.log(`✅ [PlaybackService] Note removed - delegating to ContinuousScheduler`);
            return;
        }

        // ✅ If playing, stop the note if it's currently sounding (OLD SYSTEM)
        if (this.isPlaying && !this.isPaused && note && instrumentId) {
            const instrument = this.engine.instruments?.get(instrumentId);
            if (instrument && note.pitch && typeof instrument.releaseNote === 'function') {
                try {
                    instrument.releaseNote(note.pitch);
                } catch (e) {
                    console.error('Error stopping removed note:', e);
                }
            }

            // Cancel future scheduled events for this note
            if (this.schedulerService && noteId) {
                this.schedulerService.cancelNote(instrumentId, noteId);
            }
        }
    }

    /**
     * Handle NOTE_MODIFIED event - reschedule modified note
     * @param {Object} data - {patternId, instrumentId, note, oldNote}
     * @private
     */
    async _handleNoteModified(data) {
        const { patternId, instrumentId, note, oldNote } = data;

        // Only handle active pattern
        const { useArrangementStore } = await import('@/store/useArrangementStore');
        const arrangementStore = useArrangementStore.getState();
        if (patternId !== arrangementStore.activePatternId) return;

        console.log('🎵 PlaybackService._handleNoteModified:', { instrumentId, note });

        // ✅ CRITICAL: Delegate to ContinuousScheduler if active (avoids double-scheduling)
        if (this.schedulerAdapter?.useContinuousScheduler) {
            return;
        }

        // ✅ If playing, stop old note and schedule new one
        if (this.isPlaying && !this.isPaused) {
            // Stop old note
            if (oldNote && instrumentId) {
                const instrument = this.engine.instruments?.get(instrumentId);
                if (instrument && oldNote.pitch && typeof instrument.releaseNote === 'function') {
                    instrument.releaseNote(oldNote.pitch);
                }
                // Cancel old scheduled events
                if (this.schedulerService && oldNote.id) {
                    this.schedulerService.cancelNote(instrumentId, oldNote.id);
                }
            }
            // Schedule new note
            this._scheduleNewNoteImmediate(instrumentId, note);
        }
    }

    /**
     * Schedule a single note immediately during live playback
     * @param {string} instrumentId - Instrument ID
     * @param {Object} note - Note object
     * @private
     */
    _scheduleNewNoteImmediate(instrumentId, note) {
        if (!this.isPlaying || this.isPaused || !this.schedulerService) {
            console.log('⚠️ Not playing or no scheduler, skipping immediate schedule');
            return;
        }

        const instrument = this.engine.instruments?.get(instrumentId);
        if (!instrument) {
            console.log(`⚠️ Instrument ${instrumentId} not found`);
            return;
        }

        const currentTime = this.audioContext.currentTime;
        const currentStep = this.currentPosition;
        const noteStep = note.startTime ?? note.time ?? 0;

        // Calculate loop boundaries
        const loopStart = this.loopSettings.start;
        const loopEnd = this.loopSettings.end;
        const loopLength = loopEnd - loopStart;

        // Normalize positions within loop
        const normalize = (v, m) => {
            if (!m || m <= 0) return v;
            const r = v % m;
            return r < 0 ? r + m : r;
        };
        const relativeCurrentStep = normalize(currentStep - loopStart, loopLength);
        const relativeNoteStep = normalize(noteStep - loopStart, loopLength);

        // Determine when note should play
        let nextPlayStep;
        if (relativeNoteStep > relativeCurrentStep) {
            // Note is later in current loop
            nextPlayStep = noteStep;
        } else {
            // Note is earlier - schedule for next loop
            nextPlayStep = noteStep + loopLength;
        }

        // Convert step to time
        const secondsPerStep = this.transport?.stepsToSeconds?.(1) || (60 / (this.transport?.bpm || 120) / 4);
        const transportStartTime = currentTime - (currentStep * secondsPerStep);
        let absoluteTime = transportStartTime + (nextPlayStep * secondsPerStep);

        console.log('🎯 Scheduling note immediately:', {
            instrumentId,
            noteStep,
            nextPlayStep,
            currentStep: currentStep.toFixed(2),
            absoluteTime: absoluteTime.toFixed(4),
            timeDelta: (absoluteTime - currentTime).toFixed(4)
        });

        // Handle edge case: note time is in the past or very close
        const timeDelta = absoluteTime - currentTime;
        if (timeDelta <= 0.003) {
            absoluteTime = currentTime + 0.01; // Nudge 10ms into future
        }

        // Schedule via SchedulerService
        if (absoluteTime > currentTime) {
            const duration = (note.gateDuration ?? note.duration ?? 1) * secondsPerStep;
            this.schedulerService.scheduleNote(instrumentId, note, absoluteTime, duration);
            console.log('✅ Note scheduled for immediate playback');
        } else {
            console.log('⚠️ Note time in past, skipping');
        }
    }
}
