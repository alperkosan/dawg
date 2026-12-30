import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EventBus from '@/lib/core/EventBus';
import { PerformanceService } from '@/lib/core/services/PerformanceService';
import { SchedulerService } from '@/lib/core/services/SchedulerService';
import { readPlaybackStats } from '@/lib/core/services/audioDiagnostics';
import { realCPUMonitor } from '@/lib/utils/RealCPUMonitor';
import { setStudioOpening } from '@/lib/audio/studioOpening';
import { idleDetector } from '@/lib/utils/IdleDetector';
import { measureRendering } from '@/lib/audio/renderTiming';
import { PerformanceOverlay } from '@/components/debug/PerformanceOverlay';
import CPUMonitor from '@/components/monitors/CPUMonitor';

vi.mock('@/store/useLocaleStore', () => ({ useLocale: () => ({ locale: 'tr' }) }));

afterEach(() => {
  realCPUMonitor.reset();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('measured studio performance', () => {
  it('keeps unavailable metrics distinct from measured zero, even with many simulated voices', () => {
    vi.stubGlobal('performance', { now: () => 100 });
    const service = new PerformanceService({
      audioContext: { state: 'running', baseLatency: 0.002, outputLatency: 0.007 },
      instruments: new Map([['a', { getActiveVoiceCount: () => 24 }]]),
      sampleBuffers: new Map([['a', {}]]),
    });
    service.updateMetrics();
    expect(service.getMetrics()).toMatchObject({
      activeVoices: 24, cpuUsage: null, cpuPeak: null, dropouts: null, audioLatency: expect.closeTo(9),
      memoryUsed: null, memoryTotal: null, memoryPercent: null, memorySupported: false,
      bufferSize: null, uiFrame: null,
    });
    expect(service.getWarnings().map(w => w.type)).toEqual([]);
  });

  it('reports rolling UI work separately, drops idle readings, and uses heap bytes only when available', () => {
    let now = 100;
    vi.stubGlobal('performance', { now: () => now, memory: { usedJSHeapSize: 8 * 1048576, jsHeapSizeLimit: 32 * 1048576 } });
    const service = new PerformanceService({});
    for (let i = 1; i <= 20; i++) realCPUMonitor.measureFrame(now - i);
    service.updateMetrics();
    expect(service.getMetrics()).toMatchObject({ cpuUsage: null, memoryUsed: 8, memoryTotal: 32, memoryPercent: 25 });
    expect(service.metrics.uiFrame.p95Ms).toBeCloseTo(19);
    now += 1600;
    service.updateMetrics();
    expect(service.metrics.uiFrame).toBeNull();
    realCPUMonitor.measureFrame(now - 1);
    expect(realCPUMonitor.getFrameStats().p95Ms).toBeCloseTo(1);
  });

  it('normalizes seconds and legacy milliseconds, tolerating denied or incomplete counters', () => {
    const standard = readPlaybackStats({ playbackStats: { underrunEvents: 2, underrunDuration: 0.005, averageLatency: 0.01 } });
    const legacy = readPlaybackStats({ playoutStats: { fallbackFramesEvents: 2, fallbackFramesDuration: 5, averageLatency: 10 } });
    expect(standard).toEqual({ count: 2, durationMs: 5, averageLatencyMs: 10 });
    expect(legacy).toEqual(standard);
    expect(readPlaybackStats({ get playbackStats() { throw Error('denied'); } })).toBeNull();
    expect(readPlaybackStats({ playbackStats: {} })).toBeNull();
  });

  it('warns only for new output underruns on the same context', () => {
    const stats = { underrunEvents: 2, underrunDuration: 0.005 };
    const engine = { audioContext: { playbackStats: stats }, metrics: {} };
    const service = new PerformanceService(engine);
    service.updateMetrics();
    expect(service.getWarnings()).toEqual([]);
    stats.underrunEvents += 2;
    service.updateMetrics();
    expect(service.getWarnings()[0].type).toBe('output');
    expect(service.metrics.newDropouts).toBe(2);
    expect(engine.metrics.dropouts).toBe(4);
    service.updateMetrics();
    expect(service.getWarnings()).toEqual([]);
    engine.audioContext = { playbackStats: { underrunEvents: 9, underrunDuration: 0.01 } };
    service.updateMetrics();
    expect(service.metrics.newDropouts).toBe(0);
  });

  it('does not count what the output misses while a project is opened', () => {
    vi.useFakeTimers({ now: 0 }); // long ago for the tests after this one
    const stats = { underrunEvents: 1, underrunDuration: 0.02 };
    const service = new PerformanceService({ audioContext: { playbackStats: stats } });
    const miss = (n) => { stats.underrunEvents += n; stats.underrunDuration += n * 0.02; service.updateMetrics(); return service.metrics.newDropouts; };
    service.updateMetrics();
    setStudioOpening(true);
    expect(miss(2)).toBe(0);
    setStudioOpening(false);
    vi.advanceTimersByTime(900);
    expect(miss(1)).toBe(0); // the counters come in late
    idleDetector.isPlaying = true;
    expect(miss(1)).toBe(1); // this one is heard
    idleDetector.isPlaying = false;
    vi.advanceTimersByTime(2000);
    expect(miss(3)).toBe(3);
    expect(service.metrics.dropouts).toBe(5);
    expect(service.metrics.dropoutDurationMs).toBeCloseTo(100);
    vi.useRealTimers();
  });

  it('receives real render ratios only while running and releases listeners on replacement and disposal', () => {
    vi.useFakeTimers();
    const capacity = Object.assign(new EventTarget(), { start: vi.fn(), stop: vi.fn() });
    const engine = { audioContext: { renderCapacity: capacity, state: 'running' } };
    const service = new PerformanceService(engine);
    const emit = () => capacity.dispatchEvent(Object.assign(new Event('update'), { averageLoad: 0.7, peakLoad: 1.2 }));
    service.start();
    expect(capacity.start).toHaveBeenCalledTimes(1);
    expect(service.metrics.cpuUsage).toBeNull();
    emit();
    vi.advanceTimersByTime(1000);
    expect(service.metrics).toMatchObject({ cpuUsage: 70, cpuPeak: 120 });
    vi.advanceTimersByTime(2000);
    expect(service.metrics.cpuUsage).toBeNull();
    emit();
    engine.audioContext.state = 'suspended';
    service.updateMetrics();
    expect(service.metrics.cpuUsage).toBeNull();
    engine.audioContext = { state: 'running' };
    service.updateMetrics();
    emit();
    service.updateMetrics();
    expect(service.metrics.cpuUsage).toBeNull();
    expect(capacity.stop).toHaveBeenCalledTimes(1);
    service.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts late and unrecoverable notes before retiming without flagging an output underrun', () => {
    const voice = { triggerNote: vi.fn(), releaseNote: vi.fn() };
    const engine = { audioContext: { currentTime: 1 }, instruments: new Map([['a', voice]]) };
    const scheduler = engine.schedulerService = new SchedulerService(engine);
    scheduler.scheduleNote('a', { id: 'lost', pitch: 60 }, 0.90, 0.01);
    scheduler.scheduleNote('a', { id: 'recovered', pitch: 61 }, 0.98, 0.01);
    scheduler.scheduleNote('a', { id: 'on-time', pitch: 62 }, 1.05, 0.2);
    scheduler._tick();
    scheduler._tick();
    const service = new PerformanceService(engine);
    service.updateMetrics();
    expect(service.metrics).toMatchObject({ lateNotes: 2, missedNotes: 1, dropouts: null });
    expect(service.metrics.worstNoteDelayMs).toBeCloseTo(100);
    expect(voice.triggerNote).toHaveBeenCalledTimes(2);
  });

  it('preserves offline output and failure behavior, reporting only the last successful render', async () => {
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    const audio = { duration: 4 };
    const output = await measureRendering({ startRendering: async () => { now += 500; return audio; } });
    expect(output).toBe(audio);
    await expect(measureRendering({ startRendering: async () => { throw Error('failed'); } })).rejects.toThrow('failed');
    const service = new PerformanceService({});
    service.updateMetrics();
    expect(service.metrics.renderTiming).toEqual({ elapsedMs: 500, speed: 8 });
  });

  it('renders unknown availability and late note counters and opens from the active toolbar', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const service = new PerformanceService({ audioContext: { playbackStats: { underrunEvents: 0, underrunDuration: 0 } } });
    try {
      act(() => root.render(<><CPUMonitor /><PerformanceOverlay performanceMonitor={service} /></>));
      act(() => service.updateMetrics());
      expect(host.querySelector('.cpu-monitor')).toBeNull();
      service.audioContext.playbackStats.underrunEvents = 1;
      act(() => service.updateMetrics());
      expect(host.querySelector('.cpu-monitor').textContent).toContain('Kesinti +1');
      act(() => host.querySelector('.cpu-monitor').click());
      expect(host.textContent).toContain('Ölçüm yok');
      expect(host.textContent).toContain('Geç / atlanan nota');
      expect(host.textContent).not.toContain('CPU');
      act(() => EventBus.emit('ui:toggle-performance-overlay'));
      expect(host.querySelector('aside')).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });
});
