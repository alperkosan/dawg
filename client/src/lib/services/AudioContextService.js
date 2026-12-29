// lib/services/AudioContextService.js - Enhanced with Interface Layer
// DAWG - AudioContextService v3.0 with Native Interface APIs
// Refactored to use decoupled services (IdleOptimizationManager, InterfaceService)

// Imports removed: effectRegistry, normalizeEffectParam
import EventBus from '../core/EventBus';
import { audioAssetManager } from '../audio/AudioAssetManager';
// import { effectRegistry } from '../audio/EffectRegistry'; // Unused
// import { normalizeEffectParam, normalizeEffectSettings } from '../audio/effects/parameterMappings.js'; // Unused

// Decoupled Services
import { IdleOptimizationManager } from '../audio/IdleOptimizationManager';
import { InterfaceService } from './InterfaceService';
import { MixerService } from './MixerService';
import { EffectService } from './EffectService';
import { InstrumentService } from './InstrumentService';
import { AudioAnalysisService } from './AudioAnalysisService';

// ✅ PHASE 2: Unified TransportController
import { initializeTransportController, getTransportController } from '../core/TransportController';

export class AudioContextService {
  static instance = null;
  static audioEngine = null;
  static isSubscriptionsSetup = false;
  static pendingMixerSync = false;

  static _idleManager = null;
  static _transportController = null; // ✅ PHASE 2: TransportController instance

  // =================== INTERFACE LAYER DELEGATION ===================
  // Delegates to InterfaceService for backward compatibility and clean access
  static get timeline() { return InterfaceService.getInstance().getTimeline(); }
  static get parameters() { return InterfaceService.getInstance().getParameters(); }
  static get loop() { return InterfaceService.getInstance().getLoopManager(); }
  static get events() { return InterfaceService.getInstance().eventBus; }

  // Specialized APIs (Deprecated direct access, use getters above)
  static get timelineAPI() { return this.timeline; }
  static get parameterSync() { return this.parameters; }
  static get loopManager() { return this.loop; }

  // =================== SINGLETON PATTERN ===================

  static getInstance() {
    if (!this.instance) {
      this.instance = new AudioContextService();
    }
    return this.instance;
  };

  static getAudioEngine() {
    return this.audioEngine;
  }

  static getAudioContext() {
    return this.audioEngine?.audioContext;
  }

  // ✅ PHASE 2: Get TransportController instance
  static getTransportController() {
    return this._transportController || getTransportController();
  }

  static async setAudioEngine(engine) {
    this.audioEngine = engine;

    // Initialize AudioAssetManager with AudioContext
    if (engine?.audioContext) {
      audioAssetManager.setAudioContext(engine.audioContext);
      console.log("✅ AudioAssetManager initialized");
    }

    // Initialize Interface Layer via Service
    InterfaceService.getInstance().initialize(engine);

    // Setup store subscriptions for reactive updates
    if (!this.isSubscriptionsSetup) {
      await this._setupStoreSubscriptions();
      this.isSubscriptionsSetup = true;
    }

    // Initialize Idle Optimization via Manager
    if (this._idleManager) {
      this._idleManager.dispose();
    }
    this._idleManager = new IdleOptimizationManager(engine);

    // ✅ PHASE 2: Initialize Unified TransportController
    this._transportController = initializeTransportController(engine);
    console.log('🎮 TransportController initialized and linked to audio engine');

    // Eagerly bind usePlaybackStore to TransportController so Spacebar works before first toolbar click
    try {
      const { usePlaybackStore } = await import('@/store/usePlaybackStore');
      await usePlaybackStore.getState()._initController();
    } catch (err) {
      console.warn('⚠️ Failed to eagerly init playback store controller:', err);
    }

    // Ensure AudioContext is resumed
    if (engine?.audioContext && engine.audioContext.state === 'suspended') {
      try {
        await engine.audioContext.resume();
        console.log('✅ AudioContext resumed after engine set');
      } catch (error) {
        console.warn('⚠️ Failed to resume AudioContext:', error);
      }
    }

    if (this.pendingMixerSync) {
      console.log('🔁 Pending mixer sync detected - running now');
      await this._syncMixerTracksToAudioEngine();
    }

    // Ensure Send Channels (Reverb/Delay) are initialized
    this._syncSendChannels();

    console.log("✅ AudioContextService v3.1: Native Engine + Interface Service + Idle Manager ready");
    return engine;
  };

  // =================== STORE INTEGRATION ===================
  /**
   * Store subscription management
   * Uses batch mode awareness and debouncing for optimal performance
   */
  static async _setupStoreSubscriptions() {
    console.log('📡 Setting up store subscriptions...');

    // Initial sync
    const syncService = (await import('./EngineStateSyncService.js')).EngineStateSyncService.getInstance();
    await syncService.syncMixerTracks();

    // Debounce timer for structural syncs
    let structuralSyncTimer = null;
    const STRUCTURAL_SYNC_DEBOUNCE = 50; // ms

    // Subscribe to Mixer Store with smart structural change detection
    const { useMixerStore } = await import('@/store/useMixerStore');
    useMixerStore.subscribe(async (state, prevState) => {
      // Skip if in batch mode (project restore in progress)
      if (syncService.isInBatchMode()) return;

      // ✅ PROFESSIONAL DAW ARCHITECTURE:
      // Only sync on STRUCTURAL changes (add/remove tracks, routing changes, effect structure)
      // Parameter changes (volume, pan, mute, solo, send levels) are handled by UI → AudioEngine directly

      const { hasStructuralChanges, changes } = syncService.detectStructuralChanges(state, prevState);

      if (hasStructuralChanges) {
        // Debounce structural syncs to prevent multiple rapid syncs
        if (structuralSyncTimer) clearTimeout(structuralSyncTimer);
        structuralSyncTimer = setTimeout(async () => {
          console.log(`🔧 Structural changes detected: ${changes.join(', ')} - syncing mixer...`);
          await syncService.syncMixerTracks();
        }, STRUCTURAL_SYNC_DEBOUNCE);
      }
    });

    // Subscribe to Instruments Store
    const { useInstrumentsStore } = await import('@/store/useInstrumentsStore');
    useInstrumentsStore.subscribe(async (state, prevState) => {
      // Skip if in batch mode (project restore in progress)
      if (syncService.isInBatchMode()) return;

      if (state.instruments !== prevState.instruments) {
        await syncService.syncInstrumentsToMixerInserts(true); // silent = true
      }
    });

    console.log('✅ Store subscriptions set up successfully');
  }

  // Legacy callers share the same in-flight mixer and instrument creation promises.
  static async _syncMixerTracksToAudioEngine() {
    const { EngineStateSyncService } = await import('./EngineStateSyncService.js');
    this.pendingMixerSync = false;
    return EngineStateSyncService.getInstance().syncMixerTracks();
  }

  static async _syncInstrumentsToMixerInserts() {
    const { EngineStateSyncService } = await import('./EngineStateSyncService.js');
    return EngineStateSyncService.getInstance().syncInstrumentsToMixerInserts();
  }

  // =================== BRIDGE METHODS ===================

  static updateMixerParam(trackId, param, value) {
    if (!this.audioEngine) return;
    if (param === 'volume' && this.audioEngine.setChannelVolume) {
      const linearValue = this.dbToLinear(value);
      this.audioEngine.setChannelVolume(trackId, linearValue);
    } else if (param === 'pan' && this.audioEngine.setChannelPan) {
      this.audioEngine.setChannelPan(trackId, value);
    } else if (param.startsWith('eq.') && this.audioEngine.setChannelEQ) {
      const eqParam = param.split('.')[1];
      this.audioEngine.setChannelEQ(trackId, eqParam, value);
    }
  }

  static setMuteState(trackId, muted) {
    if (this.audioEngine?.setChannelMute) this.audioEngine.setChannelMute(trackId, muted);
  }

  static setMonoState(trackId, mono) {
    if (this.audioEngine?.setChannelMono) this.audioEngine.setChannelMono(trackId, mono);
  }

  static setSoloState(soloedChannels, mutedChannels = new Set()) {
    if (!this.audioEngine?.mixerInserts) return;
    const isAnySoloed = soloedChannels.size > 0;
    this.audioEngine.mixerInserts.forEach((insert, insertId) => {
      if (insertId === 'master') return;
      const isSoloed = soloedChannels.has(insertId);
      const isManuallyMuted = mutedChannels.has(insertId);
      if (isAnySoloed) {
        if (this.audioEngine.setChannelMute) this.audioEngine.setChannelMute(insertId, !isSoloed);
      } else {
        if (this.audioEngine.setChannelMute) this.audioEngine.setChannelMute(insertId, isManuallyMuted);
      }
    });
  }

  // =================== EFFECTS MANAGEMENT ===================

  /**
   * @deprecated Use EffectService.rebuildMasterChain
   */
  static async rebuildMasterChain(trackState) {
    return EffectService.rebuildMasterChain(trackState);
  }


  /**
   * @deprecated Use EffectService.rebuildSignalChain
   */
  static async rebuildSignalChain(trackId, trackState) {
    return EffectService.rebuildSignalChain(trackId, trackState);
  }

  /**
   * @deprecated Use EffectService.reorderEffects
   */
  static reorderInsertEffects(trackId, sourceIndex, destinationIndex) {
    return EffectService.reorderEffects(trackId, sourceIndex, destinationIndex);
  }

  /**
   * @deprecated Use EffectService.toggleBypass
   */
  static toggleEffectBypass(trackId, effectId, bypass) {
    return EffectService.toggleBypass(trackId, effectId, bypass);
  }

  static getTrackState(trackId) {
    try {
      if (typeof window !== 'undefined' && window.__DAWG_STORES__?.useMixerStore) {
        const state = window.__DAWG_STORES__.useMixerStore.getState();
        return state.mixerTracks?.find(t => t.id === trackId);
      }
    } catch (e) { }
    return null;
  }

  /**
   * @deprecated Use EffectService.updateEffectParam
   */
  static updateEffectParam(trackId, effectId, param, value) {
    return EffectService.updateEffectParam(trackId, effectId, param, value);
  }

  /**
   * @deprecated Use EffectService.getEffectNode
   */
  static getEffectNode(trackId, effectId) {
    return EffectService.getEffectNode(trackId, effectId);
  }

  /**
   * @deprecated Use InstrumentService.previewSample
   */
  static previewSample(instrumentId, trackId, velocity = 0.8) {
    return InstrumentService.previewSample(instrumentId, trackId, velocity);
  }

  /**
   * @deprecated Use InstrumentService.stopPreview
   */
  static stopSamplePreview(instrumentId) {
    return InstrumentService.stopPreview(instrumentId);
  }

  /**
   * @deprecated Use InstrumentService.updateParameters
   */
  static updateInstrumentParams(instrumentId, params) {
    return InstrumentService.updateParameters(instrumentId, params);
  }

  /**
   * @deprecated Use InstrumentService.requestBuffer
   */
  static async requestInstrumentBuffer(instrumentId) {
    return InstrumentService.requestBuffer(instrumentId);
  }

  static dbToLinear(db) {
    return Math.pow(10, db / 20);
  }

  // =================== INSTRUMENT CREATION ===================

  /**
   * @deprecated Use InstrumentService.createInstrument
   */
  static async createInstrument(instrument) {
    return InstrumentService.createInstrument(instrument);
  }

  /**
   * @deprecated Use InstrumentService._syncInstrumentParams (private) or updateParameters
   */
  static async _syncInstrumentParams(instrumentId) {
    // This was an internal helper, delegating to InstrumentService's private logic if possible, 
    // but better to just use InstrumentService public API or duplicate logic if strictly needed.
    // Since it was checking store state, InstrumentService now handles this.
    // For now, we can check if InstrumentService has a way to trigger sync, or just rely on InstrumentService.updateParameters
    // InstrumentService._syncInstrumentParams is private. 
    // We cannot access it easily. However, createInstrument called this.
    // We delegated createInstrument to InstrumentService, which calls its own _syncInstrumentParams.
    // So this method might be unused unless called externally.
    // If called externally, we should probably warn or try to replicate using updateParameters.
    // But for now, let's leave it empty or log warning, as consumers should use InstrumentService.
    console.warn('AudioContextService._syncInstrumentParams is deprecated and no-op. Use InstrumentService.');
  }

  /**
   * @deprecated Use InstrumentService.updateParameters
   */
  static updateInstrumentParameters(instrumentId, params) {
    return InstrumentService.updateParameters(instrumentId, params);
  }

  /**
   * @deprecated Use InstrumentService.setMute
   */
  static setInstrumentMute(instrumentId, isMuted) {
    return InstrumentService.setMute(instrumentId, isMuted);
  }

  /**
   * @deprecated Use InstrumentService.reconcile
   */
  static async reconcileInstrument(instrumentId, instrumentData) {
    return InstrumentService.reconcile(instrumentId, instrumentData);
  }

  static dispose() {
    if (this._idleManager) {
      this._idleManager.dispose();
      this._idleManager = null;
    }

    // ✅ PHASE 2: Dispose TransportController
    if (this._transportController) {
      this._transportController.dispose();
      this._transportController = null;
    }

    this.audioEngine = null;
    this.pendingMixerSync = false;
    AudioAnalysisService.getInstance().stop();
    this.instance = null;
  }

  // =================== VISUALIZATION SUPPORT ===================

  /**
   * @deprecated Use EffectService.getEffectNode
   */
  static getEffectAudioNode(trackId, effectId) {
    return EffectService.getEffectNode(trackId, effectId);
  }

  /**
   * @deprecated Use MixerService.getChannelNode (if available) or access insert.output
   */
  static getChannelAudioNode(trackId) {
    // MixerService doesn't expose this yet, but we can access engine global
    const audioEngine = this.getAudioEngine();
    const insert = audioEngine?.mixerInserts?.get(trackId);
    return insert?.output || null;
  }

  // =================== DYNAMIC MIXER INSERT API ===================

  /**
   * @deprecated Use MixerService.createMixerInsert
   */
  static createMixerInsert(trackId, label = '') {
    return MixerService.createMixerInsert(trackId, label);
  }

  /**
   * @deprecated Use InstrumentService.routeWithRetry
   */
  static async routeInstrumentWithRetry(instrumentId, mixerTrackId, maxRetries = 5, baseDelay = 100) {
    return InstrumentService.routeWithRetry(instrumentId, mixerTrackId, maxRetries, baseDelay);
  }

  /**
   * @deprecated Use MixerService.removeMixerInsert
   */
  static removeMixerInsert(trackId) {
    return MixerService.removeMixerInsert(trackId);
  }

  /**
   * @deprecated Use InstrumentService.routeToInsert
   */
  static routeInstrumentToInsert(instrumentId, trackId) {
    return InstrumentService.routeToInsert(instrumentId, trackId);
  }

  /**
   * @deprecated Use EffectService.addEffect
   */
  static async addEffectToInsert(trackId, effectType, settings = {}) {
    return EffectService.addEffect(trackId, effectType, settings);
  }

  /**
   * @deprecated Use EffectService.removeEffect
   */
  static removeEffectFromInsert(trackId, effectId) {
    return EffectService.removeEffect(trackId, effectId);
  }

  /**
   * @deprecated Use EffectService.updateEffectParam
   */
  static updateInsertEffectParam(trackId, effectId, paramName, value) {
    return EffectService.updateEffectParam(trackId, effectId, paramName, value);
  }
  // Delegated to MixerService for better separation of concerns
  // These methods are kept for backward compatibility

  /**
   * Set track volume - delegates to MixerService
   * @deprecated Import MixerService directly for new code
   */
  static setTrackVolume(trackId, db) {
    return MixerService.setTrackVolume(trackId, db);
  }

  /**
   * Set track pan - delegates to MixerService
   * @deprecated Import MixerService directly for new code
   */
  static setTrackPan(trackId, pan) {
    return MixerService.setTrackPan(trackId, pan);
  }

  /**
   * Set track mute - delegates to MixerService
   * @deprecated Import MixerService directly for new code
   */
  static setTrackMute(trackId, muted) {
    return MixerService.setTrackMute(trackId, muted);
  }

  /**
   * Set track solo - delegates to MixerService
   * @deprecated Import MixerService directly for new code
   */
  static async setTrackSolo(trackId, solo) {
    return MixerService.setTrackSolo(trackId, solo);
  }

  /**
   * Set send level - delegates to MixerService
   * @deprecated Import MixerService directly for new code
   */
  static setSendLevel(trackId, sendId, level) {
    return MixerService.setSendLevel(trackId, sendId, level);
  }

  /**
   * Set effect bypass - delegates to MixerService
   * @deprecated Import MixerService directly for new code
   */
  static setEffectBypass(trackId, effectId, bypassed) {
    return MixerService.setEffectBypass(trackId, effectId, bypassed);
  }

  /**
   * Set master volume - delegates to MixerService
   * @deprecated Import MixerService directly for new code
   */
  static setMasterVolume(db) {
    return MixerService.setMasterVolume(db);
  }

  // =================== LEGACY COMPATIBILITY ===================
  // Keep old method names for backward compatibility

  static setInsertGain(trackId, gain) {
    return MixerService.setInsertGain(trackId, gain);
  }

  static setInsertPan(trackId, pan) {
    return MixerService.setInsertPan(trackId, pan);
  }

  // =================== UTILITY METHODS ===================

  static getInsertAnalyzer(trackId) {
    return MixerService.getAnalyzer(trackId);
  }

  static getMixerInsert(trackId) {
    return MixerService.getMixerInsert(trackId);
  }

  static async _syncSendChannels() {
    if (!this.audioEngine) return;
    try {
      const { useMixerStore } = await import('@/store/useMixerStore');
      const sendChannels = useMixerStore.getState().sendChannels;
      sendChannels.forEach(channel => {
        if (!this.audioEngine.mixerInserts.has(channel.id)) {
          this.audioEngine.createMixerInsert(channel.id, channel.name);
        }
      });
    } catch (e) { }
  }
}