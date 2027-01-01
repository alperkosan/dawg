/**
 * ZenithSynthInstrument - Wrapper for ZenithSynth engine
 * 
 * Implements BaseInstrument interface for Zenith Synth
 * Provides unified interface for both playback and preview
 */

import { loadRecordings } from '../../synth/recordedOsc.js';
import { mixInput, releaseMixInput } from '../../offlineMix.js';
import { novaStartTime } from '../../synth/novaTime.js';
import { ZenithSynth } from '../../synth/ZenithSynth.js';
import { SynthMasterFX } from '../../synth/SynthMasterFX.js';
import { BaseInstrument } from '../base/BaseInstrument.js';
import { handOver, silence } from './handOver.js';
import { liftKey, pressKey } from './heldKeys.js';
import { endBeforeModeChange, endEarlier, nextToEnd, queueNote, stepAside } from './overlaps.js';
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
        this.noteCount = 0; // since the song started, see noteRandom
        this.voiceTimeouts = new Map(); // midiNote -> timeoutId
        this._releasingVoices = new Set(); // Track retriggered/stolen voices awaiting dispose so stopAll() kills them too
        this._releasedAt = new Map(); // midiNote -> AudioContext release start time (for release-priority stealing & chord transitions)
        this._offlineVoices = []; // Track all voices created during OfflineAudioContext rendering
        this._noteQueues = new Map(); // midiNote -> voices waiting for their end, see overlaps.js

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
            voice.panner?.disconnect();
            releaseMixInput(this.masterGain, voice.mixInput);
            return false;
        });
    }

    /** The voices a turned dial reaches: those of the keys, and in a render those of the song. */
    _reachable() {
        return [...this.voices.values(), ...this._offlineVoices];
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
            const basePreset = { ...getZenithPreset(this.presetName, this.data.voicing), ...patchToPreset('zenith', this.data) };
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
            this.masterGain.gain.value = initialMasterGain; // not scheduled: muting reads it back, maybe before anything has played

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

            // Last, because a layered sound connects the output without waiting; an export waits for this
            await this._holdRecordings();

        } catch (error) {
            console.error(`❌ Nova Synth init failed: ${this.name}:`, error);
            throw error;
        }
    }

    // A fresh song pass must not inherit the note variations or chorus phase of an audition.
    startSongAt(time) {
        this.noteCount = 0;
        this.effects?.restartChorus(novaStartTime(time, this.audioContext.sampleRate));
    }

    _hasWideUnison() {
        return this.preset?.oscillators?.some(osc => osc?.enabled && osc.unisonVoices >= 5);
    }

    _isHeavyLongReleasePad() {
        return this._hasWideUnison() && this.preset?.amplitudeEnvelope?.release >= 1.5;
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

    /** What the slots play stays in memory for as long as they play it. Until the new ones are there, the old ones stay. */
    async _holdRecordings() {
        const asked = this._asked = loadRecordings(this.preset.oscillators, this.audioContext);
        const recordings = await asked;
        if (this._asked === asked) this.recordings = recordings;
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

    /** The wheel or the pressure of a keyboard moved while notes sound; 0-127. */
    setExpression(values) {
        this.voices.forEach((voice) => voice.setExpression(values));
    }

    /** Where a note sits between left and right. A voice that is never moved costs nothing. */
    _place(voice, pan = 0, time) {
        if (pan && !voice.panner) {
            voice.panner = this.audioContext.createStereoPanner();
            // Two channels in: a mono voice would lose 3 dB in the centre
            voice.panner.channelCount = 2;
            voice.panner.channelCountMode = 'explicit';
            voice.masterGain.disconnect();
            voice.masterGain.connect(voice.panner);
            voice.panner.connect(voice.mixInput ?? this.masterGain);
        }
        voice.panner?.pan.setValueAtTime(pan, time);
    }

    /** A note of the song that is not part of this render: the next ones keep their number, see noteRandom. */
    passNote() {
        this.noteCount++;
    }

    /** What sounds a note, see layer/RecordedSynth.js for another answer. Gets midiNote, velocity, extendedParams. */
    _newVoice() {
        return new ZenithSynth(this.audioContext);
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
                // Monophonic mode: one voice while keys are down, a new one after a rest or when the sound
                // changed in a way the running voice cannot follow
                let monoVoice = this.voices.get('mono');
                if (!monoVoice || monoVoice.stale || this.activeNotes.size === 0) {
                    const before = monoVoice;
                    monoVoice = this._newVoice(midiNote, velocity, extendedParams);
                    monoVoice.lowLoadMode = this.lowLoadMode;
                    monoVoice.loadPreset(this.preset);
                    monoVoice.masterGain.connect(this.masterGain);
                    this.voices.set('mono', monoVoice);
                    if (before) handOver(before, monoVoice, time, this.activeNotes.size > 0, this._releasingVoices);
                }

                this._place(monoVoice, extendedParams?.pan, time);
                monoVoice.noteOn(midiNote, velocity, time, this._voiceParams(extendedParams));
                pressKey(this.activeNotes, midiNote, { startTime: time, velocity, extendedParams });
                this._isPlaying = true;
                return;

            } else {
                // Polyphonic mode: Create separate voice per note
                const isOffline = this._isOfflineContext();

                if (isOffline) {
                    // OfflineAudioContext pre-schedules all notes synchronously before startRendering().
                    // Never steal or synchronously dispose voices before startRendering() finishes!
                    const voice = this._newVoice(midiNote, velocity, extendedParams);
                    voice.number = this.noteCount++;
                    voice.lowLoadMode = false;
                    voice.loadPreset(this.preset);
                    voice.mixInput = mixInput(this.masterGain);
                    voice.masterGain.connect(voice.mixInput);
                    this._place(voice, extendedParams?.pan, time);
                    voice.noteOn(midiNote, velocity, time, this._voiceParams(extendedParams));

                    this._offlineVoices.push(voice);
                    queueNote(this._noteQueues, midiNote, voice);
                    this._trackNoteOn(midiNote, velocity, time);
                    return;
                }

                // Crossfade already-releasing voices from a previous chord/act on heavy unison pads
                // so transitions (e.g. Act IV -> Act V) don't double-stack 100+ raw oscillators for 2.5s
                this._crossfadeReleasingPadVoices(time);

                // A note of this pitch is still held: it goes on until its own end
                if (this.voices.get(midiNote)?.isPlaying && !this._releasedAt.has(midiNote)) stepAside(this.voices, midiNote);

                // One that rings out makes room (realtime)
                if (this.voices.has(midiNote)) {
                    const oldVoice = this.voices.get(midiNote);
                    this._releasedAt.delete(midiNote);

                    // Cancel pending timeout
                    if (this.voiceTimeouts.has(midiNote)) {
                        clearTimeout(this.voiceTimeouts.get(midiNote));
                        this.voiceTimeouts.delete(midiNote);
                    }

                    if (oldVoice) {
                        this._releasingVoices.add(oldVoice);
                        const futureOffset = Math.max(0, time - this.audioContext.currentTime);

                        // An earlier note of this pitch may still be ringing into the next chord.
                        // Keep its scheduled release, as in export, unless the voice budget is exhausted.
                        let disposeAfter;
                        if (Number.isFinite(oldVoice.stopsAt)
                            && !this.lowLoadMode && this._releasingVoices.size <= this.maxVoices) {
                            disposeAfter = Math.max(0, oldVoice.stopsAt - this.audioContext.currentTime);
                        } else {
                            const fadeSec = 0.12;
                            oldVoice.fastStop(time, fadeSec);
                            disposeAfter = futureOffset + fadeSec + 0.08;
                        }
                        // Key by voice, as several tails may now share the same pitch.
                        this.voiceTimeouts.set(oldVoice, setTimeout(() => {
                            this._releasingVoices.delete(oldVoice);
                            oldVoice.dispose();
                            this.voiceTimeouts.delete(oldVoice);
                        }, disposeAfter * 1000));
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
                const voice = this._newVoice(midiNote, velocity, extendedParams);
                voice.number = this.noteCount++;
                voice.lowLoadMode = this.lowLoadMode;
                voice.loadPreset(this.preset);
                voice.masterGain.connect(this.masterGain);
                if (verbose) {
                    console.log(`🎵 Creating ZenithSynth voice: note=${midiNote}, masterGain connected to ${this.masterGain ? 'output' : 'NULL'}`);
                }
                this._place(voice, extendedParams?.pan, time);
                voice.noteOn(midiNote, velocity, time, this._voiceParams(extendedParams));

                this.voices.set(midiNote, voice);
                queueNote(this._noteQueues, midiNote, voice);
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
    noteOff(midiNote = null, stopTime = null, releaseVelocity = null) {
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
                    // Monophonic mode: back to the key still held, release with the last one
                    const held = liftKey(this.activeNotes, midiNote);
                    if (held) {
                        const [note, { velocity, extendedParams }] = held;
                        this.noteOn(note, velocity, time, extendedParams && { ...extendedParams, slide: undefined });
                    }

                    // Debug log for mono release
                    // console.log(`🎹 Mono release: note=${midiNote}, active=${this.activeNotes.size}`);

                    if (this.activeNotes.size === 0) {
                        const monoVoice = this.voices.get('mono');
                        if (monoVoice) {
                            monoVoice.noteOff(time, releaseVelocity);
                        }
                    }

                } else {
                    // Polyphonic mode: Stop specific voice
                    const isOffline = this._isOfflineContext();
                    if (isOffline) {
                        const voice = nextToEnd(this._noteQueues, midiNote);
                        if (voice) {
                            // Schedule release envelope & oscillator stop WITHOUT synchronous dispose()
                            voice.noteOff(time, releaseVelocity);
                        }
                        this._trackNoteOff(midiNote);
                        return;
                    }

                    const first = nextToEnd(this._noteQueues, midiNote);
                    if (first && first !== this.voices.get(midiNote)) {
                        endEarlier(this, first, time, releaseVelocity);
                        return;
                    }

                    const voice = this.voices.get(midiNote);

                    if (voice) {
                        voice.noteOff(time, releaseVelocity);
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
                this._noteQueues.clear();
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
        this._noteQueues.clear();

        const isMono = this.preset?.voiceMode === 'mono';

        if (isMono && this.voices.has('mono')) {
            const monoVoice = this.voices.get('mono');
            monoVoice.dispose();
            silence(this._releasingVoices);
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
        this.noteCount = 0;

        this.voiceTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.voiceTimeouts.clear();

        this.voices.forEach(voice => {
            try {
                voice.dispose();
            } catch (error) {
                console.error('Error disposing voice:', error);
            }
        });

        silence(this._releasingVoices);
        this._releasedAt.clear();

        this.voices.clear();
        this._noteQueues.clear();
        this.activeNotes.clear();
        this._isPlaying = false;

        // Immediately flush built-in delay/convolver reverb tails so Stop is dead silent
        this.effects?.flushTails?.();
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

        endBeforeModeChange(this, newPreset.voiceMode);
        this.presetName = presetName;
        this.preset = newPreset;
        this._holdRecordings();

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
        if (updates.voicing !== undefined) {
            this.preset.voicing = updates.voicing;
            this.voices.forEach((voice) => voice.setVoicing(updates.voicing));
        }

        // Update preset data
        if (updates.oscillatorSettings) {
            this.preset.oscillators = updates.oscillatorSettings;
            this._holdRecordings();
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
            endBeforeModeChange(this, updates.voiceMode);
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
        this._reachable().forEach(voice => {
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
        this._asked = this.recordings = null;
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
        this._noteQueues.clear();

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
