import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeParam, fakeContext } from './fakeAudio';
import * as consoleEngine from '@/lib/audio/RenderEngine';
import * as assets from '@/lib/audio/effects/make-room/engine';
import { MakeRoomEffect, readyForRender, workshop } from '@/lib/audio/effects/make-room/MakeRoomEffect';
import { candidatesFor, chosenIn, pickKicks } from '@/lib/audio/effects/make-room/kicks';
import { LONGEST, emptyRenders, passagesOf, sourceOf } from '@/lib/audio/effects/make-room/material';
import { setRenderPosition } from '@/lib/audio/effects/songTempo';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { kindOf } from '../../public/worklets/make-room/kind.js';
import { loops } from '../../public/worklets/make-room/work.js';
import * as picture from '../../public/worklets/make-room/picture.js';

const RATE = 48000, note = (time, pitch = 40, length = 2) => ({ id: `${time}`, time, pitch, length, velocity: 100 });
const beat = (id, length = 64, more = {}) => ({ id, length, data: { bass: [note(0), note(32)], kick: [0, 16, 32, 48].map((t) => note(t, 60, 1)), ...more } });
const patterns = { a: beat('a'), b: beat('b', 64, { bass: [note(0, 45)] }), same: beat('same'), sketch: beat('sketch', 64, { bass: [note(8, 50)] }), hats: { id: 'hats', length: 64, data: { hat: [note(4)] } } };
const buffer = (shot) => { const x = Float32Array.from({ length: RATE }, (_, i) => shot(i / RATE)); return { length: RATE, sampleRate: RATE, numberOfChannels: 1, getChannelData: () => x }; };
const thump = buffer((t) => Math.sin(2 * Math.PI * (50 * t + 2 * (1 - Math.exp(-t / 0.015)))) * Math.exp(-t / 0.08)), hiss = buffer((t) => Math.sin(t * 91234) * Math.exp(-t / 0.05));
const instruments = [{ id: 'bass', name: 'Bass', type: 'zenith', mixerTrackId: 'low' }, { id: 'kick', name: 'Drum 3', type: 'sample', audioBuffer: thump, mixerTrackId: 'k' }, { id: 'hat', name: 'Kick of a hat', type: 'sample', audioBuffer: hiss, mixerTrackId: 'h' }];
const tracks = [{ id: 'master' }, { id: 'low', gain: 0.5, output: 'master', insertEffects: [{ id: 'fx0', type: 'Saturator', settings: {} }, { id: 'room', type: 'MakeRoom', settings: {} }, { id: 'fx2', type: 'Limiter', settings: {} }] }, { id: 'k', gain: 0.8, output: 'master' }, { id: 'h', gain: 1, output: 'master' }];
const clip = (patternId, startTime, duration = 16, more) => ({ id: `${patternId}${startTime}`, type: 'pattern', patternId, startTime, duration, ...more });
const song = (over = {}) => ({ clips: [clip('a', 0), clip('b', 16), clip('same', 32), clip('hats', 0, 48)], patterns, openId: 'a', instruments, tracks, bpm: 120, ...over });
const laid = (s) => passagesOf(s, sourceOf(s, 'low'), [sourceOf(s, 'k')]);

describe('Dalgakıran reads the whole song', () => {
  it('listens to every passage once, also those that are not open, but not to a sketch', () => {
    const { passages, where, clips, unheard } = laid(song());
    expect(passages.map((p) => [p.line, p.from, p.to])).toEqual([['song', 0, 16], ['song', 16, 32]]); // `same` sounds like `a`
    expect(where.song).toEqual([passages[0].key, passages[1].key, passages[0].key]);
    expect(where.a).toEqual([passages[0].key]);
    expect(where.sketch).toBeUndefined();
    expect(unheard).toBe(0);
    expect(clips.every((c) => c.startTime >= 1)).toBe(true); // nothing begins with the first sample
    expect(laid(song({ openId: 'sketch' })).passages).toHaveLength(3);
    expect(laid(song({ clips: [] })).passages).toHaveLength(3); // no song yet: every pattern, twins once
  });

  it('starts a little earlier where a bass note is still ringing, and leaves out what has no kick', () => {
    const long = { ...patterns, long: { id: 'long', length: 128, data: { bass: [note(60, 40, 20)], kick: [note(8, 60), note(64, 60)] } }, only: { id: 'only', length: 64, data: { bass: [note(0)] } } };
    const { passages } = laid(song({ patterns: long, openId: null, clips: [clip('only', 0), clip('long', 16, 32, { patternOffset: 0 })] }));
    expect(passages.map((p) => [p.from, p.lead])).toEqual([[16, 0], [32, 4]]);
  });

  it('takes the passages that come most often when a song is too long', () => {
    const many = {}, clips = [];
    for (let i = 0; i < 30; i++) { many[`p${i}`] = beat(`p${i}`, 64, { bass: [note(i / 2)] }); clips.push(clip(`p${i}`, i * 16)); }
    clips.push(clip('p29', 480), clip('p29', 496));
    const { passages, beats, unheard } = laid(song({ patterns: many, clips, openId: null }));
    expect((beats * 60) / 120).toBeLessThanOrEqual(LONGEST + 2);
    expect(passages.length + unheard).toBe(30);
    expect(passages.some((p) => p.from === 464)).toBe(true);
  });

  it('hears a recording on the channel too, and knows whether something plays there at all', () => {
    const s = song({ clips: [clip('hats', 0), { id: 'r', type: 'audio', assetId: 'x', startTime: 0, duration: 16, mixerChannelId: 'low' }, clip('a', 16)], openId: null });
    expect(sourceOf(s, 'low')).toMatchObject({ audio: true, players: [{ id: 'bass' }] });
    expect(laid(s).clips.some((c) => c.type === 'audio')).toBe(false); // no kick plays under it
    expect(sourceOf(song(), 'nothing').players).toEqual([]);
    const group = song({ tracks: [...tracks.map((t) => (t.id === 'low' ? { ...t, output: 'g' } : t)), { id: 'g', output: 'master' }] });
    expect(sourceOf(group, 'g').players.map((i) => i.id)).toEqual(['bass']);
  });

  it('finds the kick by ear, not by its name', async () => {
    const run = async (_, { sounds }) => sounds.map(({ id, x, rate }) => ({ id, ...kindOf(x, rate) })), { candidates: found } = await candidatesFor(song(), ['low', 'room'], run);
    expect(found.map((c) => [c.id, c.kick])).toEqual([['k', true], ['h', false]]);
    expect(pickKicks(found)).toEqual(['k']);
    // A second, much softer kick changes nothing; one that cannot be told from other sounds is not taken by itself
    expect(pickKicks([...found, { id: 'soft', kick: true, level: found[0].level - 30 }, { id: 'mixed', kick: true, mixed: true, level: 0 }, { id: 'body', kick: true, level: found[0].level - 6 }])).toEqual(['k', 'body']);
  });
});

describe('Dalgakıran on the wrong channel', () => {
  const run = async (_, { sounds }) => sounds.map(({ id, x, rate }) => ({ id, ...kindOf(x, rate) })), on = (channel, over) => candidatesFor(song(over), [channel, 'room'], run);
  const boom = { id: 'boom', name: 'Spinz 808', type: 'sample', audioBuffer: thump, mixerTrackId: 'b' }, tune = (id, pitches) => ({ patterns: { a: beat('a', 64, { [id]: pitches.map((n, i) => note(i * 8, n)) }) }, clips: [clip('a', 0)], openId: 'a' });

  it('tells a kick and another drum from a bass, and where the bass is', async () => {
    expect(await on('k')).toMatchObject({ drum: 'kick', basses: [{ id: 'low', name: 'Bass', taken: true }] });
    expect((await on('h')).drum).toBe('drum');
    expect(await on('low')).toMatchObject({ drum: null, basses: [] });
  });

  it('does not take an 808 for a kick: its notes move, or it is called one', async () => {
    const more = (i, pitches) => ({ ...tune('boom', pitches), instruments: [...instruments, i], tracks: [...tracks, { id: 'b', gain: 1, output: 'master' }] });
    expect((await on('b', more(boom, [60, 63, 58, 60]))).drum).toBeNull();
    expect((await on('b', more({ ...boom, name: 'Low one' }, [60, 63, 58, 60]))).drum).toBeNull();
    expect((await on('b', more(boom, [60, 60, 60]))).drum).toBeNull();
    expect((await on('b', more({ ...boom, name: 'Low one' }, [60, 60, 60]))).drum).toBe('kick');
    expect((await on('k', more(boom, [60, 63, 58, 60]))).basses.map((b) => b.id)).toEqual(['b', 'low']);
  });
});

describe('Dalgakıran takes the kick out of a mixed channel', () => {
  const run = async (_, { sounds }) => sounds.map(({ id, x, rate }) => ({ id, ...kindOf(x, rate) })), shot = { Kick: thump, Hat: hiss, 808: buffer((t) => Math.sin(2 * Math.PI * 45 * t) * Math.exp(-t / 0.6)) };
  const PADS = [[36, 'Kick'], [42, 'Hat'], [41, '808']].map(([n, name]) => ({ note: n, name, sound: `test/${name}`, gain: 1, pan: 0, pitch: 0, decay: 4000, muted: false })), url = ({ name }) => `/${name}`;
  const kit = { id: 'kit', name: 'Boom bap', type: 'sample', mixerTrackId: 'k', pads: PADS, multiSamples: PADS.map((pad) => ({ url: url(pad), midiNote: pad.note })) }, hits = [note(0, 36), note(4, 42), note(8, 36), note(12, 42)];
  const mixed = (data, over = {}) => song({ patterns: { a: { id: 'a', length: 64, data: { bass: [note(0)], ...data } } }, clips: [clip('a', 0)], instruments: [instruments[0], kit, ...instruments.slice(1)], ...over });
  beforeEach(() => vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ audioContext: {}, instruments: new Map([['kit', { sampleBuffers: new Map(PADS.map((pad) => [url(pad), shot[pad.name]])) }]]) }));
  afterEach(() => vi.restoreAllMocks());
  const told = async (s, at = ['low', 'room']) => (await candidatesFor(s, at, run)).candidates.map((c) => [c.id, c.name, c.kick]);

  it('finds the pad by ear, and calls it by its name', async () => {
    expect(await told(mixed({ kit: hits }))).toEqual([['k|kit|36', 'Boom bap: Kick', true]]);
    expect(await told(mixed({ kit: hits.filter((n) => n.pitch === 36) }))).toEqual([['k', 'Boom bap: Kick', true]]); // alone it has the channel to itself
    const swapped = mixed({ kit: [note(0, 36), note(4, 42)] });
    swapped.instruments[1] = { ...kit, multiSamples: [{ url: '/Hat', midiNote: 36 }, { url: '/Kick', midiNote: 42 }], pads: PADS.map((pad) => ({ ...pad, sound: `other/${pad.note}`, name: 'x' })) };
    expect((await told(swapped)).map(([id]) => id)).toEqual(['k|kit|42']);
    // None of them is one: a person can still say which
    expect((await told(mixed({ kit: [note(0, 42), note(4, 41)] }))).map(([id, , is]) => [id, is])).toEqual([['k|kit|42', false], ['k|kit|41', false]]);
  });

  it('finds it among samplers that share a channel, and next to the bass itself', async () => {
    const one = mixed({ kick: [note(0, 60)], hat: [note(4, 60)] }, { instruments: instruments.map((i) => (i.id === 'hat' ? { ...i, mixerTrackId: 'k' } : i)) });
    expect(await told(one)).toEqual([['k|kick', 'Drum 3', true]]);
    const own = mixed({ kick: [note(0, 60)] }, { instruments: instruments.map((i) => (i.id === 'kick' ? { ...i, mixerTrackId: 'low' } : i)) });
    expect(await candidatesFor(own, ['low', 'room'], run)).toMatchObject({ candidates: [], blocked: true }); // a saturator in front has melted them
    own.tracks = own.tracks.map((t) => (t.id === 'low' ? { ...t, insertEffects: t.insertEffects.slice(1) } : t));
    expect(await candidatesFor(own, ['low', 'room'], run)).toMatchObject({ candidates: [{ id: 'low|kick', own: true, kick: true }], blocked: false });
  });

  it('listens to the low part of a drum loop, and only when there is no better kick', async () => {
    const loop = buffer((t) => { const at = t % 0.5, one = Math.sin(2 * Math.PI * (50 * at + 2 * (1 - Math.exp(-at / 0.015)))) * Math.exp(-at / 0.08), hat = at - 0.28; return 0.5 * one + (hat > 0 ? Math.sin(t * 50000) * Math.exp(-hat / 0.02) : 0); });
    const listen = async (task, { sounds }) => (task === 'loops' ? loops({ sounds }) : run(task, { sounds })), recorded = (more = {}) => song({ clips: [...song().clips, { id: 'r', type: 'audio', assetId: 'loop', startTime: 0, duration: 16, mixerChannelId: 'h' }], instruments: instruments.slice(0, 2), ...more });
    vi.spyOn(audioAssetManager, 'getAsset').mockReturnValue({ buffer: loop });
    const { candidates } = await candidatesFor(recorded(), ['low', 'room'], listen);
    expect(candidates.find((c) => c.audio)).toMatchObject({ id: 'h|low', loop: true, kick: true });
    expect(pickKicks(candidates)).toEqual(['k']);
    expect(pickKicks(candidates.filter((c) => c.loop))).toEqual(['h|low']);
    expect(chosenIn(recorded(), candidates, ['h'])).toEqual(['h|low']);
    expect(sourceOf(recorded(), 'h|low')).toMatchObject({ audio: true });
  });

  it('keeps what a person chose when the channel changes', async () => {
    const s = mixed({ kit: hits }), { candidates } = await candidatesFor(s, ['low', 'room'], run), { candidates: alone } = await candidatesFor(mixed({ kit: hits.filter((n) => n.pitch === 36) }), ['low', 'room'], run);
    expect(chosenIn(s, candidates, ['k'])).toEqual(['k|kit|36']); // saved by a version that knew only channels
    expect(chosenIn(s, candidates, ['k|kit|36'])).toEqual(['k|kit|36']);
    expect(chosenIn(s, alone, ['k|kit|36'])).toEqual(['k']);
    expect(chosenIn(s, candidates, ['gone', 'k|gone|36'])).toEqual([]);
  });

  it('listens to its notes alone, and leaves an own kick out of the bass', () => {
    const s = mixed({ kit: [...hits, note(16, 41)] }), one = sourceOf(s, 'k|kit|36');
    expect(hits.filter((n) => one.plays(kit, n))).toHaveLength(2);
    s.instruments = s.instruments.map((i) => (i.id === 'kit' ? { ...i, mixerTrackId: 'low' } : i));
    const bass = sourceOf(s, 'low', ['low|kit|36']);
    expect(bass.players.map((i) => i.id)).toEqual(['bass', 'kit']);
    expect([36, 41].map((pitch) => bass.plays(kit, { pitch }))).toEqual([false, true]);
    expect(passagesOf(s, bass, [sourceOf(s, 'low|kit|36')]).passages).toHaveLength(1);
  });
});

describe('Dalgakıran in an insert', () => {
  const answer = (over = {}) => ({ found: { state: 'room', settings: { depth: 6, back: 0.14, top: 130, bottom: 0, hit: -8, align: 1 }, facts: {}, advice: {}, show: 0, known: [{ b: new Float32Array(226), k: new Float32Array(226) }], ...over }, hits: [{ at: 0, gap: 1 }], both: [0], low: 0 });
  let nodes, run, renders, context, next;
  const settled = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => { setTimeout(r, 0); }); };
  const posted = (node) => node.port.postMessage.mock.calls.map(([m]) => m);
  beforeEach(() => {
    nodes = [];
    next = answer();
    globalThis.AudioWorkletNode = class { constructor(ctx, name, options) { Object.assign(this, { name, options, parameters: new Map([['depth', new FakeParam(0)]]), port: { postMessage: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }); nodes.push(this); } };
    run = vi.spyOn(workshop, 'run').mockImplementation(async (task, data) => ({ kinds: () => data.sounds.map(({ id, x, rate }) => ({ id, ...kindOf(x, rate) })), song: () => next, tried: () => next, forget: () => null }[task]()));
    renders = vi.fn(async () => ({ audioBuffer: { numberOfChannels: 2, getChannelData: () => new Float32Array(RATE * 20).fill(0.1) } }));
    vi.spyOn(consoleEngine, 'getRenderEngine').mockReturnValue({ renderClipsToAudio: renders });
    vi.spyOn(assets, 'engine').mockImplementation(async () => picture);
    context = Object.assign(fakeContext(), { sampleRate: RATE });
    emptyRenders();
  });
  afterEach(() => vi.restoreAllMocks());
  const on = (settings) => { const effect = new MakeRoomEffect(context, settings); effect.at = ['low', 'room']; effect.kept = []; effect.onFound = (values) => effect.kept.push(values); return effect; };

  it('listens, sets itself, and tells the project without a step to undo', async () => {
    const effect = on();
    await effect.hear(song());
    expect(effect.status).toMatchObject({ state: 'ready', kicks: ['k'] });
    expect(effect.values).toMatchObject({ depth: 6, back: 0.14, top: 130, align: 1, own: false });
    expect(Object.assign({}, ...effect.kept)).toMatchObject({ found: ['k'], depth: 6, back: 0.14 });
    expect(nodes[0].parameters.get('depth').value).toBe(6);
    expect(posted(nodes[0]).some((m) => m.known?.length === 1)).toBe(true);
    // The bass as it arrives here, the kick as it leaves its channel, both before their faders
    const [low, kick] = renders.mock.calls.map(([, options]) => options.mixerTracks);
    expect(low.low.insertEffects.map((fx) => fx.id)).toEqual(['fx0']);
    expect([low.low.gain, kick.k.gain]).toEqual([1, 1]);
    const { bass, kick: heard } = run.mock.calls.find(([task]) => task === 'song')[1];
    expect(bass[0]).toBeCloseTo(0.1 * 0.5, 6);
    expect(heard[0]).toBeCloseTo(0.1 * 0.8, 6);
  });

  it('is asked again only when something it hears has changed, and a hand stays where it is', async () => {
    const effect = on();
    await effect.hear(song());
    await effect.hear(song());
    const songs = () => run.mock.calls.filter(([task]) => task === 'song').length;
    expect(songs()).toBe(1);
    expect(renders).toHaveBeenCalledTimes(2);
    for (const [name, value] of Object.entries({ depth: 9, back: 0.2, own: true })) effect.updateParameter(name, value);
    next = answer({ settings: { ...answer().found.settings, depth: 3, top: 99 } });
    await effect.hear(song({ tracks: tracks.map((t) => (t.id === 'k' ? { ...t, gain: 0.4 } : t)) })); // a fader: nothing is rendered again
    expect(songs()).toBe(2);
    expect(renders).toHaveBeenCalledTimes(2);
    expect(effect.values).toMatchObject({ depth: 9, back: 0.2, top: 99 });
    effect.updateParameter('own', false);
    await settled();
    expect(effect.values).toMatchObject({ depth: 3, back: 0.14 });
  });

  it('says why there is nothing to do, and leaves the sound alone', async () => {
    const effect = on(), state = async (s) => { await effect.hear(s); return effect.status.state; };
    expect(await state(song({ patterns: { hats: patterns.hats }, clips: [clip('hats', 0)], openId: null }))).toBe('empty');
    expect(await state({ ...song({ patterns: { hats: patterns.hats }, clips: [clip('hats', 0)], openId: null }), frozen: () => true })).toBe('frozen');
    expect(await state(song({ instruments: instruments.filter((i) => i.id !== 'kick') }))).toBe('alone');
    // One recording with the whole drums in it
    expect(await state(song({ instruments: instruments.filter((i) => i.id !== 'kick'), clips: [...song().clips, { id: 'r', type: 'audio', assetId: 'x', startTime: 0, duration: 16, mixerChannelId: 'k' }] }))).toBe('mixed');
    expect(effect.values.depth).toBeGreaterThanOrEqual(0);
    effect.at = ['master', 'room'];
    expect(await state(song())).toBe('master');
  });

  it('lets a kick pass as it is, and leaves nothing in the project that a file could follow', async () => {
    const effect = on({ depth: 6, own: true, align: 1, found: ['h'] });
    effect.at = ['k', 'room'];
    await effect.hear(song());
    expect(effect.status).toMatchObject({ state: 'onkick', take: null, basses: [{ id: 'low' }] });
    expect(effect.kept.at(-1)).toEqual({ depth: 0, align: 0, own: false, kicks: [], found: [] });
  });

  it('goes back to finding the kick by itself when the chosen channel is gone', async () => {
    const effect = on({ kicks: ['deleted'] });
    await effect.hear(song());
    expect(effect.status).toMatchObject({ lost: true, kicks: ['k'] });
    expect(effect.kept.some((v) => v.kicks?.length === 0)).toBe(true);
  });

  it('makes a file of what was heard: the settings of the project, the hits the studio knows', async () => {
    const live = on();
    live.settle = undefined;
    const offline = Object.assign(fakeContext(), { sampleRate: 44100 }), byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
    setRenderPosition(offline, 120, 0, null, { clips: song().clips, patterns, instruments: byId(instruments), tracks: byId(tracks) });
    const effect = new MakeRoomEffect(offline, { depth: 5, back: 0.2, align: 1, found: ['k'], own: true }, ['low', 'room']);
    expect(nodes).toHaveLength(1); // it waits for its song
    await readyForRender(offline);
    const { settings, known } = nodes[1].options.processorOptions;
    expect(settings).toMatchObject({ back: 0.2, align: 1 });
    expect(settings.level).toBeCloseTo(0.5, 6);
    expect(known).toHaveLength(1);
    expect(nodes[1].parameters.get('depth').value).toBe(5);
    expect(effect.workletNode).toBe(nodes[1]);
  });

  it('stops altogether when it is removed', async () => {
    const effect = on(), stop = vi.spyOn(workshop, 'stop');
    await effect.hear(song());
    effect.disconnect();
    expect(posted(nodes[0]).at(-1)).toEqual({ type: 'remove' });
    expect(nodes[0].disconnect).toHaveBeenCalled();
    expect(stop).toHaveBeenCalled();
    const before = run.mock.calls.length;
    await effect.hear(song({ bpm: 90 }));
    expect(run.mock.calls.length).toBe(before);
  });
});
