// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkScroll } from '../../src/lib/utils/scrollSync.js';

/** A scrolling box that stops at its end, as a browser's does. Its scroll event is sent by hand. */
function box(max) {
  const el = document.createElement('div');
  let top = 0;
  const writes = [];
  Object.defineProperty(el, 'scrollTop', {
    get: () => top,
    set: (value) => { writes.push(value); top = Math.max(0, Math.min(max, value)); },
  });
  const user = (value) => { top = Math.max(0, Math.min(max, value)); };
  const tell = () => el.dispatchEvent(new Event('scroll'));
  return { el, writes, user, tell };
}

describe('linkScroll', () => {
  let grid, list, ruler, unlink;
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    grid = box(400); list = box(400); ruler = document.createElement('div');
    unlink = linkScroll({ grid: grid.el, list: list.el, ruler });
    grid.writes.length = 0; list.writes.length = 0;
  });
  afterEach(() => { unlink(); vi.unstubAllGlobals(); });

  it('never writes to the box the user is scrolling, even when the echo arrives late', () => {
    grid.user(400);
    for (const top of [388, 376, 364, 352]) {
      grid.user(top);
      list.tell(); // the event of the previous frame's write comes first
      grid.tell();
    }
    expect(grid.writes).toEqual([]);
    expect(list.el.scrollTop).toBe(352);
  });

  it('follows the list the same way', () => {
    for (const top of [12, 24, 36]) { list.user(top); grid.tell(); list.tell(); }
    expect(list.writes).toEqual([]);
    expect(grid.el.scrollTop).toBe(36);
  });

  it('does not pull the leader back when the follower ends earlier', () => {
    unlink();
    list = box(390);
    unlink = linkScroll({ grid: grid.el, list: list.el, ruler });
    grid.writes.length = 0;
    grid.user(400); grid.tell(); list.tell();
    expect(grid.writes).toEqual([]);
  });

  it('lets the other box take over', () => {
    grid.user(200); grid.tell(); list.tell();
    list.user(150); list.tell(); grid.tell();
    expect(grid.el.scrollTop).toBe(150);
    expect(list.el.scrollTop).toBe(150);
  });

  it('moves the ruler with the grid and passes sideways wheel from the list', () => {
    list.el.dispatchEvent(new WheelEvent('wheel', { deltaX: 30 }));
    expect(grid.el.scrollLeft).toBe(30);
    grid.tell();
    expect(ruler.scrollLeft).toBe(30);
  });

  it('stops when unlinked', () => {
    unlink();
    grid.user(100); grid.tell();
    expect(list.writes).toEqual([]);
  });
});
