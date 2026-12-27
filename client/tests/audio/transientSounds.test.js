import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeContext } from './fakeAudio';
import { DRUM_KITS } from '@/config/drumKits';
import { TransientEffect, readyForRender } from '@/lib/audio/effects/transient/TransientEffect';
import { cleanSounds, recordingOf, scoreOf, soundId, soundsIn } from '@/lib/audio/effects/transient/sounds';
import { setRenderPosition } from '@/lib/audio/effects/songTempo';
import { TempoMap } from '@/lib/automation/tempoMap';
import { SongClock } from '../../public/worklets/song-clock.js';

vi.mock('@/lib/audio/effects/transient/levels', () => ({ levelsFor: async (_, __, sounds) => sounds.map(({ id }) => ({ of: id })) }));

const { pads } = DRUM_KITS[0], at = (name) => pads.find((pad) => pad.name === name), hit = (time, pitch, velocity = 127) => ({ time, pitch, velocity, length: 1 });
const kit = { id: 'k', name: 'Kit', type: 'sample', mixerTrackId: 't1', pads };
const patterns = { p: { id: 'p', length: 16, data: { k: [hit(0, 36), hit(4, 38), hit(4, 42), hit(12, 38, 64), hit(14, 99)] } } };
const song = (more = {}) => ({ clips: [{ patternId: 'p', startTime: 0, duration: 4 }], patterns, instruments: [kit], tracks: [{ id: 't1', output: 'master' }], bpm: 120, ...more });
const snare = 'k|boom-bap/Snare_mix';

describe('the sounds of a channel, read from its notes', () => {
  it('finds the pads that are hit, and every hit with how loud it is', () => {
    const sounds = soundsIn(song(), 't1');
    expect(sounds.map(({ name }) => name)).toEqual(['Kick', 'Snare', 'Hat']);
    const score = scoreOf(song(), sounds);
    expect(score.map(({ beat, sound }) => [beat, sounds[sound].name])).toEqual([[0, 'Kick'], [1, 'Snare'], [1, 'Hat'], [3, 'Snare']]);
    expect(score[3].louder).toBeCloseTo(20 * Math.log10(64 / 127), 3);
    expect(soundsIn(song(), 't2')).toEqual([]);
  });

  it('follows clips that repeat, begin later or are cut', () => {
    const sounds = soundsIn(song(), 't1'), beats = (clip) => scoreOf(song({ clips: [{ patternId: 'p', ...clip }] }), sounds).filter(({ sound }) => sounds[sound].name === 'Snare').map(({ beat }) => beat);
    expect(beats({ startTime: 8, duration: 8 })).toEqual([9, 11, 13, 15]);
    expect(beats({ startTime: 8, duration: 2, patternOffset: 8 })).toEqual([9]);
    expect(beats({ startTime: 0, duration: 4, muted: true })).toEqual([]);
  });

  it('keeps the settings of a sound with its recording, not with its key', () => {
    const moved = { ...kit, pads: pads.map((pad) => (pad.name === 'Snare' ? { ...pad, note: 60 } : pad)) }, other = { ...kit, pads: pads.map((pad) => (pad.name === 'Snare' ? { ...at('Crash'), note: 38 } : pad)) }, without = { ...kit, pads: pads.filter((pad) => pad.name !== 'Snare') };
    expect(soundId(kit, at('Snare'))).toBe(snare);
    expect(soundId(moved, moved.pads.find((pad) => pad.note === 60))).toBe(snare);
    expect(soundsIn(song({ instruments: [other] }), 't1').map(({ id }) => id)).not.toContain(snare);
    expect(soundsIn(song({ instruments: [without] }), 't1').map(({ id }) => id)).not.toContain(snare);
    expect(cleanSounds({ a: { attack: 99, tail: 'x' }, b: null })).toEqual({ a: { attack: 12, tail: 0, ring: 0 } });
    expect([null, {}, [], 'x', { a: 3 }].map(cleanSounds)).toEqual([null, null, null, null, null]);
  });

  it('reads a recording as the pad plays it', async () => {
    const buffer = { numberOfChannels: 1, sampleRate: 44100, length: 44100, getChannelData: () => new Float32Array(44100) }, load = async () => buffer;
    expect(await recordingOf({ instrument: kit, pad: { ...at('Snare'), decay: 200, pitch: 12 } }, load)).toMatchObject({ rate: 88200, decay: 0.2 });
    expect((await recordingOf({ instrument: kit, pad: at('Snare') }, load)).decay).toBe(Infinity);
    expect(await recordingOf({ instrument: { id: 's', type: 'zenith' }, pad: null }, load)).toBeNull();
  });
});

describe('a clock for notes', () => {
  const rate = 48000, list = Array.from({ length: 64 }, (_, beat) => ({ beat })), notes = (clock, from, to) => { const found = []; for (let frame = from; frame < to; frame += 128) clock.each(list, frame, frame + 128, (note, at) => found.push([note.beat, at])); return found; };

  it('counts beats, also round a loop and from the middle of a song', () => {
    const clock = new SongClock(rate);
    clock.set({ beats: 5.5, time: 1, bpm: 120, start: 4, end: 8 }, 0);
    expect(notes(clock, 0, rate * 4).map(([beat]) => beat)).toEqual([6, 7, 4, 5, 6, 7]);
    expect(notes(clock, 0, rate * 4).map(([, at]) => at)).toEqual([60000, 84000, 108000, 132000, 156000, 180000]);
    // The loop comes round as announced: nothing has jumped
    expect(clock.set({ beats: 4, time: 2.25, bpm: 120, start: 4, end: 8 }, 2.3 * rate)).toBe(false);
    expect(clock.set({ beats: 1, time: 3, bpm: 120, start: 0, end: null }, 3 * rate)).toBe(true);
    expect(clock.set(null, 3 * rate)).toBe(true);
    expect(notes(clock, 0, rate)).toEqual([]);
  });

  it('follows a tempo that moves, to the sample', () => {
    const map = new TempoMap(100, [{ beat: 2, bpm: 140 }, { beat: 5, bpm: 70 }, { beat: 9, bpm: 180 }]), clock = new SongClock(rate);
    clock.setTempo(structuredClone({ ...map }), 0);
    clock.set({ beats: 1, time: 0.5, bpm: 100, start: 3, end: 10 }, 0);
    const found = notes(clock, 0, rate * 9);
    expect(found.slice(0, 11).map(([beat]) => beat)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 3, 4]);
    for (const [beat, frame] of found.slice(0, 9)) expect(Math.abs(frame - (0.5 + map.secondsBetween(1, beat)) * rate)).toBeLessThan(1);
    expect(Math.abs(found[9][1] - (0.5 + map.secondsBetween(1, 10)) * rate)).toBeLessThan(1);
  });
});

describe('Transient tells its processor the notes', () => {
  afterEach(() => vi.restoreAllMocks());
  const posted = [];
  const make = (settings, context) => {
    posted.length = 0;
    const listeners = new Set();
    vi.stubGlobal('AudioWorkletNode', class {
      constructor() { this.parameters = new Map(); this.connect = () => {}; this.disconnect = () => {}; this.port = { postMessage: (m) => { posted.push(m); if (m.type === 'sounds') queueMicrotask(() => listeners.forEach((f) => f({ data: { type: 'heard' } }))); }, addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f) }; }
    });
    return new TransientEffect(context, 'transient-designer', 'transient-designer-processor', 'TransientDesigner', {}, settings, ['t1', 'fx']);
  };
  const render = async (settings) => { const context = fakeContext(); setRenderPosition(context, 120, 8, null, song()); make(settings, context); await readyForRender(context); return posted; };

  it('before a render begins, only for sounds that are set by themselves', async () => {
    expect(await render({ engine: 1, attack: 3 })).toEqual([]);
    expect(await render({ attack: 3, sounds: { [snare]: { attack: 6 } } })).toEqual([]); // an older engine knows no sounds
    const [clock, told] = await render({ engine: 1, attack: 3, sounds: { [snare]: { attack: 6, tail: 120, ring: 0 }, gone: { attack: 9 } } });
    expect(clock).toMatchObject({ type: 'clock', clock: { beats: 8, bpm: 120 } });
    // The others go with the channel, also where the song moves its settings
    expect(told.sounds.map(({ id, follows, attack, tail }) => [id, follows, attack, tail])).toEqual([['k|boom-bap/Kick_mix', true, undefined, undefined], [snare, undefined, 6, 120], ['k|boom-bap/Hat_mix', true, undefined, undefined]]);
    expect(told.sounds[1].levels).toEqual({ of: snare });
    expect(told.strangers).toBe(false);
    expect(told.score).toHaveLength(4);
  });
});
