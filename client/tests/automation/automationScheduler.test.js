import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AutomationScheduler } from '../../src/lib/core/scheduling/AutomationScheduler';
import { AutomationLane } from '../../src/features/piano_roll_v7/types/AutomationLane';
import { getAutomationManager } from '../../src/lib/automation/AutomationManager';
import { patternPlan } from '../../src/lib/automation/automationValues';

describe('automation while playing', () => {
  let clock, transport, stage, scheduler, written;
  const TICKS = 24; // per step
  const STEP = 0.125; // seconds at 120 BPM
  const plan = () => patternPlan('p', { data: { bell: [{ time: 0 }] } });
  const play = (seconds) => { for (const end = clock.currentTime + seconds; clock.currentTime < end; clock.currentTime += 0.016) scheduler.advance(); };
  const gainAt = (time) => written.findLast((w) => w.time <= time + 1e-6)?.values.gain;

  beforeEach(() => {
    clock = { currentTime: 0 };
    transport = {
      audioContext: clock, isPlaying: true, loop: true, loopStartTick: 0, loopEndTick: 16 * TICKS, ticksPerStep: TICKS, currentTick: 0,
      getExactCurrentTick: (time) => (time / STEP) * TICKS
    };
    written = [];
    stage = {
      prepare: vi.fn(),
      begin: (values, time) => written.push({ values, time }),
      write: (values, time) => written.push({ values, time }),
      rest: vi.fn()
    };
    scheduler = new AutomationScheduler(transport, clock, { instruments: new Map([['bell', { automation: stage }]]) }, plan);
    const lane = new AutomationLane(7);
    lane.addPoint(0, 0);
    lane.addPoint(16, 127);
    getAutomationManager().setLanes('p', 'bell', [lane]);
  });

  it('moves with the song and starts over with the loop', () => {
    play(2.6);
    expect(gainAt(1)).toBeCloseTo(0.5, 1);
    expect(gainAt(1.9)).toBeCloseTo(0.95, 1);
    expect(gainAt(2.25)).toBeCloseTo(0.12, 1);
  });

  it('is heard at once when a point is drawn during playback', () => {
    play(0.5);
    const lane = new AutomationLane(7);
    lane.addPoint(0, 127);
    getAutomationManager().setLanes('p', 'bell', [lane]);
    play(0.2);
    expect(gainAt(0.7)).toBe(1);
  });

  it('lets go when the song stops', () => {
    play(0.2);
    scheduler.stop();
    expect(stage.rest).toHaveBeenCalledTimes(1);
  });

  it('leaves instruments without points alone', () => {
    getAutomationManager().setLanes('p', 'bell', [new AutomationLane(7)]);
    play(0.2);
    expect(written).toHaveLength(0);
  });
});
