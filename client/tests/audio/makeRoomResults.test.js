import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { workshop } from '@/lib/audio/effects/make-room/MakeRoomEffect';
import { FRONT, oftenIn, placeOf, resultsOf, settingsAt } from '@/lib/audio/effects/make-room/results';
import * as work from '../../public/worklets/make-room/work.js';

const SR = 48000, N = 3 * SR, at = [0.3, 0.8, 1.3, 1.8, 2.3].map((t) => Math.round(t * SR)), kick = new Float32Array(N);
at.forEach((from) => { for (let i = 0; from + i < N && i < SR / 2; i++) { const t = i / SR; kick[from + i] = 0.6 * Math.sin(2 * Math.PI * (48 * t + 3 * (1 - Math.exp(-t / 0.015)))) * Math.exp(-t / 0.08); } });
const bass = Float32Array.from(kick, (_, i) => 0.35 * Math.sin((2 * Math.PI * 57 * i) / SR));
let take, asked, slow;

beforeEach(() => {
  asked = [];
  slow = null;
  vi.spyOn(workshop, 'run').mockImplementation(async (task, data) => { asked.push(data); await slow; return work[task](data); });
  take = { id: 'main', rate: SR, bass, kick, ...work.song({ id: 'main', rate: SR, bass, kick }) };
});
afterEach(() => { resultsOf(take).close(); vi.restoreAllMocks(); });

const like = (settings, hits = [{ gap: 0.5 }]) => ({ found: { settings: { top: 120, align: 1, ...settings } }, hits });

it('turns one control into depth and return, and leaves the place of the solver as it is', () => {
  const some = like({ depth: 12, back: 0.123 });
  expect(settingsAt(placeOf(some.found.settings), some)).toEqual(some.found.settings);
  expect(settingsAt(0, some)).toMatchObject({ depth: 0, top: 120, align: 1 });
  expect(settingsAt(1, some).depth).toBe(FRONT);
  const line = Array.from({ length: 41 }, (_, i) => settingsAt(i / 40, some));
  line.slice(1).forEach((s, i) => { expect(s.depth).toBeGreaterThan(line[i].depth); expect(s.back).toBeGreaterThanOrEqual(line[i].back - 1e-9); });
  line.forEach((s) => expect(Math.abs(placeOf(s) * FRONT - s.depth)).toBeLessThan(1e-9));
  // Close hits: the bass is back before the next one. Nothing found, or a hand off the end: still numbers the engine takes
  expect(settingsAt(1, like({ depth: 6, back: 0.15 }, [{ gap: 0.18 }])).back).toBeLessThanOrEqual(0.85 * 0.18 + 1e-9);
  for (const [t, d] of [[0, 0], [0.5, 0], [1, 0], [-1, 6], [2, 16]]) { const s = settingsAt(t, like({ depth: d, back: 0.1 })); expect(s.depth).toBeLessThanOrEqual(FRONT); expect(s.back).toBeGreaterThanOrEqual(0.05); expect(s.back).toBeLessThanOrEqual(0.6); }
  expect(oftenIn({ hits: [] })).toBe(1);
});

it('reads the same from the sound as the window did, and what it was without the effect', async () => {
  const r = resultsOf(take), s = take.found.settings, now = await r.at(s), old = work.measure({ id: 'main', settings: { ...s, level: 1 } }), before = await r.before;
  expect([now.clear, now.all]).toEqual([old.clear, old.all]);
  expect(now.over).toBeCloseTo(old.over, 6);
  expect(now.gain).toBeCloseTo(old.gain, 6);
  now.hits.forEach((hit, i) => { expect(hit.at).toBeCloseTo((take.hits[i].at * 1000) / SR, 6); expect(hit.over).toBeCloseTo(old.hits[i].over, 6); expect(hit.push).toBeCloseTo(old.hits[i].push, 6); });
  expect(now.hits.filter((hit) => hit.clear)).toHaveLength(now.clear);
  expect(before.over).toBeLessThan(now.over);
  expect(before.bass).toHaveLength(3000);
  expect(before.bass[1000]).toBeCloseTo(Math.max(...bass.subarray(48000, 48048).map(Math.abs)), 6);
  expect(before.bass[340]).toBeGreaterThan(now.bass[340]); // pulled under the kick
});

it('answers a moving hand at once, close to what is measured there', async () => {
  const r = resultsOf(take);
  expect(r.quick(0.4)).toBeNull();
  expect(await r.prepare()).toBe(true);
  for (const t of [0, 0.31, 0.44, 0.69, 1]) {
    const quick = r.quick(t), real = work.result({ id: 'main', settings: settingsAt(t, take) });
    expect(Math.abs(quick.over - real.over)).toBeLessThan(0.3);
    expect(Math.abs(quick.clear - real.clear)).toBeLessThanOrEqual(1);
    expect(quick.bass).toHaveLength(real.bass.length);
  }
});

it('answers a hand before everything else, and only its last question', async () => {
  let go;
  slow = new Promise((resolve) => { go = resolve; });
  const r = resultsOf(take), all = r.prepare(), places = [0.2, 0.4, 0.6].map((t) => r.at({ ...settingsAt(t, take), back: 0.1 }));
  go();
  expect((await Promise.all(places)).map(Boolean)).toEqual([false, false, true]);
  expect(asked[1].settings.back).toBe(0.1);
  await all;
  expect(asked).toHaveLength(1 + 1 + 8);
  resultsOf(take).close();
  expect(resultsOf(take)).not.toBe(r);
});

it('has nothing to say about a take that was let go', async () => {
  work.forget({ id: 'main' });
  expect(await resultsOf(take).at(take.found.settings)).toBeNull();
  expect(await resultsOf(take).prepare()).toBe(false);
  expect(resultsOf(take).quick(0.5)).toBeNull();
});
