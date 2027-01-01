import { describe, expect, it } from 'vitest';
import { soundOf } from '@/features/arrangement_v2/trackSound';

const around = {
  patterns: { beat: { data: { kick: [{}], snare: [{}], bass: [] } }, solo: { data: { kick: [{}], clap: [{}] } }, loose: { data: { lost: [{}] } }, bare: { data: { plain: [{}] } } },
  channelOf: new Map([['kick', 'ch-drums'], ['clap', 'ch-drums'], ['snare', 'ch-snare'], ['bass', 'ch-bass'], ['plain', undefined]]),
  has: (id) => ['master', 'ch-drums', 'ch-snare', 'ch-bass', 'ch-vocal'].includes(id),
};
const of = (...clips) => soundOf(clips, around);
const beat = { type: 'pattern', patternId: 'beat' }, solo = { type: 'pattern', patternId: 'solo' };
const vocal = { type: 'audio', mixerChannelId: 'ch-vocal' }, recording = { type: 'audio' }, curve = { type: 'automation', target: {} };

describe('the fader a track of the arrangement has in its hand', () => {
  it('is the mixer channel, when all it places plays through that one', () => {
    expect(of(vocal, vocal, curve)).toEqual({ kind: 'channel', channels: ['ch-vocal'] });
    expect(of(solo)).toEqual({ kind: 'channel', channels: ['ch-drums'] });
  });

  it('is none of several, counting only instruments that have notes', () => {
    expect(of(beat)).toEqual({ kind: 'several', channels: ['ch-drums', 'ch-snare'] });
    expect(of(solo, vocal).channels).toEqual(['ch-drums', 'ch-vocal']);
  });

  it('never takes the master in hand', () => {
    expect(of({ type: 'audio', mixerChannelId: 'master' })).toEqual({ kind: 'several', channels: ['master'] });
    expect(of({ type: 'pattern', patternId: 'bare' }).kind).toBe('several');
  });

  it('is its own for recordings without a channel, or with one that is gone', () => {
    expect(of(recording)).toEqual({ kind: 'own', channels: [] });
    expect(of({ type: 'audio', mixerChannelId: 'deleted' }).kind).toBe('own');
    expect(of(recording, vocal)).toEqual({ kind: 'own', channels: ['ch-vocal'] });
  });

  it('is missing where nothing sounds', () => {
    for (const clips of [[], [curve], [{ type: 'pattern', patternId: 'gone' }], [{ type: 'pattern', patternId: 'loose' }]]) expect(of(...clips).kind).toBe('none');
  });
});
