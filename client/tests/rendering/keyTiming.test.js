import { describe, expect, it, vi } from 'vitest';
import { cut, partOf, playInto, withKeys } from '@/lib/audio/keyTracks';
import { connectKeys, mixerTiming, routeLatency } from '@/lib/audio/mixerRoutes';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { clean, keysOf } from '@/lib/audio/effects/make-room/settings';

const RATE = 48000, late = (n) => ({ id: `l${n}`, type: 'Late', settings: { n } }), room = (more) => ({ id: 'room', type: 'MakeRoom', settings: { found: ['kick'], ...more } });
vi.spyOn(EffectFactory, 'getLatencySamples').mockImplementation((type, settings) => (type === 'Late' ? settings.n : 0));
const song = (bass, kick, more = {}) => ({ master: { id: 'master', insertEffects: [late(500)] }, bass: { id: 'bass', insertEffects: bass }, kick: { id: 'kick', insertEffects: kick }, ...more });
/** Samples from where both are heard by the effect to where both are added up: they have to be the same. */
function met(tracks) {
  const { effects, faders, waits, keys } = mixerTiming(tracks, RATE), [{ sources: [source] }] = keys, samples = (s) => Math.round(s * RATE);
  return { bass: samples(effects.get('room').seconds), kick: samples(faders.get('kick') - source.seconds), wait: waits.get('kick') || 0, key: samples(source.seconds) };
}

describe('where a bass meets its kick', () => {
  it('changes nothing for a mixer without one', () => {
    const tracks = song([late(30)], [late(90)]);
    expect(mixerTiming(tracks, RATE).waits.size).toBe(0);
    expect(routeLatency('kick', tracks, RATE)).toBe(590);
  });

  it('hears the kick at the same sample, whatever stands before or behind', () => {
    expect(met(song([late(200), room()], [late(64)]))).toMatchObject({ bass: 500, kick: 500, wait: 0, key: 0 });
    // Behind it the bass goes a longer way: the kick waits after it was heard
    const behind = song([room(), late(240)], [late(64)]);
    expect(met(behind)).toMatchObject({ bass: 740, kick: 740, wait: 240, key: 0 });
    expect(routeLatency('kick', behind, RATE)).toBe(64 + 240 + 500);
    expect(routeLatency('kick', behind, RATE, false)).toBe(64 + 240);
    // The kick goes a longer way: the key waits
    const group = { drums: { id: 'drums', insertEffects: [late(300)] } };
    expect(met({ ...song([room()], []), ...group, kick: { id: 'kick', output: 'drums' } })).toMatchObject({ bass: 500, kick: 500, wait: 0, key: 300 });
    // Switched off, it hears nobody
    expect(mixerTiming(song([{ ...room(), bypass: true }, late(240)], []), RATE).keys).toEqual([]);
  });

  it('puts it into running channels, and out again', () => {
    const node = () => ({ out: new Set(), delayTime: { setValueAtTime: vi.fn() }, connect(to) { this.out.add(to); }, disconnect(to) { if (to) this.out.delete(to); else this.out.clear(); } });
    const channel = (effects = []) => Object.assign(Object.create(MixerInsert.prototype), { output: node(), keys: new Map(), effects: new Map(effects), audioContext: { currentTime: 0, createDelay: node } });
    const effect = { node: { keyNode: node() } }, inserts = new Map([['bass', channel([['room', effect]])], ['kick', channel()]]), master = node(), bus = node(), kick = inserts.get('kick');
    kick._playInto(master);
    connectKeys(inserts, mixerTiming(song([room(), late(240)], []), RATE), RATE);
    const [{ delay }] = inserts.get('bass').keys.get('room');
    expect(kick.output.out).toEqual(new Set([kick.wait, delay]));
    expect(delay.out.has(effect.node.keyNode)).toBe(true);
    expect(kick.wait.out.has(master)).toBe(true);
    expect(kick.waiting).toBeCloseTo(240 / RATE, 9);
    // Routed elsewhere, those who listen stay
    kick._playInto(bus);
    expect(kick.wait.out).toEqual(new Set([bus]));
    expect(kick.output.out.has(delay)).toBe(true);
    connectKeys(inserts, mixerTiming(song([], []), RATE), RATE);
    expect(kick.output.out.has(delay)).toBe(false);
    expect(inserts.get('bass').keys.size).toBe(0);
    expect(kick.waiting).toBe(0);
  });
});

describe('a part of the song by itself', () => {
  const note = (time) => ({ time, pitch: 40, length: 1 }), patterns = { low: { id: 'low', length: 16, data: { b: [note(0)] } }, drums: { id: 'drums', length: 16, data: { k: [note(0), note(8)], h: [note(4)] } } };
  const instruments = { b: { id: 'b', mixerTrackId: 'bass' }, k: { id: 'k', mixerTrackId: 'kick' }, h: { id: 'h', mixerTrackId: 'hat' } };
  const mixerTracks = { bass: { id: 'bass', insertEffects: [room(), { id: 'c', type: 'Compressor', settings: { scSourceId: 'kick' } }] }, kick: { id: 'kick', output: 'group', sends: [{ busId: 'hall', level: 1 }] }, group: { id: 'group' }, hat: { id: 'hat' } };
  const clips = [{ id: 'c1', patternId: 'low', startTime: 4, duration: 4 }], around = [...clips, { id: 'c2', patternId: 'drums', startTime: 0, duration: 16 }];

  it('hears the kick of another clip, silently, and only for as long as it plays', () => {
    const made = withKeys(clips, { patterns, instruments, mixerTracks, around, bpm: 120 });
    expect(made.mixerTracks['key:kick']).toMatchObject({ silent: true, output: null, sends: [] });
    expect(keysOf(made.mixerTracks.bass.insertEffects[0])).toEqual(['key:kick']);
    expect(made.mixerTracks.bass.insertEffects[1].settings.scSourceId).toBe('key:kick');
    expect(made.clips).toHaveLength(2);
    expect(made.clips[1]).toMatchObject({ patternId: 'key:drums', startTime: 4, duration: 4, patternOffset: 16 });
    expect(Object.keys(made.patterns['key:drums'].data)).toEqual(['key:k']);
    expect(made.instruments['key:k']).toMatchObject({ id: 'k', mixerTrackId: 'key:kick' });
    expect(mixerTracks.bass.insertEffects[0].settings).toEqual({ found: ['kick'] }); // the project is left alone
  });

  it('is left as it is when nothing else plays, or nobody listens', () => {
    const all = { patterns, instruments, mixerTracks, bpm: 120 };
    expect(withKeys(around, { ...all, around }).clips).toBe(around);
    expect(withKeys(clips, { ...all, around: undefined }).mixerTracks).toBe(mixerTracks);
    expect(withKeys(clips, { ...all, mixerTracks: { ...mixerTracks, bass: { id: 'bass' } }, around }).clips).toBe(clips);
  });

  it('gives a stem the silent kick of its pattern', () => {
    const pattern = { id: 'p', length: 16, data: { ...patterns.low.data, ...patterns.drums.data }, instruments, mixerTracks }, stem = partOf(pattern, ['b']);
    expect(Object.keys(stem.data)).toEqual(['b', 'key:k']);
    expect(stem.mixerTracks['key:kick'].silent).toBe(true);
    expect(Object.keys(partOf(pattern, ['h']).data)).toEqual(['h']);
  });

  it('cuts clips where they are, recordings in their own seconds', () => {
    expect(cut({ startTime: 0, duration: 4 }, 4, 8, 120)).toBeNull();
    expect(cut({ type: 'audio', startTime: 2, duration: 8, sampleOffset: 1, playbackRate: 2, fadeIn: 1, fadeOut: 1 }, 4, 20, 120)).toMatchObject({ startTime: 4, duration: 6, sampleOffset: 3, fadeIn: 0, fadeOut: 1 });
    expect(playInto({ a: { output: 'g' }, g: {}, b: { output: 'a' }, c: {} }, 'g')).toEqual(new Set(['g', 'a', 'b']));
  });
});

it('opens what a later version or a broken file holds', () => {
  for (const bad of [null, 5, { depth: 'x', back: null, kicks: 7, found: [3, 'kick'] }, { depth: NaN, top: -4, align: 'yes' }]) {
    const s = clean(bad);
    expect(['depth', 'back', 'top', 'bottom', 'hit', 'align'].every((name) => Number.isFinite(s[name]))).toBe(true);
    expect(Array.isArray(s.kicks) && s.found.every((id) => typeof id === 'string')).toBe(true);
  }
  expect(clean({ later: 1 }).later).toBe(1);
});
