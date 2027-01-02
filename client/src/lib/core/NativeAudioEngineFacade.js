/**
 * NativeAudioEngineFacade - Thin Orchestrator for Audio Engine
 * 
 * This facade delegates all operations to specialized services while
 * maintaining backward compatibility with the existing NativeAudioEngine API.
 * 
 * Architecture:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │                  NativeAudioEngineFacade                         │
 * │                     (Thin Orchestrator)                          │
 * │  ┌──────────────┬──────────────┬──────────────┬───────────────┐ │
 * │  │ Instrument   │    Mixer     │   Transport  │    Effect     │ │
 * │  │   Service    │   Service    │   Service    │    Service    │ │
 * │  └──────────────┴──────────────┴──────────────┴───────────────┘ │
 * │  ┌──────────────┬──────────────┬──────────────┐                 │
 * │  │   Worklet    │ Performance  │   Playback   │                 │
 * │  │   Service    │   Service    │   Service    │                 │
 * │  └──────────────┴──────────────┴──────────────┘                 │
 * └─────────────────────────────────────────────────────────────────┘
 * 
 * Benefits:
 * - Reduced file size (2599 → ~400 lines)
 * - Better testability (isolated services)
 * - Faster hot reload (smaller modules)
 * - Lower memory pressure (tree-shakeable)
 * 
 * @module lib/core/NativeAudioEngineFacade
 */

// Core systems
import { rackLevelOf } from '../audio/rackLevel.js';
import { NativeTransportSystem } from './NativeTransportSystem.js';
import { ImprovedWorkletManager } from '../audio/ImprovedWorkletManager.js';
// ✅ MIGRATION: Using PlaybackFacade instead of monolithic PlaybackManager
import { PlaybackFacade } from './PlaybackFacade.js';

// Services (extracted from this class)
import { InstrumentService } from './services/InstrumentService.js';
import { withBack } from '../audio/instruments/layer/LayeredInstrument.js';
import { prepareNotes } from './utils/channelNotes.js';
import { MixerService } from './services/MixerService.js';
import { TransportService } from './services/TransportService.js';
import { WorkletService } from './services/WorkletService.js';
import { EffectService } from './services/EffectService.js';
import { PerformanceService } from './services/PerformanceService.js';
import { WasmService } from './services/WasmService.js';
import { PlaybackService } from './services/PlaybackService.js';
import { SchedulerService } from './services/SchedulerService.js';

// WASM components
import { wasmAudioEngine } from './WasmAudioEngine.js';
import { UnifiedMixerNode } from './UnifiedMixerNode.js';

// Utils
import { setGlobalAudioContext } from '../utils/audioUtils.js';
import { logger, NAMESPACES } from '../utils/debugLogger.js';
import { mixerInsertManager } from './MixerInsertManager.js';
import { followTransport } from '../audio/effects/songTempo.js';
import { LatencyCompensator } from './utils/LatencyCompensator.js';

export class NativeAudioEngineFacade {
    constructor(callbacks = {}) {
        // =================== CORE AUDIO CONTEXT ===================
        this.audioContext = null;
        this.isInitialized = false;

        // =================== CALLBACKS ===================
        this.setPlaybackState = callbacks.setPlaybackState || (() => { });
        this.setTransportPosition = callbacks.setTransportPosition || (() => { });
        this.onPatternChange = callbacks.onPatternChange || (() => { });
        this.onMixerLevels = callbacks.onMixerLevels || (() => { });

        // =================== CORE SYSTEMS ===================
        this.transport = null;
        this.workletManager = null;
        // ✅ MIGRATION: PlaybackFacade replaces PlaybackManager
        this.playbackFacade = null;
        this.latencyCompensator = null;

        // =================== WASM MIXER ===================
        // Disabled by default: MixerService routes all MixerInserts directly to masterBusInput.
        // Leaving UnifiedMixerWorklet attached to masterBusInput processed 32 empty channels
        // every 128 samples and posted 70Hz zero-level IPC messages to the main thread.
        this.useWasmMixer = false;
        this.unifiedMixer = null;
        this.channelAllocator = new Map();
        this.nextChannelIdx = 0;

        // =================== SERVICES (Lazy initialized) ===================
        this._instrumentService = null;
        this._mixerService = null;
        this._transportService = null;
        this._workletService = null;
        this._effectService = null;
        this._performanceService = null;
        this._wasmService = null;
        this._playbackService = null;
        this._schedulerService = null;

        // =================== LEGACY COMPATIBILITY ===================
        // These Maps are accessed directly by some components
        // Services use these as their backing store
        this.instruments = new Map();
        this.mixerInserts = new Map();
        this.instrumentToInsert = new Map();
        this.patterns = new Map();
        this.sampleBuffers = new Map();
        this.sampleCache = new Map();

        // Pattern state
        this.activePatternId = null;
        this.patternLength = 64;
        this.currentStep = 0;

        // Master bus nodes
        this.masterBusInput = null;
        this.masterBusGain = null;
        this.masterGain = null;
        this.masterAnalyzer = null;

        // Load persisted audio quality settings before AudioContext creation
        let persistedQuality = null;
        if (typeof window !== 'undefined') {
            try {
                const raw = window.localStorage.getItem('dawg-audio-quality-v1');
                if (raw) persistedQuality = JSON.parse(raw);
            } catch { /* ignore storage errors */ }
        }

        // Settings: calibrate 'balanced' preset to the pro mixing sweet spot (44.1 kHz + 'playback' buffer)
        // and migrate legacy saved 'balanced' presets that used tight 10ms 'interactive'/'balanced' buffers.
        const isLegacyBalanced = persistedQuality?.preset === 'balanced' && (
            persistedQuality?.latencyHint === 'interactive' ||
            persistedQuality?.latencyHint === 'balanced' ||
            persistedQuality?.sampleRate === 48000
        );
        if (isLegacyBalanced) {
            persistedQuality = {
                ...persistedQuality,
                sampleRate: 44100,
                latencyHint: 'playback',
                maxPolyphony: 24,
                lookaheadTime: 0.16,
                scheduleAheadTime: 0.2,
                enableRealTimeEffects: true,
            };
            if (typeof window !== 'undefined') {
                try {
                    window.localStorage.setItem('dawg-audio-quality-v1', JSON.stringify(persistedQuality));
                } catch { /* ignore storage errors */ }
            }
        }

        this.settings = {
            bufferSize: persistedQuality?.bufferSize || 256,
            latencyHint: persistedQuality?.latencyHint || 'playback',
            sampleRate: persistedQuality?.sampleRate || 44100,
            maxPolyphony: persistedQuality?.maxPolyphony || 24,
            ppq: persistedQuality?.ppq || 96,
            lookaheadTime: persistedQuality?.lookaheadTime || 0.16,
            scheduleAheadTime: persistedQuality?.scheduleAheadTime || 0.2,
            enableRealTimeEffects: persistedQuality?.enableRealTimeEffects ?? true,
            preset: persistedQuality?.preset || 'balanced',
        };
        this._currentQualitySettings = persistedQuality ? { ...this.settings } : null;
        this._qualityBypassedEffects = new Set();

        // Metrics
        this.metrics = {
            instrumentsCreated: 0,
            channelsCreated: 0,
            effectsCreated: 0,
            activeVoices: 0,
            cpuUsage: 0,
            audioLatency: 0,
            dropouts: 0,
            lastUpdateTime: 0
        };
    }

    // =================== LEGACY COMPATIBILITY GETTERS ===================

    get playbackManager() {
        return this.playbackFacade;
    }

    get performanceMonitor() {
        return this.performanceService;
    }

    // =================== SERVICE GETTERS (Lazy Init) ===================

    get instrumentService() {
        if (!this._instrumentService) {
            this._instrumentService = new InstrumentService(this);
            // Sync with legacy map
            this._instrumentService.instruments = this.instruments;
            this._instrumentService.sampleBuffers = this.sampleBuffers;
            this._instrumentService.sampleCache = this.sampleCache;
        }
        return this._instrumentService;
    }

    get mixerService() {
        if (!this._mixerService) {
            this._mixerService = new MixerService(this);
            // Sync with legacy maps
            this._mixerService.mixerInserts = this.mixerInserts;
            this._mixerService.instrumentToInsert = this.instrumentToInsert;
            this._mixerService.channelAllocator = this.channelAllocator;
        }
        return this._mixerService;
    }

    get transportService() {
        if (!this._transportService) {
            this._transportService = new TransportService(this);
        }
        return this._transportService;
    }

    get workletService() {
        if (!this._workletService) {
            this._workletService = new WorkletService(this);
        }
        return this._workletService;
    }

    get effectService() {
        if (!this._effectService) {
            this._effectService = new EffectService(this);
        }
        return this._effectService;
    }

    get performanceService() {
        if (!this._performanceService) {
            this._performanceService = new PerformanceService(this);
        }
        return this._performanceService;
    }

    get wasmService() {
        if (!this._wasmService) {
            this._wasmService = new WasmService(this);
            // Sync with existing WASM state
            this._wasmService.unifiedMixer = this.unifiedMixer;
            this._wasmService.channelAllocator = this.channelAllocator;
            this._wasmService.useWasmMixer = this.useWasmMixer;
        }
        return this._wasmService;
    }

    get playbackService() {
        if (!this._playbackService) {
            this._playbackService = new PlaybackService(this);
        }
        return this._playbackService;
    }

    get schedulerService() {
        if (!this._schedulerService) {
            this._schedulerService = new SchedulerService(this);
        }
        return this._schedulerService;
    }

    // =================== INITIALIZATION ===================

    async initialize() {
        if (this.isInitialized) return this;

        try {
            logger.info(NAMESPACES.AUDIO, '🚀 Initializing NativeAudioEngineFacade...');

            // Create AudioContext
            const ContextConstructor = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new ContextConstructor({
                latencyHint: this.settings.latencyHint,
                sampleRate: this.settings.sampleRate
            });

            setGlobalAudioContext(this.audioContext);

            // Initialize latency compensator
            this.latencyCompensator = new LatencyCompensator(this.audioContext, this.mixerInserts);

            // Initialize Wasm Engine
            await wasmAudioEngine.initialize(this.audioContext);

            // Initialize Transport
            this.transport = new NativeTransportSystem(this.audioContext);
            this._setupTransportCallbacks();

            // Initialize Worklet Manager
            this.workletManager = new ImprovedWorkletManager(this.audioContext);
            await this.workletService.loadRequiredWorklets();

            // Setup Master Bus via MixerService
            await this._setupMasterAudioChain();

            // Initialize WASM Mixer
            if (this.useWasmMixer) {
                await this._initializeWasmMixer();
            }

            // ✅ MIGRATION: Initialize PlaybackFacade instead of monolithic PlaybackManager
            // This delegates to PlaybackService (503 lines) + SchedulerService (387 lines)
            // Replaces PlaybackManager (3,282 lines)
            this.playbackFacade = new PlaybackFacade(this);
            this._setupPlaybackFacadeCallbacks();

            // Start performance monitoring
            this.performanceService.start();

            // Apply persisted timing/polyphony quality settings if user saved custom preferences
            if (this._currentQualitySettings) {
                this.applyQualitySettings(this._currentQualitySettings, { persist: false });
            }

            // Start mixer insert manager
            mixerInsertManager.setAudioEngine(this);
            mixerInsertManager.startGlobalMonitor();

            this.isInitialized = true;
            logger.info(NAMESPACES.AUDIO, '✅ NativeAudioEngineFacade initialized');

            return this;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, '❌ Initialization failed:', error);
            throw error;
        }
    }

    async initializeWithContext(existingContext) {
        this.audioContext = existingContext;
        return this.initialize();
    }

    async resumeAudioContext() {
        if (this.audioContext?.state === 'suspended') {
            await this.audioContext.resume();
            logger.info(NAMESPACES.AUDIO, 'AudioContext resumed');
        }
    }

    // =================== PRIVATE INITIALIZATION ===================

    async _setupMasterAudioChain() {
        // ✅ DELEGATION: Let MixerService handle master bus creation to ensure consistency
        // This ensures MixerInsert('master') is created and registered correctly
        await this.mixerService.initializeMasterBus();

        // Sync local references from MixerService
        this.masterBusInput = this.mixerService.masterBusInput;
        this.masterBusGain = this.mixerService.masterBusGain;
        this.masterGain = this.mixerService.masterGain;
        this.masterAnalyzer = this.mixerService.masterAnalyzer;

        logger.info(NAMESPACES.AUDIO, 'Master audio chain setup delegated to MixerService');
    }

    async _initializeWasmMixer() {
        logger.info(NAMESPACES.AUDIO, '🚀 Initializing UnifiedMixerNode...');

        this.unifiedMixer = new UnifiedMixerNode(this.audioContext, 32);
        await this.unifiedMixer.initialize();

        // Connect to master bus
        this.unifiedMixer.connect(this.masterBusInput);

        // Level metering callback
        this.unifiedMixer.onLevelsUpdate = (levels) => this._processWasmLevels(levels);

        // Link transport
        if (this.transport) {
            this.transport.linkAudioEngine(this);
        }

        logger.info(NAMESPACES.AUDIO, '✅ UnifiedMixerNode ready');
    }

    _setupTransportCallbacks() {
        followTransport(this.transport);
        this.transport.on('start', () => this.performanceService.start());
        // Keep performanceService running while stopped so CPU/memory/latency stay live

        this.transport.on('pause', () => {
            this.instruments.forEach(instrument => {
                if (instrument.allNotesOff) instrument.allNotesOff();
            });
        });

        this.transport.on('tick', (data) => {
            // Throttle React/Zustand transport display updates to ~24Hz (42ms) —
            // canvas/CSS playheads read transport.getCurrentStep() directly via rAF.
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (now - (this._lastTransportUiEmit || 0) < 42) return;
            this._lastTransportUiEmit = now;

            const playbackService = this.playbackFacade?.getPlaybackService();
            if (playbackService?.positionTracker) {
                const position = playbackService.positionTracker.getDisplayPosition();
                this.setTransportPosition(position.display, position.stepFloat);
            } else {
                const currentStep = data.step || this.transport.ticksToSteps(data.position);
                this.setTransportPosition(data.formatted, currentStep);
            }
        });
    }

    _setupPlaybackFacadeCallbacks() {
        // ✅ MIGRATION: Setup callbacks for PlaybackFacade
        // Only emit positionUpdate from playbackFacade when transport isn't actively playing
        // (e.g. manual seek/stop), avoiding duplicate 60Hz+60Hz Zustand updates during playback.
        this.playbackFacade.on('positionUpdate', (data) => {
            if (!this.transport?.isPlaying) {
                this.setTransportPosition(data.formatted, data.step);
            }
        });

        this.playbackFacade.on('patternChange', (data) => {
            this.onPatternChange(data);
        });
    }

    _processWasmLevels(levels) {
        if (!this.onMixerLevels || !levels) return;
        // Convert Float32Array [L0, R0, L1, R1, ...] into { [trackId]: { left, right } }
        if (ArrayBuffer.isView(levels)) {
            const levelsMap = {};
            this.channelAllocator.forEach((chIdx, trackId) => {
                const offset = chIdx * 2;
                if (offset + 1 < levels.length) {
                    const left = Number.isFinite(levels[offset]) ? levels[offset] : 0;
                    const right = Number.isFinite(levels[offset + 1]) ? levels[offset + 1] : 0;
                    levelsMap[trackId] = { left, right };
                }
            });
            if (Object.keys(levelsMap).length > 0) {
                this.onMixerLevels(levelsMap);
            }
            return;
        }
        this.onMixerLevels(levels);
    }

    // =================== PLAYBACK CONTROL (Delegated to PlaybackFacade) ===================

    play(startStep = 0) {
        if (!this.isInitialized) return this;
        // ✅ MIGRATION: Delegate to PlaybackFacade
        return this.playbackFacade.play(startStep);
    }

    stop() {
        if (!this.isInitialized) return this;
        // ✅ MIGRATION: Delegate to PlaybackFacade
        return this.playbackFacade.stop();
    }

    pause() {
        if (!this.isInitialized) return this;
        // ✅ MIGRATION: Delegate to PlaybackFacade
        return this.playbackFacade.pause();
    }

    resume() {
        if (!this.isInitialized) return this;
        // ✅ MIGRATION: Delegate to PlaybackFacade
        return this.playbackFacade.resume();
    }

    setBPM(bpm) {
        if (this.transport) this.transport.setBPM(bpm);
        // ✅ MIGRATION: PlaybackFacade handles loop settings updates
        if (this.playbackFacade) {
            const playbackService = this.playbackFacade.getPlaybackService();
            playbackService?._updateLoopSettings?.();
        }
        this.instrumentService.updateBPM(bpm);
        return this;
    }

    setPlaybackMode(mode) {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        this.playbackFacade?.setPlaybackMode(mode);
        return this;
    }

    getPlaybackMode() {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        return this.playbackFacade?.getPlaybackMode() || 'pattern';
    }

    setLoopPoints(startStep, endStep) {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        this.playbackFacade?.setLoopPoints(startStep, endStep);
        return this;
    }

    setLoopEnabled(enabled) {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        this.playbackFacade?.setLoopEnabled(enabled);
        return this;
    }

    enableAutoLoop() {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        this.playbackFacade?.enableAutoLoop();
        return this;
    }

    jumpToStep(step) {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        this.playbackFacade?.jumpToStep(step);
        return this;
    }

    jumpToBar(bar) {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        this.playbackFacade?.jumpToBar(bar);
        return this;
    }

    getCurrentPosition() {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        return this.playbackFacade?.getCurrentPosition() || 0;
    }

    getLoopInfo() {
        // ✅ MIGRATION: Delegate to PlaybackFacade
        return this.playbackFacade?.getLoopInfo() || {
            start: 0, end: 64, length: 64, enabled: true, auto: true
        };
    }

    // =================== INSTRUMENT MANAGEMENT (Delegated) ===================

    async createInstrument(instrumentData) {
        const instrument = await this.instrumentService.createInstrument(instrumentData);

        // Handle routing
        if (instrumentData.mixerTrackId) {
            this.routeInstrumentToInsert(instrumentData.id, instrumentData.mixerTrackId);
        }

        return instrument;
    }

    removeInstrument(instrumentId) {
        return this.instrumentService.removeInstrument(instrumentId);
    }

    setInstrumentMute(instrumentId, isMuted) {
        return this.instrumentService.setInstrumentMute(instrumentId, isMuted);
    }

    updateInstrumentParameters(instrumentId, changes) {
        if (!instrumentId || !changes) return false;
        const { rackVolume, rackPan, ...params } = changes;
        let instrument = this.instruments.get(instrumentId);
        let updated = false;

        // The channel's own volume and pan are behind the instrument, which knows nothing of them
        if (rackVolume !== undefined || rackPan !== undefined) {
            const { volume, pan } = instrument?.automation?.own?.level || { volume: 0, pan: 0 };
            instrument?.automation?.setOwn(rackLevelOf({ rackVolume: rackVolume ?? volume, rackPan: rackPan ?? pan }));
            if (!Object.keys(params).length) return Boolean(instrument);
        }

        if (params.mixerTrackId !== undefined) {
            this.routeInstrumentToInsert(instrumentId, params.mixerTrackId);
            updated = true;
        }

        if (params.isMuted !== undefined) {
            this.setInstrumentMute(instrumentId, params.isMuted);
            updated = true;
        }

        if (instrument) {
            if (typeof instrument.updateParameters === 'function') {
                instrument.updateParameters(params);
                if (params.pads !== undefined) this.mixerService.routePads(instrumentId);
                if (params.back !== undefined) {
                    instrument = withBack(instrument, params.back);
                    this.instruments.set(instrumentId, instrument);
                    prepareNotes([[instrumentId, instrument]]);
                }
                updated = true;
            } else if (instrument.data) {
                Object.assign(instrument.data, params);
                updated = true;
            }
        }

        return updated;
    }

    disconnectInstrumentFromTrack(instrumentId, trackId = null) {
        return this.mixerService.disconnectInstrumentFromTrack(instrumentId, trackId);
    }

    async preloadSamples(instrumentData, preloaded) {
        return this.instrumentService.preloadSamples(instrumentData, preloaded);
    }

    cleanUnusedBuffers(activeIds) {
        return this.instrumentService.cleanUnusedBuffers(activeIds);
    }

    // =================== MIXER CONTROL (Delegated) ===================

    createMixerInsert(insertId, label = '') {
        return this.mixerService.createMixerInsert(insertId, label);
    }

    removeMixerInsert(insertId) {
        return this.mixerService.removeMixerInsert(insertId);
    }

    createSend(trackId, busId, level = 0.5, preFader = false) {
        return this.mixerService.createSend(trackId, busId, level, preFader);
    }

    removeSend(trackId, busId) {
        return this.mixerService.removeSend(trackId, busId);
    }

    updateSendLevel(trackId, busId, level) {
        return this.mixerService.updateSendLevel(trackId, busId, level);
    }

    updateSendPreFader(trackId, busId, preFader) {
        return this.mixerService.updateSendPreFader(trackId, busId, preFader);
    }

    routeInsertToMaster(sourceId) {
        return this.mixerService.routeInsertToMaster(sourceId);
    }

    routeInsertToBusExclusive(sourceId, targetBusId) {
        return this.mixerService.routeInsertToBusExclusive(sourceId, targetBusId);
    }

    setTrackOutput(trackId, targetId) {
        return this.mixerService.setTrackOutput(trackId, targetId);
    }

    routeInstrumentToInsert(instrumentId, insertId) {
        return this.mixerService.routeInstrumentToInsert(instrumentId, insertId);
    }

    // The sample editor can replace an instrument's output when its FX chain changes.
    reconnectInstrumentToTrack(instrumentId, trackId) {
        return this.routeInstrumentToInsert(instrumentId, trackId);
    }

    setChannelVolume(channelId, volume) {
        return this.mixerService.setChannelVolume(channelId, volume);
    }

    setChannelPan(channelId, pan) {
        return this.mixerService.setChannelPan(channelId, pan);
    }

    setChannelMute(channelId, muted) {
        return this.mixerService.setChannelMute(channelId, muted);
    }

    setChannelMono(channelId, mono) {
        return this.mixerService.setChannelMono(channelId, mono);
    }

    setMasterVolume(volume) {
        return this.mixerService.setMasterVolume(volume);
    }

    setMasterPan(pan) {
        const masterInsert = this.mixerInserts.get('master');
        if (masterInsert?.setPan) {
            masterInsert.setPan(pan);
        }
    }

    getMasterVolume() {
        return this.mixerService.getMasterVolume();
    }

    // =================== EFFECT MANAGEMENT (Delegated) ===================

    addEffectToInsert(insertId, effectType, settings = {}, storeEffectId = null) {
        return this.effectService.addEffect(insertId, effectType, settings, storeEffectId);
    }

    removeEffectFromInsert(insertId, effectId) {
        return this.effectService.removeEffect(insertId, effectId);
    }

    toggleEffectOnInsert(insertId, effectId) {
        return this.effectService.toggleEffect(insertId, effectId);
    }

    updateEffectParameter(insertId, effectId, param, value) {
        return this.effectService.updateEffect(insertId, effectId, param, value);
    }

    reorderEffect(insertId, sourceIndex, destIndex) {
        return this.effectService.reorderEffect(insertId, sourceIndex, destIndex);
    }

    // =================== PATTERN MANAGEMENT ===================

    setActivePattern(patternId, { reschedule = true } = {}) {
        this.activePatternId = patternId;
        const playback = this.playbackFacade;
        if (!playback) return this;
        playback.activePatternId = patternId;
        // Browsing patterns must leave the song loop and current notes alone.
        if (playback.getPlaybackMode() === 'song') return this;
        const service = playback.getPlaybackService();
        service.schedulerAdapter?.onPatternChange?.(patternId);
        if (reschedule && playback.isPlaying) playback.reschedule('active-pattern-change');
        else service._updateLoopSettings();
        return this;
    }

    schedulePattern() {
        if (this.playbackFacade) {
            this.playbackFacade.reschedule('pattern-schedule');
        }
    }

    // =================== AUDIO QUALITY SETTINGS ===================

    /**
     * Apply audio quality settings from the Audio Quality Settings panel
     * Delegates to transport and instruments for timing/polyphony updates
     * @param {Object} settings - Settings from AudioQualityManager
     * @returns {Object} Result with success flag
     */
    applyQualitySettings(settings, options = { persist: true }) {
        if (!this.isInitialized && options.persist !== false) {
            logger.warn(NAMESPACES.AUDIO, 'Cannot apply quality settings: engine not initialized');
            return { success: false, error: 'Engine not initialized' };
        }

        logger.info(NAMESPACES.AUDIO, '🎛️ Applying audio quality settings:', settings);

        try {
            const requiresReload = Boolean(
                this.audioContext && (
                    (settings.sampleRate && settings.sampleRate !== this.audioContext.sampleRate) ||
                    (settings.latencyHint && settings.latencyHint !== this.settings.latencyHint)
                )
            );

            // ✅ Apply PPQ to transport while preserving loop length in steps
            if (settings.ppq && this.transport && this.transport.ppq !== settings.ppq) {
                const oldTicksPerStep = this.transport.ticksPerStep || (this.transport.ppq / 4) || 24;
                const loopStartStep = this.transport.loopState
                    ? Math.round((this.transport.loopState.startTick || 0) / oldTicksPerStep)
                    : 0;
                const loopEndStep = this.transport.loopState
                    ? Math.round((this.transport.loopState.endTick || 64 * oldTicksPerStep) / oldTicksPerStep)
                    : 64;
                const loopEnabled = this.transport.loopState?.enabled ?? true;

                this.transport.ppq = settings.ppq;
                this.transport.ticksPerStep = settings.ppq / 4;
                this.transport.ticksPerBar = settings.ppq * (this.transport.timeSignature?.[0] || 4);

                if (this.transport.loopState?.setPoints) {
                    this.transport.loopState.setPoints(loopStartStep, Math.max(loopStartStep + 4, loopEndStep), loopEnabled);
                }
                logger.info(NAMESPACES.AUDIO, `PPQ updated to ${settings.ppq}`);
            }

            // ✅ Apply Lookahead Time (Transport + ContinuousScheduler)
            if (settings.lookaheadTime && this.transport) {
                this.settings.lookaheadTime = settings.lookaheadTime;
                this.transport.lookAhead = settings.lookaheadTime * 1000;
                if (this.transport.lookaheadScheduler) {
                    this.transport.lookaheadScheduler.baseLookahead = settings.lookaheadTime;
                }
                const continuousScheduler = this.playbackFacade?.getPlaybackService?.()?.schedulerAdapter?.continuousScheduler;
                if (continuousScheduler) {
                    continuousScheduler.lookaheadTime = settings.lookaheadTime;
                }
                logger.info(NAMESPACES.AUDIO, `Lookahead updated to ${settings.lookaheadTime * 1000}ms`);
            }

            // ✅ Apply Schedule Ahead Time
            if (settings.scheduleAheadTime && this.transport) {
                this.settings.scheduleAheadTime = settings.scheduleAheadTime;
                this.transport.scheduleAheadTime = settings.scheduleAheadTime;
                logger.info(NAMESPACES.AUDIO, `Schedule ahead time updated to ${settings.scheduleAheadTime * 1000}ms`);
            }

            // ✅ Apply Max Polyphony
            if (settings.maxPolyphony) {
                this.settings.maxPolyphony = settings.maxPolyphony;
                this.instruments.forEach((instrument) => {
                    if (typeof instrument.setMaxPolyphony === 'function') {
                        instrument.setMaxPolyphony(settings.maxPolyphony);
                    }
                });
                logger.info(NAMESPACES.AUDIO, `Max polyphony set to ${settings.maxPolyphony}`);
            }

            // ✅ Apply Real-Time Effects toggle (bypasses/restores insert FX AND heavy synth built-in FX)
            if (typeof settings.enableRealTimeEffects === 'boolean') {
                this.settings.enableRealTimeEffects = settings.enableRealTimeEffects;
                const lowLoad = !settings.enableRealTimeEffects;

                // Toggle Low Load optimization on synths (bypasses built-in Convolver/Chorus/Delay & caps unison)
                this.instruments?.forEach((instrument) => {
                    if (typeof instrument.setLowLoadMode === 'function') {
                        instrument.setLowLoadMode(lowLoad);
                    }
                });

                if (this.mixerInserts) {
                    this.mixerInserts.forEach((insert, insertId) => {
                        const fxMap = insert.effects;
                        if (!fxMap) return;
                        fxMap.forEach((fx, fxId) => {
                            const key = `${insertId}:${fxId}`;
                            if (!settings.enableRealTimeEffects) {
                                if (!fx.bypass) {
                                    this._qualityBypassedEffects.add(key);
                                    insert.setEffectBypass?.(fxId, true);
                                    fx.bypass = true;
                                }
                            } else if (this._qualityBypassedEffects.has(key)) {
                                this._qualityBypassedEffects.delete(key);
                                insert.setEffectBypass?.(fxId, false);
                                fx.bypass = false;
                            }
                        });
                    });
                }
            }

            // Store merged settings
            const merged = {
                ...this.settings,
                ...settings,
            };
            this._currentQualitySettings = merged;

            // Persist for next session (especially sampleRate & latencyHint)
            if (options.persist !== false && typeof window !== 'undefined') {
                try {
                    window.localStorage.setItem('dawg-audio-quality-v1', JSON.stringify(merged));
                } catch { /* ignore quota errors */ }
            }

            this.performanceService?.updateMetrics?.();
            logger.info(NAMESPACES.AUDIO, '✅ Audio quality settings applied successfully');
            return { success: true, requiresReload };

        } catch (error) {
            logger.error(NAMESPACES.AUDIO, 'Failed to apply quality settings:', error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Get current quality settings
     * @returns {Object} Current quality settings
     */
    getQualitySettings() {
        if (this._currentQualitySettings) {
            return { ...this._currentQualitySettings };
        }

        return {
            preset: this.settings?.preset || 'balanced',
            sampleRate: this.audioContext?.sampleRate || this.settings?.sampleRate || 44100,
            latencyHint: this.settings?.latencyHint || 'playback',
            ppq: this.transport?.ppq || this.settings?.ppq || 96,
            lookaheadTime: (this.transport?.lookAhead || 160) / 1000,
            scheduleAheadTime: this.transport?.scheduleAheadTime || 0.2,
            maxPolyphony: this.settings?.maxPolyphony || 24,
            enableRealTimeEffects: this.settings?.enableRealTimeEffects ?? true,
        };
    }

    // =================== PERFORMANCE & STATS ===================

    getEngineStats() {
        return this.performanceService.getEngineStats();
    }

    getAnalysisData(nodeId = 'master-spectrum') {
        if (!this.masterAnalyzer) return null;

        const bufferLength = this.masterAnalyzer.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        this.masterAnalyzer.getByteFrequencyData(dataArray);

        return {
            frequencyData: dataArray,
            bufferLength,
            sampleRate: this.audioContext.sampleRate,
            nodeId
        };
    }

    // =================== AUDITION ===================

    auditionNoteOn(instrumentId, pitch, velocity = 0.8, params = null) {
        const instrument = this.instruments.get(instrumentId);
        if (instrument?.triggerNote) {
            instrument.triggerNote(pitch, velocity, null, null, params);
        }
    }

    auditionNoteOff(instrumentId, pitch) {
        const instrument = this.instruments.get(instrumentId);
        if (instrument?.releaseNote) {
            instrument.releaseNote(pitch);
        }
    }

    // =================== CLEANUP ===================

    dispose() {
        logger.info(NAMESPACES.AUDIO, '🧹 Disposing NativeAudioEngineFacade...');

        // Stop services
        this.performanceService.dispose();
        mixerInsertManager.stopGlobalMonitor();

        // PlaybackService.dispose() already stops playback. A caller may also
        // have read lazy services before initialization finished.
        if (this.playbackFacade) {
            this.playbackFacade.dispose();
        } else {
            this._playbackService?.dispose();
            this._schedulerService?.dispose();
        }
        this.playbackFacade = null;
        this._playbackService = null;
        this._schedulerService = null;

        // Dispose transport
        this.transport?.dispose();

        // Dispose instruments
        this.instrumentService.dispose();

        // Dispose WASM mixer
        if (this.unifiedMixer) {
            this.unifiedMixer.dispose?.();
            this.unifiedMixer = null;
        }

        // Dispose mixer inserts
        this.mixerInserts.forEach(insert => {
            insert.dispose?.();
        });
        this.mixerInserts.clear();

        // Disconnect master nodes
        this.masterBusInput?.disconnect();
        this.masterBusGain?.disconnect();
        this.masterGain?.disconnect();

        // Close AudioContext
        if (this.audioContext && this.audioContext.state !== 'closed') {
            this.audioContext.close();
        }

        this.isInitialized = false;
        logger.info(NAMESPACES.AUDIO, '✅ NativeAudioEngineFacade disposed');
    }
}

// Factory function for backward compatibility
export function createAudioEngine(callbacks = {}) {
    return new NativeAudioEngineFacade(callbacks);
}
