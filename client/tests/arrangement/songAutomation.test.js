import { describe, expect, it } from 'vitest';
import { automationPlan, bendThrough, curveAt, eased, laneAt, laneValueAt, positionOf, targetId, valueOf } from '@/lib/automation/songAutomation';

const cutoff = { kind: 'effect', channelId: 'ch', effectId: 'fx', key: 'cutoff', min: 20, max: 20000, curve: 'log' };
const clip = (startTime, duration, points, more = {}) => ({ id: `c${startTime}`, type: 'automation', trackId: 't', startTime, duration, target: cutoff, points, ...more });
const ramp = [{ time: 0, value: 0 }, { time: 4, value: 1 }];

describe('a curve', () => {
  it('goes straight, bends, holds, and stays at its ends', () => {
    expect(curveAt(ramp, -1)).toBe(0);
    expect(curveAt(ramp, 1)).toBeCloseTo(0.25);
    expect(curveAt(ramp, 9)).toBe(1);
    expect(curveAt([{ ...ramp[0], hold: true }, ramp[1]], 3.99)).toBe(0);
    expect(curveAt([{ ...ramp[0], hold: true }, ramp[1]], 4)).toBe(1);
    expect(curveAt([{ ...ramp[0], bend: 0.5 }, ramp[1]], 2)).toBeGreaterThan(0.7);
    expect(curveAt([{ ...ramp[0], bend: -0.5 }, ramp[1]], 2)).toBeLessThan(0.3);
    expect(curveAt([], 1)).toBeNull();
  });

  it('jumps where two points share a time', () => {
    const step = [{ time: 0, value: 0 }, { time: 2, value: 0 }, { time: 2, value: 1 }, { time: 4, value: 1 }];
    expect(curveAt(step, 1.99)).toBe(0);
    expect(curveAt(step, 2)).toBe(1);
  });

  it('finds the bend that passes through a place', () => {
    for (const middle of [0.1, 0.3, 0.5, 0.8]) expect(eased(0.5, bendThrough(middle))).toBeCloseTo(middle, 2);
    expect(eased(0, 1)).toBe(0);
    expect(eased(1, -1)).toBeCloseTo(1);
  });
});

describe('a control', () => {
  it('is turned at even speed also where it counts in Hz', () => {
    expect(valueOf(cutoff, 0.5)).toBeCloseTo(632.5, 0);
    expect(positionOf(cutoff, 632.456)).toBeCloseTo(0.5, 3);
  });

  it('keeps to its steps and its choices', () => {
    expect(valueOf({ min: 0, max: 12, step: 1 }, 0.52)).toBe(6);
    const mode = { options: ['a', 'b', 'c'] };
    expect(['a', 'b', 'c'].map((v) => positionOf(mode, v))).toEqual([0, 0.5, 1]);
    expect(valueOf(mode, 0.6)).toBe('b');
  });
});

describe('the clips of a song', () => {
  const lane = (...clips) => automationPlan(clips).get(targetId(cutoff));

  it('leave the control alone before the first, and keep the last value after one', () => {
    const one = lane(clip(8, 4, ramp), clip(16, 4, [{ time: 0, value: 0.5 }]));
    expect(laneAt(one, 7.9)).toBeNull();
    expect(laneValueAt(one, 0)).toBeUndefined();
    expect(laneAt(one, 8)).toBe(0);
    expect(laneAt(one, 10)).toBeCloseTo(0.5);
    expect(laneAt(one, 14)).toBe(1);
    expect(laneAt(one, 30)).toBe(0.5);
  });

  it('follow the one that began last where they overlap', () => {
    const both = lane(clip(0, 16, [{ time: 0, value: 0.2 }]), clip(4, 4, [{ time: 0, value: 0.9 }]));
    expect(laneAt(both, 2)).toBe(0.2);
    expect(laneAt(both, 6)).toBe(0.9);
    expect(laneAt(both, 10)).toBe(0.2);
  });

  it('play the part that is left after they were cut', () => {
    expect(laneAt(lane(clip(8, 2, ramp, { offset: 2 })), 9)).toBeCloseTo(0.75);
    expect(laneAt(lane(clip(8, 2, ramp)), 20)).toBeCloseTo(0.5);
  });

  it('do nothing when they or their track are muted; a solo elsewhere does not silence them', () => {
    expect(automationPlan([clip(0, 4, ramp, { muted: true })]).size).toBe(0);
    expect(automationPlan([clip(0, 4, ramp)], [{ id: 't', muted: true }]).size).toBe(0);
    expect(automationPlan([clip(0, 4, ramp)], [{ id: 't' }, { id: 'u', solo: true }]).size).toBe(1);
  });
});
