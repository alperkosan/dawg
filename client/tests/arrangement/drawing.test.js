import { describe, it, expect } from 'vitest';
import { gridLines } from '@/features/arrangement_v2/renderers/gridRenderer';
import { blockPeaks, drawWaveform, peakBetween } from '@/features/arrangement_v2/renderers/waveform';
import { hair, snap, verticals } from '@/lib/rendering/crisp';

const buffer = (...channels) => ({ numberOfChannels: channels.length, sampleRate: 1000, getChannelData: (c) => channels[c] });
function pen(scale = 1) {
  const rects = [];
  return { rects, getTransform: () => ({ a: scale }), beginPath() {}, fill() {}, rect: (...r) => rects.push(r), fillRect: (...r) => rects.push(r) };
}

describe('lines of the arrangement', () => {
  it('lie on whole device pixels at every display scale', () => {
    for (const scale of [1, 1.25, 1.5, 2]) {
      const ctx = pen(scale);
      verticals(ctx, [10.37, 200.81], 0, 50, '#fff');
      for (const [x, , width] of ctx.rects) {
        expect(x * scale).toBeCloseTo(Math.round(x * scale), 6);
        expect(width * scale).toBeCloseTo(Math.max(1, Math.round(scale)), 6);
      }
    }
    expect(snap(0.4, 2)).toBe(0.5);
    expect(hair(1.25)).toBe(0.8);
  });

  it('mark each fourth bar as the start of a phrase', () => {
    const lines = gridLines({ width: 48 * 40, offsetX: 0, pixelsPerBeat: 48, snapSize: 1 });
    expect(lines.phrases).toEqual([0, 768, 1536]);
    expect(lines.bars.slice(0, 3)).toEqual([192, 384, 576]);
    expect(lines.beats).toContain(48);
    expect(lines.fine).toEqual([]);
  });

  it('thin out when zoomed far out, phrases staying rarer than bars', () => {
    const lines = gridLines({ width: 1000, offsetX: 0, pixelsPerBeat: 1, snapSize: 4 });
    expect(lines.beats).toEqual([]);
    expect(lines.bars[1] - lines.bars[0]).toBeGreaterThanOrEqual(20);
    expect(lines.phrases.length).toBeLessThan(lines.bars.length);
  });

  it('show the snap only where there is room for it', () => {
    expect(gridLines({ width: 100, offsetX: 0, pixelsPerBeat: 100, snapSize: 0.25 }).fine.slice(0, 3)).toEqual([25, 50, 75]);
    expect(gridLines({ width: 100, offsetX: 0, pixelsPerBeat: 20, snapSize: 0.25 }).fine).toEqual([]);
  });
});

describe('waveform of a clip', () => {
  const long = new Float32Array(100000);
  long[51234] = 0.9;
  const quiet = new Float32Array(100000);
  quiet[70001] = -0.8;

  it('never loses a peak, on either side of the stereo image', () => {
    const peaks = blockPeaks(buffer(long, quiet));
    expect(peakBetween(peaks, 51000, 53000)[1]).toBeCloseTo(0.9);
    expect(peakBetween(peaks, 69000, 71000)[0]).toBeCloseTo(-0.8);
    expect(peakBetween(peaks, 51234, 51235)[1]).toBeCloseTo(0.9);
  });

  const draw = (more) => {
    const ctx = pen();
    drawWaveform(ctx, buffer(new Float32Array(1000).fill(0.5)), { x: 0, y: 0, width: 100, height: 100, scale: 1, visibleWidth: 500, secondsPerPixel: 0.01, ...more });
    return ctx.rects;
  };

  it('keeps its time scale when the clip is made shorter', () => {
    const [full, half] = [draw(), draw({ width: 50 })];
    expect(full).toHaveLength(100);
    expect(half).toEqual(full.slice(0, 50));
  });

  it('draws only what can be seen, and stops where the recording ends', () => {
    const seen = draw({ x: -40, visibleWidth: 30 });
    expect(seen).toHaveLength(30);
    expect(seen[0][0]).toBe(0);
    expect(draw({ width: 300 })).toHaveLength(100);
    expect(draw({ offset: 0.5 })).toHaveLength(50);
  });

  it('follows gain and fades', () => {
    const height = (r) => r[1] + 0;
    expect(height(draw({ gain: -6.0206 })[50])).toBeCloseTo(50 - 12.5, 1);
    expect(height(draw()[50])).toBeCloseTo(25, 5);
    expect(height(draw({ gain: 40 })[50])).toBe(0);
    expect(height(draw({ fadeIn: 50 })[25])).toBeCloseTo(50 - 12.5, 5);
    expect(height(draw({ fadeOut: 50 })[75])).toBeCloseTo(50 - 12.5, 5);
  });
});
