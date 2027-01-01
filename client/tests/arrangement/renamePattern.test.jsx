import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PatternBrowser } from '@/features/arrangement_v2/components/PatternBrowser';
import commandManager from '@/lib/commands/CommandManager';
import { RenamePatternCommand } from '@/lib/commands/RenamePatternCommand';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useLocaleStore } from '@/store/useLocaleStore';

const song = () => useArrangementStore.getState();
const clip = (id, patternId, name) => ({ id, type: 'pattern', patternId, trackId: 't', name, startTime: 0, duration: 4 });
const names = () => [song().patterns.p.name, song().arrangementClips.map((c) => c.name).join()];
const OLD = ['Hook', 'Hook,Mine,Hook'], NEW = ['Chorus', 'Chorus,Mine,Hook'];
let before;
beforeEach(() => {
  before = song();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  useLocaleStore.setState({ locale: 'en' });
  const pattern = (id, name) => ({ id, name, data: {}, settings: { length: 16 } });
  useArrangementStore.setState({
    patterns: { p: pattern('p', 'Hook'), q: pattern('q', 'Verse') }, patternOrder: ['p', 'q'], activePatternId: 'p',
    arrangementClips: [clip('a', 'p', 'Hook'), clip('b', 'p', 'Mine'), clip('c', 'q', 'Hook')], history: { ...song().history, past: [], future: [] },
  });
  commandManager.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); commandManager.clear(); useArrangementStore.setState(before); });

it('a pattern renamed in the rack takes its clips along, but not one with a name of its own', () => {
  commandManager.execute(new RenamePatternCommand('p', 'Chorus'));
  expect([names(), song().history.past.length]).toEqual([NEW, 0]);
  commandManager.undo(); expect(names()).toEqual(OLD);
  commandManager.redo(); expect(names()).toEqual(NEW);
});

it('in the list of the arrangement it is a step there', () => {
  const notes = song().patterns.q;
  song().renamePattern('p', 'Chorus', { step: true });
  song().renamePattern('p', 'Chorus', { step: true }); // the same once more is none
  song().renamePattern('gone', 'X', { step: true });
  expect([names(), song().history.past.length]).toEqual([NEW, 1]);
  song().undo(); expect(names()).toEqual(OLD);
  song().redo(); expect(names()).toEqual(NEW);
  expect(song().patterns.q).toBe(notes);
});

it('is written where it stands, from the menu of the pattern', () => {
  const insert = vi.fn();
  const { container } = render(<PatternBrowser onQuickInsertPattern={insert} />);
  const item = screen.getByText('Hook').closest('.pattern-browser-item');
  fireEvent.contextMenu(item);
  fireEvent.click(screen.getByText('Rename'));
  const field = container.querySelector('.pattern-name-input');
  expect([field.value, item.draggable]).toEqual(['Hook', false]);
  fireEvent.doubleClick(field);
  expect(insert).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: 'Chorus' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect([names(), container.querySelector('.pattern-name-input')]).toEqual([NEW, null]);
});
