// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useTypedNotes } from '@/hooks/useTypedNotes';
import { useRollTouch } from '@/features/piano_roll_v7/hooks/useRollTouch';
import { useTimelineTouch } from '@/features/arrangement_v2/hooks/useTimelineTouch';

const preview = vi.hoisted(() => ({ previewNote: vi.fn(), stopNote: vi.fn() }));
vi.mock('@/lib/audio/preview', () => ({ getPreviewManager: () => preview }));

const surface = document.createElement('div');
surface.getBoundingClientRect = () => ({ left: 0, top: 0, height: 450 });
const layer = surface.appendChild(document.createElement('canvas'));
const touch = (identifier, clientX, clientY, target = layer) => ({ identifier, clientX, clientY, target });
const ref = { current: surface };
const viewport = { scrollX: 140, scrollY: 400, zoomX: 1, zoomY: 1 };
const handlers = { limitsOf: () => ({ min: 0.2, max: 4 }), updateViewport: vi.fn(), onZoom: vi.fn() };
const notes = { handleMouseDown: vi.fn(), handleMouseMove: vi.fn(), handleMouseUp: vi.fn() };
function mount(pan = false) {
  return renderHook(({ instrumentId }) => useRollTouch(ref, {
    visible: true, instrumentId, pan, left: 80, top: 30, notes,
    engine: { viewport, eventHandlers: handlers, dimensions: { keyHeight: 20 } },
  }), { initialProps: { instrumentId: 'synth' } });
}
function send(type, touches, changedTouches = touches) {
  const event = Object.assign(new Event(type, { cancelable: true }), { touches, changedTouches });
  act(() => { surface.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('Piano Roll input', () => {
  it('keeps other computer keys lit when one key is released', () => {
    const { result } = renderHook(() => useTypedNotes('synth'));
    function key(kind, pitch, instrumentId = 'synth') {
      act(() => { window.dispatchEvent(new CustomEvent('midi:keyboardNote' + kind, { detail: { pitch, instrumentId } })); });
    }
    for (const pitch of [60, 64, 67, 64]) key('On', pitch);
    key('Off', 64, 'another');
    expect(result.current).toEqual([60, 64, 67]);
    key('Off', 64);
    expect(result.current).toEqual([60, 67]);
  });

  it('previews independent keys and releases a shared pitch only once', () => {
    const { result, rerender } = mount(true);
    const a = touch(1, 20, 50), b = touch(2, 20, 130), c = touch(3, 40, 135);
    send('touchstart', [a, b, c]);
    expect(result.current).toEqual([106, 102]);
    expect(preview.previewNote).toHaveBeenCalledTimes(2);
    send('touchend', [a, c], [b]);
    expect(preview.stopNote).not.toHaveBeenCalled();
    send('touchend', [c], [a]);
    expect(result.current).toEqual([102]);
    expect(preview.stopNote).toHaveBeenCalledWith(106);
    rerender({ instrumentId: 'other' });
    expect(preview.stopNote).toHaveBeenCalledWith(102);
    expect(result.current).toEqual([]);
  });

  it('pans without editing in navigation mode', () => {
    mount(true);
    send('touchstart', [touch(1, 200, 220)]);
    send('touchmove', [touch(1, 170, 170)]);
    send('touchend', []);
    expect(handlers.updateViewport).toHaveBeenCalledWith({ ...viewport, scrollX: 170, scrollY: 450, smooth: false });
    expect(notes.handleMouseDown).not.toHaveBeenCalled();
  });

  it('keeps the pinch centre fixed on both axes and avoids stray edits on release', () => {
    mount();
    const a = touch(1, 180, 130), b = touch(2, 280, 130);
    send('touchstart', [a]);
    send('touchstart', [a, b], [b]);
    send('touchmove', [touch(1, 130, 130), touch(2, 330, 130)]);
    expect(handlers.updateViewport).toHaveBeenCalledWith({ zoomX: 2, zoomY: 2, scrollX: 430, scrollY: 900, smooth: false });
    send('touchend', [a], [b]);
    send('touchmove', [touch(1, 150, 130)]);
    send('touchend', []);
    expect(notes.handleMouseDown).not.toHaveBeenCalled();
    expect(handlers.updateViewport).toHaveBeenLastCalledWith(expect.objectContaining({ zoomX: 2, scrollX: 460 }));
  });

  it('commits taps and ordinary drag edits, discards cancelled taps', () => {
    mount();
    const a = touch(1, 200, 150);
    send('touchstart', [a]);
    send('touchcancel', []);
    expect(notes.handleMouseDown).not.toHaveBeenCalled();
    send('touchstart', [a]);
    send('touchend', []);
    send('touchstart', [a]);
    send('touchmove', [touch(1, 255, 150)]);
    send('touchend', []);
    expect(notes.handleMouseDown).toHaveBeenCalledTimes(2);
    expect(notes.handleMouseMove).toHaveBeenCalledOnce();
    expect(notes.handleMouseUp).toHaveBeenCalledTimes(2);
  });
});

it('zooms across arrangement layers and ignores fingers outside the timeline', () => {
  const { result } = renderHook(() => useTimelineTouch(viewport, handlers, vi.fn(), 0.1, 6));
  const outside = touch(3, 20, 60, document.body);
  const gesture = (x, y) => ({ currentTarget: surface, touches: [outside, touch(1, x, 50), touch(2, y, 50, surface)] });
  result.current.onTouchStart(gesture(100, 200));
  result.current.onTouchMove(gesture(50, 250));
  expect(handlers.onZoom).toHaveBeenCalledWith(2, 1);
  expect(handlers.updateViewport).toHaveBeenCalledWith({ scrollX: 430, scrollY: 400, zoomX: 2 });
});
