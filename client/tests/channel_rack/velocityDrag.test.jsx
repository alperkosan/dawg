import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UnifiedGridCanvas from '@/features/channel_rack/UnifiedGridCanvas';
import commandManager from '@/lib/commands/CommandManager';
import { AddNoteCommand } from '@/lib/commands/AddNoteCommand';
import { DeleteNoteCommand } from '@/lib/commands/DeleteNoteCommand';
import { FillPatternCommand } from '@/lib/commands/FillPatternCommand';
import { velocityAt } from '@/features/piano_roll_v7/utils/velocityStems';
import { clampVelocity, velocityOf } from '@/lib/utils/velocity';
import { SetVelocityCommand } from '@/lib/commands/SetVelocityCommand';
import EventBus from '@/lib/core/EventBus.js';
import { ROW_HEIGHT, STEP_WIDTH } from '@/lib/rendering/channelRackMetrics';
import { useArrangementStore } from '@/store/useArrangementStore';

const note = (id, time, velocity, more = {}) => ({ id, time, pitch: 'C4', length: 1, ...(velocity !== undefined && { velocity }), ...more });
const song = () => useArrangementStore.getState();
let before;
beforeEach(() => {
  before = song();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  useArrangementStore.setState({ patterns: { p: { id: 'p', name: 'p', data: { hat: [note('a', 0, 80), note('b', 4, 0.5), note('c', 8)] }, settings: { length: 16 } } }, patternOrder: ['p'], activePatternId: 'p', arrangementClips: [] });
  commandManager.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); commandManager.clear(); useArrangementStore.setState(before); });

describe('the velocity of a hit', () => {
  const loud = () => song().patterns.p.data.hat.map((n) => n.velocity);

  it('can be tried before it is a step, and goes back to what was written, in the form it was', () => {
    const whole = structuredClone(song().patterns.p.data), heard = vi.fn();
    EventBus.on('NOTE_MODIFIED', heard);
    const command = new SetVelocityCommand('p', 'hat', song().patterns.p.data.hat.slice(1));
    command.hear(90); command.hear(40);
    expect(loud()).toEqual([80, 40, 40]);
    expect(heard).toHaveBeenCalledTimes(4);
    EventBus.off('NOTE_MODIFIED', heard);
    expect(commandManager.history).toHaveLength(0);
    commandManager.execute(command); commandManager.undo();
    expect(song().patterns.p.data).toEqual(whole);
    expect('velocity' in song().patterns.p.data.hat[2]).toBe(false);
    commandManager.redo();
    expect(loud()).toEqual([80, 40, 40]);
  });

  it('each hit can get one of its own; those the hand did not pass stay, and so does what they were given since', () => {
    const command = new SetVelocityCommand('p', 'hat', song().patterns.p.data.hat);
    command.hear(new Map([['a', 80]]));
    expect(command.changes).toBe(false);
    command.hear(new Map([['a', 30], ['c', 60]]));
    expect([loud(), command.changes]).toEqual([[30, 0.5, 60], true]);
    commandManager.execute(command);
    song().updatePatternNotes('p', 'hat', song().patterns.p.data.hat.map((n) => (n.id === 'b' ? { ...n, velocity: 11 } : n)));
    commandManager.undo();
    expect(loud()).toEqual([80, 11, undefined]);
    commandManager.redo();
    expect(loud()).toEqual([30, 11, 60]);
  });

  it('leaves hits alone that were written since, and a pattern that is gone', () => {
    commandManager.execute(Object.assign(new SetVelocityCommand('p', 'hat', [song().patterns.p.data.hat[0]]), { velocity: 20 }));
    song().updatePatternNotes('p', 'hat', [...song().patterns.p.data.hat, note('d', 12, 66)]);
    commandManager.undo();
    expect(loud()).toEqual([80, 0.5, undefined, 66]);
    commandManager.redo();
    useArrangementStore.setState({ patterns: {} });
    expect(() => commandManager.undo()).not.toThrow();
  });
});

describe('steps done once more', () => {
  const hat = () => song().patterns.p.data.hat.map(({ time, velocity }) => [time, velocity]);
  const twice = (...commands) => { commands.forEach((make) => commandManager.execute(make())); const done = hat(); commands.forEach(() => commandManager.undo()); return done; };
  const again = (n) => { for (let i = 0; i < n; i++) commandManager.redo(); return hat(); };
  const last = () => song().patterns.p.data.hat.at(-1);

  it('a new hit keeps the velocity it was given, and one that was deleted is gone again', () => {
    const before = hat();
    const done = twice(() => new AddNoteCommand('hat', 12), () => Object.assign(new SetVelocityCommand('p', 'hat', [last()]), { velocity: 30 }));
    expect(done.at(-1)).toEqual([12, 30]);
    expect(hat()).toEqual(before);
    expect(again(2)).toEqual(done);
    commandManager.undo(); commandManager.undo(); commandManager.clear();
    expect(twice(() => new AddNoteCommand('hat', 12), () => new DeleteNoteCommand('hat', last()))).toEqual(before);
    expect(again(2)).toEqual(before);
  });

  it('also after the pattern was filled, and in the pattern where it was done', () => {
    const before = hat(), done = twice(() => new FillPatternCommand('hat', 2), () => new DeleteNoteCommand('hat', last()));
    useArrangementStore.setState({ patterns: { ...song().patterns, q: { id: 'q', name: 'q', data: {}, settings: { length: 16 } } }, activePatternId: 'q' });
    expect(hat()).toEqual(before);
    expect(again(2)).toEqual(done);
    expect(song().patterns.q.data).toEqual({});
  });
});

it('a new hit is as loud as the one put down last, wherever that one is', () => {
  const put = (step) => { commandManager.execute(new AddNoteCommand('hat', step)); return song().patterns.p.data.hat.at(-1); };
  commandManager.execute(Object.assign(new SetVelocityCommand('p', 'hat', [put(12)]), { velocity: 30 }));
  expect(put(2).velocity).toBe(30); // the first of the row has 80
  commandManager.execute(Object.assign(new SetVelocityCommand('p', 'hat', [song().patterns.p.data.hat.at(-1)]), { velocity: 110 }));
  expect(put(14).velocity).toBe(110);
  commandManager.execute(new AddNoteCommand('empty', 0));
  expect(song().patterns.p.data.empty[0]).toMatchObject({ velocity: 100, pitch: 'C4' });
});

it('no way of writing a velocity ends at 1, which would be the loudest', () => {
  expect([-5, 0, 1, 1.4, 2, 64.6, 300].map(clampVelocity)).toEqual([2, 2, 2, 2, 2, 65, 127]);
  expect([{ velocity: 0.5 }, { velocity: 1 }, { velocity: 2 }, {}, undefined].map(velocityOf)).toEqual([63.5, 127, 2, 100, 100]);
  expect(velocityAt(1000, 100)).toBe(2);
});

describe('Alt + drag in the rack', () => {
  const setStep = vi.fn(), openRoll = vi.fn();
  let hit, take, area;
  const at = (step, y = 20, more = {}) => ({ button: 0, buttons: 1, clientX: (step + 0.5) * STEP_WIDTH, clientY: y, ...more });
  beforeEach(() => {
    setStep.mockClear(); openRoll.mockClear();
    hit = { from: 80, hear: vi.fn(), done: vi.fn(), cancel: vi.fn() };
    take = vi.fn((id, step) => (step === 0 || step === 8 ? hit : null));
    const instruments = [{ id: 'hat', type: 'sample' }, { id: 'lead', type: 'sample' }];
    area = render(<UnifiedGridCanvas instruments={instruments} notesData={{ hat: [note('a', 0, 80), note('c', 8)], lead: [note('x', 0, 80, { pitch: 'E5' })] }} totalSteps={16} patternLength={16}
      onSetStepNote={setStep} onGripHit={take} onInstrumentClick={openRoll} scrollXRef={{ current: 0 }} scrollYRef={{ current: 0 }} />).container.firstChild;
  });
  const heard = () => Object.fromEntries(hit.hear.mock.calls.at(-1)[0]);
  const shown = () => screen.queryByRole('status')?.textContent;

  it('follows the hand, one for every pixel, and writes nothing else', () => {
    fireEvent.mouseDown(area, at(0, 20, { altKey: true }));
    expect(shown()).toBe('Velocity80');
    fireEvent.mouseMove(window, at(0, 5)); // up is louder
    expect([heard(), shown()]).toEqual([{ 0: 95 }, 'Velocity95']);
    fireEvent.mouseMove(window, at(1.2, 70)); // a hand going down drifts: still this hit alone
    expect(heard()).toEqual({ 0: 30 });
    fireEvent.mouseMove(window, at(0, -400)); expect(heard()).toEqual({ 0: 127 });
    fireEvent.mouseMove(window, at(0, 900)); expect(heard()).toEqual({ 0: 2 });
    fireEvent.mouseUp(window);
    expect([hit.done.mock.calls.length, hit.cancel.mock.calls.length, shown()]).toEqual([1, 0, undefined]);
    fireEvent.mouseMove(window, at(0, 30));
    expect(hit.hear).toHaveBeenCalledTimes(4);
    expect(setStep).not.toHaveBeenCalled();
  });

  it('sideways every step on the way gets what the hand had there, also on a quick stroke and on the way back', () => {
    fireEvent.mouseDown(area, at(0, 20, { altKey: true }));
    fireEvent.mouseMove(window, at(4, 60)); // one report for four steps: a straight line down
    expect(heard()).toEqual({ 0: 78, 1: 68, 2: 58, 3: 48, 4: 40 });
    expect(shown()).toBe('Velocity40');
    expect(screen.getByRole('status').style.left).toBe(`${4.5 * STEP_WIDTH}px`);
    fireEvent.mouseMove(window, at(2, 60));
    expect(heard()).toEqual({ 0: 78, 1: 68, 2: 40, 3: 40, 4: 40 });
    fireEvent.mouseMove(window, at(-9, 60)); fireEvent.mouseMove(window, at(99, 60)); // off the grid on either side
    expect(Object.keys(heard())).toHaveLength(16);
    fireEvent.mouseUp(window);
    expect([hit.done.mock.calls.length, setStep.mock.calls.length]).toEqual([1, 0]);
  });

  it('Escape puts it back', () => {
    fireEvent.mouseDown(area, at(0, 20, { altKey: true })); fireEvent.mouseMove(window, at(0, 5));
    fireEvent.keyDown(window, { key: 'Escape' }); fireEvent.mouseUp(window);
    expect([hit.cancel.mock.calls.length, hit.done.mock.calls.length, shown()]).toEqual([1, 0, undefined]);
  });

  it('lets go when the button came up outside the window, and when the rack closes', () => {
    fireEvent.mouseDown(area, at(0, 20, { altKey: true })); fireEvent.mouseMove(window, { ...at(0, 5), buttons: 0 });
    expect(hit.done).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(area, at(0, 20, { altKey: true })); act(() => cleanup());
    expect(hit.done).toHaveBeenCalledTimes(2);
  });

  it('on an empty step it does nothing, a row of melody still opens, and without Alt a hit is erased as before', () => {
    fireEvent.mouseDown(area, at(3, 20, { altKey: true })); fireEvent.mouseUp(window);
    expect([setStep.mock.calls.length, shown()]).toEqual([0, undefined]);
    fireEvent.mouseDown(area, at(0, ROW_HEIGHT + 20, { altKey: true })); fireEvent.mouseUp(window);
    expect(openRoll).toHaveBeenCalledWith('lead');
    fireEvent.mouseDown(area, at(0));
    expect(setStep.mock.calls).toEqual([['hat', 0, false]]);
  });
});
