import { describe, expect, it } from 'vitest';
import { ADSREnvelope } from '../../src/lib/audio/synth/ADSREnvelope.js';
import { holdParam, rampParam, resetParam } from '../../src/lib/audio/utils/paramRamp.js';

/** An AudioParam as browsers behave: a ramp starts at the previous event, and
 *  cancelAndHoldAtTime leaves an event behind only while a ramp is running. Asked again at the
 *  same moment it takes that event away (measured in Chrome). */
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
    const again = this.events.some((e) => e.type === 'ramp' && e.time === t);
    this.events = this.events.filter((e) => e.time <= t && !(again && e.time === t));
    if (running && !again) this.add('ramp', held, t);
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

describe('cutting a note whose release is already planned', () => {
  const ringing = () => {
    const context = { currentTime: 0 };
    const param = new Param();
    param.now = () => context.currentTime;
    const fade = (at, seconds) => { holdParam(param, at, context.currentTime); rampParam(param, 0, at + seconds); };
    param.setValueAtTime(0, 0);
    rampParam(param, 1, 0.001);
    fade(2.6, 0.2); // a struck drum plans its own end
    return { context, param, fade };
  };

  it('keeps it at full level up to the cut, planned at once or while it sounds', () => {
    for (const now of [0, 0.46]) {
      const { context, param, fade } = ringing();
      context.currentTime = now;
      fade(0.62, 0.03);
      expect([0.1, 0.3, 0.46, 0.61, 0.62].map((t) => param.at(t))).toEqual([1, 1, 1, 1, 1]);
      expect(param.at(0.635)).toBeCloseTo(0.5, 5);
      expect(param.at(0.65)).toBeCloseTo(0, 5);
    }
  });

  it('does so again when an even earlier cut follows', () => {
    const { param, fade } = ringing();
    fade(1.2, 0.03);
    fade(0.62, 0.03);
    expect(param.at(0.61)).toBeCloseTo(1, 5);
    expect(param.at(0.65)).toBeCloseTo(0, 5);
  });

  it('carries on from the running fade when the cut comes later than the release', () => {
    const { param, fade } = ringing();
    fade(2.7, 0.03);
    expect(param.at(2.6)).toBeCloseTo(1, 5);
    expect(param.at(2.7)).toBeCloseTo(0.5, 5);
    expect(param.at(2.73)).toBeCloseTo(0, 5);
  });

  it('fades and does not click when the cut comes at the moment of the release, in the middle of a decay', () => {
    for (const apart of [0, 1e-9, -1e-9]) {
      const { param, fade } = ringing();
      resetParam(param, 1, 0);
      rampParam(param, 0, 2); // dies away like a string
      fade(1, 0.6);
      fade(1 + apart, 0.03);
      expect([0.5, 1, 1.015, 1.03].map((t) => param.at(t))).toEqual([0.75, 0.5, 0.25, 0].map((v) => expect.closeTo(v, 5)));
    }
  });

  it('forgets the old note when the voice starts a new one', () => {
    const { param, fade } = ringing();
    resetParam(param, 0, 1);
    rampParam(param, 1, 2); // a slow attack
    fade(1.5, 0.1);
    expect(param.at(1.5)).toBeCloseTo(0.5, 5);
  });

  it('holds the sustain of a synth voice that is stopped before its release', () => {
    const { param, envelope } = voice();
    envelope.trigger(param, 0, 1, 127);
    envelope.release(param, 4);
    holdParam(param, 1, 0);
    rampParam(param, 0, 1.035);
    expect(param.at(0.9)).toBeCloseTo(0.8, 5);
    expect(param.at(1.035)).toBeCloseTo(0, 5);
  });
});
