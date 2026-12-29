// client/src/lib/core/services/PlaybackServiceAdapter.js
// Adapter to integrate ContinuousScheduler with existing PlaybackService
// Minimal changes to existing code, acts as bridge

import { ContinuousScheduler } from '../scheduling/ContinuousScheduler.js';
import EventBus from '../EventBus.js';

/**
 * PlaybackServiceAdapter
 *
 * Integrates ContinuousScheduler into PlaybackService with minimal code changes
 *
 * Migration strategy:
 * 1. Constructor: Initialize ContinuousScheduler
 * 2. play(): Start ContinuousScheduler
 * 3. stop(): Stop ContinuousScheduler
 * 4. Note handlers: Call markDirty() instead of reschedule
 * 5. Loop restart: Simplified (no reschedule needed)
 */
export class PlaybackServiceAdapter {
    /**
     * Initialize adapter
     * @param {Object} playbackService - Existing PlaybackService instance
     */
    constructor(playbackService) {
        this.playbackService = playbackService;
        this.engine = playbackService.engine;

        // ===== INITIALIZE CONTINUOUS SCHEDULER =====
        // ✅ FIX: Pass schedulerService directly to ensure single source of truth
        const schedulerService = this.playbackService.schedulerService;

        this.continuousScheduler = new ContinuousScheduler(
            this.engine.transport,
            this._getPatternStore(), // Pattern store wrapper
            this.engine.audioContext,
            this.engine,
            schedulerService  // Pass schedulerService directly
        );
        this.continuousScheduler.playbackService = this.playbackService;

        // ===== FEATURE FLAG: Enable/disable new scheduler =====
        // ✅ ENABLED: Store access fixed via window.__stores
        this.useContinuousScheduler = true; // Set to false to fallback to old behavior

        console.log('🔌 [PlaybackServiceAdapter] Initialized', {
            useContinuousScheduler: this.useContinuousScheduler
        });

        // Bind to store changes for dirty flagging
        this._bindStoreEvents();
    }

    // =================== PATTERN STORE WRAPPER ===================

    /**
     * Get pattern store wrapper
     * Wraps Zustand store for compatibility with ContinuousScheduler
     * Defers to actual implementation which uses async import
     */
    _getPatternStore() {
        const self = this;

        return {
            get activePatternId() {
                // Defer to PlaybackService which has async access to store
                // ContinuousScheduler will call this during tick, after boot
                return self._getActivePatternIdSync();
            },
            get patterns() {
                return self._getPatternsSync();
            }
        };
    }

    /**
     * Get active pattern ID synchronously
     * Returns null during boot, actual value after boot complete
     */
    _getActivePatternIdSync() {
        try {
            // Read from global store (exposed by useArrangementStore.js)
            if (typeof window !== 'undefined' && window.__stores?.useArrangementStore) {
                return window.__stores.useArrangementStore.getState().activePatternId;
            }

            // Fallback: Try to get from PlaybackService state
            return this.playbackService?.activePatternId || null;
        } catch (e) {
            console.warn('[PlaybackServiceAdapter] Failed to get active pattern ID:', e);
            return null;
        }
    }

    /**
     * Get patterns synchronously
     * Returns empty object during boot, actual patterns after boot
     */
    _getPatternsSync() {
        try {
            // Read from global store (exposed by useArrangementStore.js)
            if (typeof window !== 'undefined' && window.__stores?.useArrangementStore) {
                return window.__stores.useArrangementStore.getState().patterns || {};
            }

            return {};
        } catch (e) {
            console.warn('[PlaybackServiceAdapter] Failed to get patterns:', e);
            return {};
        }
    }

    // =================== PLAYBACK LIFECYCLE HOOKS ===================

    /**
     * Hook: Called when playback starts
     * Starts ContinuousScheduler
     */
    onPlayStart() {
        if (!this.useContinuousScheduler) return;

        console.log('▶️ [PlaybackServiceAdapter] Starting ContinuousScheduler');

        this.continuousScheduler.start();
    }

    /**
     * Hook: Called when playback stops
     * Stops ContinuousScheduler
     */
    onPlayStop() {
        if (!this.useContinuousScheduler) return;

        console.log('⏹️ [PlaybackServiceAdapter] Stopping ContinuousScheduler');
        this.continuousScheduler.stop();
        this.continuousScheduler.clearAll();
    }

    /**
     * Hook: Called when playback pauses
     */
    onPlayPause() {
        if (!this.useContinuousScheduler) return;

        console.log('⏸️ [PlaybackServiceAdapter] Pausing ContinuousScheduler');
        this.continuousScheduler.stop();
        // Clear local scheduled event cache so Resume cleanly reschedules notes in the first 150ms window
        this.continuousScheduler.clearAll();
    }

    /**
     * Hook: Called when playback resumes from pause
     */
    onPlayResume() {
        if (!this.useContinuousScheduler) return;

        console.log('▶️ [PlaybackServiceAdapter] Resuming ContinuousScheduler');
        this.continuousScheduler.clearAll();
        this.continuousScheduler.start();
    }

    /**
     * Hook: Called on manual seek / jumpToStep
     */
    onSeek(step, reason = 'seek') {
        if (!this.useContinuousScheduler) return;
        this.continuousScheduler.handleSeek(step, reason);
    }

    /**
     * Hook: Called when BPM changes during playback
     */
    onBpmChange() {
        if (!this.useContinuousScheduler) return;
        this.continuousScheduler.tick();
    }

    /**
     * Hook: Called when playback mode switches (pattern <-> song)
     */
    onModeChange() {
        if (!this.useContinuousScheduler) return;
        this.continuousScheduler.clearAll();
    }

    // =================== NOTE CHANGE HANDLERS ===================

    /**
     * Hook: Called when notes are added
     * Marks pattern as dirty instead of immediate reschedule
     */
    onNotesAdded(patternId, notes) {
        if (!this.useContinuousScheduler) return;

        console.log(`➕ [PlaybackServiceAdapter] Notes added to ${patternId}: ${notes.length} notes`);
        this.continuousScheduler.markDirty(patternId);
    }

    /**
     * Hook: Called when notes are removed
     */
    onNotesRemoved(patternId, noteIds) {
        if (!this.useContinuousScheduler) return;

        console.log(`➖ [PlaybackServiceAdapter] Notes removed from ${patternId}: ${noteIds.length} notes`);
        this.continuousScheduler.markDirty(patternId);
    }

    /**
     * Hook: Called when notes are modified
     */
    onNotesModified(patternId, notes) {
        if (!this.useContinuousScheduler) return;

        console.log(`✏️ [PlaybackServiceAdapter] Notes modified in ${patternId}: ${notes.length} notes`);
        this.continuousScheduler.markDirty(patternId);
    }

    /**
     * Hook: Called when pattern structure changes
     */
    onPatternChange(patternId) {
        if (!this.useContinuousScheduler) return;
        // Switching active pattern in Song mode must not dirty/reset the Song timeline
        if (this.playbackService?.playbackMode === 'song') return;

        console.log(`🔄 [PlaybackServiceAdapter] Pattern changed: ${patternId}`);
        this.continuousScheduler.markDirty(patternId);
    }

    // =================== LOOP RESTART HANDLER ===================

    /**
     * Hook: Called on loop restart
     * With ContinuousScheduler, loop restart is NATURAL - no special handling needed!
     * Scheduler detects position jump automatically and adapts
     */
    onLoopRestart() {
        if (!this.useContinuousScheduler) return;
        // ContinuousScheduler schedules seamlessly across loop boundaries via monotonic tick epoch
    }

    // =================== STORE EVENT BINDING ===================

    /**
     * Bind to Zustand store changes for dirty flagging
     */
    _bindStoreEvents() {
        // Both the editor and the command system publish changes.
        const added = data => this.onNotesAdded(data.patternId, data.notes || [data.note]);
        const removed = data => this.onNotesRemoved(data.patternId, data.noteIds || [data.noteId]);
        const modified = data => this.onNotesModified(data.patternId, data.notes || [data.note]);
        this._handlers = {
            'pattern:notes-added': added,
            NOTE_ADDED: added,
            NOTES_ADDED: added,
            'pattern:notes-removed': removed,
            NOTE_REMOVED: removed,
            'pattern:notes-modified': modified,
            NOTE_MODIFIED: modified,
            'pattern:changed': data => this.onPatternChange(data.patternId),
            'arrangement:changed': () => this.continuousScheduler.markDirty('__song__')
        };
        for (const [event, handler] of Object.entries(this._handlers)) {
            EventBus.on(event, handler);
        }
    }

    dispose() {
        for (const [event, handler] of Object.entries(this._handlers)) {
            EventBus.off(event, handler);
        }
        this._handlers = {};
        this.continuousScheduler.stop();
        this.continuousScheduler.clearAll();
    }

    // =================== STATS ===================

    /**
     * Get scheduler stats for monitoring
     */
    getStats() {
        if (!this.useContinuousScheduler) {
            return { enabled: false };
        }

        return {
            enabled: true,
            ...this.continuousScheduler.getStats()
        };
    }
}
