import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useMixerStore as store } from '@/store/useMixerStore';
import { pluginRegistry } from '@/config/pluginConfig';
import { EffectService } from '@/lib/services/EffectService';
import commandManager from '@/lib/commands/CommandManager';
import { followTransport, setLiveTiming } from '@/lib/audio/effects/songTempo';
import { canFit, connect, fresh } from '@/components/plugins/kit/result/session';
import { Capture, grid } from '@/components/plugins/kit/result/capture';
import { usePlugin } from '@/components/plugins/kit/usePlugin';
import Compressor from '@/components/plugins/effects/AdvancedCompressorUI_V2';

const initial = store.getState();
const definition = pluginRegistry.Compressor;
const effect = () => store.getState().mixerTracks[0].insertEffects[0];
const settings = () => effect().settings;
const track = { id: 't', type: 'track', name: 'Drums' };
let node, workers, taps, clock, view, state, dispose;
const chunk = (frame = 0, used = 4000) => ({
  type: 'insertInput', frame, used, data: new Float32Array(used * 4).fill(0.25),
});
const feed = (...args) => taps.forEach(fn => fn({ data: chunk(...args) }));
const result = (threshold = -32) => ({
  a: { topDb: -3, lufs: -15, main: [] }, goal: { drop: 2 }, params: { ...settings(), threshold, ratio: 6 }, level: -2,
});

beforeEach(() => {
  workers = [];
  taps = new Set();
  vi.stubGlobal('Worker', class {
    constructor() { workers.push(this); }
    postMessage = vi.fn();
    terminate = vi.fn();
    reply(data) { this.onmessage({ data }); }
  });
  node = { context: { sampleRate: 1000 }, port: {
    postMessage: vi.fn(), addEventListener: (_, fn) => taps.add(fn), removeEventListener: (_, fn) => taps.delete(fn),
  } };
  clock = { bpm: 120, isPlaying: true, _playbackStartTime: 0, _playbackStartTick: 0, ppq: 96, on() {} };
  followTransport(clock);
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  const fx = { id: 'fx', type: 'Compressor', settings: { ...definition.defaultSettings } };
  store.setState({ mixerTracks: [{ ...track, insertEffects: [fx] }] });
  view = next => { state = next; };
});

afterEach(() => {
  dispose?.();
  dispose = null;
  cleanup();
  commandManager.clear();
  store.setState(initial);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('fits once on an actual bare add, without opening a window, then releases the tap', async () => {
  store.setState({ mixerTracks: [{ ...track, insertEffects: [] }] });
  vi.spyOn(EffectService, 'addEffect').mockResolvedValue('fx');
  vi.spyOn(EffectService, 'getEffectNode').mockReturnValue(node);
  store.getState().handleMixerEffectAdd('t', 'Compressor');
  await vi.waitFor(() => expect(taps.size).toBe(1));
  expect(canFit(effect())).toBe(true);
  feed();
  expect(workers[0].postMessage.mock.calls[0][0].action).toBe('auto');
  workers[0].reply(result());
  expect(settings().threshold).toBe(-32);
  expect(canFit(effect())).toBe(false);
  expect(taps.size).toBe(0);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});

it.each(['saved', 'edited', 'preset'])('never fits %s settings, including an edit while solving', mode => {
  if (mode !== 'saved') fresh.add(settings());
  if (mode === 'preset') effect().presetId = 'factory';
  dispose = connect(store, 't', 'fx', node, view);
  feed(0, 500);
  workers[0].reply(result(-20));
  feed(500, 3500);
  if (mode === 'edited') store.getState().handleMixerEffectChange('t', 'fx', 'threshold', -14);
  const expected = settings();
  for (let i = 0; i < 3; i++) workers[0].reply(result());
  expect(settings()).toBe(expected);
  expect(commandManager.history).toHaveLength(0);
});

it('remembers a click before any result and commits one step to both histories', () => {
  const hook = renderHook(() => {
    const fx = store(s => s.mixerTracks[0].insertEffects[0]);
    return usePlugin({ trackId: 't', effect: fx, definition });
  });
  view.checkpoint = hook.result.current.checkpoint;
  const before = settings();
  dispose = connect(store, 't', 'fx', node, view);
  state.send('keep', undefined, 'bite');
  feed(0, 500);
  const worker = workers[0];
  worker.reply(result(-20));
  expect(worker.postMessage.mock.lastCall[0]).toMatchObject({ action: 'keep', kind: 'bite' });
  act(() => worker.reply(result()));
  expect(commandManager.history).toHaveLength(1);
  expect(settings().threshold).toBe(-32);
  act(() => hook.result.current.undo());
  expect(settings()).toEqual(before);
  act(() => hook.result.current.redo());
  expect(settings().threshold).toBe(-32);
  act(() => commandManager.undo());
  expect(settings()).toEqual(before);
});

it('coalesces drag previews, cancels stale replies and keeps previews out of the store', () => {
  dispose = connect(store, 't', 'fx', node, view);
  feed(0, 500);
  const worker = workers[0];
  worker.reply(result(-20));
  for (let i = 1; i <= 50; i++) state.send('preview', { drop: i / 10 }, 'clean');
  worker.reply(result());
  worker.reply(result(-27));
  expect(settings().threshold).toBe(-20);
  expect(state.preview.threshold).toBe(-27);
  state.send('keep', { drop: 5 }, 'clean');
  worker.reply(result(-28));
  expect(settings().threshold).toBe(-28);
  expect(commandManager.history).toHaveLength(1);
  state.send('before', true);
  expect(node.port.postMessage.mock.lastCall[0]).toMatchObject({ before: true, gain: 10 ** (-2 / 20) });
  state.send('before', false);
  expect(node.port.postMessage.mock.lastCall[0]).toEqual({ type: 'audition' });
});

it('falls back to the knob window on a Worker error', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  render(<Compressor trackId="t" effect={effect()} definition={definition} effectNode={node} />);
  expect(screen.getByText(/çal, dinlesin|play to listen/)).toBeTruthy();
  expect(screen.queryByText(/Threshold|Eşik/)).toBeNull();
  act(() => feed(0, 500));
  act(() => workers[0].onerror());
  expect(screen.getByText(/Threshold|Eşik/, { selector: '.fp-label' })).toBeTruthy();
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});

it('renders two named sliders, takes fine keyboard steps and shows the preview in Detail', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.useFakeTimers();
  try {
    const hit = { kind: 'snare', index: 0, t: 0, k: 0, peakDb: -2, gap: 0.5 };
    const picture = {
      ...result(), a: { topDb: -2, main: [hit], hits: [hit], duration: 0.5, envelope: [0.8, 0.5] },
      goal: { hit: 0, after: 0, drop: 2, lift: 0, time: 0.2 }, kind: 'clean',
      peaks: [-4], drop: 2, lift: 0, before: -20, clock: { bpm: 120, bar: 4, beats: 0 },
    };
    render(<Compressor trackId="t" effect={effect()} definition={definition} effectNode={node} />);
    fireEvent.click(screen.getByRole('radio', { name: /Isırgan|Biting/ }));
    act(() => feed(0, 500));
    const worker = workers[0];
    act(() => worker.reply(picture));
    expect(worker.postMessage.mock.lastCall[0].kind).toBe('bite');
    act(() => worker.reply({ ...picture, kind: 'bite' }));
    expect(screen.getAllByRole('slider')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Ayrıntı|Detail/ }));
    const slider = screen.getByRole('slider', { name: /tepesi|peak/ });
    fireEvent.keyDown(slider, { key: 'ArrowDown', shiftKey: true });
    act(() => worker.reply(picture));
    expect(worker.postMessage.mock.lastCall[0].goal.drop).toBeCloseTo(2.1);
    act(() => worker.reply({ ...picture, params: { ...picture.params, threshold: -27 } }));
    expect(screen.getByText('-27.0 dB')).toBeTruthy();
    expect(settings().threshold).toBe(-32);
    act(() => vi.advanceTimersByTime(270));
    expect(worker.postMessage.mock.lastCall[0].action).toBe('keep');
  } finally {
    vi.useRealTimers();
  }
});

it('frees each of 50 Workers and ports, including removal during a solve', () => {
  for (let i = 0; i < 50; i++) {
    const close = connect(store, 't', 'fx', node, view);
    feed(0, 500);
    if (i === 49) store.setState({ mixerTracks: [] });
    close();
    expect(taps.size).toBe(0);
  }
  expect(workers).toHaveLength(50);
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  expect(node.port.postMessage.mock.calls.filter(([m]) => m.type === 'listenInput' && !m.on)).toHaveLength(50);
});

it('uses this insert’s downstream delay and skips pre-roll without waiting for a display frame', () => {
  clock._playbackStartTime = 0.25;
  clock._playbackStartTick = 384;
  setLiveTiming(new Map([['t', new Map([['fx', { node, seconds: 0.05 }]])]]));
  dispose = connect(store, 't', 'fx', node, view);
  feed(0, 700);
  const { audio } = workers[0].postMessage.mock.calls[0][0];
  expect(audio.clock.beats).toBe(4);
  expect(audio.channels[0].length).toBe(500);
});

it('keeps a two-bar loop in order when the transport wraps inside a batch', () => {
  const snapshots = [];
  const capture = new Capture(1000, audio => snapshots.push(audio));
  for (let frame = 0; frame < 16500; frame += 128) {
    const time = Math.floor((frame + 127) / 4000) * 4;
    capture.push(chunk(frame, 128), { bpm: 120, bar: 4, beats: 4, start: 4, end: 12, time });
  }
  expect(snapshots.filter(s => s.complete).map(s => s.clock.beats)).toEqual([4, 4, 4, 4]);
});

it('discards a pending gesture when a preset arrives', () => {
  dispose = connect(store, 't', 'fx', node, view);
  feed(0, 500);
  const worker = workers[0];
  worker.reply(result());
  state.send('keep', { drop: 3 }, 'soft');
  worker.reply(result());
  store.getState().handleMixerEffectChange('t', 'fx', { threshold: -11 }, null, { presetId: 'factory' });
  worker.reply(result(-39));
  expect(settings().threshold).toBe(-11);
  expect(commandManager.history).toHaveLength(0);
});

it.each([0.25, 1, 2.5, 4, 6.75, 8, 12])('places the actual samples on a %f beat loop from a fractional start', length => {
  const heard = [], capture = new Capture(1000, audio => heard.push(audio));
  const timing = { bpm: 120, bar: 4, beats: 5.125, start: 5, end: 5 + length, time: 0 };
  for (let frame = 0; frame < 9500; frame += 128) {
    const block = chunk(frame, 128);
    for (let i = 0; i < 128; i++) block.data[i] = i + frame;
    capture.push(block, timing);
  }
  const last = heard.at(-1), x = last.channels[0];
  expect(x.length).toBe(Math.min(length, 8) * 500);
  expect(x.at(-1) - x[0]).toBe(x.length - 1);
  const expected = [];
  for (let i = 0; i < x.length; i += 0.5) {
    const beat = 5 + (0.125 + (x[0] + i) / 500) % length;
    if (Math.abs(beat - Math.round(beat)) < 0.000001) expected.push([Math.round(beat), i]);
  }
  expect(grid(last.clock, x.length / 1000).map(m => [m.beat, Math.round(m.x * x.length * 2) / 2])).toEqual(expected);
});

it('keeps the whole bar when playback stops inside the next one', () => {
  dispose = connect(store, 't', 'fx', node, view);
  const run = (frames) => {
    clock.isPlaying = true;
    followTransport(clock);
    setLiveTiming(new Map());
    feed(0, frames);
    clock.isPlaying = false;
    setLiveTiming(new Map());
    taps.forEach(fn => fn({ data: { type: 'insertEnd' } }));
  };
  run(4000);
  const worker = workers[0], calls = worker.postMessage.mock.calls;
  let answered = 0;
  const settle = () => { while (answered < calls.length) { answered++; worker.reply(result()); } };
  settle();
  const reads = calls.filter(([m]) => m.audio).length;
  run(900);
  settle();
  expect(calls.filter(([m]) => m.audio)).toHaveLength(reads);
  clock.isPlaying = true;
});
