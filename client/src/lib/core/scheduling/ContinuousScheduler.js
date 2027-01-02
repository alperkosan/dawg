// client/src/lib/core/scheduling/ContinuousScheduler.js
// Continuous Lookahead Scheduler - Professional DAW Architecture
// State-driven, no reactive reschedule, zero race conditions

/**
 * ContinuousScheduler
 *
 * Professional DAW scheduling architecture:
 * - State-driven (not event-driven)
 * - Continuous lookahead with a smaller, editable handoff window
 * - Incremental scheduling (no cancelAll nuke)
 * - Loop-aware computation
 * - Garbage collection for past events only
 *
 * Key principles:
 * 1. Scheduler ticks every 25ms (40fps)
 * 2. Reads current position from Transport
 * 3. Computes notes and clips over the planning window
 * 4. Schedules only MISSING notes (incremental)
 * 5. GC's past events (< currentTime - 100ms)
 * 6. Never touches events within safety window (currentTime + 10ms)
 *
 * Benefits:
 * - Zero race conditions (atomic tick)
 * - No note drops (no cancelAll)
 * - Predictable latency (max 25ms)
 * - Loop restart is natural (just position change)
 */
import { silentTracks } from '../../utils/clipPlace';
import { clippedSteps, noteStarts, noteSteps } from '../../utils/clipNotes';
import { audioAssetManager } from '../../audio/AudioAssetManager.js';
import { playedParts } from '../../audio/clipParts.js';
import { AudioClipScheduler } from '../playback/AudioClipScheduler.js';
import { noteExpression, pressureAt } from '@/lib/audio/noteExpression';
import { heardPattern, swingWord } from '@/lib/audio/swing';
import { patternPlan, patternSteps, songPlan } from '@/lib/automation/automationValues';
import { automationPlan } from '@/lib/automation/songAutomation';
import { TEMPO_TARGET_ID, tempoMapOf } from '@/lib/automation/tempoMap';
import { SongClipIndex } from './SongClipIndex.js';
import { AutomationScheduler } from './AutomationScheduler.js';
import { LatencyCompensator } from '../utils/LatencyCompensator.js';
import { setLiveTiming, syncEffects } from '../../audio/effects/songTempo.js';

const EMPTY = [];
const NO_LANES = new Map();

export class ContinuousScheduler {
    /**
     * @param {Object} transport - Transport instance (for position, timing)
     * @param {Object} patternStore - Pattern store (for note data)
     * @param {AudioContext} audioContext - Web Audio context
     * @param {Object} audioEngine - Audio engine (for instrument scheduling)
     * @param {SchedulerService} schedulerService - Scheduler service (single source of truth)
     */
    constructor(transport, patternStore, audioContext, audioEngine, schedulerService) {
        this.transport = transport;
        this.patternStore = patternStore;
        this.audioContext = audioContext;
        this.audioEngine = audioEngine;
        this.schedulerService = schedulerService;  // ✅ Direct reference - single source of truth
        this.playbackService = null;
        this.audioClipScheduler = new AudioClipScheduler(transport, audioEngine);
        this.adc = audioEngine.latencyCompensator ?? new LatencyCompensator(audioContext, audioEngine.mixerInserts || new Map());
        this.automation = new AutomationScheduler(transport, audioContext, audioEngine, () => this._automationPlan(), this.adc, () => this._songPlan());

        // ===== SCHEDULING PARAMETERS =====
        this.lookaheadTime = 0.250; // keep one quarter second queued even during UI work
        this.tickInterval = 25; // 25ms per tick (40fps)
        this.safetyWindow = 0.010; // 10ms - don't touch events within this window

        // ===== STATE =====
        // Scheduled events - Map<eventId, ScheduledEvent>
        this.scheduledEvents = new Map();

        // Dirty patterns - Set of pattern IDs needing refresh
        this.dirtyPatterns = new Set();

        // Last scheduled tick position (in continuous monotonic tick coordinates)
        this.lastScheduledTick = -1;
        this._lastLoopEndTick = null;
        this._pendingSeekTick = null;
        this._swungUntil = -1;

        // Ticker handle
        this.tickerHandle = null;
        this.isRunning = false;

        // ===== STATS (for monitoring) =====
        this.stats = {
            tickCount: 0,
            eventsScheduled: 0,
            eventsGCd: 0,
            lastTickDuration: 0,
            avgTickDuration: 0
        };

        if (typeof window !== 'undefined' && window.verboseLogging) {
            console.log('✨ [ContinuousScheduler] Initialized:', {
                lookaheadTime: this.lookaheadTime,
                tickInterval: this.tickInterval,
                safetyWindow: this.safetyWindow
            });
        }
    }

    _isVerbose() {
        return typeof window !== 'undefined' && Boolean(window.verboseLogging);
    }

    /**
     * Get exact current tick in continuous monotonic coordinates.
     * Across loop wraps, (loopEpoch * loopLen + localTick) stays 100% continuous with ZERO discontinuity!
     */
    _getContinuousCurrentTick(audioTime) {
        const rawTick = typeof this.transport?.getExactCurrentTick === 'function'
            ? this.transport.getExactCurrentTick(audioTime)
            : (this.transport?.currentTick ?? 0);

        if (this.transport?.loop) {
            const loopStart = this.transport.loopStartTick || 0;
            const loopEnd = this.transport.loopEndTick || 0;
            const loopLen = loopEnd - loopStart;
            if (loopLen > 0) {
                const epoch = this.transport.loopEpoch || 0;
                return loopStart + (epoch * loopLen) + (rawTick - loopStart);
            }
        }

        return rawTick;
    }

    /**
     * Convert a continuous monotonic tick to sample-accurate AudioContext time
     * anchored directly to transport._playbackStartTime (eliminates rAF frame jitter!).
     */
    _continuousTickToAudioTime(continuousTick) {
        const loopEnabled = Boolean(this.transport?.loop);
        const loopStart = this.transport?.loopStartTick || 0;
        const loopEnd = this.transport?.loopEndTick || 0;
        const loopLen = loopEnd - loopStart;

        if (typeof this.transport?.tickToAudioTime === 'function') {
            if (loopEnabled && loopLen > 0) {
                const currentEpoch = this.transport.loopEpoch || 0;
                const relativeFromStart = continuousTick - loopStart;
                const occEpoch = Math.floor(relativeFromStart / loopLen);
                const localTick = loopStart + (((relativeFromStart % loopLen) + loopLen) % loopLen);
                return this.transport.tickToAudioTime(localTick, occEpoch - currentEpoch);
            }
            return this.transport.tickToAudioTime(continuousTick, 0);
        }

        // Fallback for minimal mock transports
        const currentTick = this.transport?.currentTick ?? 0;
        const bpm = this.transport?.bpm || 120;
        const ppq = this.transport?.ppq || 96;
        const secondsPerTick = 60 / (bpm * ppq);
        return this.audioContext.currentTime + (continuousTick - currentTick) * secondsPerTick;
    }

    // Use the entire playable pattern/arrangement, including rests and future clips.
    _project() {
        const plan = this._automationPlan();
        if (this._projectPlan === plan) return this._participants;
        const instruments = new Set();
        const patterns = this._plan.patterns || this.patternStore.patterns;
        for (const [id, segments] of plan) {
            const used = segments.some(({ patternId, start, end, offset, length }) =>
                this._heard(patterns?.[patternId])?.data?.[id]?.some(n => {
                    if (!n || n.isMuted) return false;
                    const t = (n.startTime ?? n.time ?? n.step ?? 0) - offset;
                    const first = t < 0 ? t + Math.ceil(-t / length) * length : t;
                    return first < end - start;
                }));
            if (used) instruments.add(id);
        }
        const { clips, tracks, heard = EMPTY } = this._plan;
        const audio = heard.filter(c => c.type === 'audio' && this.audioClipScheduler.bufferOf(c));
        if (clips && this.lastScheduledTick >= 0 &&
            (this._participants?.clips !== clips || this._participants?.tracks !== tracks)) {
            this.dirtyPatterns.add('__song__');
        }
        this._projectPlan = plan;
        this.automation.jump();
        this.automation.planPoints(this._plan);
        this._participants = { instruments, clips, tracks, audio, routeOf: clip => this.audioClipScheduler.routeOf(clip) };
        return this._participants;
    }

    prepareTiming() {
        this._projectPlan = null;
        this.transport.setTempoMap?.(this._tempoMap());
        this.adc.refresh(this.audioEngine, this._project(), true);
        setLiveTiming(this.adc.timing.inserts);
        return this.adc.longest;
    }

    // The offline graph starts on a render quantum, before the mixer latency is trimmed.
    // Keep the entire song on one clock: moving Nova alone would offset it from other tracks.
    alignSongStart(when) {
        const synths = [];
        for (const id of this._participants?.instruments ?? []) {
            const instrument = this.audioEngine.instruments.get(id);
            if (instrument?.startSongAt) synths.push(instrument);
        }
        if (!synths.length) return when;
        const { sampleRate, renderQuantumSize = 128 } = this.audioContext;
        const block = renderQuantumSize / sampleRate;
        const origin = Math.ceil((when - this.adc.longest) / block) * block;
        for (const synth of synths) synth.startSongAt(origin);
        return origin + this.adc.longest;
    }

    _updateTiming(now) {
        const previous = this.adc.longest;
        const changed = this.adc.refresh(this.audioEngine, this._project());
        // Playing the song or a pattern, a curve that is drawn while it plays: the map is asked again at every step
        const curve = this.transport.setTempoMap?.(this._tempoMap());
        const tempo = curve || (this._bpm && this._bpm !== this.transport.bpm);
        this._bpm = this.transport.bpm;
        if (!changed && !tempo) return false;
        if (changed) {
            // Move the audible anchor once. Keep the continuous fill cursor across edits.
            if (previous != null && this.lastScheduledTick >= 0 && Number.isFinite(this.transport._playbackStartTime)) {
                this.transport._playbackStartTime += this.adc.longest - previous;
            }
            setLiveTiming(this.adc.timing.inserts);
            syncEffects();
        }
        this.automation.jump();
        for (const event of this.scheduledEvents.values()) {
            const heard = this._continuousTickToAudioTime(event.tick);
            if (event.clip) {
                if (event.time <= now || this.dirtyPatterns.size) continue;
                const time = this._clipTime(event.clip, heard);
                if (Math.abs(time - event.time) < 1e-7 && !tempo) continue;
                event.source.stop();
                if (!this._startClip(event, time)) this.scheduledEvents.delete(event.id);
            } else {
                const id = event.schedulerEventId;
                const time = this._noteTime(event.instrumentId, heard, event.pitch);
                if (tempo && this.schedulerService.cancelPending(id)) {
                    event.time = time;
                    this._scheduleAudioEvent(event);
                } else if (!tempo && this.schedulerService.retimeNote(id, time)) {
                    event.time = time;
                }
            }
        }
        return true;
    }

    _noteTime(id, heard, pitch) {
        return Math.max(this.audioContext.currentTime, heard - this.adc.instrumentSeconds(this.audioEngine, id, pitch));
    }

    _clipTime(clip, heard) {
        return heard - this.adc.routeSeconds(this.audioClipScheduler.routeOf(clip));
    }

    _startClip(event, time) {
        const { clip, elapsed, remaining } = event;
        const from = clip.startTime || 0;
        const late = Math.max(0, this.audioContext.currentTime - time);
        const offset = (clip.sampleOffset || clip.offset || 0) + (this._seconds(from, from + elapsed) + late) * (clip.playbackRate || 1);
        event.time = time + late;
        event.source = this.audioClipScheduler.scheduleAudioClipAtTime(clip, event.time, offset, this._seconds(from + elapsed, from + elapsed + remaining) - late);
        return event.source;
    }

    /** Seconds between two beats of the song. */
    _seconds(from, to) {
        const map = this.transport.tempoMap;
        return map ? map.secondsBetween(from, to) : ((to - from) * 60) / this.transport.bpm;
    }

    /** The tick of the song a note begins on, loops taken out. */
    _songTick(tick) {
        const { loop, loopStartTick = 0, loopEndTick = 0 } = this.transport;
        const round = loopEndTick - loopStartTick;
        return loop && round > 0 && tick >= loopStartTick ? loopStartTick + ((tick - loopStartTick) % round) : tick;
    }

    // =================== PUBLIC API ===================

    /**
     * Start continuous scheduler ticker
     */
    start() {
        if (this.isRunning) {
            console.warn('⚠️ [ContinuousScheduler] Already running');
            return;
        }

        this.isRunning = true;
        this.held = false;
        this._firstWindowEnd = null;
        this.lastScheduledTick = -1; // Reset on start
        this._lastLoopEndTick = this.transport?.loopEndTick ?? null;

        if (this._isVerbose()) {
            const activePatternId = this._getActivePatternId();
            const pattern = this.patternStore.patterns?.[activePatternId];
            console.log('▶️ [ContinuousScheduler] Started', {
                activePatternId,
                patternExists: !!pattern,
                patternHasData: !!pattern?.data,
                transport: {
                    currentTick: this.transport.currentTick,
                    isPlaying: this.transport.isPlaying,
                    bpm: this.transport.bpm,
                    loop: this.transport.loop
                }
            });
        }

        this._startTicker();
    }

    /**
     * Stop scheduler ticker
     */
    stop() {
        if (!this.isRunning) return;

        this.isRunning = false;
        this.automation.stop();

        if (this.tickerHandle) {
            clearTimeout(this.tickerHandle);
            this.tickerHandle = null;
        }

        if (this._isVerbose()) {
            console.log('⏹️ [ContinuousScheduler] Stopped', this.stats);
        }
    }

    /**
     * Mark pattern as dirty - will be refreshed on next tick
     * This is called from UI thread when notes added/removed/modified
     *
     * @param {string} patternId - Pattern ID to mark dirty
     */
    markDirty(patternId) {
        this._projectPlan = null;
        if (patternId === '__song__') {
            this._clipPlan = null;
            this._plan = null;
            this._lanes = null;
        }
        this.dirtyPatterns.add(patternId);
        if (this._isVerbose()) {
            console.log(`🏷️ [ContinuousScheduler] Marked pattern ${patternId} dirty`);
        }
    }

    /**
     * Clear all scheduled events (used on stop)
     */
    clearAll() {
        this._clipPlan = null;
        this.scheduledEvents.clear();
        this.dirtyPatterns.clear();
        this.lastScheduledTick = -1;
        this._pendingSeekTick = null;
        this.audioClipScheduler?.stopAll?.();
        if (this._isVerbose()) {
            console.log('🧹 [ContinuousScheduler] Cleared all');
        }
    }

    /**
     * Handle manual seek, BPM change, or pattern/mode switch without triggering loop-start forcing
     */
    /** Plan nothing until the next seek or start: the place that plays next is known, but not yet cleared. */
    hold() {
        this.held = true;
    }

    handleSeek(step = null, reason = 'seek') {
        this.held = false;
        if (this.schedulerService) {
            this.schedulerService.cancelAll(true, true);
        }
        this.audioClipScheduler?.stopAll?.();
        this.scheduledEvents.clear();
        this.dirtyPatterns.clear();
        this.lastScheduledTick = -1;
        this.automation.jump();

        // Pin the exact sought tick so any note sitting directly on that step (e.g. Beat 3 / Step 8)
        // is guaranteed to be included in [windowStartTick, windowEndTick) even if audioTime advanced slightly.
        if (typeof step === 'number' && Number.isFinite(step)) {
            const ticksPerStep = this.transport?.ticksPerStep || 24;
            this._pendingSeekTick = Math.max(0, step) * ticksPerStep;
        } else {
            this._pendingSeekTick = null;
        }

        if (this._isVerbose()) {
            console.log(`🎯 [ContinuousScheduler] Seek/reset handled (${reason}, step=${step})`);
        }

        // Reschedule & trigger immediately on live seek instead of waiting up to 25ms for next timer tick
        if (this.isRunning && this.transport?.isPlaying) {
            this.tick();
        }
    }

    // =================== CORE SCHEDULING LOGIC ===================

    // Handed-off notes can no longer follow edits. Prime the first batch before
    // UI work, leave the rest of the opening window editable while routes settle,
    // then keep one timer interval in reserve during steady playback.
    _handoffTime(now, retimed) {
        const interval = this.tickInterval / 1000;
        const first = this._firstWindowEnd == null;
        if (first) this._firstWindowEnd = now + this.lookaheadTime;
        // A saved tempo curve is known ahead of time. Only an edit to that
        // curve (reported by _updateTiming) needs the shorter handoff.
        if (retimed || this.adc.settleAt != null || this.dirtyPatterns.size) {
            return this.schedulerService?.lookAheadTime ?? 0.1;
        }
        const reserve = !first && now < this._firstWindowEnd ? 3 : 1;
        return Math.max(interval, this.lookaheadTime - reserve * interval);
    }

    /**
     * Main scheduler tick - runs every 25ms
     * This is the ONLY place scheduling happens
     */
    tick() {
        if (!this.isRunning || this.held) return;
        if (!this.transport?.isPlaying) return;

        const tickStartTime = performance.now();
        const audioTime = this.audioContext.currentTime;
        const retimed = this._updateTiming(audioTime);
        const handoff = this._handoffTime(audioTime, retimed);
        this.automation.advance(handoff);

        // Detect live loop length change so continuous tick coordinates stay aligned
        const currentLoopEndTick = this.transport.loopEndTick ?? null;
        if (this._lastLoopEndTick !== null && currentLoopEndTick !== this._lastLoopEndTick) {
            this._lastLoopEndTick = currentLoopEndTick;
            this._removeFutureEvents(null, audioTime);
            this.lastScheduledTick = -1;
        } else if (this._lastLoopEndTick === null) {
            this._lastLoopEndTick = currentLoopEndTick;
        }

        // 1. Calculate monotonic continuous schedule window [windowStartTick, windowEndTick)
        // Does NOT clip at loopEndTick — seamlessly schedules next loop's Beat 1 ahead of time!
        let windowStartTick = this._getContinuousCurrentTick(audioTime);

        // Ensure notes sitting directly on a seek/start boundary are never missed due to sub-step clock advance
        if (this._pendingSeekTick !== null) {
            windowStartTick = Math.min(windowStartTick, this._pendingSeekTick);
            this._pendingSeekTick = null;
        } else if (this.lastScheduledTick < 0 && Number.isFinite(this.transport?._playbackStartTick)) {
            const ticksPerStep = this.transport.ticksPerStep || 24;
            if (windowStartTick >= this.transport._playbackStartTick &&
                windowStartTick - this.transport._playbackStartTick < ticksPerStep) {
                windowStartTick = this.transport._playbackStartTick;
            }
        }

        const bpm = this.transport.bpm || 120;
        const ppq = this.transport.ppq || 96;
        const ticksPerSecond = (bpm / 60) * ppq;
        const ahead = this.lookaheadTime + this.adc.longest;
        const lookaheadTicks = this.transport.tempoMap?.moves
            ? this.transport.getExactCurrentTick(audioTime + ahead) - this.transport.getExactCurrentTick(audioTime)
            : ahead * ticksPerSecond;

        let windowEndTick = windowStartTick + lookaheadTicks;

        if (this._isVerbose() && this.stats.tickCount % 50 === 0) {
            const activePatternId = this._getActivePatternId();
            const pattern = this.patternStore.patterns?.[activePatternId];
            console.log(`🔍 [ContinuousScheduler] Tick #${this.stats.tickCount}:`, {
                audioTime: audioTime.toFixed(3),
                currentTick: this.transport.currentTick,
                windowStartTick: windowStartTick.toFixed(1),
                windowEndTick: windowEndTick.toFixed(1),
                lastScheduledTick: this.lastScheduledTick.toFixed(1),
                activePatternId,
                patternExists: !!pattern,
                scheduledEventsCount: this.scheduledEvents.size,
            });
        }

        // 2. Garbage collect past events
        this._garbageCollectPastEvents(audioTime);

        // 3. Check for manual position jump (or legacy mock transport wrap without loopEpoch)
        const jumpType = !retimed && this._detectPositionJump(windowStartTick, lookaheadTicks);
        if (jumpType) {
            if (this._isVerbose()) {
                console.log(`🔄 [ContinuousScheduler] Position jump (${jumpType}): ${this.lastScheduledTick.toFixed(1)} → ${windowStartTick.toFixed(1)}`);
            }

            this.schedulerService.cancelAll(true, true);
            this.audioClipScheduler?.stopAll?.();
            this.scheduledEvents.clear();

            if (jumpType === 'loop' && this.transport.loop) {
                const loopStartTick = this.transport.loopStartTick || 0;
                windowStartTick = loopStartTick;
                windowEndTick = loopStartTick + lookaheadTicks;
            }

            this.lastScheduledTick = windowStartTick;
        }

        // 4. Handle dirty patterns / arrangement edits
        const mode = this._getPlaybackMode();
        this._noticeSwing(mode, audioTime);
        if (mode === 'song') {
            if (this.dirtyPatterns.size > 0) {
                this._removeFutureEvents(null, audioTime);
                if (this.dirtyPatterns.has('__song__')) {
                    this._playingClips = this.audioClipScheduler.reconcile(this._participants.audio);
                }
                this.dirtyPatterns.clear();
                this.lastScheduledTick = windowStartTick;
            }
        } else {
            const activePatternId = this._getActivePatternId();
            if (this.dirtyPatterns.has(activePatternId)) {
                if (this._isVerbose()) {
                    console.log(`🔄 [ContinuousScheduler] Refreshing dirty pattern: ${activePatternId}`);
                }
                this._refreshPatternSchedule(activePatternId, windowStartTick, windowEndTick, audioTime);
                this.dirtyPatterns.delete(activePatternId);
            }
        }

        // 5. Incremental scheduling - fill gaps in window (seamlessly crosses loop boundaries!)
        const from = this.automation.pointEnd ?? windowStartTick;
        if (this.automation.pointEnd == null && from > 0 && this.automation.points.length) {
            const step = this.transport.getCurrentStep?.() ?? from / this.transport.ticksPerStep;
            this.automation.chase(step, this._continuousTickToAudioTime(from));
        }
        for (const { target, step, value } of this.automation.points) {
            const tick = step * this.transport.ticksPerStep;
            const start = this.transport.loopStartTick || 0;
            const times = this.transport.loop
                ? this._computeNoteOccurrencesLooping(tick, from, windowEndTick, start, this.transport.loopEndTick - start)
                : this._computeNoteOccurrencesLinear(tick, from, windowEndTick);
            for (const t of times) this.automation.point(target, value, this._continuousTickToAudioTime(t));
        }
        this.automation.pointEnd = windowEndTick;
        this._fillScheduleWindow(windowStartTick, windowEndTick);
        this._playingClips = null;
        // One clock: apply edits before handing the next batch to Web Audio.
        this.schedulerService?._tick?.(handoff);

        // 6. Update last scheduled position
        this.lastScheduledTick = windowEndTick;

        // Stats
        const tickDuration = performance.now() - tickStartTime;
        this.stats.tickCount++;
        this.stats.lastTickDuration = tickDuration;
        this.stats.avgTickDuration = (this.stats.avgTickDuration * 0.9) + (tickDuration * 0.1);

        if (this._isVerbose() && this.stats.tickCount % 100 === 0) {
            console.log(`📊 [ContinuousScheduler] Stats:`, {
                ticks: this.stats.tickCount,
                scheduled: this.stats.eventsScheduled,
                avgDuration: this.stats.avgTickDuration.toFixed(2) + 'ms',
                eventsInMap: this.scheduledEvents.size
            });
        }
    }

    /**
     * Refresh schedule for dirty pattern
     * Only affects FUTURE events (not past/executing)
     */
    _refreshPatternSchedule(patternId, windowStartTick, windowEndTick, audioTime) {
        const pattern = this._heard(this.patternStore.patterns?.[patternId]);
        if (!pattern) {
            console.warn(`⚠️ [ContinuousScheduler] Pattern not found: ${patternId}`);
            return;
        }

        // 1. Remove FUTURE events for this pattern (not past/executing)
        this._removeFutureEvents(patternId, audioTime);

        // 2. Compute what SHOULD be in window
        const notesInWindow = this._computeNotesInWindow(
            pattern,
            windowStartTick,
            windowEndTick
        );

        if (this._isVerbose()) {
            console.log(`🎵 [ContinuousScheduler] Computed ${notesInWindow.length} notes in window [${windowStartTick.toFixed(1)}, ${windowEndTick.toFixed(1)}]`);
        }

        // 3. Schedule missing notes
        notesInWindow.forEach(noteData => {
            const eventId = this._generateEventId(noteData);
            if (!this.scheduledEvents.has(eventId)) {
                this._scheduleNote(noteData);
            }
        });
    }

    /**
     * Fill schedule window incrementally
     * Schedule any notes between lastScheduledTick and windowEndTick
     */
    _fillScheduleWindow(windowStartTick, windowEndTick) {
        // Capture initial-window flag BEFORE mutating lastScheduledTick so mid-clip audio seek works!
        const isInitialWindow = this.lastScheduledTick < 0;

        // If this is first tick or position jumped
        if (isInitialWindow) {
            this.lastScheduledTick = windowStartTick;
        }

        // Calculate fill range (NO clipping at loopEndTick — allows seamless lookahead across loop boundary!)
        // A timer can wake just beyond the previous half-open window. Recover only
        // the most recent two timer periods, never a backlog after a suspended tab.
        let fillStart = Math.max(windowStartTick, this.lastScheduledTick);
        if (this.lastScheduledTick < windowStartTick && this.transport.getExactCurrentTick) {
            const recent = this._getContinuousCurrentTick(this.audioContext.currentTime - 2 * this.tickInterval / 1000);
            fillStart = Math.max(this.lastScheduledTick, recent);
        }
        const fillEnd = windowEndTick;

        // If nothing to fill, return
        if (fillEnd <= fillStart) return;

        // Song mode: schedule arrangement pattern clips and audio clips
        if (this._getPlaybackMode() === 'song') {
            this._fillSongScheduleWindow(fillStart, fillEnd, isInitialWindow);
            return;
        }

        const activePatternId = this._getActivePatternId();
        const pattern = this._heard(this.patternStore.patterns?.[activePatternId]);

        if (!pattern || !pattern.data) {
            return;
        }

        // Compute notes in fill range
        const notesToFill = this._computeNotesInWindow(pattern, fillStart, fillEnd);

        // Schedule missing notes
        let scheduledCount = 0;
        notesToFill.forEach(noteData => {
            const eventId = this._generateEventId(noteData);
            if (!this.scheduledEvents.has(eventId)) {
                this._scheduleNote(noteData);
                scheduledCount++;
            }
        });

        if (scheduledCount > 0 && this._isVerbose()) {
            console.log(`➕ [ContinuousScheduler] Filled window: scheduled ${scheduledCount} notes in [${fillStart.toFixed(1)}, ${fillEnd.toFixed(1)}]`);
        }
    }

    /**
     * Compute notes that should be in tick window (state-driven)
     * This is the PURE FUNCTION - reads pattern state, computes expected notes
     *
     * Loop-aware: handles loop boundaries seamlessly across epochs
     */
    _computeNotesInWindow(pattern, startTick, endTick) {
        const notes = [];
        const loopEnabled = this.transport.loop ?? true;
        const loopStartTick = this.transport.loopStartTick ?? 0;
        const loopEndTick = this.transport.loopEndTick ?? (64 * this.transport.ticksPerStep);
        const loopLength = loopEndTick - loopStartTick;

        if (!pattern.data) return notes;
        // Rows with a length of their own go on over the end of the pattern, unless a part of it is looped by hand
        const { period } = pattern, goesOn = loopEnabled && period && loopStartTick === 0 && Math.abs(loopLength - period * this.transport.ticksPerStep) < 1e-6;
        const loopAfter = goesOn ? patternSteps(pattern) * this.transport.ticksPerStep : loopLength;

        if (this._isVerbose() && this.stats.tickCount % 100 === 0) {
            const instrumentCount = Object.keys(pattern.data).length;
            const totalNotes = Object.values(pattern.data).reduce((sum, n) =>
                sum + (Array.isArray(n) ? n.length : 0), 0
            );
            console.log(`🔍 [ContinuousScheduler] Pattern data:`, {
                patternId: pattern.id,
                instruments: instrumentCount,
                totalNotes,
                window: `[${startTick.toFixed(1)}, ${endTick.toFixed(1)}]`,
                loopEnabled,
                loopRange: `[${loopStartTick}, ${loopEndTick}]`
            });
        }

        // Iterate through instruments
        Object.entries(pattern.data).forEach(([instrumentId, instrumentNotes]) => {
            if (!instrumentNotes || !Array.isArray(instrumentNotes)) {
                return;
            }

            // Iterate through notes
            instrumentNotes.forEach(note => {
                if (!note || note.isMuted) return;

                // Get note step position (time = step position)
                const noteStep = note.startTime ?? note.time ?? note.step ?? 0;
                const noteStepTick = noteStep * this.transport.ticksPerStep;
                if (period && !goesOn && noteStep >= period) return;

                // Compute all occurrences of this note in continuous tick window
                const occurrences = loopEnabled
                    ? this._computeNoteOccurrencesLooping(noteStepTick, startTick, endTick, loopStartTick, loopAfter)
                    : this._computeNoteOccurrencesLinear(noteStepTick, startTick, endTick);

                // Convert each occurrence to sample-accurate AudioContext time (zero rAF jitter!)
                occurrences.forEach(occurrenceTick => {
                    const absoluteTime = this._continuousTickToAudioTime(occurrenceTick);

                    notes.push({
                        tick: occurrenceTick,
                        time: absoluteTime,
                        instrumentId,
                        patternId: pattern.id,
                        pitch: note.pitch,
                        velocity: note.velocity ?? 100,
                        duration: noteSteps(note),
                        noteId: note.id,
                        note,
                        lane: { patternId: pattern.id, step: note.written ?? noteStep }
                    });
                });
            });
        });

        return notes;
    }

    /**
     * Schedule arrangement pattern & audio clips in Song mode for [fillStart, fillEnd)
     */
    _fillSongScheduleWindow(fillStart, fillEnd, isInitialWindow = false) {
        const arrangementState = this._getArrangementState();
        if (!arrangementState) return;

        const clips = arrangementState.arrangementClips || EMPTY;
        const tracks = arrangementState.arrangementTracks || EMPTY;
        const patterns = arrangementState.patterns || this.patternStore.patterns || {};
        if (clips.length === 0) return;

        const ticksPerStep = this.transport.ticksPerStep || 24;
        const ticksPerBeat = ticksPerStep * 4;

        const plan = this._audibleClips(clips, tracks);
        if (plan.index?.ticksPerBeat !== ticksPerBeat) {
            plan.index = new SongClipIndex(plan.heard, ticksPerBeat);
        }

        const loopEnabled = this.transport.loop ?? true;
        const loopStartTick = this.transport.loopStartTick ?? 0;
        const loopEndTick = this.transport.loopEndTick ?? (256 * ticksPerStep);
        const loopLength = Math.max(ticksPerStep, loopEndTick - loopStartTick);

        const candidates = plan.index.overlapping(fillStart, fillEnd, loopStartTick, loopEnabled ? loopLength : 0);
        for (const { clip, start: clipStartTick, duration: clipDurationTicks, end: clipEndTick } of candidates) {
            if (clip.type === 'pattern' || (!clip.type && clip.patternId)) {
                const pattern = this._heard(patterns[clip.patternId]);
                if (!pattern?.data) continue;

                const patternLenSteps = patternSteps(pattern);
                const patternLenTicks = patternLenSteps * ticksPerStep;
                // patternOffset is stored in 16th-note steps (splitArrangementClip: Math.floor(splitPoint * 4))
                const clipOffsetTicks = (clip.patternOffset || clip.offset || 0) * ticksPerStep;

                Object.entries(pattern.data).forEach(([instrumentId, instrumentNotes]) => {
                    if (!Array.isArray(instrumentNotes)) return;
                    instrumentNotes.forEach(note => {
                        if (!note || note.isMuted) return;
                        const noteStep = note.startTime ?? note.time ?? note.step ?? 0;
                        const noteStepTick = noteStep * ticksPerStep;

                        for (const localTick of noteStarts(noteStepTick, patternLenTicks, clipOffsetTicks, clipDurationTicks)) {

                            const songTick = clipStartTick + localTick;
                            if (songTick >= clipEndTick) continue;

                            const occurrences = loopEnabled
                                ? this._computeNoteOccurrencesLooping(songTick, fillStart, fillEnd, loopStartTick, loopLength)
                                : this._computeNoteOccurrencesLinear(songTick, fillStart, fillEnd);

                            occurrences.forEach(occurrenceTick => {
                                const absoluteTime = this._continuousTickToAudioTime(occurrenceTick);
                                const remaining = (clipEndTick - songTick) / ticksPerStep;
                                const noteData = {
                                    tick: occurrenceTick,
                                    time: absoluteTime,
                                    instrumentId,
                                    patternId: `clip_${clip.id}_${pattern.id}`,
                                    pitch: note.pitch,
                                    velocity: note.velocity ?? 100,
                                    duration: clippedSteps(note, remaining),
                                    noteId: `${clip.id}_${note.id}`,
                                    note,
                                    lane: { patternId: clip.patternId, step: note.written ?? noteStep }
                                };
                                const eventId = this._generateEventId(noteData);
                                if (!this.scheduledEvents.has(eventId)) {
                                    this._scheduleNote(noteData);
                                }
                            });
                        }
                    });
                });
            } else if (clip.type === 'audio') {
                const first = loopEnabled ? Math.max(clipStartTick, loopStartTick) : clipStartTick;
                if (first >= clipEndTick) continue;
                const occurrences = loopEnabled
                    ? this._computeNoteOccurrencesLooping(first, fillStart, fillEnd, loopStartTick, loopLength)
                    : this._computeNoteOccurrencesLinear(first, fillStart, fillEnd);

                // Also handle playback starting/seeking inside an audio clip
                const localStart = loopEnabled && loopLength > 0
                    ? loopStartTick + ((((fillStart - loopStartTick) % loopLength) + loopLength) % loopLength)
                    : fillStart;
                const enter = this._playingClips ? !this._playingClips.has(clip.id) : isInitialWindow;
                const startedMidClip = enter && localStart > first && localStart < clipEndTick;
                const triggerTicks = startedMidClip ? [fillStart, ...occurrences] : occurrences;

                for (const triggerTick of triggerTicks) {
                    const eventId = `audio_${clip.id}_${triggerTick.toFixed(1)}`;
                    if (this.scheduledEvents.has(eventId)) continue;

                    const localTrigger = loopEnabled && loopLength > 0
                        ? loopStartTick + ((((triggerTick - loopStartTick) % loopLength) + loopLength) % loopLength)
                        : triggerTick;
                    const effectiveEndTick = (loopEnabled && loopEndTick > localTrigger)
                        ? Math.min(clipEndTick, loopEndTick)
                        : clipEndTick;
                    const event = {
                        id: eventId, patternId: '__song__', clip, tick: triggerTick,
                        elapsed: Math.max(0, (localTrigger - clipStartTick) / ticksPerBeat),
                        remaining: (effectiveEndTick - localTrigger) / ticksPerBeat
                    };
                    const time = this._clipTime(clip, this._continuousTickToAudioTime(triggerTick));
                    if (this._startClip(event, time)) this.scheduledEvents.set(eventId, event);
                }
            }
        }
    }

    _instruments() {
        return (typeof window !== 'undefined' && window.__stores?.useInstrumentsStore?.getState().instruments) || EMPTY;
    }

    /** A pattern with its swing: what is played, not what is written. */
    _heard(pattern) {
        return heardPattern(pattern, this._instruments());
    }

    /**
     * Swing that is turned while the music plays moves notes that are already queued. It can come from a dial, the
     * pattern menu, an undo or another person in the session, so it is noticed here instead of being announced.
     */
    _noticeSwing(mode, audioTime) {
        const song = mode === 'song', id = song ? '__song__' : this._getActivePatternId();
        const patterns = (song && this._getArrangementState()?.patterns) || this.patternStore.patterns;
        const instruments = this._instruments(), last = this._swing;
        if (last?.id === id && last.patterns === patterns && last.instruments === instruments) return;
        const word = swingWord(song ? Object.values(patterns || {}) : [patterns?.[id]], instruments);
        this._swing = { id, patterns, instruments, word };
        if (last?.id !== id || last.word === word) return;
        this.dirtyPatterns.add(id);
        this._swungUntil = audioTime + 0.5; // as long as played notes are remembered
    }

    /** What plays within the next step stays as it was queued: its new place may already be behind us. */
    _handsOff(audioTime) {
        return audioTime < this._swungUntil ? Math.max(this.safetyWindow, 15 / (this.transport.bpm || 120)) : this.safetyWindow;
    }

    /** A note that was just heard, or is about to be, is not played again because its swing moved it. */
    _alreadyHeard({ noteId, instrumentId, patternId, tick, lane }) {
        if (noteId == null || !(this.audioContext.currentTime < this._swungUntil)) return false;
        const reach = (this.transport.ticksPerStep || 24) + 1e-6;
        for (const event of this.scheduledEvents.values()) {
            if (event.noteId === noteId && event.instrumentId === instrumentId && event.patternId === patternId &&
                event.lane?.step === lane.step && Math.abs(event.tick - tick) <= reach) return true;
        }
        return false;
    }

    // The arrangement store replaces arrays on edit. Reuse the same solo/mute
    // decision for notes, audio, latency compensation and instrument automation.
    _audibleClips(clips, tracks) {
        if (this._clipPlan?.clips !== clips || this._clipPlan.tracks !== tracks) {
            const silent = silentTracks(tracks);
            const heard = clips.filter(clip => clip && !clip.muted && !silent.has(clip.trackId))
                .flatMap(clip => playedParts(clip, { tracks, has: id => this.audioEngine.mixerInserts?.has(id), loaded: id => audioAssetManager.getAsset(id)?.buffer }));
            this._clipPlan = { clips, tracks, heard };
        }
        return this._clipPlan;
    }

    /** Where each instrument plays which pattern: the clips that can be heard, or the open pattern. */
    _automationPlan() {
        const song = this._getPlaybackMode() === 'song' ? this._getArrangementState() : null;
        if (!song) {
            const id = this._getActivePatternId();
            const pattern = this.patternStore.patterns?.[id];
            if (!this._plan || this._plan.pattern !== pattern) this._plan = { pattern, map: patternPlan(id, pattern) };
            return this._plan.map;
        }
        const { arrangementClips: clips = EMPTY, arrangementTracks: tracks = EMPTY, patterns = this.patternStore.patterns } = song;
        if (this._plan?.clips !== clips || this._plan.tracks !== tracks || this._plan.patterns !== patterns || this._plan.automation !== song.automation) {
            const { heard } = this._audibleClips(clips, tracks);
            this._plan = { clips, tracks, patterns, heard, automation: song.automation, map: songPlan(heard, patterns) };
        }
        return this._plan.map;
    }

    /** What the automation clips move; a pattern that plays alone has none. */
    _songPlan() {
        this._automationPlan();
        const { clips, tracks } = this._plan;
        if (!clips) return NO_LANES;
        if (this._lanes?.clips !== clips || this._lanes.tracks !== tracks) this._lanes = { clips, tracks, plan: automationPlan(clips, tracks) };
        return this._lanes.plan;
    }

    _tempoMap() {
        const plan = this._songPlan();
        const { bpm } = this.transport;
        const clips = plan.get(TEMPO_TARGET_ID)?.clips || EMPTY;
        const last = this._tempo;
        // Another clip that is moved is nothing to the tempo
        const same = last?.bpm === bpm && last.clips.length === clips.length && clips.every((clip, i) => clip === last.clips[i]);
        if (!same) this._tempo = { clips, bpm, map: tempoMapOf(plan, bpm) };
        return this._tempo.map;
    }

    _getPlaybackMode() {
        return this.playbackService?.playbackMode ||
               this.audioEngine?.playbackFacade?.getPlaybackMode?.() ||
               'pattern';
    }

    _getArrangementState() {
        if (typeof window !== 'undefined' && window.__stores?.useArrangementStore) {
            return window.__stores.useArrangementStore.getState();
        }
        return null;
    }

    /**
     * Compute note occurrences with looping
     */
    _computeNoteOccurrencesLooping(noteStepTick, startTick, endTick, loopStartTick, loopLength) {
        const occurrences = [];
        const loopEndTick = loopStartTick + loopLength;

        // Ignore notes outside the active loop region so they don't phantom-play inside custom loops
        if (noteStepTick < loopStartTick || noteStepTick >= loopEndTick) {
            return occurrences;
        }

        // Find first loop iteration that could contain our note
        const firstLoopIteration = Math.floor((startTick - loopStartTick) / loopLength);
        const lastLoopIteration = Math.ceil((endTick - loopStartTick) / loopLength);

        // Check each loop iteration
        for (let iteration = firstLoopIteration; iteration <= lastLoopIteration; iteration++) {
            const candidateTick = loopStartTick + (iteration * loopLength) + (noteStepTick - loopStartTick);

            if (candidateTick >= startTick && candidateTick < endTick) {
                occurrences.push(candidateTick);
            }
        }

        return occurrences;
    }

    /**
     * Compute note occurrences without looping (linear playback)
     */
    _computeNoteOccurrencesLinear(noteStepTick, startTick, endTick) {
        if (noteStepTick >= startTick && noteStepTick < endTick) {
            return [noteStepTick];
        }
        return [];
    }

    /**
     * Garbage collect events that are in the past
     * Keep executed events for a short time (audit trail)
     */
    _garbageCollectPastEvents(audioTime) {
        const gcThreshold = audioTime - 0.500; // Keep 500ms history, prevent unbounded Map growth
        let gcCount = 0;

        this.scheduledEvents.forEach((event, eventId) => {
            if (event.time < gcThreshold) {
                this.scheduledEvents.delete(eventId);
                gcCount++;
            }
        });

        if (gcCount > 0) {
            this.stats.eventsGCd += gcCount;
        }
    }

    // Cancel by occurrence, never by pitch or pattern note ID shared by another loop.
    _removeFutureEvents(patternId, audioTime) {
        for (const [key, event] of this.scheduledEvents) {
            if (patternId !== null && event.patternId !== patternId) continue;
            if (event.time <= audioTime + (event.source ? 0 : this._handsOff(audioTime))) continue;
            if (event.source) event.source.stop();
            else if (!this.schedulerService.cancelPending(event.schedulerEventId)) continue;
            this.scheduledEvents.delete(key);
        }
    }

    /**
     * Schedule a single note (low-level)
     */
    _scheduleNote(noteData) {
        if (this._alreadyHeard(noteData)) return;
        const eventId = this._generateEventId(noteData);

        // Clamp to >= audioContext.currentTime so notes on an exact seek boundary trigger immediately
        const safeTime = this._noteTime(noteData.instrumentId, noteData.time, noteData.pitch);

        // Create scheduled event record
        const scheduledEvent = {
            id: eventId,
            patternId: noteData.patternId,
            instrumentId: noteData.instrumentId,
            time: safeTime,
            tick: noteData.tick,
            pitch: noteData.pitch,
            velocity: noteData.velocity,
            duration: noteData.duration,
            noteId: noteData.noteId,
            note: noteData.note,
            lane: noteData.lane,
            executed: false,
            cancelled: false,
            scheduledAt: performance.now()
        };

        this.scheduledEvents.set(eventId, scheduledEvent);
        this.stats.eventsScheduled++;

        // Delegate to audio engine for actual Web Audio scheduling
        this._scheduleAudioEvent(scheduledEvent);
    }

    /**
     * Schedule audio event via engine
     * Delegates to existing SchedulerService for actual Web Audio scheduling
     */
    _scheduleAudioEvent(event) {
        // ✅ SINGLE SOURCE OF TRUTH: Use directly injected schedulerService
        // No more audioEngine.schedulerService lookup - guaranteed same instance
        if (!this.schedulerService || typeof this.schedulerService.scheduleNote !== 'function') {
            console.error(`❌ [ContinuousScheduler] SchedulerService not available or invalid!`, {
                hasSchedulerService: !!this.schedulerService,
                hasScheduleNote: typeof this.schedulerService?.scheduleNote === 'function'
            });
            return;
        }

        // Calculate note duration in seconds
        const noteDurationSteps = event.duration;
        const { ppq, ticksPerStep, tempoMap } = this.transport;
        const beat = this._songTick(event.tick) / ppq;
        const beats = ticksPerStep / ppq;
        const secondsPerStep = beats * (60 / (tempoMap?.moves ? tempoMap.bpmAt(beat) : this.transport.bpm));
        const { params, duration: noteDurationSeconds, releaseVelocity } = noteExpression(event.note, {
            secondsPerStep,
            duration: tempoMap?.moves ? this._seconds(beat, beat + noteDurationSteps * beats) : noteDurationSteps * secondsPerStep,
            aftertouch: pressureAt(event.lane.patternId, event.instrumentId, event.lane.step)
        });

        // Create note object for SchedulerService
        const note = {
            id: event.noteId,
            pitch: event.pitch,
            velocity: event.velocity,
            params,
            releaseVelocity
        };

        if (this._isVerbose() && this.stats.eventsScheduled < 3) {
            console.log(`🎵 [ContinuousScheduler] Scheduling note #${this.stats.eventsScheduled + 1}:`, {
                instrumentId: event.instrumentId,
                note,
                time: event.time.toFixed(3),
                duration: noteDurationSeconds.toFixed(3),
                audioContextTime: this.audioContext.currentTime.toFixed(3)
            });
        }

        try {
            const beforeSize = this.schedulerService.scheduledEvents?.size || 0;

            // Delegate to SchedulerService (which handles instrument access correctly)
            // Store returned NOTE_ON event ID so _removeFutureEvents can verify executed state
            const schedulerEventId = this.schedulerService.scheduleNote(
                event.instrumentId,
                note,
                event.time,
                noteDurationSeconds
            );
            event.schedulerEventId = schedulerEventId;

            const afterSize = this.schedulerService.scheduledEvents?.size || 0;

            if (this._isVerbose() && this.stats.eventsScheduled < 3) {
                console.log(`🔍 [ContinuousScheduler] scheduleNote() called:`, {
                    beforeMapSize: beforeSize,
                    afterMapSize: afterSize,
                    diff: afterSize - beforeSize,
                    hasScheduledEventsMap: !!this.schedulerService.scheduledEvents
                });
            }

            // ✅ FIX: Don't mark as executed here!
            // SchedulerService manages its own event lifecycle and will mark events as executed
            // when they're actually triggered. We just track that we scheduled it.
            this.stats.eventsScheduled++;
        } catch (error) {
            console.error(`❌ [ContinuousScheduler] Failed to schedule note:`, error);
        }
    }

    // =================== HELPER METHODS ===================

    /**
     * Detect position jump (loop restart, seek)
     *
     * ✅ IMPROVED: Loop-aware detection
     * - Standard backward jump: currentTick << lastScheduledTick
     * - Loop restart: currentTick near 0, lastScheduledTick near loopEnd
     * - Transport timing error: currentTick beyond loopEnd (e.g. tick 420)
     */
    _detectPositionJump(currentWindowStartTick, lookaheadTicks = 100) {
        if (this.lastScheduledTick < 0) return false;

        const hasContinuousEpoch = typeof this.transport?.tickToAudioTime === 'function';

        // 1. Legacy loop wraparound detection (ONLY for mock/legacy transports without monotonic loopEpoch)
        if (!hasContinuousEpoch && this.transport.loop) {
            const loopEndTick = this.transport.loopEndTick;
            const loopStartTick = this.transport.loopStartTick || 0;
            const loopMargin = 50;

            const nearLoopStart = currentWindowStartTick >= loopStartTick &&
                                  currentWindowStartTick < loopStartTick + loopMargin;
            const nearOrPastLoopEnd = this.lastScheduledTick >= loopEndTick - loopMargin;

            if (nearLoopStart && nearOrPastLoopEnd) {
                return 'loop';
            }

            const lagThreshold = 20;
            const beyondLoopEnd = currentWindowStartTick > loopEndTick + lagThreshold;
            if (beyondLoopEnd && nearOrPastLoopEnd) {
                return 'loop';
            }
        }

        // 2. Backward jump (manual seek backwards)
        const backwardThreshold = Math.max(lookaheadTicks + 24, 100);
        if (currentWindowStartTick < this.lastScheduledTick - backwardThreshold) {
            return 'seek';
        }

        // 3. Forward jump (manual seek forwards)
        const forwardThreshold = Math.max(lookaheadTicks * 2, 100);
        if (currentWindowStartTick > this.lastScheduledTick + forwardThreshold) {
            return 'seek';
        }

        return false;
    }

    /**
     * Get active pattern ID from store
     */
    _getActivePatternId() {
        // Try multiple paths for compatibility
        return this.patternStore?.activePatternId ||
               this.patternStore?.getState?.()?.activePatternId ||
               null;
    }

    /**
     * Generate unique event ID
     */
    _generateEventId(noteData) {
        return `${noteData.patternId}_${noteData.instrumentId}_${noteData.tick.toFixed(1)}_${noteData.pitch}`;
    }

    /**
     * Start ticker loop
     */
    _startTicker() {
        const tick = () => {
            if (!this.isRunning) return;

            this.tick();

            // Schedule next tick
            this.tickerHandle = setTimeout(tick, this.tickInterval);
        };

        // Start first tick
        tick();
    }

    /**
     * Get stats (for monitoring)
     */
    getStats() {
        return {
            ...this.stats,
            eventsExecuted: this.schedulerService?.stats?.eventsExecuted ?? 0,
            isRunning: this.isRunning,
            scheduledEventCount: this.scheduledEvents.size,
            dirtyPatternCount: this.dirtyPatterns.size
        };
    }
}
