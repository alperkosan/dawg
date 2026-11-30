/**
 * AudioClipScheduler - Audio Sample Playback Scheduling
 *
 * Responsibilities:
 * - Schedule audio sample/clip playback
 * - Handle audio buffer management
 * - Track active audio sources for proper cleanup
 *
 * Extracted from PlaybackManager for better modularity
 */

import { audioAssetManager } from '../../audio/AudioAssetManager.js';
import { useArrangementStore } from '../../../store/useArrangementStore.js';

export class AudioClipScheduler {
    constructor(transport, audioEngine) {
        this.transport = transport;
        this.audioEngine = audioEngine;
        this.activeAudioSources = [];
    }

    /**
     * Schedule an audio clip for playback
     *
     * @param {Object} clip - Audio clip data
     * @param {number} baseTime - Base time for scheduling
     * @returns {boolean} Success status
     */
    scheduleAudioClip(clip, baseTime) {
        if (!clip || clip.muted) {
            return false;
        }

        // Get audio buffer from various sources
        let audioBuffer = null;

        // Priority 1: Check AudioAssetManager (modern system with assetId)
        if (clip.assetId) {
            const asset = audioAssetManager.getAsset(clip.assetId);
            audioBuffer = asset?.buffer;
        }

        // Priority 2: Direct audioBuffer (legacy)
        if (!audioBuffer && clip.audioBuffer) {
            audioBuffer = clip.audioBuffer;
        }

        // Priority 3: Try to get sample from instruments store (legacy)
        if (!audioBuffer && clip.sampleId) {
            const instrument = this.audioEngine.instruments.get(clip.sampleId);
            if (instrument) {
                audioBuffer = instrument.audioBuffer || instrument.buffer;
            }
        }

        if (!audioBuffer) {
            console.warn(`AudioClipScheduler: Audio clip ${clip.id} has no audio buffer`, {
                assetId: clip.assetId,
                sampleId: clip.sampleId,
                hasDirectBuffer: !!clip.audioBuffer
            });
            return false;
        }

        const bpm = this.transport?.bpm || 120;
        const secondsPerBeat = 60 / bpm;

        const clipStartBeats = clip.startTime || 0;
        const clipStartSeconds = clipStartBeats * secondsPerBeat;

        const clipDurationBeats =
            typeof clip.duration === 'number'
                ? clip.duration
                : audioBuffer.duration * (bpm / 60);
        const clipDurationSeconds = clipDurationBeats * secondsPerBeat;
        const clipEndSeconds = clipStartSeconds + clipDurationSeconds;

        const clipOffset = clip.sampleOffset || clip.offset || 0; // seconds

        let absoluteStartTime = baseTime + clipStartSeconds;
        let startOffsetSeconds = clipOffset;
        let playbackDurationSeconds = clipDurationSeconds;

        try {
            if (this.transport?.ticksToSteps) {
                const currentTick = this.transport.currentTick || 0;
                const currentStep = this.transport.ticksToSteps(currentTick);
                const currentPositionBeats = currentStep / 4;
                const currentPositionSeconds = currentStep * this.transport.stepsToSeconds(1);

                const clipEndBeats = clipStartBeats + clipDurationBeats;
                const isWithinClip =
                    currentPositionBeats >= clipStartBeats &&
                    currentPositionBeats < clipEndBeats;

                if (isWithinClip) {
                    absoluteStartTime = baseTime;

                    const elapsedSeconds = currentPositionSeconds - clipStartSeconds;
                    if (elapsedSeconds > 0) {
                        startOffsetSeconds += elapsedSeconds;
                        playbackDurationSeconds = Math.max(0, clipEndSeconds - currentPositionSeconds);
                    }
                } else {
                    const relativeSeconds = clipStartSeconds - currentPositionSeconds;
                    absoluteStartTime = baseTime + relativeSeconds;

                    if (absoluteStartTime < baseTime) {
                        return false;
                    }
                }
            }
        } catch (error) {
            console.warn('AudioClipScheduler: Failed to calculate resume offset', error);
        }

        if (startOffsetSeconds >= audioBuffer.duration) {
            return false;
        }

        if (playbackDurationSeconds <= 0) {
            return false;
        }

        // Schedule audio playback
        this.transport.scheduleEvent(
            absoluteStartTime,
            (scheduledTime) => {
                try {
                    const source = this.transport.audioContext.createBufferSource();
                    source.buffer = audioBuffer;

                    // Apply playback rate if specified
                    if (clip.playbackRate) {
                        source.playbackRate.value = clip.playbackRate;
                    }

                    // Connect to destination (mixer channel or master)
                    console.log(`🔍 Getting destination for clip ${clip.id}:`, {
                        clipChannelId: clip.channelId,
                        clipTrackId: clip.trackId,
                        clipType: clip.type
                    });

                    const destination = this._getClipDestination(clip);

                    const isValidAudioNode = typeof AudioNode !== 'undefined'
                        ? destination instanceof AudioNode
                        : Boolean(destination && typeof destination === 'object');

                    if (!destination || !isValidAudioNode) {
                        throw new Error(`Invalid destination node for clip ${clip.id}`);
                    }

                    // Start playback
                    const startOffset = startOffsetSeconds;
                    const duration = Math.min(
                        playbackDurationSeconds,
                        audioBuffer.duration - startOffset
                    );

                    if (duration <= 0) {
                        return;
                    }

                    // Apply clip gain (stored in dB, default 0 dB = unity 1.0) + fadeIn / fadeOut via dedicated GainNode
                    const clipGainNode = this.transport.audioContext.createGain();
                    const gainDb = typeof clip.gain === 'number' && Number.isFinite(clip.gain) ? clip.gain : 0;
                    const baseGain = gainDb <= -60 ? 0.0001 : Math.min(4.0, Math.pow(10, gainDb / 20));
                    const rawFadeInSec = Math.min((clip.fadeIn || 0) * secondsPerBeat, duration * 0.5);
                    const fadeInSec = Math.max(0, rawFadeInSec - startOffset);
                    const fadeOutSec = Math.min((clip.fadeOut || 0) * secondsPerBeat, duration * 0.5);

                    if (fadeInSec > 0.001) {
                        clipGainNode.gain.setValueAtTime(0.0001, scheduledTime);
                        clipGainNode.gain.linearRampToValueAtTime(baseGain, scheduledTime + fadeInSec);
                    } else {
                        clipGainNode.gain.setValueAtTime(baseGain, scheduledTime);
                    }

                    if (fadeOutSec > 0.001) {
                        const fadeOutStart = Math.max(scheduledTime + fadeInSec, scheduledTime + duration - fadeOutSec);
                        clipGainNode.gain.setValueAtTime(baseGain, fadeOutStart);
                        clipGainNode.gain.linearRampToValueAtTime(0.0001, scheduledTime + duration);
                    }

                    source.connect(clipGainNode);
                    clipGainNode.connect(destination);

                    source.start(scheduledTime, startOffset, duration);

                    // Store source for cleanup
                    source.clipId = clip.id;
                    source._clipGainNode = clipGainNode;
                    this.activeAudioSources.push(source);

                    // Auto-cleanup when finished
                    source.onended = () => {
                        try { clipGainNode.disconnect(); } catch {}
                        this.activeAudioSources = this.activeAudioSources.filter(s => s !== source);
                    };

                } catch (error) {
                    console.error(`AudioClipScheduler: Error playing audio clip ${clip.id}:`, error);
                }
            },
            { type: 'audioClip', clipId: clip.id }
        );

        return true;
    }

    /**
     * Schedule an audio clip immediately at a specific AudioContext time (used by ContinuousScheduler in Song mode)
     */
    scheduleAudioClipAtTime(clip, scheduledTime, offsetSeconds = 0, durationSeconds = null) {
        if (!clip || clip.muted || !this.transport?.audioContext) return false;

        let audioBuffer = null;
        if (clip.assetId) {
            audioBuffer = audioAssetManager.getAsset(clip.assetId)?.buffer || null;
        }
        if (!audioBuffer && clip.audioBuffer) {
            audioBuffer = clip.audioBuffer;
        }
        if (!audioBuffer && clip.sampleId) {
            const instrument = this.audioEngine?.instruments?.get(clip.sampleId);
            audioBuffer = instrument?.audioBuffer || instrument?.buffer || null;
        }
        if (!audioBuffer) return false;

        const bpm = this.transport?.bpm || 120;
        const secondsPerBeat = 60 / bpm;
        const startOffset = Math.max(0, offsetSeconds);
        if (startOffset >= audioBuffer.duration) return false;

        const maxAvailable = audioBuffer.duration - startOffset;
        const duration = durationSeconds != null
            ? Math.min(durationSeconds, maxAvailable)
            : maxAvailable;
        if (duration <= 0.001) return false;

        try {
            const ctx = this.transport.audioContext;
            const source = ctx.createBufferSource();
            source.buffer = audioBuffer;
            if (clip.playbackRate) {
                source.playbackRate.value = clip.playbackRate;
            }

            const destination = this._getClipDestination(clip);
            const isValidAudioNode = typeof AudioNode !== 'undefined'
                ? destination instanceof AudioNode
                : Boolean(destination && typeof destination === 'object');
            if (!destination || !isValidAudioNode) return false;

            const clipGainNode = ctx.createGain();
            // clip.gain is stored in dB (0 dB = unity linear gain 1.0)
            const gainDb = typeof clip.gain === 'number' && Number.isFinite(clip.gain) ? clip.gain : 0;
            const baseGain = gainDb <= -60 ? 0.0001 : Math.min(4.0, Math.pow(10, gainDb / 20));
            const safeTime = Math.max(ctx.currentTime, scheduledTime);
            const rawFadeInSec = Math.min((clip.fadeIn || 0) * secondsPerBeat, duration * 0.5);
            const fadeInSec = Math.max(0, rawFadeInSec - startOffset);
            const fadeOutSec = Math.min((clip.fadeOut || 0) * secondsPerBeat, duration * 0.5);

            if (fadeInSec > 0.001) {
                clipGainNode.gain.setValueAtTime(0.0001, safeTime);
                clipGainNode.gain.linearRampToValueAtTime(baseGain, safeTime + fadeInSec);
            } else {
                clipGainNode.gain.setValueAtTime(baseGain, safeTime);
            }
            if (fadeOutSec > 0.001) {
                const fadeOutStart = Math.max(safeTime + fadeInSec, safeTime + duration - fadeOutSec);
                clipGainNode.gain.setValueAtTime(baseGain, fadeOutStart);
                clipGainNode.gain.linearRampToValueAtTime(0.0001, safeTime + duration);
            }

            source.connect(clipGainNode);
            clipGainNode.connect(destination);
            source.start(safeTime, startOffset, duration);

            source.clipId = clip.id;
            source._clipGainNode = clipGainNode;
            this.activeAudioSources.push(source);

            source.onended = () => {
                try { clipGainNode.disconnect(); } catch {}
                this.activeAudioSources = this.activeAudioSources.filter(s => s !== source);
            };
            return true;
        } catch (error) {
            console.error(`AudioClipScheduler: Error scheduling audio clip ${clip.id}:`, error);
            return false;
        }
    }

    /**
     * Get destination node for audio clip
     * @private
     */
    _getClipDestination(clip) {
        // ✅ FIX: Support both clip.mixerChannelId (arrangement clips) and clip.channelId (legacy)
        const mixerChannelId = clip.mixerChannelId || clip.channelId;
        
        // 🎛️ DYNAMIC MIXER: Check if clip has assigned mixer insert first
        if (mixerChannelId) {
            // Try mixer insert first (new system)
            const insert = this.audioEngine.mixerInserts?.get(mixerChannelId);
            if (insert && insert.input) {
                console.log(`🎵 Audio clip "${clip.name || clip.id}" routed to mixer insert: ${mixerChannelId}`);
                return insert.input;
            }

            // ⚠️ REMOVED: mixerChannels fallback - Replaced by MixerInsert system
        }
        
        // ✅ FIX: If clip doesn't have mixerChannelId, try to route through track's mixer channel
        // This is for arrangement clips where mixerChannelId is null (inherit from track)
        if (clip.trackId) {
            try {
                const arrangementStore = useArrangementStore.getState();
                const track = arrangementStore.arrangementTracks?.find(t => t.id === clip.trackId);
                
                if (track) {
                    // Get track's mixer insert ID from _trackChannelMap
                    const trackChannelMap = arrangementStore._trackChannelMap;
                    const trackMixerInsertId = trackChannelMap?.get(track.id);
                    
                    if (trackMixerInsertId) {
                        const trackInsert = this.audioEngine.mixerInserts?.get(trackMixerInsertId);
                        if (trackInsert && trackInsert.input) {
                            console.log(`🎵 Audio clip "${clip.name || clip.id}" routed to track's mixer insert: ${trackMixerInsertId} (inherited from track "${track.name}")`);
                            return trackInsert.input;
                        }
                    }
                }
                
                // Fallback: try to construct mixer insert ID from track ID (standard naming convention)
                const trackMixerInsertId = `arr-${clip.trackId}`;
                const trackInsert = this.audioEngine.mixerInserts?.get(trackMixerInsertId);
                if (trackInsert && trackInsert.input) {
                    console.log(`🎵 Audio clip "${clip.name || clip.id}" routed to track's mixer insert: ${trackMixerInsertId} (fallback from track ID)`);
                    return trackInsert.input;
                }
            } catch (error) {
                console.warn(`⚠️ Could not get track mixer channel for clip ${clip.id}:`, error);
            }
        }

        // Try master mixer insert
        if (this.audioEngine.masterInsert?.input) {
            console.log(`🎵 Audio clip routed to master mixer insert`);
            return this.audioEngine.masterInsert.input;
        }

        // Try legacy master mixer
        if (this.audioEngine.masterMixer?.input) {
            console.log(`🎵 Audio clip routed to legacy master mixer`);
            return this.audioEngine.masterMixer.input;
        }

        // Fallback to master gain node
        if (this.audioEngine.masterGain) {
            console.log(`🎵 Audio clip routed to master gain (fallback)`);
            return this.audioEngine.masterGain;
        }

        // Last resort - audio context destination
        const audioContext = this.transport?.audioContext || this.audioEngine?.audioContext;
        if (audioContext && audioContext.destination) {
            console.log(`⚠️ Audio clip routed to audio context destination (no mixer routing)`);
            return audioContext.destination;
        }

        // Error - no valid destination
        console.error(`❌ No valid destination found for audio clip ${clip.id}`);
        throw new Error('No valid audio destination available');
    }

    /**
     * Smoothly fade out and stop a BufferSourceNode over 5ms to avoid hard discontinuity clicks.
     * @private
     */
    _fadeAndStopSource(source) {
        if (!source) return;
        const ctx = this.transport?.audioContext || this.audioEngine?.audioContext;
        const gainNode = source._clipGainNode;
        const fadeSec = 0.005;

        try {
            if (ctx && gainNode?.gain && typeof gainNode.gain.linearRampToValueAtTime === 'function') {
                const now = ctx.currentTime || 0;
                const g = gainNode.gain;
                if (typeof g.cancelAndHoldAtTime === 'function') {
                    g.cancelAndHoldAtTime(now);
                } else {
                    g.cancelScheduledValues(now);
                    g.setValueAtTime(typeof g.value === 'number' ? g.value : 1, now);
                }
                g.linearRampToValueAtTime(0.0001, now + fadeSec);
                source.stop(now + fadeSec + 0.001);
                return;
            }
        } catch {
            // Fall back to immediate stop if AudioParam automation fails or source not started
        }

        try {
            source.stop();
        } catch {
            // Already stopped or not started
        }
    }

    /**
     * Clear all scheduled events and active sources for a specific clip
     *
     * @param {string} clipId - Clip ID to clear
     */
    clearClipEvents(clipId) {
        if (!clipId) {
            return;
        }

        // Clear scheduled transport events for this clip
        if (this.transport.clearScheduledEvents) {
            this.transport.clearScheduledEvents(event => event.clipId === clipId);
        }

        // Stop any currently playing audio sources for this clip
        const sourcesToStop = this.activeAudioSources.filter(source => source.clipId === clipId);
        sourcesToStop.forEach(source => this._fadeAndStopSource(source));

        this.activeAudioSources = this.activeAudioSources.filter(source => source.clipId !== clipId);
    }

    /**
     * Stop all active audio sources click-freely
     */
    stopAll() {
        this.activeAudioSources.forEach(source => this._fadeAndStopSource(source));
        this.activeAudioSources = [];
    }

    /**
     * Get active audio sources count
     */
    getStats() {
        return {
            activeAudioSources: this.activeAudioSources.length
        };
    }

    /**
     * Get list of active audio sources
     */
    getActiveSources() {
        return [...this.activeAudioSources];
    }
}
