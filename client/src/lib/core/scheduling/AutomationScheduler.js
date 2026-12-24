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
    constructor(transport, audioContext, audioEngine, getPlan) {
        this.transport = transport;
        this.audioContext = audioContext;
        this.audioEngine = audioEngine;
        this.getPlan = getPlan;
        this.moving = new Map(); // stage -> time it is written up to
        this.jumped = false;
    }

    /** The song goes on from somewhere else: what was written ahead no longer counts. */
    jump() {
        this.jumped = true;
    }

    stop() {
        const now = this.audioContext.currentTime;
        this.moving.forEach((_, stage) => this._release(stage, now));
    }

    _release(stage, now) {
        this.moving.delete(stage);
        stage.rest(now);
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
            stages.set(stage, { parts, valuesFor: (time) => valuesAt(segments, instrumentId, this._stepAt(time), lanesOf) });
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
