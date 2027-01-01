import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import commandManager from '@/lib/commands/CommandManager';
import { AddNoteCommand } from '@/lib/commands/AddNoteCommand';
import { ShiftStepsCommand } from '@/lib/commands/ShiftStepsCommand';
import { calculatePatternLoopLength } from '@/lib/utils/patternUtils';
import { useArrangementStore } from '@/store/useArrangementStore';

const song = () => useArrangementStore.getState(), pattern = () => song().patterns.p;
const hit = (id, time, more = {}) => ({ id, time, pitch: 'C4', velocity: 80, length: 16 - Math.floor(time), visualLength: 1, ...more });
const held = (id, time, length) => ({ id, time, startTime: time, pitch: 'E5', length, visualLength: length });
const shift = (by, ...ids) => commandManager.execute(new ShiftStepsCommand('p', ids, by));
const times = (id) => pattern().data[id].map(({ time }) => time), lengths = (id) => pattern().data[id].map((note) => note.visualLength);
const load = (data, length = 16) => useArrangementStore.setState({
  patterns: { p: { id: 'p', name: 'p', data, settings: { length } } }, patternOrder: ['p'], activePatternId: 'p',
  arrangementClips: [{ id: 'clip', type: 'pattern', patternId: 'p', trackId: 't', startTime: 0, duration: length }],
});
let before;
beforeEach(() => { before = song(); vi.spyOn(console, 'log').mockImplementation(() => {}); commandManager.clear(); });
afterEach(() => { commandManager.clear(); vi.restoreAllMocks(); useArrangementStore.setState(before); });

it('goes round the pattern, with the same notes; other channels stay and one undo is one shift', () => {
  load({ hat: [hit('a', 0), hit('b', 6), hit('c', 15)], kick: [hit('k', 0)] });
  const whole = pattern();
  shift(1, 'hat', 'empty');
  expect([times('hat'), times('kick')]).toEqual([[1, 7, 0], [0]]);
  expect(pattern().data.hat.map(({ id, velocity }) => [id, velocity])).toEqual([['a', 80], ['b', 80], ['c', 80]]);
  commandManager.undo();
  expect(pattern()).toBe(whole);
  shift(-1, 'hat', 'kick');
  expect([times('hat'), times('kick')]).toEqual([[15, 5, 14], [15]]);
  expect(calculatePatternLoopLength(pattern())).toBe(16);
});

it('the pattern keeps its length when the last bar runs empty, and so does its clip', () => {
  load({ hat: [hit('a', 4), hit('b', 16)] }, 32);
  shift(-1, 'hat');
  expect([times('hat'), calculatePatternLoopLength(pattern()), song().arrangementClips[0].duration]).toEqual([[3, 15], 32, 32]);
  shift(1, 'hat'); shift(1, 'hat');
  expect(times('hat')).toEqual([5, 17]);
  commandManager.undo(); commandManager.undo(); commandManager.undo();
  expect([times('hat'), pattern().settings]).toEqual([[4, 16], { length: 32 }]);
});

it('a held note is cut at the end instead of opening a bar, and is whole again when it comes back', () => {
  load({ lead: [held('a', 13, 3), held('b', 0, 2)] });
  shift(1, 'lead'); shift(1, 'lead');
  expect([times('lead'), lengths('lead'), calculatePatternLoopLength(pattern())]).toEqual([[15, 2], [1, 2], 16]);
  commandManager.undo();
  expect(lengths('lead')).toEqual([2, 2]);
  shift(-1, 'lead');
  expect([times('lead'), lengths('lead')]).toEqual([[13, 0], [3, 2]]);
  for (let i = 0; i < 16; i++) shift(1, 'lead');
  expect([times('lead'), lengths('lead')]).toEqual([[13, 0], [3, 2]]);
});

it('a late hit stays as late, one that came early does not fall off the front', () => {
  load({ hat: [hit('a', 2.3), hit('b', 0.9), hit('c', 15.3, { length: 2 })] });
  shift(-1, 'hat');
  expect(times('hat')).toEqual([1.3, 0, 14.3]);
  shift(1, 'hat'); shift(1, 'hat');
  expect(times('hat')).toEqual([3.3, 1.9, 0.3]);
  expect(calculatePatternLoopLength(pattern())).toBe(16);
});

it('a late hit put on the last step counts as that step and opens no bar', () => {
  load({ hat: [hit('a', 3.3), hit('b', 7.3), hit('c', 11.3)] });
  commandManager.execute(new AddNoteCommand('hat', 15));
  expect([times('hat').at(-1), calculatePatternLoopLength(pattern())]).toEqual([15.3, 16]);
  shift(1, 'hat');
  expect([times('hat').at(-1), calculatePatternLoopLength(pattern())]).toEqual([0.3, 16]);
  load({ hat: [hit('a', 0)] });
  commandManager.execute(new AddNoteCommand('hat', 15));
  expect(pattern().data.hat.at(-1)).toMatchObject({ time: 15, length: 1, visualLength: 1 });
});

it('a hit written since stays when the shift is taken back', () => {
  load({ hat: [hit('a', 0)] });
  const command = new ShiftStepsCommand('p', ['hat'], 1);
  command.execute();
  new AddNoteCommand('hat', 8).execute();
  command.undo();
  expect(times('hat').sort()).toEqual([0, 8]);
});
