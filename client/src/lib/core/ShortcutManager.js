import { usePlaybackStore } from '@/store/usePlaybackStore';

/**
 * ShortcutManager.js - Centralized Keyboard Handlers for the DAW
 * 
 * Implements a priority-based event loop:
 * 1. SYSTEM (Modals, Overlays)
 * 2. MUSICAL_TYPING (Intercepts piano keys regardless of focus)
 * 3. CONTEXTUAL (Piano Roll, Arrangement, Mixer - based on focus/visibility)
 * 4. GLOBAL (Transport, Save, Export)
 */

export const SHORTCUT_PRIORITY = {
    SYSTEM: 100,
    MUSICAL_TYPING: 80,
    CONTEXTUAL: 50,
    GLOBAL: 10
};

const TURNS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];
const NO_TEXT = ['range', 'checkbox', 'radio', 'button', 'color'];
const isWriting = (target) => target instanceof Element
    && target.matches('input, textarea, [contenteditable="true"]')
    && !(target.matches('input') && NO_TEXT.includes(target.type));

class ShortcutManager {
    constructor() {
        this.contexts = new Map(); // id -> { priority, handler, meta }
        this.isRecording = false; // Initial state, will be updated by store subscription
        this.keyboardPianoMode = false;
        this._initialized = false;
        this._storeSubscribed = false;
    }

    /**
     * Initialize global listeners
     */
    init() {
        if (this._initialized) return;

        // Subscribe lazily on init to avoid circular module-init crashes with usePlaybackStore
        if (!this._storeSubscribed && usePlaybackStore?.subscribe) {
            const initial = usePlaybackStore.getState?.();
            if (initial) {
                this.isRecording = !!initial.isRecording;
                this.keyboardPianoMode = !!initial.keyboardPianoMode;
            }
            usePlaybackStore.subscribe((state) => {
                this.isRecording = state.isRecording;
                this.keyboardPianoMode = state.keyboardPianoMode;
            });
            this._storeSubscribed = true;
        }

        window.addEventListener('keydown', this.handleKeyDown.bind(this), { capture: true });
        window.addEventListener('keyup', this.handleKeyUp.bind(this), { capture: true });

        this._initialized = true;
        console.log('🎹 ShortcutManager initialized');
    }

    /**
     * Register a context (e.g., 'PianoRoll', 'Mixer')
     * @param {string} id Unique identifier
     * @param {number} priority Priority level
     * @param {Object} handlers { onKeyDown, onKeyUp }
     */
    registerContext(id, priority, handlers) {
        this.contexts.set(id, { priority, ...handlers });
    }

    /**
     * Unregister a context
     */
    unregisterContext(id) {
        this.contexts.delete(id);
    }


    /** Highest priority first. A slider keeps its arrow keys, but notes can still be typed after touching it. */
    _contextsFor(target) {
        const contexts = Array.from(this.contexts.values()).sort((a, b) => b.priority - a.priority);
        return target instanceof Element && target.matches('input, textarea, [contenteditable="true"]')
            ? contexts.filter((ctx) => ctx.priority === SHORTCUT_PRIORITY.MUSICAL_TYPING)
            : contexts;
    }

    /**
     * Core Event Loop
     */
    handleKeyDown(e) {
        if (e.target?.closest?.('[data-session-chat]')) return;
        if (document.querySelector('[data-session-workspace][inert]')) return;
        if (e.target?.closest?.('[data-session-ui]') && [' ', 'Enter'].includes(e.key)) return;
        // A keyboard-focused transport button owns Space. Pointer clicks release focus.
        if (e.key === ' ' && e.target?.closest?.('[data-transport] button')) return;
        // A question is on screen: Space or Delete answers that, it must not reach the song behind it
        if (document.querySelector('[role="alertdialog"]')) return;

        // 1. Always ignore if typing in input
        if (isWriting(e.target)) {
            // A key still down from a note goes on repeating in the box that was clicked meanwhile
            if (e.repeat && this._contextsFor(e.target).some((ctx) => ctx.holds?.(e.code))) {
                e.preventDefault();
                e.stopPropagation();
            }
            return;
        }

        // Sort context by priority (highest first)
        // A fader that has the focus is turned by the arrows: the mixer or song around it does not walk on with them.
        // A plugin window is asked all the same, its controls may be turned there
        const own = TURNS.includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && e.target?.closest?.('[role="slider"], [data-own-arrows]');
        const sortedContexts = this._contextsFor(e.target).filter((ctx) => !own || ctx.priority >= SHORTCUT_PRIORITY.MUSICAL_TYPING);

        for (const ctx of sortedContexts) {
            if (ctx.onKeyDown) {
                const handled = ctx.onKeyDown(e);
                if (handled) {
                    e.stopPropagation();
                    // e.preventDefault(); // Individual handlers should call preventDefault if needed
                    return;
                }
            }
        }
    }

    handleKeyUp(e) {
        const following = document.querySelector('[data-session-workspace][inert]') || e.target?.closest?.('[data-session-chat]');
        // Also while text is written: the key may belong to a note that started before
        const sortedContexts = this._contextsFor(e.target);

        for (const ctx of sortedContexts) {
            // A note held across a control handoff must still receive its release.
            if (ctx.onKeyUp && (!following || ctx.holds?.(e.code))) {
                const handled = ctx.onKeyUp(e);
                if (handled) {
                    e.stopPropagation();
                    return;
                }
            }
        }
    }
}

// Singleton instances
const instance = new ShortcutManager();
export default instance;
