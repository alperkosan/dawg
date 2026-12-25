import { beforeEach, expect, it, vi } from 'vitest';
import RenderEngine from '@/lib/audio/RenderEngine';

const rate = 44100;
const node = () => ({ connect: vi.fn((to) => to), gain: { value: 1 } });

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

async function render(options) {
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
    instruments: { a: { id: 'a', type: 'sample', mixerTrackId: 'late' }, b: { id: 'b', type: 'sample', mixerTrackId: 'plain' } },
    mixerTracks: { late: track('late', [limiter], 'bus'), plain: track('plain'), bus: track('bus', [limiter]), master: track('master', [limiter]) },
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

it('keeps the master fader when effects are left out', async () => {
  const { master, withEffects, delay } = await render({ includeEffects: false });
  expect(master).toMatchObject({ gain: 0.5, insertEffects: [] });
  expect(withEffects).toBe(false);
  expect(delay).toEqual({ a: 0, b: 0 });
});
