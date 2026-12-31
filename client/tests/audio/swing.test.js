import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { heardPattern, heardPatterns, ownSwing, savedOwnSwing, savedSwing, swung, unswung } from '@/lib/audio/swing';
import { joinRow } from '@/lib/utils/joinClips';
import { noteStarts, noteSteps } from '@/lib/utils/clipNotes';
import { patternSteps } from '@/lib/automation/automationValues';
import { ContinuousScheduler } from '@/lib/core/scheduling/ContinuousScheduler';
import { SchedulerService } from '@/lib/core/services/SchedulerService';

const TRIPLET = 1 / 3;
const hat = [0, 1, 2, 3].map((time) => ({ id: `h${time}`, time, pitch: 60, length: 1, velocity: 100 }));
const pattern = (swing, data = { hat }) => ({ id: 'p', settings: { length: 16, ...(swing && { swing }) }, data });
const times = (p, id = 'hat') => p.data[id].map((n) => +n.time.toFixed(4));

describe('the rule', () => {
  it('keeps the beat, delays what is between and keeps the order', () => {
    expect([0, 1, 2, 3, 4].map((t) => +swung(t, TRIPLET).toFixed(3))).toEqual([0, 1.333, 2, 3.333, 4]);
    expect([0, 1, 2, 3, 4].map((t) => +swung(t, 0.5, 2).toFixed(3))).toEqual([0, 1.5, 3, 3.5, 4]);
    for (const amount of [0.05, 0.2, TRIPLET, 0.5]) for (const grid of [1, 2]) {
      let last = -Infinity;
      for (let t = 0; t < 16; t += 0.05) {
        const to = swung(t, amount, grid);
        expect(to).toBeGreaterThan(last);
        expect(to - t).toBeGreaterThanOrEqual(-1e-9);
        expect(to - t).toBeLessThanOrEqual(amount * grid + 1e-9);
        expect(unswung(to, amount, grid)).toBeCloseTo(t, 9);
        last = to;
      }
    }
  });
  it('is the same object without swing, and while nothing changes', () => {
    const straight = pattern(), swinging = pattern({ amount: 0.2, grid: 1 });
    expect(heardPattern(straight, [])).toBe(straight);
    expect(heardPattern(pattern({ amount: 0, grid: 2 }), [{ id: 'hat' }]).swung).toBeUndefined();
    const heard = heardPattern(swinging, []);
    expect(heardPattern(swinging, [{ id: 'hat', gain: 2 }])).toBe(heard);
    expect(heardPattern(heard, [])).toBe(heard);
    expect(heard.data.hat[0]).toMatchObject({ time: 0, length: 1.2 });
    expect(heard.data.hat[1]).toMatchObject({ time: 1.2, written: 1, length: 0.8 });
    const all = { p: swinging };
    expect(heardPatterns({ ...all }, [])).toBe(heardPatterns({ ...all }, []));
  });
  it('lets legato lines meet as they did', () => {
    const { data } = heardPattern(pattern({ amount: 0.36, grid: 1 }), []);
    data.hat.slice(0, -1).forEach((n, i) => expect(n.time + n.length).toBeCloseTo(data.hat[i + 1].time, 9));
  });
  it('gives a channel or a pad its own amount', () => {
    const swinging = pattern({ amount: 0.2, grid: 1 });
    expect(times(heardPattern(swinging, [{ id: 'hat', swing: 0 }]))).toEqual([0, 1, 2, 3]);
    expect(times(heardPattern(pattern(), [{ id: 'hat', swing: 0.5 }]))).toEqual([0, 1.5, 2, 3.5]);
    const kit = { id: 'kit', pads: [{ note: 36 }, { note: 42 }, { note: 43, keys: { from: 50, to: 60, root: 55 } }], swing: { 42: 0.4, 43: 0 } };
    const data = { kit: [36, 42, 55, 'C2'].map((pitch, i) => ({ id: `${i}`, time: 1, pitch, length: 1 })) };
    expect(times(heardPattern(pattern({ amount: 0.2, grid: 1 }, data), { kit }), 'kit')).toEqual([1.2, 1.4, 1, 1.2]);
    expect(ownSwing(kit, 36)).toBeUndefined();
  });
  it('saves nothing for what is straight', () => {
    expect(savedSwing({ amount: 0, grid: 1 })).toBeUndefined();
    expect(savedSwing({ amount: 7, grid: 3 })).toEqual({ amount: 0.5, grid: 1 });
    expect(savedOwnSwing(0)).toBe(0);
    expect(savedOwnSwing({ 36: undefined, 42: NaN })).toBeUndefined();
  });
});

it('sounds the same after clips with different swing are joined', () => {
  const patterns = { a: { ...pattern({ amount: 0.3, grid: 1 }), id: 'a' }, b: { ...pattern({ amount: 0.5, grid: 2 }), id: 'b' }, c: { ...pattern(), id: 'c' } };
  const instruments = [{ id: 'hat' }];
  const row = [['a', 0, 0], ['b', 1, 0], ['c', 2.25, 0], ['a', 3.25, 1]].map(([patternId, startTime, patternOffset], i) => ({ id: i, type: 'pattern', patternId, startTime, duration: 1, patternOffset }));
  const played = (clips, all) => clips.flatMap((clip) => {
    const p = heardPattern(all[clip.patternId], instruments), span = clip.duration * 4;
    return p.data.hat.flatMap((n) => [...noteStarts(n.time, patternSteps(p), clip.patternOffset, span)].map((at) => [clip.startTime * 4 + at, Math.min(noteSteps(n), Math.max(0.1, span - at))]));
  }).sort((x, y) => x[0] - y[0]);
  let n = 0;
  const { clip, data, swing } = joinRow(row, patterns, () => `n${n++}`, instruments);
  expect(swing).toEqual({ amount: 0.3, grid: 1 });
  const after = played([{ ...clip, patternId: 'j' }], { j: { id: 'j', settings: { length: 32, swing }, data } });
  const before = played(row, patterns);
  expect(after).toHaveLength(before.length);
  after.forEach((x, i) => x.forEach((v, k) => expect(v).toBeCloseTo(before[i][k], 6)));
  expect(data.hat.some((x) => 'written' in x)).toBe(false);
});

describe('while it plays', () => {
  const TICKS = 24, STEP = 0.125;
  let clock, scheduler, service, state, heard, instruments, stores;
  const run = (seconds, each) => {
    for (const end = clock.currentTime + seconds; clock.currentTime < end - 1e-9; clock.currentTime += 0.025) { each?.(clock.currentTime); scheduler.tick(); service._tick(); }
  };
  beforeEach(() => {
    stores = window.__stores;
    clock = { currentTime: 0 }; heard = []; instruments = [{ id: 'hat' }];
    window.__stores = { ...stores, useInstrumentsStore: { getState: () => ({ instruments }) } };
    const transport = { isPlaying: true, loop: true, loopStartTick: 0, loopEndTick: 16 * TICKS, loopEpoch: 0, ticksPerStep: TICKS, ppq: 96, bpm: 120, currentTick: 0, _playbackStartTick: 0,
      getExactCurrentTick: (time) => (time / STEP) * TICKS, tickToAudioTime: (tick, epoch) => ((tick + epoch * 16 * TICKS) / TICKS) * STEP };
    const player = { triggerNote: (_p, _v, time) => heard.push(time / STEP), releaseNote() {} };
    const engine = { audioContext: clock, transport, instruments: new Map([['hat', player]]) };
    service = new SchedulerService(engine);
    state = { activePatternId: 'p', patterns: { p: pattern(null, { hat: Array.from({ length: 16 }, (_, time) => ({ id: `h${time}`, time, pitch: 60, length: 0.5, velocity: 100 })) }) },
      arrangementTracks: [{ id: 't' }], arrangementClips: [{ id: 'c', type: 'pattern', trackId: 't', patternId: 'p', startTime: 0, duration: 4 }] };
    scheduler = new ContinuousScheduler(transport, { get activePatternId() { return state.activePatternId; }, get patterns() { return state.patterns; } }, clock, engine, service);
    scheduler._getArrangementState = () => state;
    scheduler._startTicker = () => {};
  });
  afterEach(() => { scheduler.stop(); service.stop(); window.__stores = stores; });
  const turn = (amount) => { state = { ...state, patterns: { p: { ...state.patterns.p, settings: { length: 16, swing: { amount, grid: 1 } } } } }; };

  for (const mode of ['pattern', 'song']) {
    it(`plays where the rule says (${mode})`, () => {
      scheduler.playbackService = { playbackMode: mode };
      turn(TRIPLET);
      scheduler.start(); run(2);
      expect(heard.slice(0, 16).map((x) => +x.toFixed(3))).toEqual(Array.from({ length: 16 }, (_, t) => +swung(t, TRIPLET).toFixed(3)));
    });
    it(`plays every hit once while the swing is turned back and forth (${mode})`, () => {
      scheduler.playbackService = { playbackMode: mode };
      scheduler.start();
      let i = 0;
      run(1.99, () => { i += 1; if (i % 3 === 0) turn(0.25 + 0.25 * Math.sin(i)); if (i % 7 === 0) instruments = [{ id: 'hat', ...(i % 2 && { swing: (i % 5) / 10 }) }]; });
      const hits = heard.filter((x) => x < 15.6).sort((a, b) => a - b);
      expect(hits.map((x) => Math.floor(x + 1e-6))).toEqual(Array.from({ length: hits.length }, (_, k) => k));
      expect(hits.length).toBeGreaterThanOrEqual(15);
    });
  }
});
