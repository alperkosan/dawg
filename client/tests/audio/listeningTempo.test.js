/** What Dalgakıran, Crate and Buğu work out in the background, in a song that moves its tempo. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeContext } from './fakeAudio';
import { Picture } from '@/components/plugins/make-room/Picture';
import { msAt } from '@/components/plugins/make-room/sound';
import { BuguEffect, readyForRender } from '@/lib/audio/effects/bugu/BuguEffect';
import { songNow } from '@/lib/audio/effects/bugu/live';
import { workshop } from '@/lib/audio/effects/bugu/workshop';
import { passageOf } from '@/lib/audio/effects/crate/listen';
import { wholeSong } from '@/lib/audio/effects/make-room/live';
import { LONGEST, emptyRenders, passagesOf, soundOf, sourceOf } from '@/lib/audio/effects/make-room/material';
import { followTransport, renderSong, setRenderPosition, syncEffects } from '@/lib/audio/effects/songTempo';
import * as engine from '@/lib/audio/RenderEngine';
import { TempoMap, mapOfPart, tempoTarget } from '@/lib/automation/tempoMap';
import { positionOf } from '@/lib/automation/songAutomation';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

const RATE = 48000, BPM = 120;
const note = (time, pitch = 40, length = 2) => ({ id: `${time}`, time, pitch, length, velocity: 100 });
const meets = (id, first = 0) => ({ id, length: 64, data: { bass: [note(first), note(32)], kick: [0, 16, 32, 48].map((t) => note(t, 60, 1)) } });
const clip = (patternId, startTime, duration = 16) => ({ id: `${patternId}${startTime}`, type: 'pattern', patternId, startTime, duration });
const patterns = { a: meets('a'), b: meets('b', 8) };
const instruments = [{ id: 'bass', type: 'zenith', mixerTrackId: 'low' }, { id: 'kick', type: 'sample', mixerTrackId: 'k' }];
const tracks = [{ id: 'master' }, { id: 'low', output: 'master', insertEffects: [{ id: 'room', type: 'MakeRoom', settings: {} }] }, { id: 'k', output: 'master' }];
const song = (over = {}) => ({ clips: [clip('a', 0), clip('a', 16), clip('a', 32)], patterns, openId: null, instruments, tracks, bpm: BPM, tempo: null, ...over });
const laid = (s) => passagesOf(s, sourceOf(s, 'low'), [sourceOf(s, 'k')]);
/** As the song has it, in 24 steps a beat: 120 for 16 beats, then up to 180, then at once 60. */
const curve = new TempoMap(BPM, [...Array.from({ length: 384 }, (_, i) => ({ beat: 16 + i / 24, bpm: 120 * 1.5 ** ((i + 0.5) / 384) })), { beat: 32, bpm: 60 }]);

/** Is a passage in the recording as long as in the song, at every sixteenth? */
function sameSpeed({ tempo, passages }, map) {
  for (const p of passages) for (let beat = 0; beat <= p.to - p.from; beat += 0.25) {
    const there = map.secondsBetween(p.from, p.from + beat), here = (tempo || new TempoMap(BPM)).secondsBetween(p.at, p.at + beat);
    expect(Math.abs(here - there)).toBeLessThan(1e-9);
  }
}

describe('a part of a song keeps its tempo', () => {
  it('is no map where all of it is at the tempo of the project', () => {
    expect(mapOfPart(120, [])).toBeNull();
    expect(mapOfPart(120, [{ beat: 0, bpm: 120 }, { beat: 4, bpm: 120 + 1e-10 }])).toBeNull();
    expect(mapOfPart(120, [{ beat: 0, bpm: 120 }, { beat: 4, bpm: 90 }, { beat: 8, bpm: 90 }])).toEqual(new TempoMap(120, [{ beat: 4, bpm: 90 }]));
  });

  it('tells a render its map only where the tempo moves', () => {
    const still = {}, moving = {};
    setRenderPosition(still, BPM, 0, null, { clips: [] }, new TempoMap(BPM));
    setRenderPosition(moving, BPM, 0, null, { clips: [] }, curve, 48);
    expect(renderSong(still)).toEqual({ clips: [], bpm: BPM });
    expect(renderSong(moving).tempo).toBe(curve);
  });
});

describe('Dalgakıran listens at the tempo of the song', () => {
  it('hears the same notes once for each tempo, as fast as they are in the song', () => {
    const found = laid(song({ tempo: curve }));
    expect(found.passages.map((p) => [p.from, p.to])).toEqual([[0, 16], [16, 32], [32, 48]]);
    expect(new Set(found.where.song).size).toBe(3);
    sameSpeed(found, curve);
  });

  it('names what is at the tempo of the project as before, and changes nothing at one tempo', () => {
    const before = laid(song()), kept = laid(song({ tempo: new TempoMap(BPM, [{ beat: 0, bpm: BPM }]) }));
    expect(before.passages).toHaveLength(1);
    expect(before.tempo).toBeNull();
    expect(kept.tempo).toBeNull();
    expect([kept.where, kept.clips, kept.beats]).toEqual([before.where, before.clips, before.beats]);
    expect(laid(song({ tempo: curve })).passages[0].key).toBe(before.passages[0].key);
  });

  it('begins a recording where it stands in the song, and leaves silence at the tempo of the project', () => {
    const voice = { id: 'v', type: 'audio', assetId: 'x', startTime: 0, duration: 48, mixerChannelId: 'low' }, found = laid(song({ tempo: curve, clips: [...song().clips, voice] }));
    const parts = found.clips.filter((c) => c.type === 'audio');
    expect(parts.map((c) => c.sampleOffset)).toEqual([0, 16, 32].map((beat) => expect.closeTo(curve.secondsAt(beat), 9)));
    const gap = laid(song({ tempo: curve, clips: [clip('a', 16), clip('a', 48)] }));
    expect(gap.tempo.bpmAt(gap.passages[0].at - 0.5)).toBe(BPM);
    expect(gap.tempo.bpmAt(gap.passages[1].at - 0.5)).toBe(BPM);
    sameSpeed(gap, curve);
  });

  it('plays the open pattern at the tempo of the project, and asks no other pattern for what the song has', () => {
    const slow = new TempoMap(BPM, [{ beat: 0, bpm: 60 }]);
    const open = laid(song({ tempo: slow, openId: 'a' })), closed = laid(song({ tempo: slow }));
    expect(open.passages.map((p) => p.line)).toEqual(['song', 'a']);
    const own = open.passages[1];
    expect(open.tempo.secondsBetween(own.at, own.at + 16)).toBeCloseTo(8, 9);
    expect(open.where.a).toEqual([own.key]);
    expect(closed.passages.map((p) => p.line)).toEqual(['song']);
    expect(closed.where.a).toEqual(closed.where.song.slice(0, 1));
  });

  it('hears all notes of a long song before it hears some again at another tempo, and shows the nearest', () => {
    const clips = Array.from({ length: 20 }, (_, i) => clip(i === 19 ? 'b' : 'a', i * 16)), rise = new TempoMap(BPM, Array.from({ length: 320 }, (_, i) => ({ beat: i, bpm: 90 + i / 4 })));
    const found = laid(song({ clips, tempo: rise })), kept = new Set(found.passages.map((p) => p.key));
    expect(found.passages.some((p) => p.from === 19 * 16)).toBe(true);
    expect(found.unheard).toBeGreaterThan(0);
    expect(found.tempo.secondsBetween(0, found.beats)).toBeLessThanOrEqual(LONGEST + 1);
    expect(found.where.song.every((key) => kept.has(key))).toBe(true);
    const last = found.passages.filter((p) => p.from < 19 * 16).at(-1);
    expect(found.where.song[18]).toBe(last.key); // the fastest that was heard is the nearest
  });

  it('renders again when the tempo is another, and never for the same twice', async () => {
    emptyRenders();
    const renderClipsToAudio = vi.fn(async (_, { tempo, rangeEndBeats, sampleRate, bpm }) => {
      const length = Math.round((tempo ? tempo.secondsAt(rangeEndBeats) : (rangeEndBeats * 60) / bpm) * sampleRate), x = new Float32Array(length);
      return { audioBuffer: { numberOfChannels: 2, getChannelData: () => x } };
    });
    vi.spyOn(engine, 'getRenderEngine').mockReturnValue({ renderClipsToAudio });
    const hear = (tempo) => { const s = song({ tempo }), found = laid(s); return soundOf(s, 'low', 'room', found, RATE).then((x) => ({ x, found })); };
    const still = await hear(null), moving = await hear(curve);
    await hear(curve);
    await hear(new TempoMap(BPM, [{ beat: 16, bpm: 100 }]));
    expect(renderClipsToAudio.mock.calls.map(([, o]) => Boolean(o.tempo))).toEqual([false, true, true]);
    expect(still.x.length).toBe(Math.round((still.found.beats * 60 * RATE) / BPM));
    expect(moving.x.length).toBe(Math.round(moving.found.tempo.secondsAt(moving.found.beats) * RATE));
    vi.restoreAllMocks();
    emptyRenders();
  });
});

describe('the picture of Dalgakıran', () => {
  const canvas = () => ({ getContext: () => null }), tempo = curve;
  const view = (s, line = 'song') => { const p = new Picture({ style: {} }, canvas(), canvas(), { page() {}, hand() {}, place: () => 0 }); p.size = { width: 1100, height: 230, small: false }; p.open({ laid: laid(s), bpm: BPM, line, key: 'x' }); return p; };

  it('has the song where it is heard in the recording, on every beat', () => {
    const p = view(song({ tempo })), { laid: found } = p.song;
    for (let beat = 0; beat < 48; beat += 0.75) {
      const passage = found.passages[Math.floor(beat / 16)], ms = p._follow(beat);
      expect(ms).toBeCloseTo(1000 * (found.tempo.secondsAt(passage.at) + curve.secondsBetween(passage.from, beat)), 6);
      expect(p.range.from).toBeLessThanOrEqual(ms);
      expect(p.range.to).toBeGreaterThan(ms);
      expect(p.number).toBe(Math.floor(beat / 4 / p.count) * p.count + 1);
    }
  });

  it('draws its lines on the beats, and as many bars as the slowest one leaves room for', () => {
    const p = view(song({ tempo })), one = view(song());
    expect(p.count).toBeLessThan(one.count); // at 60 a bar needs twice the room
    p.turn(p.pages.findIndex((q) => q.passage.from === 16));
    const lines = Array.from({ length: 5 }, (_, k) => p._msOf(k) - p._msOf(0));
    lines.forEach((ms, k) => expect(ms).toBeCloseTo(1000 * curve.secondsBetween(16, 16 + k), 6));
    // At one tempo: the numbers of before, to the last digit
    expect(one.range.to - one.range.zero).toBeCloseTo((one.count * 240000) / BPM, 9);
    expect(msAt({ laid: laid(song()), bpm: 85 }, 7.3)).toBe((7.3 * 60000) / 85);
  });

  it('starts the song at the bars that are seen, at the tempo they are seen at', () => {
    const p = view(song({ tempo }));
    p.turn(p.pages.findIndex((q) => q.passage.from === 32 && q.bar === p.count));
    expect(p.spotIn('song')).toBe(32 + 4 * p.count);
  });
});

describe('Crate listens at the tempo of the song', () => {
  it('takes the bars as fast as they are, and not more than it can hold', () => {
    const many = { ...patterns, busy: { id: 'busy', length: 64, data: { bass: Array.from({ length: 16 }, (_, i) => note(i * 4)) } } };
    const s = song({ patterns: many, clips: [clip('a', 0), clip('busy', 32)], tempo: curve }), source = { tracks: new Set(['low']), players: [instruments[0]], audio: false };
    const found = passageOf(s, source);
    expect(found.beats).toBe(8); // two bars at 60 are eight seconds, three would be twelve
    expect(found.tempo.secondsBetween(0, found.beats)).toBeCloseTo(8, 9);
    const still = passageOf({ ...s, tempo: null }, source);
    expect([still.beats, still.tempo]).toEqual([16, null]);
    expect(passageOf({ ...s, clips: [] }, source).tempo).toBeNull(); // only sketched: the tempo of the project
  });
});

describe('what the studio plays now', () => {
  const target = tempoTarget(BPM), tempoClip = (bpm) => ({ id: 'tempo', type: 'automation', trackId: 't', startTime: 0, duration: 16, target, points: [{ time: 0, value: positionOf(target, bpm) }] });
  beforeEach(() => {
    usePlaybackStore.setState({ bpm: BPM, playbackMode: 'song' });
    useArrangementStore.setState({ patterns, activePatternId: 'a', arrangementTracks: [{ id: 't' }], arrangementClips: [clip('a', 0), tempoClip(90)] });
  });

  it('comes with its tempo, but not for a pattern by itself', () => {
    expect(wholeSong(['low', 'room']).tempo.bpmAt(4)).toBeCloseTo(90, 6);
    expect(songNow().tempo.bpmAt(4)).toBeCloseTo(90, 6);
    usePlaybackStore.setState({ playbackMode: 'pattern' });
    expect(songNow().tempo).toBeNull();
    useArrangementStore.setState({ arrangementClips: [clip('a', 0)] });
    expect(wholeSong(['low', 'room']).tempo).toBeNull();
  });
});

describe('the breaths of Buğu', () => {
  const chord = (time, pitches) => pitches.map((pitch) => ({ id: `${time}${pitch}`, time, pitch, length: 12, velocity: 100 }));
  const melody = { p: { id: 'p', length: 64, data: { keys: [...chord(0, ['A3', 'C4']), ...chord(32, ['A3', 'C4'])] } } }, player = [{ id: 'keys', type: 'zenith', mixerTrackId: 't1' }];
  const channel = [{ id: 'master' }, { id: 't1', output: 'master', insertEffects: [{ id: 'b1', type: 'Bugu', settings: {} }] }];
  const melodies = (tempo) => ({ clips: [0, 16, 32].map((at) => clip('p', at)), patterns: melody, instruments: player, tracks: channel, bpm: BPM, ...(tempo && { tempo }) });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 60));
  let nodes, run;

  beforeEach(() => {
    nodes = [];
    vi.stubGlobal('AudioWorkletNode', class {
      constructor(_, __, options) { this.options = options; this.parameters = new Map(); this.port = { postMessage: vi.fn(), addEventListener() {}, removeEventListener() {}, start() {} }; nodes.push(this); }
      connect() {} disconnect() {}
    });
    vi.spyOn(engine, 'getRenderEngine').mockReturnValue({ renderClipsToAudio: async (_, { bpm, rangeEndBeats }) => ({ audioBuffer: { numberOfChannels: 2, getChannelData: () => new Float32Array(Math.round((rangeEndBeats * 60 * RATE) / bpm)).fill(0.1) } }) });
    run = vi.spyOn(workshop, 'run').mockImplementation(async (task, data) => (task === 'fit' ? { loudness: -20, side: 1, pairs: Array(15).fill(0.01) }
      : task === 'swells' ? data.phrases.map(({ id }) => ({ id, swell: { bpm: data.bpm, data: [new Float32Array(9), new Float32Array(9)] } })) : [new Float32Array(9), new Float32Array(9)]));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); followTransport({ on() {} }); });

  const file = async (tempo) => {
    const context = Object.assign(fakeContext(), { sampleRate: RATE });
    setRenderPosition(context, BPM, 0, null, melodies(), tempo || new TempoMap(BPM), 48);
    nodes = [];
    new BuguEffect(context, { sound: 'street' }, ['t1', 'b1']);
    await readyForRender(context);
    return nodes[0].options.processorOptions.bugu;
  };

  it('are made at the tempo that leads to their phrase, and like before where that is the tempo of the project', async () => {
    const still = await file(null), moving = await file(curve), swells = Object.fromEntries(moving.swells);
    expect(still.tempo).toBeUndefined();
    expect(moving.tempo).toBe(curve);
    expect(new Set(still.score.breaths.map((b) => b.id)).size).toBe(1);
    const at = (beat) => { const { id } = moving.score.breaths.find((b) => b.beat === beat); return swells[id].bpm; };
    expect(moving.score.breaths[0].id).toBe(still.score.breaths[0].id);
    expect(at(0)).toBe(BPM);
    expect(at(16)).toBe(BPM); // the way there still has the old tempo
    for (const [beat, bpm] of [[24, 60 * 0.5 / curve.secondsBetween(23.5, 24)], [32, 180], [40, 60]]) expect(Math.abs(Math.log2(at(beat) / bpm))).toBeLessThanOrEqual(1 / 24 + 0.01);
    expect(moving.score.strokes).toEqual(still.score.strokes);
  });

  it('come anew when the tempo is drawn anew, and only where it changed', async () => {
    const context = fakeContext(), on = {}, transport = { bpm: BPM, ppq: 96, currentTick: 0, isPlaying: false, tempoMap: new TempoMap(BPM), on: (name, callback) => { on[name] = callback; } };
    followTransport(transport);
    const fx = Object.assign(new BuguEffect(context, { sound: 'street' }), { at: ['t1', 'b1'] }), sent = (type) => nodes[0].port.postMessage.mock.calls.map(([m]) => m).filter((m) => m.type === type);
    fx.hear(melodies());
    await settled();
    expect(sent('tempo')).toEqual([]);
    const made = () => run.mock.calls.filter(([task]) => task === 'swells').map(([, d]) => d.bpm), before = sent('score').at(-1).score.breaths;
    expect(made()).toEqual([BPM]);
    transport.tempoMap = curve;
    on.tempomap();
    fx.hear(melodies(curve));
    await settled();
    expect(sent('tempo').map((m) => m.tempo)).toEqual([curve]);
    const after = sent('score').at(-1).score.breaths;
    expect(after.map((b) => b.beat)).toEqual(before.map((b) => b.beat));
    expect(after[0].id).toBe(before[0].id);
    expect(after.at(-1).id).not.toBe(before.at(-1).id);
    expect(made().slice(1)).not.toContain(BPM);
    transport.tempoMap = new TempoMap(BPM);
    syncEffects();
    expect(sent('tempo').at(-1).tempo).toBeNull();
    fx.disconnect();
  });
});
