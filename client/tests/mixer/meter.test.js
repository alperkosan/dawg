import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { levelsOf, meterService } from '@/lib/services/MeterService';

const RATE = 44100;
const db = (x) => 10 ** (x / 20);
const sine = (gain, n = 4096) => Float32Array.from({ length: n }, (_, i) => gain * Math.sin((2 * Math.PI * 441 * i) / RATE));

describe('what the meter says of a sound', () => {
  it.each([-55, -50, -42, -18, 0, 3, 6, 12])('a sine with its peak at %s dBFS', (level) => {
    const x = sine(db(level)), levels = levelsOf([x, x], 4096);
    expect(levels.peak).toBeCloseTo(level, 1);
    expect(levels.rms).toBeCloseTo(level - 3.01, 1);
  });

  it('a sound on one side is as loud as it is, and the other side is silent', () => {
    expect(levelsOf([sine(db(-10)), new Float32Array(4096)], 4096)).toMatchObject({ left: expect.closeTo(-10, 1), right: -60, peak: expect.closeTo(-10, 1) });
  });

  it('two sides against each other do not cancel out', () => {
    const x = sine(db(-10));
    expect(levelsOf([x, x.map((v) => -v)], 4096).peak).toBeCloseTo(-10, 1);
  });

  it('only what came since the last look counts for the peak', () => {
    const x = new Float32Array(4096); x[1000] = 0.9; x[4000] = 0.5;
    expect(levelsOf([x, x], 735).peak).toBeCloseTo(20 * Math.log10(0.5), 1);
    expect(levelsOf([x, x], 4096).peak).toBeCloseTo(20 * Math.log10(0.9), 1);
  });
});

describe('the running meter', () => {
  let frames; let context; let output; let played; let engine; let stop;
  /** An analyser that shows the last samples of one side, as a browser does. */
  const analyser = (side) => ({ fftSize: 2048, side, getFloatTimeDomainData(out) { const end = Math.round(context.currentTime * RATE); for (let i = 0; i < out.length; i++) out[i] = played[side][end - out.length + i] || 0; } });
  const frame = (ms) => { context.currentTime += ms / 1000; now += ms; frames.splice(0).forEach((run) => run(now)); };
  let now;
  beforeEach(() => {
    frames = []; now = 1000; let side = 0;
    vi.stubGlobal('requestAnimationFrame', (run) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    context = { currentTime: 1, sampleRate: RATE, createAnalyser: () => analyser(side++ % 2), createChannelSplitter: () => ({ connect() {}, disconnect() {} }) };
    output = { connect: vi.fn(), disconnect: vi.fn() };
    played = [new Float32Array(RATE * 20), new Float32Array(RATE * 20)];
    engine = { audioContext: context, mixerInserts: new Map([['kick', { output }]]) };
    vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(engine);
  });
  afterEach(() => { stop?.(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('misses no click, wherever it falls between two frames', () => {
    for (let at = 0; at < 12; at++) {
      let loudest = -60;
      const clickAt = Math.round((context.currentTime + 0.1) * RATE) + at * 64;
      played[0][clickAt] = 1;
      stop = meterService.subscribe('kick', ({ peak }) => { loudest = Math.max(loudest, peak); });
      for (let i = 0; i < 15; i++) frame(16.7);
      stop();
      expect(loudest).toBeCloseTo(0, 1);
      for (let i = 0; i < 5; i++) frame(100);
    }
  });

  it('falls while the studio sleeps instead of showing the last sound for ever', () => {
    played[0].fill(0.5);
    let last;
    stop = meterService.subscribe('kick', (levels) => { last = levels; });
    for (let i = 0; i < 5; i++) frame(16.7);
    expect(last.peak).toBeCloseTo(-6, 0);
    const { currentTime } = context;
    for (let i = 0; i < 200; i++) { frame(16.7); context.currentTime = currentTime; }
    expect(last.peak).toBe(-60);
  });

  it('tells the sound itself beside the bar that falls slowly', () => {
    played[0].fill(0.5, 0, Math.round(1.1 * RATE));
    played[0].fill(0.05, Math.round(1.1 * RATE));
    stop = meterService.subscribe('kick', () => {});
    for (let i = 0; i < 15; i++) frame(16.7);
    const { peak, now: heard } = meterService.getCurrentValue('kick');
    expect(heard).toBeCloseTo(-26, 0);
    expect(peak).toBeGreaterThan(-15);
  });

  it('follows a channel that was made anew, and lets go when nobody looks', () => {
    stop = meterService.subscribe('kick', () => {});
    frame(16.7); frame(16.7);
    const again = { connect: vi.fn(), disconnect: vi.fn() };
    engine.mixerInserts.set('kick', { output: again });
    frame(16.7);
    expect(output.disconnect).toHaveBeenCalled();
    expect(again.connect).toHaveBeenCalled();
    stop();
    expect(again.disconnect).toHaveBeenCalled();
  });
});
