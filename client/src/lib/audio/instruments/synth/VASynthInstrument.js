/**
 * VASynthInstrument - Wrapper for VASynth engine
 *
 * Implements BaseInstrument interface for VASynth
 * Provides unified interface for both playback and preview
 */

import { VASynth } from '../../synth/VASynth.js';
import { SynthMasterFX } from '../../synth/SynthMasterFX.js';
import { BaseInstrument } from '../base/BaseInstrument.js';
import { patchToPreset } from '../../synth/synthPatch.js';
import { getPreset } from '../../synth/presets.js';

const normalizeModulationMatrix = (matrix) => {
    if (!Array.isArray(matrix)) {
        return [];
    }

    return matrix
        .filter(Boolean)
        .map((slot) => {
            const destination = slot.destination || slot.target;
            if (!slot.source || !destination) {
                return null;
            }

            return {
                ...slot,
                target: slot.target ?? destination,
                destination
            };
        })
        .filter(Boolean);
};

export class VASynthInstrument extends BaseInstrument {
    constructor(instrumentData, audioContext) {
        super(instrumentData, audioContext);

        // VASynth engine
        this.engine = null;
        this.presetName = instrumentData.presetName;
        this.preset = null;

        // Polyphony support
        this.maxVoices = 8; // Default polyphony
        this.voices = new Map(); // midiNote -> VASynth instance
        this.voiceTimeouts = new Map(); // midiNote -> timeoutId (for cleanup)
        this._offlineVoices = [];
        this._offlineNoteQueues = new Map();

        // Master output
        this.masterGain = null;
        this.effects = null; // VASynthEffectChain

        // ✅ PHASE 4: Track last automation values to avoid redundant updates
        this._lastAutomationValues = {
            volume: null,
            pan: null,
            expression: null
        };

        this.modulationMatrix = normalizeModulationMatrix(instrumentData?.modulationMatrix || []);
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
     * Initialize VASynth with preset
     */
    async initialize() {
        try {
            // Load preset (allow live snapshot override for 1:1 offline rendering)
            // A saved or edited sound sits on top of the factory preset it started from
            const basePreset = { ...getPreset(this.presetName), ...patchToPreset('vasynth', this.data) };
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
                throw new Error(`Preset not found: ${this.presetName}`);
            }

            // Create master gain for all voices
            this.masterGain = this.audioContext.createGain();
            const initialMasterGain = typeof this.data?.masterGainValue === 'number' && Number.isFinite(this.data.masterGainValue)
                ? this.data.masterGainValue
                : 0.7;
            this.masterGain.gain.setValueAtTime(initialMasterGain, this.audioContext.currentTime);

            // ✅ Built-in Studio Stereo FX Chain (Drive -> EQ -> Dimension Chorus -> Ping-Pong Delay -> Lush Reverb -> Limiter)
            this.effects = new SynthMasterFX(this.audioContext);

            // ROUTING: MasterGain -> Effects -> Output
            this.masterGain.connect(this.effects.input);

            // Apply preset's built-in FX immediately so every DAWG Volt patch sounds lush out of the box
            if (this.preset.effects || this.preset.reverb || this.preset.chorus || this.preset.delay || this.preset.eq || this.preset.drive !== undefined) {
                this.effects.update(this.preset);
            }

            // Set as output (connect effects output to instrument output)
            this.output = this.effects.output;

            // ⚠️ DEBUG: BYPASS REMOVED (Safety nodes added to VASynthEffectChain)
            // this.output = this.masterGain;

            if (this.modulationMatrix.length > 0) {
                this.preset = {
                    ...this.preset,
                    modulationMatrix: this.modulationMatrix
                };
            } else if (Array.isArray(this.preset?.modulationMatrix)) {
                this.modulationMatrix = normalizeModulationMatrix(this.preset.modulationMatrix);
                this.preset.modulationMatrix = this.modulationMatrix;
            }

            this._isInitialized = true;

            console.log(`🎹 VASynth initialized: ${this.name} (${this.presetName})`);

        } catch (error) {
            console.error(`❌ VASynth init failed: ${this.name}:`, error);
            throw error;
        }
    }

    /**
     * Play a note (polyphonic or monophonic based on preset)
     */
    noteOn(midiNote, velocity = 100, startTime = null, extendedParams = null) {
        if (!this._isInitialized) {
            console.warn(`${this.name}: Not initialized, call initialize() first`);
            return;
        }

        const time = startTime !== null ? startTime : this.audioContext.currentTime;

        try {
            // ✅ Check if preset is in mono mode
            const isMono = this.preset?.voiceMode === 'mono';

            if (isMono) {
                // ✅ MONOPHONIC MODE: Use single shared voice
                let monoVoice = this.voices.get('mono');

                // ✅ BUG #2 FIX: Check if existing voice is in cleanup phase
                // If voice exists but is not playing and oscillators are null, it's in cleanup phase
                if (monoVoice && !monoVoice.isPlaying &&
                    (!monoVoice.oscillators || monoVoice.oscillators.every(osc => !osc))) {
                    // Voice is in cleanup phase - dispose it and create new one
                    try {
                        monoVoice.dispose();
                    } catch (e) {
                        // Ignore disposal errors
                    }
                    this.voices.delete('mono');
                    monoVoice = null;
                }

                if (!monoVoice) {
                    // Create mono voice on first note or after cleanup
                    monoVoice = new VASynth(this.audioContext);
                    monoVoice.loadPreset(this.preset);
                    if (this.modulationMatrix.length > 0) {
                        monoVoice.updateParameters({ modulationMatrix: this.modulationMatrix });
                    }

                    // ✅ FIX: Connect mono voice to instrument masterGain immediately after creation
                    // This ensures the connection is established before noteOn
                    if (monoVoice.masterGain && this.masterGain) {
                        try {
                            monoVoice.masterGain.connect(this.masterGain);
                            console.log(`🔗 Mono voice masterGain connected to instrument masterGain:`, {
                                instrumentName: this.name,
                                hasMonoVoiceMasterGain: !!monoVoice.masterGain,
                                hasInstrumentMasterGain: !!this.masterGain,
                                monoVoiceMasterGainType: monoVoice.masterGain?.constructor?.name,
                                instrumentMasterGainType: this.masterGain?.constructor?.name
                            });
                        } catch (e) {
                            console.error(`❌ Failed to connect mono voice masterGain:`, e, {
                                instrumentName: this.name,
                                hasMonoVoiceMasterGain: !!monoVoice.masterGain,
                                hasInstrumentMasterGain: !!this.masterGain
                            });
                        }
                    } else {
                        console.error(`❌ Cannot connect mono voice: missing nodes`, {
                            instrumentName: this.name,
                            hasMonoVoiceMasterGain: !!monoVoice.masterGain,
                            hasInstrumentMasterGain: !!this.masterGain
                        });
                    }

                    this.voices.set('mono', monoVoice);
                } else {
                    // ✅ FIX: For existing mono voice, only disconnect if we need to change routing (pan)
                    // Don't disconnect on every noteOn - this was causing the connection to break
                    const hasPan = extendedParams?.pan !== undefined && extendedParams.pan !== 0;
                    const previousNote = this.activeNotes.size > 0 ?
                        Array.from(this.activeNotes.values())[0] : null;
                    const previousPan = previousNote?.extendedParams?.pan;
                    const panChanged = hasPan !== (previousPan !== undefined && previousPan !== 0) ||
                        (hasPan && previousPan !== extendedParams.pan);

                    // Only disconnect if pan routing needs to change
                    if (panChanged && monoVoice.masterGain) {
                        try {
                            monoVoice.masterGain.disconnect();
                        } catch (e) {
                            // Already disconnected or error - ignore
                        }
                    }
                }

                // ✅ PHASE 2: Apply per-note pan if present
                if (extendedParams?.pan !== undefined && extendedParams.pan !== 0) {
                    if (monoVoice.masterGain && this.masterGain) {
                        try {
                            const panner = this.audioContext.createStereoPanner();
                            panner.pan.setValueAtTime(extendedParams.pan, time);
                            monoVoice.masterGain.connect(panner);
                            panner.connect(this.masterGain);
                        } catch (e) {
                            console.warn(`⚠️ Failed to connect mono voice with pan:`, e);
                            // Fallback: direct connection without pan
                            try {
                                monoVoice.masterGain.connect(this.masterGain);
                            } catch (e2) {
                                console.error(`❌ Failed to connect mono voice masterGain:`, e2);
                            }
                        }
                    }
                } else {
                    // ✅ FIX: Direct connection - only if not already connected
                    if (monoVoice.masterGain && this.masterGain) {
                        try {
                            // Try to connect - if already connected, this will throw, which is fine
                            monoVoice.masterGain.connect(this.masterGain);
                            console.log(`🔗 Mono voice masterGain reconnected (no pan):`, {
                                instrumentName: this.name,
                                midiNote,
                                hasConnection: true
                            });
                        } catch (e) {
                            // Already connected - this is expected and fine
                            // Log in dev mode for debugging
                            if (import.meta.env.DEV) {
                                console.log(`ℹ️ Mono voice masterGain already connected (expected):`, {
                                    instrumentName: this.name,
                                    midiNote
                                });
                            }
                        }
                    } else {
                        console.error(`❌ Cannot reconnect mono voice: missing nodes`, {
                            instrumentName: this.name,
                            midiNote,
                            hasMonoVoiceMasterGain: !!monoVoice.masterGain,
                            hasInstrumentMasterGain: !!this.masterGain
                        });
                    }
                }

                // ✅ PHASE 2: Trigger note on mono voice with extended params
                console.log(`🎹 VASynth Mono noteOn: midiNote=${midiNote}, velocity=${velocity}, instrumentName=${this.name}`);
                monoVoice.noteOn(midiNote, velocity, time, extendedParams);
                this.activeNotes.set(midiNote, { startTime: time, velocity, extendedParams });

            } else {
                // ✅ POLYPHONIC MODE: Create separate voice per note
                if (this._isOfflineContext()) {
                    const voice = new VASynth(this.audioContext);
                    voice.loadPreset(this.preset);
                    if (this.modulationMatrix.length > 0) {
                        voice.updateParameters({ modulationMatrix: this.modulationMatrix });
                    }
                    if (extendedParams?.pan !== undefined && extendedParams.pan !== 0) {
                        const panner = this.audioContext.createStereoPanner();
                        panner.pan.setValueAtTime(extendedParams.pan, time);
                        voice.masterGain.connect(panner);
                        panner.connect(this.masterGain);
                    } else {
                        voice.masterGain.connect(this.masterGain);
                    }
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

                // ✅ RETRIGGER HANDLING: Respect instrument's cutItself parameter
                if (this.voices.has(midiNote)) {
                    const oldVoice = this.voices.get(midiNote);

                    // ✅ BUG #4 FIX: Cancel ALL pending timeouts for this note (both regular and retrigger)
                    // Cancel regular timeout
                    if (this.voiceTimeouts.has(midiNote)) {
                        clearTimeout(this.voiceTimeouts.get(midiNote));
                        this.voiceTimeouts.delete(midiNote);
                    }
                    // Cancel all retrigger timeouts (they use unique keys like retrigger_${midiNote}_${timestamp})
                    const retriggerKeys = Array.from(this.voiceTimeouts.keys()).filter(key =>
                        typeof key === 'string' && key.startsWith(`retrigger_${midiNote}_`)
                    );
                    retriggerKeys.forEach(key => {
                        clearTimeout(this.voiceTimeouts.get(key));
                        this.voiceTimeouts.delete(key);
                    });

                    if (oldVoice) {
                        // ✅ Check cutItself parameter (default: false for natural release)
                        const cutItself = this.preset?.cutItself ?? false;

                        if (cutItself) {
                            // ✅ IMMEDIATE CUT: Quick fade-out for percussive/drum sounds
                            try {
                                const now = this.audioContext.currentTime;
                                const fadeTime = 0.01; // 10ms quick fade to prevent click

                                if (oldVoice.amplitudeGain) {
                                    oldVoice.amplitudeGain.gain.cancelScheduledValues(now);
                                    oldVoice.amplitudeGain.gain.setValueAtTime(oldVoice.amplitudeGain.gain.value, now);
                                    oldVoice.amplitudeGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeTime);
                                }

                                // ✅ OFFLINE RENDER FIX: Skip setTimeout in offline context
                                if (this.audioContext instanceof (window.OfflineAudioContext || window.webkitOfflineAudioContext)) {
                                    oldVoice.dispose();
                                } else {
                                    setTimeout(() => {
                                        oldVoice.dispose();
                                    }, fadeTime * 1000 + 10);
                                }

                                console.log(`✂️ Retrigger (cut itself): Quick fade for note ${midiNote}`);
                            } catch (e) {
                                console.warn(`⚠️ Failed to cut voice:`, e);
                                // ✅ FIX: Use dispose() instead of cleanup()
                                try { oldVoice.dispose(); } catch (disposeError) { /* Already disposed */ }
                            }
                        } else {
                            // ✅ NATURAL RELEASE: Use instrument's ADSR release envelope
                            try {
                                oldVoice.noteOff(time);

                                // ✅ FIX: Use preset's actual release time, better fallback
                                const presetRelease = this.preset?.amplitudeEnvelope?.release || 1.0;
                                const releaseTime = oldVoice.amplitudeEnvelope?.releaseTime || presetRelease;
                                // ✅ OFFLINE RENDER FIX: Skip setTimeout in offline context
                                if (this.audioContext instanceof (window.OfflineAudioContext || window.webkitOfflineAudioContext)) {
                                    oldVoice.dispose();
                                } else {
                                    const presetRelease = this.preset?.amplitudeEnvelope?.release || 1.0;
                                    const releaseTime = oldVoice.amplitudeEnvelope?.releaseTime || presetRelease;
                                    const timeoutId = setTimeout(() => {
                                        oldVoice.dispose();
                                        console.log(`♻️ Disposed retriggered voice for note ${midiNote} after ${releaseTime}s release`);
                                    }, (releaseTime + 0.1) * 1000);

                                    // ✅ FIX: Use unique timestamp to avoid collision
                                    const timeoutKey = `retrigger_${midiNote}_${Date.now()}`;
                                    this.voiceTimeouts.set(timeoutKey, timeoutId);
                                }

                                console.log(`🔄 Retrigger (natural release): ${releaseTime}s release for note ${midiNote}`);
                            } catch (e) {
                                console.warn(`⚠️ Failed to trigger noteOff on old voice:`, e);
                                // ✅ FIX: Use dispose() instead of cleanup()
                                try { oldVoice.dispose(); } catch (disposeError) { /* Already disposed */ }
                            }
                        }
                    }

                    // ✅ FIX: Remove from map AFTER setting up cleanup
                    // This ensures we don't lose the reference before disposal is scheduled
                    this.voices.delete(midiNote);
                }

                // Check polyphony limit
                if (this.voices.size >= this.maxVoices) {
                    // Voice stealing: stop oldest voice
                    const oldestNote = Array.from(this.voices.keys())[0];
                    this.noteOff(oldestNote);
                }

                // Create new voice for this note
                const voice = new VASynth(this.audioContext);
                voice.loadPreset(this.preset);
                if (this.modulationMatrix.length > 0) {
                    voice.updateParameters({ modulationMatrix: this.modulationMatrix });
                }

                // ✅ PHASE 2: Apply per-note pan if present
                if (extendedParams?.pan !== undefined && extendedParams.pan !== 0) {
                    const panner = this.audioContext.createStereoPanner();
                    panner.pan.setValueAtTime(extendedParams.pan, time);
                    voice.masterGain.connect(panner);
                    panner.connect(this.masterGain);
                } else {
                    voice.masterGain.connect(this.masterGain);
                }

                // ✅ PHASE 2: Start note with extended params
                voice.noteOn(midiNote, velocity, time, extendedParams);

                // Store voice
                this.voices.set(midiNote, voice);
                console.log(`🎹 VASynth noteOn: midiNote=${midiNote}, velocity=${velocity}, voices.size=${this.voices.size}, instrumentName=${this.name}`);
            }

            // Track note
            this._trackNoteOn(midiNote, velocity, time);

        } catch (error) {
            console.error(`❌ VASynth noteOn failed:`, error);
        }
    }

    /**
     * Stop a note
     */
    noteOff(midiNote = null, stopTime = null) {
        if (!this._isInitialized) {
            return;
        }

        const time = stopTime !== null ? stopTime : this.audioContext.currentTime;
        const isMono = this.preset?.voiceMode === 'mono';

        try {
            if (midiNote !== null) {
                // ✅ Cancel any pending timeout for this note
                if (this.voiceTimeouts.has(midiNote)) {
                    clearTimeout(this.voiceTimeouts.get(midiNote));
                    this.voiceTimeouts.delete(midiNote);
                }

                if (isMono) {
                    // ✅ MONOPHONIC MODE: Only release if this is the last active note
                    this.activeNotes.delete(midiNote);

                    // If no more notes are pressed, release the mono voice
                    if (this.activeNotes.size === 0) {
                        const monoVoice = this.voices.get('mono');
                        if (monoVoice) {
                            monoVoice.noteOff(time);
                        }
                    }
                    // Otherwise, keep playing (mono voice handles note transitions)

                } else {
                    // ✅ POLYPHONIC MODE: Stop specific voice
                    if (this._isOfflineContext()) {
                        const queue = this._offlineNoteQueues.get(midiNote);
                        const voice = queue && queue.length > 0 ? queue.shift() : null;
                        if (voice) {
                            voice.noteOff(time);
                        }
                        this._trackNoteOff(midiNote);
                        return;
                    }

                    const voice = this.voices.get(midiNote);

                    console.log(`🔴 VASynth noteOff: instrumentName=${this.name}, midiNote=${midiNote}, hasVoice=${!!voice}, voices.size=${this.voices.size}, voices.keys=[${Array.from(this.voices.keys()).join(',')}]`);

                    if (voice) {
                        voice.noteOff(time);

                        const releaseTime = voice.amplitudeEnvelope?.releaseTime || 0.5;
                        const futureOffset = Math.max(0, time - this.audioContext.currentTime);
                        const timeoutId = setTimeout(() => {
                            if (this.voices.get(midiNote) === voice) {
                                this.voices.delete(midiNote);
                            }
                            voice.dispose();
                            this.voiceTimeouts.delete(midiNote);
                            this._trackNoteOff(midiNote);
                        }, (futureOffset + releaseTime + 0.1) * 1000);

                        this.voiceTimeouts.set(midiNote, timeoutId);
                    } else {
                        console.warn(`⚠️ VASynth noteOff: No voice found for midiNote=${midiNote}`);
                    }
                }
            } else {
                // ✅ Stop all notes - cancel all pending timeouts
                this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
                this.voiceTimeouts.clear();

                // Release all voices
                this.voices.forEach((voice, note) => {
                    voice.noteOff(time);

                    // ✅ OFFLINE RENDER FIX: Skip setTimeout in offline context
                    if (this.audioContext instanceof (window.OfflineAudioContext || window.webkitOfflineAudioContext)) {
                        voice.dispose();
                    } else {
                        const releaseTime = voice.amplitudeEnvelope?.releaseTime || 0.5;
                        const timeoutId = setTimeout(() => {
                            voice.dispose();
                        }, (releaseTime + 0.1) * 1000);

                        this.voiceTimeouts.set(note, timeoutId);
                    }
                });

                // ✅ Don't clear voices immediately - let timeouts handle it
                // But clear tracking state
                this.activeNotes.clear();
                this._isPlaying = false;
            }

        } catch (error) {
            console.error(`❌ VASynth noteOff failed:`, error);
        }
    }

    /**
     * Release all notes gracefully (with release envelope)
     * Used for pause - notes fade out naturally
     */
    allNotesOff(time = null) {
        if (!this._isInitialized) return;

        const stopTime = time !== null ? time : this.audioContext.currentTime;

        console.log(`🎹 VASynth allNotesOff: ${this.name} (${this.voices.size} voices)`);

        // ✅ Cancel all pending timeouts
        this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.voiceTimeouts.clear();

        // ✅ CRITICAL FIX: For mono mode, immediately dispose voice to prevent playback issues on loop restart
        // Mono voice reuse can cause problems when voice is in release phase during new loop
        const isMono = this.preset?.voiceMode === 'mono';

        if (isMono && this.voices.has('mono')) {
            // Mono mode: Immediately dispose to ensure clean state for next loop
            const monoVoice = this.voices.get('mono');
            try {
                monoVoice.dispose(); // Immediate cleanup
            } catch (error) {
                console.error('Error disposing mono voice:', error);
            }
            this.voices.delete('mono');
            this.activeNotes.clear();
        } else {
            // Polyphonic mode: Release all voices with envelope
            this.voices.forEach((voice, midiNote) => {
                try {
                    voice.noteOff(stopTime);

                    // ✅ OFFLINE RENDER FIX: Skip setTimeout in offline context
                    if (this.audioContext instanceof (window.OfflineAudioContext || window.webkitOfflineAudioContext)) {
                        voice.dispose();
                        this.voices.delete(midiNote);
                        this.activeNotes.delete(midiNote);
                    } else {
                        const releaseTime = voice.amplitudeEnvelope?.releaseTime || 0.5;
                        const timeoutId = setTimeout(() => {
                            voice.dispose();
                            this.voices.delete(midiNote);
                            this.voiceTimeouts.delete(midiNote);
                            this.activeNotes.delete(midiNote);
                        }, (releaseTime + 0.1) * 1000);

                        this.voiceTimeouts.set(midiNote, timeoutId);
                    }
                } catch (error) {
                    console.error('Error releasing voice:', error);
                }
            });
        }

        this._isPlaying = false;
    }

    /**
     * Called when the playback loop restarts
     * Pass the notification to the underlying engine voices
     */
    onLoopRestart(loopStartTime, loopStartStep = 0) {
        if (!this._isInitialized) return;

        // Notify all active voices (including mono voice)
        this.voices.forEach((voice) => {
            if (voice && typeof voice.onLoopRestart === 'function') {
                try {
                    voice.onLoopRestart(loopStartTime);
                } catch (e) {
                    console.error('Error during VASynth voice onLoopRestart:', e);
                }
            }
        });
    }

    /**
     * ✅ PANIC: Immediately stop all voices (no release)
     */
    stopAll() {
        if (!this._isInitialized) return;

        console.log(`🛑 VASynth stopAll: ${this.name} (${this.voices.size} voices)`);

        // ✅ Cancel ALL pending timeouts first
        this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.voiceTimeouts.clear();

        // ✅ Dispose all voices (calls cleanup which lets envelopes finish naturally)
        this.voices.forEach((voice) => {
            try {
                voice.dispose();
            } catch (error) {
                console.error('Error disposing voice:', error);
            }
        });

        // Clear state
        this.voices.clear();

        if (Array.isArray(this._offlineVoices)) {
            this._offlineVoices.forEach(voice => {
                try { voice.dispose(); } catch { /* ignore */ }
            });
            this._offlineVoices = [];
        }
        this._offlineNoteQueues?.clear();
        this.activeNotes.clear();
        this._isPlaying = false;

        // Immediately flush built-in delay/convolver reverb tails so Stop is dead silent
        this.effects?.flushTails?.();
    }

    /**
     * Set master volume
     */
    setVolume(volume) {
        if (!this.masterGain) return;

        const clampedVolume = Math.max(0, Math.min(1, volume));
        this.masterGain.gain.setValueAtTime(
            clampedVolume,
            this.audioContext.currentTime
        );
    }

    /**
     * Update preset (live parameter change)
     */
    setPreset(presetName) {
        const newPreset = getPreset(presetName);

        if (!newPreset) {
            console.warn(`Preset not found: ${presetName}`);
            return;
        }

        this.presetName = presetName;
        this.preset = newPreset;

        // Apply new preset's built-in FX
        if (this.effects) {
            this.effects.reset();
            this.effects.update(this.preset);
        }

        // Update all active voices with new preset
        this.voices.forEach(voice => {
            voice.loadPreset(this.preset);
        });
    }

    /**
     * Update multiple parameters at once (used by editor)
     * @param {Object} updates - { oscillatorSettings, filterSettings, filterEnvelope, amplitudeEnvelope }
     */
    updateParameters(updates) {
        console.log('🎛️ VASynth updateParameters called:', updates);

        // Update preset data first (for future voices)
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
        for (const key of ['effects', 'voiceMode', 'portamento', 'legato', 'masterVolume']) {
            if (updates[key] !== undefined) this.preset[key] = updates[key];
        }
        // ✅ LFO PLAYBACK: Update LFO settings in preset
        if (updates.lfo1) {
            this.preset.lfo = updates.lfo1;
            // ✅ LFO TARGET: Update LFO target if provided
            if (updates.lfo1.target !== undefined) {
                this.preset.lfoTarget = updates.lfo1.target;
            }
        }

        // Update all active voices with new settings
        this.voices.forEach(voice => {
            try {
                if (updates.oscillatorSettings) {
                    // ✅ FIX: Check if it's an array first
                    if (Array.isArray(updates.oscillatorSettings)) {
                        updates.oscillatorSettings.forEach((oscSettings, index) => {
                            if (oscSettings && voice.setOscillator) {
                                voice.setOscillator(index, oscSettings);
                            }
                        });
                    } else {
                        console.warn('oscillatorSettings is not an array:', typeof updates.oscillatorSettings);
                    }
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

                // ✅ LFO PLAYBACK: Update LFO settings in active voices
                if (updates.lfo1 && voice.updateParameters) {
                    voice.updateParameters({ lfo1: updates.lfo1 });
                }
            } catch (error) {
                console.error('Error updating voice parameters:', error);
            }
        });

        if (updates.modulationMatrix) {
            const normalizedMatrix = normalizeModulationMatrix(updates.modulationMatrix);
            this.modulationMatrix = normalizedMatrix;
            this.preset.modulationMatrix = normalizedMatrix;

            if (normalizedMatrix.length === 0) {
                console.log('ℹ️ VASynth modulation matrix cleared');
            }

            this.voices.forEach((voice) => {
                try {
                    voice.updateParameters({ modulationMatrix: normalizedMatrix });
                } catch (error) {
                    console.warn('⚠️ Failed to update modulation matrix on voice:', error);
                }
            });
        }

        console.log('✅ VASynth parameters updated, active voices:', this.voices.size);

        // ✅ PHASE 2: Update Effects
        if (this.effects) {
            this.effects.update(updates);
        }
    }

    /**
     * ✅ TEMPO SYNC: Update BPM for all active voices
     * Called when transport BPM changes
     */
    updateBPM(bpm) {
        this.voices.forEach(voice => {
            try {
                if (voice && voice.lfo && typeof voice.lfo.updateBPM === 'function') {
                    voice.lfo.updateBPM(bpm);
                }
                // ✅ TEMPO SYNC: Also update VASynth's internal BPM
                if (voice && typeof voice.bpm !== 'undefined') {
                    voice.bpm = bpm;
                }
            } catch (error) {
                console.warn(`Failed to update BPM for voice:`, error);
            }
        });
    }

    /**
     * Update specific parameter (legacy method)
     */
    setParameter(param, value) {
        // Update parameter on all voices
        this.voices.forEach(voice => {
            if (param.startsWith('osc')) {
                // Oscillator parameter
                const oscIndex = parseInt(param.match(/\d+/)[0]);
                const paramName = param.split('.')[1];
                voice.setOscillator(oscIndex, { [paramName]: value });

            } else if (param.startsWith('filter')) {
                // Filter parameter
                const paramName = param.replace('filter.', '');
                voice.setFilter({ [paramName]: value });

            } else if (param === 'masterVolume') {
                voice.setMasterVolume(value);
            }
        });
    }

    /**
     * Cleanup
     */
    dispose() {
        // ✅ Cancel ALL pending timeouts first to prevent memory leaks
        this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.voiceTimeouts.clear();

        // Stop and dispose all voices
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

        // Disconnect master gain
        if (this.masterGain) {
            try {
                this.masterGain.disconnect();
            } catch (e) {
                // Already disconnected
            }
        }

        // Dispose effects
        if (this.effects) {
            this.effects.dispose();
        }

        super.dispose();

        console.log(`🗑️ VASynth disposed: ${this.name}`);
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
                amplitudeEnvelope: this.preset.amplitudeEnvelope
            } : null
        };
    }

    /**
     * ✅ PHASE 4: Set instrument volume (real-time automation)
     */
    setVolume(volume, time = null) {
        if (!this.masterGain) return;

        const now = time !== null ? time : this.audioContext.currentTime;
        const clampedVolume = Math.max(0, Math.min(1, volume));

        // ✅ OPTIMIZATION: Skip update if value hasn't changed (within tolerance)
        const tolerance = 0.001; // 0.1% tolerance to avoid floating point issues
        const lastVolume = this._lastAutomationValues?.volume;
        const volumeChanged = lastVolume === null || Math.abs(clampedVolume - lastVolume) >= tolerance;

        if (volumeChanged) {
            // ✅ IMPROVED: Linear ramping for smoother automation (Phase 2)
            this.masterGain.gain.cancelScheduledValues(now);
            // Start from current value and ramp to target
            this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
            this.masterGain.gain.linearRampToValueAtTime(clampedVolume, now + 0.005); // 5ms micro-ramp to prevent clicks

            // Update last value
            if (!this._lastAutomationValues) {
                this._lastAutomationValues = { volume: null, pan: null, expression: null };
            }
            this._lastAutomationValues.volume = clampedVolume;
        }
    }

    /**
     * ✅ PHASE 4: Set instrument pan (real-time automation)
     * Note: This creates a shared panner for all voices
     */
    setPan(pan, time = null) {
        if (!this.masterGain) return;

        // Create panner node if doesn't exist
        if (!this.panNode) {
            this.panNode = this.audioContext.createStereoPanner();

            // Reconnect: effects.output -> panNode -> output destination
            // (Previously masterGain.connect(panNode))
            if (this.effects) {
                this.effects.output.disconnect(); // Disconnect default direct connection if any
                this.effects.output.connect(this.panNode);
            } else {
                // Fallback if effects not ready
                this.masterGain.disconnect();
                this.masterGain.connect(this.panNode);
            }

            // Update output to point to panner
            const oldOutput = this.output;
            this.output = this.panNode;

            // ✅ FIX: Disconnect old output from all destinations
            // Then reconnect new output (panNode) to all destinations
            if (oldOutput && oldOutput !== this.panNode) {
                this.connectedDestinations.forEach(dest => {
                    try {
                        oldOutput.disconnect(dest);
                    } catch (e) {
                        // Already disconnected or error - ignore
                    }
                });
            }

            // Reconnect to all existing destinations
            this.connectedDestinations.forEach(dest => {
                try {
                    this.output.connect(dest);
                    if (import.meta.env.DEV) {
                        console.log(`🔗 Reconnected ${this.name} output (panNode) to destination:`, {
                            instrumentName: this.name,
                            outputType: this.output.constructor.name,
                            destinationType: dest.constructor?.name || 'unknown'
                        });
                    }
                } catch (e) {
                    console.warn(`⚠️ Failed to reconnect ${this.name} to destination:`, e);
                }
            });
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
                const freqHz = 20 + (cutoff / 127) * 20000;

                // ✅ IMPROVED: Linear ramping for smoother filter automation (Phase 2)
                voice.filter.frequency.cancelScheduledValues(now);
                voice.filter.frequency.setValueAtTime(voice.filter.frequency.value, now);
                voice.filter.frequency.linearRampToValueAtTime(freqHz, now + 0.005);
            }
        });
    }

    /**
     * ✅ PHASE 4: Set filter resonance (real-time automation)
     */
    setFilterResonance(resonance, time = null) {
        // Apply to all active voices
        this.voices.forEach(voice => {
            if (voice.filter && voice.filter.Q) {
                const now = time !== null ? time : this.audioContext.currentTime;
                const qValue = 0.1 + (resonance / 127) * 30; // Map 0-127 to 0.1-30
                voice.filter.Q.setTargetAtTime(qValue, now, 0.01);
            }
        });
    }
}
