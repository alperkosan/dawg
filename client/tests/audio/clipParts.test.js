import { describe, expect, it } from 'vitest';
import { leftOpen, passesEffects, playedParts, soundIdsOf } from '@/lib/audio/clipParts';

const notes = (...ids) => ({ data: Object.fromEntries(ids.map((id) => [id, [{ startTime: 0, pitch: 60 }]])) });
const fx = (type, more = {}) => ({ id: type, type, bypass: false, settings: {}, ...more });
const channel = (id, insertEffects = [], more = {}) => [id, { id, output: 'master', sends: [], insertEffects, ...more }];
const clip = (id, patternId, startTime) => ({ id, type: 'pattern', patternId, startTime, duration: 4 });

describe('the effects that stay in the mixer', () => {
  const instruments = { kick: { mixerTrackId: 'drums' }, bass: { mixerTrackId: 'low' }, keys: { mixerTrackId: 'keys' } };
  const patterns = { beat: notes('kick', 'keys'), more: notes('kick'), line: notes('bass') };
  const open = (tracks, clips, others) => [...leftOpen(clips, others, { patterns, instruments, mixerTracks: Object.fromEntries(tracks), bpm: 120 })].sort();
  const plain = [channel('drums'), channel('low'), channel('keys')];

  it('are the ones another sound plays through at that time', () => {
    const tracks = [channel('drums', [fx('Compressor')]), channel('low'), channel('keys', [fx('Compressor')])];
    expect(open(tracks, [clip('a', 'beat', 0)], [clip('b', 'more', 4)])).toEqual(['drums']);
    expect(open(tracks, [clip('a', 'beat', 0)], [clip('b', 'more', 60)])).toEqual([]);
    expect(open(tracks, [clip('a', 'beat', 0)], [clip('b', 'line', 0)])).toEqual([]);
    expect(open(plain, [clip('a', 'beat', 0)], [clip('b', 'more', 0)])).toEqual([]);
    expect(open([channel('drums', [fx('Compressor', { bypass: true })]), ...plain.slice(1)], [clip('a', 'beat', 0)], [clip('b', 'more', 0)])).toEqual([]);
  });

  it('take with them what lies behind them, and a group is shared like a channel', () => {
    const group = channel('group', [fx('Compressor')]), hall = channel('hall', [fx('ModernReverb')]);
    expect(open([channel('drums', [], { output: 'group' }), channel('low', [], { output: 'group' }), channel('keys'), group], [clip('a', 'beat', 0)], [clip('b', 'line', 0)])).toEqual(['group']);
    expect(open([channel('drums', [fx('OTT')], { sends: [{ busId: 'hall', level: 0.5 }] }), ...plain.slice(1), hall], [clip('a', 'beat', 0)], [clip('b', 'more', 0)])).toEqual(['drums', 'hall']);
  });

  it('are not waited for where a sound is taken before them', () => {
    const song = { patterns, instruments, mixerTracks: Object.fromEntries([channel('drums', [fx('Compressor')]), channel('low'), channel('keys')]) };
    expect([null, new Set(['drums'])].map((stays) => passesEffects([clip('a', 'beat', 0)], song, stays))).toEqual([true, false]);
    expect(passesEffects([clip('b', 'line', 0)], song)).toBe(false);
    expect(passesEffects([{ type: 'audio' }], song)).toBe(true);
  });

  it('leave a channel that another one listens to', () => {
    const low = channel('low', [fx('Compressor', { settings: { scSourceId: 'drums' } })]);
    expect(open([channel('drums'), low, channel('keys')], [clip('a', 'more', 0)], [clip('b', 'line', 0)])).toEqual(['drums']);
    expect(open([channel('drums'), low, channel('keys')], [clip('a', 'more', 0), clip('b', 'line', 0)], [])).toEqual([]);
  });
});

describe('what a clip plays', () => {
  const made = { id: 'c', type: 'audio', trackId: 't', startTime: 4, assetId: 'all', gain: -3, frozenSource: { sound: 'all', parts: [{ assetId: 'dry', into: 'drums' }, { assetId: 'rest', into: null }] } };
  const song = { tracks: [{ id: 't', volume: 1, pan: 0 }], has: () => true, loaded: () => true };

  it('is its parts, each in its place, and once', () => {
    const parts = playedParts(made, song);
    expect(parts.map(({ assetId, mixerChannelId, startTime, gain, trackId }) => [assetId, mixerChannelId, startTime, gain, trackId])).toEqual([['dry', 'drums', 4, -3, 't'], ['rest', null, 4, -3, 't']]);
    expect(new Set(parts.map(({ id }) => id)).size).toBe(2);
    expect(parts.flatMap((part) => playedParts(part, song))).toEqual(parts);
    expect(soundIdsOf(made)).toEqual(['all', 'dry', 'rest']);
  });

  it('goes past the fader of its track where the clip does', () => {
    const past = { ...made, mixerChannelId: 'master' };
    expect(playedParts(past, { ...song, tracks: [{ id: 't', volume: 0.5, pan: 0.3 }] }).map((c) => c.mixerChannelId)).toEqual(['drums', 'master']);
  });

  it.each([
    ['a part is not there', made, { loaded: (id) => id !== 'dry' }],
    ['its channel is gone', made, { has: () => false }],
    ['its track has a level of its own', made, { tracks: [{ id: 't', volume: 0.5, pan: 0 }] }],
    ['it plays another sound now', { ...made, assetId: 'new' }, {}],
    ['it was sent to a channel', { ...made, mixerChannelId: 'keys' }, {}],
    ['it was made before there were parts', { ...made, frozenSource: { counted: true } }, {}],
  ])('is the whole sound when %s', (_, one, more) => {
    expect(playedParts(one, { ...song, ...more })).toEqual([one]);
  });
});
