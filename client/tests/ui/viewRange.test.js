import { describe, it, expect } from 'vitest';
import { moveView, showRange, wheelTurn, zoomSpan, zoomTo } from '@/lib/ui/viewMotion';
import { FRAME_LEAST, SONG_ROOM, frameOf, leastShown, pullRange, roomFor, visibleRange } from '@/lib/ui/viewRange';

const BAR = 800;
const TOTAL = 10000;
const limits = { min: 0.05, max: 10, size: 1000000, visible: 1000 };
const LEAST = leastShown(TOTAL, limits.visible, limits.max);
const BAR_OF = { total: TOTAL, length: BAR, least: LEAST };
const view = (from, to) => {
  const zoom = limits.visible / (to - from);
  return { scrollX: from * zoom, zoomX: zoom, targetScrollX: from * zoom, targetZoomX: zoom, scrollY: 0, zoomY: 1, targetScrollY: 0, targetZoomY: 1 };
};
const seen = (v) => visibleRange(v.scrollX, v.zoomX, limits.visible);
const frame = (range) => frameOf(range, TOTAL, BAR, LEAST);
const rest = (v) => { for (let i = 0; i < 200 && moveView(v); i++); return seen(v); };
/** One gesture: the hand goes through `path`; the frame, the view and the hand after every step */
function gesture(v, edge, path, each = () => {}) {
  const start = seen(v);
  for (const by of path) {
    const got = showRange(v, 'x', pullRange(start, edge, by, BAR_OF), edge, limits);
    moveView(v, 8);
    each({ by, got, now: seen(v) });
  }
  return rest(v);
}
const line = (to, steps = 40) => Array.from({ length: steps }, (_, i) => (to * (i + 1)) / steps);

/** The same numbers on every run */
function dice(seed) {
  let s = seed;
  return (from, to) => { s = (s * 1103515245 + 12345) % 2147483648; return from + (s / 2147483648) * (to - from); };
}

describe('the bar that moves and zooms a timeline', () => {
  it('keeps the frame, or the end that is held, under the hand', () => {
    for (const [edge, side] of [[null, 'start'], ['start', 'start'], ['end', 'end']]) {
      const v = view(3000, 6000);
      const before = frame(seen(v))[side];
      gesture(v, edge, line(edge === 'end' ? 200 : -200), ({ by, got }) => expect(frame(got)[side]).toBeCloseTo(before + by, 3));
    }
  });

  it('holds the other end still in every frame, also while it glides', () => {
    for (const [edge, other] of [['start', 'to'], ['end', 'from']]) {
      const v = view(3000, 6000);
      const place = seen(v)[other];
      gesture(v, edge, [...line(-150), ...line(150)], ({ now }) => expect(Math.abs(now[other] - place) * v.zoomX).toBeLessThan(1));
    }
  });

  it('can be moved out of the bar until its smallest size is left, however often', () => {
    const v = view(0, 2000);
    for (let i = 0; i < 5; i++) gesture(v, null, line(3000));
    expect(rest(v).from).toBeCloseTo(TOTAL - LEAST, 0);
    expect(frame(seen(v))).toEqual({ start: expect.closeTo(BAR - FRAME_LEAST, 1), end: expect.closeTo(BAR, 1) });
    // Longer again at its start, it goes further
    const far = seen(v).to;
    gesture(v, 'start', line(-300));
    expect(rest(v).to).toBeCloseTo(far, 0);
    gesture(v, null, line(3000));
    expect(rest(v).to).toBeGreaterThan(far + 3000);
    expect(frame(seen(v)).start).toBeCloseTo(BAR - FRAME_LEAST, 1);
    // and back under the hand
    gesture(v, null, line(-400, 80));
    expect(frame(rest(v)).start).toBeCloseTo(BAR - FRAME_LEAST - 400, 0);
  });

  it('grows to the left from there until all is seen, and back again', () => {
    const v = view(8000, TOTAL);
    let last = Infinity;
    gesture(v, 'start', line(-1000, 80), ({ now }) => { expect(now.from).toBeLessThanOrEqual(last + 1e-6); last = now.from; });
    expect(rest(v)).toEqual({ from: expect.closeTo(0, 0), to: expect.closeTo(TOTAL, 0) });
    const back = gesture(v, 'start', line(600));
    expect(back.to).toBeCloseTo(TOTAL, 0);
    expect(back.from).toBeGreaterThan(7000);
  });

  it('stops as a whole at the end where it only scrolls', () => {
    const start = { from: 6000, to: 8000 };
    for (const by of line(3000)) {
      const range = pullRange(start, null, by, { total: TOTAL, length: BAR, inside: true });
      expect(range.to).toBeLessThanOrEqual(TOTAL);
      expect(range.to - range.from).toBe(2000);
    }
    expect(pullRange(start, null, 3000, { total: TOTAL, length: BAR, inside: true }).to).toBe(TOTAL);
    expect(pullRange({ from: 0, to: 12000 }, null, 50, { total: TOTAL, length: BAR, inside: true }).from).toBe(0);
  });

  it('comes back from far behind the last clip without a jump', () => {
    for (const edge of [null, 'start', 'end']) {
      const v = view(60000, 62000);
      let was = seen(v);
      gesture(v, edge, line(-300, 100), ({ now }) => {
        expect(Math.abs(Math.log((now.to - now.from) / (was.to - was.from)))).toBeLessThan(0.75);
        was = now;
      });
    }
  });

  it('survives any sequence of gestures', () => {
    const roll = dice(7);
    for (let round = 0; round < 300; round++) {
      const from = roll(0, 1) < 0.2 ? roll(TOTAL, TOTAL * 8) : roll(0, TOTAL);
      const v = view(from, from + Math.exp(roll(Math.log(120), Math.log(15000))));
      for (let i = 0; i < 6; i++) {
        const edge = [null, 'start', 'end'][Math.floor(roll(0, 3))];
        const path = [];
        for (let at = 0, n = 0; n < 25; n++) path.push(at += roll(-90, 90));
        gesture(v, edge, path, ({ got, now }) => {
          for (const range of [got, now]) {
            expect(Number.isFinite(range.from) && range.from >= -1e-6 && range.to > range.from).toBe(true);
          }
          const { start, end } = frame(got);
          expect(start).toBeGreaterThanOrEqual(0);
          expect(end).toBeLessThanOrEqual(BAR + 1e-6);
          expect(end - start).toBeGreaterThanOrEqual(FRAME_LEAST - 1e-6);
          expect(v.zoomX).toBeLessThanOrEqual(limits.max + 1e-6);
        });
      }
    }
  });

  it('zooms in even steps when an end is flung across the bar', () => {
    const v = view(0, TOTAL);
    showRange(v, 'x', { from: 0, to: 110 }, 'end', limits);
    let last = v.zoomX;
    for (let i = 0; i < 100 && moveView(v, 8); i++) {
      expect(v.zoomX / last).toBeLessThan(3.5);
      last = v.zoomX;
    }
    expect(seen(v).to).toBeCloseTo(110, 1);
  });

  it('takes over from the wheel, and the wheel from it', () => {
    const v = view(3000, 6000);
    zoomTo(v, 'x', 4, 100, limits);
    moveView(v);
    const got = gesture(v, 'end', line(50));
    expect(v.targetZoomX).toBe(v.zoomX);
    showRange(v, 'x', { from: 0, to: 500 }, 'end', limits);
    moveView(v);
    zoomTo(v, 'x', 1, 500, limits);
    rest(v);
    expect(v.zoomX).toBe(1);
    expect(got.to).toBeGreaterThan(got.from);
  });

  it('glides as fast on a fast screen as on a slow one', () => {
    const after = (elapsed) => {
      const v = view(0, 1000);
      showRange(v, 'x', { from: 4000, to: 5000 }, null, limits);
      for (let t = 0; t < 48; t += elapsed) moveView(v, elapsed);
      return seen(v).from;
    };
    expect(after(4)).toBeCloseTo(after(16), 3);
  });

  it('leaves room to go on behind the last clip', () => {
    expect(roomFor(0, SONG_ROOM, 64)).toBe(64);
    expect(roomFor(124, SONG_ROOM, 64)).toBe(188); // 31 bars and 16 more
  });

  it('goes back until all is seen, and there the frame fills the bar', () => {
    const whole = zoomSpan(TOTAL, limits);
    const v = view(3000, 6000);
    for (let i = 0; i < 60; i++) zoomTo(v, 'x', v.targetZoomX * 0.8, 400, whole);
    rest(v);
    expect(seen(v)).toEqual({ from: 0, to: expect.closeTo(TOTAL, 3) });
    expect(frame(seen(v))).toEqual({ start: 0, end: expect.closeTo(BAR, 3) });
  });

  it('ends the zoom exactly where the frame is as small and as large as it gets', () => {
    // little content, much content, and a bar as long as the timeline is wide, as it is in both panels
    for (const total of [1500, 2560, 15360, 60000, 400000]) {
      const own = zoomSpan(total, limits);
      const least = leastShown(total, limits.visible, limits.max);
      const size = (zoom) => { const { start, end } = frameOf({ from: 0, to: limits.visible / zoom }, total, limits.visible, least); return end - start; };
      expect(size(own.max)).toBeCloseTo(FRAME_LEAST, 6);
      expect(size(own.max * 0.97)).toBeGreaterThan(FRAME_LEAST);
      expect(size(own.min)).toBeCloseTo(limits.visible, 6);
      expect(size(own.min * 1.03)).toBeLessThan(limits.visible);
      expect(own.max).toBeGreaterThanOrEqual(limits.max);
    }
  });

  it('stops the wheel, the frame and its end at the same place', () => {
    const own = zoomSpan(TOTAL, limits);
    const byWheel = view(3000, 6000);
    for (let n = 0; n < 60; n++) zoomTo(byWheel, 'x', byWheel.targetZoomX * 1.25, 400, own);
    const byBar = view(3000, 6000);
    showRange(byBar, 'x', pullRange(seen(byBar), 'end', -5000, BAR_OF), 'end', own);
    rest(byWheel);
    rest(byBar);
    expect(byBar.zoomX).toBeCloseTo(byWheel.zoomX, 6);
    const { start, end } = frame(seen(byBar));
    expect(end - start).toBeCloseTo(FRAME_LEAST, 6);
  });

  it('counts quick presses from where the zoom is going', () => {
    const v = view(3000, 6000);
    for (let i = 0; i < 5; i++) { zoomTo(v, 'x', v.targetZoomX * 1.25, 500, limits); moveView(v, 8); }
    rest(v);
    expect(v.zoomX).toBeCloseTo((1 / 3) * 1.25 ** 5, 4);
  });

  it('reads the wheel also where Shift has turned it sideways', () => {
    expect(wheelTurn({ deltaX: 100, deltaY: 0 })).toBe(100);
    expect(wheelTurn({ deltaX: 0, deltaY: -100 })).toBe(-100);
  });
});

describe('a view that hangs over the end of the bar', () => {
  const own = zoomSpan(TOTAL, limits);
  const wide = (v) => { const { start, end } = frame(seen(v)); return end - start; };

  it('changes a little with a little zoom, wherever the pointer is', () => {
    for (const from of [6000, 8000, 9000, 9700]) {
      for (const at of [0, 200, 500, 800, 1000]) {
        for (const step of [1.25, 0.8]) {
          const v = view(from, from + 3000);
          const part = wide(v) - FRAME_LEAST;
          zoomTo(v, 'x', v.targetZoomX * step, at, own);
          rest(v);
          const now = wide(v) - FRAME_LEAST;
          expect(now).toBeGreaterThan(part * 0.7 - 1);
          expect(now).toBeLessThan(part * 1.35 + 60);
        }
      }
    }
  });

  it('stays under the pointer while the wheel goes to and fro, as long as it does not hang over', () => {
    const v = view(3000, 6000);
    for (let i = 0; i < 20; i++) { zoomTo(v, 'x', v.targetZoomX * (i % 2 ? 1.25 : 0.8), 700, own); moveView(v, 12); }
    expect(rest(v).from).toBeCloseTo(3000, 0);
    expect(seen(v).to).toBeCloseTo(6000, 0);
  });

  it('comes back to where it was with a notch in and one out', () => {
    const v = view(8500, 11500);
    zoomTo(v, 'x', v.targetZoomX * 1.25, 700, own);
    rest(v);
    zoomTo(v, 'x', v.targetZoomX * 0.8, 700, own);
    expect(rest(v).from).toBeGreaterThan(8200);
    expect(seen(v).from).toBeLessThan(8501);
  });

  it('shows all of the content when it is zoomed out as far as it goes, also from far beyond', () => {
    for (const from of [9000, 15000, 60000]) {
      const v = view(from, from + 3000);
      for (let i = 0; i < 40; i++) { zoomTo(v, 'x', v.targetZoomX * 0.8, 500, own); moveView(v, 16); }
      expect(rest(v).from).toBeCloseTo(0, 0);
      expect(seen(v).to).toBeCloseTo(TOTAL, 0);
    }
  });
});
