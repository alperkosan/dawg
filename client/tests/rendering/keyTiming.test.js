import { describe, expect, it, vi } from 'vitest';
import { complete, cut, meeting, partOf, playInto, withKeys } from '@/lib/audio/keyTracks';
import { connectKeys, mixerTiming, routeLatency } from '@/lib/audio/mixerRoutes';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { clean, keysOf, originalOf, partsOf } from '@/lib/audio/effects/make-room/settings';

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

describe('a kick that shares its channel with other drums', () => {
  const PADS = [{ note: 36, name: 'Kick' }, { note: 38, name: 'Snare' }], note = (time, pitch) => ({ time, pitch, length: 1 });
  const instruments = { b: { id: 'b', mixerTrackId: 'bass' }, kit: { id: 'kit', mixerTrackId: 'drums', pads: PADS, chokeGroup: 'x' } }, one = 'drums|kit|36';
  const data = { b: [note(0, 30)], kit: [note(0, 36), note(4, 38), note(8, 36)] }, patterns = { p: { id: 'p', length: 16, data } }, clips = [{ id: 'c', patternId: 'p', startTime: 0, duration: 4 }];
  const tracks = (found, more = {}) => ({ bass: { id: 'bass', gain: 0.5, insertEffects: [room({ found: [found] })] }, drums: { id: 'drums', gain: 0.8, pan: 0.2, insertEffects: [late(64)] }, ...more });

  it('says in its id which one it is', () => {
    expect(partsOf('drums')).toMatchObject({ track: 'drums', instrument: null });
    expect(partsOf(one)).toMatchObject({ track: 'drums', instrument: 'kit', note: 36, mark: null });
    expect(partsOf(`own:${one}`)).toMatchObject({ track: 'drums', mark: 'own' });
    expect(partsOf('key:drums')).toMatchObject({ track: 'key:drums', instrument: null });
    expect([`key:${one}`, `own:${one}:p`, 'key:kit', 'p'].map(originalOf)).toEqual(['kit', 'p', 'kit', 'p']);
  });

  it('is listened to in front of the effects of that channel, at the sample at which it meets the bass', () => {
    const { keys, waits, effects, routes } = mixerTiming(tracks(one), RATE), [{ sources: [source] }] = keys;
    expect(source).toMatchObject({ id: one, own: false });
    expect(Math.round((effects.get('room').seconds + source.seconds) * RATE)).toBe(routes.get('drums'));
    expect(waits.size).toBe(0);
    // The bass goes a longer way behind it: the whole channel of the kick waits
    const long = tracks(one);
    long.bass.insertEffects.push(late(200));
    expect(mixerTiming(long, RATE).waits.get('drums')).toBe(200 - 64);
  });

  it('gets a silent channel of its own in every render, with its notes alone and without the effects', () => {
    const made = withKeys(clips, { patterns, instruments, mixerTracks: tracks(one), bpm: 120 }), name = `key:${one}`;
    expect(made.mixerTracks[name]).toMatchObject({ silent: true, output: null, gain: 0.8, pan: 0.2, follows: 'drums' });
    expect(made.mixerTracks[name].insertEffects).toBeUndefined();
    expect(made.instruments[name]).toMatchObject({ id: 'kit', mixerTrackId: name, chokeGroup: null });
    expect(made.patterns[`${name}:p`].data[name].map((n) => n.time)).toEqual([0, 8]);
    expect(keysOf(made.mixerTracks.bass.insertEffects[0])).toEqual([name]);
    expect(Object.keys(complete({ id: 'p', length: 16, data, instruments, mixerTracks: tracks(one) }).data)).toEqual(['b', 'kit', name]);
    // The stem of the bass hears it, that of the drums needs nothing
    expect(Object.keys(partOf({ id: 'p', length: 16, data, instruments, mixerTracks: tracks(one) }, ['b']).data)).toEqual(['b', name]);
    expect(Object.keys(partOf({ id: 'p', length: 16, data, instruments, mixerTracks: tracks(one) }, ['kit']).data)).toEqual(['kit']);
  });

  it('is taken out of the channel of the bass only where it is part of it', () => {
    const both = { ...instruments, kit: { ...instruments.kit, mixerTrackId: 'bass' } }, own = 'bass|kit|36', all = { id: 'p', length: 16, data, instruments: both, mixerTracks: tracks(own) };
    expect(mixerTiming(all.mixerTracks, RATE).keys[0].sources[0]).toMatchObject({ id: own, own: true, seconds: 0 });
    const whole = complete(all);
    expect(keysOf(whole.mixerTracks.bass.insertEffects[0])).toEqual([`own:${own}`]);
    expect(whole.mixerTracks[`own:${own}`]).toMatchObject({ gain: 1, pan: 0, silent: true });
    expect(mixerTiming(whole.mixerTracks, RATE).keys[0].sources[0]).toMatchObject({ own: true, seconds: 0 });
    expect(keysOf(partOf(all, ['b']).mixerTracks.bass.insertEffects[0])).toEqual([`key:${own}`]); // it plays elsewhere: only listened to
  });

  it('of a loop is what lies under 90 Hz, behind the whole channel', () => {
    const { keys, effects, faders } = mixerTiming(tracks('drums|low'), RATE), [{ sources: [source] }] = keys;
    expect(source).toMatchObject({ id: 'drums|low', own: false, under: 90 });
    expect(effects.get('room').seconds + source.seconds).toBeCloseTo(faders.get('drums'), 9);
    expect(meeting(tracks('drums|low'), 'bass', ['drums|low'])).toMatchObject({ apart: true, kicks: [{ track: 'drums', low: true, own: false }] });
    const stem = partOf({ id: 'p', length: 16, data, instruments, mixerTracks: tracks('drums|low') }, ['b']);
    expect(keysOf(stem.mixerTracks.bass.insertEffects[0])).toEqual(['key:drums|low']);
    expect(partsOf('key:drums|low')).toMatchObject({ track: 'key:drums', low: true });
  });

  it('goes up and down with the fader of its channel, and is silent with it', () => {
    const param = (value) => ({ value, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; }, cancelScheduledValues() {} });
    const insert = () => Object.assign(Object.create(MixerInsert.prototype), { audioContext: { currentTime: 0 }, gainNode: { gain: param(1) }, panNode: { pan: param(0) }, muteGain: { gain: param(1) }, echoes: new Map(), isMono: false });
    const channel = insert(), echo = insert(), alone = channel.fader;
    channel.setGain(0.5);
    channel.setEcho(one, echo);
    expect(echo.gainNode.gain.value).toBe(0.5);
    expect(channel.fader).not.toBe(alone);
    expect(channel.fader).toBe(channel.fader); // automation remembers what it wrote by this object
    channel.setGain(0.25);
    channel.setMute(true);
    expect([echo.gainNode.gain.value, echo.muteGain.gain.value]).toEqual([0.25, 0]);
    channel.setEcho(one, null);
    channel.setGain(0.9);
    expect(echo.gainNode.gain.value).toBe(0.25);
  });

  it('meets the bass behind its fader and its groups', () => {
    const list = tracks(one, { group: { id: 'group', gain: 0.5, insertEffects: [late(1)] } });
    expect(meeting(list, 'bass', [one])).toMatchObject({ level: 0.5, apart: true, kicks: [{ own: false, gain: 0.8, bare: true, through: [] }] });
    expect(meeting(list, 'bass', ['drums'])).toMatchObject({ apart: false, kicks: [{ bare: false, gain: 0.8 }] });
    list.drums.output = 'group';
    expect(meeting(list, 'bass', ['drums'])).toMatchObject({ level: 1, apart: true, kicks: [{ through: ['group'], gain: 2 }] });
    list.bass.output = 'group'; // both of them pass it: it changes nothing between them
    expect(meeting(list, 'bass', ['drums'])).toMatchObject({ level: 0.5, apart: false });
    expect(meeting(list, 'bass', ['bass|kit|36'])).toMatchObject({ level: 1, apart: false, kicks: [{ own: true, gain: 1 }] });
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
