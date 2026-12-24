import { describe, it, expect } from 'vitest';
import { AutomationStage, automateOffline, writeSpan } from '../../src/lib/automation/AutomationStage';
import { AutomationLane } from '../../src/features/piano_roll_v7/types/AutomationLane';
import { getAutomationManager } from '../../src/lib/automation/AutomationManager';
import { NEUTRAL } from '../../src/lib/automation/automationValues';

let now = 0;

/** A parameter that can say what it does at a given time. */
class Param {
  constructor(value) { this.events = [{ kind: 'set', value, time: 0 }]; }
  get value() { return this.at(now); }
  setValueAtTime(value, time) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value, time) { this.events.push({ kind: 'ramp', value, time }); }
  setTargetAtTime(value, time) { this.events.push({ kind: 'set', value, time }); }
  cancelScheduledValues(time) { this.events = this.events.filter((e) => e.time < time); }
  at(time) {
    const events = [...this.events].sort((a, b) => a.time - b.time);
    const i = events.findLastIndex((e) => e.time <= time);
    const next = events[i + 1];
    if (next?.kind !== 'ramp') return events[i].value;
    return events[i].value + ((next.value - events[i].value) * (time - events[i].time)) / (next.time - events[i].time);
  }
}
const node = (params = {}) => ({ connections: [], connect(n) { this.connections.push(n); }, disconnect() { this.connections = []; }, start() {}, stop() {}, ...params });
const context = () => ({
  currentTime: 0,
  createGain: () => node({ gain: new Param(1) }),
  createStereoPanner: () => node({ pan: new Param(0) }),
  createBiquadFilter: () => node({ frequency: new Param(350), Q: new Param(1) }),
  createConstantSource: () => node({ offset: new Param(1) }),
  createOscillator: () => node({ frequency: new Param(440) }),
});

describe('automation stage', () => {
  it('draws the curve it is given and stays flat in between', () => {
    const stage = new AutomationStage(context());
    stage.begin({ ...NEUTRAL, gain: 0.2 }, 0);
    // flat until one second, then up to 1 during the next second
    writeSpan(stage, (t) => ({ ...NEUTRAL, gain: t < 1 ? 0.2 : Math.min(1, 0.2 + (t - 1) * 0.8) }), 0, 3);
    const gain = stage.input.gain;
    expect(gain.at(0.9)).toBeCloseTo(0.2, 5);
    expect(gain.at(1.5)).toBeCloseTo(0.6, 1);
    expect(gain.at(2.5)).toBeCloseTo(1, 5);
  });

  it('has reached the new value when the note at a jump starts', () => {
    const stage = new AutomationStage(context());
    stage.begin(NEUTRAL, 0);
    writeSpan(stage, (t) => ({ ...NEUTRAL, gain: t < 1 ? 1 : 0.25 }), 0, 2);
    expect(stage.input.gain.at(1)).toBeCloseTo(0.25, 5);
    expect(stage.input.gain.at(0.97)).toBeCloseTo(1, 5);
  });

  it('adds a filter and a pitch source only when they are asked for', () => {
    const stage = new AutomationStage(context());
    stage.begin(NEUTRAL, 0);
    expect(stage.filter).toBeNull();
    expect(stage.pitch).toBeNull();
    stage.begin({ ...NEUTRAL, cutoff: 500, bend: 100 }, 0);
    expect(stage.input.connections).toEqual([stage.filter]);
    expect(stage.filter.frequency.at(0)).toBe(500);
    expect(stage.pitch).not.toBeNull();
  });

  it('goes back to neutral after the song has stopped', () => {
    const stage = new AutomationStage(context());
    stage.begin({ ...NEUTRAL, gain: 0.1 }, 0);
    writeSpan(stage, () => ({ ...NEUTRAL, gain: 0.1 }), 0, 1);
    now = 1;
    stage.rest(now);
    now = 0;
    expect(stage.input.gain.at(1.1)).toBeCloseTo(0.1, 5); // not under the tail
    expect(stage.input.gain.at(3)).toBe(1);
  });
});

describe('automation while rendering', () => {
  it('writes ahead window by window, in song steps', () => {
    const lane = new AutomationLane(7);
    lane.addPoint(0, 0);
    lane.addPoint(16, 127);
    getAutomationManager().setLanes('p', 'bell', [lane]);
    const instrument = { automation: new AutomationStage(context()) };
    const segments = [{ patternId: 'p', start: 0, end: 16, offset: 0, length: 16 }];
    const writeUntil = automateOffline(instrument, segments, 'bell', (time) => time * 8);
    writeUntil(1);
    writeUntil(2);
    const gain = instrument.automation.input.gain;
    expect(gain.at(0)).toBe(0);
    expect(gain.at(0.5)).toBeCloseTo(0.25, 1);
    expect(gain.at(1.5)).toBeCloseTo(0.75, 1);
  });
});
