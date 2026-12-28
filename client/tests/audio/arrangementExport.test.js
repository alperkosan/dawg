import { beforeEach, expect, it, vi } from 'vitest';
import { LAYERED_PRESETS } from '@/config/layeredPresets';
import { backLead } from '@/lib/audio/instruments/layer/back';
import RenderEngine from '@/lib/audio/RenderEngine';

const rate = 44100;
const node = () => ({ connect: vi.fn((to) => to), gain: { value: 1, setValueAtTime: vi.fn() } });

beforeEach(() => {
  globalThis.OfflineAudioContext = class {
    constructor(channels, length, sampleRate) {
      Object.assign(this, { length, sampleRate, currentTime: 0, destination: node() });
    }
    createGain() { return node(); }
    createBuffer(numberOfChannels, length, sampleRate) {
      const data = new Float32Array(length);
      return { numberOfChannels, length, sampleRate, duration: length / sampleRate, getChannelData: () => data };
    }
    async startRendering() { return this.createBuffer(2, this.length, this.sampleRate); }
  };
});

const limiter = { id: 'fx', type: 'Limiter', settings: { lookahead: 10 } };
const track = (id, insertEffects = [], output = 'master') => ({ id, name: id, gain: id === 'master' ? 0.5 : 1, insertEffects, output });

async function render(options, tracks, sound = { type: 'sample' }) {
  const engine = new RenderEngine();
  const master = vi.spyOn(engine, '_createOfflineMixerChannel').mockImplementation(async () => node());
  const buses = vi.spyOn(engine, '_createOfflineBuses').mockImplementation(async (_, tracks) =>
    new Map(Object.keys(tracks).filter((id) => id !== 'master').map((id) => [id, { input: node() }])));
  vi.spyOn(engine, '_loadEffectWorklets').mockResolvedValue();
  vi.spyOn(engine, '_createGhostInstrument').mockImplementation(async () => ({ instrument: {}, output: node() }));
  const notes = vi.spyOn(engine, '_scheduleInstrumentNoteOnTimeline').mockResolvedValue();
  const patternData = {
    id: 'p',
    data: { a: [{ startTime: 0 }], b: [{ startTime: 0 }] },
    instruments: { a: { id: 'a', ...sound, mixerTrackId: 'late' }, b: { id: 'b', type: 'sample', mixerTrackId: 'plain' } },
    mixerTracks: tracks || { late: track('late', [limiter], 'bus'), plain: track('plain'), bus: track('bus', [limiter]), master: track('master', [limiter]) },
  };
  const result = await engine.renderArrangement([{ patternData, startTime: 0, duration: 4 }], { sampleRate: rate, bpm: 120, ...options });
  const delay = Object.fromEntries(notes.mock.calls.map(([, , , o]) => [o.instrumentId, Math.round(o.adcDelay * rate)]));
  return { master: master.mock.calls[0][2], tracks: buses.mock.calls[0][1], withEffects: buses.mock.calls[0][3].includeTrackEffects, delay, length: result.audioBuffer.length };
}

it('puts the buses and the master, with effects and fader, into the song file', async () => {
  const { master, tracks, withEffects } = await render();
  expect(master).toMatchObject({ id: 'master', gain: 0.5, insertEffects: [limiter] });
  expect(tracks.late.output).toBe('bus');
  expect(tracks.bus.insertEffects).toEqual([limiter]);
  expect(withEffects).toBe(true);
});

it('holds the quicker track back and leaves no delay in the file', async () => {
  const { delay, length } = await render();
  expect(delay).toEqual({ a: 0, b: 2 * Math.floor(0.01 * rate) });
  expect(length).toBe((2 + 5) * rate); // 4 beats and the tail
});

it.each([[0, 0], [0.2, 128]])('starts a synth ahead by what its limiter and a drive of %s take', async (drive, samples) => {
  const { delay, length } = await render({}, undefined, { type: 'zenith', filter: { drive } });
  expect(delay).toEqual({ a: 0, b: 2 * Math.floor(0.01 * rate) + Math.floor(0.006 * rate) + samples });
  expect(length).toBe((2 + 5) * rate);
});

it('keeps the master fader when effects are left out', async () => {
  const { master, withEffects, delay } = await render({ includeEffects: false });
  expect(master).toMatchObject({ gain: 0.5, insertEffects: [] });
  expect(withEffects).toBe(false);
  expect(delay).toEqual({ a: 0, b: 0 });
});

const echo = { type: 'ModernDelay', settings: { tempoSync: 1, noteDivision: 3, bpm: 60, feedbackLeft: 0.5, feedbackRight: 0.5 } };
const room = { type: 'ModernReverb', settings: { decay: 6, preDelay: 0.2 } };
const infinite = { type: 'modern-delay', parameters: { feedbackLeft: 1 } };
const routing = {
  late: { ...track('late', [echo]), sends: [{ busId: 'bus', level: 0.4 }, { busId: 'unused', level: 0 }] },
  plain: track('plain', [{ ...infinite, bypass: true }]),
  bus: track('bus', [room], 'group'),
  group: track('group', [{ ...infinite, parameters: { wet: 0 } }]),
  unused: track('unused', [infinite]),
  master: track('master', [echo])
};

it('budgets the second Delay on a send by its left time alone, with the existing ceiling', async () => {
  const file = async (feedbackLeft) => {
    const settings = { engine: 1, timeLeft: 0.5, timeRight: 4, feedbackLeft, feedbackRight: 1, pingPong: 1 };
    const tracks = { late: { ...track('late'), sends: [{ busId: 'aux', level: 1 }] }, aux: track('aux', [{ ...echo, settings }]), master: track('master') };
    return (await render({}, tracks)).length / rate - 2;
  };
  expect(await file(0.5)).toBeGreaterThanOrEqual(7);
  expect(await file(0.5)).toBeLessThan(10);
  expect(await file(1)).toBe(20);
});

it('keeps a full length room on a send past the old ceiling, unless wet is zero', async () => {
  const file = async (wet) => {
    const fx = { ...room, settings: { engine: 1, decay: 20, wet } };
    const tracks = { late: { ...track('late'), sends: [{ busId: 'aux', level: 1 }] }, aux: track('aux', [fx]), master: track('master') };
    return (await render({}, tracks)).length / rate - 2;
  };
  expect(await file(1)).toBeGreaterThan(26);
  expect(await file(0)).toBe(5);
});

it('uses song tempo and the longest active route through sends, groups and master', async () => {
  // 0.5 s x 11 echoes, a 7 s room and another 5.5 s of echoes.
  expect((await render({}, routing)).length).toBe((2 + 18) * rate);
  expect((await render({ includeEffects: false }, routing)).length).toBe((2 + 5) * rate);
  const tracks = { ...routing, group: track('group', [infinite]) };
  expect((await render({}, tracks)).length).toBe((2 + 20) * rate);
});

it.each([
  ['cut', false, 0], ['wrap', false, 4.5], ['leave', false, 12.5], ['leave', true, 18]
])('allocates %s with master %s before the silence trim', async (tailMode, includeMasterEffects, seconds) => {
  const engine = new RenderEngine();
  const length = vi.fn();
  const Context = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = class extends Context {
    async suspend() {}
    resume() {}
    constructor(...args) {
      super(...args);
      length(this.length);
    }
  };
  vi.spyOn(engine, '_loadEffectWorklets').mockResolvedValue();
  vi.spyOn(engine, '_createOfflineBuses').mockResolvedValue(new Map());
  vi.spyOn(engine, '_createOfflineMixerChannel').mockResolvedValue(node());
  await engine.renderClipsToAudio([{ type: 'audio', mixerChannelId: 'late', duration: 4 }], {
    sampleRate: rate, bpm: 120, tailMode, mixerTracks: routing, includeMasterEffects, applyMasterVolume: false
  });
  expect(length).toHaveBeenCalledWith((2 + seconds) * rate);
});

it('plays overlapping notes in the order they sound, so a mono voice can glide between them', async () => {
  const engine = new RenderEngine();
  const heard = [];
  const instrument = { noteOn: (note, velocity, time) => heard.push(['on', note, time]), noteOff: (note, time) => heard.push(['off', note, time]) };
  vi.spyOn(engine, '_createOfflineBuses').mockResolvedValue(new Map());
  vi.spyOn(engine, '_loadEffectWorklets').mockResolvedValue();
  vi.spyOn(engine, '_createGhostInstrument').mockImplementation(async () => ({ instrument, output: node() }));
  const patternData = {
    id: 'p', instruments: { a: { id: 'a', type: 'sample' } }, mixerTracks: {},
    data: { a: [{ startTime: 4, length: 4, pitch: 50 }, { startTime: 0, length: 5, pitch: 48 }, { startTime: 8, length: 1, pitch: 52 }] },
  };
  await engine.renderArrangement([{ patternData, startTime: 0, duration: 4 }], { sampleRate: rate });
  expect(heard.map(([kind, note]) => kind + note)).toEqual(['on48', 'on50', 'off48', 'off50', 'on52', 'off52']);
});

it('leaves room before the first beat for the sound behind a recording, on every track', async () => {
  const [{ patch }] = LAYERED_PRESETS;
  const lead = backLead(patch.back, rate);
  const [plain, layered] = [await render({}), await render({}, undefined, { type: 'sample', back: patch.back })];
  expect(lead).toBeGreaterThan(200);
  expect(layered.delay).toEqual({ a: plain.delay.a + lead, b: plain.delay.b + lead });
  expect(layered.length).toBe(plain.length); // and none of it is left in the file
});
