import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import LimiterUI from '@/components/plugins/limiter/LimiterUI';
import { tell, inWords } from '@/components/plugins/limiter/words';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { pluginRegistry } from '@/config/pluginConfig';
import { useReferenceStore } from '@/features/mixer/reference/referenceStore';
import { showHeard } from '@/lib/automation/heard';
import { DEFAULTS, advise } from '@/lib/audio/effects/limiter/rules';
import commandManager from '@/lib/commands/CommandManager';
import { EffectService } from '@/lib/services/EffectService';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { translate, useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore as store } from '@/store/useMixerStore';

const studies = vi.hoisted(() => ({ status: null, study: null }));
vi.mock('@/lib/audio/effects/limiter/study', () => ({ studyOf: () => studies.study }));
vi.mock('@/components/plugins/limiter/Picture', async (real) => ({ ...(await real()), Picture: class { show(scene) { studies.scene = scene; } wake() {} resize() {} dispose() {} } }));
vi.mock('@/lib/audio/effects/limiter/listen', () => ({ RATE: 44100 }));

const initial = store.getState(), definition = pluginRegistry.Limiter, close = vi.fn(), posted = vi.fn();
const node = { port: { postMessage: posted, addEventListener() {}, removeEventListener() {} } };
const effect = () => store.getState().mixerTracks[0].insertEffects[0], settings = () => effect().settings;
const Live = () => { const fx = store((s) => s.mixerTracks[0].insertEffects[0]); return fx ? <WindowFrameContext.Provider value={{ onClose: close, onMaximize: vi.fn() }}><LimiterUI trackId={store.getState().mixerTracks[0].id} effect={fx} effectNode={node} definition={definition} /></WindowFrameContext.Provider> : null; };
const put = (value, id = 'master') => store.setState({ mixerTracks: [{ id, type: 'track', name: 'Keys', volume: 0, insertEffects: [{ id: 'fx', type: 'Limiter', settings: value }, { id: 'max', type: 'Maximizer', settings: {}, bypass: false }] }] });
const point = (gain, worst, more) => ({ gain, loudness: -18 + gain, truePeak: -1, pumping: 0, dirt: -70, lost: Float32Array.of(worst, 0), tops: new Float32Array(10), cut: new Float32Array(10), ...more });
const points = [point(0, 0), point(3, 0.8), point(6, 2.8), point(9, 5)], bars = [0, 1, 2, 3].map((i) => ({ no: i + 1, beat: i * 4, at: i * 88200, beats: [1, 2, 3].map((k) => i * 88200 + k * 22050) }));
const ready = (more) => ({ state: 'ready', notes: false, points, before: { length: 352800, loudness: -18, peak: -2, truePeak: -2, tops: new Float32Array(10) }, advice: advise(points), hits: [{ at: 0, kind: 'kick' }, { at: 88200, kind: 'snare' }], peaks: null, bars, length: 352800, line: 'song', song: { map: { secondsBetween: (a, b) => (b - a) / 2 }, beats: 16 }, moved: null, moves: false, outside: { next: null, volume: 0, after: null }, channel: null, ...more });
const show = (status) => act(() => { studies.study.status = status; studies.views.forEach((view) => view()); });
const slider = () => document.querySelector('.limiter-rail input');
const drag = (...values) => { for (const value of values) fireEvent.change(slider(), { target: { value: String(value) } }); fireEvent.pointerUp(slider()); };
const says = () => document.querySelector('.limiter-says').textContent;

beforeEach(() => {
  studies.views = new Set();
  studies.study = { status: ready(), canRepeat: true, watch(view) { studies.views.add(view); return () => studies.views.delete(view); }, near: vi.fn(async () => null), passage: vi.fn(async () => null), setOff: vi.fn(), retry: vi.fn(), onPlace: null };
  vi.stubGlobal('ResizeObserver', class { constructor(seen) { this.seen = seen; } observe() { this.seen(); } disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(720);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(440);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(720);
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  vi.spyOn(EffectService, 'toggleBypass').mockImplementation(() => {});
  useLocaleStore.setState({ locale: 'tr' });
  useReferenceStore.setState({ reference: null, busy: null, error: null });
  commandManager.clear();
  posted.mockClear();
  put({ ...DEFAULTS, gain: 5, placed: true });
});
afterEach(() => { cleanup(); showHeard(null); store.setState(initial); useReferenceStore.setState({ reference: null }); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the window of the Limiter', () => {
  it('has words for everything it can say, in both languages', () => {
    const say = ['hot', 'raised', 'lowered', 'same', 'plain', 'plainOver', 'crushed', 'crushedHere', 'crushedElsewhere', 'pumping', 'dirt', 'behind', 'fader', 'moved', 'movedHarm', 'needless', 'notesMany', 'notesSome', 'notesNone', 'notesReady'];
    const more = ['noLouder', 'room', 'channel', 'nothingToDo', 'whyPumping', 'whyHits', 'behindOff', 'behindOffSame', 'behindIsOff', 'faderZero', 'after', 'sameLevel', 'removeIt', 'otherSame', 'otherLouderFine', 'otherQuieterFine', 'otherQuieter', 'otherReach'], go = ['back', 'there', 'other', 'channel', 'behindOff', 'behindOn', 'faderZero'];
    for (const locale of ['tr', 'en']) {
      useLocaleStore.setState({ locale });
      const all = { mark: 'ready', kinds: [['kick', 3], ['snare', 1]], on: 'kick', count: 2, gained: 1, over: 2, enough: true, missing: 1, apart: 1, room: 1, next: { type: 'Maximizer', louder: 1 }, channel: { name: 'Kick', freed: 1.2 }, volume: 2, after: 'Prism' };
      for (const said of [...say.flatMap((key) => [{ ...all, say: key }, { ...all, say: key, enough: false, kinds: [], here: true }]), ...more.map((key) => ({ ...all, say: 'same', more: key })), ...go.map((key) => ({ ...all, say: 'same', go: key })), ...['ready', 'crushed', 'quiet', 'watch', 'plain', 'moved', 'little', 'needless'].map((mark) => ({ ...all, say: 'same', mark }))]) {
        const text = Object.values(tell(said, { t: translate, num: inWords(locale) })).join(' ');
        expect(text).not.toMatch(/limiter\.|\{|undefined|NaN/);
      }
      for (const state of ['listening', 'empty', 'short', 'long', 'quiet', 'failed']) { studies.study.status = { state, share: 0.4, before: state === 'quiet' ? ready().before : undefined }; render(<Live />); expect(document.querySelector('.limiter').textContent).not.toMatch(/limiter\.|\{|undefined|NaN/); cleanup(); }
    }
  });

  it('says that the song is ready, and what a step further costs', () => {
    render(<Live />);
    drag(-13.2);
    expect(says()).toContain('Hazır');
    expect(says()).toContain('Yayın için yeterli');
    drag(-9.5);
    expect(says()).toContain('Ezik');
    expect(says()).toContain('1 kick eziliyor');
    expect(screen.queryByText('Geri al')).toBeNull(); // the way back is the button beside it
    fireEvent.click(screen.getByText('Önerilene dön'));
    expect(settings().gain).toBeCloseTo(advise(points).gain, 2);
    expect(screen.getByText('Geri al')).toBeTruthy();
  });

  it('makes one step of a drag and takes it back', () => {
    const before = JSON.stringify(settings());
    render(<Live />);
    drag(-12, -11, -10);
    expect(commandManager.history).toHaveLength(1);
    expect(settings().gain).toBeCloseTo(8, 1);
    fireEvent.click(screen.getByText('Önerilene dön'));
    fireEvent.click(screen.getByText('Geri al'));
    fireEvent.keyDown(slider(), { key: 'z', ctrlKey: true });
    expect(settings()).toMatchObject(JSON.parse(before));
    expect(commandManager.history).toHaveLength(0);
  });

  it('compares only in the ears: no setting, no step, no trace in the project', () => {
    const { unmount } = render(<Live />), before = JSON.stringify(ProjectSerializer.serializeCurrentState().mixer);
    fireEvent.click(screen.getByRole('radio', { name: 'Efektsiz' }));
    expect(posted).toHaveBeenLastCalledWith({ type: 'before', on: true, gain: 5, trim: expect.any(Number) });
    expect(posted.mock.lastCall[0].trim).toBeLessThan(-3); // its tops have to fit
    expect(says()).toContain('Efektsiz');
    fireEvent.click(screen.getByRole('radio', { name: 'Efektli' }));
    expect(posted.mock.lastCall[0]).toMatchObject({ on: false, trim: expect.any(Number) });
    expect(posted.mock.lastCall[0].trim).toBeLessThan(-3); // and the other side is as loud
    expect(JSON.stringify(ProjectSerializer.serializeCurrentState().mixer)).toBe(before);
    expect(commandManager.history).toHaveLength(0);
    unmount();
    expect(posted).toHaveBeenLastCalledWith({ type: 'before', on: false, gain: 0, trim: 0 });
  });

  it('does not show what was measured as if it still were true', () => {
    render(<Live />);
    show({ state: 'listening', share: 0.4, old: ready() });
    expect(document.querySelector('.limiter-song').textContent).toContain('Şarkı değişti, yeniden dinliyorum: %40');
    expect(says()).toContain('Şarkının önceki hâline göre. Yenisini dinliyorum: %40');
    expect(screen.getByText('eski öneri')).toBeTruthy();
    expect(document.querySelector('.limiter-says [data-old]')).toBeTruthy();
  });

  it('goes on working while it listens again, and stays where it was put meanwhile', () => {
    render(<Live />);
    show({ state: 'listening', share: 0.4, old: ready() });
    drag(-10);
    expect(settings().gain).toBeCloseTo(8, 1);
    expect(says()).toContain('Ezik');
    fireEvent.click(screen.getByRole('radio', { name: 'Efektsiz' }));
    expect(posted.mock.lastCall[0]).toMatchObject({ on: true });
    expect(document.querySelector('.limiter-loop').disabled).toBe(false);
    fireEvent.click(screen.getByText('Ayrıntı'));
    expect(screen.getByLabelText('Release').disabled).toBe(false);
    show(ready());
    expect(settings().gain).toBeCloseTo(8, 1);
    expect(commandManager.history).toHaveLength(1);
  });

  it('does not change the scale under the hand when a new measurement comes in', () => {
    render(<Live />);
    show({ state: 'listening', share: 0.4, old: ready() });
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: '-11' } });
    const louder = [point(0, 0), point(3, 0.8), point(6, 2.8), point(9, 5)].map((p) => ({ ...p, loudness: p.loudness + 4 })), before = slider().max;
    show(ready({ points: louder, advice: advise(louder) }));
    expect(slider().max).toBe(before);
    expect(settings().gain).toBeCloseTo(7, 1);
    fireEvent.pointerUp(slider());
    expect(Number(slider().max)).toBeCloseTo(Number(before) + 4, 1);
    expect(settings().gain).toBeCloseTo(7, 1);
    expect(commandManager.history).toHaveLength(1);
  });

  it('can be set in dB before anything was measured, and then belongs to the hand', () => {
    put({ ...DEFAULTS });
    studies.study.status = { state: 'listening', share: 0.2 };
    studies.study.canRepeat = false;
    render(<Live />);
    expect(says()).toContain('Beklemeden elle de ayarlayabilirsin');
    expect([slider().min, slider().max]).toEqual(['-12', '18']);
    drag(3, 4.5);
    expect(settings()).toMatchObject({ gain: 4.5, placed: true });
    expect(commandManager.history).toHaveLength(1);
    expect(says()).toContain('Elle koyduğun yer değişmez');
  });

  it('can be set by hand wherever the song cannot be heard', () => {
    for (const state of ['long', 'short', 'failed', 'quiet', 'empty']) {
      put({ ...DEFAULTS, placed: true });
      commandManager.clear();
      studies.study.status = { state, before: ready().before };
      render(<Live />);
      drag(6);
      expect(settings().gain).toBe(6);
      fireEvent.change(screen.getByLabelText('Release'), { target: { value: '0.8' } });
      fireEvent.pointerUp(screen.getByLabelText('Release'));
      expect(settings().release).toBeGreaterThan(300);
      expect(commandManager.history).toHaveLength(2);
      cleanup();
    }
    put({ ...DEFAULTS }); // a new one in an empty song: nothing to set yet
    studies.study.status = { state: 'empty' };
    render(<Live />);
    expect(slider()).toBeNull();
  });

  it('goes to the new settings also where nothing can be measured, and leaves the gain', () => {
    put({ ...DEFAULTS, hold: 0, attack: 0.1, release: 100, gain: 5, placed: true });
    studies.study.status = { state: 'long' };
    render(<Live />);
    fireEvent.click(screen.getByText('Yeni ayara geç'));
    expect(settings()).toMatchObject({ hold: 12, attack: 1, gain: 5, placed: true });
    expect(commandManager.history).toHaveLength(1);
  });

  it('turns back on the way to the new settings, or is taken over by the hand in one step', () => {
    const old = { ...DEFAULTS, hold: 0, gain: 5, placed: true };
    put(old);
    render(<Live />);
    fireEvent.click(screen.getByText('Yeni ayara geç'));
    fireEvent.click(screen.getByText('Geri al'));
    expect(settings()).toMatchObject(old);
    expect(commandManager.history).toHaveLength(0);
    fireEvent.click(screen.getByText('Yeni ayara geç'));
    drag(-10);
    expect(settings()).toMatchObject({ hold: 12, placed: true });
    expect(commandManager.history).toHaveLength(1);
    act(() => commandManager.history.at(-1).undo());
    expect(settings()).toMatchObject(old);
  });

  it('keeps an older sound until somebody asks for the new one, in one step', () => {
    const old = { ...DEFAULTS, hold: 0, attack: 0.1, release: 100, lookahead: 5, gain: 5, placed: true };
    put(old);
    render(<Live />);
    expect(settings()).toEqual(old);
    expect(says()).toContain('Kendi ayarınla duruyor, sesi değişmedi');
    fireEvent.click(screen.getByText('Yeni ayara geç'));
    expect(settings()).toMatchObject({ hold: 12, attack: 1, placed: false });
    act(() => studies.study.onPlace({ gain: 4.2 }));
    expect(settings()).toMatchObject({ gain: 4.2, hold: 12, placed: true });
    expect(commandManager.history).toHaveLength(1);
    act(() => commandManager.history.at(-1).undo());
    expect(settings()).toMatchObject(old);
  });

  it('leaves an older sound alone when the window closes before the new one was measured', () => {
    const old = { ...DEFAULTS, hold: 0, gain: 5, placed: true };
    put(old);
    const { unmount } = render(<Live />);
    fireEvent.click(screen.getByText('Yeni ayara geç'));
    unmount();
    expect(settings()).toMatchObject(old);
    expect(commandManager.history).toHaveLength(0);
  });

  it('shows where the song moves it, and leaves the setting alone', () => {
    studies.study.status = ready({ moves: true, moved: point(5, 0.4) });
    render(<Live />);
    expect(says()).toContain('Otomasyon');
    const before = Number(slider().value);
    act(() => showHeard(new Map([['effect:master:fx:gain', 2]])));
    expect(Number(slider().value)).toBeLessThan(before);
    expect(settings().gain).toBe(5);
  });

  it('cuts a channel with the trim beyond the ceiling of the engine', () => {
    const levels = [-2, -6, -12, -16].map((level, i) => ({ ...point(0, i * 2), level })), peaks = [-12, -12, -12, -12, -12, -3];
    put({ ...DEFAULTS, placed: true }, 't');
    studies.study.status = ready({ notes: true, points: levels, peaks, advice: { level: -12, top: -3, middle: -12 }, hits: peaks.map((_, i) => ({ at: i * 1000, kind: 'note' })) });
    render(<Live />);
    expect(document.querySelector('.limiter header').textContent).toContain('Keys kanalında');
    expect(screen.queryByText(/LUFS/)).toBeNull();
    drag(15);
    expect(settings()).toMatchObject({ ceiling: -10, gain: 5, outputTrim: -5 });
    fireEvent.click(screen.getByText('Önerilene dön'));
    expect(settings()).toMatchObject({ ceiling: -10, gain: 2, outputTrim: -2 });
  });

  it('uses the reference of the mixer, and switches off what follows without deleting it', () => {
    put({ ...DEFAULTS, gain: 4.4, placed: true });
    render(<Live />);
    act(() => useReferenceStore.setState({ reference: { name: 'Öteki', mix: { loudness: new Float32Array(100).fill(0.1), peaks: new Float32Array(100).fill(0.9), bands: new Float32Array(80), middle: new Float32Array(10), sides: new Float32Array(10), duration: 10, frameSeconds: 1 } } }));
    expect(says()).toContain('Öteki şarkı');
    fireEvent.click(screen.getByText('Kıyaslamayı kaldır'));
    expect(useReferenceStore.getState().reference).toBeNull();
    show(ready({ outside: { next: { id: 'max', type: 'Maximizer', off: false, louder: 1.3 }, volume: 0 } }));
    expect(says()).toContain('1,3 dB kısılır. Silinmez');
    fireEvent.click(screen.getByText('Maximizer’ı kapat'));
    expect(store.getState().mixerTracks[0].insertEffects[1]).toMatchObject({ id: 'max', bypass: true });
  });

  it('turns one dial at a time, and gives it back', () => {
    render(<Live />);
    fireEvent.click(screen.getByText('Ayrıntı'));
    expect(screen.getByText('Hepsi otomatik. Dokunduğun ayar sende kalır.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Release'), { target: { value: '0.8' } });
    fireEvent.pointerUp(screen.getByLabelText('Release'));
    expect(settings().release).toBeGreaterThan(300);
    expect(screen.getByText('1 ayar sende, gerisi otomatik.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Release otomatik olsun'));
    expect(settings()).toMatchObject(DEFAULTS.release ? { release: DEFAULTS.release, gain: 5 } : {});
    expect(commandManager.history).toHaveLength(2);
    fireEvent.keyDown(screen.getByLabelText('Release'), { key: 'Escape' });
    expect(screen.queryByLabelText('Release')).toBeNull();
    fireEvent.keyDown(slider(), { key: 'Escape' });
    expect(close).toHaveBeenCalled();
  });
});
