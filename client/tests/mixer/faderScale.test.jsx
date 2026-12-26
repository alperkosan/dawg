import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Fader } from '@/components/controls/base/Fader';
import { FaderScale } from '@/features/mixer/components/FaderScale';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const HEIGHT = 540;
const MARKS = [0, -6, -12, -24];

describe('fader dB marks', () => {
  let root; let host;
  const markOf = (db) => host.querySelector(`[data-db="${db}"]`);
  const heightOf = (db) => parseFloat(markOf(db).style.bottom) / 100;

  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it('sit where the fader gives that dB', () => {
    const seen = [];
    act(() => root.render(<><Fader min={-60} max={12} value={6} onChange={(v) => seen.push(v)} /><FaderScale /></>));
    const rail = host.querySelector('.cursor-ns-resize');
    rail.getBoundingClientRect = () => ({ left: 0, top: 0, bottom: HEIGHT, width: 30, height: HEIGHT });
    for (const db of MARKS) {
      act(() => {
        rail.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientY: HEIGHT * (1 - heightOf(db)) }));
        window.dispatchEvent(new MouseEvent('mouseup'));
      });
      expect(seen.at(-1)).toBeCloseTo(db, 5);
    }
  });

  it('go down in order and name only 0 dB', () => {
    act(() => root.render(<FaderScale />));
    const heights = MARKS.map(heightOf);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
    expect(host.textContent).toBe('0');
    expect(markOf(0).textContent).toBe('0');
  });
});
