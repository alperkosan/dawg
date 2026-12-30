import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MakeRoomUI from '@/components/plugins/make-room/MakeRoomUI';
import { Listening } from '@/components/plugins/make-room/Listening';
import { note, standing, takeOne } from '@/components/plugins/make-room/steps';
import { REASONS, reasonFor, rowsFor } from '@/components/plugins/make-room/words';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { pluginRegistry } from '@/config/pluginConfig';
import { bringBack, moveFader, shortenKick, step, takeBack } from '@/lib/audio/effects/make-room/advice';
import { workshop } from '@/lib/audio/effects/make-room/MakeRoomEffect';
import { movesInEffect } from '@/lib/automation/targets';
import commandManager from '@/lib/commands/CommandManager';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { EffectService } from '@/lib/services/EffectService';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { translate, useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore as store } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { result, song } from '../../public/worklets/make-room/work.js';

const SR = 48000, initial = store.getState(), player = usePlaybackStore.getState(), definition = pluginRegistry.MakeRoom, close = vi.fn();
const settings = () => store.getState().mixerTracks[0].insertEffects[0].settings;
const at = [0.3, 0.8, 1.3, 1.8, 2.3].map((t) => Math.round(t * SR));
const kick = new Float32Array(3 * SR);
at.forEach((from) => { for (let i = 0; from + i < kick.length && i < SR / 2; i++) { const t = i / SR; kick[from + i] = 0.6 * Math.sin(2 * Math.PI * (48 * t + 3 * (1 - Math.exp(-t / 0.015)))) * Math.exp(-t / 0.08); } });
const bass = Float32Array.from(kick, (_, i) => 0.35 * Math.sin((2 * Math.PI * 57 * i) / SR));
let take, sounding;

/** The running effect as the window knows it. */
function running(status) {
  const views = new Set();
  return { port: { postMessage: vi.fn(), addEventListener() {}, removeEventListener() {}, start() {} }, hold: vi.fn(), attempt: vi.fn(), status, watch(view) { views.add(view); view(this.status); return () => views.delete(view); }, say(next) { this.status = { ...this.status, ...next }; act(() => views.forEach((view) => view(this.status))); } };
}
const Live = ({ node }) => { const fx = store((s) => s.mixerTracks[0].insertEffects[0]); return <WindowFrameContext.Provider value={{ onClose: close, onMaximize: vi.fn(), onMinimize: vi.fn() }}><MakeRoomUI trackId="t" effect={fx} effectNode={node} definition={definition} /></WindowFrameContext.Provider>; };
const press = (key, target = document.querySelector('.room'), more = {}) => act(() => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); Object.defineProperty(e, 'target', { value: target }); ShortcutManager.handleKeyDown(e); });
const slider = () => screen.getByRole('slider', { name: translate('room.question') });
const row = (moment) => document.querySelector(`.room-row[data-moment=${moment}]`);
const ready = () => {
  const laid = { passages: [{ key: 'x', line: 'a', at: 0, from: 0, to: 6 }], where: { a: ['x'] }, lengths: { a: 6 } };
  return { state: 'ready', take, laid, basses: [], suits: [], kicks: ['k'], candidates: [{ id: 'k', track: 'k', name: 'Kick', kick: true, level: 0 }, { id: 'p', track: 'p', name: 'Punch', kick: false, level: -9 }], place: { song: { clips: [], openId: 'a', bpm: 120, tracks: [], instruments: [], patterns: {} }, kicks: [], laid } };
};
const open = async (more = {}) => {
  const node = running({ ...ready(), ...more });
  render(<Live node={node} />);
  await waitFor(() => expect(row('hit')).toBeTruthy(), { timeout: 5000 });
  return node;
};
const befores = (node) => node.port.postMessage.mock.calls.map(([m]) => m).filter((m) => m.type === 'before');

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(720);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(440);
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  sounding = { instruments: new Map(), mixerInserts: new Map(['master', 't', 'k', 'other'].map((id) => [id, { gain: null, soloMuted: false, setGain(v) { this.gain = v; }, setSoloMute(v) { this.soloMuted = v; }, setMute() {}, _updateEffectiveMute() {} }])) };
  vi.spyOn(AudioEngineGlobal, 'get').mockImplementation(() => sounding);
  vi.spyOn(workshop, 'run').mockImplementation(async (task, data) => ({ result: () => result(data), forget: () => null }[task]()));
  take = { id: 'main', rate: SR, bass, kick, ...song({ id: 'main', rate: SR, bass, kick }) };
  useLocaleStore.setState({ locale: 'tr' });
  // The song starts and stands as the store says
  usePlaybackStore.setState({ isPlaying: false, matchModeToWindow: async () => {}, jumpToStep: vi.fn(async () => {}), togglePlayPause: vi.fn(async () => usePlaybackStore.setState((s) => ({ isPlaying: !s.isPlaying }))), handleStop: vi.fn(async () => usePlaybackStore.setState({ isPlaying: false })) });
  commandManager.clear();
  store.setState({ soloedChannels: new Set(), mutedChannels: new Set(), mixerTracks: [{ id: 't', type: 'track', name: 'Bas', volume: -3, insertEffects: [{ id: 'fx', type: 'MakeRoom', settings: { ...definition.defaultSettings, ...take.found.settings, level: undefined } }] }, { id: 'k', name: 'Kick', insertEffects: [] }, { id: 'other', name: 'Other', insertEffects: [] }] });
});
afterEach(() => { cleanup(); store.setState(initial); usePlaybackStore.setState(player); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the window', () => {
  it('has a row for each moment, whom it listens to, and says what is left to do', async () => {
    await open();
    expect(row('hit').textContent).toMatch(/^Kick vurunca/);
    expect(row('after').textContent).toMatch(/^Vuruştan sonra/);
    expect(row('song')).toBeNull(); // only when something is to be done there
    expect(document.querySelector('.room-summary').textContent).toMatch(/Hazır|iş kaldı/);
    expect(document.querySelector('button.room-from').textContent).toBe('Kick');
    expect(slider().getAttribute('aria-valuetext')).toMatch(/Kick|Bas/);
    expect(document.querySelector('.room-stage canvas').getAttribute('aria-label')).toContain(row('hit').querySelector('p').textContent);
  });

  it('moves with the arrow keys, in one step, and forgets it again', async () => {
    await open();
    const before = settings().depth, control = slider();
    fireEvent.keyDown(control, { key: 'ArrowRight' });
    fireEvent.keyDown(control, { key: 'ArrowRight' });
    expect(settings().own).toBe(true);
    expect(settings().depth).toBeGreaterThan(before + 1);
    expect(commandManager.history).toHaveLength(1);
    const there = settings().depth;
    press('z', document.querySelector('.room'), { ctrlKey: true });
    expect(settings().own).toBe(false);
    press('z', document.querySelector('.room'), { ctrlKey: true, shiftKey: true });
    expect(settings()).toMatchObject({ own: true, depth: there });
    fireEvent.click(screen.getByText('Önerilene dön'));
    expect(settings().own).toBe(false);
  });

  it('is pulled with the pointer as one step, and lands on the proposal when it comes close', async () => {
    await open();
    const control = slider(), proposed = Math.round((take.found.settings.depth / 16) * 100);
    fireEvent.change(control, { target: { value: '80' } });
    fireEvent.change(control, { target: { value: '90' } });
    expect(commandManager.history).toHaveLength(0); // it is still held
    fireEvent.pointerUp(control);
    expect(commandManager.history).toHaveLength(1);
    expect(settings().depth).toBeCloseTo(14.4, 1);
    fireEvent.change(control, { target: { value: `${proposed + 1}` } });
    fireEvent.pointerUp(control);
    expect(settings().own).toBe(false);
  });

  it('compares with how it was, only for the ear, and never longer than the song plays or the window is open', async () => {
    const node = await open(), saved = JSON.stringify(store.getState().mixerTracks);
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: 'Efektsiz' })); });
    expect(usePlaybackStore.getState().isPlaying).toBe(true);
    expect(befores(node).at(-1)).toMatchObject({ on: true });
    expect(befores(node).at(-1).gain).toBeGreaterThan(0.3);
    expect(document.querySelector('.room-summary').textContent).toBe('Efektsiz dinliyorsun');
    expect(slider().disabled).toBe(true);
    expect(JSON.stringify(store.getState().mixerTracks)).toBe(saved);
    await act(async () => { await usePlaybackStore.getState().handleStop(); });
    expect(befores(node).at(-1).on).toBe(false);
    expect(slider().disabled).toBe(false);
    await act(async () => { press('b'); });
    expect(befores(node).at(-1).on).toBe(true);
    cleanup();
    expect(befores(node).at(-1).on).toBe(false);
  });

  it('lets a person choose the kicks, and itself again', async () => {
    await open();
    fireEvent.click(document.querySelector('button.room-from'));
    expect(screen.getByRole('dialog').textContent).toContain('Kendim buldum');
    fireEvent.click(screen.getByLabelText('Punch'));
    expect(settings().kicks).toEqual([]); // nothing before it is confirmed
    fireEvent.click(screen.getByText('Tamam'));
    expect(settings().kicks).toEqual(['k', 'p']);
    fireEvent.click(document.querySelector('button.room-from'));
    fireEvent.click(screen.getByText('Kendisi bulsun'));
    expect(settings().kicks).toEqual([]);
    fireEvent.click(document.querySelector('button.room-from'));
    fireEvent.keyDown(screen.getByLabelText('Punch'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(close).not.toHaveBeenCalled();
    press('Escape');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('says in one sentence why there is nothing to do', () => {
    const node = running({ state: 'listening', kicks: [], candidates: [], basses: [], suits: [] });
    render(<Live node={node} />);
    for (const state of REASONS.filter((r) => !['off', 'silent', 'same', 'apart'].includes(r))) {
      node.say({ state, kicks: [], candidates: [], take: null });
      expect(screen.getByRole('status').textContent).toContain(translate(`room.none.${state}`));
      expect(row('hit')).toBeNull();
    }
    node.say({ state: 'onkick', basses: [{ id: 'b', name: 'Finger Bass' }, { id: 'c', name: 'Sub', taken: true }] });
    expect([...document.querySelectorAll('.room-job')].map((b) => b.textContent)).toEqual(['Finger Bass kanalına taşı']);
  });
});

describe('the words', () => {
  const limits = { over: 5.5, tail: 1.75, push: -1 };
  const heard = (over = 7, covered = 0, eaten = 0) => ({ over, eaten, limits, hits: Array.from({ length: 4 }, () => ({ meets: true, covered })) });
  const found = (state, depth = 0, advice = {}, more = {}) => ({ state, advice, settings: { depth, back: 0.16, align: 0, flip: false, ...more } });
  const base = { now: heard(), dry: heard(2), own: false, can: { shorten: true, fader: true }, locale: 'tr' };
  const rows = (f, more = {}) => rowsFor({ ...base, found: f, settings: f.settings, ...more });
  const kickStep = { made: { was: { found: found('ring', 0, { shorten: {} }), dry: heard(6.5) } } }, faderStep = { made: { fader: { before: 0, after: -1.5 } } };
  const cases = [
    rows(found('fine')), rows(found('room', 6)), rows(found('room', 6, { lower: { by: 2 } })), rows(found('quiet', 0, { raise: { by: 4.5 } })), rows(found('room', 6, { lower: { by: 2 } }), { can: { shorten: true, fader: false } }),
    rows(found('ring', 0, { shorten: {} })), rows(found('ring', 0, { shorten: {} }), { can: { shorten: false, fader: true } }), rows(found('against', 0, { flip: { lost: 3 } })), rows(found('fine', 0, {}, { flip: true })), rows(found('room', 6), { compressor: true }),
    rows(found('fades', 0, {}, { align: 1 }), { dry: heard(7, 0, 5) }), rows(found('room', 1.5), { steps: { kick: kickStep, first: kickStep }, first: kickStep.made.was }), rows(found('fine'), { steps: { kick: kickStep, first: kickStep }, first: kickStep.made.was }), rows(found('fine'), { steps: { sound: kickStep, first: kickStep }, first: kickStep.made.was }), rows(found('room', 6), { steps: { fader: faderStep, first: faderStep } }),
    ...[[2, 0], [4.5, 3], [12, 12], [8, 9], [7, 6]].map(([over, depth]) => rows(found('room', 6), { own: true, now: heard(over), settings: { ...found('room', 6).settings, depth } })),
    rows(found('room', 6), { own: true, now: heard(12, 200), settings: { ...found('room', 6).settings, depth: 15 } }),
    ...[2, 7].flatMap((over) => [{}, { kick: kickStep, first: kickStep }, { fader: faderStep }].map((steps) => rows(found('room', 6, { shorten: {} }), { old: true, dry: heard(over), steps }))),
  ];

  it('has every sentence in both languages, with all its numbers', () => {
    for (const locale of ['tr', 'en']) {
      useLocaleStore.setState({ locale });
      for (const said of cases) for (const { text, job } of Object.values(said).filter(Boolean)) for (const [key, values] of [...text, ...(job ? [job.title] : [])]) expect(translate(key, values), `${locale} ${key}`).not.toMatch(/room\.\w|\{|undefined|NaN/);
      for (const state of REASONS) for (const more of [{}, { candidates: [{}], blocked: true, basses: [{ id: 'b', name: 'B' }] }, { basses: [{ id: 'b', taken: true }] }]) {
        const status = ['silent', 'same', 'apart'].includes(state) ? { state: 'ready', take: { found: { state } } } : { state }, reason = reasonFor({ ...status, ...more }, state === 'off');
        for (const [key, values] of [reason.title, reason.text]) expect(translate(key, values), `${locale} ${key}`).not.toMatch(/room\.\w|\{/);
      }
    }
  });

  it('only proposes what the channels allow', () => {
    const ring = found('ring', 0, { shorten: {} }), loud = found('room', 6, { lower: { by: 1 } });
    expect(rows(ring).after.job.does).toBe('shorten');
    expect(rows(ring, { can: { shorten: false, fader: true } }).after.job).toBeUndefined();
    expect(rows(loud).song.job.by).toBe(-1);
    expect(rows(loud, { can: { shorten: true, fader: false } }).song.job).toBeUndefined(); // automation moves that fader
  });

  it('does not raise a bass that another channel carries with it', () => {
    const weak = found('quiet', 0, { raise: { by: 6 } });
    expect(rows(weak).song.job.by).toBe(6);
    const { song: shared } = rows(weak, { other: 'Sub' });
    expect(shared.job).toBeUndefined();
    for (const locale of ['tr', 'en']) { useLocaleStore.setState({ locale }); expect(translate(...shared.text[0])).toMatch(/Sub/); }
    expect(rows(found('room', 6, { lower: { by: 1 } }), { other: 'Sub' }).song.job.by).toBe(-1);
  });

  it('puts the way back beside what caused it', () => {
    const far = rows(found('room', 6), { own: true, now: heard(12, 200), settings: { ...found('room', 6).settings, depth: 15 }, steps: { kick: kickStep, first: kickStep }, first: kickStep.made.was });
    expect(far.hit.text[0][0]).toBe('room.at.late'); // the control has gone too far, and its row says so
    expect(far.after.text[0][0]).toBe('room.after.cutOnly');
    expect(far.after.back).toBe('kick');
  });

  it('gives nobody a job while the song is heard as it was', () => {
    const old = rows(found('ring', 0, { shorten: {}, raise: { by: 3 } }), { old: true });
    expect(Object.values(old).every((r) => r.mark !== 'job')).toBe(true);
  });
});

describe('a step', () => {
  const kicks = () => useInstrumentsStore.getState().instruments;
  beforeEach(() => useInstrumentsStore.setState({ instruments: [{ id: 'kick', type: 'sample' }], updateInstrument: (id, values) => useInstrumentsStore.setState((s) => ({ instruments: s.instruments.map((i) => (i.id === id ? { ...i, ...values } : i)) })) }));
  const change = { kick: { envelopeEnabled: true, attack: 0, decay: 230, sustain: 0, release: 30 } };

  it('is one on the list of the studio, on the channel it names', () => {
    moveFader('fx', 't', 4.5);
    expect(store.getState().mixerTracks[0].volume).toBe(1.5);
    const project = JSON.stringify(kicks());
    shortenKick('fx', { change });
    expect(commandManager.history).toHaveLength(2);
    step('other', 'x', () => {}, () => {});
    expect(takeBack('fx')).toBe(true); // also when something else was done after it
    expect(JSON.stringify(kicks())).toBe(project); // nothing of it stays behind
    expect(takeBack('fx')).toBe(true);
    expect(store.getState().mixerTracks[0].volume).toBe(-3);
    expect(takeBack('fx')).toBe(false);
    expect(bringBack('fx')).toBe(true);
    expect(store.getState().mixerTracks[0].volume).toBe(1.5);
    expect(commandManager.history).toHaveLength(2);
  });

  it('stands only as long as the project still has it', () => {
    const cutKick = note(shortenKick('fx', { change }), { after: change, before: { kick: {} } }), fader = note(moveFader('fx', 't', -1), { fader: { trackId: 't', before: -3, after: -4 } });
    expect(standing('fx')).toMatchObject({ kick: cutKick, fader, first: cutKick });
    expect(standing('another').first).toBeUndefined();
    store.setState((s) => ({ mixerTracks: s.mixerTracks.map((t) => (t.id === 't' ? { ...t, volume: 0 } : t)) }));
    expect(standing('fx').fader).toBeUndefined(); // the fader was moved in the mixer
    useInstrumentsStore.getState().updateInstrument('kick', { decay: 500 });
    expect(standing('fx').kick).toBeUndefined(); // and the kick changed in its own window
    useInstrumentsStore.getState().updateInstrument('kick', { decay: 230 });
    expect(takeOne(cutKick)).toBe(true);
    expect(commandManager.history).toEqual([fader]);
    expect(commandManager.redoStack).toEqual([cutKick]);
    expect(takeOne(cutKick)).toBe(false);
  });
});

describe('what only the window hears', () => {
  const instrument = () => ({ data: { decay: 230 }, setBuffer: vi.fn() }), quiet = () => [...sounding.mixerInserts].filter(([, m]) => m.soloMuted).map(([id]) => id);
  const start = () => { const node = running({}), ended = vi.fn(); sounding.instruments.set('kick', instrument()); useInstrumentsStore.setState({ instruments: [{ id: 'kick', decay: 230 }] }); usePlaybackStore.setState({ isPlaying: true }); return { node, ended, ears: new Listening(node, 't', 'fx', ended) }; };
  const old = { gain: 1, kicks: { kick: { decay: 400 } }, fader: { trackId: 't', volume: 0 } };

  it('lends the old kick and the old fader, and gives back what the project says by then', () => {
    const { ears, node } = start(), kick = sounding.instruments.get('kick');
    ears.before(old);
    expect(kick.data.decay).toBe(400);
    expect(kick.onLoan).toBe(true); // a file made now must not take it for the project's
    expect(sounding.mixerInserts.get('t').gain).toBe(1);
    useInstrumentsStore.setState({ instruments: [{ id: 'kick', decay: 300 }] }); // edited meanwhile
    ears.before(null);
    expect(kick.data.decay).toBe(300);
    expect(kick.onLoan).toBe(false);
    expect(sounding.mixerInserts.get('t').gain).toBeCloseTo(10 ** (-3 / 20));
    expect(befores(node).at(-1).on).toBe(false);
  });

  it.each([['the song stops', () => usePlaybackStore.setState({ isPlaying: false })], ['the effect goes away', () => store.setState((s) => ({ mixerTracks: s.mixerTracks.map((t) => ({ ...t, insertEffects: [] })) }))], ['another window wants to listen', () => new Listening(running({}), 'k', 'fx2', vi.fn()).only(['k'])]])('ends when %s', (_, happens) => {
    const { ears, ended } = start();
    ears.before(old);
    ears.only(['t', 'k']);
    expect(quiet()).toEqual(['other']);
    happens();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(sounding.instruments.get('kick').data.decay).toBe(230);
    expect(ears.alone).toBeNull();
  });

  it('gives everything back when one part of it fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ears, node, ended } = start();
    ears.only(['t', 'k']);
    sounding.instruments.set('bad', { data: {}, updateParameters: () => { throw new Error('no'); } });
    ears.before({ ...old, kicks: { ...old.kicks, bad: { pads: [] } } });
    expect(ended).toHaveBeenCalled();
    expect(quiet()).toEqual([]);
    expect(sounding.instruments.get('kick').data.decay).toBe(230);
    expect(befores(node).every((m) => !m.on)).toBe(true);
  });

  it('leaves the solo and the mute of the mixer to the mixer', () => {
    const { ears } = start();
    store.setState({ soloedChannels: new Set(['other']) });
    ears.only(['t', 'k']);
    expect(quiet()).toEqual(['other']);
    ears.only(null);
    expect(quiet()).toEqual(['t', 'k']);
    expect([...store.getState().soloedChannels]).toEqual(['other']);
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
