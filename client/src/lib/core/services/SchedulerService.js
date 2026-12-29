/**
 * SchedulerService - Extracted from PlaybackManager
 * 
 * Handles audio event scheduling:
 * - Note scheduling with look-ahead
 * - Pattern scheduling
 * - Event cancellation
 * - Timing compensation
 * 
 * @module lib/core/services/SchedulerService
 */

import { patternSteps } from '@/lib/automation/automationValues';
import { logger, NAMESPACES } from '../../utils/debugLogger.js';

/**
 * Scheduled event types
 */
export const ScheduledEventType = {
    NOTE_ON: 'noteOn',
    NOTE_OFF: 'noteOff',
    PARAM_CHANGE: 'paramChange',
    PATTERN_START: 'patternStart',
    PATTERN_END: 'patternEnd'
};

/**
 * Scheduled event structure
 */
class ScheduledEvent {
    constructor(type, time, data) {
        this.id = `${type}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        this.type = type;
        this.time = time;
        this.data = data;
        this.executed = false;
        this.cancelled = false;
    }
}

function eventOrder(a, b) {
    const dt = a.time - b.time;
    if (Math.abs(dt) > 1e-6) return dt;
    if (a.type === b.type) return 0;
    return a.type === ScheduledEventType.NOTE_OFF ? -1 : 1;
}

export class SchedulerService {
    /**
     * @param {NativeAudioEngine} engine - Parent audio engine
     */
    constructor(engine) {
        this.engine = engine;

        // 🔍 DEBUG: Instance tracking to detect multiple SchedulerService instances
        this._instanceId = `SS-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
        console.log(`🆕 [SchedulerService] Created instance: ${this._instanceId}`);

        // Scheduling settings
        this.lookAheadTime = 0.1;    // 100ms look-ahead
        this.scheduleAhead = 0.15;   // Schedule 150ms ahead
        this.tickInterval = 25;      // Check every 25ms

        // Scheduled events
        this.scheduledEvents = new Map(); // eventId -> ScheduledEvent
        this.scheduledNotes = new Map();  // instrumentId -> Map(noteId -> { noteOnId, noteOffId, pitch, noteOnExecuted })
        this.activeNotes = new Map();     // noteOffId -> { instrumentId, noteId, pitch, noteOnId, noteOffId, startTime }

        // Optimization
        this.pendingSchedule = false;
        this.scheduleDebounceMs = 10;
        this._scheduleTimeout = null;

        // Stats
        this.stats = {
            eventsScheduled: 0,
            eventsCancelled: 0,
            eventsExecuted: 0,
            lateNotes: 0,
            missedNotes: 0,
            worstNoteDelayMs: 0
        };

        // Scheduler loop
        this._tickInterval = null;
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
     * Get instruments from parent engine
     */
    get instruments() {
        return this.engine.instruments || this.engine.instrumentService?.instruments;
    }

    /**
     * Start the scheduler loop
     */
    start() {
        if (this._tickInterval) {
            console.log(`⚠️ [SchedulerService:${this._instanceId}] start() called but ticker already running (ignoring)`);
            return;
        }

        console.log(`🚀 [SchedulerService:${this._instanceId}] Starting ticker:`, {
            tickInterval: this.tickInterval,
            hasAudioContext: !!this.audioContext,
            hasInstruments: !!this.instruments,
            instrumentCount: this.instruments?.size || 0
        });

        this._tickInterval = setInterval(() => {
            this._tick();
        }, this.tickInterval);

        logger.debug(NAMESPACES.AUDIO, 'Scheduler started');
    }

    /**
     * Stop the scheduler loop
     */
    stop() {
        if (this._tickInterval) {
            clearInterval(this._tickInterval);
            this._tickInterval = null;
        }

        // Nothing pending may leak into the next play, including events that
        // became overdue while the main thread was busy.
        this.cancelAll(true, true);

        logger.debug(NAMESPACES.AUDIO, 'Scheduler stopped');
    }

    /**
     * Schedule a note to play
     * @param {string} instrumentId - Instrument ID
     * @param {Object} note - Note object {pitch, velocity, step, duration}
     * @param {number} startTime - Audio context time to start
     * @param {number} duration - Duration in seconds
     * @returns {string} Event ID
     */
    scheduleNote(instrumentId, note, startTime, duration) {
        // 🔍 DEBUG: Log first few scheduleNote() calls
        const beforeSize = this.scheduledEvents.size;

        const noteOnEvent = new ScheduledEvent(
            ScheduledEventType.NOTE_ON,
            startTime,
            { instrumentId, note, noteId: note.id, pitch: note.pitch, noteOffId: null }
        );

        const noteOffEvent = new ScheduledEvent(
            ScheduledEventType.NOTE_OFF,
            startTime + duration,
            { instrumentId, noteId: note.id, pitch: note.pitch, noteOnId: noteOnEvent.id, releaseVelocity: note.releaseVelocity ?? null }
        );
        noteOnEvent.data.noteOffId = noteOffEvent.id;

        // Store events
        this.scheduledEvents.set(noteOnEvent.id, noteOnEvent);
        this.scheduledEvents.set(noteOffEvent.id, noteOffEvent);

        const afterSize = this.scheduledEvents.size;

        // 🔍 DEBUG: Log first 3 scheduleNote() calls only when verboseLogging is enabled
        if (typeof window !== 'undefined' && window.verboseLogging && this.stats.eventsScheduled < 6) {
            console.log(`📝 [SchedulerService:${this._instanceId}] scheduleNote() called:`, {
                instanceId: this._instanceId,
                instrumentId,
                pitch: note.pitch,
                startTime: startTime.toFixed(3),
                duration: duration.toFixed(3),
                beforeMapSize: beforeSize,
                afterMapSize: afterSize,
                diff: afterSize - beforeSize
            });
        }

        // Track by instrument and note
        if (!this.scheduledNotes.has(instrumentId)) {
            this.scheduledNotes.set(instrumentId, new Map());
        }
        this.scheduledNotes.get(instrumentId).set(note.id, {
            noteOnId: noteOnEvent.id,
            noteOffId: noteOffEvent.id,
            pitch: note.pitch,
            noteOnExecuted: false
        });

        this.stats.eventsScheduled += 2;

        return noteOnEvent.id;
    }

    // Once handed to a voice, the attack and its release must stay paired.
    retimeNote(id, time) {
        const on = this.scheduledEvents.get(id);
        if (!on || on.executed || on.cancelled) return false;
        const off = this.scheduledEvents.get(on.data.noteOffId);
        if (off) off.time += time - on.time;
        on.time = time;
        return true;
    }

    cancelPending(id) {
        const on = this.scheduledEvents.get(id);
        if (!on || on.executed) return false;
        this.scheduledEvents.delete(id);
        this.scheduledEvents.delete(on.data.noteOffId);
        const notes = this.scheduledNotes.get(on.data.instrumentId);
        if (notes?.get(on.data.noteId)?.noteOnId === id) notes.delete(on.data.noteId);
        this.stats.eventsCancelled += 2;
        return true;
    }

    /**
     * Schedule a pattern for playback
     * @param {string} patternId - Pattern ID
     * @param {Object} patternData - Pattern data with notes
     * @param {number} startTime - Audio context time to start
     * @param {number} bpm - Beats per minute
     * @param {number} [skipBeforeStep=0] - Skip notes before this step (for resume/jump)
     */
    schedulePattern(patternId, patternData, startTime, bpm, skipBeforeStep = 0) {
        if (!patternData || !patternData.data) {
            logger.warn(NAMESPACES.AUDIO, `No pattern data for ${patternId}`);
            return;
        }

        const stepDuration = 60 / bpm / 4; // 16th note duration

        // ✅ DEBUG: Log scheduling start
        logger.debug(NAMESPACES.AUDIO, `📅 Scheduling pattern ${patternId}:`, {
            startTime: startTime.toFixed(3),
            currentTime: this.audioContext?.currentTime.toFixed(3),
            bpm,
            stepDuration: stepDuration.toFixed(3),
            skipBeforeStep
        });

        // ✅ FIX: Filter notes to skip already-played steps (for resume/jump)
        let scheduledCount = 0;

        // Schedule notes for each instrument
        Object.entries(patternData.data).forEach(([instrumentId, notes]) => {
            if (!Array.isArray(notes)) return;

            notes.forEach(note => {
                // ✅ DEBUG: Log the actual note structure
                if (scheduledCount === 0) {
                    logger.debug(NAMESPACES.AUDIO, `📋 Note object structure:`, note);
                    logger.debug(NAMESPACES.AUDIO, `📋 Note keys:`, Object.keys(note));
                }

                // ✅ FIX: Pattern data uses `time` property for step position!
                const noteStep = parseFloat(note.time) || 0;

                // ✅ Skip notes before current position (for resume/jump)
                if (noteStep < skipBeforeStep) {
                    return;
                }

                // ✅ FIX: Adjust start time relative to the skipBeforeStep
                // If we are skipping to step 40, then step 40 should play at startTime (NOW)
                // So we subtract the skipped time from the calculation
                const relativeStep = noteStep - skipBeforeStep;
                const noteStartTime = startTime + (relativeStep * stepDuration);
                const noteDuration = (note.duration || 1) * stepDuration;

                // ✅ DEBUG: Log first few scheduled notes
                if (scheduledCount < 3) {
                    logger.debug(NAMESPACES.AUDIO, `  📝 Note ${scheduledCount + 1}:`, {
                        instrumentId,
                        step: noteStep,
                        pitch: note.pitch,
                        noteStartTime: noteStartTime.toFixed(3),
                        noteDuration: noteDuration.toFixed(3)
                    });
                }

                this.scheduleNote(instrumentId, note, noteStartTime, noteDuration);
                scheduledCount++;
            });
        });

        logger.debug(NAMESPACES.AUDIO, `Scheduled pattern ${patternId} (${scheduledCount} notes, from step ${skipBeforeStep})`);
    }

    /**
     * Schedule arrangement song (pattern + audio clips) for fallback non-continuous playback
     */
    async scheduleSong(songData, startTime, bpm, skipBeforeStep = 0) {
        if (!songData) return;
        const { clips = [], tracks = [], patterns = {} } = songData;
        const stepDuration = 60 / bpm / 4;

        const hasSoloTrack = tracks.some(t => t.solo);
        const trackMap = new Map(tracks.map(t => [t.id, t]));

        clips.forEach(clip => {
            if (!clip || clip.muted) return;
            const track = trackMap.get(clip.trackId);
            if (track) {
                if (hasSoloTrack && !track.solo) return;
                if (!hasSoloTrack && track.muted) return;
            }

            if (clip.type === 'pattern' || clip.patternId) {
                const pattern = patterns[clip.patternId];
                if (!pattern?.data) return;

                const clipStartSteps = (clip.startTime || 0) * 4;
                const clipDurationSteps = (clip.duration || patternSteps(pattern) / 4) * 4;
                const clipEndSteps = clipStartSteps + clipDurationSteps;
                // patternOffset is stored in 16th-note steps (4 steps = 1 beat)
                const clipOffsetSteps = Number(clip.patternOffset || clip.offset || 0);
                const patternLenSteps = patternSteps(pattern);

                Object.entries(pattern.data).forEach(([instrumentId, notes]) => {
                    if (!Array.isArray(notes)) return;
                    notes.forEach(note => {
                        const noteStep = parseFloat(note.time ?? note.step ?? 0) || 0;
                        // Repeat pattern if clip is longer than pattern length
                        for (let rep = 0; rep * patternLenSteps < clipDurationSteps + clipOffsetSteps; rep++) {
                            const localStep = rep * patternLenSteps + noteStep - clipOffsetSteps;
                            if (localStep < 0 || localStep >= clipDurationSteps) continue;
                            const songStep = clipStartSteps + localStep;
                            if (songStep < skipBeforeStep || songStep >= clipEndSteps) continue;

                            const noteStartTime = startTime + (songStep - skipBeforeStep) * stepDuration;
                            const maxRemaining = clipEndSteps - songStep;
                            const noteDuration = Math.min(note.length ?? note.duration ?? 1, maxRemaining) * stepDuration;
                            this.scheduleNote(instrumentId, note, noteStartTime, Math.max(0.01, noteDuration));
                        }
                    });
                });
            }
        });
    }

    /**
     * Cancel a specific note
     * @param {string} instrumentId - Instrument ID
     * @param {string} noteId - Note ID
     */
    cancelNote(instrumentId, noteId) {
        const instrumentNotes = this.scheduledNotes.get(instrumentId);
        if (!instrumentNotes) return;

        const eventIds = instrumentNotes.get(noteId);
        if (!eventIds) return;

        // Cancel both note on and off events
        if (eventIds.noteOnId) {
            const event = this.scheduledEvents.get(eventIds.noteOnId);
            if (event && !event.executed) {
                event.cancelled = true;
                this.stats.eventsCancelled++;
            }
        }

        if (eventIds.noteOffId) {
            const event = this.scheduledEvents.get(eventIds.noteOffId);
            if (event && !event.executed) {
                event.cancelled = true;
                this.stats.eventsCancelled++;
            }
            this.activeNotes.delete(eventIds.noteOffId);
        }

        instrumentNotes.delete(noteId);
    }

    /**
     * Cancel all notes for an instrument
     * @param {string} instrumentId - Instrument ID
     */
    cancelInstrumentNotes(instrumentId) {
        const instrumentNotes = this.scheduledNotes.get(instrumentId);
        if (!instrumentNotes) return;

        instrumentNotes.forEach((eventIds, noteId) => {
            this.cancelNote(instrumentId, noteId);
        });

        this.scheduledNotes.delete(instrumentId);
    }

    /**
     * Cancel all scheduled events
     * @param {boolean} forceReleaseActive - If true, immediately releases currently playing notes
     * @param {boolean} ignoreSafeThreshold - If true, cancel even imminent events (for loop restart)
     */
    cancelAll(forceReleaseActive = true, ignoreSafeThreshold = false) {
        const currentTime = this.audioContext?.currentTime || 0;

        // ✅ FIX #3: Safe threshold - don't cancel events within 1ms of executing
        // UNLESS ignoreSafeThreshold=true (loop restart needs to cancel EVERYTHING)
        const SAFE_THRESHOLD_MS = 0.001; // 1ms
        const safeThreshold = currentTime + SAFE_THRESHOLD_MS;

        let preservedCount = 0;

        this.scheduledEvents.forEach(event => {
            if (event.executed) return;

            // ✅ FIX #3: Keep events that are about to execute (within 1ms)
            // UNLESS ignoreSafeThreshold=true (loop restart)
            if (!ignoreSafeThreshold && event.time && event.time <= safeThreshold) {
                preservedCount++;
                return; // Skip cancellation
            }

            // ✅ CRITICAL FIX: Prevent hanging notes (including sustained notes > 1s old whose
            // NOTE_ON was already GC'd by _cleanup(currentTime - 1)!)
            // Force-release immediately at currentTime (NOT at the original future event.time!).
            if (forceReleaseActive && event.type === ScheduledEventType.NOTE_OFF) {
                const { instrumentId, noteId, noteOnId } = event.data;
                const noteTracking = this.scheduledNotes.get(instrumentId)?.get(noteId);
                const noteOnEvent = (noteOnId || noteTracking?.noteOnId)
                    ? this.scheduledEvents.get(noteOnId || noteTracking.noteOnId)
                    : null;
                const isNoteActive =
                    this.activeNotes.has(event.id) ||
                    Boolean(noteTracking?.noteOnExecuted) ||
                    Boolean(noteOnEvent?.executed);

                if (isNoteActive) {
                    this._executeEvent(event, currentTime);
                    return;
                }
            }

            event.cancelled = true;
            this.stats.eventsCancelled++;
        });

        // Safety sweep: release any remaining active notes whose NOTE_OFF was already missing/cleaned up
        if (forceReleaseActive && this.activeNotes.size > 0) {
            this.activeNotes.forEach((entry) => {
                const instrument = this.instruments?.get(entry.instrumentId);
                if (instrument && typeof instrument.releaseNote === 'function') {
                    try {
                        instrument.releaseNote(entry.pitch, currentTime);
                    } catch { /* ignore */ }
                }
            });
            this.activeNotes.clear();
        }

        // ✅ FIX #3: Only clear cancelled events, preserve imminent ones
        const eventsToDelete = [];
        this.scheduledEvents.forEach((event, id) => {
            if (event.cancelled) {
                eventsToDelete.push(id);
            }
        });
        eventsToDelete.forEach(id => this.scheduledEvents.delete(id));

        this.scheduledNotes.clear();

        if (preservedCount > 0 && import.meta.env.DEV) {
            logger.debug(NAMESPACES.AUDIO,
                `🎵 CancelAll: Preserved ${preservedCount} imminent events (< 1ms), cancelled ${eventsToDelete.length}`
            );
        } else {
            logger.debug(NAMESPACES.AUDIO, `All scheduled events cancelled (${eventsToDelete.length}, active notes released)`);
        }
    }

    /**
     * Request rescheduling (debounced)
     * @param {Function} callback - Callback to execute
     * @param {string} reason - Reason for rescheduling
     */
    requestReschedule(callback) {
        if (this._scheduleTimeout) {
            clearTimeout(this._scheduleTimeout);
        }

        this.pendingSchedule = true;

        this._scheduleTimeout = setTimeout(() => {
            this.pendingSchedule = false;
            callback();
        }, this.scheduleDebounceMs);
    }

    /**
     * Force immediate scheduling
     * @param {Function} callback - Callback to execute
     */
    forceSchedule(callback) {
        if (this._scheduleTimeout) {
            clearTimeout(this._scheduleTimeout);
        }

        this.pendingSchedule = false;
        callback();
    }

    /**
     * Get scheduler stats
     * @returns {Object}
     */
    getStats() {
        return {
            ...this.stats,
            pendingEvents: this.scheduledEvents.size,
            trackedInstruments: this.scheduledNotes.size
        };
    }

    // =================== PRIVATE METHODS ===================

    /**
     * Scheduler tick - process pending events
     * @private
     */
    _tick(ahead = this.lookAheadTime) {
        // 🔍 CRITICAL DEBUG: Log first 3 ticks to verify ticker is running
        if (!this._tickCount) this._tickCount = 0;
        this._tickCount++;

        const verbose = typeof window !== 'undefined' && window.verboseLogging;
        if (verbose && this._tickCount <= 3) {
            console.log(`⏰ [SchedulerService:${this._instanceId}] _tick #${this._tickCount}:`, {
                instanceId: this._instanceId,
                hasAudioContext: !!this.audioContext,
                hasInstruments: !!this.instruments,
                instrumentCount: this.instruments?.size || 0,
                eventsInMap: this.scheduledEvents.size
            });
        }

        if (!this.audioContext) {
            if (verbose && this._tickCount <= 3) {
                console.warn(`⚠️ [SchedulerService] No audioContext! Ticker running but can't execute.`);
            }
            return;
        }

        const currentTime = this.audioContext.currentTime;
        const lookAheadEnd = currentTime + ahead;

        if (verbose && ((this.stats.eventsExecuted < 5 && this.scheduledEvents.size > 0) ||
            (this.scheduledEvents.size > 0 && this.stats.eventsExecuted === 0))) {
            const events = Array.from(this.scheduledEvents.values());
            const pendingEvents = events.filter(e => !e.cancelled && !e.executed);
            console.log(`⏰ [SchedulerService] _tick():`, {
                currentTime: currentTime.toFixed(3),
                lookAheadEnd: lookAheadEnd.toFixed(3),
                totalEvents: this.scheduledEvents.size,
                pendingEvents: pendingEvents.length,
                executedSoFar: this.stats.eventsExecuted,
                firstEventTime: events[0]?.time.toFixed(3),
                firstEventType: events[0]?.type,
                firstEventExecuted: events[0]?.executed
            });
        }

        // ✅ DEBUG: Log tick state
        /*
        const pendingEvents = Array.from(this.scheduledEvents.values()).filter(e => !e.cancelled && !e.executed);
        if (pendingEvents.length > 0) {
            logger.debug(NAMESPACES.AUDIO, `⏰ Scheduler tick:`, {
                currentTime: currentTime.toFixed(3),
                lookAheadEnd: lookAheadEnd.toFixed(3),
                pendingEvents: pendingEvents.length,
                nextEventTime: pendingEvents[0]?.time.toFixed(3),
                timeDiff: pendingEvents[0] ? (pendingEvents[0].time - currentTime).toFixed(3) : 'N/A'
            });
        }*/

        // Process due events in deterministic chronological order.
        // On identical timestamps (e.g. clip/act or loop boundaries), always execute NOTE_OFF
        // before NOTE_ON so an outgoing note's release can never kill an incoming note on the same pitch.
        const dueEvents = [];
        this.scheduledEvents.forEach((event) => {
            if (event.cancelled || event.executed) {
                return;
            }
            if (event.time <= lookAheadEnd) {
                dueEvents.push(event);
            }
        });

        if (dueEvents.length > 1) dueEvents.sort(eventOrder);
        if (dueEvents[0]?.time < currentTime && this._recoverLateNotes(dueEvents, currentTime)) {
            dueEvents.sort(eventOrder);
        }
        for (const event of dueEvents) {
            if (!event.cancelled && event.time <= lookAheadEnd) this._executeEvent(event);
        }

        // Cleanup old events
        this._cleanup(currentTime - 1); // Remove events older than 1 second
    }

    // A blocked timer may deliver both edges of a short hit in the same batch.
    // Keep the most recent attack per key (chords survive) and give a late hit
    // its gate instead of starting and releasing it on the same sample.
    _recoverLateNotes(events, now) {
        const next = new Map();
        let moved = false;
        for (let i = events.length - 1; i >= 0; --i) {
            const on = events[i];
            if (on.type !== ScheduledEventType.NOTE_ON) continue;
            const { noteOffId, instrumentId, pitch } = on.data;
            const off = this.scheduledEvents.get(noteOffId);
            if (!off) continue;
            const key = instrumentId + ':' + pitch;
            const following = next.get(key) ?? Infinity;
            // Count deadlines before recovery changes timestamps or discards expired attacks.
            // A late handoff is separate from a device output underrun.
            if (on.time < now) {
                this.stats.lateNotes++;
                this.stats.worstNoteDelayMs = Math.max(this.stats.worstNoteDelayMs, (now - on.time) * 1000);
            }
            const expired = off.time <= now && now - on.time > 2 * this.tickInterval / 1000;
            if (on.time < now && (following <= now || expired)) {
                this.stats.missedNotes++;
                on.cancelled = off.cancelled = true;
                this.cancelPending(on.id);
                continue;
            }
            if (on.time < now && off.time <= now) {
                this.retimeNote(on.id, now);
                off.time = Math.min(off.time, following);
                moved = true;
            }
            next.set(key, on.time);
        }
        return moved;
    }

    /**
     * Execute a scheduled event
     * @param {ScheduledEvent} event
     * @param {number|null} [overrideTime=null] - Optional override AudioContext time (used by cancelAll to release NOW)
     * @private
     */
    _executeEvent(event, overrideTime = null) {
        if (event.cancelled || event.executed) {
            return;
        }

        event.executed = true;
        this.stats.eventsExecuted++;

        const { instrumentId, note, noteId, pitch, noteOffId } = event.data;
        const execTime = Math.max(this.audioContext.currentTime, overrideTime ?? event.time);

        switch (event.type) {
            case ScheduledEventType.NOTE_ON: {
                const verbose = typeof window !== 'undefined' && window.verboseLogging;
                if (verbose && this.stats.eventsExecuted <= 3) {
                    const availableInstruments = Array.from(this.instruments?.keys() || []);
                    console.log(`🎵 [SchedulerService] Executing NOTE_ON #${this.stats.eventsExecuted}:`, {
                        instrumentId,
                        pitch: note.pitch,
                        velocity: note.velocity,
                        time: execTime.toFixed(3),
                        currentTime: this.audioContext.currentTime.toFixed(3),
                        availableInstruments
                    });
                }

                const instrument = this.instruments?.get(instrumentId);

                if (!instrument) {
                    const availableInstruments = Array.from(this.instruments?.keys() || []);
                    console.error(`❌ [SchedulerService] Instrument not found: ${instrumentId}`, {
                        availableInstruments
                    });
                    return;
                }

                if (typeof instrument.triggerNote !== 'function') {
                    console.error(`❌ [SchedulerService] Instrument ${instrumentId} has no triggerNote method`, {
                        instrumentType: instrument.constructor.name,
                        methods: Object.getOwnPropertyNames(Object.getPrototypeOf(instrument))
                    });
                    return;
                }

                if (verbose) {
                    console.log(`✅ [SchedulerService] Triggering note on ${instrumentId}: pitch=${note.pitch}, velocity=${note.velocity}, time=${execTime.toFixed(3)}`);
                }
                instrument.triggerNote(note.pitch, note.velocity || 0.8, execTime, null, note.params ?? null);

                // Track active note independently of scheduledEvents GC so notes > 1s old can always be released on seek/stop
                if (noteOffId) {
                    this.activeNotes.set(noteOffId, {
                        instrumentId,
                        noteId: note.id,
                        pitch: note.pitch,
                        noteOnId: event.id,
                        noteOffId,
                        startTime: execTime
                    });
                }
                const noteTracking = this.scheduledNotes.get(instrumentId)?.get(note.id);
                if (noteTracking && noteTracking.noteOnId === event.id) {
                    noteTracking.noteOnExecuted = true;
                }
                break;
            }

            case ScheduledEventType.NOTE_OFF: {
                const instrument = this.instruments?.get(instrumentId);
                if (instrument && typeof instrument.releaseNote === 'function') {
                    instrument.releaseNote(pitch, execTime, event.data.releaseVelocity);
                }
                this.activeNotes.delete(event.id);
                const instNotes = this.scheduledNotes.get(instrumentId);
                if (instNotes) {
                    const tracking = instNotes.get(noteId);
                    if (tracking && tracking.noteOffId === event.id) {
                        instNotes.delete(noteId);
                    }
                }
                break;
            }

            default:
                logger.warn(NAMESPACES.AUDIO, `Unknown event type: ${event.type}`);
        }
    }

    /**
     * Cleanup old events
     * @private
     */
    _cleanup(beforeTime) {
        const toDelete = [];

        this.scheduledEvents.forEach((event, eventId) => {
            if ((event.executed || event.cancelled) && event.time < beforeTime) {
                toDelete.push(eventId);
            }
        });

        toDelete.forEach(id => this.scheduledEvents.delete(id));
    }

    /**
     * Dispose the service
     */
    dispose() {
        this.stop();
        this.scheduledEvents.clear();
        this.scheduledNotes.clear();
        this.activeNotes.clear();
        logger.info(NAMESPACES.AUDIO, 'SchedulerService disposed');
    }
}
