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
import { ModulationEngine, ModulationSourceType } from './modulation/ModulationEngine.js';
import { SupersawOscillator } from './SupersawOscillator.js';
import { applyWaveformToOscillator, getCachedNoiseBuffer } from './WavetableBank.js';

// Module-level drive curve cache (prevents allocating a 1024-float Float32Array on every noteOn)
const zenithDriveCurveCache = new Map();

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

        // Lazy LFOs & Modulation Matrix (99% of factory polyphonic notes have 0 active mod slots;
        // deferring 4x LFO + 16x ModulationSlot allocation slashes main-thread noteOn burst & GC churn)
        this._lfos = null;
        this._modulationEngine = null;
        this.modulationTargets = null;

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
            if (this._modulationEngine) {
                this._modulationEngine.setLFOs(this._lfos);
            }
        }
        return this._lfos;
    }

    set lfos(value) {
        this._lfos = value;
    }

    get modulationEngine() {
        if (!this._modulationEngine) {
            this._modulationEngine = new ModulationEngine(this.context, 16);
            if (!this.modulationTargets) {
                this.modulationTargets = new Map();
            }
            this._modulationEngine.onModulationUpdate = (modulationMap) => {
                this._applyModulation(modulationMap);
            };
            this._modulationEngine.setLFOs(this.lfos);
            this._modulationEngine.setEnvelopes(this.filterEnvelope, this.amplitudeEnvelope);
        }
        return this._modulationEngine;
    }

    set modulationEngine(value) {
        this._modulationEngine = value;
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

        // Update MIDI sources only if modulation engine has been instantiated
        if (this._modulationEngine) {
            const aftertouch = extendedParams?.aftertouch || 0;
            const modWheel = extendedParams?.modWheel || 0;
            this._modulationEngine.setMIDISources(velocity, aftertouch, modWheel);
        }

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
                    if (typeof freqParam.cancelAndHoldAtTime === 'function') {
                        freqParam.cancelAndHoldAtTime(time);
                    } else {
                        freqParam.cancelScheduledValues(time);
                        freqParam.setValueAtTime(Math.max(1, freqParam.value || targetFreq), time);
                    }
                    freqParam.exponentialRampToValueAtTime(Math.max(1, targetFreq), time + glideTime);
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
                    osc.setFrequency(targetFreq, glideTime > 0.001 ? time + glideTime : time);
                } else if (osc.frequency) {
                    holdAndGlideFreq(osc.frequency, targetFreq);
                }
            });

            // Retrigger envelopes if not legato OR if voice was released (click-free via cancelAndHoldAtTime)
            const shouldRetrigger = !this.legato || !this.isPlaying || (this.amplitudeEnvelope && this.amplitudeEnvelope.isReleased);

            if (shouldRetrigger) {
                const baseCutoff = this.filterSettings.cutoff;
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

            this.isPlaying = true;
            this.currentNote = midiNote;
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
        const polyDrift = this.voiceMode === 'poly' ? (Math.random() - 0.5) * 3.2 : 0;

        this.oscillatorSettings.forEach((settings, i) => {
            if (!settings.enabled) return;

            const octaveMultiplier = Math.pow(2, settings.octave || 0);
            const semiMultiplier = settings.semitone ? Math.pow(2, settings.semitone / 12) : 1;
            const frequency = baseFrequency * octaveMultiplier * semiMultiplier;
            const detuneWithDrift = (settings.detune || 0) + polyDrift;

            // Noise layer (uses cached stereo noise buffer — zero per-note allocation!)
            if (settings.waveform === 'noise' || settings.waveform === 'pink_noise') {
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
                        baseDetune: detuneWithDrift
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
                osc.frequency.setValueAtTime(frequency, time);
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
            if (carrierOsc && carrierOsc.frequency) {
                const fmOsc = this.context.createOscillator();
                applyWaveformToOscillator(fmOsc, this.context, this.fmSettings.waveform || 'sine', 0.5);
                const carrierFreq = baseFrequency * Math.pow(2, this.oscillatorSettings[targetIdx]?.octave || 0);
                fmOsc.frequency.setValueAtTime(carrierFreq * (this.fmSettings.ratio || 2.0), time);

                const velScale = 0.35 + (velocity / 127) * 0.65;
                const peakDevHz = carrierFreq * this.fmSettings.depth * velScale;
                const sustainDevHz = Math.max(0.01, peakDevHz * (this.fmSettings.sustain ?? 0.06));
                const decaySec = Math.max(0.015, this.fmSettings.decay ?? 0.3);

                const fmGain = this.context.createGain();
                fmGain.gain.setValueAtTime(Math.max(0.01, peakDevHz), time);
                fmGain.gain.exponentialRampToValueAtTime(sustainDevHz, time + decaySec);

                fmOsc.connect(fmGain);
                fmGain.connect(carrierOsc.frequency);
                fmOsc.start(time);

                this.fmOsc = fmOsc;
                this.fmGain = fmGain;
            }
        }

        // Create Filter (with TRUE 24dB/oct cascaded 2nd stage when type includes '24')
        const is24dB = typeof this.filterSettings.type === 'string' && this.filterSettings.type.includes('24');
        const biquadType = is24dB ? this.filterSettings.type.replace('24', '') : this.filterSettings.type;

        this.filter = this.context.createBiquadFilter();
        this.filter.type = biquadType;
        this.filter.Q.setValueAtTime(is24dB ? Math.max(0.5, this.filterSettings.resonance * 0.72) : this.filterSettings.resonance, time);

        // Apply key tracking
        let baseCutoff = this.filterSettings.cutoff;
        const keyTrackingAmount = this.filterSettings.keyTracking || 0;
        if (keyTrackingAmount > 0) {
            const noteFrequency = this.midiToFrequency(midiNote);
            const refFrequency = this.midiToFrequency(60); // C4
            const frequencyRatio = noteFrequency / refFrequency;
            const keyTrackingOffset = (frequencyRatio - 1) * keyTrackingAmount * baseCutoff * 0.5;
            baseCutoff = Math.max(20, Math.min(20000, baseCutoff + keyTrackingOffset));
        }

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
        if (this.filterSettings.drive > 0.001 && !this.lowLoadMode) {
            this.filterDrive = this.context.createWaveShaper();
            this.filterDrive.curve = this._createDriveCurve(this.filterSettings.drive);
            this.filterDrive.oversample = this.filterSettings.drive > 0.35 ? '2x' : 'none';

            this.oscillatorGains.forEach(oscGain => {
                if (oscGain) oscGain.connect(this.filterDrive);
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

        // Attack Transient Layer (hammer thump, mallet wood strike, acoustic pick, choir breath)
        if (this.transientSettings && this.transientSettings.enabled && this.transientSettings.level > 0.005) {
            const tCfg = this.transientSettings;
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

            src.start(time);
            src.stop(time + decay + 0.02);
            this.transientNodes = [src, bp, tGain];
        }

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

        // Only start LFOs and 60Hz ModulationEngine timer when at least one modulation slot is active!
        // Previously EVERY polyphonic voice started a 60Hz setInterval + unused LFO oscillator + rAF loop.
        const activeModSlots = this._modulationEngine ? this._modulationEngine.getActiveSlots() : [];
        if (activeModSlots.length > 0) {
            const usedSources = new Set(activeModSlots.map(s => s.source));
            this.lfos.forEach((lfo, index) => {
                if (lfo.frequency > 0 && lfo.depth > 0 && usedSources.has(`lfo_${index + 1}`)) {
                    if (lfo.isRunning) lfo.stop();
                    if (lfo.tempoSync && this.bpm) {
                        lfo.updateBPM(this.bpm);
                    }
                    lfo.start(time);
                }
            });

            // Register modulation targets and start modulation updates
            this._registerModulationTargets();
            if (!this._modulationEngine.updateInterval) {
                this._modulationEngine.startUpdates();
            }
        }

        this.isPlaying = true;
    }

    /**
     * Stop playing
     */
    noteOff(stopTime = null) {
        if (!this.isPlaying) return;

        const time = stopTime !== null ? stopTime : this.context.currentTime;

        try {
            const safeBaseCutoff = Math.max(20, this.filterSettings?.cutoff || 200);
            if (this.filterEnvelope && this.filter && this.filter.frequency) {
                this.filterEnvelope.release(this.filter.frequency, time, null, safeBaseCutoff);
                if (this.filter2 && this.filter2.frequency) {
                    this.filterEnvelope.release(this.filter2.frequency, time, null, safeBaseCutoff);
                }
            }

            let releaseEnd = time + 0.5;
            if (this.amplitudeEnvelope && this.amplitudeGain && this.amplitudeGain.gain) {
                releaseEnd = this.amplitudeEnvelope.release(this.amplitudeGain.gain, time, null, 0);
            }

            // In mono mode, keep oscillators alive at gain=0 so subsequent notes glide/retrigger
            // seamlessly without hard-cutting a ringing release tail or reallocating nodes.
            if (this.voiceMode === 'mono') {
                this.isPlaying = false;
                return;
            }

            // Stop oscillators (polyphonic voice)
            const stopAt = releaseEnd + 0.1;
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

            // Stop LFOs at release end (not immediately at t=0 in OfflineAudioContext!)
            if (this._lfos) {
                this._lfos.forEach(lfo => {
                    if (lfo.isRunning) lfo.stop(stopAt);
                });
            }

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
                if (typeof g.cancelAndHoldAtTime === 'function') {
                    g.cancelAndHoldAtTime(startAt);
                } else {
                    g.cancelScheduledValues(startAt);
                    g.setValueAtTime(g.value, startAt);
                }
                g.linearRampToValueAtTime(0, endAt);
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
            if (this._lfos) {
                this._lfos.forEach(lfo => {
                    if (lfo.isRunning) lfo.stop();
                });
            }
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

        if (this._modulationEngine) {
            this._modulationEngine.stopUpdates();
        }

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

    /**
     * Register modulation targets
     */
    _registerModulationTargets() {
        if (!this.modulationTargets) {
            this.modulationTargets = new Map();
        } else {
            this.modulationTargets.clear();
        }
        if (!this.filter || !this.amplitudeGain) return;

        // Filter cutoff
        this.modulationTargets.set('filter.cutoff', {
            param: this.filter.frequency,
            apply: (value) => {
                this.filter.frequency.cancelScheduledValues(this.context.currentTime);
                this.filter.frequency.setValueAtTime(value, this.context.currentTime);
            },
            getBaseValue: () => this.filterSettings.cutoff,
            getRange: () => 20000 - 20,
            min: 20,
            max: 20000
        });

        // Filter resonance
        this.modulationTargets.set('filter.resonance', {
            param: this.filter.Q,
            apply: (value) => {
                this.filter.Q.cancelScheduledValues(this.context.currentTime);
                this.filter.Q.setValueAtTime(value, this.context.currentTime);
            },
            getBaseValue: () => this.filterSettings.resonance,
            getRange: () => 30 - 0.0001,
            min: 0.0001,
            max: 30
        });

        // Filter drive
        this.modulationTargets.set('filter.drive', {
            apply: (value) => {
                if (this.filterDrive) {
                    this.filterDrive.curve = this._createDriveCurve(Math.max(0, Math.min(1, value)));
                }
            },
            getBaseValue: () => this.filterSettings.drive,
            getRange: () => 1,
            min: 0,
            max: 1
        });

        // Oscillator levels and detune
        this.oscillatorGains.forEach((gain, i) => {
            if (gain) {
                this.modulationTargets.set(`osc.${i + 1}.level`, {
                    param: gain.gain,
                    apply: (value) => {
                        gain.gain.cancelScheduledValues(this.context.currentTime);
                        gain.gain.setValueAtTime(value, this.context.currentTime);
                    },
                    getBaseValue: () => this.oscillatorSettings[i].level,
                    getRange: () => 1,
                    min: 0,
                    max: 1
                });

                // detune for non-array oscillators
                const osc = this.oscillators[i];
                if (osc && !Array.isArray(osc)) {
                    if (osc.detune) {
                        // Standard oscillator
                        this.modulationTargets.set(`osc.${i + 1}.detune`, {
                            param: osc.detune,
                            apply: (value) => {
                                osc.detune.cancelScheduledValues(this.context.currentTime);
                                osc.detune.setValueAtTime(value, this.context.currentTime);
                            },
                            getBaseValue: () => this.oscillatorSettings[i].detune,
                            getRange: () => 2400, // ± 1 octave
                            min: -1200,
                            max: 1200
                        });
                    } else if (osc.setDetune) {
                        // Supersaw oscillator
                        this.modulationTargets.set(`osc.${i + 1}.detune`, {
                            apply: (value) => {
                                // Map -1200..1200 cents to 0..100 supersaw detune param
                                const normalized = (value + 1200) / 24; // 0..100
                                osc.setDetune(normalized);
                            },
                            getBaseValue: () => (this.oscillatorSettings[i].unisonDetune || 50) * 24 - 1200,
                            getRange: () => 2400,
                            min: -1200,
                            max: 1200
                        });
                    }
                }
            }
        });

        // LFO rates
        this.lfos.forEach((lfo, i) => {
            this.modulationTargets.set(`lfo.${i + 1}.rate`, {
                apply: (value) => {
                    lfo.setFrequency(value);
                },
                getBaseValue: () => lfo.frequency,
                getRange: () => 19.99,
                min: 0.01,
                max: 20
            });
        });
    }

    /**
     * Apply modulation
     */
    _applyModulation(modulationMap) {
        const time = this.context.currentTime;

        for (const [destination, modulationValue] of modulationMap.entries()) {
            const target = this.modulationTargets.get(destination);
            if (!target) continue;

            const baseValue = target.getBaseValue ? target.getBaseValue() : target.param?.value;
            const range = target.getRange ? target.getRange() : (target.max - target.min);

            if (baseValue === undefined || range === undefined) continue;

            const modulationOffset = modulationValue * (range / 2);
            let newValue = baseValue + modulationOffset;

            const min = target.min !== undefined ? target.min : -Infinity;
            const max = target.max !== undefined ? target.max : Infinity;
            newValue = Math.max(min, Math.min(max, newValue));

            try {
                if (target.apply) {
                    target.apply(newValue, time);
                } else if (target.param) {
                    target.param.setValueAtTime(newValue, time);
                }
            } catch (e) {
                // Failed to apply modulation
            }
        }
    }

    /**
     * Set oscillator parameters
     */
    setOscillator(index, settings) {
        if (index < 0 || index >= 4) return;

        Object.assign(this.oscillatorSettings[index], settings);
    }

    /**
     * Set filter parameters
     */
    setFilter(settings) {
        Object.assign(this.filterSettings, settings);

        if (this.filter) {
            const filters = this.filter2 ? [this.filter, this.filter2] : [this.filter];
            filters.forEach((f) => {
                if (settings.type !== undefined) {
                    f.type = settings.type.includes('24') ?
                        settings.type.replace('24', '') :
                        settings.type;
                }
                if (settings.cutoff !== undefined) {
                    f.frequency.setValueAtTime(
                        settings.cutoff,
                        this.context.currentTime
                    );
                }
                if (settings.resonance !== undefined) {
                    f.Q.setValueAtTime(
                        this.filter2 ? Math.max(0.5, settings.resonance * 0.72) : settings.resonance,
                        this.context.currentTime
                    );
                }
            });
        }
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
     * Update BPM
     */
    updateBPM(bpm) {
        this.bpm = bpm;
        if (this._lfos) {
            this._lfos.forEach(lfo => {
                if (lfo.tempoSync) {
                    lfo.updateBPM(bpm);
                }
            });
        }
    }

    /**
     * Load preset
     */
    loadPreset(preset) {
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
            const hasActiveLfo = preset.lfos.some((l) => l && l.frequency > 0 && l.depth > 0);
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

        // Set modulation matrix slots lazily — avoid allocating 16 ModulationSlots when none are active
        const modSlots = Array.isArray(preset.modulation)
            ? preset.modulation
            : (Array.isArray(preset.modSlots) ? preset.modSlots : null);
        if (modSlots) {
            const hasActiveMod = modSlots.some((s) => s && s.enabled && s.source && s.destination && s.amount !== 0);
            if (hasActiveMod || this._modulationEngine) {
                this._updateModulationSlots(modSlots);
            }
        }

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

    updateParameters(params) {
        if (!params) return;
        if (params.oscillatorSettings) {
            params.oscillatorSettings.forEach((osc, index) => {
                if (index < this.oscillatorSettings.length) {
                    this.oscillatorSettings[index] = { ...this.oscillatorSettings[index], ...osc };
                }
            });
        }
        if (params.filterSettings) {
            this.filterSettings = { ...this.filterSettings, ...params.filterSettings };
        }
        if (params.filterEnvelope) {
            this.filterEnvelope.setParams(params.filterEnvelope);
        }
        if (params.amplitudeEnvelope) {
            this.amplitudeEnvelope.setParams(params.amplitudeEnvelope);
        }
        if (params.lfos) {
            params.lfos.forEach((lfo, index) => {
                if (index < 4) {
                    this.setLFO(index, lfo);
                    if (index === 0) this.modulationEngine.setLFO(this.lfos[0]);
                }
            });
        }
        if (params.modSlots) {
            this._updateModulationSlots(params.modSlots);
        }
    }

    _updateModulationSlots(slots) {
        if (!Array.isArray(slots)) return;
        this.modulationEngine.clear();
        slots.forEach((slot, index) => {
            if (slot.enabled && slot.source && slot.destination && slot.amount !== 0) {
                this.modulationEngine.updateSlot(`mod_${index}`, {
                    enabled: true,
                    source: slot.source,
                    destination: slot.destination,
                    amount: slot.amount,
                    curve: slot.curve || 'linear'
                });
            }
        });
        const hasActiveSlots = slots.some(s => s.enabled && s.source && s.destination);
        if (hasActiveSlots) {
            this.modulationEngine.startUpdates();
        } else {
            this.modulationEngine.stopUpdates();
        }
    }

    /**
     * Export current synth settings as JSON preset
     * @returns {Object} Preset data object
     */
    exportPreset() {
        return {
            oscillators: this.oscillatorSettings.map(osc => ({ ...osc })),
            filter: { ...this.filterSettings },
            filterEnvelope: {
                delay: this.filterEnvelope.delay,
                attack: this.filterEnvelope.attack,
                hold: this.filterEnvelope.hold,
                decay: this.filterEnvelope.decay,
                sustain: this.filterEnvelope.sustain,
                release: this.filterEnvelope.release,
                velocitySensitivity: this.filterEnvelope.velocitySensitivity
            },
            amplitudeEnvelope: {
                delay: this.amplitudeEnvelope.delay,
                attack: this.amplitudeEnvelope.attack,
                hold: this.amplitudeEnvelope.hold,
                decay: this.amplitudeEnvelope.decay,
                sustain: this.amplitudeEnvelope.sustain,
                release: this.amplitudeEnvelope.release,
                velocitySensitivity: this.amplitudeEnvelope.velocitySensitivity
            },
            lfos: this.lfos.map(lfo => ({
                waveform: lfo.waveform,
                rate: lfo.rate,
                depth: lfo.depth,
                tempoSync: lfo.tempoSync,
                syncValue: lfo.syncValue
            })),
            modulation: this.modulationEngine.slots.map(slot => ({
                enabled: slot.enabled,
                source: slot.source,
                destination: slot.destination,
                amount: slot.amount,
                curve: slot.curve
            })),
            voiceMode: this.voiceMode,
            portamento: this.portamento,
            legato: this.legato,
            masterVolume: this.masterVolume
        };
    }

    /**
     * Import preset data and apply to synth
     * @param {Object} presetData - Preset data object
     */
    importPreset(presetData) {
        if (!presetData) return;

        // Apply oscillators
        if (presetData.oscillators) {
            presetData.oscillators.forEach((osc, i) => {
                if (i < this.oscillatorSettings.length) {
                    this.oscillatorSettings[i] = { ...osc };
                }
            });
        }

        // Apply filter
        if (presetData.filter) {
            this.filterSettings = { ...presetData.filter };
        }

        // Apply envelopes
        if (presetData.filterEnvelope) {
            Object.assign(this.filterEnvelope, presetData.filterEnvelope);
        }
        if (presetData.amplitudeEnvelope) {
            Object.assign(this.amplitudeEnvelope, presetData.amplitudeEnvelope);
        }

        // Apply LFOs
        if (presetData.lfos) {
            presetData.lfos.forEach((lfoData, i) => {
                if (i < this.lfos.length) {
                    const lfo = this.lfos[i];
                    lfo.waveform = lfoData.waveform || 'sine';
                    lfo.rate = lfoData.rate || 1;
                    lfo.depth = lfoData.depth || 0;
                    lfo.tempoSync = lfoData.tempoSync !== undefined ? lfoData.tempoSync : false;
                    lfo.syncValue = lfoData.syncValue || '1/4';
                }
            });
        }

        // Apply modulation
        if (presetData.modulation) {
            presetData.modulation.forEach((slotData, i) => {
                if (i < this.modulationEngine.slots.length) {
                    const slot = this.modulationEngine.slots[i];
                    slot.enabled = slotData.enabled !== undefined ? slotData.enabled : false;
                    slot.source = slotData.source || null;
                    slot.destination = slotData.destination || null;
                    slot.amount = slotData.amount || 0;
                    slot.curve = slotData.curve || 'linear';
                }
            });
        }

        // Apply voice settings
        if (presetData.voiceMode) this.voiceMode = presetData.voiceMode;
        if (presetData.portamento !== undefined) this.portamento = presetData.portamento;
        if (presetData.legato !== undefined) this.legato = presetData.legato;
        if (presetData.masterVolume !== undefined) {
            this.masterVolume = presetData.masterVolume;
            this.masterGain.gain.setValueAtTime(presetData.masterVolume, this.context.currentTime);
        }

        console.log('✅ ZenithSynth preset imported');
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
        if (this._modulationEngine) {
            this._modulationEngine.stopUpdates();
            this._modulationEngine = null;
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
