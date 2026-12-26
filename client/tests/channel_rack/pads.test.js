import { describe, it, expect } from 'vitest';
import { channelRackGridRenderer, padLevel } from '@/lib/rendering/worker/renderers/channelRackGridRenderer';
import { ROW_HEIGHT, STEP_WIDTH } from '@/lib/rendering/channelRackMetrics';

/** A canvas that only remembers what was filled, with the colour it was filled in */
function draw(state) {
  const fills = [];
  const strokes = [];
  const ctx = new Proxy({ fillStyle: '', strokeStyle: '' }, {
    get: (own, key) => {
      if (key in own) return own[key];
      if (key === 'getTransform') return () => ({ a: 1 });
      if (key === 'fillRect') return (...r) => fills.push([own.fillStyle, ...r]);
      if (key === 'stroke') return () => strokes.push(own.strokeStyle);
      return () => {};
    }
  });
  channelRackGridRenderer.create()({ width: 0, height: 0 }, ctx, [{
    instruments: [{ id: 'a', color: '#ff0000' }], totalSteps: 16, patternLength: 16, viewportWidth: 400, viewportHeight: 100, ...state
  }]);
  return { fills: fills.filter(([color]) => color === '#ff0000'), strokes };
}
const hit = (time, velocity, more) => ({ id: `n${time}`, startTime: time, pitch: 60, velocity, ...more });

describe('pads of the channel rack', () => {
  it('stand as high as the hit is loud', () => {
    expect([100, 127, 50, 10].map(padLevel)).toEqual([1, 1, 0.5, 0.18]);
    expect(padLevel(undefined)).toBe(1);
    const { fills } = draw({ notesData: { a: [hit(0, 100), hit(4, 50)] } });
    expect(fills.map(([, x]) => Math.floor(x / STEP_WIDTH))).toEqual([0, 4]);
    expect(fills[1][4]).toBe(fills[0][4] / 2);
    expect(fills[0][2] + fills[0][4]).toBe(fills[1][2] + fills[1][4]);
    expect(fills[0][2] + fills[0][4]).toBeLessThan(ROW_HEIGHT);
  });

  it('are hollow for a hit that is muted, which does not sound', () => {
    const { fills, strokes } = draw({ notesData: { a: [hit(0, 100, { isMuted: true })] } });
    expect(fills).toEqual([]);
    expect(strokes).toContain('#ff0000');
  });
});

describe('hits beside the steps', () => {
  it('stand where they sound, each until the next', () => {
    const { fills } = draw({ notesData: { a: [hit(0, 100), hit(2, 100), hit(2.5, 50), hit(6.2, 100)] } });
    const hits = fills.map(([, x, , width]) => [x / STEP_WIDTH, width]);
    expect(hits).toEqual([[0, STEP_WIDTH - 2], [2, STEP_WIDTH / 2 - 2], [2.5, STEP_WIDTH - 2], [99 / 16, STEP_WIDTH - 2]]);
    expect(fills[2][4]).toBe(fills[0][4] / 2);
  });
});
