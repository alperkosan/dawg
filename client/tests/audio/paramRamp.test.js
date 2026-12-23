import { describe, expect, it } from 'vitest';
import { ADSREnvelope } from '../../src/lib/audio/synth/ADSREnvelope.js';

/** An AudioParam as browsers behave: a ramp starts at the previous event, and
 *  cancelAndHoldAtTime leaves an event behind only while a ramp is running. */
class Param {
  constructor(value = 0) { this.initial = value; this.events = []; }
  add(type, value, time) { this.events.push({ type, value, time }); this.events.sort((a, b) => a.time - b.time); }
  setValueAtTime(v, t) { this.add('set', v, t); }
  linearRampToValueAtTime(v, t) { this.add('ramp', v, t); }
  exponentialRampToValueAtTime(v, t) { this.add('ramp', v, t); }
  cancelScheduledValues(t) { this.events = this.events.filter((e) => e.time < t); }
  cancelAndHoldAtTime(t) {
    const held = this.at(t);
    const running = this.events.find((e) => e.time > t)?.type === 'ramp';
    this.events = this.events.filter((e) => e.time <= t);
    if (running) this.add('ramp', held, t);
  }
  at(t) {
    let last = { value: this.initial, time: 0 };
    for (const e of this.events) {
      if (e.time <= t) { last = e; continue; }
      return e.type === 'ramp' ? last.value + ((e.value - last.value) * (t - last.time)) / (e.time - last.time) : last.value;
    }
    return last.value;
  }
  get value() { return this.at(this.now()); }
}

function voice() {
  const context = { currentTime: 0 };
  const param = new Param();
  param.now = () => context.currentTime;
  const envelope = new ADSREnvelope(context);
  envelope.setParams({ attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.3, velocitySensitivity: 0 });
  return { context, param, envelope };
}

describe('releasing a held note', () => {
  it('keeps the sustain level until the release, however long the note was', () => {
    const { context, param, envelope } = voice();
    envelope.trigger(param, 0, 1, 127);
    context.currentTime = 3.9; // the scheduler knows the note off 100 ms ahead
    envelope.release(param, 4);
    expect(param.at(3.95)).toBeCloseTo(0.8, 5);
    expect(param.at(4)).toBeCloseTo(0.8, 5);
    expect(param.at(4.15)).toBeCloseTo(0.4, 5);
    expect(param.at(4.3)).toBeCloseTo(0, 5);
  });

  it('holds too when note on and off are scheduled together', () => {
    const { param, envelope } = voice();
    envelope.trigger(param, 1, 1, 127);
    envelope.release(param, 4);
    expect(param.at(3.5)).toBeCloseTo(0.8, 5);
  });

  it('stays silent between a finished release and the next note of a mono voice', () => {
    const { param, envelope } = voice();
    envelope.trigger(param, 0, 1, 127);
    envelope.release(param, 0.5);
    envelope.trigger(param, 2, 1, 127);
    expect(param.at(1.9)).toBeCloseTo(0, 5);
    expect(param.at(2.01)).toBeCloseTo(1, 5);
  });

  it('releases from where the attack or decay has got to', () => {
    const { param, envelope } = voice();
    envelope.trigger(param, 0, 1, 127);
    envelope.release(param, 0.11);
    expect(param.at(0.11)).toBeCloseTo(0.9, 5);
  });
});
