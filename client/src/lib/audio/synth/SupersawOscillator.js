/**
 * SupersawOscillator - Professional-grade supersaw implementation
 * 
 * Features:
 * - 1-7 unison voices
 * - Serum-style exponential detune
 * - Stereo spread
 * - Phase-coherent mixing
 * 
 * Based on:
 * - Roland JP-8000 supersaw
 * - Serum supersaw algorithm
 * - Sylenth1 unison
 */

import { mixSignals } from '../offlineMix.js';
import { applyWaveformToOscillator, startPitch } from './WavetableBank.js';
import { holdParam, rampParam } from '../utils/paramRamp.js';

export class SupersawOscillator {
    /**
     * Create a supersaw / stereo unison oscillator (supports any standard waveform or custom wavetable)
     * @param {AudioContext} audioContext - Web Audio context
     * @param {number} baseFrequency - Base frequency in Hz
     * @param {Object} options - Configuration options
     */
    constructor(audioContext, baseFrequency, options = {}) {
        this.context = audioContext;
        this.baseFrequency = baseFrequency;

        // Unison settings
        this.voices = options.voices || 7;           // 1-7 voices
        this.detune = options.detune ?? 50;          // 0-100 cents
        this.spread = options.spread ?? 50;          // 0-100 stereo width
        this.waveform = options.waveform || 'supersaw_bright';
        this.pulseWidth = options.pulseWidth ?? 0.5;
        this.voicing = options.voicing;
        this.baseDetune = options.baseDetune ?? 0;
        const random = options.random || Math.random;
        this.jitter = options.jitter || Array.from({ length: this.voices }, () => (this.voices > 1 ? (random() - 0.5) * 3.0 : 0));

        // Audio nodes (shared L/R stereo panners avoid allocating N per-oscillator StereoPanner + Gain nodes)
        this.oscillators = [];
        this.gains = [];
        this.panners = [];
        this._leftPanner = null;
        this._rightPanner = null;

        // Output node (carries unified 1/sqrt(N) unison gain compensation)
        this.output = audioContext.createGain();
        this.output.gain.value = Math.sqrt(1 / Math.max(1, this.voices));

        // State
        this.isStarted = false;
        this.startTime = null;
    }

    /**
     * Start the supersaw oscillator
     * @param {number} time - Start time in AudioContext time
     */
    start(time = null) {
        if (this.isStarted) {
            return;
        }

        const startTime = time !== null ? time : this.context.currentTime;
        this.startTime = startTime;

        // Apply unified voice-count gain compensation once on output (saves N GainNodes per unison layer)
        this.output.gain.setValueAtTime(Math.sqrt(1 / Math.max(1, this.voices)), startTime);

        // Live voices connect immediately. Offline, collect each set of oscillators
        // sharing an input so their order of addition is fixed before rendering.
        const groups = this.context.startRendering ? new Map() : null;
        const route = (source, target) => {
            if (!groups) return source.connect(target);
            if (!groups.has(target)) groups.set(target, []);
            groups.get(target).push(source);
        };

        // Create at most 2 shared stereo panners (Left + Right) instead of N-1 individual panners
        const spreadNorm = Math.max(0, Math.min(1, this.spread / 100));
        if (this.voices > 1 && spreadNorm > 0.01) {
            const panScale = this.voices >= 5 ? 0.78 : 1.0;
            const panMag = spreadNorm * panScale;

            this._leftPanner = this.context.createStereoPanner();
            this._leftPanner.pan.setValueAtTime(-panMag, startTime);
            route(this._leftPanner, this.output);

            this._rightPanner = this.context.createStereoPanner();
            this._rightPanner.pan.setValueAtTime(panMag, startTime);
            route(this._rightPanner, this.output);

            this.panners.push(this._leftPanner, this._rightPanner);
        }

        // Create voices
        for (let i = 0; i < this.voices; i++) {
            this._createVoice(i, startTime, route);
        }

        groups?.forEach((sources, target) => mixSignals(sources, target));
        this.isStarted = true;
    }

    /**
     * Create a single voice
     * @private
     */
    _createVoice(voiceIndex, time, route) {
        // Create oscillator with requested waveform or custom wavetable
        const osc = this.context.createOscillator();
        const targetWave = this.waveform === 'supersaw' ? 'supersaw_bright' : this.waveform;
        applyWaveformToOscillator(osc, this.context, targetWave, this.pulseWidth, this.voicing);
        startPitch(osc, this.baseFrequency, time);

        // ✅ DETUNE: Serum-style exponential spread + subtle analog drift to prevent phase-lock harshness
        const detuneAmount = this.baseDetune + this._calculateDetune(voiceIndex) + this.jitter[voiceIndex];
        osc.detune.setValueAtTime(detuneAmount, time);

        // Route directly into shared Left/Right stereo bus or Center output (zero per-oscillator Gain/Panner overhead)
        const panAmount = this._calculatePan(voiceIndex);
        if (panAmount < -0.01 && this._leftPanner) {
            route(osc, this._leftPanner);
        } else if (panAmount > 0.01 && this._rightPanner) {
            route(osc, this._rightPanner);
        } else {
            route(osc, this.output);
        }

        // Start oscillator
        osc.start(time);

        // Store references
        this.oscillators.push(osc);
    }

    /**
     * Calculate detune for a voice using Serum-style algorithm
     * @private
     */
    _calculateDetune(voiceIndex) {
        if (this.voices === 1) {
            return 0; // No detune for single voice
        }

        // ✅ SERUM ALGORITHM: Symmetric detune around center
        const center = (this.voices - 1) / 2;
        const offset = voiceIndex - center;

        // Exponential curve for more natural spread
        // Center voice (offset = 0) has no detune
        // Outer voices have maximum detune
        const normalizedOffset = offset / center; // -1 to +1

        // Apply exponential curve for better phase coherence
        // y = x^1.5 gives a nice curve between linear and quadratic
        const sign = Math.sign(normalizedOffset);
        const curve = Math.pow(Math.abs(normalizedOffset), 1.5);
        const curvedOffset = sign * curve;

        // Scale by detune amount
        const detuneCents = curvedOffset * this.detune;

        return detuneCents;
    }

    /**
     * Calculate stereo pan for a voice
     * @private
     */
    _calculatePan(voiceIndex) {
        if (this.voices === 1) {
            return 0; // Center for single voice
        }

        // ✅ STEREO SPREAD: Linear spread across stereo field
        const normalizedIndex = voiceIndex / (this.voices - 1); // 0 to 1
        const panPosition = (normalizedIndex - 0.5) * 2; // -1 to +1

        // Scale by spread amount (0-100 → 0-1)
        return panPosition * (this.spread / 100);
    }

    /**
     * Stop the supersaw oscillator
     * @param {number} time - Stop time in AudioContext time
     */
    stop(time = null) {
        if (!this.isStarted) {
            return;
        }

        const stopTime = time !== null ? time : this.context.currentTime;

        // Stop all oscillators
        this.oscillators.forEach((osc, i) => {
            try {
                osc.stop(stopTime);
            } catch (e) {
                console.warn(`Failed to stop oscillator ${i}:`, e);
            }
        });

        this.isStarted = false;
    }

    /**
     * Disconnect and cleanup
     */
    disconnect() {
        // Disconnect all nodes
        this.oscillators.forEach(osc => {
            try {
                osc.disconnect();
            } catch (e) {
                // Already disconnected
            }
        });

        this.panners.forEach(panner => {
            try {
                panner.disconnect();
            } catch (e) {
                // Already disconnected
            }
        });

        this.gains.forEach(gain => {
            try {
                gain.disconnect();
            } catch (e) {
                // Already disconnected
            }
        });

        try {
            this.output.disconnect();
        } catch (e) {
            // Already disconnected
        }

        // Clear arrays
        this.oscillators = [];
        this.panners = [];
        this.gains = [];
        this._leftPanner = null;
        this._rightPanner = null;
    }

    /**
     * Update detune amount in real-time
     * @param {number} detune - New detune amount (0-100 cents)
     */
    setDetune(detune, baseDetune = this.baseDetune) {
        this.detune = Math.max(0, Math.min(100, detune));
        this.baseDetune = baseDetune;

        // Update all oscillators
        this.oscillators.forEach((osc, i) => {
            const detuneAmount = this.baseDetune + this._calculateDetune(i) + this.jitter[i];
            osc.detune.setTargetAtTime(detuneAmount, this.context.currentTime, 0.015);
        });
    }

    /**
     * Update stereo spread in real-time
     * @param {number} spread - New spread amount (0-100)
     */
    setSpread(spread) {
        this.spread = Math.max(0, Math.min(100, spread));
        const spreadNorm = this.spread / 100;
        const panMag = spreadNorm * (this.voices >= 5 ? 0.78 : 1.0);
        const now = this.context.currentTime;

        if (this._leftPanner) {
            this._leftPanner.pan.setValueAtTime(-panMag, now);
        }
        if (this._rightPanner) {
            this._rightPanner.pan.setValueAtTime(panMag, now);
        }
    }

    /**
     * Update frequency (for portamento/glide)
     * @param {number} frequency - New frequency in Hz
     * @param {number} time - Time to reach new frequency
     * @param {number} glideTime - Glide duration in seconds
     */
    setFrequency(frequency, time = null, glideTime = 0) {
        const when = time !== null ? time : this.context.currentTime;
        this.baseFrequency = frequency;

        this.oscillators.forEach(osc => {
            if (glideTime > 0.001) {
                // Smooth glide
                holdParam(osc.frequency, when, this.context.currentTime);
                rampParam(osc.frequency, frequency, when + glideTime, true);
            } else {
                // Instant change
                osc.frequency.setValueAtTime(frequency, when);
            }
        });
    }

    /** What every oscillator inside is detuned by, in cents. */
    get cents() {
        return this.oscillators.map((_, i) => this.baseDetune + this._calculateDetune(i) + this.jitter[i]);
    }

    /**
     * Get current settings
     */
    getSettings() {
        return {
            voices: this.voices,
            detune: this.detune,
            spread: this.spread,
            baseFrequency: this.baseFrequency,
            isStarted: this.isStarted
        };
    }
}

export default SupersawOscillator;
