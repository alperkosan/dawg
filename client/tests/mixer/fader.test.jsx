import React from 'react';
import { act } from 'react-dom/test-utils';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Fader } from '@/components/controls/base/Fader';
import { dbToPosition, positionToDb } from '@/lib/utils/levelScale';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const HEIGHT = 270;
const yOf = (db) => HEIGHT - dbToPosition(db) * HEIGHT;

describe('level scale', () => {
  it('covers the whole range and reads back the same dB', () => {
    expect(dbToPosition(-60)).toBe(0);
    expect(dbToPosition(12)).toBe(1);
    for (let db = -60; db <= 12; db += 0.5) expect(positionToDb(dbToPosition(db))).toBeCloseTo(db, 6);
  });

  it('always rises and gives 0 dB the most room', () => {
    const step = (db) => dbToPosition(db + 0.5) - dbToPosition(db - 0.5);
    for (let db = -59; db <= 11; db += 1) {
      expect(step(db)).toBeGreaterThan(0);
      expect(step(db)).toBeLessThanOrEqual(step(0));
    }
    expect(step(0) * 72).toBeGreaterThan(1.8);
  });
});

describe('fader', () => {
  let root; let host; let seen; let frames;
  const mouse = (target, type, clientY, more = {}) => act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY, ...more }));
    frames.splice(0).forEach((run) => run());
  });
  const rail = () => host.querySelector('.cursor-ns-resize');
  const Held = ({ start }) => {
    const [value, setValue] = React.useState(start);
    return <Fader value={value} showValue={false} onChange={(v) => { seen.push(v); setValue(v); }} />;
  };
  const open = (start) => {
    act(() => root.render(<Held start={start} />));
    rail().getBoundingClientRect = () => ({ left: 0, top: 0, bottom: HEIGHT, width: 30, height: HEIGHT });
  };

  beforeEach(() => {
    seen = []; frames = [];
    vi.stubGlobal('requestAnimationFrame', (run) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  it('keeps its value when the cap is grabbed off centre', () => {
    open(-1.4);
    mouse(rail(), 'mousedown', yOf(-1.4) + 9);
    mouse(window, 'mouseup', yOf(-1.4) + 9);
    expect(seen).toEqual([]);
  });

  it('moves by the distance dragged, from where it was', () => {
    open(-6);
    mouse(rail(), 'mousedown', yOf(-6) + 9);
    mouse(window, 'mousemove', yOf(-3) + 9);
    expect(seen.at(-1)).toBeCloseTo(-3, 5);
    mouse(window, 'mouseup', yOf(-3) + 9);
  });

  it('goes where the rail is pressed', () => {
    open(0);
    mouse(rail(), 'mousedown', yOf(-24));
    expect(seen.at(-1)).toBeCloseTo(-24, 5);
    mouse(window, 'mouseup', yOf(-24));
  });

  it('is five times finer with Shift, without a jump when Shift is pressed halfway', () => {
    open(-10);
    const start = yOf(-10);
    mouse(rail(), 'mousedown', start);
    mouse(window, 'mousemove', start - 20);
    const before = dbToPosition(seen.at(-1));
    mouse(window, 'mousemove', start - 30, { shiftKey: true });
    expect((dbToPosition(seen.at(-1)) - before) * HEIGHT).toBeCloseTo(2, 5);
    mouse(window, 'mouseup', start - 30);
  });
});

describe('the wheel over a fader', () => {
  afterEach(cleanup);
  const turn = (how) => {
    const seen = [];
    const { container } = render(<Fader value={-10} onChange={(v) => seen.push(v)} />);
    fireEvent.wheel(container.querySelector('.cursor-ns-resize'), how);
    cleanup();
    return seen;
  };
  it('goes up and down', () => expect([turn({ deltaY: -100 }), turn({ deltaY: 100 })]).toEqual([[-9], [-11]]));
  it('does nothing when two fingers go sideways over the mixer', () => expect(turn({ deltaX: 40 })).toEqual([]));
  it('is fine with Shift, which the browser hands over as sideways', () => expect([turn({ deltaX: -100, shiftKey: true }), turn({ deltaX: 100, shiftKey: true })]).toEqual([[-9.8], [-10.2]]));
});
