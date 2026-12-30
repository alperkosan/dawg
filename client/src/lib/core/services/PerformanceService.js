// Native playback, rendering, note handoff and UI measurements use independent clocks.
// Missing browser counters remain null and never become synthetic CPU or heap readings.
import { RenderLoad, readPlaybackStats } from './audioDiagnostics.js';
import { isStudioOpening, openingStillReported } from '../../audio/studioOpening.js';
import { idleDetector } from '../../utils/IdleDetector.js';
import { lastRenderTiming } from '../../audio/renderTiming.js';
import EventBus from '../EventBus.js';
import { realCPUMonitor } from '../../utils/RealCPUMonitor.js';
import { logger, NAMESPACES } from '../../utils/debugLogger.js';

export class PerformanceService {
    /**
     * @param {NativeAudioEngineFacade} engine - Parent audio engine
     */
    constructor(engine) {
        this.engine = engine;
        this.sessionStartTime = Date.now();
        this.renderLoad = new RenderLoad();
        this.lastContext = null;
        this.lastPlayback = null;
        this.unheard = { count: 0, durationMs: 0 };
        this.warnings = [];

        this.metrics = {
            instrumentsCreated: 0,
            channelsCreated: 0,
            effectsCreated: 0,
            activeVoices: 0,
            maxVoices: 32,
            activeInstruments: 0,
            activeEffects: 0,
            bypassedEffects: 0,
            cpuUsage: null,
            cpuPeak: null,
            uiFrame: null,
            renderTiming: null,
            memoryUsed: null,
            memoryTotal: null,
            memoryPercent: null,
            memorySupported: false,
            audioLatency: 0,
            sampleRate: 48000,
            bufferSize: null,
            contextState: 'suspended',
            dropouts: null,
            newDropouts: 0,
            dropoutDurationMs: null,
            averageLatencyMs: null,
            lateNotes: null,
            missedNotes: null,
            worstNoteDelayMs: null,
            sessionDuration: 0,
            lastUpdateTime: 0,
        };

        this.monitoringInterval = null;
        this.isMonitoring = false;
    }

    get audioContext() {
        return this.engine.audioContext;
    }

    start(intervalMs = 1000) {
        if (this.isMonitoring) return;

        this.isMonitoring = true;
        this.sessionStartTime = Date.now();
        this.updateMetrics();

        this.monitoringInterval = setInterval(() => {
            this.updateMetrics();
        }, intervalMs);

        logger.debug(NAMESPACES.PERFORMANCE, 'Performance monitoring started');
    }

    stop() {
        if (this.monitoringInterval) {
            clearInterval(this.monitoringInterval);
            this.monitoringInterval = null;
        }
        this.isMonitoring = false;
        this.renderLoad.detach();

        logger.debug(NAMESPACES.PERFORMANCE, 'Performance monitoring stopped');
    }

    updateMetrics() {
        const now = performance.now();
        const activeVoices = this.countActiveVoices();
        const maxVoices = this.engine.settings?.maxPolyphony || 32;
        const { activeInstruments, activeEffects, bypassedEffects } = this.countInstrumentsAndEffects();
        const audioLatency = this.getAudioLatency();
        const sampleRate = this.audioContext?.sampleRate || this.engine.settings?.sampleRate || 48000;
        const contextState = this.audioContext?.state || 'suspended';
        const bufferSize = this.audioContext?.renderQuantumSize ?? null;
        if (this.isMonitoring) this.renderLoad.attach(this.audioContext);
        const load = this.renderLoad.read(now);
        const newContext = this.audioContext !== this.lastContext;
        this.lastContext = this.audioContext;
        const playback = readPlaybackStats(this.audioContext);
        if (newContext) {
            this.unheard = { count: 0, durationMs: 0 };
            this.lastPlayback = null;
        }
        // Once something plays, a dropout is heard, however shortly after the opening
        if (playback && (isStudioOpening() || (openingStillReported() && !idleDetector.isPlaying))) {
            this.unheard.count += playback.count - (this.lastPlayback?.count ?? 0);
            this.unheard.durationMs += playback.durationMs - (this.lastPlayback?.durationMs ?? 0);
        }
        this.lastPlayback = playback ?? this.lastPlayback;
        const dropouts = playback ? playback.count - this.unheard.count : null;
        const newDropouts = newContext || dropouts === null || this.metrics.dropouts === null
            ? 0 : Math.max(0, dropouts - this.metrics.dropouts);
        const timing = this.engine.schedulerService?.stats;
        const uiFrame = realCPUMonitor.getFrameStats();

        // cpuUsage is a compatibility key. Only the browser's render load may populate it.
        const cpuUsage = load?.average ?? null;
        const cpuPeak = load ? Math.max(newContext ? 0 : (this.metrics.cpuPeak ?? 0), load.peak) : null;

        const heap = performance.memory;
        const memorySupported = Number.isFinite(heap?.usedJSHeapSize)
            && Number.isFinite(heap?.jsHeapSizeLimit) && heap.jsHeapSizeLimit > 0;
        const memoryUsed = memorySupported ? Math.round(heap.usedJSHeapSize / 1048576) : null;
        const memoryTotal = memorySupported ? Math.round(heap.jsHeapSizeLimit / 1048576) : null;
        const memoryPercent = memorySupported
            ? Math.min(100, Math.round(heap.usedJSHeapSize / heap.jsHeapSizeLimit * 100)) : null;

        const sessionDuration = Math.floor((Date.now() - this.sessionStartTime) / 1000);

        this.metrics = {
            ...this.metrics,
            activeVoices,
            maxVoices,
            activeInstruments,
            activeEffects,
            bypassedEffects,
            cpuUsage,
            cpuPeak,
            uiFrame,
            renderTiming: lastRenderTiming(),
            dropouts,
            newDropouts,
            dropoutDurationMs: playback ? Math.max(0, playback.durationMs - this.unheard.durationMs) : null,
            averageLatencyMs: playback?.averageLatencyMs ?? null,
            lateNotes: timing?.lateNotes ?? null,
            missedNotes: timing?.missedNotes ?? null,
            worstNoteDelayMs: timing?.worstNoteDelayMs ?? null,
            memoryUsed,
            memoryTotal,
            memoryPercent,
            memorySupported,
            audioLatency,
            sampleRate,
            bufferSize,
            contextState,
            sessionDuration,
            lastUpdateTime: now,
        };

        // Keep parent engine metrics object in sync
        if (this.engine.metrics) {
            this.engine.metrics.cpuUsage = cpuUsage;
            this.engine.metrics.dropouts = dropouts;
            this.engine.metrics.activeVoices = activeVoices;
            this.engine.metrics.audioLatency = audioLatency;
            this.engine.metrics.lastUpdateTime = now;
        }

        this._evaluateWarnings();

        const snapshot = this.getMetrics();
        EventBus.emit('PERFORMANCE_UPDATE', snapshot);
        EventBus.emit('PERFORMANCE_WARNING', [...this.warnings]);
    }

    _evaluateWarnings() {
        const nextWarnings = [];
        const { cpuUsage, memoryPercent, activeVoices, maxVoices } = this.metrics;

        if (this.metrics.newDropouts > 0) {
            nextWarnings.push({
                level: 'critical',
                type: 'output',
                messageTr: `Ses çıkışında ${this.metrics.newDropouts} yeni kesinti`,
                messageEn: `${this.metrics.newDropouts} new audio output interruptions`,
                tipTr: 'Ses ayarlarında daha yüksek gecikme seçmeyi dene.',
                tipEn: 'Try a higher latency setting in Audio Settings.',
            });
        }

        if (cpuUsage >= 85) {
            nextWarnings.push({
                level: 'critical',
                type: 'cpu',
                messageTr: `Ses işleme yükü kritik seviyede (%${Math.round(cpuUsage)})`,
                messageEn: `Audio render load is critical (${Math.round(cpuUsage)}%)`,
                tipTr: 'Kullanmadığın efektleri bypass et veya Ses Ayarlarından polifoniyi düşür.',
                tipEn: 'Bypass unused effects or lower max polyphony in Audio Settings.',
            });
        } else if (cpuUsage >= 65) {
            nextWarnings.push({
                level: 'warning',
                type: 'cpu',
                messageTr: `Ses işleme yükü yükseliyor (%${Math.round(cpuUsage)})`,
                messageEn: `Audio render load is elevated (${Math.round(cpuUsage)}%)`,
                tipTr: 'Gereksiz insert efektlerini kapatmak akıcılığı korur.',
                tipEn: 'Bypassing unused insert effects helps keep playback smooth.',
            });
        }

        if (memoryPercent >= 85) {
            nextWarnings.push({
                level: 'critical',
                type: 'memory',
                messageTr: `Bellek kullanımı çok yüksek (%${memoryPercent})`,
                messageEn: `Memory usage is very high (${memoryPercent}%)`,
                tipTr: 'Kullanılmayan sample dosyalarını temizle.',
                tipEn: 'Remove unused audio samples to free memory.',
            });
        }

        if (maxVoices > 0 && activeVoices / maxVoices >= 0.85) {
            nextWarnings.push({
                level: 'warning',
                type: 'voices',
                messageTr: `Ses polifonisi sınıra yaklaştı (${activeVoices}/${maxVoices})`,
                messageEn: `Voice polyphony near limit (${activeVoices}/${maxVoices})`,
                tipTr: 'Bazı notalar kesilebilir — Ses Ayarlarından polifoniyi artırabilirsin.',
                tipEn: 'Notes may get cut off — increase polyphony in Audio Settings.',
            });
        }

        this.warnings = nextWarnings;
    }

    countActiveVoices() {
        let total = 0;
        const instruments = this.engine.instruments || this.engine.instrumentService?.instruments;

        if (instruments) {
            instruments.forEach(instrument => {
                if (typeof instrument.getActiveVoiceCount === 'function') {
                    total += instrument.getActiveVoiceCount();
                } else if (instrument.activeNotes?.size) {
                    total += instrument.activeNotes.size;
                }
            });
        }

        return total;
    }

    countInstrumentsAndEffects() {
        const instruments = this.engine.instruments || this.engine.instrumentService?.instruments;
        const mixerInserts = this.engine.mixerInserts || this.engine.mixerService?.mixerInserts;
        const activeInstruments = instruments?.size || 0;
        let activeEffects = 0;
        let bypassedEffects = 0;

        if (mixerInserts) {
            mixerInserts.forEach(insert => {
                const effects = insert.getEffects?.() || (insert.effects ? Array.from(insert.effects.values()) : []);
                effects.forEach(effect => {
                    if (effect?.bypass) {
                        bypassedEffects++;
                    } else if (effect) {
                        activeEffects++;
                    }
                });
            });
        }

        return { activeInstruments, activeEffects, bypassedEffects };
    }

    getAudioLatency() {
        if (!this.audioContext) return 0;

        const baseLatency = this.audioContext.baseLatency || 0;
        const outputLatency = this.audioContext.outputLatency || 0;

        return (baseLatency + outputLatency) * 1000;
    }

    getEngineStats() {
        const instruments = this.engine.instruments || this.engine.instrumentService?.instruments;
        const mixerInserts = this.engine.mixerInserts || this.engine.mixerService?.mixerInserts;

        return {
            performance: this.getMetrics(),
            audioContext: this.audioContext ? {
                state: this.audioContext.state,
                sampleRate: this.audioContext.sampleRate,
                currentTime: this.audioContext.currentTime?.toFixed(3),
                baseLatency: this.audioContext.baseLatency?.toFixed(6) || 'unknown',
                outputLatency: this.audioContext.outputLatency?.toFixed(6) || 'unknown',
                totalLatency: this.getAudioLatency().toFixed(2) + 'ms'
            } : null,
            instruments: {
                total: instruments?.size || 0,
                byType: this.getInstrumentsByType()
            },
            mixerSystem: {
                type: 'MixerInsert',
                activeInserts: mixerInserts?.size || 0,
                description: 'Dynamic routing, unlimited channels'
            },
            workletManager: this.engine.workletManager?.getDetailedStats(),
            transport: this.engine.transport?.getStats(),
            playback: this.engine.playbackFacade?.getPlaybackStatus()
        };
    }

    getInstrumentsByType() {
        const types = {};
        const instruments = this.engine.instruments || this.engine.instrumentService?.instruments;

        if (instruments) {
            instruments.forEach(instrument => {
                const type = instrument.type || 'unknown';
                types[type] = (types[type] || 0) + 1;
            });
        }

        return types;
    }

    getMetrics() {
        return { ...this.metrics };
    }

    getWarnings() {
        return [...this.warnings];
    }

    resetMetrics() {
        this.warnings = [];
        this.metrics = {
            ...this.metrics,
            cpuPeak: null,
            newDropouts: 0,
            lastUpdateTime: 0,
        };
    }

    incrementMetric(metricName, amount = 1) {
        if (this.metrics[metricName] !== undefined) {
            this.metrics[metricName] += amount;
        }
    }

    dispose() {
        this.stop();
        this.resetMetrics();
        logger.info(NAMESPACES.PERFORMANCE, 'PerformanceService disposed');
    }
}
