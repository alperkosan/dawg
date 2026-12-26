/**
 * ZenithSynth - Premium Virtual Analog Synthesizer
 * 
 * Features:
 * - 4 Oscillators (VA waveforms + PWM + Supersaw + Noise)
 * - Advanced Filter (10+ types, drive, key tracking)
 * - 4 LFOs (tempo-synced)
 * - Modulation Matrix (16 slots)
 * - DAHDSR Envelopes (Filter + Amplitude)
 * - Built-in Effects
 */

import { ADSREnvelope } from './ADSREnvelope.js';
import { LFO } from './LFO.js';
import { noteLevels, playedLevels, VoiceModulation, clampedValue, usable } from './modulation/VoiceModulation.js';
import { MorphOscillator } from './MorphOscillator.js';
import { SupersawOscillator } from './SupersawOscillator.js';
import { applyWaveformToOscillator, getCachedNoiseBuffer, startPitch } from './WavetableBank.js';
import { noteRandom } from './noteRandom.js';
import { VoicePitch, releaseStretch } from '../instruments/voicePitch.js';
import { holdParam, rampParam } from '../utils/paramRamp.js';

// Module-level drive curve cache (prevents allocating a 1024-float Float32Array on every noteOn)
const zenithDriveCurveCache = new Map();

/** The native oscillators behind whatever makes up one of the four slots. */
const inside = (osc) => (Array.isArray(osc) ? osc : osc?.oscillators || (osc ? [osc] : []));
const isNoise = (waveform) => waveform === 'noise' || waveform === 'pink_noise';
// Changes to these need new nodes, so a held voice cannot follow them
const BUILT_IN = ['enabled', 'waveform', 'waveformB', 'unisonVoices', 'unisonSpread', 'pulseWidth'];
const SMOOTH = 0.015;

export class ZenithSynth {
    constructor(audioContext, bpm = 120) {
        this.context = audioContext;
        this.isPlaying = false;
        this.bpm = bpm;

        // Audio nodes
        this.oscillators = [null, null, null, null]; // 4 oscillators
        this.oscillatorGains = [];
        this.filter = null;
        this.filter2 = null; // 2nd stage for true 24dB/oct cascaded filtering
        this.filterDrive = null;
        this.amplitudeGain = null;
        this.fmOsc = null;
        this.fmGain = null;
        this.transientNodes = [];
        this.driveInput = null;
        this._levelSources = [];
        this._drift = 0;
        this.number = 0; // which note of the song this is, see noteRandom
        this.voicing = 1; // see synthPatch.js
        this._noteCutoff = 2000;
        this._restCutoff = 2000;

        // Master gain
        this.masterGain = this.context.createGain();
        this.masterGain.gain.setValueAtTime(0.7, this.context.currentTime);

        // Optional per-voice 2-Op FM & Attack Transient layers (Nexus / Zenology punch & glass)
        this.fmSettings = {
            enabled: false,
            ratio: 2.0,       // Harmonic ratio relative to base note (e.g., 2, 3.5, 7, 14)
            depth: 0,         // Peak modulation index in Hz multiplier (0 - 6)
            decay: 0.35,      // Exponential decay time of FM shimmer (seconds)
            sustain: 0.08,    // Residual FM depth ratio (0 - 1)
            waveform: 'sine',
            targetOsc: 0
        };

        this.transientSettings = {
            enabled: false,
            type: 'click',    // 'click' | 'hammer' | 'mallet' | 'pick' | 'breath'
            level: 0.2,       // 0 - 1
            decay: 0.028,     // seconds
            freq: 2600,       // resonant bandpass center Hz
            q: 2.2
        };

        // Envelopes (DAHDSR)
        this.filterEnvelope = new ADSREnvelope(audioContext);
        this.amplitudeEnvelope = new ADSREnvelope(audioContext);

        // LFO settings, created when a sound first has any; the routes themselves are built per note
        this._lfos = null;
        this.modSlots = [];
        this._modulation = null;
        // Set when a change cannot reach the nodes that are already running (matters for mono, which keeps them)
        this.stale = false;

        // Synth parameters
        this.masterVolume = 0.7;
        this._cleanupTimer = null;
        this.lowLoadMode = false;

        // Voice mode
        this.voiceMode = 'poly'; // 'mono' or 'poly'
        this.portamento = 0.0;
        this.legato = false;
        this.lastPlayedFreq = null;

        // 4 Oscillator settings
        this.oscillatorSettings = [
            {
                enabled: true,
                waveform: 'sawtooth',
                detune: 0,
                octave: 0,
                level: 0.25,
                pulseWidth: 0.5,
                unisonVoices: 1,
                unisonDetune: 0,
                unisonSpread: 0
            },
            {
                enabled: true,
                waveform: 'sawtooth',
                detune: -7,
                octave: 0,
                level: 0.25,
                pulseWidth: 0.5,
                unisonVoices: 1,
                unisonDetune: 0,
                unisonSpread: 0
            },
            {
                enabled: false,
                waveform: 'square',
                detune: 0,
                octave: -1,
                level: 0.25,
                pulseWidth: 0.5,
                unisonVoices: 1,
                unisonDetune: 0,
                unisonSpread: 0
            },
            {
                enabled: false,
                waveform: 'sine',
                detune: 0,
                octave: 0,
                level: 0.25,
                pulseWidth: 0.5,
                unisonVoices: 1,
                unisonDetune: 0,
                unisonSpread: 0
            }
        ];

        // Advanced Filter settings
        this.filterSettings = {
            type: 'lowpass',      // lowpass, highpass, bandpass, notch, lowpass24, highpass24
            cutoff: 2000,
            resonance: 1,
            envelopeAmount: 2000,
            velocitySensitivity: 0.5,
            keyTracking: 0,       // 0-1
            drive: 0              // 0-1
        };

        // Current note info
        this.currentNote = null;
        this.currentVelocity = 100;
        this.currentBaseFrequency = 0;
    }

    get lfos() {
        if (!this._lfos) {
            this._lfos = [
                new LFO(this.context),
                new LFO(this.context),
                new LFO(this.context),
                new LFO(this.context)
            ];
        }
        return this._lfos;
    }

    set lfos(value) {
        this._lfos = value;
    }

    /**
     * Calculate frequency from MIDI note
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

        const levels = noteLevels(velocity, extendedParams || {});

        const baseFrequency = this.midiToFrequency(midiNote);
        this.currentBaseFrequency = baseFrequency;

        // Monophonic mode: reuse the live mono voice seamlessly even during/after release
        // (avoids synchronous cleanup() hard-cutting a ringing 808 sub-bass waveform 200ms early!)
        const hasLiveMonoNodes = this.voiceMode === 'mono' &&
            this.oscillators &&
            this.oscillators.some(osc => osc !== null && osc !== undefined) &&
            this.amplitudeGain &&
            this.filter;

        if (hasLiveMonoNodes) {
            const glideTime = this.portamento;
            const holdAndGlideFreq = (freqParam, targetFreq) => {
                if (glideTime > 0.001) {
                    holdParam(freqParam, time, this.context.currentTime);
                    rampParam(freqParam, Math.max(1, targetFreq), time + glideTime, true);
                } else {
                    freqParam.setValueAtTime(Math.max(1, targetFreq), time);
                }
            };

            this.oscillators.forEach((osc, i) => {
                if (!osc) return;

                const settings = this.oscillatorSettings[i];
                const octaveMultiplier = Math.pow(2, settings.octave || 0);
                const semiMultiplier = settings.semitone ? Math.pow(2, settings.semitone / 12) : 1;
                const targetFreq = baseFrequency * octaveMultiplier * semiMultiplier;

                if (Array.isArray(osc)) {
                    osc.forEach(o => holdAndGlideFreq(o.frequency, targetFreq));
                } else if (osc.setFrequency) {
                    // Supersaw oscillator
                    osc.setFrequency(targetFreq, time, glideTime);
                } else if (osc.frequency) {
                    holdAndGlideFreq(osc.frequency, targetFreq);
                }
            });

            if (this.fmOsc) {
                const carrier = baseFrequency * Math.pow(2, this.oscillatorSettings[this.fmSettings.targetOsc ?? 0]?.octave || 0);
                holdAndGlideFreq(this.fmOsc.frequency, carrier * (this.fmSettings.ratio || 2.0));
            }

            // Retrigger envelopes if not legato OR if voice was released (click-free via cancelAndHoldAtTime)
            const shouldRetrigger = !this.legato || !this.isPlaying || (this.amplitudeEnvelope && this.amplitudeEnvelope.isReleased);

            this.currentNote = midiNote;
            if (!shouldRetrigger) this._aimCutoff(time);
            else {
                if (this.fmGain) this._strikeFM(time, baseFrequency, velocity);
                this._strike(time, baseFrequency, velocity);
                this._modulation?.retrigger(time, velocity, levels);
                const baseCutoff = this._startCutoff(time);
                const filterEnvAmount = this.filterSettings.envelopeAmount;
                const peakCutoff = Math.max(20, Math.min(20000, baseCutoff + filterEnvAmount));

                this.filterEnvelope.triggerExponential(
                    this.filter.frequency,
                    time,
                    baseCutoff,
                    peakCutoff,
                    velocity
                );
                if (this.filter2) {
                    this.filterEnvelope.triggerExponential(
                        this.filter2.frequency,
                        time,
                        baseCutoff,
                        peakCutoff,
                        velocity
                    );
                }

                this.amplitudeEnvelope.trigger(
                    this.amplitudeGain.gain,
                    time,
                    1.0,
                    velocity
                );
            }

            this._pitch?.note(time, extendedParams?.wheel, extendedParams?.slide);
            this.isPlaying = true;
            this.currentVelocity = velocity;
            this.lastPlayedFreq = baseFrequency;
            return;
        }

        // Polyphonic mode or first note
        const isInCleanupPhase = !this.isPlaying &&
            this.oscillators &&
            this.oscillators.some(osc => osc !== null && osc !== undefined);
        const verbose = import.meta.env.DEV && typeof window !== 'undefined' && Boolean(window.verboseLogging);
        if (isInCleanupPhase) {
            if (verbose) console.log(`🎹 ZenithSynth: In cleanup phase, performing cleanup before new note.`);
            this.cleanup();
        } else if (this.isPlaying) {
            if (verbose) console.log(`🎹 ZenithSynth: Polyphonic mode, stopping previous note before new note.`);
            this.noteOff(time);
            this._cancelCleanupTimer();
        } else {
            if (verbose) console.log(`🎹 ZenithSynth: First note or polyphonic mode, creating new voice.`);
        }

        this.currentNote = midiNote;
        this.currentVelocity = velocity;
        this.lastPlayedFreq = baseFrequency;

        // Create oscillators (supports standard waves, 18 custom wavetables, true Fourier PWM, unison on ANY wave, and cached noise)
        const routed = new Set(usable(this.modSlots).map((s) => s.destination));
        const random = noteRandom(this.number, midiNote);
        const polyDrift = this.voiceMode === 'poly' ? (random() - 0.5) * 3.2 : 0;
        this._drift = polyDrift;

        this.oscillatorSettings.forEach((settings, i) => {
            if (!settings.enabled) return;

            const octaveMultiplier = Math.pow(2, settings.octave || 0);
            const semiMultiplier = settings.semitone ? Math.pow(2, settings.semitone / 12) : 1;
            const frequency = baseFrequency * octaveMultiplier * semiMultiplier;
            const detuneWithDrift = (settings.detune || 0) + polyDrift;

            // Noise layer (uses cached stereo noise buffer — zero per-note allocation!)
            if (isNoise(settings.waveform)) {
                // Skip ultra-subtle ambience noise layers in Low Load mode to save BufferSource nodes
                if (this.lowLoadMode && (settings.level || 0) < 0.05) return;
                const noiseBuffer = getCachedNoiseBuffer(
                    this.context,
                    settings.waveform === 'pink_noise' ? 'pink' : 'white'
                );
                const noiseSource = this.context.createBufferSource();
                noiseSource.buffer = noiseBuffer;
                noiseSource.loop = true;

                const oscGain = this.context.createGain();
                oscGain.gain.setValueAtTime(settings.level, time);

                noiseSource.connect(oscGain);
                noiseSource.start(time);

                this.oscillators[i] = noiseSource;
                this.oscillatorGains[i] = oscGain;
            }
            // Two waveforms with a position between them
            else if (settings.waveformB) {
                const voices = settings.unisonVoices || 1;
                const morph = new MorphOscillator(this.context, frequency, {
                    waveform: settings.waveform,
                    waveformB: settings.waveformB,
                    morph: settings.morph || 0,
                    moving: routed.has(`osc.${i + 1}.morph`),
                    eager: routed.has(`osc.${i + 1}.morph`) || routed.has(`osc.${i + 1}.detune`) || (this.fmSettings.enabled && (this.fmSettings.targetOsc ?? 0) === i),
                    voices: this.lowLoadMode ? Math.min(voices, 2) : voices,
                    detune: settings.unisonDetune || 0,
                    spread: settings.unisonSpread || 0,
                    pulseWidth: settings.pulseWidth ?? 0.5,
                    baseDetune: detuneWithDrift,
                    random
                });
                const oscGain = this.context.createGain();
                oscGain.gain.setValueAtTime(settings.level, time);
                morph.output.connect(oscGain);
                morph.start(time);

                this.oscillators[i] = morph;
                this.oscillatorGains[i] = oscGain;
            }
            // Supersaw OR multi-voice Stereo Unison on ANY wavetable/waveform
            else if (settings.waveform === 'supersaw' || (settings.unisonVoices && settings.unisonVoices > 1)) {
                const rawUnison = settings.unisonVoices || 7;
                // Cap unison voices in Low Load (max 2 instead of 5-7) to slash per-chord Oscillator+StereoPanner load
                const effectiveUnison = this.lowLoadMode ? Math.min(rawUnison, 2) : rawUnison;
                const unison = new SupersawOscillator(
                    this.context,
                    frequency,
                    {
                        voices: effectiveUnison,
                        detune: settings.unisonDetune ?? 35,
                        spread: settings.unisonSpread ?? 65,
                        waveform: settings.waveform,
                        pulseWidth: settings.pulseWidth ?? 0.5,
                        baseDetune: detuneWithDrift,
                        random
                    }
                );

                const oscGain = this.context.createGain();
                oscGain.gain.setValueAtTime(settings.level, time);

                unison.output.connect(oscGain);
                unison.start(time);

                this.oscillators[i] = unison;
                this.oscillatorGains[i] = oscGain;
            }
            // Single oscillator (standard waveforms, 18 custom PeriodicWave wavetables, or true Fourier PWM)
            else {
                const osc = this.context.createOscillator();
                applyWaveformToOscillator(osc, this.context, settings.waveform, settings.pulseWidth ?? 0.5);
                startPitch(osc, frequency, time);
                osc.detune.setValueAtTime(detuneWithDrift, time);

                const oscGain = this.context.createGain();
                oscGain.gain.setValueAtTime(settings.level, time);

                osc.connect(oscGain);
                osc.start(time);

                this.oscillators[i] = osc;
                this.oscillatorGains[i] = oscGain;
            }
        });

        // 2-Operator FM Modulator (adds Nexus / Zenology glass, Rhodes bell tine, kalimba & digital sparkle)
        if (this.fmSettings && this.fmSettings.enabled && this.fmSettings.depth > 0.001) {
            const targetIdx = this.fmSettings.targetOsc ?? 0;
            const carrierOsc = this.oscillators[targetIdx];
            // Unison stacks stay clean: FM drives single oscillators only
            const carriers = carrierOsc instanceof MorphOscillator
                ? (carrierOsc.voices === 1 ? carrierOsc.oscillators : [])
                : (carrierOsc?.frequency ? [carrierOsc] : []);
            if (carriers.length) {
                const fmOsc = this.context.createOscillator();
                applyWaveformToOscillator(fmOsc, this.context, this.fmSettings.waveform || 'sine', 0.5);
                const carrierFreq = baseFrequency * Math.pow(2, this.oscillatorSettings[targetIdx]?.octave || 0);
                startPitch(fmOsc, carrierFreq * (this.fmSettings.ratio || 2.0), time);

                this.fmGain = this.context.createGain();
                this._strikeFM(time, baseFrequency, velocity);

                fmOsc.connect(this.fmGain);
                carriers.forEach((osc) => this.fmGain.connect(osc.frequency));
                fmOsc.start(time);
                this.fmOsc = fmOsc;
            }
        }

        // Create Filter (with TRUE 24dB/oct cascaded 2nd stage when type includes '24')
        const is24dB = typeof this.filterSettings.type === 'string' && this.filterSettings.type.includes('24');
        const biquadType = is24dB ? this.filterSettings.type.replace('24', '') : this.filterSettings.type;

        this.filter = this.context.createBiquadFilter();
        this.filter.type = biquadType;
        this.filter.Q.setValueAtTime(is24dB ? Math.max(0.5, this.filterSettings.resonance * 0.72) : this.filterSettings.resonance, time);

        const baseCutoff = this._startCutoff(time);
        this.filter.frequency.setValueAtTime(baseCutoff, time);

        if (is24dB) {
            this.filter2 = this.context.createBiquadFilter();
            this.filter2.type = biquadType;
            this.filter2.Q.setValueAtTime(Math.max(0.5, this.filterSettings.resonance * 0.72), time);
            this.filter2.frequency.setValueAtTime(baseCutoff, time);
        } else {
            this.filter2 = null;
        }

        // Create amplitude gain
        this.amplitudeGain = this.context.createGain();
        this.amplitudeGain.gain.setValueAtTime(0, time);

        // Filter drive (cached curve; preserve exact preset gain staging, reserve heavy 2x FIR oversampling for strong drive > 0.35)
        const driveRouted = routed.has('filter.drive');
        if ((this.filterSettings.drive > 0.001 || driveRouted) && !this.lowLoadMode) {
            this.filterDrive = this.context.createWaveShaper();
            this.filterDrive.curve = this._createDriveCurve(driveRouted ? Math.max(0.15, this.filterSettings.drive) : this.filterSettings.drive);
            this.filterDrive.oversample = this.filterSettings.drive > 0.35 ? '2x' : 'none';

            // A routed drive pushes the sound harder into the same curve
            this.driveInput = driveRouted ? this.context.createGain() : null;
            this.driveInput?.connect(this.filterDrive);
            this.oscillatorGains.forEach(oscGain => {
                if (oscGain) oscGain.connect(this.driveInput || this.filterDrive);
            });
            this.filterDrive.connect(this.filter);
        } else {
            this.oscillatorGains.forEach(oscGain => {
                if (oscGain) oscGain.connect(this.filter);
            });
        }

        if (this.filter2) {
            this.filter.connect(this.filter2);
            this.filter2.connect(this.amplitudeGain);
        } else {
            this.filter.connect(this.amplitudeGain);
        }
        this.amplitudeGain.connect(this.masterGain);

        this._strike(time, baseFrequency, velocity);

        // Trigger envelopes
        const filterEnvAmount = this.filterSettings.envelopeAmount;
        const peakCutoff = Math.max(20, Math.min(20000, baseCutoff + filterEnvAmount));

        this.filterEnvelope.triggerExponential(
            this.filter.frequency,
            time,
            baseCutoff,
            peakCutoff,
            velocity
        );
        if (this.filter2) {
            this.filterEnvelope.triggerExponential(
                this.filter2.frequency,
                time,
                baseCutoff,
                peakCutoff,
                velocity
            );
        }

        this.amplitudeEnvelope.trigger(
            this.amplitudeGain.gain,
            time,
            1.0,
            velocity
        );

        this._pitch = new VoicePitch(this.context, [...this.oscillators.flatMap(inside), this.fmOsc].map((o) => o?.detune));
        this._pitch.note(time, extendedParams?.wheel, extendedParams?.slide);

        this.stale = false;
        if (routed.size > 0) {
            this._levelSources = this.oscillatorGains.map((gain, i) => (
                gain && routed.has(`osc.${i + 1}.level`)
                    ? clampedValue(this.context, this.oscillatorSettings[i].level, time, [[gain.gain, [0, 0, 1]]])
                    : null
            ));
            this._modulation = new VoiceModulation(this.context, {
                time, velocity, levels,
                slots: this.modSlots,
                lfos: this.lfos,
                envelopes: { env_1: this.filterEnvelope, env_2: this.amplitudeEnvelope },
                targets: this._modulationTargets()
            });
        }

        this.isPlaying = true;
    }

    /**
     * Stop playing
     */
    noteOff(stopTime = null, releaseVelocity = null) {
        if (!this.isPlaying) return;

        const time = stopTime !== null ? stopTime : this.context.currentTime;

        try {
            const safeBaseCutoff = Math.max(20, this._restCutoff || 200);
            if (this.filterEnvelope && this.filter && this.filter.frequency) {
                this.filterEnvelope.release(this.filter.frequency, time, null, safeBaseCutoff);
                if (this.filter2 && this.filter2.frequency) {
                    this.filterEnvelope.release(this.filter2.frequency, time, null, safeBaseCutoff);
                }
            }

            let releaseEnd = time + 0.5;
            if (this.amplitudeEnvelope && this.amplitudeGain && this.amplitudeGain.gain) {
                releaseEnd = this.amplitudeEnvelope.release(this.amplitudeGain.gain, time, null, 0, releaseStretch(releaseVelocity));
            }

            this._modulation?.release(time);

            // In mono mode, keep oscillators alive at gain=0 so subsequent notes glide/retrigger
            // seamlessly without hard-cutting a ringing release tail or reallocating nodes.
            if (this.voiceMode === 'mono') {
                this.isPlaying = false;
                return;
            }

            // Stop oscillators (polyphonic voice)
            const stopAt = releaseEnd + 0.1;
            this.stopsAt = stopAt;
            this.oscillators.forEach((osc) => {
                if (osc) {
                    try {
                        if (Array.isArray(osc)) {
                            osc.forEach(o => o && o.stop(stopAt));
                        } else if (osc.stop) {
                            osc.stop(stopAt);
                        }
                    } catch (e) {
                        // Already stopped
                    }
                }
            });

            if (this.fmOsc) {
                try { this.fmOsc.stop(stopAt); } catch { /* ignore */ }
            }

            this._modulation?.stop(stopAt);
            this._levelSources.forEach((source) => source?.stop(stopAt));

            // ✅ OFFLINE RENDER FIX: Don't use setTimeout for cleanup in offline context
            // The virtual clock moves too fast, causing premature cleanup/silence.
            if (this.context instanceof (window.OfflineAudioContext || window.webkitOfflineAudioContext)) {
                this.isPlaying = false;
                return;
            }

            // Schedule cleanup for real-time
            this._cancelCleanupTimer();
            const cleanupDelay = Math.max(0, (releaseEnd - this.context.currentTime + 0.2) * 1000);
            this._cleanupTimer = setTimeout(() => {
                if (!this.isPlaying) {
                    this.cleanup();
                }
            }, cleanupDelay);

            this.isPlaying = false;
        } catch (error) {
            this._cancelCleanupTimer();
            this.cleanup();
            this.isPlaying = false;
        }
    }

    /**
     * Click-free fast fade-out used for voice stealing (bypasses multi-second release tails
     * without letting noteOff cancel the fast ramp).
     */
    fastStop(stopTime = null, fadeSec = 0.035) {
        const now = this.context.currentTime;
        const startAt = Math.max(now, stopTime !== null ? stopTime : now);
        const endAt = startAt + Math.max(0.01, fadeSec);

        try {
            if (this.amplitudeGain?.gain) {
                const g = this.amplitudeGain.gain;
                holdParam(g, startAt, now);
                rampParam(g, 0, endAt);
            }

            const stopAt = endAt + 0.01;
            this.oscillators.forEach((osc) => {
                if (!osc) return;
                try {
                    if (Array.isArray(osc)) {
                        osc.forEach(o => o && o.stop(stopAt));
                    } else if (osc.stop) {
                        osc.stop(stopAt);
                    }
                } catch { /* already stopped */ }
            });
            if (this.fmOsc) {
                try { this.fmOsc.stop(stopAt); } catch { /* ignore */ }
            }
            this._modulation?.stop(stopAt);
            this._levelSources.forEach((source) => source?.stop(stopAt));
            this.isPlaying = false;
        } catch {
            this.cleanup();
            this.isPlaying = false;
        }
    }

    /**
     * ✅ LOOP CONTINUITY: Handle loop restart by cancelling cleanup and maintaining mono state
     * This is called by ZenithSynthInstrument.onLoopRestart()
     */
    onLoopRestart(loopStartTime) {
        // 1. Prevent cleanup! The loop restarted, so this voice should stay alive
        this._cancelCleanupTimer();

        // 2. Resume playing state for mono voices to allow subsequent noteOn/noteOff calls
        // to work correctly on the same voice instance during the handshake
        if (this.voiceMode === 'mono' && this.oscillators.some(osc => !!osc)) {
            this.isPlaying = true;
        }

        if (import.meta.env.DEV) {
            console.log(`🎹 ZenithSynth.onLoopRestart: cleanup cancelled, isPlaying=${this.isPlaying}`);
        }
    }

    /**
     * Cleanup audio nodes
     */
    cleanup() {
        this._cancelCleanupTimer();

        // Disconnect and stop oscillators
        this.oscillators.forEach((osc, i) => {
            if (osc) {
                try {
                    // ✅ SAFETY: Explicitly stop oscillators in cleanup
                    // Just disconnecting might leave them running in background
                    if (Array.isArray(osc)) {
                        osc.forEach(o => {
                            if (o) {
                                try { o.disconnect(); } catch (e) { }
                                try { o.stop(); } catch (e) { }
                            }
                        });
                    } else {
                        try { osc.disconnect(); } catch (e) { }
                        if (osc.stop) {
                            try { osc.stop(); } catch (e) { }
                        }
                    }
                } catch (e) {
                    // Already stopped/disconnected
                }
            }
        });

        // Disconnect gains
        this.oscillatorGains.forEach(gain => {
            if (gain) {
                try {
                    gain.disconnect();
                } catch (e) {
                    // Already disconnected
                }
            }
        });

        // Disconnect filter
        if (this.filter) {
            try { this.filter.disconnect(); } catch (e) { /* Already disconnected */ }
        }
        if (this.filter2) {
            try { this.filter2.disconnect(); } catch (e) { /* Already disconnected */ }
        }
        if (this.fmOsc) {
            try { this.fmOsc.disconnect(); } catch (e) { /* ignore */ }
            try { this.fmOsc.stop(); } catch (e) { /* ignore */ }
        }
        if (this.fmGain) {
            try { this.fmGain.disconnect(); } catch (e) { /* ignore */ }
        }
        if (Array.isArray(this.transientNodes)) {
            this.transientNodes.forEach((n) => {
                try { n.disconnect(); } catch { /* ignore */ }
                if (n.stop) { try { n.stop(); } catch { /* ignore */ } }
            });
        }

        if (this.filterDrive) {
            try { this.filterDrive.disconnect(); } catch (e) { /* Already disconnected */ }
        }

        if (this.amplitudeGain) {
            try { this.amplitudeGain.disconnect(); } catch (e) { /* Already disconnected */ }
        }

        this.driveInput?.disconnect();
        this._modulation?.disconnect();
        this._pitch?.disconnect();
        this._levelSources.forEach((source) => {
            source?.stop();
            source?.disconnect();
        });

        // Clear references
        this.oscillators = [null, null, null, null];
        this.oscillatorGains = [];
        this.filter = null;
        this.filter2 = null;
        this.filterDrive = null;
        this.amplitudeGain = null;
        this.fmOsc = null;
        this.fmGain = null;
        this.transientNodes = [];
        this.driveInput = null;
        this._modulation = null;
        this._pitch = null;
        this._levelSources = [];
    }

    /**
     * Cancel cleanup timer
     */
    _cancelCleanupTimer() {
        if (this._cleanupTimer) {
            clearTimeout(this._cleanupTimer);
            this._cleanupTimer = null;
        }
    }

    /**
     * Create (or retrieve cached) drive curve for filter saturation
     */
    _createDriveCurve(amount) {
        const key = Math.round(Math.max(0, Math.min(1, amount)) * 100);
        let curve = zenithDriveCurveCache.get(key);
        if (curve) return curve;

        // Odd length ensures exact 0.0 input maps to center index 512 (zero DC offset!)
        const samples = 1025;
        curve = new Float32Array(samples);
        const deg = Math.PI / 180;
        const k = (key / 100) * 100;
        const mid = (samples - 1) >> 1;

        for (let i = 0; i < samples; i++) {
            const x = (i * 2) / (samples - 1) - 1;
            curve[i] = (3 + k) * x * 20 * deg / (Math.PI + k * Math.abs(x));
        }
        curve[mid] = 0;

        zenithDriveCurveCache.set(key, curve);
        return curve;
    }

    /**
     * Create noise buffer (white noise)
     */
    _createNoiseBuffer() {
        const bufferSize = this.context.sampleRate * 2;
        const buffer = this.context.createBuffer(1, bufferSize, this.context.sampleRate);
        const output = buffer.getChannelData(0);

        for (let i = 0; i < bufferSize; i++) {
            output[i] = Math.random() * 2 - 1;
        }

        return buffer;
    }

    /** Attack layer (hammer thump, mallet wood strike, acoustic pick, choir breath), heard on every struck note. */
    _strike(time, baseFrequency, velocity) {
        const tCfg = this.transientSettings;
        if (!tCfg?.enabled || !(tCfg.level > 0.005)) return;
        const noiseBuf = getCachedNoiseBuffer(this.context, tCfg.type === 'breath' ? 'pink' : 'white');
        const src = this.context.createBufferSource();
        src.buffer = noiseBuf;

        const bp = this.context.createBiquadFilter();
        bp.type = tCfg.type === 'breath' ? 'bandpass' : tCfg.type === 'click' ? 'highpass' : 'bandpass';
        const trackedFreq = Math.min(14000, Math.max(180, (tCfg.freq || 2400) * Math.pow(baseFrequency / 261.63, 0.28)));
        bp.frequency.setValueAtTime(trackedFreq, time);
        bp.Q.setValueAtTime(tCfg.q || 2.0, time);

        const tGain = this.context.createGain();
        const velGain = (velocity / 127) * tCfg.level;
        const decay = Math.max(0.008, tCfg.decay || 0.028);
        tGain.gain.setValueAtTime(Math.max(0.0001, velGain), time);
        tGain.gain.exponentialRampToValueAtTime(0.0001, time + decay);

        src.connect(bp);
        bp.connect(tGain);
        tGain.connect(this.masterGain);

        src.onended = () => [src, bp, tGain].forEach((node) => node.disconnect());
        src.start(time);
        src.stop(time + decay + 0.02);
        this.transientNodes = [src, bp, tGain];
    }

    /** The FM layer rings out from its peak on every note. */
    _strikeFM(time, baseFrequency, velocity) {
        const { targetOsc = 0, depth, sustain = 0.06, decay = 0.3 } = this.fmSettings;
        const carrierFreq = baseFrequency * Math.pow(2, this.oscillatorSettings[targetOsc]?.octave || 0);
        const peak = carrierFreq * depth * (0.35 + (velocity / 127) * 0.65);
        const { gain } = this.fmGain;
        gain.cancelScheduledValues(time);
        gain.setValueAtTime(Math.max(0.01, peak), time);
        gain.exponentialRampToValueAtTime(Math.max(0.01, peak * sustain), time + Math.max(0.015, decay));
    }

    /** Where the filter of the current note rests: the dial, moved by the key. */
    _keyedCutoff() {
        const { cutoff, keyTracking } = this.filterSettings;
        if (!(keyTracking > 0)) return cutoff;
        const ratio = this.midiToFrequency(this.currentNote) / this.midiToFrequency(60);
        return Math.max(20, Math.min(20000, cutoff * (1 + (ratio - 1) * keyTracking * 0.5)));
    }

    /**
     * The envelope runs on the filter's frequency from the cutoff of this moment. Turning the cutoff later, or
     * playing on without a new envelope, shifts the filter with its detune and keeps the envelope.
     */
    _startCutoff(time) {
        this._noteCutoff = this._keyedCutoff();
        this._restCutoff = this.voicing === 0 ? this.filterSettings.cutoff : this._noteCutoff; // where the release goes
        [this.filter, this.filter2].forEach((f) => f?.detune?.setTargetAtTime(0, time, 0.005));
        return this._noteCutoff;
    }

    _aimCutoff(time) {
        const cents = 1200 * Math.log2(Math.max(20, this._keyedCutoff()) / Math.max(20, this._noteCutoff));
        [this.filter, this.filter2].forEach((f) => f?.detune.setTargetAtTime(cents, time, SMOOTH));
    }

    /** What the routes can move, and how far 100% goes. */
    /** @param values { modWheel?, aftertouch? }, 0-127 */
    setExpression(values) {
        this._modulation?.setLevels(playedLevels(values));
    }

    _modulationTargets() {
        const filters = [this.filter, this.filter2].filter(Boolean);
        const targets = {
            'filter.cutoff': { params: filters.map((f) => f.detune), depth: 4800 }, // four octaves
            'filter.resonance': { params: filters.map((f) => f.Q), depth: 15 },
            'filter.drive': { params: this.driveInput ? [this.driveInput.gain] : [], depth: 3 }
        };
        this.oscillators.forEach((osc, i) => {
            if (!osc) return;
            targets[`osc.${i + 1}.level`] = { params: this._levelSources[i] ? [this._levelSources[i].offset] : [], depth: 0.5 };
            targets[`osc.${i + 1}.detune`] = { params: inside(osc).map((o) => o.detune), depth: 1200 };
            targets[`osc.${i + 1}.morph`] = { params: osc.position ? [osc.position.offset] : [], depth: 1 };
        });
        return targets;
    }

    /**
     * Set oscillator parameters. A sounding voice follows level, tuning and morph at once.
     */
    setOscillator(index, settings) {
        if (index < 0 || index >= 4) return;
        const now = this.context.currentTime;
        const before = { ...this.oscillatorSettings[index] };
        const after = Object.assign(this.oscillatorSettings[index], settings);
        const changed = (key) => before[key] !== after[key];
        if (BUILT_IN.some(changed)) this.stale = true;

        const osc = this.oscillators[index];
        const gain = this.oscillatorGains[index];
        if (!osc || !gain) return;
        if (changed('level')) (this._levelSources[index]?.offset || gain.gain).setTargetAtTime(after.level, now, SMOOTH);
        if (changed('morph')) osc.setMorph?.(after.morph || 0);
        if (changed('detune') || changed('unisonDetune')) {
            const detune = (after.detune || 0) + this._drift;
            if (osc.setDetune) osc.setDetune(after.unisonDetune || 0, detune);
            else if (!isNoise(before.waveform)) osc.detune?.setTargetAtTime(detune, now, SMOOTH);
        }
    }

    /**
     * Set filter parameters
     */
    setFilter(settings) {
        const before = this.filterSettings;
        this.filterSettings = { ...before, ...settings };
        const { type, cutoff, resonance, drive, keyTracking } = this.filterSettings;
        if (type !== before.type || drive !== before.drive) this.stale = true;
        if (!this.filter) return;

        const now = this.context.currentTime;
        if (cutoff !== before.cutoff || keyTracking !== before.keyTracking) this._aimCutoff(now);
        [this.filter, this.filter2].filter(Boolean).forEach((f) => {
            f.type = type.replace('24', '');
            if (resonance !== before.resonance) f.Q.setTargetAtTime(this.filter2 ? Math.max(0.5, resonance * 0.72) : resonance, now, SMOOTH);
        });
        if (this.filterDrive && drive !== before.drive && !this.driveInput) this.filterDrive.curve = this._createDriveCurve(drive);
    }

    /**
     * Set filter envelope
     */
    setFilterEnvelope(params) {
        this.filterEnvelope.setParams(params);
    }

    /**
     * Set amplitude envelope
     */
    setAmplitudeEnvelope(params) {
        this.amplitudeEnvelope.setParams(params);
    }

    /**
     * Set LFO parameters
     */
    setLFO(index, settings) {
        if (index < 0 || index >= 4) return;
        this.lfos[index].setSettings(settings);
        this._modulation?.setLfo(index, this.lfos[index]);
    }

    /** Routes: [{ enabled, source, destination, amount, curve }] */
    setRoutes(slots) {
        this.modSlots = slots || [];
        const followed = this._modulation ? this._modulation.setSlots(this.modSlots) : usable(this.modSlots).length === 0;
        if (!followed) this.stale = true;
    }

    /** FM and the strike are part of the attack, so they are heard from the next note. */
    setLayers({ fm, transient }) {
        if (fm) this.fmSettings = { ...this.fmSettings, ...fm };
        if (transient) this.transientSettings = { ...this.transientSettings, ...transient };
        this.stale = true;
    }

    /**
     * Set master volume
     */
    setMasterVolume(volume) {
        this.masterVolume = Math.max(0, Math.min(1, volume));
        if (this.masterGain) {
            const now = this.context.currentTime;
            if (this.isPlaying) this.masterGain.gain.setTargetAtTime(this.masterVolume, now, SMOOTH);
            else this.masterGain.gain.setValueAtTime(this.masterVolume, now);
        }
    }

    /**
     * Update BPM
     */
    updateBPM(bpm) {
        this.bpm = bpm;
        if (this._lfos) {
            this._lfos.forEach((lfo, i) => {
                if (lfo.tempoSync) {
                    lfo.updateBPM(bpm);
                    this._modulation?.setLfo(i, lfo);
                }
            });
        }
    }

    setVoicing(voicing = 1) {
        if (voicing !== this.voicing) this.stale = true;
        this.voicing = this.filterEnvelope.voicing = voicing;
    }

    /**
     * Load preset
     */
    loadPreset(preset) {
        this.setVoicing(preset.voicing);

        // Set oscillators
        if (preset.oscillators && Array.isArray(preset.oscillators)) {
            preset.oscillators.forEach((oscSettings, index) => {
                if (index < 4) {
                    this.setOscillator(index, oscSettings);
                }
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

        // Set LFOs lazily — skip allocating 4 LFO objects when all LFOs are idle (frequency=0 or depth=0)
        if (preset.lfos && Array.isArray(preset.lfos)) {
            // A routed LFO is in use whatever its own depth says: the slot sets the amount
            const routed = preset.modulation || preset.modSlots || [];
            const hasActiveLfo = preset.lfos.some((l) => l && l.frequency > 0 && l.depth > 0)
                || routed.some((s) => s?.enabled && s.source?.startsWith('lfo_'));
            if (hasActiveLfo || this._lfos) {
                preset.lfos.forEach((lfoSettings, index) => {
                    if (index < 4) {
                        this.setLFO(index, lfoSettings);
                    }
                });
            }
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

        const slots = preset.modulation || preset.modSlots;
        if (Array.isArray(slots)) this.setRoutes(slots);

        // Set 2-Op FM layer
        if (preset.fm) {
            this.fmSettings = { ...this.fmSettings, ...preset.fm };
        } else {
            this.fmSettings = { ...this.fmSettings, enabled: false, depth: 0 };
        }

        // Set Attack Transient layer
        if (preset.transient) {
            this.transientSettings = { ...this.transientSettings, ...preset.transient };
        } else {
            this.transientSettings = { ...this.transientSettings, enabled: false, level: 0 };
        }

        // Set master volume
        if (preset.masterVolume !== undefined) {
            this.setMasterVolume(preset.masterVolume);
        }
    }

    /**
     * Dispose
     */
    dispose() {
        this.cleanup();
        if (this._lfos) {
            this._lfos.forEach(lfo => lfo.dispose());
            this._lfos = null;
        }
        if (this.masterGain) {
            try {
                this.masterGain.disconnect();
            } catch (e) {
                // Already disconnected
            }
        }
    }
}
