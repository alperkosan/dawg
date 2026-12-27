import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inPlace, play } from './transientDrums';
import { DEFAULTS, OPEN, answerOf, attackFor, clean, closer, doesNothing, endsFor, isHit, isOlder, lengthOf, overBy, tailFor, withOwn } from '@/lib/audio/effects/transient/rules';
import { channelsInto, hasRecording, isPitched, onlyNotes, settingsFor, soundsIn } from '@/lib/audio/effects/transient/sounds';
import { forgetStudies, studyOf } from '@/lib/audio/effects/transient/study';
import { EffectService } from '@/lib/services/EffectService';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

vi.setConfig({ testTimeout: 30000 }); // the engine really runs here
const jobs = vi.hoisted(() => ({ renders: [], stopped: 0, run: null, fail: false }));
vi.mock('@/lib/audio/effects/workshop', () => ({ openWorkshop: () => ({ stop() { jobs.stopped++; }, run: (...job) => jobs.run(...job) }) }));
vi.mock('@/lib/audio/RenderEngine', () => ({ getRenderEngine: () => ({ renderClipsToAudio: async (clips, options) => { jobs.renders.push([clips, options]); if (jobs.fail) throw new Error('no'); return jobs.play(clips, options); } }), RENDER_CONFIG: { MAX_RENDER_TIME: 600 } }));

const stores = [useArrangementStore, useInstrumentsStore, useMixerStore, usePlaybackStore], initial = stores.map((s) => s.getState()), stops = [];
const AT = ['bus', 'fx'], hits = (steps, velocity = 110) => steps.map((step) => ({ id: `n${step}`, time: step, startTime: step, pitch: 60, length: 1, velocity }));
const track = (id, output = 'master', insertEffects = [], more) => ({ id, name: id, type: id === 'master' ? 'master' : id === 'bus' ? 'bus' : 'track', volume: 0, pan: 0, output, sends: [], insertEffects, ...more });
const fx = (settings) => ({ id: 'fx', type: 'TransientDesigner', settings: { ...DEFAULTS, ...settings } });
const mixer = (settings, more = {}) => useMixerStore.setState({ mixerTracks: [track('master', null, more.master), track('a', more.apart ? 'master' : 'bus'), track('b', 'bus', more.b), track('bus', 'master', [fx(settings)]), track('other')], mutedChannels: new Set(more.muted || []), soloedChannels: new Set() });
const look = (study) => { const stop = study.watch(() => {}); stops.push(stop); return stop; };
const settle = async (ms = 0) => { for (let i = 0; i < 80; i++) await vi.advanceTimersByTimeAsync(i ? 1 : ms); };

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(jobs, { renders: [], stopped: 0, run: inPlace(), fail: false, play });
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useInstrumentsStore.setState({ instruments: [['k', 'Kick', 'a'], ['s', 'Snare', 'b'], ['h', 'Hat', 'b'], ['p', 'Pad', 'other']].map(([id, name, mixerTrackId]) => ({ id, name, type: 'synth', mixerTrackId })) });
  useArrangementStore.setState({ patterns: { x: { id: 'x', name: 'X', settings: { length: 32 }, length: 32, data: { k: hits([0, 8, 16, 24]), s: hits([4, 12, 20, 28]), h: hits([0, 2, 6, 10, 14, 18, 22, 26, 30], 70) } } }, activePatternId: 'x', arrangementTracks: [{ id: 'r' }], arrangementClips: [{ id: 'c', type: 'pattern', patternId: 'x', trackId: 'r', startTime: 0, duration: 8 }] });
  usePlaybackStore.setState({ bpm: 120, isPlaying: false, playbackMode: 'song' });
  mixer();
});
afterEach(() => { stops.splice(0).forEach((stop) => stop()); forgetStudies(); stores.forEach((s, i) => s.setState(initial[i], true)); vi.restoreAllMocks(); vi.useRealTimers(); });

it('tells the channels of a group apart, and changes only the one that is set', async () => {
  const study = studyOf(AT), stop = look(study);
  await settle();
  expect(study.status).toMatchObject({ state: 'ready', mode: 'sounds', who: ['k', 's', 'h'], names: { k: 'Kick', s: 'Snare' }, waiting: [] });
  expect(study.status.over).toBeLessThan(0);
  const { all } = await study.look({ ...DEFAULTS, sounds: { s: { attack: 6, tail: 80, ring: 0 } } });
  expect(all.s.hard).toBeGreaterThan(3);
  expect(all.s.ends).toBeLessThan(all.s.was - 30);
  expect(Math.abs(all.k.hard)).toBeLessThan(0.1);
  expect(Math.abs(all.h.hard)).toBeLessThan(0.3);
  // Not the whole song: a stretch of it
  for (const [clips, options] of jobs.renders) expect((options.rangeEndBeats - options.rangeStartBeats) / 2, clips[0]?.id).toBeLessThan(17);
  stop();
  expect(jobs.stopped).toBeGreaterThan(0);
  const { length } = jobs.renders;
  usePlaybackStore.setState({ bpm: 90 });
  await settle(5000);
  expect(jobs.renders).toHaveLength(length); // nobody looks
});

it('says that it is old while it listens again, keeps what it knows, and changes no setting', async () => {
  const study = studyOf(AT), before = JSON.stringify(useMixerStore.getState().mixerTracks);
  look(study);
  await settle();
  const { patterns } = useArrangementStore.getState(), ready = study.status;
  useArrangementStore.setState({ patterns: { x: { ...patterns.x, data: { ...patterns.x.data, k: hits([0, 16]) } } } });
  await settle(250);
  expect(study.status).toMatchObject({ state: 'listening' });
  expect(study.current).toBe(ready);
  expect(await study.look(DEFAULTS)).toBeTruthy(); // the old song still answers
  await settle(1500);
  await settle();
  expect(study.status.state).toBe('ready');
  expect(study.status.facts.k.count).toBeLessThan(ready.facts.k.count);
  const { length } = jobs.renders;
  useArrangementStore.setState({ patterns });
  await settle(250);
  await settle(100);
  expect(study.status.state).toBe('ready'); // taken back: known
  expect(jobs.renders.length).toBe(length);
  expect(JSON.stringify(useMixerStore.getState().mixerTracks)).toBe(before);
});

it('hears a single sound hit by hit, a recording without names, and says when there is nothing', async () => {
  mixer({}, { muted: ['a'] });
  useInstrumentsStore.setState({ instruments: useInstrumentsStore.getState().instruments.filter((i) => i.id !== 'h') });
  const study = studyOf(AT);
  look(study);
  await settle();
  expect(study.status).toMatchObject({ mode: 'one', who: ['one'], names: { one: 'Snare' } });
  mixer({ engine: 0, attack: 6 }); // the older engine knows no sounds
  await settle(300);
  await settle(1500);
  await settle();
  expect(study.status.mode).toBe('hits');
  expect(study.status.who.length).toBeGreaterThan(5);
  expect((await study.look({ attack: 6 })).all[study.status.who[0]].hard).toBeGreaterThan(1);
  useArrangementStore.setState({ arrangementClips: [], patterns: { x: { id: 'x', name: 'X', length: 32, data: {} } } });
  await settle(300);
  expect(study.status.state).toBe('empty');
});

it('finds no hits in a pad', async () => {
  useMixerStore.setState({ mixerTracks: [track('master'), track('other', 'master', [fx()])] });
  useArrangementStore.setState({ patterns: { x: { id: 'x', length: 32, settings: { length: 32 }, data: { p: hits([0]) } } } });
  const study = studyOf(['other', 'fx']);
  look(study);
  await settle();
  expect(study.status.state).toBe('still');
  expect(study.status.outline).toHaveLength(20);
});

it('asks again whether the song goes over when only the rest of it has changed', async () => {
  const study = studyOf(AT);
  look(study);
  await settle();
  const { over } = study.status, stems = jobs.renders.length;
  useMixerStore.setState({ mixerTracks: useMixerStore.getState().mixerTracks.map((t) => (t.id === 'master' ? { ...t, volume: 12 } : t)) });
  await settle(250);
  expect(study.status).toMatchObject({ state: 'ready', over: null });
  await settle(1000);
  expect(study.status.over).toBeCloseTo(over + 12, 0);
  expect(jobs.renders.length).toBe(stems + 1);
  const loud = { ...DEFAULTS, attack: 10 }, free = await study.look(loud), top = await study.hold(loud), held = await study.look({ ...loud, top });
  expect(overBy(free.over, study.status.over)).toBeGreaterThan(1);
  expect(overBy(held.over, study.status.over)).toBe(0);
  mixer({}, { master: [{ id: 'l', type: 'Limiter', settings: {} }] });
  await settle(250);
  await settle(1000);
  expect(study.status).toMatchObject({ held: true, over: null });
});

it('says so when it cannot listen, and tries again when asked', async () => {
  jobs.fail = true;
  const study = studyOf(AT);
  look(study);
  await settle();
  expect(study.status.state).toBe('failed');
  jobs.fail = false;
  study.retry();
  await settle();
  expect(study.status.state).toBe('ready');
});

it('finds the settings that bring a hit to where it was pulled', async () => {
  const study = studyOf(AT);
  look(study);
  await settle();
  const answer = await study.learn('s', OPEN);
  for (const hard of [-3, 2, 5]) expect((await study.look({ ...DEFAULTS, sounds: { s: { attack: 0, tail: 0, ring: 0, ...attackFor(answer, hard) } } })).all.s.hard).toBeCloseTo(hard, 0);
  const ms = answer.was * 0.6, { tail } = tailFor(answer, ms);
  expect(Math.abs((await study.ends('s', { tail }, OPEN)) - ms)).toBeLessThan(30);
  expect(tailFor(answer, answer.was)).toEqual({ tail: 0, ring: 0 });
  expect(attackFor(answer, 0.1)).toEqual({ attack: 0 });
  expect(await study.learn('s', OPEN)).toBe(answer);
});

it('has rules that a broken project cannot upset', () => {
  expect(clean(null)).toMatchObject({ engine: 0, attack: 0, mix: 1, top: 24, sounds: {} });
  expect(clean({ attack: 'x', tail: { value: 90 }, sounds: [1] })).toMatchObject({ attack: 0, tail: 90, sounds: {} });
  expect([isOlder({}), isOlder({ engine: 1 }), doesNothing(DEFAULTS), doesNothing({ attack: 3 }), doesNothing({ lowAttack: 3 }), doesNothing({ lowAttack: 3, frequencyTargeting: 1 }), doesNothing({ ...DEFAULTS, sounds: { s: { attack: 2 } } })]).toEqual([true, false, true, false, true, false, false]);
  const s = clean({ ...DEFAULTS, sounds: { a: { attack: 3 } } });
  expect(withOwn(s, 'a', { attack: 0 })).toEqual({ sounds: {} });
  expect(withOwn({ ...s, tail: 90 }, 'b', { attack: 2 }).sounds.b).toEqual({ attack: 2, tail: 90, ring: 0 }); // on top of what counts for all
  expect(withOwn({ ...s, tail: 90 }, 'a', { attack: 0 }).sounds.a).toBeDefined(); // the channel is set: this one is not, and says so
  expect(closer([[100, 100]], 102)).toBeNull();
  expect(closer([[100, 150]], 100)).toBe(67);
  expect(closer([[100, 150], [67, 150]], 100)).toBeNull(); // it does not get shorter
  expect(answerOf([['attack', -6, -3, 1], ['attack', 0, 0, 1], ['attack', 6, NaN, 1]], 200).hardest).toBe(0);
  expect([overBy(3, 1), overBy(3, -2), overBy(-1, -4), overBy(null, 1), overBy(2, null)]).toEqual([2, 3, 0, 0, 0]);
});

it('takes only short hits for hits: what is played as notes, or rings long, is there to last', async () => {
  const song = { clips: [{ patternId: 'x' }], patterns: { x: { data: { one: hits([0, 4]), many: [...hits([0]), { ...hits([4])[0], pitch: 64 }] } } } }, of = (id, more) => ({ instrument: { id, type: 'sample', ...more }, pad: null });
  expect([of('one'), of('many'), of('one', { type: 'zenith' }), of('one', { multiSamples: [{}] }), { ...of('many'), pad: {} }].map((s) => isPitched(song, s))).toEqual([false, true, true, true, false]);
  const ring = (seconds) => ({ step: 0.01, tops: [-10, -40, -40], bands: [Float32Array.from({ length: 200 }, (_, i) => (i * 0.01 < seconds ? -12 : -60)), new Float32Array(200).fill(-90), new Float32Array(200).fill(-90)] });
  expect(lengthOf(ring(0.5))).toBeCloseTo(0.5);
  expect([[0.2, 'x'], [0.5, 'Kick'], [0.5, '808'], [0.9, 'Kick'], [Infinity, 'Kick']].map(([seconds, name]) => isHit({ pitched: false, seconds, name }))).toEqual([true, true, false, false, false]);
  expect(isHit({ pitched: true, seconds: 0.1, name: 'Kick' })).toBe(false);
  expect(lengthOf(null)).toBe(Infinity);
  expect([0, 90, 2000].map((tail) => endsFor({ was: 300, heard: [['tail', 60, 0, 80], ['tail', 120, 0, 140], ['attack', 1, 1, 1]] }, tail))).toEqual([300, 110, 300]);
  // The same in a group: drums that are recordings are hits, a synth is none
  useInstrumentsStore.setState({ instruments: useInstrumentsStore.getState().instruments.map((i) => (i.id === 'h' ? i : { ...i, type: 'sample' })) });
  const study = studyOf(AT);
  look(study);
  await settle();
  expect(study.status.short).toEqual(['k', 's']);
});

it('knows who plays into a channel', () => {
  const tracks = [track('master'), track('a', 'bus'), track('b', 'master', [], { sends: [{ busId: 'bus', level: 0.5 }] }), track('c', 'master', [], { sends: [{ busId: 'bus', level: 0 }] }), track('bus')], song = { tracks, clips: [{ id: 'c', type: 'pattern', patternId: 'x', startTime: 0, duration: 4 }, { id: 'r', type: 'audio', mixerChannelId: 'c' }], patterns: { x: { data: { k: hits([0]), s: hits([4]), q: hits([]) } } }, instruments: [{ id: 'k', name: 'Kick', mixerTrackId: 'a' }, { id: 's', name: 'Snare', mixerTrackId: 'b' }, { id: 'q', name: 'Quiet', mixerTrackId: 'a' }] };
  expect([...channelsInto(tracks, 'bus')].sort()).toEqual(['a', 'b', 'bus']);
  expect(soundsIn(song, 'bus').map(({ name }) => name)).toEqual(['Kick', 'Snare']);
  expect(soundsIn(song, 'master')).toEqual([]);
  expect([hasRecording(song, 'bus'), hasRecording(song, 'c')]).toEqual([false, true]);
  expect(onlyNotes(song.patterns, { instrument: song.instruments[1], pad: null }).x.data).toEqual({ s: song.patterns.x.data.s });
});

it('gives a copied kit the settings of the one it came from, but not beside it', () => {
  const pad = (sound) => ({ name: sound, sound }), of = (id, sound) => ({ id: `${id}|${sound}`, instrument: { id }, pad: pad(sound) }), own = { 'k|snare': { attack: 6 }, 'k|gone': { attack: 1 } };
  expect(settingsFor(own, [of('copy', 'snare'), of('copy', 'hat')])).toEqual({ 'copy|snare': { attack: 6 } });
  expect(settingsFor(own, [of('k', 'snare'), of('copy', 'snare')])).toEqual({ 'k|snare': { attack: 6 } });
  expect(settingsFor(null, [of('k', 'snare')])).toEqual({});
});
