import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeParam, fakeContext } from './fakeAudio';
import { BuguEffect, readyForRender } from '@/lib/audio/effects/bugu/BuguEffect';
import { averageOf } from '@/lib/audio/effects/bugu/levels';
import { read, slowed, suits } from '@/lib/audio/effects/bugu/reading';
import { layOut, notesOf, playersOf, scoreFor } from '@/lib/audio/effects/bugu/song';
import { SOUNDS, addEdit, resolve, tailOf, withMine } from '@/lib/audio/effects/bugu/sounds';
import { workshop } from '@/lib/audio/effects/bugu/workshop';
import * as engine from '@/lib/audio/RenderEngine';
import { followTransport, setRenderPosition, syncEffects } from '@/lib/audio/effects/songTempo';

const chord = (time, pitches, length = 12) => pitches.map((pitch, i) => ({ id: `${time}${i}`, time, pitch, length, velocity: 100 }));
const keys = [...chord(0, ['A3', 'C4', 'E4']), ...chord(16, ['F3', 'A3', 'C4'], 8), ...chord(32, ['C3', 'E3', 'G3']), ...chord(48, ['G3', 'B3', 'D4'])];
const patterns = { p1: { id: 'p1', data: { keys, kick: [{ time: 0, pitch: 'C4', length: 1 }] }, length: 64 }, p2: { id: 'p2', data: { keys: chord(0, ['D3', 'F3', 'A3']) }, length: 16 } };
const instruments = [{ id: 'keys', name: 'Keys', type: 'zenith', mixerTrackId: 't1' }, { id: 'kick', name: 'Kick', type: 'sample', mixerTrackId: 't2' }];
const tracks = [{ id: 'master' }, { id: 't1', output: 'master', insertEffects: [{ id: 'fx0', type: 'Saturator', settings: { wet: 0.4 } }, { id: 'b1', type: 'Bugu', settings: {} }] }, { id: 't2', output: 'master' }];
const open = (id = 'p1', beats = 16) => [{ patternId: id, startTime: 0, duration: beats, loop: true }];

describe('Buğu reads the song', () => {
  it('hears strokes, phrases and chords in the notes', () => {
    const said = read(notesOf(patterns.p1, ['keys']), 120, 16);
    expect(said.strokes).toEqual([0, 4, 8, 12]);
    expect(said.chords).toEqual([0, 4, 8, 12]);
    expect(said.phrases).toContain(0);
    expect(said.phrases).toContain(8); // after a rest
    expect(said.dense).toBe(false);
    const run = Array.from({ length: 64 }, (_, i) => ({ time: i, pitch: 60 + [0, 4, 7, 12][i % 4], length: 1, velocity: 0.8 }));
    const fast = read(notesOf({ data: { a: run } }, ['a']), 140, 16);
    expect(fast.dense).toBe(true);
    expect(fast.phrases.length).toBeLessThanOrEqual(2);
    expect(read([], 120, 16)).toEqual({ strokes: [], phrases: [], chords: [], dense: false });
  });

  it('lays patterns out as the scheduler plays them: repeats, cut and shifted clips, wiped bars', () => {
    const clips = [{ patternId: 'p1', startTime: 4, duration: 24 }, { patternId: 'p1', startTime: 40, duration: 6, patternOffset: 16 }, { patternId: 'p2', startTime: 50, duration: 4, muted: true }, { type: 'audio', startTime: 0, duration: 4 }];
    const laid = layOut({ clips, patterns, bpm: 120 }, ['keys'], { p1: [1, 9] });
    expect(laid.strokes).toEqual([4, 8, 12, 16, 20, 24, 40, 44]);
    expect(laid.wiped).toEqual([[8, 12], [24, 28], [40, 44]]);
    expect(laid.phrases.find((p) => p.beat === 28)).toBeUndefined();
    // Neighbours are one opening in the mist
    expect(layOut({ clips: open(), patterns, bpm: 120 }, ['keys'], { p1: [3, 1, 2] }).wiped).toEqual([[4, 16]]);
  });

  it('moves everything to where half speed plays it, and names no breath for a lost phrase', () => {
    expect(slowed(1, { cycle: 4 })).toBe(2);
    expect(slowed(2, { cycle: 4 })).toBeNull();
    expect(slowed(17, { cycle: 8, rate: 0.25 })).toBe(20);
    const laid = layOut({ clips: open(), patterns, bpm: 120 }, ['keys']), score = scoreFor(laid, { cycle: 8 }, (p) => `x${p.beat}`);
    expect(score.strokes).toEqual([0, 8]);
    expect(score.breaths.every((b) => score.strokes.includes(b.beat))).toBe(true);
  });

  it('knows who plays into the insert', () => {
    const song = { clips: open(), patterns, instruments, tracks };
    expect(playersOf('t1', song)).toMatchObject({ channels: [{ id: 'keys' }], audio: false, bus: false });
    expect(playersOf('t1', { ...song, instruments: [{ ...instruments[0], isMuted: true }] }).channels).toEqual([]);
    expect(playersOf('t1', { ...song, clips: [...open(), { type: 'audio', mixerChannelId: 't1' }] }).audio).toBe(true);
    expect(playersOf('t1', { ...song, tracks: [...tracks, { id: 't3', output: 't1' }] }).bus).toBe(true);
  });

  it('starts with a sound that suits the notes', () => {
    const ids = new Set(SOUNDS.map((s) => s.id));
    for (const list of [[], notesOf(patterns.p1, ['keys']), [{ t: 0, d: 8, m: 40, s: 1 }], [{ t: 0, d: 1, m: 90, s: 1 }]]) expect(ids.has(suits(list, 120, 16))).toBe(true);
  });
});

describe('Buğu keeps plain settings', () => {
  it('has twelve sounds with four versions, each with a level', () => {
    expect(SOUNDS).toHaveLength(12);
    for (const sound of SOUNDS) for (let take = 0; take < 4; take++) {
      const S = resolve({ sound: sound.id, mine: { [sound.id]: { take } } });
      expect(S.recipe.trace.room).toBeTruthy();
      expect(averageOf(S).pairs).toHaveLength(15);
      expect(tailOf({ sound: sound.id }, 120)).toBeGreaterThan(1);
    }
  });

  it('remembers what was changed on each sound, and forgets it when asked', () => {
    let s = { sound: 'street' };
    s = { ...s, ...withMine(s, { distance: 0.9, take: 2 }) };
    s = { ...s, ...addEdit(s, { trace: { room: { decay: 1 } } }) };
    s = { ...s, ...addEdit(s, { trace: { echoGain: 0 } }) };
    expect(resolve(s)).toMatchObject({ distance: 0.9, take: 2, recipe: { trace: { echoGain: 0, room: { decay: 1, kind: 2 } } } });
    expect(resolve({ ...s, sound: 'snow' }).distance).toBe(0.72);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    expect(resolve({ ...s, ...withMine(s, { distance: null, take: null, edits: null }) }).key).toBe('street|0|');
  });

  it('opens what a later version or a broken file holds', () => {
    for (const bad of [null, 5, { sound: 'moon' }, { sound: 'street', mine: 7 }, { mine: { street: { take: 'x', distance: NaN, edits: { colour: 'red', motion: { bend: 'a' } } } } }, { wiped: 'x', fit: { pairs: [] }, wet: 'no' }]) {
      const S = resolve(bad);
      expect(S.id).toBe('street');
      expect(Number.isFinite(S.distance + S.wet + S.recipe.motion.bend)).toBe(true);
    }
  });
});

describe('Buğu in an insert', () => {
  let nodes, run, renders, context;
  const swell = { data: [new Float32Array(24000), new Float32Array(24000)], note: 0.1, tail: 0.05 };
  const settled = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => { setTimeout(r, 0); }); };
  const sent = (node, type) => node.port.postMessage.mock.calls.map(([m]) => m).filter((m) => m.type === type);

  beforeEach(() => {
    nodes = [];
    globalThis.AudioWorkletNode = class {
      constructor(ctx, name, options) { Object.assign(this, { context: ctx, name, options, parameters: new Map([['wet', new FakeParam(1)]]), port: { postMessage: vi.fn(), addEventListener() {}, removeEventListener() {}, start() {} }, connect: vi.fn(), disconnect: vi.fn() }); nodes.push(this); }
    };
    run = vi.spyOn(workshop, 'run').mockImplementation(async (task, data) => ({
      fit: { loudness: -21, side: 1, pairs: Array(15).fill(0.001) }, place: { 0: new Int16Array(9), 1: new Int16Array(9), scale: 1 }, swells: data.phrases?.map(({ id }) => ({ id, swell })),
    }[task]));
    renders = vi.fn(async () => ({ audioBuffer: { numberOfChannels: 2, getChannelData: () => new Float32Array(48000 * 25).fill(0.1) } }));
    vi.spyOn(engine, 'getRenderEngine').mockReturnValue({ renderClipsToAudio: renders });
    context = Object.assign(fakeContext(), { sampleRate: 48000 });
    followTransport({ bpm: 120, isPlaying: false, on() {} });
  });
  afterEach(() => vi.restoreAllMocks());

  const song = (over = {}) => ({ clips: open(), patterns, instruments, tracks, bpm: 120, ...over });
  /** As in the studio, but the test says when the song changes. */
  const live = (settings = {}) => { const fx = new BuguEffect(context, settings); fx.at = ['t1', 'b1']; return fx; };

  it('hears the melody, measures it once and gets a breath for every phrase', async () => {
    const fx = live(), kept = vi.fn();
    fx.onFit = kept;
    fx.hear(song());
    await settled();
    const [node] = nodes, { score } = sent(node, 'score')[0];
    expect(score.strokes).toEqual([0, 4, 8, 12]);
    expect(sent(node, 'swell').map((m) => m.id).sort()).toEqual([...new Set(score.breaths.map((b) => b.id))].sort());
    expect(kept).toHaveBeenCalledTimes(1);
    expect(kept.mock.calls[0][0]).toMatchObject({ key: 'street|0|', loudness: -21 });
    expect(fx.status.breath).toBe('ready');
    // The channel is rendered with what stands before Buğu, and with nothing after it
    expect(renders.mock.calls[0][1].mixerTracks.t1.insertEffects.map((f) => f.id)).toEqual(['fx0']);
    fx.hear(song());
    await settled();
    expect(kept).toHaveBeenCalledTimes(1);
    fx.disconnect();
  });

  it('makes only the breath whose phrase was edited again, and drops the old one', async () => {
    const fx = live();
    fx.hear(song());
    await settled();
    const [node] = nodes, before = sent(node, 'swell').length, ids = new Set(fx.score.breaths.map((b) => b.id)), count = renders.mock.calls.length;
    const moved = { ...patterns.p1, data: { ...patterns.p1.data, keys: keys.map((n) => (n.time === 32 ? { ...n, velocity: 60 } : n)) } };
    fx.hear(song({ patterns: { ...patterns, p1: moved } }));
    await settled();
    const news = sent(node, 'swell').slice(before), now = new Set(fx.score.breaths.map((b) => b.id));
    expect(news.filter((m) => m.swell)).toHaveLength(1);
    expect(news.find((m) => m.forget).forget).toEqual([...ids].filter((id) => !now.has(id)));
    expect(renders.mock.calls.length).toBe(count + 1);
    fx.disconnect();
  });

  it('does not play an outdated breath while the new one is made', async () => {
    const fx = live();
    fx.hear(song());
    await settled();
    let done;
    const plain = run.getMockImplementation();
    run.mockImplementation((task, data) => (task === 'swells' && !done ? new Promise((resolve) => { done = resolve; }) : plain(task, data)));
    fx.updateParameter('sound', 'snow');
    await settled();
    const { sound, score } = sent(nodes[0], 'sound').at(-1);
    expect(sound.key).toBe('snow|0|');
    fx.updateParameter('sound', 'lake'); // on to the next one before the first is ready
    await settled();
    done(score.breaths.map(({ id }) => ({ id, swell })));
    await settled();
    expect(sent(nodes[0], 'swell').some((m) => m.sound === 'snow|0|' && m.swell)).toBe(false);
    fx.disconnect();
  });

  it('has no breath where several channels, a recording or a bus arrive, and says why', async () => {
    const reason = async (over) => { const fx = live(); fx.hear(song(over)); await settled(); const { breath } = fx.status, count = fx.score?.breaths.length || 0; fx.disconnect(); return [breath, count]; };
    expect(await reason({ instruments: instruments.map((i) => ({ ...i, mixerTrackId: 't1' })) })).toEqual(['several', 0]);
    expect(await reason({ clips: [...open(), { type: 'audio', mixerChannelId: 't1', startTime: 0, duration: 4 }] })).toEqual(['audio', 0]);
    expect(await reason({ tracks: [...tracks, { id: 't3', output: 't1' }] })).toEqual(['bus', 0]);
    expect(await reason({ patterns: { p1: { id: 'p1', data: {}, length: 64 } } })).toEqual(['none', 0]);
  });

  it('still plays when the worker or the renderer fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    run.mockRejectedValue(new Error('no'));
    const fx = live();
    fx.hear(song());
    await settled();
    expect(fx.status.breath).toBe('failed');
    expect(sent(nodes[0], 'score')).toHaveLength(1);
    fx.disconnect();
  });

  it('holds the measured level when the distance moves, and measures a new sound again', async () => {
    const fx = live();
    fx.hear(song());
    await settled();
    const fits = () => run.mock.calls.filter(([task]) => task === 'fit').length, first = fits();
    for (let d = 0; d < 1; d += 0.1) { fx.updateParameter('mine', { street: { distance: d } }); await Promise.resolve(); await Promise.resolve(); }
    await settled();
    expect(fits()).toBe(first);
    expect(sent(nodes[0], 'levels').length).toBeGreaterThan(5);
    fx.updateParameter('sound', 'frost');
    await settled();
    expect(fits()).toBe(first + 1);
    fx.updateParameter('sound', 'street');
    await settled();
    expect(fits()).toBe(first + 1);
    fx.disconnect();
  });

  it('lets the song turn its dials without a new breath or a new measurement', async () => {
    const fx = live();
    fx.hear(song());
    await settled();
    const [node] = nodes, tasks = run.mock.calls.length;
    for (const heat of [0, 0.4, 0.8]) fx.move({ distance: 0.9, 'colour.heat': heat });
    fx.move({ distance: 0.9, 'colour.heat': 0.8 });
    await settled();
    const moves = sent(node, 'sound');
    expect(moves).toHaveLength(3);
    expect(new Set(moves.map((m) => m.sound.key))).toEqual(new Set(['street|0|']));
    expect(moves.map((m) => m.sound.recipe.colour.heat)).toEqual([0.011, 0.4, 0.8]); // the engine stays in
    expect(run.mock.calls.length).toBe(tasks);
    // A setting that changes meanwhile does not push the song aside
    fx.updateParameter('mine', { street: { distance: 0.1 } });
    await settled();
    expect(sent(node, 'sound').at(-1).sound.recipe.colour.heat).toBe(0.8);
    fx.move(null);
    expect(sent(node, 'sound').at(-1).sound.recipe).toEqual(resolve(fx.values).recipe);
    fx.disconnect();
  });

  it('gives a render its notes, breaths, levels and place at the start', async () => {
    const file = Object.assign(fakeContext(), { sampleRate: 44100 });
    setRenderPosition(file, 120, 8, () => 0.02, { clips: open(), patterns, instruments, tracks });
    const fx = new BuguEffect(file, { sound: 'snow' }, ['t1', 'b1']);
    expect(nodes).toHaveLength(0);
    await readyForRender(file);
    const { bugu } = nodes[0].options.processorOptions;
    expect(bugu).toMatchObject({ ready: true, sound: { key: 'snow|0|' }, clock: { beats: 8, time: 0.02, bpm: 120, end: null } });
    expect(bugu.score.strokes).toEqual([0, 4, 8, 12]);
    expect(bugu.swells.map(([id]) => id).sort()).toEqual([...new Set(bugu.score.breaths.map((b) => b.id))].sort());
    expect(Object.keys(bugu.airs)).toEqual(['snow']);
    // The level a project has saved is used as it is
    const saved = { key: 'snow|0|', loudness: -30, side: 1, pairs: Array(15).fill(0.002) }, other = Object.assign(fakeContext(), { sampleRate: 44100 });
    setRenderPosition(other, 120, 0, null, { clips: open(), patterns, instruments, tracks });
    run.mockClear();
    new BuguEffect(other, { sound: 'snow', fit: saved }, ['t1', 'b1']);  
    await readyForRender(other);
    expect(run.mock.calls.some(([task]) => task === 'fit')).toBe(false);
    expect(nodes[1].options.processorOptions.bugu.levels.input).toBeCloseTo(10 ** (10 / 20), 5);
    // Without a song, as when one sample is rendered, it still colours the sound
    const alone = Object.assign(fakeContext(), { sampleRate: 44100 });
    setRenderPosition(alone, 120);
    new BuguEffect(alone, {});  
    await readyForRender(alone);
    expect(nodes[2].options.processorOptions.bugu.sound.key).toBe('street|0|');
    fx.disconnect();
  });

  it('leaves nothing behind after fifty times', async () => {
    const calls = [];
    const transport = { bpm: 120, isPlaying: false, on: () => {} };
    followTransport(transport);
    for (let i = 0; i < 50; i++) { const fx = live(); fx.hear(song()); fx.disconnect(); expect(fx.views.size).toBe(0); }
    await settled();
    nodes.forEach((n) => n.port.postMessage.mockClear());
    syncEffects();
    nodes.forEach((n) => calls.push(...n.port.postMessage.mock.calls));
    expect(calls).toHaveLength(0);
    expect(nodes.every((n) => n.disconnect.mock.calls.length)).toBe(true);
  });
});
