import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import CrateUI from '@/components/plugins/crate/CrateUI';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { pluginRegistry } from '@/config/pluginConfig';
import { showHeard } from '@/lib/automation/heard';
import { DISCS, pick } from '@/lib/audio/effects/crate/discs';
import commandManager from '@/lib/commands/CommandManager';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { EffectService } from '@/lib/services/EffectService';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore as store } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

const views = [];
vi.mock('@/components/plugins/crate/View', () => ({ View: class { constructor() { views.push(this); this.follow = vi.fn(); this.wake = vi.fn(); this.dispose = vi.fn(); } set(state) { this.state = state; } } }));
vi.mock('@/lib/audio/effects/crate/listen', () => ({ hear: vi.fn(async () => null), plays: vi.fn(() => true) }));

const initial = store.getState(), definition = pluginRegistry.Vinyl, close = vi.fn();
const effect = () => store.getState().mixerTracks[0].insertEffects[0], settings = () => effect().settings;
const node = () => ({ attempt: vi.fn(), port: { postMessage: vi.fn(), addEventListener() {}, removeEventListener() {} } });
const Live = ({ node: running }) => { const fx = store((s) => s.mixerTracks[0].insertEffects[0]); return fx ? <WindowFrameContext.Provider value={{ onClose: close, onMaximize: vi.fn(), onMinimize: vi.fn() }}><CrateUI trackId="t" effect={fx} effectNode={running} definition={definition} /></WindowFrameContext.Provider> : null; };
const press = (key, target = document.querySelector('.crate'), more = {}) => act(() => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); Object.defineProperty(e, 'target', { value: target }); ShortcutManager.handleKeyDown(e); });
const drag = (input, ...values) => { for (const value of values) fireEvent.change(input, { target: { value: String(value) } }); fireEvent.pointerUp(input); };
const put = (value) => store.setState({ mixerTracks: [{ id: 't', type: 'track', name: 'Keys', insertEffects: [{ id: 'fx', type: 'Vinyl', settings: value }] }, { id: 'k', name: 'Koro', insertEffects: [] }] });
const fresh = () => JSON.parse(JSON.stringify({ ...definition.defaultSettings, ...pick(definition.defaultSettings, 'loved') }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const record = (name) => screen.getByRole('option', { name: new RegExp(`^${name}`) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} })); // no walk at the start
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  useLocaleStore.setState({ locale: 'tr' });
  usePlaybackStore.setState({ isPlaying: true });
  commandManager.clear();
  views.length = 0;
  close.mockClear();
  put(fresh());
});
afterEach(() => { cleanup(); showHeard(null); store.setState(initial); usePlaybackStore.setState({ isPlaying: false }); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the window of the Crate', () => {
  it('has a name and a sentence for every record, in both languages', () => {
    for (const locale of ['tr', 'en']) {
      useLocaleStore.setState({ locale });
      render(<Live node={node()} />);
      expect(screen.getAllByRole('option')).toHaveLength(DISCS.length);
      for (const option of screen.getAllByRole('option')) { fireEvent.click(option); expect(document.querySelector('.crate').textContent).not.toMatch(/crate\.|undefined|NaN/); }
      cleanup();
    }
  });

  it('lets a record be heard while the pointer rests on it; the project never hears of it', () => {
    const running = node(), before = JSON.stringify(settings());
    render(<Live node={running} />);
    fireEvent.pointerEnter(record('Güneşte'));
    act(() => vi.advanceTimersByTime(100));
    expect(title()).toBe('Güneşte kalmış');
    expect(running.attempt.mock.lastCall[0].wow).toBeGreaterThan(0.9);
    expect(screen.getByText('Güneşte kalmış çalıyor. Tıklarsan kalır.')).toBeTruthy();
    expect(JSON.stringify(settings())).toBe(before);
    expect(commandManager.history).toHaveLength(0);
    fireEvent.pointerLeave(screen.getByRole('listbox'));
    act(() => vi.advanceTimersByTime(200));
    expect(running.attempt.mock.lastCall[0]).toBeNull();
    expect(title()).toBe('Çok çalınmış');
    // The song ends, the window closes
    for (const end of [() => act(() => usePlaybackStore.setState({ isPlaying: false })), () => cleanup()]) {
      fireEvent.pointerEnter(record('Taş'));
      act(() => vi.advanceTimersByTime(100));
      expect(running.attempt.mock.lastCall[0]).not.toBeNull();
      end();
      expect(running.attempt.mock.lastCall[0]).toBeNull();
    }
    expect(JSON.stringify(settings())).toBe(before);
  });

  it('makes one step of a choice and of a drag, and goes back to the letter', () => {
    const before = JSON.stringify(settings());
    render(<Live node={node()} />);
    expect(screen.queryByText('Geri al')).toBeNull();
    fireEvent.click(record('Yağmur'));
    drag(screen.getByLabelText('Ne kadar eski'), 70, 76, 83, 90);
    act(() => vi.advanceTimersByTime(2000)); // a pause in a drag is none
    drag(screen.getByLabelText('Dalgalanma miktarı'), 60, 75);
    fireEvent.click(screen.getByRole('switch', { name: /Toz/ }));
    expect(commandManager.history).toHaveLength(4);
    expect(settings()).toMatchObject({ disc: 'rain', age: 0.9, crackle: 0, hiss: 0, off: { dust: true } });
    expect(Math.max(settings().wow, settings().flutter)).toBeCloseTo(0.75, 2);
    const after = JSON.stringify(settings());
    press('z', undefined, { ctrlKey: true });
    fireEvent.click(screen.getByText('Geri al'));
    act(() => commandManager.undo()); // from anywhere in the studio
    act(() => commandManager.undo());
    expect(JSON.stringify(settings())).toBe(before);
    for (let i = 0; i < 4; i++) press('z', undefined, { ctrlKey: true, shiftKey: true });
    expect(JSON.parse(JSON.stringify(settings()))).toEqual(JSON.parse(after));
  });

  it('chooses with the keyboard', () => {
    render(<Live node={node()} />);
    const list = screen.getByRole('listbox');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    act(() => vi.advanceTimersByTime(10));
    expect(title()).toBe('Yağmur yemiş');
    expect(settings().disc).toBe('loved');
    press('Escape');
    act(() => vi.advanceTimersByTime(10));
    expect(title()).toBe('Çok çalınmış');
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(list, { key: 'End' });
    act(() => vi.advanceTimersByTime(10));
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(settings().disc).toBe('shellac');
    press('Escape');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('leaves old settings alone until somebody moves them', () => {
    const old = { wear: 0.28, wow: 0.22, flutter: 0.1, crackle: 0.18, hiss: 0.1, follow: 0, rpm: 0, wet: 1 };
    put(old);
    render(<Live node={node()} />);
    expect(title()).toBe('Kendi ayarın');
    expect(document.querySelector('[aria-selected=true]')).toBeNull();
    expect(views.at(-1).state.raw).toMatchObject(old);
    expect(JSON.stringify(settings())).toBe(JSON.stringify(old));
    drag(screen.getByLabelText('Ne kadar eski'), 80);
    expect(settings().wear).toBeGreaterThan(0.28);
    expect(settings().level).toBe(0);
    press('z', undefined, { ctrlKey: true });
    expect(JSON.stringify(settings())).toBe(JSON.stringify(old));
  });

  it('says why there is no dust, and brings it with one press', () => {
    put(JSON.parse(JSON.stringify({ ...definition.defaultSettings, ...pick({ off: { dust: true }, spared: 'k' }, 'loved'), off: { dust: true }, spared: 'k' })));
    render(<Live node={node()} />);
    expect(screen.getByText(/Koro kanalında zaten toz var/)).toBeTruthy();
    fireEvent.click(screen.getByText('Aç'));
    expect(settings().crackle).toBeGreaterThan(0.3);
    expect(screen.queryByText(/zaten toz var/)).toBeNull();
  });

  it('lets the clean sound be heard in here only, until something is touched', () => {
    const running = node(), before = JSON.stringify(settings());
    render(<Live node={running} />);
    fireEvent.click(screen.getByText('Efektsiz'));
    expect(running.port.postMessage).toHaveBeenLastCalledWith({ type: 'before', on: true });
    expect(screen.getByText('Şu an sesin temiz hâlini duyuyorsun')).toBeTruthy();
    expect(JSON.stringify(settings())).toBe(before);
    drag(screen.getByLabelText('Ne kadar eski'), 80);
    expect(running.port.postMessage).toHaveBeenLastCalledWith({ type: 'before', on: false });
  });

  it('shows where the song has the age, and the parts with it', () => {
    render(<Live node={node()} />);
    act(() => showHeard(new Map([['effect:t:fx:mine.age', 1]])));
    expect(screen.getByText('100 yıllık')).toBeTruthy();
    expect(Number(screen.getByLabelText('Boğukluk miktarı').value)).toBeGreaterThan(50);
    expect(settings().age).toBeLessThan(0.6);
    act(() => showHeard(null));
    expect(screen.queryByText('100 yıllık')).toBeNull();
  });

  it('keeps the presets of before, one step each way', () => {
    render(<Live node={node()} />);
    fireEvent.click(screen.getByText('Ayrıntı'));
    fireEvent.click(screen.getByText('Kayıtlı sesler'));
    fireEvent.click(screen.getByText('Shellac 78'));
    expect(settings()).toMatchObject({ wear: 0.95, rpm: 2, level: 0 });
    expect(settings().disc).toBeUndefined();
    expect(effect().presetId).toBe('shellac-78');
    act(() => commandManager.undo());
    expect(settings().disc).toBe('loved');
    expect(effect().presetId).toBeUndefined();
  });
});
