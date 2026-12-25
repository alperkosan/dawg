/**
 * Moves the automation of the instruments while the song plays.
 *
 * The lanes are read again at every step of the clock, a moment ahead of the sound,
 * so a point drawn during playback is heard right away.
 */
import { lanesOf, writeSpan } from '@/lib/automation/AutomationStage';
import { partsNeeded, valuesAt } from '@/lib/automation/automationValues';

const AHEAD = 0.15; // seconds written in advance, longer than a note is started ahead

export class AutomationScheduler {
    /** @param {() => Map} getPlan where each instrument plays which pattern (see automationValues) */
    constructor(transport, audioContext, audioEngine, getPlan, adc) {
        this.adc = adc;
        this.transport = transport;
        this.audioContext = audioContext;
        this.audioEngine = audioEngine;
        this.getPlan = getPlan;
        this.moving = new Map(); // stage -> time it is written up to
        this.jumped = false;
        this.params = new Set();
    }

    /** The song goes on from somewhere else: what was written ahead no longer counts. */
    jump() {
        this.jumped = true;
        this.pointEnd = null;
        for (const param of this.params) param.cancelScheduledValues?.(this.audioContext.currentTime);
        this.params.clear();
    }

    stop() {
        this.jump();
        const now = this.audioContext.currentTime;
        this.moving.forEach((_, stage) => this._release(stage, now));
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
            if (name === 'pan') param = track?.panNode?.pan;
            if (name === 'volume' || name === 'gain') param = track?.gainNode?.gain;
            if (name === 'mute') {
                param = track?.muteGain?.gain;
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
    advance() {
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
            this.moving.set(stage, writeSpan(stage, valuesFor, from, now + AHEAD));
        });
        this.jumped = false;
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
