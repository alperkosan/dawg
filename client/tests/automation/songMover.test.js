import { describe, expect, it, vi } from 'vitest';
import { SongMover, STEP, atTheirMost, movedSends } from '@/lib/automation/SongMover';
import { automationPlan } from '@/lib/automation/songAutomation';

/** An AudioParam that can say its value at a time, for setValue and linear ramps. */
function fakeParam(value) {
  let events = [{ time: 0, value }];
  const at = (time) => {
    let last = events[0];
    for (const event of events) {
      if (event.time <= time + 1e-9) { last = event; continue; }
      return event.ramp ? last.value + (event.value - last.value) * ((time - last.time) / (event.time - last.time)) : last.value;
    }
    return last.value;
  };
  return {
    at, get value() { return at(clock.currentTime); }, defaultValue: value,
    setValueAtTime(v, time) { events.push({ time, value: v }); events.sort((a, b) => a.time - b.time); },
    linearRampToValueAtTime(v, time) { events.push({ time, value: v, ramp: true }); events.sort((a, b) => a.time - b.time); },
    cancelScheduledValues(time) { events = events.filter((e) => e.time < time); if (!events.length) events = [{ time: 0, value }]; },
  };
}
let clock;

function studio({ tail = 0 } = {}) {
  clock = { currentTime: 0 };
  const wet = fakeParam(0.3);
  const gain = fakeParam(1);
  const send = fakeParam(0.4);
  const synth = { updateParameters: vi.fn() };
  const bugu = { move: vi.fn() };
  const eq = { workletNode: { parameters: new Map() }, port: { postMessage: vi.fn() } };
  const set = {
    gain: 1, pan: 0, sends: [{ busId: 'hall', level: 0.4 }],
    insertEffects: [{ id: 'verb', settings: { wet: 0.3 } }, { id: 'eq', settings: { bands: [{ id: 'b1', gain: 0, frequency: 100 }, { id: 'b2', gain: 3, frequency: 900 }] } }],
  };
  const nova = { id: 'nova', type: 'zenith', masterVolume: 0.5 };
  const kit = { id: 'kit', type: 'sample', pads: [{ note: 38, gain: 1, pitch: 0 }, { note: 36, gain: 1, pitch: 2 }] };
  const mover = new SongMover(clock, {
    insert: () => ({ gainNode: { gain }, sends: new Map([['hall', { gain: { gain: send } }]]), effects: new Map([['bugu', { node: bugu }], ['verb', { node: { workletNode: { parameters: new Map([['wet', wet]]) } } }], ['eq', { node: eq }]]) }),
    instrument: () => synth, channelSet: () => set, instrumentSet: (id) => (id === 'kit' ? kit : nova), delay: () => tail,
  });
  return { mover, wet, gain, send, synth, bugu, kit, eq, set };
}
const clip = (target, points, more) => ({ id: target.key, type: 'automation', startTime: 0, duration: 8, offset: 0, target, points, ...more });
const ramp = [{ time: 0, value: 0 }, { time: 8, value: 1 }];
const WET = { kind: 'effect', channelId: 'a', effectId: 'verb', key: 'wet', min: 0, max: 1 };
const beatAt = (time) => time * 2; // 120 BPM

describe('the song moves the studio', () => {
  it('writes the mix of an effect along its curve', () => {
    const { mover, wet } = studio();
    mover.write(automationPlan([clip(WET, ramp)]), beatAt, 3);
    for (const time of [0.5, 1, 2.2]) expect(wet.at(time)).toBeCloseTo(time / 4, 1);
  });

  it('is early by as much as the effect is late', () => {
    const { mover, wet } = studio({ tail: 0.2 });
    mover.write(automationPlan([clip(WET, ramp)]), beatAt, 3);
    expect(wet.at(1)).toBeCloseTo(0.3, 1);
  });

  it('leaves a control where it was set before its first clip, and brings it back afterwards', () => {
    const { mover, wet } = studio();
    const plan = automationPlan([clip(WET, [{ time: 0, value: 1 }], { startTime: 4 })]);
    mover.write(plan, beatAt, 1);
    expect(wet.at(0.9)).toBeCloseTo(0.3);
    mover.write(plan, beatAt, 3);
    expect(wet.at(2.5)).toBe(1);
    clock.currentTime = 2.5;
    mover.stop();
    expect(wet.at(2.6)).toBeCloseTo(0.3);
  });

  it('lets go of a control when its clip is taken away while playing', () => {
    const { mover, wet } = studio();
    mover.write(automationPlan([clip(WET, ramp)]), beatAt, 2);
    clock.currentTime = 1.9;
    mover.write(new Map(), beatAt, 2.05);
    expect(wet.at(2)).toBeCloseTo(0.3);
  });

  it('holds its value against a hand on the dial, also where the curve is flat', () => {
    const { mover, wet } = studio();
    const plan = automationPlan([clip(WET, [{ time: 0, value: 0.8 }])]);
    mover.write(plan, beatAt, 0.15);
    clock.currentTime = 0.05;
    wet.cancelScheduledValues(0.05);
    wet.setValueAtTime(0.1, 0.05);
    mover.write(plan, beatAt, 0.3);
    expect(wet.at(0.25)).toBeCloseTo(0.8);
  });

  it('takes a fader in dB and jumps at a step', () => {
    const { mover, gain } = studio();
    const target = { kind: 'channel', channelId: 'a', key: 'volume', min: -60, max: 12, curve: 'fader' };
    mover.write(automationPlan([clip(target, [{ time: 0, value: 0, hold: true }, { time: 4, value: 1 }])]), beatAt, 3);
    expect(gain.at(1.9)).toBe(0);
    expect(gain.at(2.1)).toBeCloseTo(10 ** (12 / 20), 3);
  });

  it('tells an instrument only what has changed, and its own value in the end', () => {
    const { mover, synth } = studio();
    const target = { kind: 'instrument', instrumentId: 'nova', key: 'masterVolume', min: 0, max: 1 };
    const plan = automationPlan([clip(target, [{ time: 0, value: 0.2, hold: true }, { time: 4, value: 0.9 }])]);
    expect(mover.stepOf(plan)).toBe(STEP);
    mover.turn(plan, beatAt);
    clock.currentTime = 1;
    mover.turn(plan, beatAt);
    expect(synth.updateParameters).toHaveBeenCalledTimes(1);
    expect(synth.updateParameters).toHaveBeenLastCalledWith({ masterVolume: 0.2 });
    clock.currentTime = 2.1;
    mover.turn(plan, beatAt);
    expect(synth.updateParameters).toHaveBeenLastCalledWith({ masterVolume: 0.9 });
    mover.stop();
    expect(synth.updateParameters).toHaveBeenLastCalledWith({ masterVolume: 0.5 });
  });

  it('moves one band of an equaliser and leaves the others', () => {
    const { mover, eq, set } = studio();
    const target = { kind: 'effect', channelId: 'a', effectId: 'eq', key: 'bands.b2.gain', min: -24, max: 24 };
    mover.turn(automationPlan([clip(target, [{ time: 0, value: 1 }])]), beatAt);
    expect(eq.port.postMessage).toHaveBeenLastCalledWith({ type: 'updateBands', bands: [set.insertEffects[1].settings.bands[0], { id: 'b2', gain: 24, frequency: 900 }] });
  });

  it('opens a send, also one that stands at zero in a render', () => {
    const { mover, send } = studio();
    const target = { kind: 'channel', channelId: 'a', key: 'send.hall', min: 0, max: 1 };
    const plan = automationPlan([clip(target, ramp)]);
    mover.write(plan, beatAt, 3);
    expect(send.at(2)).toBeCloseTo(0.5, 1);
    clock.currentTime = 2.9;
    mover.stop();
    expect(send.at(3)).toBeCloseTo(0.4);
    expect([...movedSends(plan)]).toEqual(['a>hall']);
  });

  it('turns one drum of a kit, wherever it stands in the list', () => {
    const { mover, synth, kit } = studio();
    const target = { kind: 'instrument', instrumentId: 'kit', key: 'pads.36.pitch', min: -24, max: 24 };
    const plan = automationPlan([clip(target, [{ time: 0, value: 1 }])]);
    mover.turn(plan, beatAt);
    expect(synth.updateParameters).toHaveBeenLastCalledWith({ pads: [kit.pads[0], { note: 36, gain: 1, pitch: 24 }] });
    expect(SongMover.beginning(kit, plan, 0).pads[1].pitch).toBe(24);
    kit.pads.pop(); // the drum is gone
    expect(SongMover.beginning(kit, plan, 0)).toEqual(kit);
  });

  it('hands Buğu its dials, and nothing once the song has stopped', () => {
    const { mover, bugu } = studio();
    const target = { kind: 'effect', channelId: 'a', effectId: 'bugu', key: 'mine.colour.heat', min: 0, max: 1 };
    const plan = automationPlan([clip(target, [{ time: 0, value: 0.6 }])]);
    expect(mover.stepOf(plan)).toBe(STEP);
    mover.turn(plan, beatAt);
    expect(bugu.move).toHaveBeenLastCalledWith({ 'colour.heat': 0.6 });
    mover.stop();
    expect(bugu.move).toHaveBeenLastCalledWith(null);
  });

  it('allows for Delay feedback and time automation only in the second engine', () => {
    const clips = ['timeLeft', 'feedbackLeft', 'noteDivision'].map((key) => clip({ ...WET, key, max: key === 'timeLeft' ? 4 : 1 }, ramp));
    const moved = (engine) => atTheirMost({ a: { insertEffects: [{ id: 'verb', type: 'ModernDelay', settings: { engine } }] } }, automationPlan(clips));
    expect(moved(0).a.insertEffects[0].settings).toEqual({ engine: 0 });
    expect(moved(1).a.insertEffects[0].settings).toEqual({ engine: 1, timeLeft: 4, feedbackLeft: 1, noteDivision: 5 });
  });

  it('knows how wet an effect gets', () => {
    const tracks = { a: { insertEffects: [{ id: 'verb', settings: { wet: 0, decay: 3 } }] } };
    expect(atTheirMost(tracks, automationPlan([clip(WET, ramp)])).a.insertEffects[0].settings).toEqual({ wet: 1, decay: 3 });
  });
});
