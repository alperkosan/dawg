import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useMixerStore as store } from '@/store/useMixerStore';
import BuguUI from '@/components/plugins/bugu/BuguUI';
import { PARTS, wordOf } from '@/components/plugins/bugu/parts';
import { lampsOf, partAt } from '@/components/plugins/bugu/view';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { pluginRegistry } from '@/config/pluginConfig';
import { wipeLike } from '@/lib/audio/effects/bugu/live';
import { SOUNDS, addEdit, resolve } from '@/lib/audio/effects/bugu/sounds';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { EffectService } from '@/lib/services/EffectService';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useLocaleStore, translate } from '@/store/useLocaleStore';

const initial = store.getState(), definition = pluginRegistry.Bugu, close = vi.fn();
const effect = () => store.getState().mixerTracks[0].insertEffects[0];
const settings = () => effect().settings;
const Live = ({ node }) => { const fx = store((s) => s.mixerTracks[0].insertEffects[0]); return <WindowFrameContext.Provider value={{ onClose: close, onMaximize: vi.fn(), onMinimize: vi.fn() }}><BuguUI trackId="t" effect={fx} effectNode={node} definition={definition} /></WindowFrameContext.Provider>; };
const press = (key, target = document.querySelector('.bugu'), more = {}) => act(() => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); Object.defineProperty(e, 'target', { value: target }); ShortcutManager.handleKeyDown(e); });

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); // no graphics card at all
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  useLocaleStore.setState({ locale: 'tr' });
  store.setState({ mixerTracks: [{ id: 't', type: 'track', name: 'Keys', insertEffects: [{ id: 'fx', type: 'Bugu', settings: { ...definition.defaultSettings } }] }] });
});
afterEach(() => { cleanup(); store.setState(initial); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the window', () => {
  it('names the place, walks through all twelve and comes back, also by the arrow keys', () => {
    render(<Live />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Boş Cadde');
    const seen = new Set();
    for (let i = 0; i < 12; i++) { fireEvent.click(screen.getByLabelText('Sonraki pencere')); seen.add(settings().sound); }
    expect(seen.size).toBe(12);
    expect(settings().sound).toBe('street');
    press('ArrowLeft');
    expect(settings().sound).toBe('kitchen');
    press('ArrowUp');
    expect(settings().mine.kitchen.distance).toBeCloseTo(0.39, 5);
    // Keys pressed elsewhere are the studio's, and so are letters in here: they may be notes
    press('ArrowRight', document.body);
    expect(settings().sound).toBe('kitchen');
    fireEvent.click(screen.getByLabelText(/Başka hâli/));
    expect(settings().mine.kitchen.take).toBe(1);
  });

  it('works without WebGL and says so to nobody', () => {
    render(<Live />);
    expect(document.querySelector('.bugu').classList.contains('is-flat')).toBe(true);
    expect(document.querySelector('[role=alert]')).toBeNull();
  });

  it('goes inside: switches, sliders, one step back, and as it was', async () => {
    vi.useFakeTimers();
    render(<Live />);
    fireEvent.click(screen.getByText('İçeri gir'));
    const sliders = screen.getAllByRole('slider').filter((s) => s.tagName === 'INPUT');
    expect(sliders).toHaveLength(13);
    for (const s of sliders) expect(s.getAttribute('aria-valuetext')).not.toMatch(/bugu\.|undefined|NaN/);
    fireEvent.change(screen.getByLabelText('Renk: Isı'), { target: { value: '0.8' } });
    expect(resolve(settings()).recipe.colour.heat).toBeCloseTo(0.8, 5);
    act(() => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('switch', { name: /Hareket/ }));
    expect(resolve(settings()).recipe.motion.bend).toBe(0);
    act(() => vi.advanceTimersByTime(400));
    press('z', document.querySelector('.bugu'), { ctrlKey: true });
    expect(resolve(settings()).recipe.motion.bend).toBeGreaterThan(0);
    expect(resolve(settings()).recipe.colour.heat).toBeCloseTo(0.8, 5);
    fireEvent.click(screen.getByText('Baştaki hâline dön'));
    expect(resolve(settings()).key).toBe('street|0|');
    press('Escape');
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    press('Escape');
    expect(close).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('lets a sound be heard from all windows without choosing it, and Before only while it is held', () => {
    vi.useFakeTimers();
    const posted = [], node = { port: { postMessage: (m) => posted.push(m) }, attempt: vi.fn(), watch: (view) => { view({ breath: 'several', names: ['Keys', 'Bell'] }); return () => {}; } };
    render(<Live node={node} />);
    expect(screen.getByRole('status').textContent).toBe('Buraya birden çok kanal çalıyor, o yüzden nefes yok.');
    const before = screen.getByText('Önce');
    fireEvent.pointerDown(before);
    expect(posted.at(-1)).toEqual({ type: 'before', on: true });
    fireEvent.pointerUp(before);
    expect(posted.at(-1)).toEqual({ type: 'before', on: false });
    fireEvent.click(screen.getByText('Bütün pencereler'));
    fireEvent.pointerEnter(document.querySelector('[data-id=frost]'));
    act(() => vi.advanceTimersByTime(100));
    expect(node.attempt).toHaveBeenLastCalledWith('frost');
    expect(settings().sound).toBe('street');
    fireEvent.click(document.querySelector('[data-id=snow]'));
    act(() => vi.advanceTimersByTime(200));
    expect(settings().sound).toBe('snow');
    expect(node.attempt).toHaveBeenLastCalledWith(null);
    vi.useRealTimers();
  });

  it('has all its words in both languages', () => {
    for (const locale of ['tr', 'en']) {
      useLocaleStore.setState({ locale });
      const keys = [...SOUNDS.map((s) => `bugu.line.${s.id}`), ...PARTS.flatMap(([part, dials]) => [`bugu.${part}`, ...dials.map(([key]) => `bugu.${part}.${key}`)]), ...['several', 'audio', 'bus', 'failed'].map((r) => `bugu.no.${r}`)];
      for (const key of keys) expect(translate(key), key).not.toBe(key);
      for (const [, dials] of PARTS) for (const [, min, max, read, write, word] of dials) for (let v = min; v <= max; v += (max - min) / 9) {
        expect(wordOf(word, v, translate)).not.toMatch(/bugu\./);
        const back = read(resolve({ sound: 'street', ...addEdit({ sound: 'street' }, write(v)) }).recipe);
        expect(Math.abs(back - v)).toBeLessThan(0.51); // steps: how often, how fast
      }
    }
  });
});

describe('the glass', () => {
  const song = { clips: [{ patternId: 'a', startTime: 4, duration: 32, patternOffset: 16 }], patterns: { a: { id: 'a', length: 192, data: { k: [{ time: 0, pitch: 'C4', length: 4 }, { time: 130, pitch: 'C5', length: 4 }] } } } };
  it('shows eight bars and turns the page with the song', () => {
    expect(partAt(song, null)).toMatchObject({ patternId: 'a', page: 0, pages: 2, bars: 8 });
    expect(partAt(song, 4)).toMatchObject({ local: 4, page: 0 });
    expect(partAt(song, 33)).toMatchObject({ local: 33, page: 1, bars: 4 });
    expect(partAt(song, 40)).toBeNull();
    expect(lampsOf(song, ['k'], partAt(song, 33)).map((n) => n.t)).toEqual([0.5]);
    expect(lampsOf(song, ['k'], partAt(song, null), { cycle: 4 })).toMatchObject([{ t: 0, d: 2, m: 48 }]);
  });
});

describe('the project', () => {
  const mine = { sound: 'lake', mine: { lake: { distance: 0.31, take: 2, edits: { motion: { slow: null }, trace: { echoGain: 0.2 } }, off: { breath: true } } }, wiped: { 'pattern-1': [1, 2] }, air: false, wet: 0.8, version: 1, fit: { key: 'x', loudness: -20, side: 1, pairs: Array(15).fill(0.1) } };

  it('keeps everything through saving, and what a later version wrote', () => {
    const later = { ...mine, sound: 'moonlight', version: 9, orbit: { a: [1] } };
    store.setState({ mixerTracks: [{ id: 'master', type: 'master', insertEffects: [] }, { id: 't', type: 'track', name: 'Keys', volume: 0, pan: 0, insertEffects: [{ id: 'fx', type: 'Bugu', settings: mine }, { id: 'fx2', type: 'Bugu', settings: later }] }] });
    const file = JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState()));
    const saved = file.mixer.tracks.find((t) => t.id === 't').insertEffects;
    expect(saved[0].settings).toEqual(mine);
    expect(saved[1].settings).toEqual(later);
    expect(resolve(saved[1].settings).id).toBe('street');
  });

  it('copies wiped bars with their pattern', async () => {
    store.setState({ mixerTracks: [{ id: 't', type: 'track', name: 'Keys', insertEffects: [{ id: 'fx', type: 'Bugu', settings: mine }] }] });
    wipeLike('pattern-1', 'pattern-7');
    expect(settings().wiped).toEqual({ 'pattern-1': [1, 2], 'pattern-7': [1, 2] });
    const { patterns } = useArrangementStore.getState();
    useArrangementStore.setState({ patterns: { ...patterns, 'pattern-1': { id: 'pattern-1', name: 'A', data: {}, length: 64 } } });
    const id = useArrangementStore.getState().duplicatePattern('pattern-1');
    await vi.waitFor(() => expect(settings().wiped[id]).toEqual([1, 2]));
  });
});
