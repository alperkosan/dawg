import { describe, it, expect } from 'vitest';
import { AutomationLane } from '../../src/features/piano_roll_v7/types/AutomationLane';
import { NEUTRAL, patternPlan, songPlan, valuesAt } from '../../src/lib/automation/automationValues';

const lane = (cc, points) => {
  const l = new AutomationLane(cc);
  points.forEach(([time, value]) => l.addPoint(time, value));
  return l;
};
const lanesOf = (map) => (patternId, instrumentId) => map[`${patternId}.${instrumentId}`] || [];
const pattern = (length = 64) => ({ length, data: { bell: [{ time: 0, length: 1 }] } });

describe('automation values', () => {
  it('holds the first point before it and the last point after it', () => {
    const volume = lane(7, [[4, 127], [8, 0]]);
    expect([0, 4, 6, 8, 40].map((s) => volume.getValueAtTime(s))).toEqual([127, 127, 64, 0, 0]);
  });

  it('makes a single point count for the whole pattern', () => {
    const plan = patternPlan('p', pattern());
    const values = valuesAt(plan.get('bell'), 'bell', 30, lanesOf({ 'p.bell': [lane(10, [[4, 127]])] }));
    expect(values.pan).toBe(1);
    expect(values.gain).toBe(1);
  });

  it('is neutral without points', () => {
    const plan = patternPlan('p', pattern());
    expect(valuesAt(plan.get('bell'), 'bell', 3, lanesOf({ 'p.bell': [lane(7, [])] }))).toEqual(NEUTRAL);
  });

  it('multiplies volume and expression, and turns the wheel into semitones', () => {
    const lanes = lanesOf({ 'p.bell': [lane(7, [[0, 127]]), lane(11, [[0, 0]]), lane('pitchBend', [[0, -8192]])] });
    const values = valuesAt(patternPlan('p', pattern()).get('bell'), 'bell', 0, lanes);
    expect(values.gain).toBe(0);
    expect(values.bend).toBe(-200); // cents
  });
});

describe('automation in a song', () => {
  const patterns = { a: pattern(16), b: pattern(16) };
  const lanes = lanesOf({ 'a.bell': [lane(7, [[0, 0], [16, 127]])] });
  const gain = (clips, step) => valuesAt(songPlan(clips, patterns).get('bell'), 'bell', step, lanes).gain;

  it('reads the pattern at the place the clip plays it', () => {
    const clips = [{ type: 'pattern', patternId: 'a', startTime: 8, duration: 4 }]; // beats
    expect(gain(clips, 32 + 8)).toBeCloseTo(0.5, 1);
  });

  it('follows a clip that starts inside the pattern and repeats it', () => {
    const clips = [{ type: 'pattern', patternId: 'a', startTime: 0, duration: 8, patternOffset: 8 }];
    expect(gain(clips, 0)).toBeCloseTo(0.5, 1);
    expect(gain(clips, 8)).toBe(0);
    expect(gain(clips, 16)).toBeCloseTo(0.5, 1);
  });

  it('keeps the last value under the tail of a clip, and is neutral in a pattern without lanes', () => {
    const fadeOut = lanesOf({ 'a.bell': [lane(7, [[0, 127], [15, 0]])] });
    const plan = songPlan([
      { type: 'pattern', patternId: 'a', startTime: 0, duration: 4 },
      { type: 'pattern', patternId: 'b', startTime: 8, duration: 4 },
      { type: 'audio', startTime: 0, duration: 40 },
    ], patterns).get('bell');
    expect(valuesAt(plan, 'bell', 24, fadeOut).gain).toBe(0);
    expect(valuesAt(plan, 'bell', 32, fadeOut).gain).toBe(1);
  });
});
