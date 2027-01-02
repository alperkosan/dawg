import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ApiLogOverlay, { ApiLogBadge } from '@/components/debug/ApiLogOverlay';
import { clearApiTelemetry, finishApiRequest, startApiRequest } from '@/lib/diagnostics/apiTelemetry';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { useArrangementStore } from '@/store/useArrangementStore';
import { PatternService } from '@/lib/services/PatternService';
import Toolbar from '@/features/piano_roll_v7/components/Toolbar';
import { useNoteInteractionsV3 } from '@/features/piano_roll_v7/hooks/useNoteInteractionsV3';
import ArrangementPanelV2 from '@/features/arrangement_v2/ArrangementPanelV2';
import TopToolbar from '@/features/toolbars/TopToolbar';

const store = () => useArrangementStore.getState();
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useArrangementStore.setState(useArrangementStore.getInitialState(), true);
});

it('only offers the API badge on problems, with the shortcut always available', () => {
  clearApiTelemetry();
  const { container } = render(<ApiLogOverlay><header><ApiLogBadge /></header></ApiLogOverlay>);
  const toggle = () => fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: 'L' });
  expect(container.querySelector('.api-log-pill')).toBeNull();
  toggle();
  expect(container.querySelector('.api-log-panel')).toBeTruthy();
  toggle();
  act(() => finishApiRequest(startApiRequest('GET', '/test'), { status: 404 }));
  expect(container.querySelector('header .api-log-pill')).toBeTruthy();
  act(clearApiTelemetry);
  expect(container.querySelector('.api-log-pill')).toBeNull();
});

it('lets Escape close the note menu before the grid, and detects clicks elsewhere on the toolbar', () => {
  const { container } = render(<Toolbar />);
  const menu = () => container.querySelector('.prv7-transform-menu');
  const open = () => fireEvent.click(container.querySelector('.prv7-transform-btn'));
  open();
  expect(menu()).toBeTruthy();
  act(() => ShortcutManager.handleKeyDown(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(menu()).toBeNull();
  open();
  fireEvent.pointerDown(menu());
  expect(menu()).toBeTruthy();
  fireEvent.pointerDown(container.querySelector('.tb-group button'));
  expect(menu()).toBeNull();
});

it('uses the first free display number independently of stored names and IDs', () => {
  useArrangementStore.setState({ patterns: {}, patternOrder: [], nextPatternNumber: 12 });
  const create = store().createPattern;
  const original = create('pattern-1');
  create('Pattern 3');
  const created = create();
  const copy = store().duplicatePattern(original);
  expect(store().patterns[created].name).toBe('Pattern 2');
  expect(store().patterns[copy].name).toBe('pattern-1 Copy');
  expect(PatternService.importPattern({ data: {} }).name).toBe('Pattern 4');
  expect(PatternService.importPattern({ name: 'Bass', data: {} }).name).toBe('Bass');
  expect(PatternService.duplicatePattern(original).name).toBe('pattern-1 Copy');
  expect(PatternService.mergePatterns([original, copy]).name).toBe('Merged Pattern');
  expect(store().patterns[original].name).toBe('pattern-1');
});

it('makes a slide from two successive clicks and undoes only the slide', () => {
  const notes = [60, 62].map((pitch, i) => ({ id: String(i), pitch, startTime: i * 4, length: 4 }));
  useArrangementStore.setState({ activePatternId: 'p', patterns: { p: { id: 'p', data: { bass: notes } } } });
  const engine = { viewport: {}, dimensions: { stepWidth: 20, keyHeight: 20 } };
  const currentInstrument = { id: 'bass' };
  const { result } = renderHook(() => useNoteInteractionsV3({ engine, currentInstrument, activeTool: 'slide' }));
  const currentTarget = document.createElement('div');
  const press = (x, y) => act(() => result.current.handleMouseDown({ button: 0, clientX: x, clientY: y, currentTarget }));
  const source = () => store().patterns.p.data.bass[0];
  press(120, 1380);
  expect(source().slideEnabled).toBeFalsy();
  press(200, 1340);
  expect(source()).toMatchObject({ slideEnabled: true, slideTargetPitch: 62, slideDuration: 1 });
  act(() => { result.current.undo(); });
  expect(source().slideEnabled).toBeFalsy();
  expect(store().patterns.p.data.bass).toHaveLength(2);
});

it('has nothing selected of notes that undo took away, and leaves the others selected', () => {
  const note = (id) => ({ id, pitch: 60, startTime: Number(id) * 4, length: 4 });
  useArrangementStore.setState({ activePatternId: 'p', patterns: { p: { id: 'p', data: { bass: [note('0')] } } } });
  const engine = { viewport: {}, dimensions: { stepWidth: 20, keyHeight: 20 } }, currentInstrument = { id: 'bass' };
  const { result } = renderHook(() => useNoteInteractionsV3({ engine, currentInstrument, activeTool: 'select' }));
  const selected = () => [...result.current.selectedNoteIds];
  act(() => { result.current.addNotes([note('1'), note('2')]); result.current.selectNote(['0', '1', '2']); });
  expect(selected()).toEqual(['0', '1', '2']);
  act(() => { result.current.undo(); });
  expect(store().patterns.p.data.bass).toHaveLength(1);
  expect(selected()).toEqual(['0']);
});

it('releases mouse focus and reserves Space on a keyboard-focused transport button', () => {
  const { container } = render(<TopToolbar />);
  const button = container.querySelector('[data-transport] [aria-pressed]');
  button.focus();
  fireEvent.click(button, { detail: 1 });
  expect(button).not.toHaveFocus();
  button.focus();
  const global = vi.fn();
  ShortcutManager.registerContext('TEST_TRANSPORT', 1000, { onKeyDown: global });
  try {
    ShortcutManager.handleKeyDown({ target: button, key: ' ' });
    expect(global).not.toHaveBeenCalled();
    fireEvent.click(button, { detail: 0 });
    expect(button).toHaveFocus();
  } finally { ShortcutManager.unregisterContext('TEST_TRANSPORT'); }
});

it('cancels a draw outside the panel without leaving a stamp for the next mouseup', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
    const props = { canvas: this, measureText: () => ({ width: 10 }), getTransform: () => ({ a: 1 }) };
    return new Proxy(props, { get: (target, key) => target[key] ?? (() => {}) });
  });
  store().createPattern();
  const { container } = render(<ArrangementPanelV2 />);
  const panel = container.querySelector('.arr-v2-container');
  fireEvent.click(panel.querySelector('button[title*="2 / P"]'));
  const point = { clientX: 550, clientY: 120, button: 0 };
  fireEvent.mouseDown(panel, point);
  fireEvent.mouseMove(panel, { ...point, clientX: 870 });
  fireEvent.mouseLeave(panel);
  fireEvent.mouseUp(document.body);
  fireEvent.mouseUp(panel, point);
  expect(store().arrangementClips).toHaveLength(0);
  fireEvent.mouseDown(panel, point);
  fireEvent.mouseUp(panel, point);
  expect(store().arrangementClips).toHaveLength(1);
});
