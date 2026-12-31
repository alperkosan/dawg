/**
 * SingleSampleInstrument - Advanced one-shot sample player
 *
 * For instruments with a single audio file (kick, snare, hi-hat, etc.)
 * Supports:
 * - Polyphonic playback
 * - Pitch shifting (playbackRate + pitch parameter)
 * - Velocity + instrument gain
 * - Pan (stereo positioning)
 * - Loop with start/end points
 * - Sample trim (start/end)
 * - Slices: one piece of the sample per key
 * - ADSR envelope
 * - Filter (lowpass/highpass/bandpass)
 */

import { mixInput, releaseMixInput, timedMixInput } from '../../offlineMix.js';
import { roundToSample } from '../../../core/utils/SampleAccurateTime.js';
import { BaseInstrument } from '../base/BaseInstrument.js';
import { clampValue, createDefaultSampleChopPattern } from './sampleChopUtils.js';
import { FIRST_SLICE_NOTE, sliceWindows } from './slices.js';
import { bendSource } from '../voicePitch.js';
import { holdParam, rampParam } from '../../utils/paramRamp.js';

const TOGETHER = 0.001; // notes this close start as one chord

export class SingleSampleInstrument extends BaseInstrument {
    hasReleaseSustain() {
        return this._hasAdsrEnvelope() || !!this.data.loop;
    }
    constructor(instrumentData, audioContext, sampleBuffer) {
        super(instrumentData, audioContext);

        // Sample data
        this.url = instrumentData.url;
        this.sampleBuffer = sampleBuffer; // AudioBuffer
        this._reversedBuffer = null;
        this._reverseBufferDirty = true;
        this.baseNote = instrumentData.baseNote || 60; // C4 by default

        // Playback settings
        this.maxPolyphony = 32;
        // Every note until it has ended, in the order they were asked for: { note, source, gainNode, slice, startTime, released, cutAt }
        this.activeSources = new Set();

        // Master output
        this.masterGain = null;

        // Sample chop
        this.sampleChop = instrumentData.sampleChop
            ? JSON.parse(JSON.stringify(instrumentData.sampleChop))
            : createDefaultSampleChopPattern();
        this.sampleChopMode = instrumentData.sampleChopMode || 'standard';
        this.data.sampleChop = this.sampleChop;
        this.data.sampleChopMode = this.sampleChopMode;
        this._chopTimer = null;
        this._chopStartTime = 0;
        this._chopSecondsPerStep = 0;
        this._activeChopSliceId = null;
        this._lastChopStep = -1;
        this._currentChopSource = null;
        this._currentChopGain = null;
    }

    _markReverseDirty() {
        this._reverseBufferDirty = true;
        this._reversedBuffer = null;
    }

    get effectiveReverse() {
        const reverse = !!this.data.reverse;
        const precomputedReverse = !!this.data.precomputed?.reverse;
        return reverse !== precomputedReverse;
    }

    _createReversedBuffer(buffer) {
        if (!buffer || !this.audioContext) return null;
        const reversed = this.audioContext.createBuffer(
            buffer.numberOfChannels,
            buffer.length,
            buffer.sampleRate
        );
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const source = buffer.getChannelData(channel);
            const target = reversed.getChannelData(channel);
            for (let i = 0, len = source.length; i < len; i++) {
                target[len - 1 - i] = source[i];
            }
        }
        return reversed;
    }

    _getPlaybackBuffer() {
        if (!this.effectiveReverse) {
            return this.sampleBuffer;
        }
        if (!this.sampleBuffer) {
            console.warn('⚠️ _getPlaybackBuffer: No sampleBuffer');
            return null;
        }
        if (!this._reversedBuffer || this._reverseBufferDirty) {
            console.log('🔄 Creating reversed buffer...');
            this._reversedBuffer = this._createReversedBuffer(this.sampleBuffer);
            this._reverseBufferDirty = false;
            console.log('✅ Reversed buffer created:', this._reversedBuffer ? 'Success' : 'Failed');
        }
        if (!this._reversedBuffer) {
            console.warn('⚠️ _getPlaybackBuffer: Reversed buffer is null, falling back to forward buffer');
        }
        return this._reversedBuffer || this.sampleBuffer;
    }

    _clamp(value, min = 0, max = 1, fallback = 0) {
        if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
        return Math.min(max, Math.max(min, value));
    }

    _getTrimWindow(durationSeconds) {
        const startNorm = this._clamp(this.data.sampleStart ?? 0, 0, 1, 0);
        const endNorm = this._clamp(this.data.sampleEnd ?? 1, 0, 1, 1);
        return this._window(startNorm, endNorm, durationSeconds);
    }

    /** A stretch of the recording (0..1) in seconds of the buffer that plays, which may run backwards. */
    _window(startNorm, endNorm, durationSeconds) {
        const reverse = this.effectiveReverse;

        let start = reverse ? 1 - endNorm : startNorm;
        let end = reverse ? 1 - startNorm : endNorm;
        if (end < start) {
            const tmp = end;
            end = start;
            start = tmp;
        }
        const offset = start * durationSeconds;
        const length = Math.max(0.001, (end - start) * durationSeconds);
        return { offset, length };
    }

    _getLoopWindow(durationSeconds) {
        const hasLoopStart = this.data.loopStart !== undefined;
        const hasLoopEnd = this.data.loopEnd !== undefined;
        const rawLoopStart = hasLoopStart ? this.data.loopStart : (this.data.sampleStart ?? 0);
        const rawLoopEnd = hasLoopEnd ? this.data.loopEnd : (this.data.sampleEnd ?? 1);

        const loopStartNorm = this._clamp(rawLoopStart, 0, 1, 0);
        const loopEndNorm = this._clamp(rawLoopEnd, 0, 1, 1);
        const reverse = this.effectiveReverse;

        let start = reverse ? 1 - loopEndNorm : loopStartNorm;
        let end = reverse ? 1 - loopStartNorm : loopEndNorm;
        if (end < start) {
            const tmp = end;
            end = start;
            start = tmp;
        }
        return {
            start: start * durationSeconds,
            end: Math.max(start * durationSeconds + 0.001, end * durationSeconds)
        };
    }

    setBuffer(buffer) {
        if (!buffer) return;
        this.sampleBuffer = buffer;
        this._markReverseDirty();
    }

    get buffer() {
        return this.sampleBuffer;
    }

    set buffer(buffer) {
        this.setBuffer(buffer);
    }

    /**
     * Initialize instrument
     */
    async initialize() {
        try {
            // Create master gain
            this.masterGain = this.audioContext.createGain();
            this.masterGain.gain.value = 0.8; // not scheduled: muting reads it back, maybe before anything has played
            this.output = this.masterGain;
            this._slid = [];

            this._isInitialized = true;

            console.log(`🥁 SingleSample initialized: ${this.name}`);

        } catch (error) {
            console.error(`❌ SingleSample init failed: ${this.name}:`, error);
            throw error;
        }
    }

    /**
     * Offline rendering: a note that slides has an input of its own, since its end is not known to the sample. Given
     * back at a fixed moment of the song, not when the browser says it ended, so that two renders are the same.
     */
    disposeFinishedVoices(time) {
        this._slid = this._slid.filter(({ node, input, end }) => {
            if (!(end + 0.05 < time)) return true;
            try { node.disconnect(); } catch { /* it has ended by itself */ }
            releaseMixInput(this.masterGain, input);
            return false;
        });
    }

    /**
     * Play a note
     * @param {number} midiNote - MIDI note number (0-127)
     * @param {number} velocity - MIDI velocity (0-127)
     * @param {number} startTime - When to start (AudioContext time)
     */
    noteOn(midiNote, velocity = 100, startTime = null, extendedParams = null) {
        if (!this._isInitialized || !this.sampleBuffer) {
            console.warn(`❌ SingleSample not ready: ${this.name}`, {
                isInitialized: this._isInitialized,
                hasSampleBuffer: !!this.sampleBuffer
            });
            return;
        }

        const when = roundToSample(this.audioContext, startTime ?? this.audioContext.currentTime);

        const isVerbose = import.meta.env.DEV && typeof window !== 'undefined' && Boolean(window.verboseLogging);
        const useChop = this._shouldUseSampleChop();
        if (isVerbose) {
            console.log(`[SampleChop][Single] noteOn ${this.name}`, {
                midiNote,
                mode: this.sampleChopMode,
                loopEnabled: this.sampleChop?.loopEnabled,
                sliceCount: this.sampleChop?.slices?.length || 0,
                useChop
            });
        }

        if (useChop) {
            this._trackNoteOn(midiNote, velocity, when);
            if (this.activeNotes.size === 1) {
                this._startSampleChopPlayback(when);
            }
            return;
        }

        if (isVerbose) {
            console.log(`🥁 ${this.name}.noteOn:`, {
                midiNote,
                velocity,
                when: when.toFixed(3) + 's',
                params: {
                    pitch: this.data.pitch || 0,
                    gain: this.data.gain ?? 1,
                    pan: this.data.pan || 0,
                    loop: this.data.loop,
                    loopStart: this.data.loopStart,
                    loopEnd: this.data.loopEnd
                }
            });
        }

        const slices = sliceWindows(this.data);
        const slice = slices[midiNote - FIRST_SLICE_NOTE];
        if (slices.length && !slice) return; // no piece on this key

        try {
            const playbackBuffer = this._getPlaybackBuffer();
            if (!playbackBuffer) {
                console.warn(`❌ No sample buffer available for ${this.name}`);
                return;
            }

            // Cut itself: one note at a time, whatever its key, like the pieces of one recording. Notes that
            // start together stay together. Without the setting only the same key is struck again.
            const { cutItself } = this.data;
            const mono = cutItself === true || (slice && cutItself === undefined);
            let next = Infinity; // an export may write the notes out of order
            if (cutItself !== false) {
                for (const voice of this.activeSources) {
                    if (voice.startTime > when + TOGETHER) {
                        if (mono || voice.note === midiNote) next = Math.min(next, voice.startTime);
                    } else if (voice.note === midiNote || (mono && voice.startTime < when - TOGETHER)) this._choke(voice, when);
                }
            }

            // Create buffer source
            const source = this.audioContext.createBufferSource();
            source.buffer = playbackBuffer;

            // Apply loop settings
            if (this.data.loop && !slice) {
                source.loop = true;
                const loopWindow = this._getLoopWindow(playbackBuffer.duration);
                source.loopStart = loopWindow.start;
                source.loopEnd = loopWindow.end;
                console.log(`🔁 Loop enabled: ${source.loopStart.toFixed(3)}s - ${source.loopEnd.toFixed(3)}s`);
            }

            // Calculate pitch shift (combine base note shift + pitch parameter)
            const key = slice ? this.baseNote : midiNote; // a piece keeps its recorded pitch on every key
            const baseShift = key - this.baseNote; // semitones
            const pitchParam = this.data.pitch || 0; // additional pitch shift from UI

            // ✅ PHASE 2: Apply initial pitch bend if present
            let initialPitchBend = 0;
            if (extendedParams?.pitchBend && Array.isArray(extendedParams.pitchBend) && extendedParams.pitchBend.length > 0) {
                const firstPoint = extendedParams.pitchBend[0];
                initialPitchBend = (firstPoint.value / 8192) * 2; // ±2 semitones range
            }

            const totalPitchShift = baseShift + pitchParam + initialPitchBend;
            const playbackRate = Math.pow(2, totalPitchShift / 12);

            if (isVerbose) {
                console.log(`🎯 ${this.name}.pitchCalc:`, {
                    midiNote,
                    baseNote: this.baseNote,
                    baseShift,
                    pitchParam,
                    totalPitchShift,
                    playbackRate: Number.isFinite(playbackRate) ? playbackRate.toFixed(4) : playbackRate
                });
            }
            // Before it starts, too: the speed is read once per block, and the block a note falls into would still run at 1.
            // How far that carried the wave depended on where in the block it fell, so no two hits had the same phase
            source.playbackRate.value = playbackRate;
            source.playbackRate.setValueAtTime(playbackRate, when);
            const params = this._voiceParams(extendedParams);
            bendSource(this.audioContext, source, when, params);

            // Create gain node for velocity + instrument gain
            const gainNode = this.audioContext.createGain();
            const velocityGain = Math.max(0, Math.min(1, velocity / 127));
            const instrumentGain = this.data.gain ?? 1;
            const totalGain = velocityGain * instrumentGain;

            // Apply ADSR envelope if defined
            if (this._hasAdsrEnvelope()) {
                let attack = (this.data.attack || 0) / 1000; // ms to seconds
                const decay = (this.data.decay || 0) / 1000;
                const sustain = this.data.sustain !== undefined ? this.data.sustain / 100 : 1;
                const release = (this.data.release || 50) / 1000;

                // ✅ FIX: Minimum attack time to prevent clicks (especially for drums/808)
                const minAttackTime = 0.001; // 1ms minimum
                attack = Math.max(attack, minAttackTime);

                // Attack: Start from very small value instead of 0 to prevent click
                gainNode.gain.setValueAtTime(0.0001, when);
                rampParam(gainNode.gain, totalGain, when + attack);

                // Decay to sustain
                if (decay > 0) {
                    rampParam(gainNode.gain, totalGain * sustain, when + attack + decay);
                }
            } else {
                // ✅ FIX: Even without ADSR, use minimum attack to prevent clicks
                const minAttackTime = 0.001; // 1ms minimum
                gainNode.gain.setValueAtTime(0.0001, when);
                rampParam(gainNode.gain, totalGain, when + minAttackTime);
            }

            // ✅ PHASE 2: Create panner - use note pan if available, otherwise instrument pan
            let lastNode = gainNode;
            const panValue = extendedParams?.pan !== undefined ? extendedParams.pan : (this.data.pan || 0);
            if (panValue !== 0) {
                const panner = this.audioContext.createStereoPanner();
                panner.pan.setValueAtTime(panValue, when);
                gainNode.connect(panner);
                lastNode = panner;
            }

            // ✅ PHASE 2: Create filter - apply mod wheel, aftertouch, and key tracking if present
            const open = this.data.filterType === 'lowpass' && this.data.filterCutoff >= 19900;
            if (this.data.filterType && this.data.filterCutoff && !open) {
                const filter = this.audioContext.createBiquadFilter();
                filter.type = this.data.filterType || 'lowpass';

                // ✅ KEY TRACKING: Get base filter cutoff
                let filterCutoff = this.data.filterCutoff || 20000;

                // ✅ KEY TRACKING: Apply key tracking if enabled
                if (this.data.filterKeyTracking !== undefined && this.data.filterKeyTracking > 0) {
                    const keyTrackingAmount = this.data.filterKeyTracking; // 0-1
                    const noteFrequency = 440 * Math.pow(2, (key - 69) / 12);
                    const baseFrequency = 440 * Math.pow(2, (60 - 69) / 12); // C4 as base
                    const frequencyRatio = noteFrequency / baseFrequency;

                    // Calculate key tracking offset
                    // Higher notes = higher frequency = higher cutoff
                    // Range: ±50% of base cutoff based on key tracking amount
                    const keyTrackingOffset = (frequencyRatio - 1) * keyTrackingAmount * filterCutoff * 0.5;
                    filterCutoff = filterCutoff + keyTrackingOffset;
                    filterCutoff = Math.max(20, Math.min(20000, filterCutoff)); // Clamp to valid range
                }

                // Apply mod wheel (CC1) to filter cutoff if present
                if (extendedParams?.modWheel !== undefined) {
                    const modWheelNormalized = extendedParams.modWheel / 127; // 0-1
                    const cutoffRange = filterCutoff * 0.5; // ±50% modulation
                    filterCutoff = filterCutoff + (modWheelNormalized - 0.5) * cutoffRange * 2;
                    filterCutoff = Math.max(20, Math.min(20000, filterCutoff)); // Clamp
                }
                filter.frequency.setValueAtTime(filterCutoff, when);

                // Apply aftertouch to filter Q if present
                let filterQ = this.data.filterResonance || 1;
                if (extendedParams?.aftertouch !== undefined) {
                    const aftertouchNormalized = extendedParams.aftertouch / 127; // 0-1
                    filterQ = filterQ + aftertouchNormalized * 10; // Add up to 10 Q
                    filterQ = Math.max(0, Math.min(30, filterQ)); // Clamp Q
                }
                filter.Q.setValueAtTime(filterQ, when);

                lastNode.connect(filter);
                lastNode = filter;
            }

            // Connect: source -> gain (-> envelope) (-> pan) (-> filter) -> master
            const { offset, length } = slice
                ? this._window(slice.start, slice.end, playbackBuffer.duration)
                : this._getTrimWindow(playbackBuffer.duration);
            const endAt = source.loop || params?.slide || params?.wheel ? Infinity : when + length / playbackRate;
            const input = timedMixInput(this.masterGain, when, endAt);
            lastNode.connect(input);
            if (params?.slide && !params.wheel && !source.loop && input !== this.masterGain) {
                // A slide down plays the recording slower, for longer
                const slowest = playbackRate * 2 ** (Math.min(0, params.slide.cents) / 1200);
                this._slid.push({ node: lastNode, input, end: when + length / slowest });
            }
            const cutShort = !source.loop && offset + length < playbackBuffer.duration - 1e-6;
            if (slice || cutShort) {
                // The cut may fall in the middle of a wave: fade the last few milliseconds.
                // A slide moves the moment of the cut; then the source just stops there.
                const edge = this.audioContext.createGain();
                if (!extendedParams?.slide) {
                    const end = when + length / playbackRate;
                    edge.gain.setValueAtTime(1, Math.max(when, end - 0.004));
                    rampParam(edge.gain, 0, end);
                }
                source.connect(edge);
                edge.connect(gainNode);
                source.start(when, offset, length);
            } else {
                source.connect(gainNode);
                // The envelope takes care of the release tail; a loop runs from the offset until it is stopped
                source.start(when, offset);
            }

            // Track active source
            const voice = { note: midiNote, source, gainNode, slice: Boolean(slice), startTime: when, released: false };
            this.activeSources.add(voice);

            // Auto-cleanup when finished
            source.onended = () => {
                this.activeSources.delete(voice);
                gainNode.disconnect();
                if (lastNode !== gainNode) lastNode.disconnect();
            };

            this._isPlaying = true;
            this.activeNotes.set(midiNote, { startTime: when, velocity });
            if (next < Infinity) this._choke(voice, next);

        } catch (error) {
            console.error(`❌ SingleSample noteOn failed: ${this.name}:`, error);
        }
    }

    /** Fade a sounding note out without a click. */
    _choke(voice, when) {
        const fadeTime = 0.006; // 6ms smooth choke fade
        const chokeAt = Math.max(this.audioContext.currentTime, when);
        if (voice.cutAt <= chokeAt) return; // already gone by then
        voice.cutAt = chokeAt;
        this.activeNotes.delete(voice.note);
        try {
            if (voice.gainNode?.gain) {
                holdParam(voice.gainNode.gain, chokeAt, this.audioContext.currentTime);
                rampParam(voice.gainNode.gain, 0, chokeAt + fadeTime);
            }
            voice.source?.stop(chokeAt + fadeTime + 0.002);
        } catch {
            // Already stopped
        }
    }

    /**
     * Stop a note
     * @param {number} midiNote - MIDI note to stop (null = stop all)
     * @param {number} stopTime - When to stop (AudioContext time)
     * @param {number|null} releaseVelocity - Note-off velocity (0-127, null = default)
     */
    noteOff(midiNote = null, stopTime = null, releaseVelocity = null) {
        const when = stopTime !== null ? stopTime : this.audioContext.currentTime;

        if (midiNote === null) {
            // Stop all notes
            this.stopAll();
            return;
        }

        if (this._shouldUseSampleChop()) {
            this._trackNoteOff(midiNote);
            if (this.activeNotes.size === 0) {
                this._stopSampleChopPlayback();
            }
            return;
        }

        try {
            // Of two notes on one key the first one ends first
            const voice = [...this.activeSources].find((v) => v.note === midiNote && !v.released);
            if (voice) {
                const { source, gainNode, cutAt } = voice;
                // It stays on the list until it has ended, so that the next note can still cut it
                voice.released = true;
                this.activeNotes.delete(midiNote);
                if (cutAt <= when) return;

                const hasAdsr = this._hasAdsrEnvelope();

                // If there's no ADSR envelope and sample isn't looping, let the buffer finish naturally.
                if (!hasAdsr && (!this.data.loop || voice.slice)) return;

                // ✅ RELEASE VELOCITY: Calculate effective release time based on release velocity
                // Without an envelope a loop still needs a short way out
                let baseRelease = ((hasAdsr && this.data.release) || 50) / 1000;
                let effectiveRelease = baseRelease;

                if (releaseVelocity !== null && releaseVelocity !== undefined) {
                    const velocityNormalized = Math.max(0, Math.min(127, releaseVelocity)) / 127; // 0-1
                    // Map velocity to release time: 0.5x (fast) to 1.0x (normal)
                    const releaseTimeMultiplier = 1.0 - (velocityNormalized * 0.5);
                    effectiveRelease = baseRelease * releaseTimeMultiplier;

                    if (import.meta.env.DEV) {
                        console.log(`🎚️ SingleSample release: velocity=${releaseVelocity}, baseTime=${baseRelease.toFixed(3)}s, effectiveTime=${effectiveRelease.toFixed(3)}s`);
                    }
                }

                // Fade out with effective release time (click-free cancelAndHoldAtTime for lookahead)
                const relAt = Math.max(this.audioContext.currentTime, when);
                holdParam(gainNode.gain, relAt, this.audioContext.currentTime);
                rampParam(gainNode.gain, 0, relAt + effectiveRelease);

                // Stop source after release
                source.stop(relAt + effectiveRelease + 0.002);

                if (cutAt !== undefined) {
                    voice.cutAt = undefined;
                    this._choke(voice, cutAt);
                }

                if (![...this.activeSources].some((v) => !v.released)) {
                    this._isPlaying = false;
                }
            }

        } catch (error) {
            // Source might already be stopped, ignore
        }
    }

    /**
     * Stop all playing notes
     */
    stopAll() {
        const now = this.audioContext.currentTime;
        const fadeTime = 0.008; // 8ms click-free stop fade (don't linger for full ADSR release on Stop)

        // Hits whose note is over included: a long recording would play on after Stop
        for (const { source, gainNode } of this.activeSources) {
            try {
                if (gainNode?.gain) {
                    const g = gainNode.gain;
                    holdParam(g, now, this.audioContext.currentTime);
                    rampParam(g, 0, now + fadeTime);
                }
                source.stop(now + fadeTime + 0.002);
            } catch (error) {
                // Already stopped
            }
        }

        this.activeSources.clear();
        this.activeNotes.clear();
        this._isPlaying = false;
        this._stopSampleChopPlayback();
    }

    /** The Envelope switch decides; data from before there was one has an envelope as soon as it sets a time. */
    _hasAdsrEnvelope() {
        const { envelopeEnabled, attack, decay, sustain, release } = this.data || {};
        return envelopeEnabled ?? Boolean(attack || decay || release || sustain !== undefined);
    }

    /**
     * Update parameters in real-time
     * Called when user changes parameters in the editor
     */
    updateParameters(params) {
        if (params && (Object.prototype.hasOwnProperty.call(params, 'reverse') || params.precomputed)) {
            this._markReverseDirty();
        }

        // Update internal data
        Object.keys(params).forEach(key => {
            if (params[key] !== undefined) {
                this.data[key] = params[key];
            }
        });

        if (params.sampleChopMode !== undefined) {
            const nextMode = params.sampleChopMode;
            if (nextMode !== this.sampleChopMode) {
                this.sampleChopMode = nextMode;
                this.data.sampleChopMode = nextMode;
                if (nextMode !== 'chop') {
                    this._stopSampleChopPlayback();
                } else if (this.activeNotes.size > 0) {
                    const restartTime = this.audioContext ? this.audioContext.currentTime : undefined;
                    this._startSampleChopPlayback(restartTime);
                }
            }
        }
        if (params.sampleChop !== undefined) {
            this._updateSampleChopPattern(params.sampleChop);
        }

        // `gain` is applied to every note when it starts; setting the master as well would count it twice
    }

    /**
     * Cleanup
     */
    dispose() {
        this.stopAll();
        this.disconnect();
        this.automation?.dispose();

        if (this.masterGain) {
            this.masterGain.disconnect();
            this.masterGain = null;
        }

        this.sampleBuffer = null;
        this.activeSources.clear();
        this.activeNotes.clear();
        this._stopSampleChopPlayback();

        console.log(`🗑️ SingleSample disposed: ${this.name}`);
    }

    /**
     * ===================== SAMPLE CHOP HELPERS =====================
     */
    _shouldUseSampleChop() {
        const result = Boolean(
            this.sampleChopMode === 'chop' &&
            this.sampleChop &&
            this.sampleChop.loopEnabled &&
            Array.isArray(this.sampleChop.slices) &&
            this.sampleChop.slices.length > 0
        );
        if (import.meta.env.DEV) {
            console.log(`[SampleChop][Single] _shouldUseSampleChop ${this.name}`, {
                mode: this.sampleChopMode,
                loopEnabled: this.sampleChop?.loopEnabled,
                sliceCount: this.sampleChop?.slices?.length || 0,
                result
            });
        }
        return result;
    }

    _updateSampleChopPattern(pattern) {
        this.sampleChop = JSON.parse(JSON.stringify(pattern || createDefaultSampleChopPattern()));
        this.data.sampleChop = this.sampleChop;

        if (this.sampleChopMode === 'chop' && this.sampleChop.loopEnabled && (this._chopTimer || this.activeNotes.size > 0)) {
            const restartTime = this.audioContext ? this.audioContext.currentTime : undefined;
            this._startSampleChopPlayback(restartTime);
        }
    }

    _startSampleChopPlayback(startTime = this.audioContext.currentTime) {
        if (this.sampleChopMode !== 'chop') {
            if (import.meta.env.DEV) {
                console.log(`[SampleChop][Single] start aborted: mode=${this.sampleChopMode}`);
            }
            return;
        }
        if (!this.sampleChop || !this.sampleChop.loopEnabled) {
            if (import.meta.env.DEV) {
                console.log(`[SampleChop][Single] start aborted: loopEnabled=${this.sampleChop?.loopEnabled}`);
            }
            return;
        }

        const hasSlices = Array.isArray(this.sampleChop.slices) && this.sampleChop.slices.length > 0;
        if (!hasSlices) {
            if (import.meta.env.DEV) {
                console.log('[SampleChop][Single] start aborted: no slices');
            }
            return;
        }

        this._stopSampleChopPlayback();

        const tempo = this._getSampleChopTempo();
        const secondsPerStep = (60 / Math.max(tempo, 1)) / 4; // 16th-note grid

        if (import.meta.env.DEV) {
            console.log('[SampleChop][Single] start', {
                tempo,
                secondsPerStep,
                startTime
            });
        }

        this._chopStartTime = startTime || this.audioContext.currentTime;
        this._chopSecondsPerStep = secondsPerStep || 0.125;
        this._lastChopStep = -1;
        this._activeChopSliceId = null;

        this._chopTimer = setInterval(() => {
            try {
                this._applySampleChopFrame();
            } catch (error) {
                console.error('SampleChop playback error (single sample):', error);
            }
        }, 40);

        this._applySampleChopFrame();
    }

    _stopSampleChopPlayback() {
        if (this._chopTimer) {
            clearInterval(this._chopTimer);
            this._chopTimer = null;
        }
        this._chopStartTime = 0;
        this._chopSecondsPerStep = 0;
        this._activeChopSliceId = null;
        this._lastChopStep = -1;
        this._stopActiveChopSource();
    }

    _applySampleChopFrame() {
        if (!this.sampleChop || !this.sampleChop.loopEnabled) {
            return;
        }
        if (!Array.isArray(this.sampleChop.slices) || this.sampleChop.slices.length === 0) {
            return;
        }
        if (!this._chopSecondsPerStep) {
            return;
        }

        const loopDuration = this.sampleChop.length * this._chopSecondsPerStep;
        if (!loopDuration || loopDuration <= 0) {
            if (import.meta.env.DEV) {
                console.log('[SampleChop][Single] invalid loopDuration', {
                    length: this.sampleChop.length,
                    secondsPerStep: this._chopSecondsPerStep
                });
            }
            return;
        }

        const currentTime = this.audioContext.currentTime;
        const elapsed = currentTime - this._chopStartTime;
        const loopPosition = ((elapsed % loopDuration) + loopDuration) % loopDuration;
        const stepFloat = loopPosition / this._chopSecondsPerStep;

        const activeSlice = this._findActiveChopSlice(stepFloat);
        if (import.meta.env.DEV) {
            console.log('[SampleChop][Single] frame', {
                elapsed: elapsed.toFixed(3),
                stepFloat: stepFloat.toFixed(2),
                activeSlice: activeSlice?.id || null
            });
        }

        if (activeSlice?.id !== this._activeChopSliceId) {
            this._activeChopSliceId = activeSlice ? activeSlice.id : null;
            this._playSampleChopSlice(activeSlice);
        }

        this._lastChopStep = stepFloat;
    }

    _findActiveChopSlice(stepFloat) {
        const patternLength = this.sampleChop.length || 0;
        if (!patternLength) {
            return null;
        }

        const normalizedStep = ((stepFloat % patternLength) + patternLength) % patternLength;
        const slices = this.sampleChop.slices || [];

        for (let i = 0; i < slices.length; i += 1) {
            const slice = slices[i];
            const start = slice.startStep ?? 0;
            const end = slice.endStep ?? start;
            if (end <= start) continue;

            if (normalizedStep >= start && normalizedStep < end) {
                return slice;
            }
        }

        return null;
    }

    _getSampleChopTempo() {
        if (this.sampleChop && this.sampleChop.tempo) {
            return this.sampleChop.tempo;
        }
        return 140;
    }

    _stopActiveChopSource() {
        if (this._currentChopSource) {
            try {
                this._currentChopSource.stop();
            } catch (e) { }
            try {
                this._currentChopSource.disconnect();
            } catch (e) { }
            this._currentChopSource = null;
        }

        if (this._currentChopGain) {
            try {
                this._currentChopGain.disconnect();
            } catch (e) { }
            this._currentChopGain = null;
        }
    }

    _playSampleChopSlice(slice) {
        if (!slice) {
            this._stopActiveChopSource();
            return;
        }

        if (import.meta.env.DEV) {
            console.log('[SampleChop][Single] trigger slice', {
                id: slice.id,
                startStep: slice.startStep,
                endStep: slice.endStep,
                startOffset: slice.startOffset,
                endOffset: slice.endOffset,
                gain: slice.gain,
                pitch: slice.pitch,
                loop: slice.loop,
                reverse: slice.reverse
            });
        }

        if (!this.sampleBuffer) {
            console.warn('SampleChop (single sample): No buffer available');
            this._stopActiveChopSource();
            return;
        }

        this._stopActiveChopSource();

        const buffer = this.sampleBuffer;
        const source = this.audioContext.createBufferSource();
        source.buffer = buffer;

        const gainNode = this.audioContext.createGain();
        const sliceGain = clampValue(slice.gain ?? 1, 0, 2);
        gainNode.gain.setValueAtTime(sliceGain, this.audioContext.currentTime);

        const pitch = slice.pitch ?? 0;
        const playbackRate = Math.pow(2, pitch / 12);

        const startRatio = clampValue(slice.startOffset ?? 0, 0, 0.99);
        const endRatio = clampValue(slice.endOffset ?? 1, startRatio + 0.01, 1);
        const bufferDuration = buffer.duration;
        const sliceStart = startRatio * bufferDuration;
        const sliceEnd = Math.min(bufferDuration, endRatio * bufferDuration);
        const sliceDuration = Math.max(sliceEnd - sliceStart, 0.01);

        const now = this.audioContext.currentTime;
        const isReverse = Boolean(slice.reverse);
        const shouldLoop = Boolean(slice.loop);

        if (shouldLoop) {
            source.loop = true;
            source.loopStart = sliceStart;
            source.loopEnd = sliceEnd;
        } else {
            source.loop = false;
        }

        if (isReverse) {
            if (shouldLoop) {
                console.warn('SampleChop: Reverse looping not supported yet, forcing one-shot');
            }
            source.playbackRate.setValueAtTime(-Math.abs(playbackRate), now);
            const offset = Math.max(0, sliceEnd - 0.0001);
            source.start(now, offset, sliceDuration);
        } else {
            source.playbackRate.setValueAtTime(playbackRate, now);
            if (shouldLoop) {
                source.start(now, sliceStart);
            } else {
                source.start(now, sliceStart, sliceDuration);
            }
        }

        source.connect(gainNode);
        gainNode.connect(mixInput(this.masterGain));

        this._currentChopSource = source;
        this._currentChopGain = gainNode;

        source.onended = () => {
            if (this._currentChopSource === source) {
                this._currentChopSource = null;
                this._currentChopGain = null;
            }
        };
    }
}
