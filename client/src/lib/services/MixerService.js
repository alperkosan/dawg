/**
 * MixerService
 * 
 * Professional DAW-grade service for real-time mixer parameter manipulation.
 * Provides zero-latency direct audio control without triggering store syncs.
 * 
 * Architecture:
 * - UI → MixerService (imperative commands)
 * - MixerService → AudioEngine (direct AudioParam manipulation)
 * - Store updates are debounced and async (persistence only)
 * 
 * This service complements EngineStateSyncService:
 * - MixerService: Real-time parameter changes (volume, pan, mute, etc.)
 * - EngineStateSyncService: Structural changes (track add/remove, routing)
 */

import { AudioContextService } from './AudioContextService';
import { AudioEngineGlobal } from '../core/AudioEngineGlobal';
import { heardWithSolo } from '../audio/mixerRoutes.js';
import { faderGain } from '../utils/levelScale.js';

export class MixerService {
    /**
     * Get audio engine instance
     * @private
     */
    static _getEngine() {
        return AudioEngineGlobal.get();
    }

    /**
     * Get audio context
     * @private
     */
    static _getContext() {
        const engine = this._getEngine();
        return engine?.audioContext;
    }

    // =================== TRACK VOLUME ===================

    /**
     * Set track volume (direct AudioParam manipulation)
     * @param {string} trackId - Mixer track ID
     * @param {number} db - Volume in decibels (-Infinity to +6)
     */
    static setTrackVolume(trackId, db) {
        const engine = this._getEngine();
        if (!engine) return;

        const insert = engine.mixerInserts?.get(trackId);
        if (!insert) return;

        const linearGain = faderGain(db);
        if (typeof insert.setGain === 'function') {
            insert.setGain(linearGain);
        } else if (insert.gainNode) {
            const now = engine.audioContext.currentTime;
            insert.gainNode.gain.setTargetAtTime(linearGain, now, 0.01);
        }
    }

    // =================== TRACK PAN ===================

    /**
     * Set track pan (direct AudioParam manipulation)
     * @param {string} trackId - Mixer track ID
     * @param {number} pan - Pan value (-1 to +1, 0 = center)
     */
    static setTrackPan(trackId, pan) {
        const engine = this._getEngine();
        if (!engine) return;

        const insert = engine.mixerInserts?.get(trackId);
        if (!insert?.panNode) return;

        const clampedPan = Math.max(-1, Math.min(1, pan));
        const now = engine.audioContext.currentTime;

        (insert.panner || insert.panNode.pan).setTargetAtTime(clampedPan, now, 0.01);
    }

    // =================== TRACK MUTE ===================

    /**
     * Set track mute state (direct AudioParam manipulation)
     * @param {string} trackId - Mixer track ID
     * @param {boolean} muted - Mute state
     */
    static setTrackMute(trackId, muted) {
        const engine = this._getEngine();
        if (!engine) return;

        const insert = engine.mixerInserts?.get(trackId);
        if (!insert) return;

        if (typeof insert.setMute === 'function') {
            insert.setMute(muted);
        } else if (insert.muteGain) {
            insert.muteGain.gain.setTargetAtTime(muted ? 0 : 1, engine.audioContext.currentTime, 0.01);
        }
    }

    // =================== TRACK SOLO ===================

    /**
     * Set track solo state (handles cross-track muting)
     * @param {string} trackId - Mixer track ID
     * @param {boolean} solo - Solo state
     */
    static async setTrackSolo(trackId, solo) {
        const engine = this._getEngine();
        if (!engine) return;

        try {
            const { useMixerStore } = await import('@/store/useMixerStore');
            const state = useMixerStore.getState();
            const soloed = new Set(state.soloedChannels || []);
            const muted = new Set(state.mutedChannels || []);
            if (solo) soloed.add(trackId);
            else soloed.delete(trackId);

            this.setSoloState(soloed, muted, state.mixerTracks);
        } catch (error) {
            console.error('MixerService: Failed to set track solo:', error);
        }
    }

    // =================== SEND LEVELS ===================

    /**
     * Set send level (direct AudioParam manipulation)
     * @param {string} trackId - Source track ID
     * @param {string} sendId - Send bus ID (e.g., 'send1', 'send2')
     * @param {number} level - Send level (0 to 1)
     */
    static setSendLevel(trackId, sendId, level) {
        const engine = this._getEngine();
        if (!engine) return;

        const insert = engine.mixerInserts?.get(trackId);
        if (!insert) return;

        const clampedLevel = Math.max(0, Math.min(2, level));
        if (typeof insert.updateSendLevel === 'function') {
            insert.updateSendLevel(sendId, clampedLevel);
            return;
        }
        const send = insert.sends?.get(sendId);
        if (send?.gain) {
            send.gain.gain.setTargetAtTime(clampedLevel, engine.audioContext.currentTime, 0.01);
        }
    }

    // =================== EFFECT BYPASS ===================

    /**
     * Set effect bypass state (direct audio routing)
     * @param {string} trackId - Mixer track ID
     * @param {string} effectId - Effect ID
     * @param {boolean} bypassed - Bypass state
     */
    static setEffectBypass(trackId, effectId, bypassed) {
        const engine = this._getEngine();
        if (!engine) return;

        const insert = engine.mixerInserts?.get(trackId);
        if (!insert) return;

        try {
            insert.setEffectBypass(effectId, bypassed);
        } catch (error) {
            console.error(`MixerService: Failed to set effect bypass for ${effectId}:`, error);
        }
    }

    /**
     * Set master volume
     * @param {number} linearGain - Volume as linear gain (0 to 1)
     */
    static setMasterVolume(linearGain) {
        const engine = this._getEngine();
        if (!engine?.setMasterVolume) return;

        // Clamp to valid range
        const clampedGain = Math.max(0, Math.min(1, linearGain));
        engine.setMasterVolume(clampedGain);
    }

    /**
     * Set master pan
     * @param {number} pan - Pan value (-1 to +1)
     */
    static setMasterPan(pan) {
        const engine = this._getEngine();
        if (!engine?.setMasterPan) return;

        const clampedPan = Math.max(-1, Math.min(1, pan));
        engine.setMasterPan(clampedPan);
    }

    // =================== UTILITY METHODS ===================

    /**
     * Get mixer insert for a track
     * @param {string} trackId - Track ID
     * @returns {MixerInsert|null}
     */
    static getMixerInsert(trackId) {
        const engine = this._getEngine();
        return engine?.mixerInserts?.get(trackId) || null;
    }

    /**
     * Get analyzer node for a track (for level meters)
     * @param {string} trackId - Track ID
     * @returns {AnalyserNode|null}
     */
    static getAnalyzer(trackId) {
        const insert = this.getMixerInsert(trackId);
        return insert?.getAnalyzer ? insert.getAnalyzer() : (insert?._analyzer || null);
    }

    // =================== LEGACY COMPATIBILITY ===================

    /**
     * Set track gain (linear) - legacy method
     * @param {string} trackId - Track ID
     * @param {number} linearGain - Linear gain (0 to 1+)
     * @deprecated Use setTrackVolume(trackId, db) instead
     */
    static setInsertGain(trackId, linearGain) {
        const db = linearGain === 0 ? -Infinity : 20 * Math.log10(linearGain);
        this.setTrackVolume(trackId, db);
    }

    /**
     * Set track pan - legacy method
     * @param {string} trackId - Track ID
     * @param {number} pan - Pan value
     * @deprecated Use setTrackPan(trackId, pan) instead
     */
    static setInsertPan(trackId, pan) {
        this.setTrackPan(trackId, pan);
    }

    // =================== MIXER INSERT MANAGEMENT ===================

    /**
     * Create a new mixer insert
     * @param {string} trackId - Track ID
     * @param {string} label - Track label
     * @returns {MixerInsert|null}
     */
    static createMixerInsert(trackId, label = '') {
        const engine = this._getEngine();
        if (!engine?.createMixerInsert) return null;
        return engine.createMixerInsert(trackId, label);
    }

    /**
     * Remove a mixer insert
     * @param {string} trackId - Track ID
     */
    static removeMixerInsert(trackId) {
        const engine = this._getEngine();
        if (engine?.removeMixerInsert) {
            engine.removeMixerInsert(trackId);
        }
    }

    // =================== MUTE/SOLO/MONO STATE ===================

    /**
     * Set track mute state directly on audio engine
     * @param {string} trackId - Track ID
     * @param {boolean} muted - Muted state
     */
    static setMuteState(trackId, muted) {
        const engine = this._getEngine();
        if (!engine?.mixerInserts) return;

        const insert = engine.mixerInserts.get(trackId);
        if (insert?.setMute) {
            insert.setMute(muted);
        }
    }

    /**
     * Set solo state for multiple tracks
     * @param {Set<string>} soloedChannels - Set of soloed channel IDs
     * @param {Set<string>} mutedChannels - Set of muted channel IDs
     * @param {Array} mixerTracks - the channels with their outputs and sends: a solo is heard through them
     */
    static setSoloState(soloedChannels, mutedChannels = new Set(), mixerTracks = []) {
        const engine = this._getEngine();
        if (!engine?.mixerInserts) return;

        const heard = soloedChannels.size > 0 ? heardWithSolo(mixerTracks, soloedChannels) : null;

        for (const [trackId, insert] of engine.mixerInserts) {
            // Master channel should never be muted by solo logic
            if (trackId === 'master') continue;
            if (!insert) continue;

            const isOutsideSolo = Boolean(heard) && !heard.has(trackId);
            const isMuted = mutedChannels.has(trackId);

            // Use MixerInsert's independent muteGain state (preserves fader volume & user mute)
            if (typeof insert.setSoloMute === 'function' && typeof insert.setMute === 'function') {
                // Arrangement tracks have their own mute, which is not in the mixer's list
                if (!trackId.startsWith('arr-')) insert.userMuted = isMuted;
                insert.soloMuted = isOutsideSolo;
                insert._updateEffectiveMute();
            } else if (insert.muteGain?.gain) {
                const targetGain = isOutsideSolo || isMuted ? 0 : 1;
                insert.muteGain.gain.setTargetAtTime(targetGain, engine.audioContext?.currentTime || 0, 0.01);
            }
        }
    }

    /**
     * Bring mute, solo and mono of every channel in line with the mixer, e.g. after
     * a project has been opened.
     */
    static applySwitches({ mixerTracks, mutedChannels, soloedChannels, monoChannels }) {
        this.setSoloState(soloedChannels, mutedChannels, mixerTracks);
        this.setMuteState('master', mutedChannels.has('master'));
        mixerTracks.forEach(({ id }) => this.setMonoState(id, monoChannels.has(id)));
    }

    /**
     * Set mono state for a track
     * @param {string} trackId - Track ID
     * @param {boolean} mono - Mono state
     */
    static setMonoState(trackId, mono) {
        const engine = this._getEngine();
        if (!engine?.mixerInserts) return;

        const insert = engine.mixerInserts.get(trackId);
        if (insert?.setMono) {
            insert.setMono(mono);
        }
    }

    /**
     * Update mixer parameter (generic)
     * @param {string} trackId - Track ID
     * @param {string} param - Parameter name
     * @param {*} value - Parameter value
     */
    static updateMixerParam(trackId, param, value) {
        switch (param) {
            case 'volume':
                this.setTrackVolume(trackId, value);
                break;
            case 'pan':
                this.setTrackPan(trackId, value);
                break;
            case 'mute':
            case 'muted':
            case 'isMuted':
                this.setTrackMute(trackId, value);
                break;
            default:
                console.warn(`MixerService: Unknown parameter "${param}"`);
        }
    }
}
