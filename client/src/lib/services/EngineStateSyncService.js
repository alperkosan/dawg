/**
 * EngineStateSyncService
 * 
 * Handles synchronization between React Stores (Zustand) and the NativeAudioEngine.
 * Extracts this complex logic from the legacy AudioContextService.
 */

import { workspaceSignal } from '../project/workspaceLifetime.js';
import { lacksRecordings, reportMissingSounds } from '../project/missingSounds.js';
import { AudioEngineGlobal } from '../core/AudioEngineGlobal';
import { normalizeEffectParam, normalizeEffectSettings } from '../audio/effects/parameterMappings.js';
import { effectRegistry } from '../audio/EffectRegistry';
import { MixerService } from './MixerService';
import { faderGain } from '../utils/levelScale.js';

export class EngineStateSyncService {
    static instance = null;

    static getInstance() {
        if (!this.instance) this.instance = new EngineStateSyncService();
        return this.instance;
    }

    constructor() {
        this.pendingMixerSync = false;
        // Batch mode: suppresses syncs during project restore
        this._batchMode = false;
        this._pendingBatchSync = false;
        this._syncDebounceTimer = null;
    }

    /**
     * Enable/disable batch mode for project restore
     * When enabled, syncs are suppressed and queued for a single sync at the end
     */
    setBatchMode(enabled) {
        const wasInBatchMode = this._batchMode;
        this._batchMode = enabled;

        // When exiting batch mode, ALWAYS perform final sync
        // This ensures instruments are connected to mixer after project restore
        if (wasInBatchMode && !enabled) {
            this._pendingBatchSync = false;
            console.log('📦 Batch mode ended - performing final sync...');
            // _runSyncMixerTracks finishes by awaiting instrument creation and routing.
            return this.syncMixerTracks();
        }
    }

    /**
     * Check if currently in batch mode
     */
    isInBatchMode() {
        return this._batchMode;
    }

    /**
     * Normalize legacy send formats (object) into modern array structure
     */
    _normalizeTrackSends(track) {
        if (!track) return [];
        if (Array.isArray(track.sends)) {
            return track.sends
                .filter(send => send && send.busId)
                .map(send => ({
                    busId: send.busId,
                    level: typeof send.level === 'number' ? Math.max(0, Math.min(1, send.level)) : 0,
                    preFader: !!send.preFader
                }));
        }
        if (!track.sends || typeof track.sends !== 'object') return [];
        return Object.entries(track.sends)
            .filter(([key]) => key && !key.endsWith('_muted'))
            .map(([busId, value]) => {
                const numericValue = typeof value === 'number' ? value : 0;
                const levelLinear = numericValue > 1 ? Math.pow(10, numericValue / 20) : numericValue;
                return {
                    busId,
                    level: Math.max(0, Math.min(1, levelLinear)),
                    preFader: false
                };
            });
    }

    /**
     * Detect structural changes in mixer state (vs parameter changes)
     * Structural changes require full sync, parameter changes are handled by UI
     * 
     * ✅ OPTIMIZED: Effect changes are NOT structural - they only affect the internal
     * chain of a single track and don't require full mixer re-routing.
     * 
     * @param {Object} state - Current mixer state
     * @param {Object} prevState - Previous mixer state
     * @returns {Object} { hasStructuralChanges, changes: [] }
     */
    detectStructuralChanges(state, prevState) {
        const changes = [];

        // Track count changed (add/remove)
        if (state.mixerTracks?.length !== prevState.mixerTracks?.length) {
            changes.push('track_count');
        }

        // Send channel configuration changed
        if (state.sendChannels?.length !== prevState.sendChannels?.length) {
            changes.push('send_channels');
        }

        // Check for routing changes (send bus assignments)
        if (state.mixerTracks && prevState.mixerTracks) {
            const routingChanged = state.mixerTracks.some((track, idx) => {
                const prevTrack = prevState.mixerTracks[idx];
                if (!prevTrack || track.id !== prevTrack.id) return true;

                // Check if send routing changed (not levels, just assignments)
                const currentSends = this._normalizeTrackSends(track);
                const prevSends = this._normalizeTrackSends(prevTrack);

                if (currentSends.length !== prevSends.length) return true;

                return currentSends.some((send, i) => {
                    const prevSend = prevSends[i];
                    return !prevSend || send.busId !== prevSend.busId;
                });
            });

            if (routingChanged) {
                changes.push('routing');
            }
        }

        // ✅ REMOVED: Effect changes are NOT structural
        // Effects are managed internally by MixerInsert and don't require full mixer re-routing
        // Effect add/remove/reorder is handled by EffectService and MixerInsert._rebuildChain()

        return {
            hasStructuralChanges: changes.length > 0,
            changes
        };
    }

    /**
     * Sync mixer tracks from store to audio engine
     * Respects batch mode - queues sync if in batch mode
     */
    async syncMixerTracks() {
        // If in batch mode, queue the sync for later
        if (this._batchMode) {
            this._pendingBatchSync = true;
            return;
        }

        // Prevent concurrent syncMixerTracks calls from racing and stacking duplicate effects
        if (this._syncMixerPromise) {
            this._resyncMixerAfterCurrent = true;
            return this._syncMixerPromise;
        }

        this._syncMixerPromise = (async () => {
            try {
                do {
                    this._resyncMixerAfterCurrent = false;
                    await this._runSyncMixerTracks();
                } while (this._resyncMixerAfterCurrent && !this._batchMode);
            } finally {
                this._syncMixerPromise = null;
            }
        })();
        return this._syncMixerPromise;
    }

    async _runSyncMixerTracks() {
        const signal = workspaceSignal();
        const engine = AudioEngineGlobal.get();
        if (!engine) {
            console.warn('⚠️ Cannot sync mixer tracks: audio engine not ready');
            this.pendingMixerSync = true;
            return;
        }
        this.pendingMixerSync = false;

        try {
            let mixerTracks = [];
            let mixerState = null;
            try {
                const { useMixerStore } = await import('@/store/useMixerStore');
                const state = useMixerStore.getState();
                mixerTracks = state.mixerTracks || [];
                mixerState = useMixerStore.getState;
            } catch (importError) {
                if (typeof window !== 'undefined' && window.__DAWG_STORES__?.useMixerStore) {
                    const state = window.__DAWG_STORES__.useMixerStore.getState();
                    mixerTracks = state.mixerTracks || [];
                } else {
                    console.warn('⚠️ Cannot access mixer store - mixer tracks may not be synced');
                    return;
                }
            }

            console.log(`🎛️ Syncing ${mixerTracks.length} mixer tracks to audio engine...`);

            if (signal.aborted) return;
            const normalizedTracks = mixerTracks.map(track => ({
                ...track,
                sends: this._normalizeTrackSends(track)
            }));

            const trackMap = new Map(normalizedTracks.map(track => [track.id, track]));

            const ensureInsertForTrack = (track) => {
                if (!track) return null;
                try {
                    // Loading an instrument may already have opened its insert, still at the default level
                    const insert = engine.mixerInserts?.get(track.id)
                        || engine.createMixerInsert(track.id, track.name || track.id);
                    if (insert) {
                        if (typeof track.volume === 'number') insert.setGain(faderGain(track.volume));
                        if (typeof track.pan === 'number') insert.setPan(track.pan);
                    }
                    return insert || null;
                } catch (error) {
                    console.error(`❌ Failed to create mixer insert for track ${track.id}:`, error);
                    return null;
                }
            };

            const rtEffectsDisabled = engine.settings?.enableRealTimeEffects === false;

            for (const track of normalizedTracks) {
                const insert = ensureInsertForTrack(track);
                if (!insert) continue;

                const desiredEffects = Array.isArray(track.insertEffects) ? track.insertEffects : [];
                const desiredEffectIds = new Set(desiredEffects.map(e => e?.id).filter(Boolean));

                // Remove stale audio effects that no longer exist in store (e.g. after switching projects)
                if (insert.effects && insert.effects.size > 0) {
                    for (const existingId of Array.from(insert.effects.keys())) {
                        if (!desiredEffectIds.has(existingId)) {
                            engine.removeEffectFromInsert?.(track.id, existingId) || insert.removeEffect?.(existingId);
                            engine._qualityBypassedEffects?.delete(`${track.id}:${existingId}`);
                        }
                    }
                }

                if (desiredEffects.length > 0) {
                    for (const effect of desiredEffects) {
                        try {
                            const effectExists = insert.effects?.has(effect.id);
                            if (!effectExists) {
                                let mergedSettings = effect.settings || {};
                                if (effect.type === 'Compressor') {
                                    const { pluginConfig } = await import('@/config/pluginConfig.jsx');
                                    const compressorDefaults = pluginConfig?.Compressor?.defaultSettings || {};
                                    mergedSettings = { ...compressorDefaults, ...mergedSettings };
                                }
                                if (signal.aborted) return;
                                await engine.addEffectToInsert(
                                    track.id,
                                    effect.type,
                                    mergedSettings,
                                    effect.id
                                );
                            }
                            if (signal.aborted) return;
                            if (insert.effects?.has(effect.id)) {
                                const key = `${track.id}:${effect.id}`;
                                const storeBypass = effect.bypass === true;
                                if (rtEffectsDisabled) {
                                    if (!storeBypass) {
                                        engine._qualityBypassedEffects?.add(key);
                                    }
                                    insert.setEffectBypass(effect.id, true);
                                } else {
                                    engine._qualityBypassedEffects?.delete(key);
                                    insert.setEffectBypass(effect.id, storeBypass);
                                }
                            }
                        } catch (error) {
                            console.error(`❌ Failed to add effect ${effect.type} to insert ${track.id}:`, error);
                        }
                    }
                }
                // One that was missing was added at the end
                if (desiredEffects.length > 1) insert.arrangeEffects?.(desiredEffects.map(e => e?.id));
            }

            engine.mixerService?.connectOutputs(normalizedTracks);
            engine.mixerService?.connectSidechains(normalizedTracks);

            for (const track of normalizedTracks) {
                const wanted = new Set(track.sends.map(send => send.busId)), running = engine.mixerInserts?.get(track.id);
                for (const busId of [...(running?.sends?.keys?.() || [])]) if (!wanted.has(busId)) running.removeSend?.(busId);
                if (!track.sends.length) continue;
                const sourceInsert = ensureInsertForTrack(track);
                if (!sourceInsert) continue;

                for (const send of track.sends) {
                    if (!send?.busId) continue;
                    let busInsert = engine.mixerInserts?.get(send.busId);
                    if (!busInsert) {
                        const busTrackState = trackMap.get(send.busId);
                        busInsert = ensureInsertForTrack(busTrackState);
                    }
                    if (!busInsert) continue;

                    const level = typeof send.level === 'number' ? send.level : 0;
                    const hasSend = sourceInsert?.sends && typeof sourceInsert.sends.has === 'function'
                        ? sourceInsert.sends.has(send.busId)
                        : false;

                    if (hasSend) {
                        try {
                            sourceInsert.setSendLevel(send.busId, level);
                            sourceInsert.updateSendPreFader?.(send.busId, !!send.preFader);
                        } catch (e) { console.warn(e); }
                        continue;
                    }
                    try {
                        engine.createSend(track.id, send.busId, level, !!send.preFader);
                    } catch (error) {
                        console.error(`❌ Failed to recreate send ${track.id} → ${send.busId}:`, error);
                    }
                }
            }

            if (mixerState) MixerService.applySwitches(mixerState());

            if (typeof engine.refreshAllMixerConnections === 'function') {
                engine.refreshAllMixerConnections();
            }

            if (!signal.aborted) await this.syncInstrumentsToMixerInserts();
        } catch (error) {
            console.error('❌ Failed to sync mixer tracks:', error);
        }
    }

    async _createInstrument(engine, instrument, signal) {
        try {
            if (instrument.type === 'sample' && instrument.url && !engine.sampleBuffers?.has(instrument.id)) {
                await engine.preloadSamples?.([instrument]);
            }
            if (signal.aborted) return null;
            const result = await engine.createInstrument(instrument);
            if (signal.aborted) return null;
            const created = engine.instruments?.get(instrument.id) || result;
            if (lacksRecordings(created)) reportMissingSounds([instrument.name]);
            return created;
        } catch (error) {
            if (!signal.aborted) console.error(`Failed to create instrument ${instrument.id}:`, error);
            return null;
        }
    }

    /** Another sound in the same channel. One that is still being built is waited for: it may be the one before. */
    async rebuildInstrument(id) {
        const signal = workspaceSignal();
        await this._pendingInstrumentCreations?.get(id);
        const engine = AudioEngineGlobal.get();
        if (!engine || signal.aborted) return;
        engine.removeInstrument(id);
        engine.sampleBuffers?.delete(id);
        await this.syncInstrumentsToMixerInserts(true);
    }

    /**
     * Sync existing instruments to mixer inserts
     */
    async syncInstrumentsToMixerInserts(silent = false) {
        const signal = workspaceSignal();
        // If in batch mode, skip (will be called after batch ends)
        if (this._batchMode) return;

        const engine = AudioEngineGlobal.get();
        if (!engine) return;

        try {
            let instruments = [];
            try {
                const { useInstrumentsStore } = await import('@/store/useInstrumentsStore');
                const state = useInstrumentsStore.getState();
                instruments = state.instruments || [];
            } catch (importError) {
                if (typeof window !== 'undefined' && window.__DAWG_STORES__?.useInstrumentsStore) {
                    const state = window.__DAWG_STORES__.useInstrumentsStore.getState();
                    instruments = state.instruments || [];
                } else return;
            }

            if (!silent) {
                console.log(`🎵 Syncing ${instruments.length} instruments to mixer inserts...`);
            }

            if (signal.aborted) return;
            // A second sync must wait for the same creation, not report readiness early.
            // IDs can repeat in the next workspace or in a separate export engine.
            if (this._creationSignal !== signal || this._creationEngine !== engine) {
                this._creationSignal = signal;
                this._creationEngine = engine;
                this._pendingInstrumentCreations = new Map();
            }
            const pending = this._pendingInstrumentCreations;
            for (const instrument of instruments) {
                if (signal.aborted) return;
                if (!instrument.mixerTrackId) continue;
                let audioEngineInstrument = engine.instruments?.get(instrument.id);
                if (!audioEngineInstrument) {
                    if (!pending.has(instrument.id)) {
                        const creation = this._createInstrument(engine, instrument, signal)
                            .finally(() => pending.delete(instrument.id));
                        pending.set(instrument.id, creation);
                    }
                    audioEngineInstrument = await pending.get(instrument.id);
                    if (signal.aborted) return;
                    if (!audioEngineInstrument) continue;
                }

                let mixerInsert = engine.mixerInserts?.get(instrument.mixerTrackId);
                if (!mixerInsert) {
                    try {
                        mixerInsert = engine.createMixerInsert(instrument.mixerTrackId, instrument.mixerTrackId);
                        if (!mixerInsert) continue;
                        await new Promise(resolve => setTimeout(resolve, 10)); // Yield to allow processing
                    } catch (createError) {
                        continue;
                    }
                }

                const currentRoute = engine.instrumentToInsert?.get(instrument.id);
                let needsRouting = true;
                if (currentRoute === instrument.mixerTrackId) {
                    const insert = engine.mixerInserts?.get(instrument.mixerTrackId);
                    if (insert && audioEngineInstrument.output) {
                        // Check actual connection in AudioNode graph if possible, or trust internal map
                        const isConnected = insert.instruments?.has(instrument.id);
                        if (isConnected) needsRouting = true; // Force verify Wasm route - simplified
                    }
                }

                if (needsRouting) {
                    // Ported from routeInstrumentWithRetry logic
                    let success = false;
                    for (let attempt = 0; attempt < 5; attempt++) {
                        if (signal.aborted) return;
                        const insert = engine.mixerInserts?.get(instrument.mixerTrackId);
                        if (audioEngineInstrument.output && insert) {
                            try {
                                // Use engine.routeInstrumentToInsert so old insert/node is disconnected cleanly
                                if (typeof engine.routeInstrumentToInsert === 'function') {
                                    success = engine.routeInstrumentToInsert(instrument.id, instrument.mixerTrackId);
                                } else if (insert.connectInstrument) {
                                    try { audioEngineInstrument.output.disconnect(); } catch {}
                                    success = insert.connectInstrument(instrument.id, audioEngineInstrument.output);
                                    if (success) {
                                        engine.instrumentToInsert.set(instrument.id, instrument.mixerTrackId);
                                    }
                                }
                                if (success) {
                                    break;
                                }
                            } catch (e) { }
                        }
                        if (!success) await new Promise(resolve => setTimeout(resolve, 100 * Math.pow(1.5, attempt)));
                    }
                }
            }

        } catch (error) {
            console.error('❌ Failed to sync instruments:', error);
        }
    }

    async syncSendChannels() {
        const engine = AudioEngineGlobal.get();
        if (!engine) return;
        try {
            const { useMixerStore } = await import('@/store/useMixerStore');
            const state = useMixerStore.getState();
            const sendChannels = state.sendChannels || [];
            sendChannels.forEach(channel => {
                if (!engine.mixerInserts.has(channel.id)) {
                    engine.createMixerInsert(channel.id, channel.name);
                }
            });
        } catch (e) { }
    }
}
