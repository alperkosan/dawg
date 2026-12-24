import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ContinuousScheduler } from '../../src/lib/core/scheduling/ContinuousScheduler';
import { SchedulerService } from '../../src/lib/core/services/SchedulerService';
import { AutomationLane } from '../../src/features/piano_roll_v7/types/AutomationLane';
import { getAutomationManager } from '../../src/lib/automation/AutomationManager';

/** The two schedulers the studio plays with, on a clock that is moved by hand. */
describe('playing in the studio', () => {
  const TICKS = 24;
  const STEP = 0.125; // seconds at 120 BPM
  let clock, transport, stage, bell, scheduler, service, written, state;

  const lane = (cc, ...points) => {
    const l = new AutomationLane(cc);
    points.forEach(([time, value]) => l.addPoint(time, value));
    return l;
  };
  const run = (seconds) => {
    for (const end = clock.currentTime + seconds; clock.currentTime < end - 1e-9; clock.currentTime += 0.025) {
      scheduler.tick();
      service._tick();
    }
  };
  const gainAt = (time) => written.findLast((w) => w.time <= time + 1e-6)?.values.gain;
  const begin = () => { scheduler._startTicker = () => {}; scheduler.start(); };

  beforeEach(() => {
    getAutomationManager().clearAllLanes();
    clock = { currentTime: 0 };
    transport = {
      isPlaying: true, loop: true, loopStartTick: 0, loopEndTick: 16 * TICKS, loopEpoch: 0, ticksPerStep: TICKS,
      ppq: 96, bpm: 120, currentTick: 0, _playbackStartTick: 0,
      getExactCurrentTick: (time) => (time / STEP) * TICKS,
      tickToAudioTime: (tick, epoch) => ((tick + epoch * 16 * TICKS) / TICKS) * STEP
    };
    written = [];
    const write = (values, time) => written.push({ values, time });
    stage = { prepare: vi.fn(), begin: write, write, rest: vi.fn() };
    bell = { automation: stage, triggerNote: vi.fn(), releaseNote: vi.fn() };
    const engine = { audioContext: clock, transport, instruments: new Map([['bell', bell]]) };
    service = new SchedulerService(engine);
    state = {
      activePatternId: 'p',
      patterns: { p: { id: 'p', length: 16, data: { bell: [{ id: 'a', time: 0, pitch: 60, velocity: 100, length: 2 }] } } },
      arrangementClips: [], arrangementTracks: []
    };
    scheduler = new ContinuousScheduler(transport, { get activePatternId() { return state.activePatternId; }, get patterns() { return state.patterns; } }, clock, engine, service);
    scheduler._getArrangementState = () => state;
  });
  afterEach(() => { scheduler.stop(); service.stop(); });

  it('moves the instrument along its lane', () => {
    getAutomationManager().setLanes('p', 'bell', [lane(7, [0, 0], [16, 127])]);
    begin();
    run(1.5);
    expect(gainAt(1)).toBeCloseTo(0.5, 1);
  });

  it('follows the lane of the clip in the song', () => {
    getAutomationManager().setLanes('p', 'bell', [lane(7, [0, 0], [8, 127])]);
    state.arrangementTracks = [{ id: 't' }];
    state.arrangementClips = [{ id: 'c', trackId: 't', type: 'pattern', patternId: 'p', startTime: 1, duration: 4 }];
    scheduler.playbackService = { playbackMode: 'song' };
    begin();
    run(1.5);
    expect(gainAt(1)).toBeCloseTo(0.5, 1); // step 8 of the song, step 4 of the pattern
  });

  it('starts from the new place after a jump and lets go at the end', () => {
    getAutomationManager().setLanes('p', 'bell', [lane(7, [0, 0], [16, 127])]);
    begin();
    run(0.2);
    transport.getExactCurrentTick = (time) => 12 * TICKS + ((time - 0.2) / STEP) * TICKS;
    scheduler.handleSeek(12);
    expect(gainAt(0.2)).toBeCloseTo(0.75, 1);
    scheduler.stop();
    expect(stage.rest).toHaveBeenCalledTimes(1);
  });

  it('gives a note its own settings', () => {
    Object.assign(state.patterns.p.data.bell[0], { pan: 0.8, releaseVelocity: 20, slideEnabled: true, slideTargetPitch: 67, slideDuration: 2 });
    getAutomationManager().setLanes('p', 'bell', [lane('aftertouch', [0, 90])]);
    begin();
    run(0.8);
    expect(bell.triggerNote.mock.calls[0][4]).toEqual({ pan: 0.8, aftertouch: 90, slide: { cents: 700, after: 0.25, duration: 0.25 } });
    const [pitch, time, velocity] = bell.releaseNote.mock.calls[0];
    expect([pitch, velocity]).toEqual([60, 20]);
    expect(time).toBeCloseTo(0.5);
  });

  it('plays the settings of a note in the song too', () => {
    state.patterns.p.data.bell[0].pan = -0.5;
    state.arrangementClips = [{ id: 'c', type: 'pattern', patternId: 'p', startTime: 0, duration: 4 }];
    scheduler.playbackService = { playbackMode: 'song' };
    begin();
    run(0.2);
    expect(bell.triggerNote.mock.calls[0][4]).toEqual({ pan: -0.5 });
  });
});
