/**
 * Moves the automation of the instruments while the song plays.
 *
 * The lanes are read again at every step of the clock, a moment ahead of the sound,
 * so a point drawn during playback is heard right away.
 */
import { lanesOf, writeSpan } from '@/lib/automation/AutomationStage';
import { partsNeeded, valuesAt } from '@/lib/automation/automationValues';
import { SongMover } from '@/lib/automation/SongMover';
import { showHeard } from '@/lib/automation/heard';
import { laneValueAt } from '@/lib/automation/songAutomation';
import { moveTempo } from '@/lib/audio/effects/songTempo';
import { faderGain } from '@/lib/utils/levelScale';
import { storeManager } from '@/store/StoreManager';

const NONE = new Map();
const AHEAD = 0.15; // seconds written in advance, longer than a note is started ahead

/** The running studio and what the project has set, for the clips of the song. */
function liveStudio(engine, adc) {
    return {
        insert: (id) => engine.mixerInserts?.get(id),
        instrument: (id) => engine.instruments?.get(id),
        channelSet: (id) => {
            const set = storeManager.stores.mixer?.getState().mixerTracks.find((x) => x.id === id);
            return set && { gain: faderGain(set.volume ?? 0), pan: set.pan ?? 0, sends: set.sends, insertEffects: set.insertEffects };
        },
        instrumentSet: (id) => storeManager.stores.instruments?.getState().instruments.find((x) => x.id === id),
        delay: ({ kind, channelId, effectId, instrumentId }) => {
            if (kind === 'instrument') return adc?.instrumentSeconds(engine, instrumentId) || 0;
            const timing = adc?.timing;
            return (kind === 'effect' ? timing?.effects.get(effectId)?.seconds : timing?.faders.get(channelId)) || 0;
        }
    };
}

export class AutomationScheduler {
    /**
     * @param {() => Map} getPlan where each instrument plays which pattern (see automationValues)
     * @param {() => Map} getSong what the automation clips of the song move (see songAutomation)
     */
    constructor(transport, audioContext, audioEngine, getPlan, adc, getSong = () => NONE) {
        this.adc = adc;
        this.transport = transport;
        this.audioContext = audioContext;
        this.audioEngine = audioEngine;
        this.getPlan = getPlan;
        this.moving = new Map(); // stage -> time it is written up to
        this.jumped = false;
        this.params = new Set();
        this.getSong = getSong;
        this.song = new SongMover(audioContext, liveStudio(audioEngine, adc));
    }

    /** The song goes on from somewhere else: what was written ahead no longer counts. */
    jump() {
        this.jumped = true;
        this.song.jump();
        this.pointEnd = null;
        for (const param of this.params) param.cancelScheduledValues?.(this.audioContext.currentTime);
        this.params.clear();
    }

    stop() {
        this.jump();
        const now = this.audioContext.currentTime;
        this.moving.forEach((_, stage) => this._release(stage, now));
        this.song.stop();
        this._tempoOfInstruments(this.transport.bpm);
        showHeard(null);
    }

    _release(stage, now) {
        this.moving.delete(stage);
        stage.rest(now);
    }

    planPoints({ pattern, heard, patterns, automation }) {
        this.points = [];
        const add = (lanes, clip, length) => {
            for (const [target, events] of Object.entries(lanes || {})) {
                if (!target.includes('.') || !Array.isArray(events)) continue;
                for (const { time, value } of events) {
                    if (!Number.isFinite(time)) continue;
                    if (!clip) this.points.push({ target, step: time, value });
                    else if (length > 0) {
                        const first = time - (clip.patternOffset || clip.offset || 0);
                        for (let t = first; t < (clip.duration || 4) * 4; t += length) {
                            if (t >= 0) this.points.push({ target, step: (clip.startTime || 0) * 4 + t, value });
                        }
                    }
                }
            }
        };
        add(pattern?.automation || automation);
        for (const clip of heard || []) {
            const source = clip.type !== 'audio' && patterns[clip.patternId];
            if (source?.automation) add(source.automation, clip, source.settings?.length || source.length || 64);
        }
    }

    // A seek inside a held value has no new point at the seek tick.
    chase(step, heard) {
        const last = new Map();
        for (const point of this.points) {
            const prev = last.get(point.target);
            if (point.step < step && (!prev || prev.step < point.step)) last.set(point.target, point);
        }
        for (const { target, value } of last.values()) this.point(target, value, heard);
    }

    // Discrete targetId lanes use the AudioParam at the actual point in the chain.
    point(target, value, heard) {
        const [kind, id, name] = target.split('.');
        const timing = this.adc.timing;
        let param, delay;
        if (kind === 'mixer') {
            const track = this.audioEngine.mixerInserts?.get(id);
            if (name === 'pan') param = track?.panner ?? track?.panNode?.pan;
            if (name === 'volume' || name === 'gain') param = track?.fader ?? track?.gainNode?.gain;
            if (name === 'mute') {
                param = track?.gate ?? track?.muteGain?.gain;
                value = value ? 0 : 1;
            }
            delay = timing.faders.get(id);
        } else if (kind === 'effect') {
            const effect = timing.effects.get(id);
            const node = effect?.node;
            param = (node?.workletNode || node)?.parameters?.get?.(name);
            delay = effect?.seconds;
        } else if (kind === 'instrument') {
            const instrument = this.audioEngine.instruments?.get(id);
            param = instrument?.parameters?.get?.(name) ?? instrument?.[name];
            delay = this.adc.instrumentSeconds(this.audioEngine, id);
        }
        if (!param?.setValueAtTime) return;
        this.params.add(param);
        param.setValueAtTime(value, Math.max(this.audioContext.currentTime, heard - (delay || 0)));
    }

    /** Call often while playing, before the notes of the same moment are started. */
    advance(handoff = 0) {
        const ahead = Math.max(AHEAD, handoff);
        const now = this.audioContext.currentTime;
        const stages = this._stages();
        this.moving.forEach((_, stage) => { if (!stages.has(stage)) this._release(stage, now); });
        stages.forEach(({ parts, valuesFor }, stage) => {
            const known = this.moving.has(stage) && !this.jumped;
            if (!known) {
                stage.prepare(parts);
                stage.begin(valuesFor(now), now);
            }
            const from = known ? Math.max(now, this.moving.get(stage)) : now;
            this.moving.set(stage, writeSpan(stage, valuesFor, from, now + ahead));
        });
        this.jumped = false;
        this._advanceSong(now, ahead);
    }

    _advanceSong(now, ahead) {
        const plan = this.getSong();
        const beatAt = (time) => this._stepAt(time) / 4;
        this.song.write(plan, beatAt, now + ahead);
        this.song.turn(plan, beatAt);
        const beat = beatAt(now);
        this._tempoOfInstruments(this.transport.tempoMap?.moves ? moveTempo() : this.transport.bpm);
        showHeard(plan.size ? new Map([...plan].map(([id, lane]) => [id, laneValueAt(lane, beat)])) : null);
    }

    /** Synced LFOs. They hear of the tempo only when the song has moved it. */
    _tempoOfInstruments(bpm) {
        if (!bpm || Math.abs((this.toldBpm ?? this.transport.bpm) - bpm) < 1e-6) return;
        this.toldBpm = bpm;
        this.audioEngine.instrumentService?.updateBPM(bpm);
    }

    /** The instruments whose lanes have points, with what they should do at a given time. */
    _stages() {
        const stages = new Map();
        this.getPlan().forEach((segments, instrumentId) => {
            const stage = this.audioEngine.instruments?.get(instrumentId)?.automation;
            const parts = stage && partsNeeded(segments, instrumentId, lanesOf);
            if (!parts?.any) return;
            const delay = this.adc?.instrumentSeconds(this.audioEngine, instrumentId) || 0;
            stages.set(stage, { parts, valuesFor: (time) => valuesAt(segments, instrumentId, this._stepAt(time + delay), lanesOf) });
        });
        return stages;
    }

    _stepAt(time) {
        const { transport } = this;
        const { loopStartTick, loopEndTick } = transport;
        let tick = transport.getExactCurrentTick(time);
        if (transport.loop && loopEndTick > loopStartTick && tick >= loopEndTick) {
            tick = loopStartTick + ((tick - loopStartTick) % (loopEndTick - loopStartTick));
        }
        return tick / transport.ticksPerStep;
    }
}
