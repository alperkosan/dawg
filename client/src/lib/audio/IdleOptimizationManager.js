import { idleDetector } from '../utils/IdleDetector.js';
import { isStudioOpening } from './studioOpening.js';

// The window is longer than the pause between two looks, so no echo slips through
const LISTEN_WINDOW = 32768;
const LISTEN_INTERVAL = 500;
const AUDIBLE = 0.00025; // -72 dBFS

/**
 * Handles Audio Context suspension/resumption based on user activity and route.
 * Improves battery life and performance when the DAW is in the background.
 */
export class IdleOptimizationManager {
    constructor(audioEngine) {
        this.audioEngine = audioEngine;
        this.cleanupFns = [];
        this.isOnDawRoute = window.location.pathname.startsWith('/daw');

        this._init();
    }

    _init() {
        const checkRoute = () => {
            this.isOnDawRoute = window.location.pathname.startsWith('/daw');
        };

        window.addEventListener('popstate', checkRoute);
        // Clean up later
        this.cleanupFns.push(() => window.removeEventListener('popstate', checkRoute));

        // Periodically check route (fallback)
        const interval = setInterval(checkRoute, 1000);
        this.cleanupFns.push(() => clearInterval(interval));

        // Effects built while the audio sleeps would run their cold first blocks on the first Play
        this.cleanupFns.push(idleDetector.keepAwake(isStudioOpening));

        this._listenForSound();

        // Idle Detector Hooks
        this.cleanupFns.push(idleDetector.onIdle(async () => {
            if (!this.isOnDawRoute) return;

            const context = this.audioEngine?.audioContext;
            const isPlaying = this.audioEngine?.transport?.state === 'started';

            if (!isPlaying && context?.state === 'running') {
                try {
                    await context.suspend();
                    console.log('😴 AudioContext suspended (idle)');
                } catch (e) {
                    console.warn('Failed to suspend:', e);
                }
            }
        }));

        this.cleanupFns.push(idleDetector.onActive(async () => {
            const context = this.audioEngine?.audioContext;
            if (context?.state === 'suspended') {
                try {
                    await context.resume();
                    console.log('👁️ AudioContext resumed (active)');
                } catch (e) {
                    console.warn('Failed to resume:', e);
                }
            }
        }));
    }

    /**
     * Suspending the context freezes whatever still sounds, so a reverb tail or a held
     * note keeps the studio awake until the master output is silent.
     */
    _listenForSound() {
        const context = this.audioEngine?.audioContext;
        const master = this.audioEngine?.masterAnalyzer;
        if (!context || !master) return;

        const ear = context.createAnalyser();
        ear.fftSize = LISTEN_WINDOW;
        master.connect(ear);

        const samples = new Float32Array(LISTEN_WINDOW);
        let heard = false; // since the last idle check
        const interval = setInterval(() => {
            if (heard || idleDetector.isPlaying || context.state !== 'running') return;
            ear.getFloatTimeDomainData(samples);
            heard = samples.some((x) => Math.abs(x) > AUDIBLE);
        }, LISTEN_INTERVAL);
        const release = idleDetector.keepAwake(() => {
            const was = heard;
            heard = false;
            return was;
        });

        this.cleanupFns.push(() => {
            clearInterval(interval);
            release();
            try { master.disconnect(ear); } catch { /* engine already torn down */ }
        });
    }

    dispose() {
        this.cleanupFns.forEach(fn => fn());
        this.cleanupFns = [];
    }
}
