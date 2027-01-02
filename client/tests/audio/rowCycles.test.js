import { beforeEach, describe, expect, it } from 'vitest';
import { cycleOf, cycled, onePass, savedCycles, withCycle, withRepeats } from '@/lib/audio/rowCycles';
import { inParts } from '@/lib/audio/padRoutes';
import { heardPattern, swingWord } from '@/lib/audio/swing';
import { patternSteps } from '@/lib/automation/automationValues';
import { SetCycleCommand } from '@/lib/commands/SetCycleCommand';
import { ContinuousScheduler } from '@/lib/core/scheduling/ContinuousScheduler';
import { joinRow } from '@/lib/utils/joinClips';
import { useArrangementStore } from '@/store/useArrangementStore';

const hit = (time, pitch = 60) => ({ id: `${pitch}-${time}`, time, pitch, length: 1, velocity: 100 });
const pattern = (cycles, data = { kick: [hit(0), hit(8)], hat: [hit(0), hit(3), hit(9)] }, length = 16) => ({ id: 'p', data, settings: { length, ...(cycles && { cycles }) } });
const times = (notes) => notes.map(({ time }) => time).sort((a, b) => a - b);
const none = () => undefined;

describe('a row with a length of its own', () => {
  it('goes on over the beat until both begin together again', () => {
    const { data, settings, period } = cycled(pattern({ hat: 5 }), none);
    expect([settings.length, period]).toEqual([80, 16]);
    expect(times(data.hat)).toEqual(Array.from({ length: 16 }, (_, i) => [i * 5, i * 5 + 3]).flat());
    expect(times(data.kick)).toEqual([0, 8, 16, 24, 32, 40, 48, 56, 64, 72]);
  });

  it('leaves what is written after its end unheard, and the pattern as it is', () => {
    const own = pattern({ hat: 5 });
    expect(times(cycled(own, none).data.hat)).not.toContain(9);
    expect(own.data.hat).toHaveLength(3);
  });

  it('is the very same pattern without one, or with one as long as the pattern', () => {
    for (const cycles of [undefined, { hat: 16 }, { hat: 24 }, { other: 5 }]) { const own = pattern(cycles); expect(cycled(own, none)).toBe(own); }
  });

  it('does not grow without end', () => {
    const many = pattern({ a: 5, b: 7, c: 11, d: 13 }, { a: [hit(0)], b: [hit(0)], c: [hit(0)], d: [hit(0)] });
    expect(cycled(many, none).settings.length).toBe(1536);
    expect(cycled(pattern({ hat: 5 }, undefined, 2048), none).settings.length % 2048).toBe(0);
  });

  it('can be that of one pad of a kit, or of the others', () => {
    const pads = [{ note: 36 }, { note: 42 }], data = { kit: [hit(0, 36), hit(0, 42)] };
    const at = (cycles) => cycled(pattern(cycles, data), () => ({ pads })).data.kit;
    expect(times(at({ kit: { 42: 6 } }).filter(({ pitch }) => pitch === 42))).toEqual([0, 6, 12, 18, 24, 30, 36, 42]);
    expect(times(at({ kit: { 42: 6 } }).filter(({ pitch }) => pitch === 36))).toEqual([0, 16, 32]);
    expect([cycleOf(pattern({ kit: { '*': 8, 42: 6 } }), 'kit', 42), cycleOf(pattern({ kit: { '*': 8, 42: 6 } }), 'kit', 36), cycleOf(pattern({ kit: 8 }), 'kit~t2', 36)]).toEqual([6, 8, 8]);
  });

  it('is the same for a kit in parts', () => {
    const kit = { id: 'kit', mixerTrackId: 't1', pads: [{ note: 36 }, { note: 42, channel: 't2' }] }, own = pattern({ kit: { 42: 6 } }, { kit: [hit(0, 36), hit(1, 42)] });
    const whole = heardPattern(own, { kit }), { instruments, patterns } = inParts({ instruments: { kit }, patterns: { p: own } }, () => true), parts = heardPattern(patterns.p, instruments);
    expect(times(parts.data['kit~t2'])).toEqual(times(whole.data.kit.filter(({ pitch }) => pitch === 42)));
  });
});

describe('what is kept', () => {
  it('drops what is no length', () => {
    expect(savedCycles({ a: 5, b: 0, c: '7', d: { 36: 1, 42: 6 }, e: { 36: 1 } })).toEqual({ a: 5, d: { 42: 6 } });
    expect(savedCycles({ a: 1 })).toBe(undefined);
    expect(savedCycles(null)).toBe(undefined);
  });

  it('changes one row or pad at a time', () => {
    expect(withCycle({ a: 5 }, 'b', 7)).toEqual({ a: 5, b: 7 });
    expect(withCycle({ a: 5 }, 'a', null)).toBe(undefined);
    expect(withCycle({ kit: 8 }, 'kit', 6, 42)).toEqual({ kit: { '*': 8, 42: 6 } });
    expect(withCycle({ kit: { 42: 6 } }, 'kit', null, 42)).toBe(undefined);
  });
});

describe('as it is heard', () => {
  const instruments = [{ id: 'kick' }, { id: 'hat' }];

  it('swings a repeat by the place where it falls', () => {
    const own = { ...pattern({ hat: 5 }, { hat: [hit(0)] }), settings: { length: 16, cycles: { hat: 5 }, swing: { amount: 0.5, grid: 1 } } };
    expect(times(heardPattern(own, instruments).data.hat).slice(0, 4)).toEqual([0, 5.5, 10, 15.5]);
    expect(heardPattern(own, instruments).data.hat[1]).toMatchObject({ written: 0, repeat: 5 });
  });

  it('is one object until something changes, and the change is noticed', () => {
    const own = pattern({ hat: 5 });
    expect(heardPattern(own, instruments)).toBe(heardPattern(own, instruments));
    expect(patternSteps(heardPattern(own, instruments))).toBe(80);
    expect(swingWord([own], instruments)).not.toBe(swingWord([pattern({ hat: 7 })], instruments));
    expect(withRepeats(own, instruments)).toBe(withRepeats(own, instruments));
  });

  it('is one pass of the pattern in a file of it alone', () => {
    const { data, settings } = onePass(heardPattern(pattern({ hat: 5 }), instruments));
    expect([times(data.hat), times(data.kick), settings.length]).toEqual([[0, 3, 5, 8, 10, 13, 15], [0, 8], 16]);
  });

  it('is written out when clips are joined', () => {
    let n = 0;
    const row = [{ id: 'c', type: 'pattern', patternId: 'p', startTime: 0, duration: 4 }, { id: 'd', type: 'pattern', patternId: 'p', startTime: 4, duration: 4 }];
    const { data } = joinRow(row, { p: pattern({ hat: 5 }) }, () => `n${n++}`, instruments);
    expect(times(data.hat).slice(0, 4)).toEqual([0, 3, 5, 8]);
    expect(data.hat.some((note) => 'repeat' in note || 'written' in note)).toBe(false);
  });
});

describe('while the pattern plays', () => {
  const played = (transport, from, to) => {
    const scheduler = Object.create(ContinuousScheduler.prototype);
    Object.assign(scheduler, { transport: { ticksPerStep: 10, loop: true, loopStartTick: 0, loopEndTick: 160, ...transport }, stats: {}, _isVerbose: () => false, _continuousTickToAudioTime: (tick) => tick });
    const heard = heardPattern(pattern({ hat: 5 }, { kick: [hit(0)], hat: [hit(0)] }), [{ id: 'kick' }, { id: 'hat' }]);
    return scheduler._computeNotesInWindow(heard, from * 10, to * 10).filter(({ instrumentId }) => instrumentId === 'hat').map(({ tick }) => tick / 10).sort((a, b) => a - b);
  };

  it('goes on where the pattern begins again', () => {
    expect(played({}, 0, 32)).toEqual([0, 5, 10, 15, 20, 25, 30]);
    expect(played({}, 80, 96)).toEqual([80, 85, 90, 95]);
  });

  it('stays with a part that is looped by hand, and ends with the pattern without a loop', () => {
    expect(played({ loopEndTick: 80 }, 0, 16)).toEqual([0, 5, 8, 13]);
    expect(played({ loop: false }, 0, 48)).toEqual([0, 5, 10, 15]);
  });
});

describe('the step of undo', () => {
  beforeEach(() => useArrangementStore.setState({ patterns: { p: pattern({ kick: 12 }) }, activePatternId: 'p' }));
  const now = () => useArrangementStore.getState().patterns.p.settings.cycles;

  it('takes back its own rows only', () => {
    const command = new SetCycleCommand('p', ['hat'], 5);
    command.execute();
    expect(now()).toEqual({ kick: 12, hat: 5 });
    useArrangementStore.getState().setPatternCycles('p', { ...now(), kick: 7 });
    command.undo();
    expect(now()).toEqual({ kick: 7 });
    expect(new SetCycleCommand('p', ['kick'], 7).changes).toBe(false);
  });
});
