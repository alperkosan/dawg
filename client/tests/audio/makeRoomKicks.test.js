import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const made = vi.hoisted(() => []);
/** Workers that answer when the test says so. */
vi.mock('@/lib/audio/effects/workshop.js', () => ({ openWorkshop: () => {
  const shop = { jobs: [], stopped: 0, run: (task, data) => new Promise((resolve, reject) => { shop.jobs.push({ task, data, resolve, reject }); shop.answer?.(shop.jobs.at(-1)); }), stop: () => { shop.stopped++; shop.jobs.forEach(({ reject }) => reject(new Error('closed'))); shop.jobs = []; }, get waiting() { return 0; }, running: true };
  made.push(shop);
  return shop;
} }));
const sounds = vi.hoisted(() => ({ soundOf: null }));
vi.mock('@/lib/audio/effects/make-room/material.js', async (original) => ({ ...(await original()), soundOf: (...args) => sounds.soundOf(...args), kicksOf: async (song, _, { kicks }, laid, rate, change) => Promise.all(kicks.map(async ({ id }) => { const x = await sounds.soundOf(song, id, null, laid, rate, { change }); return { x, ear: x, gain: 1 }; })) }));
vi.mock('@/lib/audio/instruments/loaders/SampleLoader.js', () => ({ SampleLoader: { load: async (url) => ({ url }), getCached: () => null } }));

import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { POOL, openHelp, suitingKicks } from '@/lib/audio/effects/make-room/advice';

const RATE = 1000, colours = {};
let close, clears, wholes, effect;
const song = { clips: [], openId: 'p', bpm: 120, patterns: { p: { id: 'p', length: 16, data: { k: [{ time: 0, pitch: 60 }] } } }, tracks: [{ id: 'kick', gain: 1, output: 'master' }], instruments: [{ id: 'k', type: 'sample', url: 'mine', audioBuffer: {}, mixerTrackId: 'kick' }] };

beforeEach(() => {
  vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue({ audioContext: {} });
  sounds.soundOf = vi.fn(async (_, __, ___, ____, _____, { change } = {}) => Object.assign(new Float32Array(RATE * 60), { kick: change && Object.values(change)[0].url }));
  POOL.forEach(({ id }, i) => { colours[id] = [i, 0, 0, 0, 0, 0]; }); // the further down the list, the less alike
  clears = {};
  wholes = {};
  const answer = ({ task, data, resolve }) => {
    if (task === 'search') resolve({ colour: [0, 0, 0, 0, 0, 0], hits: 4 });
    if (task === 'rank') resolve(data.kicks.map((id) => ({ id, gain: 1, colour: colours[id] })));
    if (task === 'judge') resolve(clears[data.kick] ?? 0);
    if (task === 'tried') resolve({ found: { settings: {}, facts: { cleanNow: wholes[data.kick[0]] ?? 1 } } });
    if (task === 'endSearch') resolve(null);
  };
  made.forEach((shop) => { shop.jobs = []; shop.stopped = 0; shop.answer = answer; });
  close = openHelp();
  const take = { id: 't', rate: RATE, bass: new Float32Array(RATE * 60), kick: new Float32Array(RATE * 60), both: [0], found: { facts: { cleanNow: 0.2 } } };
  effect = { at: ['bass', 'fx'], status: { take, place: { song, kicks: ['kick'], laid: {}, meet: { kicks: [{ id: 'kick' }] } } }, parts: [{ x: new Float32Array(RATE * 60), ear: null, gain: 1 }], takeOf: vi.fn(async (x) => ({ id: 'n', ...x })) };
});
afterEach(() => { close?.(); vi.restoreAllMocks(); });
const asked = () => made.flatMap((shop) => shop.jobs).filter((job) => job.task === 'judge').map((job) => job.data.kick);

it('tells of every kick as soon as it is found, the closest first, and stops at three', async () => {
  for (const i of [2, 9, 15, 20]) clears[POOL[i].id] = 1;
  const told = [], found = await suitingKicks(effect, (list) => told.push(list.map((k) => k.id)));
  const ids = [2, 9, 15].map((i) => POOL[i].id);
  expect(found.map((k) => k.id)).toEqual(ids);
  expect(told).toEqual([ids.slice(0, 1), ids.slice(0, 2), ids]);
  expect(asked().length).toBeLessThan(POOL.length); // what is too far down the list is never tried
  expect(new Set(asked()).size).toBe(asked().length);
});

it('does not offer one that fails in the whole song, nor two that sound alike', async () => {
  colours[POOL[3].id] = [2.1, 0, 0, 0, 0, 0];
  for (const i of [2, 3, 9]) clears[POOL[i].id] = 1;
  sounds.soundOf.mockImplementation(async (_, __, ___, ____, _____, { change } = {}) => new Float32Array(RATE * 60).fill(change && Object.values(change)[0].url === POOL[2].id ? 7 : 0));
  wholes[7] = 0.5;
  const found = await suitingKicks(effect);
  expect(found.map((k) => k.id)).toEqual([POOL[3].id, POOL[9].id]);
});

it('ends when its window closes, and starts nothing after that', async () => {
  made.forEach((shop) => { const { answer } = shop; shop.answer = (job) => job.task !== 'judge' && answer(job); });
  const search = suitingKicks(effect), ended = expect(search).rejects.toThrow('closed');
  await vi.waitFor(() => expect(asked().length).toBeGreaterThan(0));
  close();
  close = null;
  await ended;
  expect(made.every((shop) => shop.stopped === 0 || shop.jobs.length === 0)).toBe(true);
  expect(made.filter((shop) => shop.stopped).length).toBeGreaterThan(0);
  await expect(suitingKicks(effect)).rejects.toThrow('closed');
});

it('gives up quietly when the song has changed meanwhile', async () => {
  clears[POOL[2].id] = 1;
  const search = suitingKicks(effect);
  effect.status = { ...effect.status, take: { ...effect.status.take } };
  expect(await search).toEqual([]);
});
