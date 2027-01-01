import { expect, it } from 'vitest';
import { acrossLetters, arrivedPart, assetKey, openingSong, songOf } from '@/features/opening/openingSong';
import { secondsLeft } from '@/features/opening/useWayIn';

const note = { startTime: 0, length: 4 };
const project = {
  instruments: [{ id: 'kit', color: '#f00', multiSamples: [{ url: 'kick' }, { url: 'snare' }] }, { id: 'synth', color: '#0f0' }, { id: 'spare', url: 'unused' }],
  patterns: [{ id: 'beat', data: { kit: [note], synth: [] } }, { id: 'pad', data: { synth: [note], kit: [] } }],
  audio_assets: [{ id: 'take' }],
  arrangement: {
    tracks: [{ id: 'a', color: '#111' }, { id: 'b' }, { id: 'c' }],
    clips: [
      { trackId: 'a', type: 'pattern', patternId: 'beat', startTime: 16, duration: 16 },
      { trackId: 'b', type: 'pattern', patternId: 'pad', startTime: 0, duration: 32 },
      { trackId: 'c', type: 'audio', assetId: 'take', startTime: 0, duration: 48 },
      { trackId: 'gone', type: 'audio', assetId: 'take', startTime: 0, duration: 99 },
    ],
  },
};

it('counts for each track the sounds that it plays', () => {
  openingSong.begin(project, 'Song');
  const song = openingSong.get();
  const parts = () => song.rows.map((row) => arrivedPart(song, row.needs));
  expect(song).toMatchObject({ title: 'Song', end: 48, arranged: true });
  expect(song.bars).toHaveLength(3); // a clip without a track is nowhere to be seen
  expect(parts()).toEqual([0, 1, 0]); // a synth needs no file
  openingSong.arrived('kick');
  expect(parts()).toEqual([0.5, 1, 0]);
  openingSong.arrived('snare');
  openingSong.arrived(assetKey('take'));
  expect(parts()).toEqual([1, 1, 1]);
  expect(arrivedPart(song)).toBe(0.75); // the unused sound is waited for too
  openingSong.arrived('unused');
  expect(arrivedPart(song)).toBe(1);
  openingSong.end();
  expect(() => openingSong.arrived('late')).not.toThrow();
});

it('shows the instruments of a project that has no arrangement, and nothing for an empty one', () => {
  const beat = songOf({ ...project, patterns: [{ ...project.patterns[0], length: 16 }, { ...project.patterns[1], length: 32 }], arrangement: { tracks: [{ id: 'a' }], clips: [] } });
  expect(beat).toMatchObject({ arranged: false, end: 48, bars: [{ row: 0, start: 0, length: 16 }, { row: 1, start: 16, length: 32 }] });
  expect(beat.rows.map((row) => [row.id, row.color, row.needs.size])).toEqual([['kit', '#f00', 2], ['synth', '#0f0', 0]]); // 'spare' plays nowhere
  const empty = songOf({});
  expect(empty.bars).toEqual([]);
  expect(arrivedPart(empty)).toBe(1);
});

it('fills the letters to their edges, and keeps the silences one can hear', () => {
  const bars = [{ row: 0, start: 17, length: 199 }, { row: 1, start: 16, length: 196 }, { row: 2, start: 66, length: 50 }, { row: 2, start: 116, length: 100 }];
  expect(acrossLetters({ bars, end: 216 })).toEqual([{ left: 0, right: 1 }, { left: 0, right: 1 }, { left: 0.25, right: 0.5 }, { left: 0.5, right: 1 }]);
});

it('reads patterns that are kept by their id', () => {
  const song = songOf({ ...project, patterns: { beat: { data: { kit: [note] } } } });
  expect([...song.rows[0].needs]).toEqual(['kick', 'snare']);
});

it('says how long it still takes, in steps one can believe', () => {
  expect(secondsLeft(0.5, 4000)).toBe(4);
  expect(secondsLeft(0.1, 2600)).toBe(25);
  expect(secondsLeft(0.999, 5000)).toBe(1);
});
