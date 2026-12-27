import { describe, expect, it } from 'vitest';
import { TEMPO_TARGET_ID, TempoMap, stepAt, stepsOf, tempoMapOf, tempoTarget } from '@/lib/automation/tempoMap';
import { automationPlan, positionOf } from '@/lib/automation/songAutomation';

const target = tempoTarget(140);
const clip = (startTime, duration, ...points) => ({
  id: String(startTime), type: 'automation', startTime, duration, target,
  points: points.map(([time, bpm, more]) => ({ time, value: positionOf(target, bpm), ...more }))
});
const mapOf = (...clips) => tempoMapOf(automationPlan(clips), 140);

describe('the tempo map of a song', () => {
  it('is the tempo of the project without a clip', () => {
    const map = mapOf();
    expect(map.moves).toBe(false);
    expect(map.secondsBetween(0, 14)).toBeCloseTo(6, 12);
    expect(map.beatAfter(3, 6)).toBeCloseTo(17, 12);
  });

  it('counts the project before the first clip and holds the last value after it', () => {
    const map = mapOf(clip(16, 8, [0, 70], [8, 70]));
    expect([0, 15.9, 16, 20, 24, 400].map((beat) => map.bpmAt(beat))).toEqual([140, 140, 70, 70, 70, 70]);
    expect(map.secondsAt(16)).toBeCloseTo((16 * 60) / 140, 9);
    expect(map.secondsAt(26)).toBeCloseTo((16 * 60) / 140 + (10 * 60) / 70, 9);
  });

  it('jumps where the curve jumps', () => {
    const map = mapOf(clip(0, 16, [0, 100], [8, 100], [8, 200], [16, 200]));
    expect(map.secondsAt(8)).toBeCloseTo(4.8, 6);
    expect(map.secondsAt(16)).toBeCloseTo(7.2, 6);
  });

  it('takes as long as the curve says', () => {
    // From 100 to 200 along the dial, which is a straight line in octaves: the integral of 60 / (100 * 2^(b/16))
    const map = mapOf(clip(0, 16, [0, 100], [16, 200]));
    const exact = ((60 / 100) * 16 * (1 - 0.5)) / Math.LN2;
    expect(map.secondsAt(16)).toBeCloseTo(exact, 3);
  });

  it('comes back to the same beat from every second, also from before the song', () => {
    const map = mapOf(clip(4, 12, [0, 90, { bend: 0.6 }], [12, 230]), clip(20, 4, [0, 80], [4, 120]));
    for (let beat = -2; beat < 60; beat += 0.173) expect(map.beatAt(map.secondsAt(beat))).toBeCloseTo(beat, 9);
  });

  it('keeps its curve when the project gets another tempo', () => {
    const map = mapOf(clip(8, 8, [0, 100], [8, 200])).withBase(120);
    expect(map.bpmAt(0)).toBe(120);
    expect(map.bpmAt(40)).toBeCloseTo(200, 6);
    expect(map.secondsAt(8)).toBeCloseTo(4, 9);
  });

  it('has the tempo of the project in the middle and half and double at the edges', () => {
    expect([target.min, target.max, positionOf(target, 140)]).toEqual([70, 280, 0.5]);
    expect(automationPlan([clip(0, 4, [0, 100])]).has(TEMPO_TARGET_ID)).toBe(true);
  });

  it('is told in sixteenths that arrive exactly at the next one', () => {
    const map = mapOf(clip(0, 16, [0, 100], [16, 200]));
    const steps = stepsOf(map, 1.1, 9);
    expect(steps[0].beat).toBe(1.1);
    expect(steps[1].beat).toBe(1.25);
    steps.slice(1).forEach((step, i) => {
      const before = steps[i];
      expect(before.seconds + ((step.beat - before.beat) * 60) / before.bpm).toBeCloseTo(step.seconds, 9);
    });
    expect(stepAt(map, 5.3).beat).toBe(5.25);
  });

  it('never stands still or runs away', () => {
    const wild = { ...target, min: 0.1, max: 5000 };
    const map = tempoMapOf(automationPlan([{ ...clip(0, 4, [0, 100]), target: wild, points: [{ time: 0, value: 0 }, { time: 2, value: 1 }] }]), 140);
    expect(map.bpmAt(0)).toBeGreaterThanOrEqual(10);
    expect(map.bpmAt(9)).toBe(999);
    expect(new TempoMap(120).moves).toBe(false);
  });
});
