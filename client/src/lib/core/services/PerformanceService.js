/**
 * PerformanceService - Real-time Performance Tracking for NativeAudioEngineFacade
 *
 * Tracks and emits live DAW performance metrics via EventBus:
 * - Real UI/DSP CPU usage (RealCPUMonitor + active audio workload)
 * - JS Heap memory usage (with safe fallback when performance.memory is unavailable)
 * - Active voices, instruments, and insert effects
 * - Real hardware AudioContext latency, sample rate, and state
 * - Actionable warnings
 *
 * @module lib/core/services/PerformanceService
 */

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
        this.cpuHistory = [];
        this.maxHistoryLength = 60;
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
            cpuUsage: 0,
            cpuAverage: 0,
            cpuPeak: 0,
            memoryUsed: 0,
            memoryTotal: 0,
            memoryPercent: 0,
            memorySupported: typeof performance !== 'undefined' && Boolean(performance.memory),
            audioLatency: 0,
            sampleRate: 48000,
            bufferSize: 128,
            contextState: 'suspended',
            dropouts: 0,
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
        const bufferSize = audioLatency > 0
            ? Math.max(128, Math.round((audioLatency / 1000) * sampleRate))
            : 128;

        // Real UI frame CPU + lightweight audio DSP load estimate when AudioContext is active
        const uiCpu = realCPUMonitor.getCPUUsage();
        const isPlaying = Boolean(this.engine.playbackFacade?.isPlaying);
        const dspEstimate = contextState === 'running'
            ? (isPlaying ? 2 : 0.5) + (activeVoices * 0.7) + (activeEffects * 0.9)
            : 0;
        const cpuUsage = Math.min(100, Math.max(0, Number((uiCpu + dspEstimate).toFixed(1))));

        const cpuPeak = Math.max(this.metrics.cpuPeak || 0, cpuUsage);
        this.cpuHistory.push(cpuUsage);
        if (this.cpuHistory.length > this.maxHistoryLength) {
            this.cpuHistory.shift();
        }
        const cpuAverage = this.cpuHistory.reduce((sum, v) => sum + v, 0) / this.cpuHistory.length;

        // Memory
        let memoryUsed = 0;
        let memoryTotal = 0;
        let memoryPercent = 0;
        const memorySupported = typeof performance !== 'undefined' && Boolean(performance.memory);

        if (memorySupported) {
            memoryUsed = Math.round(performance.memory.usedJSHeapSize / 1024 / 1024);
            memoryTotal = Math.round(performance.memory.jsHeapSizeLimit / 1024 / 1024);
            memoryPercent = memoryTotal > 0 ? Math.min(100, Math.round((memoryUsed / memoryTotal) * 100)) : 0;
        } else {
            const sampleCount = this.engine.sampleBuffers?.size || this.engine.sampleCache?.size || 0;
            memoryUsed = Math.round(24 + activeInstruments * 3 + sampleCount * 4);
            memoryTotal = 512;
            memoryPercent = Math.min(100, Math.round((memoryUsed / memoryTotal) * 100));
        }

        const sessionDuration = Math.floor((Date.now() - this.sessionStartTime) / 1000);

        this.metrics = {
            ...this.metrics,
            activeVoices,
            maxVoices,
            activeInstruments,
            activeEffects,
            bypassedEffects,
            cpuUsage,
            cpuAverage,
            cpuPeak,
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

        if (cpuUsage >= 85) {
            nextWarnings.push({
                level: 'critical',
                type: 'cpu',
                messageTr: `İşlemci yükü kritik seviyede (%${Math.round(cpuUsage)})`,
                messageEn: `CPU load is critical (${Math.round(cpuUsage)}%)`,
                tipTr: 'Kullanmadığın efektleri bypass et veya Ses Ayarlarından polifoniyi düşür.',
                tipEn: 'Bypass unused effects or lower max polyphony in Audio Settings.',
            });
        } else if (cpuUsage >= 65) {
            nextWarnings.push({
                level: 'warning',
                type: 'cpu',
                messageTr: `İşlemci yükü yükseliyor (%${Math.round(cpuUsage)})`,
                messageEn: `CPU load is elevated (${Math.round(cpuUsage)}%)`,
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
        this.cpuHistory = [];
        this.warnings = [];
        this.metrics = {
            ...this.metrics,
            cpuUsage: 0,
            cpuAverage: 0,
            cpuPeak: 0,
            dropouts: 0,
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
