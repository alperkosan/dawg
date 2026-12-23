import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RealtimeParameterSync } from '@/lib/interfaces/RealtimeParameterSync.js';

describe('RealtimeParameterSync', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const make = () => new RealtimeParameterSync({ audioContext: { currentTime: 0 } }, { emit: vi.fn() });

  it('has no timer running while nothing changes', () => {
    make();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('processes queued changes in batches and then stops', () => {
    const sync = make();
    const seen = [];
    vi.spyOn(sync, 'isCriticalParameter').mockReturnValue(false);
    vi.spyOn(sync, 'processParameterChange').mockImplementation((id) => { seen.push(id); sync.parameterQueue.delete(id); });
    for (let i = 0; i < 60; i++) sync.setParameter('ch', `p${i}`, i);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(16);
    expect(seen).toHaveLength(50);
    vi.advanceTimersByTime(16);
    expect(seen).toHaveLength(60);
    vi.advanceTimersByTime(100);
    expect(vi.getTimerCount()).toBe(0);
  });
});
