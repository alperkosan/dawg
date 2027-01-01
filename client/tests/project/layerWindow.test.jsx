import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import '@/config/pluginConfig'; // first: the effects and the kit import each other
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstrumentPicker from '@/features/channel_rack/InstrumentPicker';
import { LayerDeck } from '@/features/instrument_editor/panel/Layer';
import { fromFirstNote, PhrasePlayer } from '@/features/instrument_editor/panel/PhrasePlayer';
import { useInstrument } from '@/features/instrument_editor/panel/useInstrument';
import { useLayer } from '@/features/instrument_editor/panel/useLayer';
import { LAYERED_PRESETS, layeredInstrument } from '@/config/layeredPresets';
import { RECORDINGS, recordingById, recordingOf } from '@/config/layers';
import { readPatch } from '@/lib/audio/synth/synthPatch';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { completeSounds, importPack, layerNames, listPresets, packText, savePreset } from '@/services/instrumentPresets';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';

const measured = vi.hoisted(() => ({ asked: [], finish: [] }));
vi.mock('@/lib/audio/instruments/layer/measure', async (original) => ({
  ...await original(),
  measurePair: (front, sound, place) => new Promise((done, fail) => {
    measured.asked.push(sound.presetName || sound.recording);
    measured.finish.push({ done: () => done({ place: { home: 60, octave: 0, cut: 0, dark: 0, ...place } }), fail });
  }),
}));
vi.mock('@/lib/audio/instruments/layer/fit', async (original) => ({
  ...await original(),
  phraseCurves: async () => new Map(),
  amountFor: () => 0.4,
  fit: (pair, curves, phrase, at) => ({ envelope: { decay: 500, sustain: 90 }, fit: { ...pair.place, attack: at, level: -6, gain: 0 } }),
}));
vi.mock('@/lib/audio/instruments/loaders/SampleLoader', () => ({ SampleLoader: { preloadInstrument: async () => new Map() } }));

const preset = (id) => LAYERED_PRESETS.find((p) => p.id === id);
const [grand, frost] = [preset('midnight-grand'), preset('frost-rhodes')];
const stored = () => useInstrumentsStore.getState().instruments[0];
const add = (data) => useInstrumentsStore.setState({ instruments: [{ ...data, id: 'k', mixerTrackId: 't' }] });
const plain = (id, more) => ({ type: 'sample', ...recordingById(id), ...more });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  useLocaleStore.setState({ locale: 'en' });
  useMixerStore.setState({ mixerTracks: [{ id: 't', name: 't', type: 'track', insertEffects: [], sends: [] }] });
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ audioContext: { currentTime: 0, sampleRate: 48000 }, instruments: new Map() });
  measured.asked.length = 0;
  measured.finish.length = 0;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a phrase on the instrument that is there', () => {
  const player = () => {
    const [context, played, onEnd] = [{ currentTime: 0 }, [], vi.fn()];
    let name = 'a';
    const phrase = new PhrasePlayer({ context, onEnd, instrument: () => name && { noteOn: (n, v, at) => played.push(['on', n, +at.toFixed(2), name]), noteOff: (n, at) => played.push(['off', n, +at.toFixed(2), name]), stopAll: () => played.push(['stop', name]) } });
    const until = (time) => { while (context.currentTime < time) { context.currentTime += 0.03; vi.advanceTimersByTime(30); } };
    return { phrase, played, onEnd, until, swap: (x) => { name = x; } };
  };
  const tune = { seconds: 2, notes: [{ t: 0, d: 0.9, n: 60, v: 90 }, { t: 1, d: 1, n: 62, v: 80 }] };
  beforeEach(() => { vi.useFakeTimers(); });

  it('plays once, every note to its end', () => {
    const { phrase, played, onEnd, until } = player();
    phrase.play(tune);
    until(3);
    expect(played).toEqual([['on', 60, 0.05, 'a'], ['off', 60, 0.95, 'a'], ['on', 62, 1.05, 'a'], ['off', 62, 2.05, 'a']]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(phrase.playing).toBe(false);
  });

  it('goes on where it is when it is asked again, with the sound that has taken over', () => {
    const { phrase, played, until, swap } = player();
    phrase.play(tune);
    until(1.5);
    swap('b');
    phrase.play(tune);
    until(6);
    expect(played.filter(([what]) => what === 'on')).toEqual([['on', 60, 0.05, 'a'], ['on', 62, 1.05, 'a'], ['on', 60, 2.05, 'b'], ['on', 62, 3.05, 'b']]);
  });

  it('falls silent at once, and when its instrument is gone', () => {
    const { phrase, played, onEnd, until, swap } = player();
    phrase.play(tune);
    phrase.stop();
    until(3);
    expect(played).toEqual([['on', 60, 0.05, 'a'], ['stop', 'a']]);
    phrase.play(tune);
    swap(null);
    until(6);
    expect(phrase.playing).toBe(false);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  it('does not wait through the rest before the first note', () => {
    expect(fromFirstNote({ seconds: 8, notes: [{ t: 5, d: 1, n: 60, v: 90 }, { t: 4, d: 1, n: 62, v: 90 }] })).toEqual({ seconds: 4, notes: [{ t: 1, d: 1, n: 60, v: 90 }, { t: 0, d: 1, n: 62, v: 90 }] });
  });
});

describe('sounds of the user', () => {
  const keep = (name, data, recording) => savePreset('sample', name, { ...readPatch('sample', data), recording });
  const names = (list) => list.map((p) => p.name);
  const of = (id) => recordingById(id).multiSamples;

  it('are offered where they fit', () => {
    keep('Mine', layeredInstrument(grand), 'concert-grand-piano');
    keep('Dark choir', plain('choir-ah'), 'choir-ah');
    keep('My file', { type: 'sample', url: 'x.wav' }, null);
    expect(names(listPresets('sample', false, of('choir-ah')).user)).toEqual(['Dark choir']);
    expect(names(listPresets('sample', false, of('concert-grand-piano')).user)).toEqual(['Mine']);
    expect(names(listPresets('sample', false, of('rhodes-mk1'), true).user)).toEqual(['Mine']); // it brings its piano along
    expect(names(listPresets('sample').user)).toEqual(['My file']);
  });

  it('from before the recording was kept with them stay where they were', () => {
    keep('Old', layeredInstrument(grand));
    expect(names(listPresets('sample', false, of('choir-ah')).user)).toEqual(['Old']);
    expect(names(listPresets('sample').user)).toEqual(['Old']);
    expect(completeSounds('sample')).toEqual([]);
  });

  it('travel in a pack, and nothing comes in that could not be played', () => {
    keep('Mine', layeredInstrument(grand), 'concert-grand-piano');
    const text = packText('Pack', 'sample', completeSounds('sample'));
    expect(importPack(text)).toEqual({}); // already there
    localStorage.clear();
    expect(importPack(text)).toEqual({ sample: 1 });
    expect(completeSounds('sample')[0]).toMatchObject({ name: 'Mine', recording: 'concert-grand-piano', patch: { back: grand.patch.back } });
    const file = JSON.parse(text);
    const [sound] = file.presets;
    file.presets = [{ ...sound, name: 'a', patch: { ...sound.patch, recording: 'nobody' } }, { ...sound, name: 'b', patch: { ...sound.patch, back: { presetName: 'Juno Dream Pad' } } }];
    expect(importPack(JSON.stringify(file))).toEqual({});
  });

  it('are found in the picker by what they are made of, and are added whole', () => {
    keep('Mine', layeredInstrument(grand), 'concert-grand-piano');
    const onSelect = vi.fn();
    render(<InstrumentPicker onSelectInstrument={onSelect} onClose={vi.fn()} />);
    const made = layerNames('concert-grand-piano', grand.patch.back);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search instruments' }), { target: { value: made } });
    const found = screen.getAllByRole('option');
    expect(found.some((x) => x.textContent.startsWith(grand.name))).toBe(true);
    fireEvent.doubleClick(found.find((x) => x.textContent.startsWith('Mine')).querySelector('[data-role=sound]'));
    const [added] = onSelect.mock.calls[0];
    expect(added).toMatchObject({ type: 'sample', name: 'Mine', back: grand.patch.back });
    expect(recordingOf(added)).toBe('concert-grand-piano');
  });
});

/** The window's state for the instrument in the store. */
function open() {
  const hook = renderHook(({ instrument }) => {
    const p = useInstrument(instrument, {});
    return { p, layer: useLayer(p, instrument) };
  }, { initialProps: { instrument: stored() } });
  const wait = async (ms = 0) => {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    hook.rerender({ instrument: stored() });
  };
  return { ...hook, wait, now: () => hook.result.current, finish: async (i) => { await wait(); measured.finish[i].done(); await wait(10); } };
}

describe('exchanging what is in front and behind', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('keeps the sound before it until the last one asked for is ready, and skips those between', async () => {
    add(layeredInstrument(grand));
    const { now, wait, finish } = open();
    await wait();
    await finish(0); // the picture of what is there
    measured.asked.length = 0;
    act(() => now().layer.choose({ back: 'nova:Glass Tide' }));
    act(() => now().layer.choose({ back: 'nova:Solar Drift Pad' }));
    act(() => now().layer.choose({ back: 'nova:Dark Noir Atmos' }));
    expect(now().layer).toMatchObject({ behind: 'nova:Juno Dream Pad', pending: { back: 'nova:Dark Noir Atmos' } });
    expect(now().layer.drawn).toBeTruthy();
    await finish(1);
    expect(now().layer.behind).toBe('nova:Juno Dream Pad');
    await finish(2);
    expect(measured.asked).toEqual(['Glass Tide', 'Dark Noir Atmos']);
    expect(now().layer.behind).toBe('nova:Dark Noir Atmos');
    await wait(7000);
    expect(now().layer.pending).toBe(null);
    act(() => now().p.undo());
    expect(now().layer.behind).toBe('nova:Juno Dream Pad'); // one step: those between were never there
  });

  it('exchanges the recording, keeps the back and the handle, and goes back in one step', async () => {
    add({ ...layeredInstrument(grand), decay: 700 });
    const { now, wait, finish } = open();
    await wait();
    await finish(0);
    act(() => now().layer.choose({ front: 'rhodes-mk1' }));
    await finish(1);
    await wait(7000);
    const { multiSamples, ...rhodes } = recordingById('rhodes-mk1');
    expect(stored()).toMatchObject({ name: 'Rhodes Mk I', multiSamples, release: rhodes.release, back: { presetName: 'Juno Dream Pad', at: grand.patch.back.at, front: { release: rhodes.release } } });
    act(() => now().p.undo());
    await wait(1000);
    expect(stored()).toMatchObject({ name: grand.name, multiSamples: grand.multiSamples, decay: 700, back: grand.patch.back });
  });

  it('takes the hand of a guitar away with the guitar, and brings it back with it', async () => {
    const hand = { vibrato: 16, legato: true, thickString: { from: 78, note: 64, gain: 6, tone: -9 } };
    add({ ...layeredInstrument(grand), ...hand });
    const { now, wait, finish } = open();
    await wait();
    await finish(0);
    act(() => now().layer.choose({ front: 'rhodes-mk1' }));
    await finish(1);
    await wait(7000);
    expect(stored()).toMatchObject({ vibrato: null, legato: false, thickString: null });
    act(() => now().p.undo());
    await wait(1000);
    expect(stored()).toMatchObject(hand);
  });

  it('leaves a name the user gave alone', async () => {
    add({ ...layeredInstrument(grand), name: 'Verse' });
    const { now, wait, finish } = open();
    await wait();
    await finish(0);
    act(() => now().layer.choose({ front: 'rhodes-mk1' }));
    await finish(1);
    await wait(7000);
    expect(recordingOf(stored())).toBe('rhodes-mk1');
    expect(stored().name).toBe('Verse');
  });

  it('puts something behind a recording that had nothing, and says when that fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    add(plain('flute'));
    const { now, wait, finish } = open();
    act(() => now().layer.choose({ back: 'nova:Glass Tide' }));
    await wait();
    measured.finish[0].fail(new Error('no sound'));
    await wait(10);
    expect(now().layer).toMatchObject({ failed: true, pending: null, behind: null });
    act(() => now().layer.choose({ back: 'nova:Glass Tide' }));
    await wait();
    await finish(1);
    expect(now().layer).toMatchObject({ failed: false, behind: 'nova:Glass Tide' });
    act(() => now().layer.remove());
    await wait(1000);
    expect(stored()).toMatchObject({ back: null, release: recordingById('flute').release, name: 'Flute' });
  });

  it('walks through all layered sounds from the header, recording and name included', async () => {
    add(layeredInstrument(grand));
    const { now, wait } = open();
    expect(now().p.presets.factory).toHaveLength(LAYERED_PRESETS.length);
    act(() => now().p.loadPreset(now().p.presets.factory.find((x) => x.name === frost.name)));
    await wait(1000);
    expect(stored()).toMatchObject({ name: frost.name, presetId: 'factory:frost-rhodes', multiSamples: frost.multiSamples, back: frost.patch.back });
    act(() => now().p.undo());
    await wait(1000);
    expect(stored()).toMatchObject({ name: grand.name, presetId: 'factory:midnight-grand', multiSamples: grand.multiSamples });
  });
});

describe('the shelf', () => {
  const layer = { front: 'choir-ah', behind: 'nova:Juno Dream Pad', pending: null, failed: false, alone: false, playing: false, choose: vi.fn(), remove: vi.fn(), listenToFront: vi.fn() };
  const deck = (more, side = 'back') => (
    <LayerDeck p={{ v: { multiSamples: recordingById('choir-ah').multiSamples } }} instrument={{ name: 'x' }} layer={{ ...layer, ...more }} side={side} onSide={vi.fn()} onRemove={vi.fn()} />
  );
  const option = (name) => screen.getByRole('option', { name });

  it('offers every sound once, and not the recording that is in front', () => {
    render(deck());
    const names = screen.getAllByRole('option').map((x) => x.textContent);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('Choir Ah');
    expect(names).toContain('Choir Oh');
    cleanup();
    render(deck({ behind: 'rec:choir-oh' }, 'front'));
    expect(screen.getAllByRole('option')).toHaveLength(RECORDINGS.length - 1);
  });

  it('is one stop for the Tab key, and chooses with the arrows', () => {
    render(deck());
    expect(screen.getAllByRole('option').filter((x) => x.tabIndex === 0)).toEqual([option('Dream Pad')]);
    const all = screen.getAllByRole('option');
    option('Dream Pad').focus();
    fireEvent.keyDown(option('Dream Pad'), { key: 'ArrowLeft' });
    const before = all[all.indexOf(option('Dream Pad')) - 1];
    expect(document.activeElement).toBe(before);
    expect(layer.choose).toHaveBeenLastCalledWith({ back: before.dataset.sound });
  });

  it('says what is chosen and what is on its way', () => {
    const { rerender } = render(deck());
    expect(screen.getByRole('status').textContent).toBe('Front: Choir Ah, Behind: Dream Pad');
    rerender(deck({ pending: { back: 'rec:choir-oh' } }));
    expect(screen.getByRole('status').textContent).toBe('Choir Oh is getting ready');
    expect(option('Choir Oh').getAttribute('aria-busy')).toBe('true');
    expect(option('Dream Pad').getAttribute('aria-selected')).toBe('true');
  });
});
