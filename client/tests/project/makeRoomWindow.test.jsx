import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MakeRoomUI from '@/components/plugins/make-room/MakeRoomUI';
import { handleWords, trouble, wordsFor, REASONS } from '@/components/plugins/make-room/words';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { pluginRegistry } from '@/config/pluginConfig';
import * as assets from '@/lib/audio/effects/make-room/engine';
import { bringBack, moveFader, shortenKick, step, takeBack } from '@/lib/audio/effects/make-room/advice';
import { workshop } from '@/lib/audio/effects/make-room/MakeRoomEffect';
import { movesInEffect } from '@/lib/automation/targets';
import commandManager from '@/lib/commands/CommandManager';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { EffectService } from '@/lib/services/EffectService';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { translate, useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore as store } from '@/store/useMixerStore';
import * as picture from '../../public/worklets/make-room/picture.js';
import { measure, song } from '../../public/worklets/make-room/work.js';

const SR = 48000, initial = store.getState(), definition = pluginRegistry.MakeRoom, close = vi.fn();
const settings = () => store.getState().mixerTracks[0].insertEffects[0].settings;
const at = [0.3, 0.8, 1.3, 1.8, 2.3].map((t) => Math.round(t * SR));
const kick = new Float32Array(3 * SR);
at.forEach((from) => { for (let i = 0; from + i < kick.length && i < SR / 2; i++) { const t = i / SR; kick[from + i] = 0.6 * Math.sin(2 * Math.PI * (48 * t + 3 * (1 - Math.exp(-t / 0.015)))) * Math.exp(-t / 0.08); } });
const bass = Float32Array.from(kick, (_, i) => 0.35 * Math.sin((2 * Math.PI * 57 * i) / SR));
let take;

/** The running effect as the window knows it. */
function running(status) {
  const views = new Set();
  return { port: { postMessage: vi.fn(), addEventListener() {}, removeEventListener() {}, start() {} }, hold: vi.fn(), attempt: vi.fn(), status, watch(view) { views.add(view); view(this.status); return () => views.delete(view); }, say(next) { this.status = { ...this.status, ...next }; act(() => views.forEach((view) => view(this.status))); } };
}
const Live = ({ node }) => { const fx = store((s) => s.mixerTracks[0].insertEffects[0]); return <WindowFrameContext.Provider value={{ onClose: close, onMaximize: vi.fn(), onMinimize: vi.fn() }}><MakeRoomUI trackId="t" effect={fx} effectNode={node} definition={definition} /></WindowFrameContext.Provider>; };
const press = (key, target = document.querySelector('.room'), more = {}) => act(() => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); Object.defineProperty(e, 'target', { value: target }); ShortcutManager.handleKeyDown(e); });
const ready = () => ({ state: 'ready', take, kicks: ['k'], candidates: [{ id: 'k', name: 'Kick', kick: true, level: 0 }, { id: 'p', name: 'Punch', kick: false, level: -9 }], place: { song: { clips: [], openId: 'a', bpm: 120, tracks: [], instruments: [], patterns: {} }, kicks: [], laid: null }, laid: null });

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(720);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(440);
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  vi.spyOn(assets, 'engine').mockImplementation(async () => picture);
  vi.spyOn(workshop, 'run').mockImplementation(async (task, data) => ({ measure: () => measure(data), forget: () => null }[task]()));
  take ||= { id: 'main', rate: SR, bass, kick, ...song({ id: 'main', rate: SR, bass, kick }) };
  useLocaleStore.setState({ locale: 'tr' });
  commandManager.clear();
  store.setState({ mixerTracks: [{ id: 't', type: 'track', name: 'Bas', volume: -3, insertEffects: [{ id: 'fx', type: 'MakeRoom', settings: { ...definition.defaultSettings, ...take.found.settings, level: undefined } }] }] });
});
afterEach(() => { cleanup(); store.setState(initial); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** With passages, as the effect gives them. */
const open = async () => {
  const status = ready(), laid = { passages: [{ key: 'x', line: 'a', at: 0, from: 0, to: 6 }], where: { a: ['x'] }, lengths: { a: 6 } };
  status.place.laid = status.laid = laid;
  const node = running(status);
  render(<Live node={node} />);
  await waitFor(() => expect(document.querySelector('.room-net')).toBeTruthy(), { timeout: 5000 });
  return node;
};

describe('the window', () => {
  it('says what it is doing, whom it listens to, and how many hits are clear', async () => {
    await open();
    expect(screen.getByRole('status').textContent).toMatch(/kick/i);
    expect(document.querySelector('.room-whom').textContent).toBe('Kick');
    expect(document.querySelector('.room-net').textContent).toMatch(/^Net vuruş \d+ \/ 5$/);
    expect(document.querySelectorAll('.room-island')).toHaveLength(5);
    expect(document.querySelector('.room-island').title).toMatch(/^1\. vuruş: kick basın \d+ dB (üstünde|altında)/);
    const handle = screen.getByRole('slider');
    expect(handle.getAttribute('aria-valuetext')).toMatch(/dB, 0,\d+ sn|çekilmiyor/);
  });

  it('moves with the arrow keys, in one step, and forgets it again', async () => {
    await open();
    const before = settings().depth, handle = screen.getByRole('slider');
    press('ArrowDown', handle);
    press('ArrowDown', handle);
    press('ArrowRight', handle);
    expect(settings()).toMatchObject({ own: true, depth: before + 1 });
    expect(commandManager.history).toHaveLength(1);
    press('z', document.querySelector('.room'), { ctrlKey: true });
    expect(settings().own).toBe(false);
    press('z', document.querySelector('.room'), { ctrlKey: true, shiftKey: true });
    expect(settings()).toMatchObject({ own: true, depth: before + 1 });
    fireEvent.click(screen.getByText('Önerilene dön'));
    expect(settings().own).toBe(false);
  });

  it('compares with before at the same loudness, never left on by a closed window', async () => {
    const node = await open(), before = () => node.port.postMessage.mock.calls.map(([m]) => m).filter((m) => m.type === 'before').at(-1);
    fireEvent.click(screen.getByText('Önce'));
    expect(before()).toMatchObject({ on: true });
    expect(before().gain).toBeGreaterThan(0.3);
    expect(document.querySelector('.room-handle')).toBeNull();
    press('b');
    expect(before().on).toBe(false);
    press('b');
    cleanup();
    expect(before().on).toBe(false);
  });

  it('lets a person choose the kicks, and itself again', async () => {
    await open();
    fireEvent.click(document.querySelector('.room-whom'));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Punch' }));
    expect(settings().kicks).toEqual(['k', 'p']);
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Kendisi bulsun' }));
    expect(settings().kicks).toEqual([]);
    press('Escape');
    expect(close).not.toHaveBeenCalled();
    press('Escape');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('says in one sentence why there is nothing to do', () => {
    const node = running({ state: 'listening', kicks: [], candidates: [] });
    render(<Live node={node} />);
    for (const state of REASONS) {
      node.say({ state, kicks: [], candidates: [], take: null });
      expect(screen.getByRole('status').textContent).toBe(translate(`room.none.${state}`));
      expect(document.querySelector('.room-handle')).toBeNull();
    }
  });
});

describe('the words', () => {
  const found = (state, depth = 0, advice = {}, more = {}) => ({ state, advice, settings: { depth, back: 0.16, align: 0, ...more }, facts: { eaten: 0.2, both: 20, rings: 0, reached: 7 } });
  const heard = (over = 7, tail = 0) => ({ over, tail });
  const base = { heard: heard(), own: false, can: { shorten: true }, often: 0.5, before: false, changed: false, compressor: false, locale: 'tr' };
  const cases = [
    ...['silent', 'alone', 'same', 'apart', 'fine', 'fades', 'against', 'ring', 'quiet', 'room'].map((state) => ({ found: found(state) })),
    { found: found('room', 6) }, { found: found('room', 6, { lower: { by: 2 } }) }, { found: found('room', 6, { shorten: {} }, { align: 1 }) }, { found: found('ring', 0, { shorten: {} }) }, { found: found('ring', 0, { shorten: {} }), can: {} },
    { found: found('quiet', 0, { raise: { by: 4.5 } }) }, { found: found('against', 0, { flip: { lost: 3 } }) }, { found: found('fades', 0, {}, { align: 1 }) }, { found: found('fine'), changed: true }, { found: found('room', 6), before: true }, { found: found('room', 6), compressor: true },
    ...[[6, 0.48, 7], [16, 0.16, 2], [6, 0.16, 2], [12, 0.16, 12], [6, 0.3, 7, 4]].map(([depth, back, over, tail = 0]) => ({ found: found('room', 6), own: true, heard: heard(over, tail), settings: { depth, back, align: 0 } })),
  ];

  it('has every sentence in both languages, with all its numbers', () => {
    for (const locale of ['tr', 'en']) {
      useLocaleStore.setState({ locale });
      for (const c of cases) {
        const said = wordsFor({ ...base, settings: c.found.settings, ...c, locale }), all = [said.title, ...said.text, ...(said.offer ? [said.offer.title, said.offer.note] : []), [trouble(c.found)], handleWords(c.found.settings, locale)];
        for (const [key, values] of all) expect(translate(key, values), `${locale} ${key}`).not.toMatch(/room\.\w|\{|undefined|NaN/);
      }
      for (const why of REASONS) for (const key of [`room.none.${why}`, `room.noneText.${why}`]) expect(translate(key)).not.toBe(key);
    }
  });

  it('only proposes what the kick channel allows', () => {
    const ring = found('ring', 0, { shorten: {} });
    expect(wordsFor({ ...base, found: ring, settings: ring.settings }).offer.does).toBe('shorten');
    expect(wordsFor({ ...base, found: ring, settings: ring.settings, can: {} }).offer).toBeUndefined();
  });
});

describe('a proposal', () => {
  it('is one step on the list of the studio, on the channel it names', () => {
    moveFader('fx', 't', 4.5);
    expect(store.getState().mixerTracks[0].volume).toBe(1.5);
    const update = vi.fn((id, values) => useInstrumentsStore.setState((s) => ({ instruments: s.instruments.map((i) => (i.id === id ? { ...i, ...values } : i)) })));
    useInstrumentsStore.setState({ instruments: [{ id: 'kick', type: 'sample' }], updateInstrument: update });
    shortenKick('fx', { change: { kick: { envelopeEnabled: true, attack: 0, decay: 230, sustain: 0, release: 30 } } });
    expect(commandManager.history).toHaveLength(2);
    step('other', 'x', () => {}, () => {});
    expect(takeBack('fx')).toBe(true); // also when something else was done after it
    expect(useInstrumentsStore.getState().instruments[0].envelopeEnabled).toBe(false);
    expect(takeBack('fx')).toBe(true);
    expect(store.getState().mixerTracks[0].volume).toBe(-3);
    expect(takeBack('fx')).toBe(false);
    expect(bringBack('fx')).toBe(true);
    expect(store.getState().mixerTracks[0].volume).toBe(1.5);
    expect(commandManager.history).toHaveLength(2);
  });
});

describe('the project', () => {
  it('keeps everything through saving, and what a later version wrote', () => {
    const mine = { depth: 7.5, back: 0.21, own: true, flip: true, kicks: ['k'], found: ['p'], top: 133, bottom: 0, hit: -7.2, align: 1, version: 1, later: { a: [1] } };
    store.setState({ mixerTracks: [{ id: 'master', type: 'master', insertEffects: [] }, { id: 't', type: 'track', name: 'Bas', volume: 0, pan: 0, insertEffects: [{ id: 'fx', type: 'MakeRoom', settings: mine }] }] });
    const file = JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState()));
    expect(file.mixer.tracks.find((t) => t.id === 't').insertEffects[0].settings).toEqual(mine);
  });

  it('lets a song move only how much', () => {
    const node = { workletNode: { parameters: new Map([['depth', {}]]) } };
    expect(Object.keys(definition.defaultSettings).filter((key) => movesInEffect(key, node))).toEqual(['depth']);
  });
});
