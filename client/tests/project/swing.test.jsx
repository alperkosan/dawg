import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import '@/config/pluginConfig'; // first: the effects and the kit import each other
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DrumKit } from '@/features/instrument_editor/panel/DrumKit';
import { useInstrument } from '@/features/instrument_editor/panel/useInstrument';
import { PatternSwing } from '@/features/channel_rack/PatternSwing';
import UnifiedGridCanvas from '@/features/channel_rack/UnifiedGridCanvas';
import { STEP_WIDTH } from '@/lib/rendering/channelRackMetrics';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { listPresets } from '@/services/instrumentPresets';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocaleStore } from '@/store/useLocaleStore';

const song = () => useArrangementStore.getState();
const channel = () => useInstrumentsStore.getState().instruments[0];
const kit = listPresets('sample', true).factory;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  localStorage.clear();
  useLocaleStore.setState({ locale: 'en' });
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ audioContext: { currentTime: 0, sampleRate: 48000 }, instruments: new Map() });
  useInstrumentsStore.setState({ channelOrder: ['k'], instruments: [{ id: 'k', name: 'Kit', type: 'sample', mixerTrackId: 't', presetId: kit[0].id, ...kit[0].patch }] });
  useArrangementStore.setState({ patterns: { p: { id: 'p', name: 'p', data: {}, settings: { length: 16, quantization: '16n' } } }, patternOrder: ['p'], activePatternId: 'p' });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Window() {
  const p = useInstrument(channel(), { onShare: () => {} });
  return <><DrumKit p={p} onPlay={() => {}} onStop={() => {}} /><button onClick={p.undo}>back</button></>;
}

it('one pad gets its own swing, lets go of it again, and the rest follows the pattern', () => {
  vi.useFakeTimers();
  song().setPatternSwing('p', { amount: 0.2 });
  render(<Window />);
  const dial = () => screen.getByRole('slider', { name: 'Swing' });
  expect(dial().getAttribute('aria-valuetext')).toBe('60%');
  fireEvent.keyDown(dial(), { key: 'ArrowUp' });
  act(() => { vi.advanceTimersByTime(300); });
  const own = channel().swing;
  expect(Object.keys(own)).toEqual(['36']);
  expect(own[36]).toBeGreaterThan(0.2);
  act(() => song().setPatternSwing('p', { amount: 0.4 }));
  expect(channel().swing).toEqual(own);
  fireEvent.doubleClick(dial());
  act(() => { vi.advanceTimersByTime(300); });
  expect(channel().swing).toBeUndefined();
  expect(dial().getAttribute('aria-valuetext')).toBe('70%');
});

it('another kit keeps the swing, and swing does not make a preset look changed', () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useInstrument(channel(), { onShare: () => {} }));
  const before = result.current.edited;
  act(() => result.current.set('swing', { 36: 0.3 }));
  act(() => { vi.advanceTimersByTime(300); });
  expect(result.current.edited).toBe(before);
  act(() => result.current.loadPreset(kit[1]));
  act(() => { vi.advanceTimersByTime(300); });
  expect(channel().presetId).toBe(kit[1].id);
  expect(channel().swing).toEqual({ 36: 0.3 });
});

it('is saved with the project, comes back, and is not in the file of a project without it', () => {
  const plain = projectFingerprint();
  expect(plain).not.toContain('swing');
  song().setPatternSwing('p', { amount: 0.3, grid: 2 });
  useInstrumentsStore.getState().updateInstrument('k', { swing: { 38: 0 } }, false);
  expect(projectFingerprint()).not.toBe(plain);
  const patterns = JSON.parse(JSON.stringify(ProjectSerializer.serializePatterns(song())));
  const [saved] = JSON.parse(JSON.stringify(ProjectSerializer.serializeInstruments(useInstrumentsStore.getState())));
  useArrangementStore.setState({ patterns: {}, patternOrder: [], activePatternId: null });
  ProjectSerializer.deserializePatterns(patterns);
  expect(song().patterns.p.settings.swing).toEqual({ amount: 0.3, grid: 2 });
  useInstrumentsStore.setState({ instruments: [], channelOrder: [] });
  useInstrumentsStore.getState().handleAddNewInstrument(saved);
  expect(channel().swing).toEqual({ 38: 0 });
  const copy = song().duplicatePattern('p');
  expect(song().patterns[copy].settings.swing).toEqual({ amount: 0.3, grid: 2 });
  song().setPatternSwing('p', { amount: 0, grid: 1 });
  expect('swing' in song().patterns.p.settings).toBe(false);
});

it('the pattern menu sets it', () => {
  render(<PatternSwing patternId="p" />);
  const slider = screen.getByRole('slider');
  fireEvent.change(slider, { target: { value: '57' } });
  expect(song().patterns.p.settings.swing.amount).toBeCloseTo(0.14, 9);
  fireEvent.click(screen.getByRole('button', { name: '8ths' }));
  expect(song().patterns.p.settings.swing.grid).toBe(2);
  fireEvent.doubleClick(slider);
  expect(song().patterns.p.settings.swing).toEqual({ amount: 0, grid: 2 });
});

it('a hit in the rack is taken away where it is seen, and its neighbour stays', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  song().setPatternSwing('p', { amount: 0.4 });
  const set = vi.fn(), note = (time) => ({ id: `n${time}`, time, pitch: 60, length: 1 });
  const { container } = render(<UnifiedGridCanvas instruments={[{ id: 'h', type: 'sample' }]} notesData={{ h: [note(3), note(8)] }} totalSteps={16} patternLength={16} onSetStepNote={set} scrollXRef={{ current: 0 }} scrollYRef={{ current: 0 }} />);
  const area = container.firstChild, at = (step) => ({ button: 0, buttons: 1, clientX: step * STEP_WIDTH, clientY: 10 });
  fireEvent.mouseDown(area, at(4.2)); // the hit of step 3 reaches to 4.4
  fireEvent.mouseMove(area, at(4.25));
  expect(set.mock.calls).toEqual([['h', 3, false]]);
  fireEvent.mouseUp(window);
  fireEvent.mouseDown(area, at(4.6));
  expect(set.mock.calls.at(-1)).toEqual(['h', 4, true]);
});
