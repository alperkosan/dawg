/**
 * VASynth (Virtual Analog Synthesizer) - Native Web Audio implementation
 * Based on Minimogue VA architecture:
 * - 3 Oscillators with independent waveform, tuning, and level
 * - Multi-mode filter with cutoff, resonance, envelope
 * - Filter envelope (ADSR)
 * - Amplitude envelope (ADSR)
 * - LFO modulation routing
 * - Built-in effects (overdrive, delay)
 */

import { mixSignals } from '../offlineMix.js';
import { VoicePitch, releaseStretch } from '../instruments/voicePitch.js';
import { noteRandom } from './noteRandom.js';
import { ADSREnvelope } from './ADSREnvelope.js';
import { LFO, tempo } from './LFO.js';
import { VoiceModulation, clampedValue, usable } from './modulation/VoiceModulation.js';
import { SupersawOscillator } from './SupersawOscillator.js';
import { applyWaveformToOscillator, startPitch } from './WavetableBank.js';
import { holdParam, rampParam } from '../utils/paramRamp.js';
import { driveRoom } from './novaDrive.js';
import { VOICING } from './voicing.js';

const driveCurves = new Map();

export class VASynth {
    constructor(audioContext, bpm = tempo.bpm) {
        this.context = audioContext;
        this.isPlaying = false;
        this.bpm = bpm; // ✅ TEMPO SYNC: Store BPM for tempo sync calculations
        this.noteDuration = null; // ✅ FIX: Store note duration for proper release timing

        // Audio nodes
        this.oscillators = [null, null, null];
        this.oscillatorGains = [];
        this.filter = null;
        this.filterDrive = null; // ✅ FILTER DRIVE: WaveShaperNode for saturation
        this.filterEnvGain = null;
        this.amplitudeGain = null;

        // ✅ Create master gain in constructor (not in noteOn)
        this._drift = 0;
        this._noteCutoff = 2000; // the cutoff the sounding note began with
        this.masterGain = this.context.createGain();
        this.masterGain.gain.setValueAtTime(0.7, this.context.currentTime);

        // Envelopes
        this.filterEnvelope = new ADSREnvelope(audioContext);
        this.amplitudeEnvelope = new ADSREnvelope(audioContext);

        // LFO
        this.lfo = new LFO(audioContext);
        this.lfoTarget = 'filter.cutoff'; // ✅ LFO TARGET: Default target

        // Routes of the matrix; the nodes behind them are built per note
        this.modulationMatrix = [];
        this._modulation = null;
        this._levelSource = null;

        // Synth parameters
        this.masterVolume = 0.7;
        this._cleanupTimer = null;

        // ✅ DAW-Standard Voice Mode Settings
        this.voiceMode = 'poly'; // 'mono' or 'poly'
        this.portamento = 0.0; // Glide time in seconds (0-2)
        this.legato = false; // Mono legato mode (don't retrigger envelopes)
        this.unison = 1; // Number of voices per note (1-4)
        this.unisonDetune = 10; // Detune amount in cents
        this.unisonSpread = 0.5; // Stereo spread 0-1
        this.lastPlayedFreq = null; // For portamento
        this.stale = false; // the next note needs new nodes
        this.number = 0; // which note of the song this is, see noteRandom
        this.voicing = VOICING;

        // Oscillator settings
        this.oscillatorSettings = [
            {
                enabled: true,
                waveform: 'sawtooth',
                detune: 0,        // cents (-1200 to +1200)
                octave: 0,        // -2, -1, 0, +1, +2
                level: 0.33,      // 0-1
                pulseWidth: 0.5,  // For PWM implementation

                // ✅ SUPERSAW: Unison parameters
                unisonVoices: 7,  // 1-7 voices
                unisonDetune: 50, // 0-100 cents
                unisonSpread: 50  // 0-100 stereo width
            },
            {
                enabled: true,
                waveform: 'sawtooth',
                detune: -7,       // Slight detune for richness
                octave: 0,
                level: 0.33,
                pulseWidth: 0.5,

                // ✅ SUPERSAW: Unison parameters
                unisonVoices: 7,
                unisonDetune: 50,
                unisonSpread: 50
            },
            {
                enabled: false,
                waveform: 'square',
                detune: 0,
                octave: -1,       // Sub oscillator
                level: 0.33,
                pulseWidth: 0.5,

                // ✅ SUPERSAW: Unison parameters
                unisonVoices: 1,  // Disabled for sub osc
                unisonDetune: 0,
                unisonSpread: 0
            }
        ];

        // Filter settings
        this.filterSettings = {
            type: 'lowpass',      // lowpass, highpass, bandpass, notch
            cutoff: 2000,         // Hz (20-20000)
            resonance: 1,         // Q factor (0.0001-30)
            envelopeAmount: 2000, // How much envelope affects cutoff
            velocitySensitivity: 0.5, // 0-1
            keyTracking: 0,       // ✅ KEY TRACKING: 0-1 (0 = off, 1 = full tracking)
            drive: 0              // ✅ FILTER DRIVE: 0-1 (0 = no drive, 1 = maximum saturation)
        };

        // Effects settings
        this.effectsSettings = {
            overdrive: {
                enabled: false,
                amount: 0.5    // 0-1
            },
            delay: {
                enabled: false,
                time: 0.25,    // seconds
                feedback: 0.3, // 0-1
                mix: 0.3       // 0-1 (dry/wet)
            }
        };

        // Current note info
        this.currentNote = null;
        this.currentVelocity = 100;
    }

    /**
     * Calculate frequency from MIDI note number
     */
    midiToFrequency(midiNote) {
        return 440 * Math.pow(2, (midiNote - 69) / 12);
    }

    /**
     * Start playing a note
     */
    noteOn(midiNote, velocity = 100, startTime = null, extendedParams = null) {
        const time = startTime !== null ? startTime : this.context.currentTime;
        this._cancelCleanupTimer();

        // ✅ FIX: Store duration from extendedParams for note off timing
        if (extendedParams?.duration && extendedParams.duration > 0) {
            this.noteDuration = extendedParams.duration;
        } else {
            this.noteDuration = null;
        }

        // Here a wheel or a pressure at rest pulls down as far as it can push up: Volt routes were always set by that
        const played = (value) => ((value || 0) / 127) * 2 - 1;
        const levels = {
            velocity: played(velocity),
            aftertouch: played(extendedParams?.aftertouch),
            mod_wheel: played(extendedParams?.modWheel)
        };

        // ✅ PHASE 2: Apply initial pitch bend if present
        let pitchBendSemitones = 0;
        if (extendedParams?.pitchBend && Array.isArray(extendedParams.pitchBend) && extendedParams.pitchBend.length > 0) {
            const firstPoint = extendedParams.pitchBend[0];
            pitchBendSemitones = (firstPoint.value / 8192) * 2; // ±2 semitones range
        }

        const baseFrequency = this.midiToFrequency(midiNote + pitchBendSemitones);
        this.currentBaseFrequency = baseFrequency;

        // A mono voice with a key still down plays on; after a rest the instrument brings a new one, see handOver.js
        if (this.voiceMode === 'mono' && this.isPlaying && !this.stale && this.filter) {
            this._glideTo(baseFrequency, time);

            // Legato keeps the envelopes running
            if (!this.legato || this.amplitudeEnvelope.isReleased) {
                const baseCutoff = this._baseCutoff(midiNote, extendedParams);
                this._noteCutoff = this.filterSettings.cutoff;
                this.filter.detune.setTargetAtTime(0, time, 0.005);
                this.filterEnvelope.triggerExponential(
                    this.filter.frequency, time, baseCutoff, baseCutoff + this.filterSettings.envelopeAmount, velocity
                );
                this.amplitudeEnvelope.trigger(this.amplitudeGain.gain, time, 1.0, velocity);
                this._modulation?.retrigger(time, velocity, levels);
            }

            this._pitch?.note(time, extendedParams?.wheel, extendedParams?.slide);
            this.currentNote = midiNote;
            this.currentVelocity = velocity;
            this.lastPlayedFreq = baseFrequency;
            return;
        }

        if (this.isPlaying && this.voiceMode !== 'mono') {
            this.noteOff(time);
            this._cancelCleanupTimer();
        } else if (this.oscillators.some(Boolean)) {
            this.cleanup();
        }
        this.stale = false;

        this.currentNote = midiNote;
        this.currentVelocity = velocity;
        const glides = this.voiceMode === 'mono' && this.portamento > 0.001 && this.lastPlayedFreq;
        const startFrequency = glides || baseFrequency;
        this.lastPlayedFreq = baseFrequency;

        // Create oscillators (supports standard waves, 18 custom wavetables, true Fourier PWM & stereo unison)
        const random = noteRandom(this.number, midiNote);
        const polyDrift = this.voiceMode === 'poly' ? (random() - 0.5) * 2.8 : 0;
        this._drift = polyDrift;

        this.oscillatorSettings.forEach((settings, i) => {
            if (!settings.enabled) return;

            // Calculate frequency with octave & optional semitone offset
            const octaveMultiplier = Math.pow(2, settings.octave || 0);
            const semiMultiplier = settings.semitone ? Math.pow(2, settings.semitone / 12) : 1;
            const frequency = startFrequency * octaveMultiplier * semiMultiplier;
            const detuneWithDrift = (settings.detune || 0) + polyDrift;

            if (settings.waveform === 'supersaw' || (settings.unisonVoices && settings.unisonVoices > 1)) {
                const supersaw = new SupersawOscillator(
                    this.context,
                    frequency,
                    {
                        voices: settings.unisonVoices || 7,
                        detune: settings.unisonDetune ?? 40,
                        spread: settings.unisonSpread ?? 60,
                        waveform: settings.waveform,
                        pulseWidth: settings.pulseWidth ?? 0.5,
                        baseDetune: detuneWithDrift,
                        voicing: this.voicing,
                        random
                    }
                );

                const oscGain = this.context.createGain();
                oscGain.gain.setValueAtTime(settings.level, time);
                supersaw.output.connect(oscGain);
                supersaw.start(time);

                this.oscillators[i] = supersaw;
                this.oscillatorGains[i] = oscGain;
            } else {
                const osc = this.context.createOscillator();
                applyWaveformToOscillator(osc, this.context, settings.waveform, settings.pulseWidth ?? 0.5, this.voicing);
                startPitch(osc, frequency, time);
                osc.detune.setValueAtTime(detuneWithDrift, time);

                const oscGain = this.context.createGain();
                oscGain.gain.setValueAtTime(settings.level, time);

                osc.connect(oscGain);

                this.oscillators[i] = osc;
                this.oscillatorGains[i] = oscGain;
            }
        });

        if (glides) this._glideTo(baseFrequency, time);

        // Create filter
        this.filter = this.context.createBiquadFilter();
        this.filter.type = this.filterSettings.type;
        this.filter.Q.setValueAtTime(this.filterSettings.resonance, time);

        const baseCutoff = this._baseCutoff(midiNote, extendedParams);
        this._noteCutoff = this.filterSettings.cutoff;
        this.filter.frequency.setValueAtTime(baseCutoff, time);

        // ✅ PHASE 2: Apply aftertouch to filter Q
        let filterQ = this.filterSettings.resonance;
        if (extendedParams?.aftertouch !== undefined) {
            const aftertouchNormalized = extendedParams.aftertouch / 127; // 0-1
            filterQ = filterQ + aftertouchNormalized * 10; // Add up to 10 Q
            filterQ = Math.max(0, Math.min(30, filterQ)); // Clamp Q
        }
        this.filter.Q.setValueAtTime(filterQ, time);

        // Create gain node for filter envelope modulation
        this.filterEnvGain = this.context.createGain();
        this.filterEnvGain.gain.setValueAtTime(0, time);

        // Create amplitude gain (controlled by amplitude envelope)
        this.amplitudeGain = this.context.createGain();
        this.amplitudeGain.gain.setValueAtTime(0, time);

        // ✅ FILTER DRIVE: Create drive node if drive > 0
        if (this.filterSettings.drive > 0.001) {
            this.filterDrive = this.context.createWaveShaper();
            this.driveVoicing = this.voicing; // its input and its curve belong together, whatever sound is loaded meanwhile
            this.filterDrive.curve = this._createDriveCurve(this.filterSettings.drive);
            this.filterDrive.oversample = '4x'; // Reduce aliasing

            // Connect: Oscillators → Filter Drive → Filter → Amplitude Gain → Master Gain
            const room = driveRoom(this.voicing);
            this.driveInput = room > 1 ? this.context.createGain() : null;
            this.driveInput?.gain.setValueAtTime(1 / room, 0);
            this.driveInput?.connect(this.filterDrive);
            mixSignals(this.oscillatorGains, this.driveInput || this.filterDrive);
            this.filterDrive.connect(this.filter);
        } else {
            // Connect: Oscillators → Filter → Amplitude Gain → Master Gain
            mixSignals(this.oscillatorGains, this.filter);
        }

        // Connect: Filter → Amplitude Gain → Master Gain
        // Note: masterGain is already created in constructor
        this.filter.connect(this.amplitudeGain);
        this.amplitudeGain.connect(this.masterGain);

        // ✅ Don't auto-connect to destination - let VASynthInstrument handle routing

        // Start oscillators (skip PWM [osc1, osc2] arrays and SupersawOscillator which were already started above!)
        this.oscillators.forEach(osc => {
            if (!osc || Array.isArray(osc)) return;
            if (osc instanceof SupersawOscillator) return;
            if (typeof osc.start === 'function') {
                osc.start(time);
            }
        });

        // Trigger filter envelope
        const filterEnvAmount = this.filterSettings.envelopeAmount;

        // Apply filter envelope to cutoff frequency
        // Base cutoff -> Peak (base + envelope amount) -> Sustain
        this.filterEnvelope.triggerExponential(
            this.filter.frequency,
            time,
            baseCutoff,                      // Start from base cutoff
            baseCutoff + filterEnvAmount,    // Peak at base + envelope amount
            velocity
        );

        // Trigger amplitude envelope
        this.amplitudeEnvelope.trigger(
            this.amplitudeGain.gain,
            time,
            1.0,
            velocity
        );

        // ✅ LFO PLAYBACK: Start LFO and connect to target parameter
        if (this.lfo && this.lfo.frequency > 0 && this.lfo.depth > 0) {
            if (this.lfo.isRunning) {
                this.lfo.stop();
            }

            // ✅ TEMPO SYNC: Update BPM before starting (if tempo sync is enabled)
            if (this.lfo.tempoSync && this.bpm) {
                this.lfo.updateBPM(this.bpm);
            }

            this.lfo.start(time);

            // ✅ LFO TARGET: Connect LFO to target parameter based on lfoTarget
            const target = this.lfoTarget || 'filter.cutoff';
            let targetParam = null;
            let modulationAmount = 0;

            switch (target) {
                case 'filter.cutoff':
                    targetParam = this.filter.frequency;
                    const baseCutoff = this.filterSettings.cutoff;
                    modulationAmount = this.lfo.depth * baseCutoff * 0.5; // ±50% of cutoff
                    break;

                case 'filter.resonance':
                    targetParam = this.filter.Q;
                    const baseResonance = this.filterSettings.resonance;
                    modulationAmount = this.lfo.depth * baseResonance * 0.5; // ±50% of resonance
                    break;

                case 'osc.level':
                    // ✅ LFO TARGET: Modulate first oscillator level
                    if (this.oscillatorGains[0]) {
                        targetParam = this.oscillatorGains[0].gain;
                        modulationAmount = this.lfo.depth * 0.5; // ±50% of level
                    }
                    break;

                case 'osc.detune':
                    // ✅ LFO TARGET: Modulate first oscillator detune
                    if (this.oscillators[0] && !Array.isArray(this.oscillators[0])) {
                        targetParam = this.oscillators[0].detune;
                        modulationAmount = this.lfo.depth * 50; // ±50 cents
                    }
                    break;

                case 'osc.pitch':
                    // ✅ LFO TARGET: Modulate first oscillator frequency (pitch)
                    if (this.oscillators[0] && !Array.isArray(this.oscillators[0])) {
                        targetParam = this.oscillators[0].frequency;
                        const baseFreq = this.oscillators[0].frequency.value;
                        modulationAmount = this.lfo.depth * baseFreq * 0.1; // ±10% of frequency (vibrato)
                    }
                    break;

                default:
                    // Fallback to filter cutoff
                    targetParam = this.filter.frequency;
                    const fallbackCutoff = this.filterSettings.cutoff;
                    modulationAmount = this.lfo.depth * fallbackCutoff * 0.5;
                    break;
            }

            if (targetParam) {
                this.lfo.connect(targetParam, modulationAmount);
            }
        }

        this._startModulation(time, velocity, levels);

        const tones = this.oscillators.flatMap((osc) => osc?.oscillators || osc || []);
        this._pitch = new VoicePitch(this.context, tones.map((osc) => osc.detune));
        this._pitch.note(time, extendedParams?.wheel, extendedParams?.slide);

        this.isPlaying = true;
    }

    /** Where the filter of a note rests: the dial, moved by the key and the mod wheel. */
    _baseCutoff(midiNote, extendedParams) {
        const { cutoff, keyTracking = 0 } = this.filterSettings;
        let base = cutoff;
        if (keyTracking > 0) {
            base += (this.midiToFrequency(midiNote) / this.midiToFrequency(60) - 1) * keyTracking * base * 0.5;
            base = Math.max(20, Math.min(20000, base));
        }
        if (extendedParams?.modWheel !== undefined) {
            base += (extendedParams.modWheel / 127 - 0.5) * base;
            base = Math.max(20, Math.min(20000, base));
        }
        return base;
    }

    /** The routes as audio nodes, so that a rendered file moves like what you hear. */
    _startModulation(time, velocity, levels) {
        const routed = new Set(usable(this.modulationMatrix).map((slot) => slot.destination));
        if (routed.size === 0) return;

        const first = this.oscillators[0];
        const tones = first?.oscillators || (first ? [first] : []);
        if (first && routed.has('osc.level')) {
            this._levelSource = clampedValue(this.context, this.oscillatorSettings[0].level, time, [[this.oscillatorGains[0].gain, [0, 0, 1]]]);
        }
        this._modulation = new VoiceModulation(this.context, {
            time, velocity, levels,
            slots: this.modulationMatrix,
            lfos: [this.lfo],
            envelopes: { env_1: this.filterEnvelope, env_2: this.amplitudeEnvelope },
            targets: {
                'filter.cutoff': { params: [this.filter.frequency], depth: 9990 },
                'filter.resonance': { params: [this.filter.Q], depth: 15 },
                'osc.level': { params: this._levelSource ? [this._levelSource.offset] : [], depth: 0.5 },
                'osc.detune': { params: tones.map((tone) => tone.detune), depth: 1200 },
                'osc.pitch': { params: tones.map((tone) => tone.frequency), depth: this.currentBaseFrequency * 0.1 }
            }
        });
    }

    /**
     * Stop playing the current note
     */
    noteOff(stopTime = null, releaseVelocity = null) {
        if (!this.isPlaying) return;

        const time = stopTime !== null ? stopTime : this.context.currentTime;

        try {
            // Trigger release phase of envelopes
            // Check if envelopes and nodes exist before calling release
            if (this.filterEnvelope && this.filter && this.filter.frequency) {
                // Not to 0 Hz: a filter that closes completely drops what it holds, which clicks
                this.filterEnvelope.release(this.filter.frequency, time, null, 1);
            }

            let releaseEnd = time + 0.5; // Default release time

            if (this.amplitudeEnvelope && this.amplitudeGain && this.amplitudeGain.gain) {
                releaseEnd = this.amplitudeEnvelope.release(this.amplitudeGain.gain, time, null, 0, releaseStretch(releaseVelocity));
            }

            this._modulation?.release(time);

            // Stop oscillators
            this.stopsAt = releaseEnd + 0.1;
            this.stopSources(this.stopsAt);

            // ✅ OFFLINE RENDER FIX: Don't use setTimeout for cleanup in offline context
            // The virtual clock moves too fast, causing premature cleanup/silence.
            if (this.context instanceof (window.OfflineAudioContext || window.webkitOfflineAudioContext)) {
                this.isPlaying = false;
                return;
            }

            // ✅ BUG #3 FIX: Schedule cleanup after oscillators have stopped
            // Use slightly longer delay to ensure oscillators are stopped before cleanup
            // Cleanup will only disconnect nodes, not stop oscillators (they're already stopped)
            this._cancelCleanupTimer();
            const cleanupDelay = Math.max(0, (releaseEnd - this.context.currentTime + 0.2) * 1000);
            this._cleanupTimer = setTimeout(() => {
                // Only cleanup if still not playing (prevent race condition with new noteOn)
                if (!this.isPlaying) {
                    this.cleanup();
                }
            }, cleanupDelay);

            this.isPlaying = false;

        } catch (error) {
            // Silently handle - defensive checks should prevent most errors
            this._cancelCleanupTimer();
            this.cleanup();
            this.isPlaying = false;
        }
    }

    /** Everything that makes sound ends at `time`. */
    stopSources(time) {
        this.oscillators.flatMap((osc) => osc?.oscillators || osc || []).forEach((osc) => osc.stop(time));
        this._modulation?.stop(time);
        this._levelSource?.stop(time);
    }

    /** Bring all oscillators to the pitch of a note, over the portamento time. */
    _glideTo(baseFrequency, time) {
        const glide = this.portamento;
        this.oscillators.forEach((osc, i) => {
            if (!osc) return;
            const { octave = 0, semitone = 0 } = this.oscillatorSettings[i];
            const frequency = Math.max(1, baseFrequency * Math.pow(2, octave + semitone / 12));
            if (osc.setFrequency) {
                osc.setFrequency(frequency, time, glide);
            } else if (glide > 0.001) {
                holdParam(osc.frequency, time, this.context.currentTime);
                rampParam(osc.frequency, frequency, time + glide, true);
            } else {
                osc.frequency.setValueAtTime(frequency, time);
            }
        });
    }

    /**
     * ✅ LOOP CONTINUITY: Handle loop restart by cancelling cleanup and resyncing modulators
     * This is called by VASynthInstrument.onLoopRestart()
     * @param {number} loopStartTime - Next loop start time
     */
    onLoopRestart(loopStartTime) {
        // 1. Prevent cleanup! The loop restarted, so this voice (if mono) should stay alive
        // This is the core of the "Handshake" mechanism
        this._cancelCleanupTimer();

        // 2. Resume playing state for mono voices to allow subsequent noteOn/noteOff calls
        // to work correctly on the same voice instance
        if (this.voiceMode === 'mono' && this.oscillators.some(osc => !!osc)) {
            this.isPlaying = true;
        }

        if (import.meta.env.DEV) {
            console.log(`🎹 VASynth.onLoopRestart: cleanup cancelled, isPlaying=${this.isPlaying}`);
        }
    }

    /**
     * Cleanup audio nodes
     */
    cleanup() {
        this._cancelCleanupTimer();
        // ✅ Minimal cleanup - let release envelopes finish naturally
        const now = this.context.currentTime;

        // ✅ BUG #3 FIX: Stop oscillators only if not already stopped
        // Oscillators are already stopped in noteOff() at releaseEnd + 0.1
        // This cleanup is called after that, so oscillators should already be stopped
        this.oscillators.forEach(osc => {
            if (osc) {
                try {
                    // ✅ SUPERSAW: Handle SupersawOscillator
                    if (osc instanceof SupersawOscillator) {
                        osc.stop(now);
                        osc.disconnect();
                    }
                    // ✅ PWM: Handle array of oscillators (PWM mode)
                    else if (Array.isArray(osc)) {
                        osc.forEach(o => {
                            // Only stop if not already stopped (defensive check)
                            if (o && o.context && o.context.state !== 'closed' && o.playbackState !== 'finished') {
                                try {
                                    o.stop(now);
                                } catch (e) {
                                    // Already stopped - ignore
                                }
                            }
                            if (o) {
                                o.disconnect();
                            }
                        });
                    } else {
                        // Normal single oscillator
                        // Only stop if not already stopped (defensive check)
                        if (osc.context && osc.context.state !== 'closed' && osc.playbackState !== 'finished') {
                            try {
                                osc.stop(now);
                            } catch (e) {
                                // Already stopped - ignore
                            }
                        }
                        osc.disconnect();
                    }
                } catch (e) {
                    // Already stopped or disconnected - ignore
                }
            }
        });

        // Disconnect gains
        this.oscillatorGains.forEach(gain => {
            if (gain) {
                try {
                    gain.disconnect();
                } catch (e) { /* ignore */ }
            }
        });

        // Disconnect filter chain (masterGain stays connected to the host graph)
        [this.filter, this.filterEnvGain, this.amplitudeGain].forEach(node => {
            if (node) {
                try {
                    node.disconnect();
                } catch (e) { /* ignore */ }
            }
        });

        if (this.filterDrive) {
            try {
                this.filterDrive.disconnect();
            } catch (e) { /* ignore */ }
        }

        // Stop LFO
        if (this.lfo && this.lfo.isRunning) {
            this.lfo.stop();
        }

        this._pitch?.disconnect();
        this._pitch = null;
        this._modulation?.disconnect();
        this._modulation = null;
        this._levelSource?.stop();
        this._levelSource?.disconnect();
        this._levelSource = null;

        // Reset references (except masterGain which is persistent)
        this.oscillators = [null, null, null];
        this.oscillatorGains = [];
        this.filter = null;
        this.filterEnvGain = null;
        this.amplitudeGain = null;
        this.filterDrive = null;
        this.driveInput?.disconnect();
        this.driveInput = null;
    }

    _cancelCleanupTimer() {
        if (this._cleanupTimer) {
            clearTimeout(this._cleanupTimer);
            this._cleanupTimer = null;
        }
    }

    /**
     * Update oscillator settings
     */
    setOscillator(index, settings) {
        if (index < 0 || index > 2) return;

        const before = this.oscillatorSettings[index] || {};
        const after = this.oscillatorSettings[index] = { ...before, ...settings };
        const changed = Object.keys(after).filter((key) => after[key] !== before[key]);
        if (!changed.length) return;
        // A sounding voice follows its level and fine tuning; anything else is built into the nodes
        const osc = this.oscillators[index];
        if (!osc || !changed.every((key) => ['level', 'detune', 'unisonDetune'].includes(key))) {
            this._restart();
            return;
        }
        const now = this.context.currentTime;
        if (after.level !== before.level) {
            const level = (index === 0 && this._levelSource?.offset) || this.oscillatorGains[index].gain;
            level.setTargetAtTime(after.level, now, 0.015);
        }
        const detune = (after.detune || 0) + this._drift;
        if (osc.setDetune) osc.setDetune(after.unisonDetune ?? 40, detune);
        else if (after.detune !== before.detune) osc.detune.setTargetAtTime(detune, now, 0.015);
    }

    /** New nodes for a change the running ones cannot follow: now for a sounding note, else with the next one. */
    _restart() {
        this.stale = true;
        if (!this.isPlaying || this.currentNote === null) return;
        const note = this.currentNote;
        const vel = this.currentVelocity;
        this.noteOff();
        this.noteOn(note, vel);
    }

    /**
     * Update filter settings
     * ✅ KEY TRACKING: Key tracking is applied per-note in noteOn(), not here
     */
    setFilter(settings) {
        const driveChanged = settings.drive !== undefined &&
            settings.drive !== this.filterSettings.drive;

        this.filterSettings = {
            ...this.filterSettings,
            ...settings
        };

        // ✅ FILTER DRIVE: Update drive curve if drive changed
        if (driveChanged && this.filterDrive && this.filterSettings.drive > 0.001) {
            this.filterDrive.curve = this._createDriveCurve(this.filterSettings.drive);
        }

        if (this.isPlaying && this.filter) {
            if (settings.type !== undefined) {
                this.filter.type = settings.type;
            }
            if (settings.cutoff !== undefined) {
                // Moved as an interval from where the note began: the envelope and the key tracking go on underneath
                const cents = 1200 * Math.log2(Math.max(20, settings.cutoff) / Math.max(20, this._noteCutoff));
                this.filter.detune.setTargetAtTime(cents, this.context.currentTime, 0.015);
            }
            if (settings.resonance !== undefined) {
                this.filter.Q.setTargetAtTime(settings.resonance, this.context.currentTime, 0.015);
            }

            // ✅ FILTER DRIVE: If drive changed significantly, restart note to apply drive node
            // Drive node is created in noteOn(), so we need to restart to apply changes
            if (driveChanged && !this.filterDrive) this._restart();
        } else if (driveChanged) {
            this.stale = true;
        }
    }

    /**
     * Update filter envelope
     */
    setFilterEnvelope(params) {
        this.filterEnvelope.setParams(params);
    }

    /**
     * Update amplitude envelope
     */
    setAmplitudeEnvelope(params) {
        this.amplitudeEnvelope.setParams(params);
    }

    /**
     * Update LFO settings
     */
    setLFO(settings) {
        this.lfo.setSettings(settings);
    }

    updateBPM(bpm) {
        this.bpm = bpm;
        this.lfo.updateBPM(bpm);
        this._modulation?.setLfo(0, this.lfo);
    }

    /**
     * Set master volume
     */
    setMasterVolume(volume) {
        this.masterVolume = Math.max(0, Math.min(1, volume));

        if (this.masterGain) {
            this.masterGain.gain.setValueAtTime(
                this.masterVolume,
                this.context.currentTime
            );
        }
    }

    /**
     * Get current settings as preset
     */
    getPreset() {
        return {
            oscillators: this.oscillatorSettings,
            filter: this.filterSettings,
            filterEnvelope: this.filterEnvelope.getSettings(),
            amplitudeEnvelope: this.amplitudeEnvelope.getSettings(),
            lfo: this.lfo.getSettings(),
            lfoTarget: this.lfoTarget, // ✅ LFO TARGET: Save target in preset
            masterVolume: this.masterVolume
        };
    }

    setVoicing(voicing = VOICING) {
        if (voicing !== this.voicing) this.stale = true;
        this.voicing = this.filterEnvelope.voicing = voicing;
    }

    /**
     * Load preset
     */
    loadPreset(preset) {
        this.setVoicing(preset.voicing);

        if (preset.oscillators) {
            preset.oscillators.forEach((osc, i) => {
                this.setOscillator(i, osc);
            });
        }

        if (preset.filter) {
            this.setFilter(preset.filter);
        }

        if (preset.filterEnvelope) {
            this.setFilterEnvelope(preset.filterEnvelope);
        }

        if (preset.amplitudeEnvelope) {
            this.setAmplitudeEnvelope(preset.amplitudeEnvelope);
        }

        if (preset.lfo) {
            this.setLFO(preset.lfo);
        }

        // ✅ LFO TARGET: Load LFO target from preset
        if (preset.lfoTarget !== undefined) {
            this.lfoTarget = preset.lfoTarget;
        }

        if (preset.masterVolume !== undefined) {
            this.setMasterVolume(preset.masterVolume);
        }

        // ✅ Load voice mode settings
        if (preset.voiceMode !== undefined) {
            this.voiceMode = preset.voiceMode;
        }

        if (preset.portamento !== undefined) {
            this.portamento = preset.portamento;
        }

        if (preset.legato !== undefined) {
            this.legato = preset.legato;
        }

        if (preset.unison !== undefined) {
            this.unison = preset.unison;
        }

        if (preset.unisonDetune !== undefined) {
            this.unisonDetune = preset.unisonDetune;
        }

        if (preset.unisonSpread !== undefined) {
            this.unisonSpread = preset.unisonSpread;
        }

        if (Array.isArray(preset.modulationMatrix)) {
            this.updateParameters({ modulationMatrix: preset.modulationMatrix });
        }
    }

    /**
     * Update parameters in real-time
     * Called when user changes parameters in the editor
     */
    updateParameters(params) {
        // Update filter envelope
        if (params.filterEnvelope) {
            this.setFilterEnvelope(params.filterEnvelope);
        }

        // Update amplitude envelope
        if (params.amplitudeEnvelope) {
            this.setAmplitudeEnvelope(params.amplitudeEnvelope);
        }

        // Update oscillator settings
        if (params.oscillatorSettings) {
            this.oscillatorSettings = params.oscillatorSettings;
        }

        // Update filter settings
        if (params.filterSettings) {
            this.setFilter(params.filterSettings);
        }

        // ✅ LFO PLAYBACK: Update LFO settings
        if (params.lfo1) {
            // ✅ TEMPO SYNC: Include BPM in LFO settings if tempo sync is enabled
            const lfoSettings = { ...params.lfo1 };
            if (lfoSettings.tempoSync && this.bpm) {
                lfoSettings.bpm = this.bpm;
            }

            this.setLFO(lfoSettings);
            this._modulation?.setLfo(0, this.lfo);

            // ✅ LFO TARGET: Update LFO target if provided
            if (params.lfo1.target !== undefined) {
                this.lfoTarget = params.lfo1.target;
            }

            // ✅ LFO PLAYBACK: Reconnect LFO if playing (with new target)
            if (this.isPlaying && this.lfo && this.lfo.isRunning) {
                // Disconnect all old connections
                this.lfo.connectedParams.forEach(param => {
                    this.lfo.disconnect(param);
                });

                // Reconnect with new target and settings
                if (this.lfo.frequency > 0 && this.lfo.depth > 0) {
                    const target = this.lfoTarget || 'filter.cutoff';
                    let targetParam = null;
                    let modulationAmount = 0;

                    switch (target) {
                        case 'filter.cutoff':
                            if (this.filter) {
                                targetParam = this.filter.frequency;
                                const baseCutoff = this.filterSettings.cutoff;
                                modulationAmount = this.lfo.depth * baseCutoff * 0.5;
                            }
                            break;

                        case 'filter.resonance':
                            if (this.filter) {
                                targetParam = this.filter.Q;
                                const baseResonance = this.filterSettings.resonance;
                                modulationAmount = this.lfo.depth * baseResonance * 0.5;
                            }
                            break;

                        case 'osc.level':
                            if (this.oscillatorGains[0]) {
                                targetParam = this.oscillatorGains[0].gain;
                                modulationAmount = this.lfo.depth * 0.5;
                            }
                            break;

                        case 'osc.detune':
                            if (this.oscillators[0] && !Array.isArray(this.oscillators[0])) {
                                targetParam = this.oscillators[0].detune;
                                modulationAmount = this.lfo.depth * 50;
                            }
                            break;

                        case 'osc.pitch':
                            if (this.oscillators[0] && !Array.isArray(this.oscillators[0])) {
                                targetParam = this.oscillators[0].frequency;
                                const baseFreq = this.oscillators[0].frequency.value;
                                modulationAmount = this.lfo.depth * baseFreq * 0.1;
                            }
                            break;
                    }

                    if (targetParam) {
                        this.lfo.connect(targetParam, modulationAmount);
                    }
                }
            }
        }

        // Update master volume
        if (params.masterVolume !== undefined) {
            this.masterVolume = params.masterVolume;
            if (this.masterGain) {
                this.masterGain.gain.setValueAtTime(
                    params.masterVolume,
                    this.context.currentTime
                );
            }
        }

        // Update voice mode settings
        if (params.voiceMode !== undefined) {
            this.voiceMode = params.voiceMode;
        }

        if (params.portamento !== undefined) {
            this.portamento = params.portamento;
        }

        if (params.legato !== undefined) {
            this.legato = params.legato;
        }

        // ✅ MODULATION MATRIX: Update modulation slots
        if (params.modulationMatrix && Array.isArray(params.modulationMatrix)) {
            this.modulationMatrix = this._normalizeModulationMatrix(params.modulationMatrix);
            const followed = this._modulation ? this._modulation.setSlots(this.modulationMatrix) : this.modulationMatrix.length === 0;
            if (!followed) this.stale = true;
        }
    }

    _normalizeModulationMatrix(matrix) {
        return matrix
            .filter(Boolean)
            .map((slot) => {
                const destination = slot.destination || slot.target;
                if (!slot.source || !destination) {
                    return null;
                }

                return {
                    id: slot.id || `mod_${Date.now()}`,
                    source: slot.source,
                    destination,
                    target: slot.target ?? destination,
                    amount: slot.amount ?? 0,
                    curve: slot.curve || 'linear',
                    enabled: slot.enabled !== false
                };
            })
            .filter((slot) => slot && slot.enabled);
    }

    /**
     * ✅ FILTER DRIVE: Create waveshaping curve for saturation
     * 
     * @param {number} drive - Drive amount (0-1)
     * @returns {Float32Array} WaveShaper curve
     */
    _createDriveCurve(drive) {
        const key = `${driveRoom(this.driveVoicing)} ${drive}`;
        if (driveCurves.has(key)) return driveCurves.get(key);

        // Odd length ensures exact 0.0 input maps to the center index (zero DC offset!)
        const room = driveRoom(this.driveVoicing); // see novaDrive.js
        const samples = 4096 * room + 1;
        const curve = new Float32Array(samples);
        const mid = (samples - 1) >> 1;

        // Soft saturation curve (tanh-like)
        // Drive controls the amount of saturation
        // Higher drive = more distortion
        for (let i = 0; i < samples; i++) {
            const x = ((i * 2) / (samples - 1) - 1) * room;
            const driveAmount = drive * 3; // Scale drive (0-3)

            // Soft saturation using tanh
            // Drive amount controls how much saturation is applied
            const saturated = Math.tanh(x * (1 + driveAmount));

            // Mix between original and saturated signal
            const mix = drive; // 0 = original, 1 = fully saturated
            curve[i] = x * (1 - mix) + saturated * mix;
        }
        curve[mid] = 0;

        if (driveCurves.size > 100) driveCurves.clear(); // a turned dial leaves one for every step
        driveCurves.set(key, curve);
        return curve;
    }

    /**
     * Dispose synth - IMMEDIATE cleanup (no release envelope)
     */
    dispose() {
        // ✅ CRITICAL FIX: Direct cleanup without noteOff to prevent stuck notes
        // noteOff() uses setTimeout which delays cleanup - we need IMMEDIATE stop
        this.cleanup(); // Stop oscillators NOW
        this.lfo.dispose();
        this.isPlaying = false;
    }
}
