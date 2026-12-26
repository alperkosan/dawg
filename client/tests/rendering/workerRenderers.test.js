import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mixerMeterRenderer } from '@/lib/rendering/worker/renderers/mixerMeterRenderer.js';
import { ROW_HEIGHT } from '@/lib/rendering/channelRackMetrics.js';
import { channelRackGridRenderer } from '@/lib/rendering/worker/renderers/channelRackGridRenderer.js';

const context = () => new Proxy({}, {
  get: (target, name) => target[name] ?? (name === 'getTransform' ? () => ({ a: 1 }) : /Gradient/.test(String(name)) ? () => ({ addColorStop() {} }) : () => {}),
  set: (target, name, value) => { target[name] = value; return true; },
});

/** Runs a renderer the way canvasRenderWorker does; returns how many frames were drawn. */
const surface = (renderer, state) => {
  let dirty = false;
  const draw = renderer.create(state, { markDirty: () => { dirty = true; } });
  const canvas = { width: 0, height: 0 };
  let now = 1000;
  return {
    canvas,
    frames(count, patches = []) {
      let drawn = 0;
      if (patches.length) dirty = true;
      for (let i = 0; i < count; i++) {
        now += 16;
        if (!dirty) continue;
        dirty = false;
        draw(canvas, context(), patches.splice(0), now);
        drawn++;
      }
      return drawn;
    },
  };
};

describe('worker renderers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('draws the grid once per update, not on every frame', () => {
    const grid = surface(channelRackGridRenderer, { viewportWidth: 300, viewportHeight: 200 });
    expect(grid.frames(60, [{ scrollX: 10 }])).toBe(1);
    expect(grid.frames(60)).toBe(0);
  });

  it('keeps the size of the grid canvas while it stays the same', () => {
    const grid = surface(channelRackGridRenderer, { viewportWidth: 300, viewportHeight: 200 });
    grid.frames(1, [{ scrollX: 0 }]);
    let resized = 0;
    let width = grid.canvas.width;
    Object.defineProperty(grid.canvas, 'width', { get: () => width, set: (v) => { resized++; width = v; } });
    grid.frames(1, [{ scrollX: 5 }]);
    expect(resized).toBe(0);
  });

  it('applies every note patch that arrived before the frame', () => {
    const state = { viewportWidth: 300, viewportHeight: 200, instruments: [{ id: 'a' }, { id: 'b' }], notesData: {}, patternLength: null };
    const drawn = [];
    const draw = channelRackGridRenderer.create(state, { markDirty() {} });
    const ctx = context();
    ctx.fillRect = () => {};
    ctx.roundRect = (x, y, width) => { if (width === 62) drawn.push(y); }; // a 4-step note
    const melody = (pitch) => [{ step: 0, pitch, length: 4 }, { step: 4, pitch: pitch + 5, length: 4 }];
    draw({ width: 0, height: 0 }, ctx, [{ notesPatch: { a: melody(60) } }, { notesPatch: { b: melody(60) } }], 0);
    expect(new Set(drawn.map((y) => Math.floor(y / ROW_HEIGHT)))).toEqual(new Set([0, 1]));
  });

  it('lets the meter come to rest after the sound stops', () => {
    const meter = surface(mixerMeterRenderer, { width: 24, height: 140 });
    meter.frames(1, [{ levels: { peak: -6, rms: -12 } }]);
    const falling = meter.frames(300, [{ levels: { peak: -60, rms: -60 } }]);
    expect(falling).toBeGreaterThan(20); // the ghost trail falls smoothly
    expect(falling).toBeLessThan(120);
    vi.advanceTimersByTime(2500);        // the peak line waits, then falls too
    expect(meter.frames(300)).toBeGreaterThan(20);
    vi.advanceTimersByTime(5000);
    expect(meter.frames(300)).toBe(0);
  });
});
