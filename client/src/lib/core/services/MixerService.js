/**
 * MixerService - Extracted from NativeAudioEngine
 * 
 * Handles all mixer channel management:
 * - Channel volume, pan, mute, mono
 * - Mixer insert creation and routing
 * - Master bus control
 * - Level metering
 * 
 * @module lib/core/services/MixerService
 */

import { MixerInsert } from '../MixerInsert.js';
import { logger, NAMESPACES } from '../../utils/debugLogger.js';
import AudioEngineConfig from '../AudioEngineConfig.js';
import { ListeningOutput } from '../../audio/ListeningOutput.js';
import { outputBusOf } from '../../audio/mixerRoutes.js';
import { padChannels, partId } from '../../audio/padRoutes.js';

export class MixerService {
    /**
     * @param {NativeAudioEngine} engine - Parent audio engine
     */
    constructor(engine) {
        this.engine = engine;
        this.mixerInserts = new Map();
        this.instrumentToInsert = new Map();
        this.channelAllocator = new Map();
        this.nextChannelIdx = 0;

        // Master bus references (set during initialization)
        this.masterBusInput = null;
        this.masterBusGain = null;
        this.masterGain = null;
        this.masterAnalyzer = null;
        this.monitor = null;
        this.listening = null;
    }

    /**
     * Get audio context from parent engine
     */
    get audioContext() {
        return this.engine.audioContext;
    }

    /**
     * Get unified mixer from parent engine
     */
    get unifiedMixer() {
        return this.engine.unifiedMixer;
    }

    /**
     * Check if WASM mixer is in use
     */
    get useWasmMixer() {
        return this.engine.useWasmMixer;
    }

    /**
     * Initialize master audio chain
     */
    async initializeMasterBus() {
        logger.debug(NAMESPACES.AUDIO, 'Setting up master bus...');

        // Master Bus Input - all inserts connect here
        this.masterBusInput = this.audioContext.createGain();
        this.masterBusInput.gain.value = 1.0;

        // Master Bus Gain - pre-effects gain stage
        this.masterBusGain = this.audioContext.createGain();
        this.masterBusGain.gain.value = 1.0;

        // Master Volume - kept at unity (1.0) because masterInsert.gainNode controls master fader volume.
        // Having both masterInsert.gainNode and masterGain apply the fader dB caused 2x dB attenuation/boost.
        this.masterGain = this.audioContext.createGain();
        this.masterGain.gain.value = 1.0;

        // Native C++ Master Safety Soft-Clipper - prevents DAC hard-clipping (> 0 dBFS) when
        // Master insert Limiter is absent or bypassed (e.g. Low Load mode).
        // Uses 0.5x pre-scale into a [-2.0, +2.0] unity-gain soft-knee curve:
        //   - |u| <= 0.88 (-1.1 dBFS): exact 1:1 linear pass-through (zero coloration)
        //   - |u| >  0.88 up to +6 dBFS: smooth tanh soft-knee capped at 0.985 ceiling
        // Zero latency, zero makeup gain, ~0.02% CPU.
        this.masterSafetyPreGain = null;
        this.masterSafetyLimiter = null;
        if (typeof this.audioContext.createWaveShaper === 'function') {
            this.masterSafetyPreGain = this.audioContext.createGain();
            this.masterSafetyPreGain.gain.value = 0.5;
            const shaper = this.audioContext.createWaveShaper();
            const n = 4097;
            const curve = new Float32Array(n);
            const knee = 0.88;
            const ceiling = 0.985;
            const headroom = ceiling - knee;
            for (let i = 0; i < n; i++) {
                const u = ((i * 2) / (n - 1) - 1) * 2.0; // maps [-1, 1] -> [-2.0, +2.0]
                const au = Math.abs(u);
                if (au <= knee) {
                    curve[i] = u;
                } else {
                    curve[i] = Math.sign(u) * (knee + headroom * Math.tanh((au - knee) / headroom));
                }
            }
            shaper.curve = curve;
            shaper.oversample = 'none';
            this.masterSafetyLimiter = shaper;
        }

        // Master Analyzer - metering
        this.masterAnalyzer = this.audioContext.createAnalyser();
        this.masterAnalyzer.fftSize = 256;
        this.masterAnalyzer.smoothingTimeConstant = 0.8;

        // Initial routing
        this.masterBusInput.connect(this.masterBusGain);
        this.masterBusGain.connect(this.masterGain);
        if (this.masterSafetyPreGain && this.masterSafetyLimiter) {
            this.masterGain.connect(this.masterSafetyPreGain);
            this.masterSafetyPreGain.connect(this.masterSafetyLimiter);
            this.masterSafetyLimiter.connect(this.masterAnalyzer);
        } else {
            this.masterGain.connect(this.masterAnalyzer);
        }
        // What the speakers get. Listening tools fade this down; meters and exports sit before it
        this.monitor = this.audioContext.createGain();
        this.masterAnalyzer.connect(this.monitor);
        this.listening = new ListeningOutput(this.audioContext);
        this.monitor.connect(this.listening.input);

        // Create master insert
        const masterInsert = new MixerInsert(this.audioContext, 'master', 'Master');

        // Rewire: masterBusInput → masterInsert → masterGain
        this.masterBusInput.disconnect();
        this.masterBusInput.connect(masterInsert.input);
        masterInsert.output.disconnect();
        masterInsert.output.connect(this.masterGain);

        this.mixerInserts.set('master', masterInsert);

        logger.info(NAMESPACES.AUDIO, 'Master bus initialized');
    }

    /**
     * Create a mixer insert for a track
     * @param {string} insertId - Unique insert ID
     * @param {string} label - Display label
     * @returns {MixerInsert}
     */
    createMixerInsert(insertId, label = '') {
        if (this.mixerInserts.has(insertId)) {
            return this.mixerInserts.get(insertId);
        }

        const insert = new MixerInsert(this.audioContext, insertId, label);
        insert._playInto(this.masterBusInput);
        this.mixerInserts.set(insertId, insert);

        // Allocate WASM channel if enabled
        if (this.useWasmMixer && this.unifiedMixer) {
            const chIdx = this.nextChannelIdx++;
            this.channelAllocator.set(insertId, chIdx);
        }

        logger.debug(NAMESPACES.AUDIO, `Created mixer insert: ${insertId}`);
        this.routePads();
        return insert;
    }

    /**
     * Remove a mixer insert
     * @param {string} insertId 
     */
    removeMixerInsert(insertId) {
        const insert = this.mixerInserts.get(insertId);
        if (!insert) return false;

        // Whoever played into it must not keep a way to a channel that is gone
        for (const [id, other] of this.mixerInserts) {
            if (other === insert) continue;
            other.removeSend?.(insertId);
            if (other.routedBusId === insertId) this.routeInsertToMaster(id);
        }

        try {
            // insert.disconnect() doesn't exist on MixerInsert wrapper
            if (typeof insert.dispose === 'function') {
                insert.dispose();
            }
            this.mixerInserts.delete(insertId);
            this.channelAllocator.delete(insertId);
            this.routePads();

            logger.debug(NAMESPACES.AUDIO, `Removed mixer insert: ${insertId}`);
            return true;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, `Failed to remove mixer insert ${insertId}:`, error);
            return false;
        }
    }

    /**
     * Create a send from one track to another
     * @param {string} trackId - Source track ID
     * @param {string} busId - Destination bus ID
     * @param {number} level - Send level (0-1)
     * @param {boolean} preFader - Pre-fader send
     */
    createSend(trackId, busId, level = 0.5, preFader = false) {
        const sourceInsert = this.mixerInserts.get(trackId);
        const destinationInsert = this.mixerInserts.get(busId);

        if (!sourceInsert) {
            logger.warn(NAMESPACES.AUDIO, `Cannot create send: Source track ${trackId} not found`);
            return false;
        }

        if (!destinationInsert) {
            logger.warn(NAMESPACES.AUDIO, `Cannot create send: Destination bus ${busId} not found`);
            return false;
        }

        // Use source insert's addSend method
        // Note: MixerInsert.addSend expects (busId, busInput, level)
        // We pass destination insert's input as the destination node
        try {
            sourceInsert.addSend(busId, destinationInsert.input, level, preFader);
            logger.debug(NAMESPACES.AUDIO, `Created send: ${trackId} → ${busId} (level: ${level}, preFader: ${preFader})`);
            return true;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, `Failed to create send ${trackId} → ${busId}:`, error);
            return false;
        }
    }

    /**
     * Let a compressor listen to another channel. Without that key it falls back to its own signal
     * and holds its channel down all the time.
     */
    connectSidechain(insertId, effectId, sourceId) {
        const insert = this.mixerInserts.get(insertId);
        if (!sourceId || !insert?.effects?.has(effectId)) return;
        const source = this.mixerInserts.get(sourceId);
        if (source && insert.sidechainConnections?.get(effectId)?.sourceNode === source.output) return;
        // A channel that is not there (yet) is a silent key: no ducking
        this.silentKey ||= { output: this.audioContext.createGain() };
        insert.updateSidechainSource(effectId, sourceId, () => source || this.silentKey);
    }

    /** Routing a channel somewhere else cuts everything behind it, the compressors that listen to it too. */
    _restoreKeysOf(sourceId) {
        for (const [id, insert] of this.mixerInserts) {
            for (const [effectId, key] of [...(insert.sidechainConnections || [])]) {
                if (key.sourceInsertId !== sourceId) continue;
                insert.sidechainConnections.delete(effectId);
                this.connectSidechain(id, effectId, sourceId);
            }
        }
    }

    /**
     * Once every channel exists: each one plays through its group. Channels outlive a project,
     * so one without a group also has to leave the group of the project before.
     */
    connectOutputs(tracks) {
        for (const track of tracks) {
            const bus = outputBusOf(track);
            if (bus && bus !== track.id && this.mixerInserts.has(bus)) this.routeInsertToBusExclusive(track.id, bus);
            else if (this.mixerInserts.get(track.id)?.routedBusId) this.routeInsertToMaster(track.id);
        }
    }

    /** Once every channel exists: a compressor may sit on a channel that opened before its key did. */
    connectSidechains(tracks) {
        for (const track of tracks) {
            for (const effect of track.insertEffects || []) this.connectSidechain(track.id, effect.id, effect.settings?.scSourceId);
        }
    }

    removeSend(trackId, busId) {
        const sourceInsert = this.mixerInserts.get(trackId);
        if (!sourceInsert || typeof sourceInsert.removeSend !== 'function') return false;
        return sourceInsert.removeSend(busId);
    }

    updateSendLevel(trackId, busId, level) {
        const sourceInsert = this.mixerInserts.get(trackId);
        if (!sourceInsert || typeof sourceInsert.updateSendLevel !== 'function') return false;
        return sourceInsert.updateSendLevel(busId, level);
    }

    updateSendPreFader(trackId, busId, preFader) {
        const sourceInsert = this.mixerInserts.get(trackId);
        if (!sourceInsert || typeof sourceInsert.updateSendPreFader !== 'function') return false;
        return sourceInsert.updateSendPreFader(busId, preFader);
    }

    routeInsertToMaster(sourceId) {
        const sourceInsert = this.mixerInserts.get(sourceId);
        if (!sourceInsert || !this.masterBusInput) return false;
        sourceInsert.connectToMaster(this.masterBusInput);
        this._restoreKeysOf(sourceId);
        return true;
    }

    routeInsertToBusExclusive(sourceId, targetBusId) {
        const sourceInsert = this.mixerInserts.get(sourceId);
        const targetInsert = this.mixerInserts.get(targetBusId);
        if (!sourceInsert || !targetInsert) return false;
        if (typeof sourceInsert.connectToBusExclusive === 'function') {
            sourceInsert.connectToBusExclusive(targetInsert.input, targetBusId);
            this._restoreKeysOf(sourceId);
            return true;
        }
        try {
            sourceInsert.output.disconnect();
            sourceInsert.output.connect(targetInsert.input);
            sourceInsert.routedBusId = targetBusId;
            return true;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, `Failed exclusive route ${sourceId} → ${targetBusId}:`, error);
            return false;
        }
    }

    setTrackOutput(trackId, targetId) {
        if (!targetId || targetId === 'master') {
            return this.routeInsertToMaster(trackId);
        }
        return this.routeInsertToBusExclusive(trackId, targetId);
    }

    disconnectInstrumentFromTrack(instrumentId, trackId = null) {
        const instrument = this.engine.instrumentService?.getInstrument(instrumentId)
            || this.engine.instruments?.get(instrumentId);
        const targetInsertId = trackId || this.instrumentToInsert.get(instrumentId);
        const insert = targetInsertId ? this.mixerInserts.get(targetInsertId) : null;

        try {
            instrument?.output?.disconnect();
        } catch (e) { /* already disconnected */ }

        if (insert && typeof insert.disconnectInstrument === 'function') {
            insert.disconnectInstrument(instrumentId);
        } else if (insert?.instruments) {
            insert.instruments.delete(instrumentId);
        }
        for (const channel of [...(instrument?.ways?.keys() || [])]) {
            this.mixerInserts.get(channel)?.disconnectInstrument(partId(instrumentId, channel));
            instrument.closeWay(channel);
        }

        if (!trackId || this.instrumentToInsert.get(instrumentId) === trackId) {
            this.instrumentToInsert.delete(instrumentId);
        }
        return true;
    }

    /**
     * Connects the pads of a kit that have a mixer channel of their own, and lets go of those that have none any more.
     * Channels come and go, also by undo: without an id every kit is looked at again.
     */
    routePads(instrumentId = null) {
        for (const id of instrumentId ? [instrumentId] : this.engine.instruments?.keys() || []) {
            const instrument = this.engine.instruments?.get(id);
            if (!instrument?.wayTo || !this.instrumentToInsert.has(id)) continue;
            const wanted = new Set(padChannels({ pads: instrument.data.pads, mixerTrackId: this.instrumentToInsert.get(id) }, (channel) => this.mixerInserts.has(channel)));
            for (const channel of [...(instrument.ways?.keys() || [])]) {
                if (wanted.has(channel)) continue;
                this.mixerInserts.get(channel)?.disconnectInstrument(partId(id, channel));
                instrument.closeWay(channel);
            }
            for (const channel of wanted) {
                const output = instrument.wayTo(channel);
                if (output) this.mixerInserts.get(channel).connectInstrument(partId(id, channel), output);
            }
        }
    }

    /**
     * Route an instrument to a mixer insert
     * @param {string} instrumentId 
     * @param {string} insertId 
     */
    routeInstrumentToInsert(instrumentId, insertId) {
        const instrument = this.engine.instrumentService?.getInstrument(instrumentId)
            || this.engine.instruments?.get(instrumentId);
        const insert = this.mixerInserts.get(insertId);

        if (!instrument || !insert) {
            logger.warn(NAMESPACES.AUDIO, `Cannot route: instrument or insert not found`);
            return false;
        }

        if (!instrument.output) {
            logger.warn(NAMESPACES.AUDIO, `Instrument ${instrumentId} has no output node`);
            return false;
        }

        try {
            const prevInsertId = this.instrumentToInsert.get(instrumentId);

            // Idempotent fast-path: if this exact output node is already connected to this exact insert,
            // do NOT call instrument.output.disconnect() (which previously severed audio permanently
            // because MixerInsert.connectInstrument skipped reconnecting when instruments.has(id) was true!)
            if (prevInsertId === insertId &&
                insert.instruments?.has(instrumentId) &&
                insert._instrumentOutputs?.get(instrumentId) === instrument.output) {
                this.routePads(instrumentId);
                return true;
            }

            // Disconnect from previous insert (including same insert when replacing output node)
            if (prevInsertId) {
                const prevInsert = this.mixerInserts.get(prevInsertId);
                prevInsert?.instruments?.delete(instrumentId);
                prevInsert?._instrumentOutputs?.delete(instrumentId);
            }
            // Also clear stale entry on target insert before disconnecting/reconnecting
            insert.instruments?.delete(instrumentId);
            insert._instrumentOutputs?.delete(instrumentId);

            try {
                instrument.output.disconnect();
            } catch (e) {
                // May not be connected
            }

            // Always route instruments through MixerInsert so faders, pan, mute, solo, mono,
            // all 20 insert effects, sends, sidechain, and meters work cohesively without dry bleed.
            // (UnifiedMixerNode stays running on masterBusInput for SAB transport clock sync.)
            if (typeof insert.connectInstrument === 'function') {
                insert.connectInstrument(instrumentId, instrument.output);
            } else {
                instrument.output.connect(insert.input);
                insert.instruments?.add(instrumentId);
            }
            this.instrumentToInsert.set(instrumentId, insertId);
            this.routePads(instrumentId);

            logger.debug(NAMESPACES.AUDIO, `Routed ${instrumentId} → ${insertId} (MixerInsert)`);
            return true;
        } catch (error) {
            logger.error(NAMESPACES.AUDIO, `Routing failed for ${instrumentId}:`, error);
            return false;
        }
    }

    /**
     * Set channel volume
     * @param {string} channelId 
     * @param {number} volume 
     */
    setChannelVolume(channelId, volume) {
        const insert = this.mixerInserts.get(channelId);
        if (insert) {
            insert.setGain(volume);
        }
    }

    /**
     * Set channel pan
     * @param {string} channelId 
     * @param {number} pan - -1 (left) to 1 (right)
     */
    setChannelPan(channelId, pan) {
        const insert = this.mixerInserts.get(channelId);
        if (insert) {
            insert.setPan(pan);
        }
    }

    /**
     * Set channel mute
     * @param {string} channelId 
     * @param {boolean} muted 
     */
    setChannelMute(channelId, muted) {
        const insert = this.mixerInserts.get(channelId);
        if (insert) {
            insert.setMute(muted);
        }
    }

    /**
     * Set channel mono
     * @param {string} channelId 
     * @param {boolean} mono 
     */
    setChannelMono(channelId, mono) {
        const insert = this.mixerInserts.get(channelId);
        if (insert && typeof insert.setMono === 'function') {
            insert.setMono(mono);
        }
    }

    /**
     * Set master volume (applied once on masterInsert to prevent double 2x dB gain)
     * @param {number} volume 
     */
    setMasterVolume(volume) {
        const masterInsert = this.mixerInserts.get('master');
        if (masterInsert) {
            masterInsert.setGain(volume);
            logger.debug(NAMESPACES.AUDIO, `Master volume: ${volume.toFixed(2)}`);
        } else if (this.masterGain) {
            this.masterGain.gain.setValueAtTime(volume, this.audioContext.currentTime);
        }
    }

    /**
     * Get master volume
     * @returns {number}
     */
    getMasterVolume() {
        const masterInsert = this.mixerInserts.get('master');
        if (masterInsert?.gainNode) {
            return masterInsert.gainNode.gain.value;
        }
        return this.masterGain?.gain.value || AudioEngineConfig.gain.masterVolume.default;
    }

    /**
     * Get mixer insert by ID
     * @param {string} insertId 
     * @returns {MixerInsert|undefined}
     */
    getInsert(insertId) {
        return this.mixerInserts.get(insertId);
    }

    /**
     * Get all mixer inserts
     * @returns {Map<string, MixerInsert>}
     */
    getAllInserts() {
        return this.mixerInserts;
    }

    /**
     * Dispose all mixer resources
     */
    dispose() {
        this.mixerInserts.forEach((insert, id) => {
            if (id !== 'master') {
                this.removeMixerInsert(id);
            }
        });
        this.instrumentToInsert.clear();
        this.channelAllocator.clear();
    }
}
