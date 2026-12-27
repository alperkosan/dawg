import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import TransientUI from '@/components/plugins/transient/TransientUI';
import { sentence, shortly, whose } from '@/components/plugins/transient/words';
import { getPlate } from '@/components/plugins/kit/plates';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { pluginRegistry } from '@/config/pluginConfig';
import { DEFAULTS, answerOf, isOlder, overBy } from '@/lib/audio/effects/transient/rules';
import { olderSettings } from '@/lib/audio/effects/olderSettings';
import { showHeard } from '@/lib/automation/heard';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import commandManager from '@/lib/commands/CommandManager';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { EffectService } from '@/lib/services/EffectService';
import { translate, useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore as store } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';

const studies = vi.hoisted(() => ({ study: null }));
vi.mock('@/lib/audio/effects/transient/study', () => ({ studyOf: () => studies.study, effectAt: ([, id]) => studies.store.getState().mixerTracks.flatMap((t) => t.insertEffects).find((fx) => fx.id === id) }));

const initial = store.getState(), definition = pluginRegistry.TransientDesigner, close = vi.fn(), posted = vi.fn(), node = { port: { postMessage: posted, addEventListener() {}, removeEventListener() {} } };
const effect = () => store.getState().mixerTracks[0].insertEffects[0], settings = () => effect().settings, steps = () => commandManager.history.length;
const Live = () => { const fx = store((s) => s.mixerTracks[0].insertEffects[0]); return fx ? <WindowFrameContext.Provider value={{ onClose: close, onMaximize: vi.fn() }}><TransientUI trackId={store.getState().mixerTracks[0].id} effect={fx} effectNode={node} definition={definition} /></WindowFrameContext.Provider> : null; };
const put = (value, id = 't') => store.setState({ mixerTracks: [{ id, type: 'track', name: 'Drums', volume: 0, insertEffects: [{ id: 'fx', type: 'TransientDesigner', settings: value }] }] });
// A sound that does what it is told: as hard as attack says, and over where its tail is set to
const WAS = { a: 200, b: 400 }, answer = (who) => ({ ...answerOf([...[-12, -6, 0, 6, 12].map((v) => ['attack', v, v, 1]), ...[20, 60, 120, 180, 300].map((v) => ['tail', v, 0, Math.min(WAS[who] || 200, v)]), ...[0.3, 0.8].map((v) => ['ring', v, 0, (WAS[who] || 200) * (1 + v)])], WAS[who] || 200), heard: [] });
const fact = (who, runs = null) => ({ who, was: WAS[who] || 200, runs, count: 4, shown: { t: 5000, ends: WAS[who], next: { after: 22050, name: runs?.name ?? 'Kick' } } });
const measured = (s, who, runs) => { const own = s.sounds?.[who] || s, ends = own.tail ? Math.min(WAS[who] || 200, own.tail) : (WAS[who] || 200) * (1 + (own.ring || 0)); return { hard: own.attack || 0, ends, was: WAS[who] || 200, runs: runs && ends > runs.ms ? runs : null, each: [] }; };
const ready = (more) => ({ state: 'ready', id: 'one#1', name: 'one', mode: 'sounds', who: ['a', 'b'], names: { a: 'Snare', b: 'Kick' }, facts: { a: fact('a'), b: fact('b') }, short: ['a', 'b'], waiting: [], before: { loudness: -18, peak: 0.5 }, over: -6, held: false, outline: new Float32Array(20), start: 0, stretch: [0, 16], moves: new Map(), song: { line: 'song', beats: 16, map: { beatAfter: (b, s) => b + s * 2, secondsBetween: (a, b) => (b - a) / 2 } }, place: { sounds: ['a', 'b'].map((id) => ({ id, name: id, instrument: { id: `i${id}`, type: 'sample' }, pad: { sound: id } })), score: [{ beat: 0, sound: 0, louder: 0 }], part: { players: [{}] } }, ...more });
const make = (status) => ({
  status, views: new Set(), get current() { return this.status.state === 'ready' ? this.status : this.status.old || null; }, get shown() { return this.current; },
  watch(view) { this.views.add(view); return () => this.views.delete(view); }, retry: vi.fn(), hold: vi.fn(async () => -2),
  look: vi.fn(async (s) => ({ all: Object.fromEntries(studies.study.current.who.map((w) => [w, measured(s, w, studies.study.current.facts[w].runs)])), louder: 1, peak: 1, over: s.top < 24 ? -1 : (studies.study.current.over ?? -6) + (s.attack || s.sounds?.a?.attack || 0) * 1.2, leaks: [] })),
  picture: vi.fn(async (who) => ({ who, seconds: 0.4, was: new Float32Array(50).fill(0.5), now: new Float32Array(50).fill(0.5), others: null })),
  ends: vi.fn(async (who, own) => measured(own, who).ends), learn: vi.fn(async (who) => answer(who)), answer: (who) => answer(who),
});
const show = (status) => act(async () => { studies.study.status = status; studies.study.views.forEach((view) => view()); });
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); for (let i = 0; i < 12; i++) await Promise.resolve(); });
const open = async (status = ready()) => { studies.study = make(status); const shown = render(<Live />); await settle(); return shown; };
const grip = (end) => document.querySelector(`[data-grip=${end}]`), says = () => document.querySelector('.transient-says').textContent;
const pull = async (end, x, y) => { const at = (px, py) => ({ clientX: px, clientY: py, pointerId: 1, button: 0 }); fireEvent.pointerDown(grip(end), at(300, 200)); for (const part of [0.3, 0.7, 1]) fireEvent.pointerMove(grip(end), at(300 + x * part, 200 + y * part)); fireEvent.pointerUp(grip(end), at(300 + x, 200 + y)); await settle(); };
const type = (target, key, more = {}) => act(() => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); Object.defineProperty(e, 'target', { value: target }); ShortcutManager.handleKeyDown(e); });

beforeEach(() => {
  studies.store = store;
  vi.stubGlobal('ResizeObserver', class { constructor(seen) { this.seen = seen; } observe() { this.seen(); } disconnect() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent { constructor(name, more) { super(name, more); this.pointerId = more?.pointerId; } });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(760);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(450);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(760);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(240);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  vi.spyOn(EffectService, 'toggleBypass').mockImplementation(() => {});
  useLocaleStore.setState({ locale: 'tr' });
  commandManager.clear();
  posted.mockClear(); close.mockClear();
  put({ ...DEFAULTS });
});
afterEach(() => { cleanup(); showHeard(null); usePlaybackStore.setState({ isPlaying: false }); store.setState(initial); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Transient in the studio', () => {
  it('has one name everywhere, is found by its old one, and begins with the engine of today', () => {
    expect([definition.name, getPlate('TransientDesigner').name, ...['tr', 'en'].map((locale) => { useLocaleStore.setState({ locale }); return translate('fxkind.TransientDesigner'); })]).toEqual(Array(4).fill('Transient'));
    expect(getPlate('TransientDesigner').find).toContain('snap');
    expect(isOlder(definition.defaultSettings)).toBe(false);
    expect(definition.type).toBe('TransientDesigner');
  });
  it('keeps the older presets with the older engine and has a few for the new one', () => {
    const [now, before] = [definition.presets.filter((p) => p.settings.engine === 1), definition.presets.filter((p) => !('engine' in p.settings))];
    expect(now.length).toBeGreaterThan(3);
    expect(before.map((p) => p.id)).toEqual(expect.arrayContaining(['punchy-kick', 'snap-snare']));
    for (const { settings: s } of before) expect(isOlder(olderSettings('TransientDesigner', s))).toBe(true);
    expect(new Set(definition.presets.map((p) => p.id)).size).toBe(definition.presets.length);
  });
  it('says everything in both languages', () => {
    for (const locale of ['tr', 'en']) {
      useLocaleStore.setState({ locale });
      const t = (key, values) => { const text = translate(key, values); expect(text, key).not.toBe(key); return text; }, num = String;
      for (const v of [{ hard: 4, ends: 100 }, { hard: -4, ends: 300 }, { hard: 4, ends: 200 }, { hard: 0, ends: 100 }]) { expect(sentence('Snare', { ...v, was: 200 }, { t, num, locale }).map((s) => s.text).join('')).toMatch(/^Snare.*\.$/); expect(shortly({ ...v, was: 200 }, { t, num })).toBeTruthy(); }
      expect(sentence('Snare', { hard: 0, ends: 205, was: 200 }, { t, num, locale })).toBeNull();
      expect(sentence('808', { hard: 0, ends: 100, was: 200 }, { t, num, locale, now: 'Kick' }).map((s) => s.text).join('')).toMatch(/Kick/);
    }
    expect(['Kick', 'Clap 2', 'Davul', 'Zurna', '808', 'Ses 6'].map((n) => whose(n, 'tr'))).toEqual(['Kick’in', 'Clap 2’nin', 'Davul’un', 'Zurna’nın', '808’in', 'Ses 6’nın']);
    expect(overBy(1, 0)).toBe(1);
  });
});

describe('the window of the Transient', () => {
  it('opens without changing anything, with a tab for every sound', async () => {
    const before = JSON.stringify(store.getState().mixerTracks);
    await open();
    expect(screen.getAllByRole('radio').slice(0, 2).map((e) => e.textContent)).toEqual(['Snare', 'Kick']);
    expect(says()).toContain('Snare olduğu gibi çalıyor.');
    expect([JSON.stringify(store.getState().mixerTracks), steps(), posted.mock.calls.length]).toEqual([before, 0, 0]);
  });
  it('makes one step of a drag, for the sound that is shown and no other', async () => {
    await open();
    await pull('front', 0, -25);
    expect(steps()).toBe(1);
    expect(Object.keys(settings().sounds)).toEqual(['a']);
    expect(settings().sounds.a.attack).toBeGreaterThan(2);
    expect(settings()).toMatchObject({ attack: 0, tail: 0 });
    expect(says()).toContain('daha sert');
    await pull('tail', -120, 0);
    expect(steps()).toBe(2);
    expect(settings().sounds.a.tail).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Son adımı geri al'));
    fireEvent.click(screen.getByText('Son adımı geri al'));
    expect(settings()).toEqual({ ...DEFAULTS });
    expect(screen.queryByText('Son adımı geri al')).toBeNull();
  });
  it('does nothing for a click on a grip, and puts one end back with a double click', async () => {
    put({ ...DEFAULTS, sounds: { a: { attack: 5, tail: 90, ring: 0 } } });
    await open();
    fireEvent.pointerDown(grip('front'), { button: 0, clientX: 1, clientY: 1, pointerId: 1 });
    fireEvent.pointerUp(grip('front'), { pointerId: 1 });
    expect(steps()).toBe(0);
    fireEvent.doubleClick(grip('front'));
    expect(settings().sounds.a).toEqual({ attack: 0, tail: 90, ring: 0 });
    expect(steps()).toBe(1);
  });
  it('works with the keyboard: presses in a row are one step', async () => {
    await open();
    grip('front').focus();
    for (let i = 0; i < 4; i++) type(grip('front'), 'ArrowUp');
    expect(settings().sounds.a.attack).toBeCloseTo(2, 0);
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(steps()).toBe(1);
    type(grip('front'), 'z', { ctrlKey: true });
    expect(settings().sounds).toEqual({});
    fireEvent.keyDown(screen.getAllByRole('radio')[0], { key: 'ArrowRight' });
    expect(screen.getAllByRole('radio')[1].getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(screen.getAllByRole('radio')[1], { key: 'ArrowLeft' });
    await settle();
    type(grip('front'), 'Escape');
    expect(close).toHaveBeenCalled();
  });
  it('gives what one sound has to all of them', async () => {
    put({ ...DEFAULTS, sounds: { a: { attack: 5, tail: 0, ring: 0 }, b: { attack: -2, tail: 0, ring: 0 } } });
    await open();
    fireEvent.click(screen.getByText('Bütün kite uygula'));
    expect(settings()).toMatchObject({ attack: 5, sounds: {} });
    expect(steps()).toBe(1);
  });
  it('offers to end a tail before the next hit', async () => {
    await open(ready({ facts: { a: fact('a', { name: 'Kick', ms: 150, db: -8 }), b: fact('b') } }));
    expect(says()).toContain('Snare, Kick gelmeden bitmiyor.');
    fireEvent.click(screen.getByText('Kick gelmeden bitir'));
    await settle();
    expect(settings().sounds.a.tail).toBeLessThan(150);
    expect(steps()).toBe(1);
    expect(says()).toContain('artık Kick gelmeden bitiyor');
  });
  it('does not call a bass or a melody too long, but lets it be pulled', async () => {
    const until = { t: 5000, until: 17640, ends: 400, next: { after: 13230, name: 'Snare' } }, b = { ...fact('b', { name: 'Snare', ms: 300, db: -3 }), shown: until };
    await open(ready({ who: ['b'], names: { b: '808' }, facts: { b }, short: [] }));
    expect(says()).toContain('808 olduğu gibi çalıyor.');
    expect(document.querySelector('.transient-do')).toBeNull();
    expect(document.querySelector('.transient-next').textContent).toBe('sıradaki Snare');
    expect(document.querySelector('.transient-next').dataset.runs).toBeUndefined();
    expect(document.querySelector('.transient-hit').textContent).toMatch(/Sustain 400 ms.*sonraki notaya kadar sürüyor/);
    await pull('tail', -120, 0);
    expect(settings().sounds.b.tail).toBeGreaterThan(0);
    expect(steps()).toBe(1);
  });
  it('draws what its grips say while the song moves them', async () => {
    const target = { kind: 'effect', channelId: 't', effectId: 'fx', key: 'attack', label: 'Attack', min: -12, max: 12 };
    const status = ready({ moves: new Map([['attack', { id: 'x', target, clips: [{ startTime: 0, duration: 16, offset: 0, points: [{ time: 0, value: 0.75 }] }] }]]) });
    await open(status);
    expect(settings().attack).toBe(0);
    const drawn = () => studies.study.picture.mock.calls.at(-1)[1].attack;
    expect(drawn()).toBeCloseTo(6);
    expect(document.querySelector('.transient-says-where').textContent).toContain('Attack +6 dB');
    act(() => usePlaybackStore.setState({ isPlaying: true }));
    act(() => showHeard(new Map([['effect:t:fx:attack', -3]])));
    await settle();
    expect(drawn()).toBeCloseTo(-3);
    expect(document.querySelector('.transient-says-where').textContent).toContain('Attack −3 dB');
    expect([settings().attack, steps()]).toEqual([0, 0]);
  });
  it('says when the song goes over, and takes only that away', async () => {
    put({ ...DEFAULTS, sounds: { a: { attack: 8, tail: 0, ring: 0 } } });
    await open();
    expect(says()).toMatch(/şarkı 3,5 dB fazla yükseliyor/);
    fireEvent.click(document.querySelector('.transient-do'));
    await settle();
    expect(settings().top).toBe(-2);
    expect(steps()).toBe(1);
    expect(says()).not.toContain('fazla yükseliyor');
  });
  it('looks at a recording hit by hit, and sets all of them', async () => {
    await open(ready({ mode: 'hits', who: ['1', '2', '3'], names: {}, facts: { 1: fact('1'), 2: fact('2'), 3: fact('3') }, over: -9 }));
    expect(document.querySelector('.transient-hits').textContent).toMatch(/1\. vuruş \/ 3.*Bu bir ses kaydı: ayar bütün vuruşlara işler/);
    fireEvent.click(screen.getByLabelText('Sonraki vuruş'));
    await settle();
    expect(document.querySelector('.transient-hits b').textContent).toBe('2. vuruş / 3');
    await pull('front', 0, -25);
    expect(settings().sounds).toEqual({});
    expect(settings().attack).toBeGreaterThan(2);
    expect(says()).toContain('Kayıttaki 3 vuruşun hepsi değişti.');
  });
  it('shows an older setting as it is, and goes to the new sound only when asked, in one step', async () => {
    const old = { attack: 6, sustain: -4, mix: 1, engine: 0 };
    put(old);
    await open(ready({ mode: 'one', who: ['one'], names: { one: 'Snare' }, facts: { one: fact('one') } }));
    expect(says()).toContain('Kendi ayarınla duruyor');
    expect(grip('front')).toBeNull();
    fireEvent.click(screen.getByText('Ayrıntı'));
    expect(document.querySelector('.transient-fine').textContent).toMatch(/\+6 dB.*−4 dB.*%100.*Kalın/);
    expect(settings()).toEqual(old);
    fireEvent.click(screen.getByText('Yeni ayara geç'));
    await settle();
    expect(settings()).toMatchObject({ engine: 1, attack: 6 });
    expect(steps()).toBe(1);
    fireEvent.click(screen.getByText('Son adımı geri al'));
    expect(settings()).toMatchObject({ engine: 0, attack: 6, sustain: -4, mix: 1 });
  });
  it('keeps the picture of the old song while it listens to the new one, and says so', async () => {
    await open();
    await show({ state: 'listening', share: 0.4, old: studies.study.status });
    expect(document.querySelector('.transient-hit').dataset.old).toBe('true');
    expect(document.body.textContent).toContain('Şarkı değişti, yeniden dinliyorum: %40');
    expect(grip('front')).not.toBeNull();
  });
  it('explains an empty channel, one without hits and a failure', async () => {
    await open({ state: 'empty' });
    expect(document.body.textContent).toContain('Bu kanalda ses yok');
    await show({ state: 'still', outline: new Float32Array(20) });
    expect(document.body.textContent).toContain('Bu kanalda vuruş yok');
    await show({ state: 'failed' });
    fireEvent.click(screen.getByText('Yeniden dinle'));
    expect(studies.study.retry).toHaveBeenCalled();
  });
  it('only listens: Efektsiz goes to the running effect and into no setting, and ends with the window', async () => {
    const before = JSON.stringify(settings()), { unmount } = await open();
    fireEvent.click(screen.getByText('Efektsiz'));
    expect(posted).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'before', on: true, gain: expect.closeTo(1.122, 2) }));
    expect(says()).toContain('Efektsiz dinliyorsun.');
    expect([JSON.stringify(settings()), steps()]).toEqual([before, 0]);
    unmount();
    expect(posted).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'before', on: false }));
  });
  it('leads to the Decay of the sampler that is only made shorter', async () => {
    const edit = vi.spyOn(usePanelsStore.getState(), 'handleEditInstrument').mockImplementation(() => {});
    put({ ...DEFAULTS, tail: 90 });
    const one = { id: 'is', name: 'Snare', instrument: { id: 'is', type: 'sample' }, pad: null };
    await open(ready({ mode: 'one', who: ['one'], names: { one: 'Snare' }, facts: { one: fact('one') }, place: { sounds: [one], score: [], part: { players: [{}] } } }));
    fireEvent.click(screen.getByText('Sampler’ı aç'));
    expect(edit).toHaveBeenCalledWith(one.instrument);
  });
});
