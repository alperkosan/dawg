/**
 * InstrumentService - Extracted from NativeAudioEngine
 * 
 * Handles all instrument lifecycle management:
 * - Creation and destruction
 * - Mute/Solo control
 * - Routing to mixer channels
 * - Sample buffer management
 * 
 * @module lib/core/services/InstrumentService
 */

import { getProjectBufferManager } from '../../audio/ProjectBufferManager.js';
import { workspaceSignal } from '../../project/workspaceLifetime.js';
import { tempo } from '../../audio/synth/LFO.js';
import { InstrumentFactory } from '../../audio/instruments/index.js';
import { logger, NAMESPACES } from '../../utils/debugLogger.js';
import { prepareNotes } from '../utils/channelNotes.js';

export class InstrumentService {
    /**
     * @param {NativeAudioEngine} engine - Parent audio engine
     */
    constructor(engine) {
        this.engine = engine;
        this.instruments = new Map();
        this.sampleBuffers = new Map();
        this.sampleCache = new Map();
        this.metrics = {
            instrumentsCreated: 0
        };
    }

    /**
     * Get audio context from parent engine
     */
    get audioContext() {
        return this.engine.audioContext;
    }

    /**
     * Create a new instrument
     * @param {Object} instrumentData - Instrument configuration
     * @returns {Promise<Object>} Created instrument instance
     */
    async createInstrument(instrumentData) {
        const signal = workspaceSignal();
        try {
            // Use InstrumentFactory for centralized creation
            const existingBuffer = instrumentData.audioBuffer || this.sampleBuffers.get(instrumentData.id);

            const instrument = await InstrumentFactory.createPlaybackInstrument(
                instrumentData,
                this.audioContext,
                {
                    useCache: true,
                    existingBuffer: existingBuffer
                }
            );

            if (!instrument) {
                throw new Error(`InstrumentFactory returned null for ${instrumentData.name}`);
            }

            if (signal.aborted) {
                instrument.dispose?.();
                signal.throwIfAborted();
            }
            this.instruments.set(instrumentData.id, instrument);
            this.metrics.instrumentsCreated++;
            prepareNotes([[instrumentData.id, instrument]]);

            // Apply active audio quality polyphony & Low Load mode to newly created instruments
            if (this.engine?.settings?.maxPolyphony && typeof instrument.setMaxPolyphony === 'function') {
                instrument.setMaxPolyphony(this.engine.settings.maxPolyphony);
            }
            if (typeof instrument.setLowLoadMode === 'function') {
                instrument.setLowLoadMode(this.engine?.settings?.enableRealTimeEffects === false);
            }

            // Apply initial mute state when hydrating saved projects
            if (instrumentData.isMuted) {
                this.setInstrumentMute(instrumentData.id, true);
            }

            logger.info(NAMESPACES.AUDIO, `Instrument created: ${instrumentData.name} (${instrumentData.type})`);

            return instrument;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, `Failed to create instrument ${instrumentData.name}:`, error);
            throw error;
        }
    }

    /**
     * Remove an instrument
     * @param {string} instrumentId - ID of instrument to remove
     */
    removeInstrument(instrumentId) {
        const instrument = this.instruments.get(instrumentId);
        if (!instrument) return false;

        try {
            // Stop all voices
            if (typeof instrument.allNotesOff === 'function') {
                instrument.allNotesOff();
            }

            // Cleanup instrument resources
            if (typeof instrument.dispose === 'function') {
                instrument.dispose();
            } else if (typeof instrument.destroy === 'function') {
                instrument.destroy();
            }

            // Remove from maps
            this.instruments.delete(instrumentId);
            this.sampleBuffers.delete(instrumentId);
            this._pruneSampleCache();

            logger.info(NAMESPACES.AUDIO, `Instrument removed: ${instrumentId}`);
            return true;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, `Failed to remove instrument ${instrumentId}:`, error);
            return false;
        }
    }

    /**
     * Get an instrument by ID
     * @param {string} instrumentId 
     * @returns {Object|undefined}
     */
    getInstrument(instrumentId) {
        return this.instruments.get(instrumentId);
    }

    /**
     * Check if instrument exists
     * @param {string} instrumentId 
     * @returns {boolean}
     */
    hasInstrument(instrumentId) {
        return this.instruments.has(instrumentId);
    }

    /**
     * Set instrument mute state
     * @param {string} instrumentId 
     * @param {boolean} isMuted 
     */
    setInstrumentMute(instrumentId, isMuted) {
        const instrument = this.instruments.get(instrumentId);
        if (!instrument) {
            logger.warn(NAMESPACES.AUDIO, `Instrument ${instrumentId} not found for mute operation`);
            return false;
        }

        try {
            // Nothing to give back: its volume was never taken away. Projects say "not muted" of every channel when they open
            if (!isMuted && !instrument.isMuted) return true;
            instrument.isMuted = Boolean(isMuted);
            if (typeof instrument.setMute === 'function') {
                instrument.setMute(isMuted);
            } else {
                // Support both output GainNode and masterGain (when output was swapped to panNode!)
                const gainNode = instrument.masterGain?.gain
                    ? instrument.masterGain
                    : (instrument.output?.gain ? instrument.output : null);
                if (gainNode?.gain) {
                    const now = this.audioContext.currentTime;
                    if (isMuted) {
                        if (gainNode.gain.value > 0.0001) {
                            instrument._preMuteGain = gainNode.gain.value;
                        }
                        gainNode.gain.setTargetAtTime(0, now, 0.005);
                    } else {
                        const restoreGain = instrument._preMuteGain ?? instrument.data?.gain ?? instrument.volume ?? 0.8;
                        gainNode.gain.setTargetAtTime(restoreGain, now, 0.005);
                    }
                }
            }

            logger.info(NAMESPACES.AUDIO, `Instrument ${instrumentId} ${isMuted ? 'muted' : 'unmuted'}`);
            return true;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, `Failed to set mute for instrument ${instrumentId}:`, error);
            return false;
        }
    }

    /**
     * Stop all notes on all instruments
     */
    allNotesOff() {
        this.instruments.forEach(instrument => {
            if (typeof instrument.allNotesOff === 'function') {
                instrument.allNotesOff();
            }
        });
    }

    /**
     * Update BPM for all instruments that support it
     * @param {number} bpm 
     */
    updateBPM(bpm) {
        tempo.bpm = bpm;
        this.instruments.forEach(instrument => {
            if (typeof instrument.updateBPM === 'function') {
                try {
                    instrument.updateBPM(bpm);
                } catch (error) {
                    logger.warn(NAMESPACES.AUDIO, `Failed to update BPM for instrument:`, error);
                }
            }
        });
    }

    /**
     * Clean unused sample buffers
     * @param {Set<string>} activeInstrumentIds 
     */
    cleanUnusedBuffers(activeInstrumentIds = new Set()) {
        const toRemove = [];

        this.sampleBuffers.forEach((buffer, instrumentId) => {
            if (!activeInstrumentIds.has(instrumentId)) {
                toRemove.push(instrumentId);
            }
        });

        toRemove.forEach(id => {
            this.sampleBuffers.delete(id);
        });

        this._pruneSampleCache();
        if (toRemove.length > 0) {
            logger.debug(NAMESPACES.AUDIO, `Cleaned ${toRemove.length} unused sample buffers`);
        }
    }

    _pruneSampleCache() {
        const active = new Set(this.sampleBuffers.values());
        for (const [url, buffer] of this.sampleCache) {
            if (!active.has(buffer)) this.sampleCache.delete(url);
        }
    }

    // Callers also preload a single newly added channel. Other channels remain active.
    async preloadSamples(instrumentDataList, preloaded = null) {
        const signal = workspaceSignal();
        const manager = getProjectBufferManager();
        await Promise.all(instrumentDataList.map(async inst => {
            if (inst.type !== 'sample' || !inst.url) return;
            try {
                const provided = inst.audioBuffer?.numberOfChannels ? inst.audioBuffer : null;
                const buffer = provided || preloaded?.get(inst.url) || this.sampleCache.get(inst.url)
                    || await manager.getBuffer(inst.url, this.audioContext, signal);
                signal.throwIfAborted();
                this.sampleCache.set(inst.url, buffer);
                this.sampleBuffers.set(inst.id, buffer);
            } catch (error) {
                signal.throwIfAborted();
                logger.warn(NAMESPACES.AUDIO, `Failed to preload sample for ${inst.id}:`, error);
            }
        }));
        this._pruneSampleCache();
    }

    /**
     * Get all instruments
     * @returns {Map<string, Object>}
     */
    getAll() {
        return this.instruments;
    }

    /**
     * Get instrument count
     * @returns {number}
     */
    get count() {
        return this.instruments.size;
    }

    /**
     * Dispose all instruments and cleanup
     */
    dispose() {
        this.instruments.forEach((instrument, id) => {
            this.removeInstrument(id);
        });
        this.sampleBuffers.clear();
        this.sampleCache.clear();
    }
}
