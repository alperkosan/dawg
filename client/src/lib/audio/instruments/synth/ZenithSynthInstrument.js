/**
 * ZenithSynthInstrument - Wrapper for ZenithSynth engine
 * 
 * Implements BaseInstrument interface for Zenith Synth
 * Provides unified interface for both playback and preview
 */

import { ZenithSynth } from '../../synth/ZenithSynth.js';
import { SynthMasterFX } from '../../synth/SynthMasterFX.js';
import { BaseInstrument } from '../base/BaseInstrument.js';
import { patchToPreset } from '../../synth/synthPatch.js';
import { getZenithPreset } from '../../synth/zenithPresets.js';

export class ZenithSynthInstrument extends BaseInstrument {
    constructor(instrumentData, audioContext) {
        super(instrumentData, audioContext);

        // DAWG Nova (Zenith) Synth engine
        this.engine = null;
        this.presetName = instrumentData.presetName || 'Crystal FM Keys';
        this.preset = null;

        // Polyphony support
        this.maxVoices = 16; // Supports 16 voices
        this._requestedMaxVoices = 16;
        this.lowLoadMode = false;
        this.voices = new Map(); // midiNote -> ZenithSynth instance
        this.voiceTimeouts = new Map(); // midiNote -> timeoutId
        this._releasingVoices = new Set(); // Track retriggered/stolen voices awaiting dispose so stopAll() kills them too
        this._releasedAt = new Map(); // midiNote -> AudioContext release start time (for release-priority stealing & chord transitions)
        this._offlineVoices = []; // Track all voices created during OfflineAudioContext rendering
        this._offlineNoteQueues = new Map(); // midiNote -> Array<ZenithSynth> FIFO for offline noteOff matching

        // Master output + built-in studio stereo FX bus
        this.masterGain = null;
        this.effects = null;
    }

    /**
     * Offline rendering: let go of voices that are silent before `time`. Kept until the
     * end, every note of a song would be processed for the whole song.
     */
    disposeFinishedVoices(time) {
        this._offlineVoices = this._offlineVoices.filter((voice) => {
            if (!(voice.stopsAt < time)) return true;
            voice.dispose();
            return false;
        });
    }

    _isOfflineContext() {
        const OfflineCtx = typeof OfflineAudioContext !== 'undefined'
            ? OfflineAudioContext
            : (typeof window !== 'undefined' ? (window.OfflineAudioContext || window.webkitOfflineAudioContext) : null);
        return Boolean(OfflineCtx && this.audioContext instanceof OfflineCtx);
    }

    /**
     * Initialize synth with preset & built-in studio stereo FX rack
     */
    async initialize() {
        try {
            // Load preset (allow live snapshot preset override for 1:1 offline rendering)
            // A saved or edited sound sits on top of the factory preset it started from
            const basePreset = { ...getZenithPreset(this.presetName), ...patchToPreset('zenith', this.data) };
            const overridePreset = this.data?.preset;
            if (overridePreset && typeof overridePreset === 'object') {
                this.preset = {
                    ...(basePreset || {}),
                    ...overridePreset,
                    effects: (basePreset?.effects || overridePreset.effects)
                        ? { ...(basePreset?.effects || {}), ...(overridePreset.effects || {}) }
                        : undefined
                };
            } else {
                this.preset = basePreset;
            }

            if (!this.preset) {
                throw new Error(`Nova/Zenith preset not found: ${this.presetName}`);
            }

            // Create master gain for all voices (preserve live masterGain if captured)
            this.masterGain = this.audioContext.createGain();
            const initialMasterGain = typeof this.data?.masterGainValue === 'number' && Number.isFinite(this.data.masterGainValue)
                ? this.data.masterGainValue
                : 0.72;
            this.masterGain.gain.setValueAtTime(initialMasterGain, this.audioContext.currentTime);

            // Built-in Studio Stereo FX Bus (Drive -> EQ -> Dimension Chorus -> Ping-Pong Delay -> Lush Reverb -> Limiter)
            this.effects = new SynthMasterFX(this.audioContext);
            this.masterGain.connect(this.effects.input);

            // Apply preset's built-in FX immediately so patch sounds mix-ready out of the box
            if (this.preset.effects || this.preset.reverb || this.preset.chorus || this.preset.delay || this.preset.eq || this.preset.drive !== undefined) {
                this.effects.update(this.preset);
            }

            // Set as output
            this.output = this.effects.output;

            if (this.lowLoadMode) {
                this.effects.setLowLoadMode(true);
            }

            this._isInitialized = true;

        } catch (error) {
            console.error(`❌ Nova Synth init failed: ${this.name}:`, error);
            throw error;
        }
    }

    _isHeavyLongReleasePad() {
        const maxUnison = Array.isArray(this.preset?.oscillators)
            ? this.preset.oscillators.reduce((m, o) => Math.max(m, o?.unisonVoices || 1), 1)
            : 1;
        const releaseSec = this.preset?.amplitudeEnvelope?.release || 0.5;
        return maxUnison >= 5 && releaseSec >= 1.5;
    }

    _computeEffectiveMaxVoices(limit) {
        if (this.lowLoadMode) return Math.min(limit, 6);
        // Heavy multi-unison long-release pads (e.g. 5+3 unison choir with 2.2s release)
        // never need >8 overlapping voices; capping prevents 100+ oscillator pileups on dense chords.
        if (this._isHeavyLongReleasePad()) {
            return Math.min(limit, 8);
        }
        return limit;
    }

    /**
     * Pick the best voice to steal when polyphony cap is reached:
     * Priority 1: Oldest already-releasing voice (never cut a held note if a tail is fading!)
     * Priority 2: Oldest active voice (FIFO fallback)
     */
    _pickVoiceToSteal() {
        let bestNote = undefined;
        let oldestRelease = Infinity;

        this.voices.forEach((voice, note) => {
            if (this._releasedAt.has(note) || voice?.isPlaying === false) {
                const relAt = this._releasedAt.get(note) ?? 0;
                if (relAt < oldestRelease) {
                    oldestRelease = relAt;
                    bestNote = note;
                }
            }
        });

        if (bestNote !== undefined) {
            return bestNote;
        }
        return this.voices.keys().next().value;
    }

    /**
     * Smoothly crossfade already-releasing voices from a previous chord/act on heavy unison pads
     * when a new chord arrives, preventing 2.1x oscillator pileups across transitions (e.g. Act IV -> Act V)
     * while preserving lush reverb tails with zero clicks.
     */
    _crossfadeReleasingPadVoices(triggerTime) {
        if (!this._isHeavyLongReleasePad() || this._releasedAt.size === 0) return;

        const fadeSec = 0.35; // Smooth 350ms musical crossfade matching pad attack swell
        const toCrossfade = [];
        this._releasedAt.forEach((releasedAt, note) => {
            if (releasedAt <= triggerTime + 0.005 && this.voices.has(note)) {
                toCrossfade.push(note);
            }
        });

        for (const oldNote of toCrossfade) {
            const oldVoice = this.voices.get(oldNote);
            this.voices.delete(oldNote);
            this._releasedAt.delete(oldNote);
            this._trackNoteOff(oldNote);

            if (this.voiceTimeouts.has(oldNote)) {
                clearTimeout(this.voiceTimeouts.get(oldNote));
                this.voiceTimeouts.delete(oldNote);
            }

            if (oldVoice) {
                this._releasingVoices.add(oldVoice);
                try {
                    if (typeof oldVoice.fastStop === 'function') {
                        oldVoice.fastStop(triggerTime, fadeSec);
                    } else {
                        oldVoice.noteOff(triggerTime);
                    }
                } catch { /* ignore */ }

                const futureOffset = Math.max(0, triggerTime - this.audioContext.currentTime);
                const xfadeKey = `xfade_${oldNote}_${Date.now()}_${Math.random()}`;
                const tid = setTimeout(() => {
                    this._releasingVoices.delete(oldVoice);
                    oldVoice.dispose();
                    this.voiceTimeouts.delete(xfadeKey);
                }, (futureOffset + fadeSec + 0.08) * 1000);
                this.voiceTimeouts.set(xfadeKey, tid);
            }
        }
    }

    setMaxPolyphony(maxVoices) {
        const limit = Math.max(1, Math.min(128, Math.floor(Number(maxVoices) || 16)));
        this._requestedMaxVoices = limit;
        this.maxVoices = this._computeEffectiveMaxVoices(limit);
        this.maxPolyphony = this.maxVoices;
    }

    setLowLoadMode(enabled) {
        const next = Boolean(enabled);
        this.lowLoadMode = next;
        this.maxVoices = this._computeEffectiveMaxVoices(this._requestedMaxVoices || 16);
        this.maxPolyphony = this.maxVoices;
        if (this.effects && typeof this.effects.setLowLoadMode === 'function') {
            this.effects.setLowLoadMode(next);
        }
        this.voices.forEach((v) => {
            if (v) v.lowLoadMode = next;
        });
    }

    /**
     * Play a note
     */
    noteOn(midiNote, velocity = 100, startTime = null, extendedParams = null) {
        if (!this._isInitialized) {
            console.warn(`${this.name}: Not initialized, call initialize() first`);
            return;
        }

        const time = startTime !== null ? startTime : this.audioContext.currentTime;
        const verbose = import.meta.env.DEV && typeof window !== 'undefined' && Boolean(window.verboseLogging);
        if (verbose) {
            console.log(`🎹 ZenithSynthInstrument.noteOn: ${this.name}, note=${midiNote}, vel=${velocity}, time=${time.toFixed(3)}, voices=${this.voices.size}`);
        }


        try {
            const isMono = this.preset?.voiceMode === 'mono';

            if (isMono) {
                // Monophonic mode: Use single shared voice
                let monoVoice = this.voices.get('mono');

                // The sound changed in a way the running voice cannot follow: fade it out under a fresh one
                if (monoVoice?.stale) {
                    const old = monoVoice;
                    monoVoice = null;
                    this.voices.delete('mono');
                    this._releasingVoices.add(old);
                    old.fastStop(time, 0.03);
                    const key = `stale_${Date.now()}_${Math.random()}`;
                    this.voiceTimeouts.set(key, setTimeout(() => {
                        this._releasingVoices.delete(old);
                        this.voiceTimeouts.delete(key);
                        old.dispose();
                    }, (Math.max(0, time - this.audioContext.currentTime) + 0.15) * 1000));
                }

                if (!monoVoice) {
                    // Create mono voice
                    monoVoice = new ZenithSynth(this.audioContext);
                    monoVoice.lowLoadMode = this.lowLoadMode;
                    monoVoice.loadPreset(this.preset);
                    monoVoice.masterGain.connect(this.masterGain);
                    this.voices.set('mono', monoVoice);
                }

                monoVoice.noteOn(midiNote, velocity, time, extendedParams);
                this.activeNotes.set(midiNote, { startTime: time, velocity, extendedParams });

            } else {
                // Polyphonic mode: Create separate voice per note
                const isOffline = this._isOfflineContext();

                if (isOffline) {
                    // OfflineAudioContext pre-schedules all notes synchronously before startRendering().
                    // Never steal or synchronously dispose voices before startRendering() finishes!
                    const voice = new ZenithSynth(this.audioContext);
                    voice.lowLoadMode = false;
                    voice.loadPreset(this.preset);
                    voice.masterGain.connect(this.masterGain);
                    voice.noteOn(midiNote, velocity, time, extendedParams);

                    this._offlineVoices.push(voice);
                    let queue = this._offlineNoteQueues.get(midiNote);
                    if (!queue) {
                        queue = [];
                        this._offlineNoteQueues.set(midiNote, queue);
                    }
                    queue.push(voice);
                    this._trackNoteOn(midiNote, velocity, time);
                    return;
                }

                // Crossfade already-releasing voices from a previous chord/act on heavy unison pads
                // so transitions (e.g. Act IV -> Act V) don't double-stack 100+ raw oscillators for 2.5s
                this._crossfadeReleasingPadVoices(time);

                // Handle retriggering (realtime)
                if (this.voices.has(midiNote)) {
                    const oldVoice = this.voices.get(midiNote);
                    const wasReleasing = this._releasedAt.has(midiNote) || oldVoice?.isPlaying === false;
                    this._releasedAt.delete(midiNote);

                    // Cancel pending timeout
                    if (this.voiceTimeouts.has(midiNote)) {
                        clearTimeout(this.voiceTimeouts.get(midiNote));
                        this.voiceTimeouts.delete(midiNote);
                    }

                    if (oldVoice) {
                        this._releasingVoices.add(oldVoice);
                        const futureOffset = Math.max(0, time - this.audioContext.currentTime);

                        if (wasReleasing && typeof oldVoice.fastStop === 'function') {
                            // Already-releasing duplicate pitch: quick click-free crossfade (120ms) instead of 1.5s hang
                            const fadeSec = 0.12;
                            oldVoice.fastStop(time, fadeSec);
                            const timeoutKey = `retrigger_${midiNote}_${Date.now()}_${Math.random()}`;
                            const timeoutId = setTimeout(() => {
                                this._releasingVoices.delete(oldVoice);
                                oldVoice.dispose();
                                this.voiceTimeouts.delete(timeoutKey);
                            }, (futureOffset + fadeSec + 0.08) * 1000);
                            this.voiceTimeouts.set(timeoutKey, timeoutId);
                        } else {
                            // Release old active voice cleanly
                            oldVoice.noteOff(time);
                            const presetRelease = this.preset?.amplitudeEnvelope?.release || 1.0;
                            const releaseTime = Math.min(1.5, oldVoice.amplitudeEnvelope?.releaseTime || presetRelease);
                            const timeoutKey = `retrigger_${midiNote}_${Date.now()}_${Math.random()}`;
                            const timeoutId = setTimeout(() => {
                                this._releasingVoices.delete(oldVoice);
                                oldVoice.dispose();
                                this.voiceTimeouts.delete(timeoutKey);
                            }, (futureOffset + releaseTime + 0.1) * 1000);
                            this.voiceTimeouts.set(timeoutKey, timeoutId);
                        }
                    }

                    this.voices.delete(midiNote);
                }

                // Enforce polyphony cap strictly with release-priority stealing (never cut held notes before tails)
                while (this.voices.size >= this.maxVoices) {
                    const victimNote = this._pickVoiceToSteal();
                    if (victimNote === undefined) break;
                    const stolenVoice = this.voices.get(victimNote);
                    const victimWasReleasing = this._releasedAt.has(victimNote) || stolenVoice?.isPlaying === false;
                    this.voices.delete(victimNote);
                    this._releasedAt.delete(victimNote);
                    this._trackNoteOff(victimNote);

                    if (this.voiceTimeouts.has(victimNote)) {
                        clearTimeout(this.voiceTimeouts.get(victimNote));
                        this.voiceTimeouts.delete(victimNote);
                    }

                    if (stolenVoice) {
                        this._releasingVoices.add(stolenVoice);
                        const fadeSec = victimWasReleasing ? 0.06 : 0.04;
                        try {
                            if (typeof stolenVoice.fastStop === 'function') {
                                stolenVoice.fastStop(time, fadeSec);
                            } else {
                                stolenVoice.noteOff(time);
                            }
                        } catch { /* ignore */ }

                        const futureOffset = Math.max(0, time - this.audioContext.currentTime);
                        const stealKey = `steal_${victimNote}_${Date.now()}_${Math.random()}`;
                        const tid = setTimeout(() => {
                            this._releasingVoices.delete(stolenVoice);
                            stolenVoice.dispose();
                            this.voiceTimeouts.delete(stealKey);
                        }, (futureOffset + fadeSec + 0.08) * 1000);
                        this.voiceTimeouts.set(stealKey, tid);
                    }
                }

                // Create new voice
                const voice = new ZenithSynth(this.audioContext);
                voice.lowLoadMode = this.lowLoadMode;
                voice.loadPreset(this.preset);
                voice.masterGain.connect(this.masterGain);
                if (verbose) {
                    console.log(`🎵 Creating ZenithSynth voice: note=${midiNote}, masterGain connected to ${this.masterGain ? 'output' : 'NULL'}`);
                }
                voice.noteOn(midiNote, velocity, time, extendedParams);

                this.voices.set(midiNote, voice);
                this._releasedAt.delete(midiNote);
                if (verbose) {
                    console.log(`✅ Voice created and stored. Total voices: ${this.voices.size}`);
                }

            }

            // Track note
            this._trackNoteOn(midiNote, velocity, time);

        } catch (error) {
            console.error(`❌ Zenith Synth noteOn failed:`, error);
        }
    }

    /**
     * Stop a note
     */
    noteOff(midiNote = null, stopTime = null) {
        if (!this._isInitialized) return;

        const time = stopTime !== null ? stopTime : this.audioContext.currentTime;
        const isMono = this.preset?.voiceMode === 'mono';

        try {
            if (midiNote !== null) {
                // Cancel pending timeout
                if (this.voiceTimeouts.has(midiNote)) {
                    clearTimeout(this.voiceTimeouts.get(midiNote));
                    this.voiceTimeouts.delete(midiNote);
                }

                if (isMono) {
                    // Monophonic mode: Only release if last note
                    this.activeNotes.delete(midiNote);

                    // Debug log for mono release
                    // console.log(`🎹 Mono release: note=${midiNote}, active=${this.activeNotes.size}`);

                    if (this.activeNotes.size === 0) {
                        const monoVoice = this.voices.get('mono');
                        if (monoVoice) {
                            monoVoice.noteOff(time);
                        }
                    }

                } else {
                    // Polyphonic mode: Stop specific voice
                    const isOffline = this._isOfflineContext();
                    if (isOffline) {
                        const queue = this._offlineNoteQueues.get(midiNote);
                        const voice = queue && queue.length > 0 ? queue.shift() : null;
                        if (voice) {
                            // Schedule release envelope & oscillator stop WITHOUT synchronous dispose()
                            voice.noteOff(time);
                        }
                        this._trackNoteOff(midiNote);
                        return;
                    }

                    const voice = this.voices.get(midiNote);

                    if (voice) {
                        voice.noteOff(time);
                        this._releasedAt.set(midiNote, time);

                        // ✅ FIX: Ensure releaseTime is a valid number and at least minimal duration
                        const envRelease = voice.amplitudeEnvelope?.releaseTime;
                        const presetRelease = this.preset?.amplitudeEnvelope?.release || 0.5;
                        const releaseTime = Math.max(0.1, (typeof envRelease === 'number' ? envRelease : presetRelease));

                        const futureOffset = Math.max(0, time - this.audioContext.currentTime);
                        const disposeDelayMs = (futureOffset + releaseTime + 0.25) * 1000;

                        const timeoutId = setTimeout(() => {
                            // Only dispose if this exact voice is still the active entry for midiNote
                            if (this.voices.get(midiNote) === voice) {
                                this.voices.delete(midiNote);
                                this._releasedAt.delete(midiNote);
                            }
                            voice.dispose();
                            this.voiceTimeouts.delete(midiNote);
                            this._trackNoteOff(midiNote);
                        }, disposeDelayMs);

                        this.voiceTimeouts.set(midiNote, timeoutId);
                    } else {
                        this._trackNoteOff(midiNote);
                    }
                }
            } else {
                // Stop all notes
                this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
                this.voiceTimeouts.clear();

                this.voices.forEach((voice, note) => {
                    voice.noteOff(time);
                    this._releasedAt.set(note, time);

                    // ✅ OFFLINE RENDER FIX: Skip setTimeout in offline context
                    if (this._isOfflineContext()) {
                        voice.dispose();
                        this._releasedAt.delete(note);
                    } else {
                        const releaseTime = voice.amplitudeEnvelope?.releaseTime || 0.5;
                        const timeoutId = setTimeout(() => {
                            if (this.voices.get(note) === voice) {
                                this.voices.delete(note);
                                this._releasedAt.delete(note);
                            }
                            voice.dispose();
                        }, (releaseTime + 0.1) * 1000);

                        this.voiceTimeouts.set(note, timeoutId);
                    }
                });

                this.activeNotes.clear();
                this._isPlaying = false;
            }

        } catch (error) {
            console.error(`❌ Zenith Synth noteOff failed:`, error);
        }
    }

    /**
     * Release all notes gracefully
     */
    allNotesOff(time = null) {
        if (!this._isInitialized) return;

        const stopTime = time !== null ? time : this.audioContext.currentTime;

        this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.voiceTimeouts.clear();

        const isMono = this.preset?.voiceMode === 'mono';

        if (isMono && this.voices.has('mono')) {
            const monoVoice = this.voices.get('mono');
            monoVoice.dispose();
            this.voices.delete('mono');
            this._releasedAt.clear();
            this.activeNotes.clear();
        } else {
            this.voices.forEach((voice, midiNote) => {
                voice.noteOff(stopTime);
                this._releasedAt.set(midiNote, stopTime);

                // ✅ OFFLINE RENDER FIX: Skip setTimeout in offline context
                if (this._isOfflineContext()) {
                    voice.dispose();
                    this.voices.delete(midiNote);
                    this._releasedAt.delete(midiNote);
                    this.activeNotes.delete(midiNote);
                } else {
                    const releaseTime = voice.amplitudeEnvelope?.releaseTime || 0.5;
                    const timeoutId = setTimeout(() => {
                        voice.dispose();
                        if (this.voices.get(midiNote) === voice) {
                            this.voices.delete(midiNote);
                            this._releasedAt.delete(midiNote);
                        }
                        this.voiceTimeouts.delete(midiNote);
                        this.activeNotes.delete(midiNote);
                    }, (releaseTime + 0.1) * 1000);

                    this.voiceTimeouts.set(midiNote, timeoutId);
                }
            });
        }

        this._isPlaying = false;
    }

    /**
     * Called when the playback loop restarts
     * Pass notification to the underlying engine
     */
    onLoopRestart(loopStartTime, loopStartStep = 0) {
        if (!this._isInitialized) return;

        this.voices.forEach(voice => {
            if (voice && typeof voice.onLoopRestart === 'function') {
                try {
                    voice.onLoopRestart(loopStartTime);
                } catch (e) {
                    console.error('Error during Zenith voice onLoopRestart:', e);
                }
            }
        });
    }

    /**
     * Immediately stop all voices
     */
    stopAll() {
        if (!this._isInitialized) return;

        this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.voiceTimeouts.clear();

        this.voices.forEach(voice => {
            try {
                voice.dispose();
            } catch (error) {
                console.error('Error disposing voice:', error);
            }
        });

        this._releasingVoices.forEach(voice => {
            try {
                voice.dispose();
            } catch { /* ignore */ }
        });
        this._releasingVoices.clear();
        this._releasedAt.clear();

        this.voices.clear();
        this.activeNotes.clear();
        this._isPlaying = false;

        // Immediately flush built-in delay/convolver reverb tails so Stop is dead silent
        this.effects?.flushTails?.();
    }

    /**
     * ✅ PHASE 4: Set instrument volume (real-time automation)
     */
    setVolume(volume, time = null) {
        if (!this.masterGain) return;

        const now = time !== null ? time : this.audioContext.currentTime;
        const clampedVolume = Math.max(0, Math.min(1, volume));

        // ✅ IMPROVED: Linear ramping for smoother automation (Phase 2)
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
        this.masterGain.gain.linearRampToValueAtTime(clampedVolume, now + 0.005);
    }

    /**
     * ✅ PHASE 4: Set instrument pan (real-time automation)
     */
    setPan(pan, time = null) {
        if (!this.masterGain) return;

        // Create panner node if it doesn't exist
        if (!this.panNode) {
            this.panNode = this.audioContext.createStereoPanner();

            // Reconnect: effects.output (or masterGain) -> panNode -> output destination
            if (this.effects) {
                this.effects.output.disconnect();
                this.effects.output.connect(this.panNode);
            } else {
                this.masterGain.disconnect();
                this.masterGain.connect(this.panNode);
            }

            // Update output and reconnect to destinations
            const oldOutput = this.output;
            this.output = this.panNode;

            if (oldOutput && oldOutput !== this.panNode) {
                this.connectedDestinations.forEach(dest => {
                    try {
                        oldOutput.disconnect(dest);
                        this.output.connect(dest);
                    } catch (e) {
                        // Ignore
                    }
                });
            }
        }

        const now = time !== null ? time : this.audioContext.currentTime;
        const clampedPan = Math.max(-1, Math.min(1, pan));

        // ✅ IMPROVED: Linear ramping for smoother automation (Phase 2)
        this.panNode.pan.cancelScheduledValues(now);
        this.panNode.pan.setValueAtTime(this.panNode.pan.value, now);
        this.panNode.pan.linearRampToValueAtTime(clampedPan, now + 0.005);
    }

    /**
     * ✅ PHASE 4: Set filter cutoff (real-time automation)
     */
    setFilterCutoff(cutoff, time = null) {
        // Apply to all active voices
        this.voices.forEach(voice => {
            if (voice.filter && voice.filter.frequency) {
                const now = time !== null ? time : this.audioContext.currentTime;
                // Map CC 0-127 to Hz (approximate 20Hz - 20kHz)
                const freqHz = 20 + (cutoff / 127) * 19980;

                // ✅ IMPROVED: Linear ramping for smoother filter automation (Phase 2)
                voice.filter.frequency.cancelScheduledValues(now);
                voice.filter.frequency.setValueAtTime(voice.filter.frequency.value, now);
                voice.filter.frequency.linearRampToValueAtTime(freqHz, now + 0.005);
            }
        });
    }

    /**
     * Update preset
     */
    setPreset(presetName) {
        const newPreset = getZenithPreset(presetName);

        if (!newPreset) {
            console.warn(`Zenith preset not found: ${presetName}`);
            return;
        }

        this.presetName = presetName;
        this.preset = newPreset;

        // Apply preset's built-in stereo FX
        if (this.effects) {
            this.effects.reset();
            this.effects.update(this.preset);
        }

        // Update all active voices
        this.voices.forEach(voice => {
            voice.loadPreset(this.preset);
        });
    }

    /**
     * Update parameters
     */
    updateParameters(updates) {
        // Update preset data
        if (updates.oscillatorSettings) {
            this.preset.oscillators = updates.oscillatorSettings;
        }
        if (updates.filterSettings) {
            this.preset.filter = updates.filterSettings;
        }
        if (updates.filterEnvelope) {
            this.preset.filterEnvelope = updates.filterEnvelope;
        }
        if (updates.amplitudeEnvelope) {
            this.preset.amplitudeEnvelope = updates.amplitudeEnvelope;
        }
        if (updates.lfos) {
            this.preset.lfos = updates.lfos;
        }
        if (updates.modSlots) {
            this.preset.modulation = updates.modSlots;
        }
        if (updates.fm) {
            this.preset.fm = { ...(this.preset.fm || {}), ...updates.fm };
        }
        if (updates.transient) {
            this.preset.transient = { ...(this.preset.transient || {}), ...updates.transient };
        }
        if (updates.effects || updates.eq || updates.chorus || updates.delay || updates.reverb || updates.drive !== undefined) {
            this.preset.effects = { ...(this.preset.effects || {}), ...(updates.effects || {}) };
            if (this.effects) {
                this.effects.update(updates);
            }
        }
        if (updates.voiceMode !== undefined) {
            this.preset.voiceMode = updates.voiceMode;
        }
        if (updates.portamento !== undefined) {
            this.preset.portamento = updates.portamento;
        }
        if (updates.legato !== undefined) {
            this.preset.legato = updates.legato;
        }
        if (updates.masterVolume !== undefined) {
            this.preset.masterVolume = updates.masterVolume;
        }

        // Update all active voices
        this.voices.forEach(voice => {
            try {
                if (updates.oscillatorSettings && Array.isArray(updates.oscillatorSettings)) {
                    updates.oscillatorSettings.forEach((oscSettings, index) => {
                        if (oscSettings && voice.setOscillator) {
                            voice.setOscillator(index, oscSettings);
                        }
                    });
                }

                if (updates.filterSettings && voice.setFilter) {
                    voice.setFilter(updates.filterSettings);
                }

                if (updates.filterEnvelope && voice.setFilterEnvelope) {
                    voice.setFilterEnvelope(updates.filterEnvelope);
                }

                if (updates.amplitudeEnvelope && voice.setAmplitudeEnvelope) {
                    voice.setAmplitudeEnvelope(updates.amplitudeEnvelope);
                }

                if (updates.lfos && Array.isArray(updates.lfos)) {
                    updates.lfos.forEach((lfoSettings, index) => {
                        if (lfoSettings && voice.setLFO) {
                            voice.setLFO(index, lfoSettings);
                        }
                    });
                }

                if (updates.modSlots) voice.setRoutes(updates.modSlots);
                if (updates.fm || updates.transient) voice.setLayers(updates);

                // Global voice parameters
                if (updates.voiceMode !== undefined) {
                    voice.voiceMode = updates.voiceMode;
                }
                if (updates.portamento !== undefined) {
                    voice.portamento = updates.portamento;
                }
                if (updates.legato !== undefined) {
                    voice.legato = updates.legato;
                }
                if (updates.masterVolume !== undefined) {
                    voice.setMasterVolume(updates.masterVolume);
                }
            } catch (error) {
                console.error('Error updating voice parameters:', error);
            }
        });
    }

    /**
     * Update BPM
     */
    updateBPM(bpm) {
        this.voices.forEach(voice => {
            try {
                if (voice && typeof voice.updateBPM === 'function') {
                    voice.updateBPM(bpm);
                }
            } catch (error) {
                console.warn(`Failed to update BPM for voice:`, error);
            }
        });
    }

    /**
     * Cleanup
     */
    dispose() {
        this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.voiceTimeouts.clear();

        this.voices.forEach(voice => {
            try {
                voice.noteOff();
                voice.dispose();
            } catch (e) {
                // Ignore
            }
        });

        this.voices.clear();

        if (Array.isArray(this._offlineVoices)) {
            this._offlineVoices.forEach(voice => {
                try { voice.dispose(); } catch { /* ignore */ }
            });
            this._offlineVoices = [];
        }
        this._offlineNoteQueues?.clear();

        if (this.masterGain) {
            try {
                this.masterGain.disconnect();
            } catch (e) {
                // Already disconnected
            }
        }

        if (this.effects) {
            this.effects.dispose();
        }

        super.dispose();

        console.log(`🗑️ Zenith Synth disposed: ${this.name}`);
    }

    /**
     * Get capabilities
     */
    get capabilities() {
        return {
            supportsPolyphony: true,
            supportsPitchBend: false,
            supportsVelocity: true,
            supportsAftertouch: false,
            maxVoices: this.maxVoices,
            supportsPresetChange: true,
            supportsParameterAutomation: true
        };
    }

    /**
     * Get current state
     */
    getState() {
        return {
            ...this.getDebugInfo(),
            presetName: this.presetName,
            activeVoices: this.voices.size,
            maxVoices: this.maxVoices,
            preset: this.preset ? {
                oscillators: this.preset.oscillators,
                filter: this.preset.filter,
                filterEnvelope: this.preset.filterEnvelope,
                amplitudeEnvelope: this.preset.amplitudeEnvelope,
                lfos: this.preset.lfos,
                modulation: this.preset.modulation,
                voiceMode: this.preset.voiceMode,
                portamento: this.preset.portamento,
                legato: this.preset.legato,
                masterVolume: this.preset.masterVolume || this.preset.masterGain
            } : null
        };
    }

    /**
     * Load preset (helper method)
     */
    loadPreset(preset) {
        // Set oscillators
        if (preset.oscillators && Array.isArray(preset.oscillators)) {
            preset.oscillators.forEach((oscSettings, index) => {
                this.setOscillator(index, oscSettings);
            });
        }

        // Set filter
        if (preset.filter) {
            this.setFilter(preset.filter);
        }

        // Set envelopes
        if (preset.filterEnvelope) {
            this.setFilterEnvelope(preset.filterEnvelope);
        }

        if (preset.amplitudeEnvelope) {
            this.setAmplitudeEnvelope(preset.amplitudeEnvelope);
        }

        // Set LFOs
        if (preset.lfos && Array.isArray(preset.lfos)) {
            preset.lfos.forEach((lfoSettings, index) => {
                this.setLFO(index, lfoSettings);
            });
        }

        // Set modulation slots
        if (preset.modulation && Array.isArray(preset.modulation)) {
            this.voices.forEach(voice => {
                voice.setRoutes?.(preset.modulation);
            });
        }

        // Set voice mode
        if (preset.voiceMode !== undefined) {
            this.voiceMode = preset.voiceMode;
        }

        if (preset.portamento !== undefined) {
            this.portamento = preset.portamento;
        }

        if (preset.legato !== undefined) {
            this.legato = preset.legato;
        }

        // Set master volume
        if (preset.masterVolume !== undefined) {
            this.setMasterVolume(preset.masterVolume);
        }
    }
}
