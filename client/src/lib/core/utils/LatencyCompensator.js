import { keysOf } from '../../audio/effects/make-room/settings.js';
import { connectKeys, mixerTiming, routeLatency } from '../../audio/mixerRoutes.js';
import { padAt } from '../../audio/instruments/sample/pads.js';
import { toMidi } from '../../audio/noteExpression.js';
import { channelOfPad } from '../../audio/padRoutes.js';
import { synthLatency } from '../../audio/synth/synthLatency.js';

const channel = (engine, id) => engine.instrumentToInsert?.get(id) ?? engine.instruments?.get(id)?.mixerTrackId
    ?? engine.instruments?.get(id)?.data?.mixerTrackId ?? 'master';
/** The channels the pads of a kit have for themselves, as they are connected */
const ways = (engine, id) => engine.instruments?.get(id)?.ways;
const same = (a, b) => a?.length === b.length && b.every((value, i) => Object.is(value, a[i]));
const controls = ['lookahead', 'truePeak', 'oversample', 'oversampling', 'wow', 'flutter', 'wet', 'pitchAlgorithm', 'timing', 'engine'];

/**
 * Latency Compensator - Automatic Delay Compensation (ADC)
 * 
 * Compensates for plugin latency to ensure all tracks play in sync.
 * Industry Standard: All professional DAWs use ADC (Ableton Live, Logic Pro, Pro Tools, FL Studio)
 * 
 * How it works:
 * 1. Track latency for each plugin/effect
 * 2. Find maximum latency in signal path
 * 3. Delay all other tracks to match maximum latency
 * 4. Adjust scheduling times accordingly
 * 
 * Benefits:
 * - All tracks play in perfect sync
 * - No timing issues with effects
 * - Professional-quality playback
 */

export class LatencyCompensator {
    constructor(audioContext, inserts) {
        this.inserts = inserts;
        this.audioContext = audioContext;
        
        // Track latency for each insert/effect
        this.insertLatencies = new Map(); // insertId → latency in samples
        this.effectLatencies = new Map(); // effectId → latency in samples
        
        // Maximum latency across all inserts (used for compensation)
        this.maxLatency = 0; // in samples
        
        // Compensation delays (for tracks with less latency)
        this.compensationDelays = new Map(); // insertId → delay node
    }

    // Mixer edits also come directly from the UI, bypassing the engine's effect service.
    // Compare inputs once per window. Only traverse routes on a change.
    refresh(engine, project, force = false) {
        const graph = [project.clips, project.tracks, project.audio.length], knobs = [];
        for (const [id, track] of this.inserts) {
            graph.push(id, track.routedBusId);
            for (const [busId, send] of track.sends || []) graph.push(busId, Boolean(send.preFader));
            const chain = track.effects || track.insertEffects;
            if (!chain) continue;
            for (const key of track.effectOrder || chain.keys()) {
                const fx = chain instanceof Map ? chain.get(key) : chain[key];
                if (!fx) continue;
                graph.push(key, fx.type, fx.node, fx.bypass, keysOf(fx).join());
                if (!fx.bypass) for (const name of controls) {
                    const value = (fx.settings || fx.parameters)?.[name];
                    knobs.push(value?.value ?? value);
                }
            }
        }
        const routes = new Set();
        for (const id of project.instruments) {
            const track = channel(engine, id);
            const instrument = engine.instruments?.get(id);
            graph.push(id, track, instrument?.output);
            knobs.push(instrument?.preset?.filter?.drive, instrument?.lead);
            routes.add(track);
            for (const own of ways(engine, id)?.keys() || []) { graph.push(own); routes.add(own); }
        }
        const now = this.audioContext.currentTime;
        if (!force && same(this.graph, graph)) {
            if (!same(this.knobs, knobs)) {
                this.knobs = knobs;
                this.settleAt = now + 0.2;
            }
            if (!this.settleAt || now + 1e-9 < this.settleAt) return false;
        }
        this.graph = graph;
        this.knobs = knobs;
        this.settleAt = null;
        const rate = this.audioContext.sampleRate || 48000;
        this.timing = mixerTiming(this.inserts, rate);
        connectKeys(this.inserts, this.timing, rate, engine.instruments);
        // Muted channels count, and while playing the wait only grows: M and S must never shift the song.
        if (force) this.longest = 0;
        for (const clip of project.audio) routes.add(project.routeOf(clip));
        for (const id of routes) this.longest = Math.max(this.longest || 0, this.routeSeconds(id));
        // `lead`: a sound behind a recording is asked for that much before the beat
        for (const id of project.instruments) this.longest = Math.max(this.longest, this.instrumentSeconds(engine, id) + (engine.instruments?.get(id)?.lead || 0));
        return true;
    }

    routeSeconds(id) {
        const routes = this.timing?.routes;
        return Math.min(0.2, (routes?.get(id) ?? routes?.get('master') ?? 0) / (this.audioContext.sampleRate || 48000));
    }

    /** `pitch`: of a note, which on a kit may go to a channel of its own */
    instrumentSeconds(engine, id, pitch = null) {
        const { type, preset, data } = engine.instruments?.get(id) || {};
        if (pitch !== null && ways(engine, id)?.size) {
            const own = channelOfPad(data.pads, padAt(data.pads, toMidi(pitch)));
            if (ways(engine, id).has(own)) return this.routeSeconds(own);
        }
        const rate = this.audioContext.sampleRate || 48000;
        return Math.min(0.2, this.routeSeconds(channel(engine, id)) + synthLatency(type, preset, rate) / rate);
    }

    /**
     * Register latency for an effect
     * 
     * @param {string} effectId - Effect ID
     * @param {number} latencySamples - Latency in samples
     */
    registerEffectLatency(effectId, latencySamples) {
        if (latencySamples > 0) {
            this.effectLatencies.set(effectId, latencySamples);
            this._updateMaxLatency();
            
            if (import.meta.env.DEV) {
                const latencyMs = (latencySamples / this.audioContext.sampleRate) * 1000;
                console.log(`📊 LatencyCompensator: Registered ${latencyMs.toFixed(2)}ms latency for effect ${effectId}`);
            }
        }
    }

    /**
     * Register latency for an insert (sum of all effects in chain)
     * 
     * @param {string} insertId - Insert ID
     * @param {number} latencySamples - Total latency in samples
     */
    registerInsertLatency(insertId, latencySamples) {
        if (latencySamples > 0) {
            this.insertLatencies.set(insertId, latencySamples);
            this._updateMaxLatency();
            
            if (import.meta.env.DEV) {
                const latencyMs = (latencySamples / this.audioContext.sampleRate) * 1000;
                console.log(`📊 LatencyCompensator: Registered ${latencyMs.toFixed(2)}ms latency for insert ${insertId}`);
            }
        }
    }

    /**
     * Calculate total latency for an insert based on its effects
     * 
     * @param {Array<string>} effectIds - Array of effect IDs in the insert
     * @returns {number} Total latency in samples
     */
    calculateInsertLatency(effectIds) {
        let totalLatency = 0;
        
        effectIds.forEach(effectId => {
            const effectLatency = this.effectLatencies.get(effectId) || 0;
            totalLatency += effectLatency;
        });
        
        return totalLatency;
    }

    /**
     * Update maximum latency across all inserts
     */
    _updateMaxLatency() {
        let max = 0;
        
        // Find maximum insert latency
        this.insertLatencies.forEach(latency => {
            max = Math.max(max, latency);
        });
        
        this.maxLatency = max;
        
        if (import.meta.env.DEV && max > 0) {
            const maxLatencyMs = (max / this.audioContext.sampleRate) * 1000;
            console.log(`📊 LatencyCompensator: Max latency updated to ${maxLatencyMs.toFixed(2)}ms (${max} samples)`);
        }
    }

    /**
     * Get compensation delay for an insert
     * Inserts with less latency need to be delayed to match max latency
     * 
     * @param {string} insertId - Insert ID
     * @returns {number} Compensation delay in samples
     */
    getCompensationDelay(insertId) {
        return Math.max(0, this.getMaxLatency() - this.routeDelay(insertId));
    }

    routeDelay(id) {
        return this.inserts ? routeLatency(id, this.inserts, this.audioContext.sampleRate) : this.insertLatencies.get(id) || 0;
    }

    /**
     * Get compensation delay in seconds
     * 
     * @param {string} insertId - Insert ID
     * @returns {number} Compensation delay in seconds
     */
    getCompensationDelaySeconds(insertId) {
        const delaySamples = this.getCompensationDelay(insertId);
        return delaySamples / this.audioContext.sampleRate;
    }

    /**
     * Compensate scheduled time for latency
     * Events scheduled for tracks with latency need to be scheduled earlier
     * 
     * @param {string} insertId - Insert ID (optional, for track-specific compensation)
     * @param {number} scheduledTime - Original scheduled time in seconds
     * @returns {number} Compensated time in seconds
     */
    compensateTime(scheduledTime, insertId = null) {
        const latencyToCompensate = insertId ? this.routeDelay(insertId) : this.getMaxLatency();

        if (latencyToCompensate === 0) {
            return scheduledTime; // No latency for this insert
        }

        // Schedule earlier by latency amount
        const latencySeconds = latencyToCompensate / this.audioContext.sampleRate;
        return scheduledTime - latencySeconds;
    }

    /**
     * Remove latency registration for an effect
     * 
     * @param {string} effectId - Effect ID
     */
    unregisterEffectLatency(effectId) {
        this.effectLatencies.delete(effectId);
        this._updateMaxLatency();
    }

    /**
     * Remove latency registration for an insert
     * 
     * @param {string} insertId - Insert ID
     */
    unregisterInsertLatency(insertId) {
        this.insertLatencies.delete(insertId);
        this.compensationDelays.delete(insertId);
        this._updateMaxLatency();
    }

    /**
     * Get maximum latency in samples
     * 
     * @returns {number} Maximum latency in samples
     */
    getMaxLatency() {
        // Refresh at transport start/resume. Edits also reach routeDelay on each scheduled note.
        if (this.inserts) {
            this.insertLatencies.clear();
            this.maxLatency = 0;
            for (const id of this.inserts.keys()) {
                const latency = this.routeDelay(id);
                this.insertLatencies.set(id, latency);
                this.maxLatency = Math.max(this.maxLatency, latency);
            }
        }
        return this.maxLatency;
    }

    /**
     * Get maximum latency in seconds
     * 
     * @returns {number} Maximum latency in seconds
     */
    getMaxLatencySeconds() {
        return this.getMaxLatency() / this.audioContext.sampleRate;
    }

    /**
     * Get maximum latency in milliseconds
     * 
     * @returns {number} Maximum latency in milliseconds
     */
    getMaxLatencyMs() {
        return this.getMaxLatencySeconds() * 1000;
    }

    /**
     * Get statistics
     * 
     * @returns {Object} Statistics object
     */
    getStats() {
        return {
            maxLatency: this.getMaxLatency(),
            maxLatencyMs: this.maxLatency * 1000 / this.audioContext.sampleRate,
            insertCount: this.insertLatencies.size,
            effectCount: this.effectLatencies.size,
            insertLatencies: Array.from(this.insertLatencies.entries()).map(([id, latency]) => ({
                insertId: id,
                latencySamples: latency,
                latencyMs: (latency / this.audioContext.sampleRate) * 1000
            })),
            effectLatencies: Array.from(this.effectLatencies.entries()).map(([id, latency]) => ({
                effectId: id,
                latencySamples: latency,
                latencyMs: (latency / this.audioContext.sampleRate) * 1000
            }))
        };
    }

    /**
     * Reset all latency tracking
     */
    reset() {
        this.insertLatencies.clear();
        this.effectLatencies.clear();
        this.compensationDelays.clear();
        this.maxLatency = 0;
    }
}

