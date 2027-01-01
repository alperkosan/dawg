import React from 'react';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Mixer from '@/features/mixer/Mixer';
import InstrumentRow from '@/features/channel_rack/InstrumentRow';
import { TrackHeader } from '@/features/arrangement_v2/components/TrackHeader';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import commandManager from '@/lib/commands/CommandManager';
import { ToastProvider } from '@/providers/ToastProvider';
import { clearMixerHistory, redoMixer, undoMixer, useMixerHistory } from '@/store/mixerHistory';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';

const track = (id, extra = {}) => ({ id, name: id, type: 'track', volume: 0, pan: 0, output: 'master', insertEffects: [], sends: [], ...extra });
const mix = () => { const { soloedChannels, mutedChannels } = useMixerStore.getState(); return { solo: [...soloedChannels].sort().join(), muted: [...mutedChannels].sort().join() }; };
const CTRL = { ctrlKey: true };
const right = (button, more = CTRL) => {
  const event = createEvent.contextMenu(button, { button: 2, ...more });
  fireEvent(button, event);
  return event.defaultPrevented;
};
let platform = 'Win32';

beforeEach(() => {
  platform = 'Win32';
  vi.spyOn(navigator, 'platform', 'get').mockImplementation(() => platform);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(null);
  useLocaleStore.setState({ locale: 'en' });
  useMixerStore.setState({
    mixerTracks: [track('master', { type: 'master', output: null }), track('kick'), track('bass'), track('lead')],
    activeChannelId: 'kick', mutedChannels: new Set(['bass']), soloedChannels: new Set(), monoChannels: new Set(), _effectOperationTimestamps: new Map(),
  });
  clearMixerHistory();
  commandManager.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); useMixerStore.setState({ mutedChannels: new Set(), soloedChannels: new Set() }); });

describe('M and S of the mixer with Ctrl, as in FL Studio', () => {
  const M = (id) => screen.getByRole('button', { name: `Mute: ${id}` }), S = (id) => screen.getByRole('button', { name: `Solo: ${id}` });
  beforeEach(() => render(<ToastProvider><DndProvider backend={HTML5Backend}><Mixer /></DndProvider></ToastProvider>));

  it('a plain click is what it was: solos add up', () => {
    fireEvent.click(S('kick')); fireEvent.click(S('lead'));
    expect(mix()).toEqual({ solo: 'kick,lead', muted: 'bass' });
    fireEvent.click(M('kick'));
    expect(mix().muted).toBe('bass,kick');
  });

  it.each([['S', CTRL], ['M', CTRL], ['S', { metaKey: true }]])('on %s: only this channel, and again: none, with the muted ones as they were', (which, keys) => {
    const button = which === 'S' ? S : M;
    fireEvent.click(S('kick')); fireEvent.click(S('bass'));
    fireEvent.click(button('lead'), keys);
    expect(mix()).toEqual({ solo: 'lead', muted: 'bass' });
    fireEvent.click(button('kick'), keys);
    expect(mix()).toEqual({ solo: 'kick', muted: 'bass' });
    fireEvent.click(button('kick'), keys);
    expect(mix()).toEqual({ solo: '', muted: 'bass' });
  });

  it('from several solos that include it, only this one stays', () => {
    fireEvent.click(S('kick')); fireEvent.click(S('lead')); fireEvent.click(S('kick'), CTRL);
    expect(mix().solo).toBe('kick');
  });

  it('a right click on S ends every solo, and is no step to take back', () => {
    fireEvent.click(S('kick')); fireEvent.click(S('lead'));
    expect(right(S('bass'))).toBe(true);
    expect(mix()).toEqual({ solo: '', muted: 'bass' });
    expect(useMixerHistory.getState().past).toHaveLength(0);
  });

  it('a right click on M lets everything be heard, in one step', () => {
    fireEvent.click(M('master')); fireEvent.click(M('lead')); fireEvent.click(S('kick'));
    clearMixerHistory();
    expect(right(M('kick'))).toBe(true);
    expect(mix()).toEqual({ solo: '', muted: '' });
    expect(useMixerHistory.getState().past).toHaveLength(1);
    act(() => { undoMixer(); });
    expect(mix()).toEqual({ solo: 'kick', muted: 'bass,lead,master' });
    act(() => { redoMixer(); });
    expect(mix()).toEqual({ solo: '', muted: '' });
  });

  it('with nothing muted that is no step either', () => {
    useMixerStore.setState({ mutedChannels: new Set() });
    fireEvent.click(S('kick')); right(M('kick'));
    expect(mix()).toEqual({ solo: '', muted: '' });
    expect(useMixerHistory.getState().past).toHaveLength(0);
  });

  it('without Ctrl a right click changes nothing', () => {
    right(M('kick'), {}); right(S('kick'), {});
    expect(mix()).toEqual({ solo: '', muted: 'bass' });
  });

  it('a Mac makes a right click of Ctrl + click: only this channel, Cmd + right click is all', () => {
    platform = 'MacIntel';
    right(M('kick'));
    expect(mix()).toEqual({ solo: 'kick', muted: 'bass' });
    right(M('kick'), { metaKey: true });
    expect(mix()).toEqual({ solo: '', muted: '' });
  });

  it('the master has no solo: its M only mutes', () => {
    fireEvent.click(M('master'), CTRL);
    expect(mix()).toEqual({ solo: '', muted: 'bass,master' });
  });
});

describe('in the channel rack', () => {
  const channel = (id) => ({ id: `i-${id}`, name: id, type: 'sample', mixerTrackId: id });
  const Rack = () => useInstrumentsStore((s) => s.instruments).map((instrument) => <section key={instrument.id} aria-label={instrument.name}><InstrumentRow instrument={instrument} /></section>);
  const button = (id, which) => [...screen.getByLabelText(id, { selector: 'section' }).querySelectorAll('.instrument-row__ms-btn')].find((b) => b.textContent === which);
  const muted = () => useInstrumentsStore.getState().instruments.filter((i) => i.isMuted).map((i) => i.name).join();
  let before;
  beforeEach(() => {
    before = useInstrumentsStore.getState().instruments;
    useInstrumentsStore.setState({ instruments: [channel('kick'), { ...channel('bass'), isMuted: true }, { ...channel('lead'), isMuted: true }] });
    render(<Rack />);
  });
  afterEach(() => { cleanup(); useInstrumentsStore.setState({ instruments: before }); });

  it('M and S solo one channel alone', () => {
    fireEvent.click(button('kick', 'S')); fireEvent.click(button('lead', 'S'), CTRL);
    expect(mix().solo).toBe('lead');
    fireEvent.click(button('kick', 'M'), CTRL);
    expect(mix().solo).toBe('kick');
    fireEvent.click(button('kick', 'M'), CTRL);
    expect(mix().solo).toBe('');
    expect(muted()).toBe('bass,lead');
  });

  it('a right click on M opens every channel of the rack, in one step', () => {
    fireEvent.click(button('kick', 'S'));
    right(button('kick', 'M'));
    expect([muted(), mix().solo]).toEqual(['', '']);
    expect(mix().muted).toBe('bass'); // that one was muted in the mixer
    act(() => commandManager.undo());
    expect([muted(), mix().solo]).toEqual(['bass,lead', 'kick']);
    act(() => commandManager.redo());
    expect([muted(), mix().solo]).toEqual(['', '']);
  });

  it('a right click on S ends the solos, and without Ctrl M solos as before', () => {
    right(button('kick', 'M'), {}); right(button('lead', 'M'), {});
    expect(mix().solo).toBe('kick,lead');
    right(button('bass', 'S'));
    expect(mix().solo).toBe('');
  });
});

describe('in the arrangement', () => {
  const store = () => useArrangementStore.getState();
  const lanes = () => { const of = (name) => store().arrangementTracks.filter((t) => t[name]).map((t) => t.id).join(); return [of('solo'), of('muted')]; };
  const menu = vi.fn();
  const Lanes = () => useArrangementStore((s) => s.arrangementTracks).map((t, i) => (
    <section key={t.id} aria-label={t.id}><TrackHeader track={t} index={i} onMenu={menu} onUpdate={(u) => store().updateArrangementTrack(t.id, u)} /></section>));
  const button = (id, which) => screen.getByLabelText(id, { selector: 'section' }).querySelector(`.arr-v2-track-btn--${which}`);
  let before, inserts;
  beforeEach(() => {
    menu.mockClear();
    before = store().arrangementTracks;
    inserts = new Map(['a', 'b', 'c'].map((id) => [`arr-${id}`, { setSoloMute() {}, _updateEffectiveMute() { this.silent = this.userMuted || this.soloMuted; } }]));
    useArrangementStore.setState({
      _audioEngine: { mixerInserts: inserts }, _trackChannelMap: new Map(['a', 'b', 'c'].map((id) => [id, `arr-${id}`])),
      arrangementTracks: ['a', 'b', 'c'].map((id) => ({ id, name: id, color: '#fff', muted: id === 'b', solo: false, volume: 1, pan: 0 })),
      history: { ...store().history, past: [], future: [] },
    });
    render(<Lanes />);
  });
  afterEach(() => { cleanup(); useArrangementStore.setState({ arrangementTracks: before, _audioEngine: null, _trackChannelMap: new Map() }); });
  const silent = () => [...inserts].filter(([, insert]) => insert.silent).map(([id]) => id.slice(4)).join();

  it('one track alone, and back to what was muted', () => {
    fireEvent.click(button('a', 'solo')); fireEvent.click(button('c', 'solo'));
    expect(lanes()).toEqual(['a,c', 'b']);
    fireEvent.click(button('c', 'mute'), CTRL);
    expect([lanes(), silent()]).toEqual([['c', 'b'], 'a,b']);
    fireEvent.click(button('c', 'solo'), CTRL);
    expect([lanes(), silent()]).toEqual([['', 'b'], 'b']);
  });

  it('a right click on the mute opens all, in one step that the sound follows', () => {
    fireEvent.click(button('a', 'solo'));
    right(button('a', 'mute'));
    expect([lanes(), silent()]).toEqual([['', ''], '']);
    expect(store().history.past).toHaveLength(1);
    act(() => store().undo());
    expect([lanes(), silent()]).toEqual([['a', 'b'], 'b,c']);
    act(() => store().redo());
    expect([lanes(), silent()]).toEqual([['', ''], '']);
    expect(menu).not.toHaveBeenCalled();
  });

  it('a right click on the solo ends the solos; without Ctrl it is the menu of the track', () => {
    fireEvent.click(button('a', 'solo')); fireEvent.click(button('b', 'solo'));
    right(button('c', 'solo'));
    expect(lanes()).toEqual(['', 'b']);
    right(button('c', 'solo'), {});
    expect(menu).toHaveBeenCalledTimes(1);
  });
});
