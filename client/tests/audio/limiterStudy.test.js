import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { EffectService } from '@/lib/services/EffectService';
import { DEFAULTS } from '@/lib/audio/effects/limiter/rules';
import { forgetStudies, studyOf } from '@/lib/audio/effects/limiter/study';

const jobs = vi.hoisted(() => ({ list: [], stopped: 0, renders: [], fail: false, arriving: null }));
// Points as an engine would give them: louder and more harmful with every dB
vi.mock('@/lib/audio/effects/workshop', () => ({ openWorkshop: () => ({
  running: true, stop() { jobs.stopped++; },
  async run(task, data) {
    jobs.list.push([task, data]);
    if (task === 'open') return data.tell ? { length: data.sound[0].length, loudness: -18, peak: -2, truePeak: -2, tops: new Float32Array(4), ...jobs.arriving, hits: data.find ? [100, 200] : data.hits, peaks: data.notes ? [-12, -12, -4, -12] : null } : null;
    if (task === 'point') { const { gain } = data.settings; return { gain, loudness: -18 + gain, truePeak: -1, pumping: 0, dirt: -80, lost: new Float32Array(4).fill(gain / 3), tops: new Float32Array(4), cut: new Float32Array(4) }; }
    return task === 'behind' ? 1.5 : null;
  },
}) }));
vi.mock('@/lib/audio/RenderEngine', () => ({ getRenderEngine: () => ({ renderClipsToAudio: async (clips, options) => { jobs.renders.push(options); await jobs.wait; if (jobs.fail) throw new Error('no'); return { audioBuffer: { numberOfChannels: 2, getChannelData: () => new Float32Array(44100 * 8) } }; } }) }));

const stores = [useArrangementStore, useInstrumentsStore, useMixerStore, usePlaybackStore], initial = stores.map((s) => s.getState());
const AT = ['master', 'lim'], limiter = (settings) => ({ id: 'lim', type: 'Limiter', settings: { ...DEFAULTS, placed: true, ...settings } });
const pattern = (notes = [0, 4, 8, 12]) => ({ id: 'a', name: 'A', settings: { length: 16 }, data: { k: notes.map((step) => ({ id: `n${step}`, startTime: step, time: step, pitch: 60, length: 1, velocity: 100 })) } });
const master = (...insertEffects) => useMixerStore.setState({ mixerTracks: [{ id: 'master', name: 'Master', type: 'master', volume: 0, pan: 0, insertEffects }, { id: 't', name: 'Drums', type: 'track', volume: 0, pan: 0, insertEffects: [] }] });
const stops = [];
const look = (study, view = () => {}) => { const stop = study.watch(view); stops.push(stop); return stop; };
const settle = async (ms = 0) => { for (let i = 0; i < 40; i++) await vi.advanceTimersByTimeAsync(i ? 0 : ms); };

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(jobs, { list: [], stopped: 0, renders: [], fail: false, arriving: null, wait: null });
  vi.spyOn(EffectService, 'updateEffectParam').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useInstrumentsStore.setState({ instruments: [{ id: 'k', name: 'Kick', type: 'synth', mixerTrackId: 't' }] });
  useArrangementStore.setState({ patterns: { a: pattern() }, activePatternId: 'a', arrangementTracks: [{ id: 'r' }], arrangementClips: [{ id: 'c', type: 'pattern', patternId: 'a', trackId: 'r', startTime: 0, duration: 16 }] });
  usePlaybackStore.setState({ bpm: 120, isPlaying: false });
  master(limiter());
});
afterEach(() => { stops.splice(0).forEach((stop) => stop()); forgetStudies(); stores.forEach((s, i) => s.setState(initial[i], true)); vi.restoreAllMocks(); vi.useRealTimers(); });

it('listens while somebody looks, and lets everything go afterwards', async () => {
  const study = studyOf(AT), seen = [], stop = look(study, () => seen.push(study.status.state));
  expect(study.status.state).toBe('listening');
  await settle();
  expect(study.status).toMatchObject({ state: 'ready', line: 'song', notes: false });
  expect(study.status.bars).toHaveLength(4);
  expect(study.status.hits).toHaveLength(16);
  expect(jobs.renders[0]).toMatchObject({ sampleRate: 44100, applyMasterVolume: false, tailMode: 'leave', includeMasterEffects: true });
  expect(jobs.renders[0].mixerTracks.master.insertEffects).toEqual([]);
  stop();
  expect(jobs.stopped).toBeGreaterThan(0);
  useArrangementStore.setState({ patterns: { a: pattern([0]) } });
  await settle(5000);
  expect(jobs.renders).toHaveLength(1); // nobody looks: nothing is rendered
});

it('is at once ready when it is opened again, and after a change was taken back', async () => {
  const study = studyOf(AT);
  look(study)();
  const stop = look(study);
  await settle();
  stop();
  const renders = jobs.renders.length;
  look(study);
  expect(study.status.state).toBe('ready');
  useArrangementStore.setState({ patterns: { a: pattern([0]) } });
  await settle(210);
  expect(study.status.state).toBe('listening'); // what was measured is not shown as if it were true
  expect(study.status.old.state).toBe('ready');
  useArrangementStore.setState({ patterns: { a: pattern() } });
  await settle(210);
  expect(study.status.state).toBe('ready');
  expect(jobs.renders).toHaveLength(renders);
});

it('hears a new song and never moves a Limiter that stands somewhere', async () => {
  const study = studyOf(AT), place = vi.fn();
  study.onPlace = place;
  look(study);
  await settle();
  useMixerStore.setState((s) => ({ mixerTracks: s.mixerTracks.map((t) => (t.id === 't' ? { ...t, volume: -6 } : t)) }));
  await settle(210);
  await settle(1000);
  expect(study.status.state).toBe('ready');
  expect(jobs.renders).toHaveLength(2);
  expect(place).not.toHaveBeenCalled();
});

it('places a new one once, at the suggested place', async () => {
  master(limiter({ placed: false }));
  const study = studyOf(AT), place = vi.fn();
  study.onPlace = place;
  look(study);
  await settle();
  expect(place).toHaveBeenCalledTimes(1);
  expect(place.mock.calls[0][0]).toEqual({ gain: study.status.advice.gain });
  expect(study.status.advice.gain).toBeCloseTo(6, 1); // where a hit loses 2 dB
});

it('measures again without a render when only its own settings are new, and nothing when only the gain is', async () => {
  const study = studyOf(AT);
  look(study);
  await settle();
  const points = () => jobs.list.filter(([task]) => task === 'point').length, before = points();
  master(limiter({ gain: 3 }));
  await settle(210);
  expect(points()).toBe(before);
  master(limiter({ gain: 3, release: 200 }));
  await settle(210);
  await settle(1000);
  expect(study.status.state).toBe('ready');
  expect(points()).toBeGreaterThan(before);
  expect(jobs.renders).toHaveLength(1);
});

it('tells what follows it, and how much louder that makes the song', async () => {
  master(limiter(), { id: 'max', type: 'Maximizer', bypass: false, settings: {} });
  const study = studyOf(AT);
  look(study);
  await settle();
  await settle(200);
  expect(study.status.outside.next).toMatchObject({ id: 'max', type: 'Maximizer', off: false, louder: 1.5 });
  study.setOff('max');
  master(limiter(), { id: 'max', type: 'Maximizer', bypass: true, settings: {} });
  await settle(400);
  expect(study.status.outside.next).toMatchObject({ off: true });
  expect(jobs.renders).toHaveLength(1);
});

it('does not move one that was set by hand while it listened', async () => {
  master(limiter({ placed: false }));
  const study = studyOf(AT), place = vi.fn();
  study.onPlace = place;
  look(study);
  master(limiter({ gain: 1, placed: true }));
  await settle();
  await settle(250);
  expect(study.status.state).toBe('ready');
  expect(place).not.toHaveBeenCalled();
});

it('keeps what was measured, and its sound, until the new song is ready; a drag meanwhile starts nothing over', async () => {
  const study = studyOf(AT);
  look(study);
  await settle();
  const { bars } = study.status, sound = study.sound;
  let open;
  jobs.wait = new Promise((resolve) => { open = resolve; });
  useArrangementStore.setState({ patterns: { a: pattern([0]) } });
  await settle(210);
  await settle(1100);
  expect(jobs.renders).toHaveLength(2);
  expect(study.status.old.bars).toBe(bars);
  expect(study.canRepeat).toBe(true);
  expect(await study.passage(0, 1000)).not.toBeNull();
  for (const gain of [1, 2, 3]) { master(limiter({ gain })); await settle(210); }
  master(limiter({ gain: 3 }), { id: 'max', type: 'Maximizer', bypass: false, settings: {} });
  await settle(210);
  expect(study.status.old.outside.next.id).toBe('max'); // what stands behind it is told at once
  expect(jobs.renders).toHaveLength(2);
  expect(study.sound).toBe(sound);
  open();
  await settle();
  expect(study.status.state).toBe('ready');
  expect(study.sound).not.toBe(sound);
  expect(jobs.renders).toHaveLength(2);
});

it('measures the place too that was found by hand far outside', async () => {
  const study = studyOf(AT);
  look(study);
  master(limiter({ gain: 18 }));
  await settle();
  await settle(300);
  expect(study.status.state).toBe('ready');
  expect(study.status.points.at(-1).gain).toBe(18);
  expect(jobs.renders).toHaveLength(1);
});

it('says why it cannot say anything', async () => {
  const study = studyOf(AT), state = async (ms = 1300) => { await settle(210); await settle(ms); return study.status.state; }, clip = useArrangementStore.getState().arrangementClips[0], clips = (...list) => useArrangementStore.setState({ arrangementClips: list });
  look(study);
  clips({ ...clip, muted: true });
  expect(await state()).toBe('empty');
  clips({ ...clip, duration: 1 });
  expect(await state()).toBe('short');
  clips({ ...clip, startTime: 900 });
  expect(await state()).toBe('ready'); // seven and a half minutes are a song
  clips({ ...clip, startTime: 1800 });
  expect(await state()).toBe('long');
  jobs.fail = true;
  clips({ ...clip, duration: 8 });
  expect(await state()).toBe('failed');
  const renders = jobs.renders.length;
  master(limiter({ gain: 4, release: 200 }));
  expect(await state()).toBe('failed'); // set by hand: that is no reason to try again
  expect(jobs.renders).toHaveLength(renders);
  jobs.fail = false;
  study.retry();
  expect(await state()).toBe('ready');
  jobs.arriving = { truePeak: -28, peak: -28, loudness: -40 };
  clips({ ...clip, duration: 12 });
  expect(await state()).toBe('quiet');
  const seen = [];
  look(study, () => seen.push(study.status.state));
  master(limiter({ gain: 4, release: 300 }));
  expect(await state()).toBe('quiet');
  expect(seen).not.toContain('listening'); // or the dial would go away under the hand
  jobs.arriving = null;
  clips(); // no arrangement yet: the open pattern
  expect(await state()).toBe('ready');
  expect(study.status.line).toBe('a');
});

it('lets one render finish before it begins the next', async () => {
  let open;
  jobs.wait = new Promise((resolve) => { open = resolve; });
  const study = studyOf(AT);
  look(study);
  await settle();
  for (const notes of [[0], [0, 2], [0, 2, 3]]) { useArrangementStore.setState({ patterns: { a: pattern(notes) } }); await settle(1500); }
  expect(jobs.renders).toHaveLength(1);
  open();
  await settle();
  await settle(1000);
  expect(jobs.renders).toHaveLength(2);
  expect(jobs.renders[1].patterns.a.data.k).toHaveLength(3);
  expect(study.status.state).toBe('ready');
});
