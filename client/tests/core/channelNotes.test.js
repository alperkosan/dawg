import { afterEach, expect, it, vi } from 'vitest';
import { prepareNotes } from '@/lib/core/utils/channelNotes';
import { useArrangementStore } from '@/store/useArrangementStore';

afterEach(() => vi.useRealTimers());

it('tells an instrument every note of its channel once, and how hard it is played, and does not wait for ever', async () => {
  vi.useFakeTimers();
  useArrangementStore.setState({ patterns: {
    p: { data: { k: [{ pitch: 'C4', velocity: 90 }, { pitch: 60, velocity: 90 }, { pitch: 60, velocity: 0.5 }, { pitch: 'E4', isMuted: true }] } },
    q: { data: { k: [{ pitch: 72 }], other: [{ pitch: 10 }] } },
  } });
  const prepare = vi.fn(() => new Promise(() => {}));
  let started = false;
  const waiting = prepareNotes(new Map([['k', { prepare }], ['drums', {}]]), 800).then(() => { started = true; });
  await vi.advanceTimersByTimeAsync(700);
  expect(prepare).toHaveBeenCalledWith([[60, 90], [60, 64], [72, 127]]);
  expect(started).toBe(false);
  await vi.advanceTimersByTimeAsync(200);
  await waiting;
  expect(started).toBe(true);
});
