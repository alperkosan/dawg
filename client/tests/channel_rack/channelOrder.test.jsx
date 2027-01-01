import React, { useRef } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRowWheel } from '@/features/channel_rack/hooks/useRowWheel';
import commandManager from '@/lib/commands/CommandManager';
import { moveChannels } from '@/lib/commands/MoveChannelsCommand';
import { RemoveChannelCommand } from '@/lib/commands/RemoveChannelCommand';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { arranged, inRackOrder, stepped } from '@/lib/utils/channelOrder';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';

const rack = () => useInstrumentsStore.getState();
const row = () => inRackOrder(rack().instruments, rack().channelOrder).map((i) => i.id).join('');
let before, now;
beforeEach(() => {
  before = rack(); now = 1_000_000;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(null);
  useInstrumentsStore.setState({ instruments: [...'abcde'].map((id) => ({ id, name: id, type: 'sample', mixerTrackId: 'master' })), channelOrder: [...'abcde'], selectedChannels: [] });
  commandManager.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); commandManager.clear(); useInstrumentsStore.setState(before); });

describe('the order of the channels', () => {
  it('moves one or several by a place, and those at the end wait for the others', () => {
    const go = (ids, by) => stepped([...'abcde'], [...ids], by).join('');
    expect([go('c', -1), go('c', 1), go('a', -1), go('e', 1)]).toEqual(['acbde', 'abdce', 'abcde', 'abcde']);
    expect([go('bd', -1), go('bc', 1), go('ab', -1), go('ac', -1)]).toEqual(['badce', 'adbce', 'abcde', 'acbde']);
  });

  it('keeps channels that came since and does not bring back those that went', () => {
    expect(arranged([...'abxc'], [...'cdba']).join('')).toBe('cbxa');
    expect(inRackOrder([{ id: 'a' }, { id: 'n' }, { id: 'b' }], ['b', 'a', 'gone']).map((i) => i.id).join('')).toBe('ban');
  });

  it('one turn of the wheel is one step back, a later one another', () => {
    moveChannels(['d'], -1); now += 100; moveChannels(['d'], -1); now += 100; moveChannels(['d'], 1);
    expect([row(), commandManager.history.length]).toEqual(['abdce', 1]);
    now += 2000; moveChannels(['d'], -1);
    expect([row(), commandManager.history.length]).toEqual(['adbce', 2]);
    commandManager.undo(); expect(row()).toBe('abdce');
    commandManager.undo(); expect(row()).toBe('abcde');
    commandManager.redo(); commandManager.redo(); expect(row()).toBe('adbce');
    expect(moveChannels(['a'], -1)).toBe(false);
    expect(commandManager.history).toHaveLength(2);
  });

  it('goes together with a channel deleted after it', () => {
    moveChannels(['e'], -1);
    commandManager.execute(new RemoveChannelCommand('d'));
    expect(row()).toBe('abce');
    commandManager.undo(); expect(row()).toBe('abced');
    commandManager.undo(); expect(row()).toBe('abcde');
  });

  it('is saved with the project, counts as a change, and is there when it is opened', () => {
    const was = projectFingerprint();
    moveChannels(['e'], -1);
    expect(projectFingerprint()).not.toBe(was);
    const saved = JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState())).instruments;
    expect(saved.map((i) => i.id).join('')).toBe('abced');
    commandManager.undo();
    expect(projectFingerprint()).toBe(was);
    useInstrumentsStore.setState({ instruments: [], channelOrder: [] });
    ProjectSerializer.deserializeInstruments(saved);
    expect(rack().channelOrder.join('')).toBe('abced');
  });
});

describe('Shift + wheel over a name', () => {
  let move, turn, time;
  const List = ({ active = true }) => {
    const ref = useRef(null);
    useRowWheel(ref, move, active);
    return <div ref={ref}>{[...'ab'].map((id) => <div key={id} data-instrument-id={id}><div className="instrument-row__plate">{id}</div><i>{id} knob</i></div>)}</div>;
  };
  beforeEach(() => {
    move = vi.fn(); time = 5000; vi.spyOn(performance, 'now').mockImplementation(() => time);
    const { getByText } = render(<List />);
    turn = (text, more = {}) => fireEvent.wheel(getByText(text), { deltaY: 100, shiftKey: true, clientX: 50, clientY: 50, ...more });
  });

  it('holds the channel it began on, until the wheel rests or the pointer goes on', () => {
    expect(turn('a')).toBe(false); // the list does not scroll
    time += 200; turn('b'); // it moved down, now the other one is under the pointer
    time += 200; turn('b', { deltaY: -100 });
    expect(move.mock.calls).toEqual([['a', 1], ['a', 1], ['a', -1]]);
    time += 200; turn('b', { clientY: 90 });
    time += 2000; turn('a', { clientY: 90 });
    expect(move.mock.calls.slice(3)).toEqual([['b', 1], ['a', 1]]);
  });

  it('leaves the wheel alone without Shift, with Ctrl and beside the name; a trackpad needs some way', () => {
    for (const [on, more] of [['a', { shiftKey: false }], ['a', { ctrlKey: true }], ['a knob', {}]]) expect(turn(on, more)).toBe(true);
    for (let i = 0; i < 9; i++) { time += 10; turn('a', { deltaY: 0, deltaX: 10 }); }
    expect(move.mock.calls).toEqual([['a', 1], ['a', 1]]);
  });
});
