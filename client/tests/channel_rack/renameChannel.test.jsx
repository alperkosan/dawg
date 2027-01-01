import React, { useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InstrumentRow from '@/features/channel_rack/InstrumentRow';
import commandManager from '@/lib/commands/CommandManager';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

const track = (id, type = 'track') => ({ id, name: id, type, volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [] });
const names = () => [useInstrumentsStore.getState().instruments.map((i) => i.name).join(), useMixerStore.getState().mixerTracks.map((t) => t.name).join()];
let before, rename, opened;
const Rows = () => {
  const [renaming, setRenaming] = useState(null);
  rename = setRenaming;
  return useInstrumentsStore((s) => s.instruments).map((i) => <InstrumentRow key={i.id} instrument={i} isRenaming={renaming === i.id} onRename={setRenaming} onEditClick={opened} />);
};
beforeEach(() => {
  before = [useInstrumentsStore.getState(), useMixerStore.getState()];
  opened = vi.fn();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(null);
  useInstrumentsStore.setState({ instruments: [['a', 't1'], ['b', 'bus'], ['c', 'bus'], ['d', 'master'], ['e', 'group']].map(([id, mixerTrackId]) => ({ id, name: id, type: 'sample', mixerTrackId })) });
  useMixerStore.setState({ mixerTracks: [track('master', 'master'), { ...track('t1'), name: 'a' }, { ...track('bus'), name: 'b' }, track('group', 'bus')], mutedChannels: new Set(), soloedChannels: new Set() });
  commandManager.clear();
  render(<Rows />);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); commandManager.clear(); useInstrumentsStore.setState(before[0]); useMixerStore.setState(before[1]); });
const field = () => document.querySelector('.instrument-row__name-input');
const write = (id, text, end = (input) => fireEvent.keyDown(input, { key: 'Enter' })) => { act(() => rename(id)); const input = field(); fireEvent.change(input, { target: { value: text } }); end(input); };

it('writes the name in the row, with its own mixer channel, as one step', () => {
  act(() => rename('a'));
  expect([field().value, field().selectionStart, field().selectionEnd, document.activeElement === field()]).toEqual(['a', 0, 1, true]);
  write('a', '  Punch ');
  expect([names(), field()]).toEqual([['Punch,b,c,d,e', 'master,Punch,b,group'], null]);
  expect(commandManager.history).toHaveLength(1);
  act(() => commandManager.undo()); expect(names()).toEqual(['a,b,c,d,e', 'master,a,b,group']);
  act(() => commandManager.redo()); expect(names()).toEqual(['Punch,b,c,d,e', 'master,Punch,b,group']);
});

it('leaves the name of the master, of a bus and of a channel that others share', () => {
  for (const id of 'bde') write(id, id.toUpperCase());
  expect(names()).toEqual(['a,B,c,D,E', 'master,a,b,group']);
});

it('leaves a name the mixer channel was given in the mixer', () => {
  act(() => useMixerStore.getState().setTrackName('t1', 'My drums'));
  write('a', 'Punch');
  expect(names()).toEqual(['Punch,b,c,d,e', 'master,My drums,b,group']);
});

it('a click elsewhere keeps what was written; Escape, nothing and the same name change nothing', () => {
  write('a', 'Snap', (input) => fireEvent.blur(input));
  expect(names()[0]).toBe('Snap,b,c,d,e');
  write('a', 'Other', (input) => { fireEvent.keyDown(input, { key: 'Escape' }); });
  write('a', '   '); write('a', 'Snap');
  expect([names()[0], commandManager.history.length, field()]).toEqual(['Snap,b,c,d,e', 1, null]);
});

it('a click into the field does not open the instrument', () => {
  act(() => rename('a'));
  fireEvent.click(field());
  expect(opened).not.toHaveBeenCalled();
  fireEvent.keyDown(field(), { key: 'Escape' });
  fireEvent.click(document.querySelector('.instrument-row__plate'));
  expect(opened).toHaveBeenCalledTimes(1);
});
