import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Fader } from '@/components/controls/base/Fader';
import { Knob } from '@/components/controls/base/Knob';
import { Slider } from '@/components/controls/base/Slider';

const HEIGHT = 270;
let seen; let clock = 10000; let frames = [];
const Held = ({ of: Control, start, ...rest }) => {
  const [value, setValue] = React.useState(start);
  return <Control value={value} showValue={false} {...rest} onChange={(v) => { seen.push(v); setValue(v); }} />;
};
const pointer = (target, type, more = {}) => act(() => {
  frames.splice(0).forEach((run) => run());
  target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...more }), { pointerId: 1, pointerType: 'touch', isPrimary: true, ...('pointerId' in more && { pointerId: more.pointerId }) }));
  if (type === 'pointermove') frames.splice(0).forEach((run) => run());
});
const rail = () => document.querySelector('.cursor-ns-resize');
beforeEach(() => {
  seen = []; clock += 5000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (run) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 200, bottom: HEIGHT, width: 200, height: HEIGHT });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a finger', () => {
  it('moves a fader from where it is: pressing beside the cap does not throw the level there', () => {
    render(<Held of={Fader} start={-20} />);
    pointer(rail(), 'pointerdown', { clientY: 10 });
    fireEvent.mouseDown(rail(), { clientY: 10 }); // the echo of the browser
    expect(seen).toEqual([]);
    pointer(window, 'pointermove', { clientY: -20 });
    pointer(window, 'pointermove', { clientY: -200, pointerId: 2 }); // another finger
    pointer(window, 'pointerup', { clientY: -20 });
    expect(seen.at(-1)).toBeGreaterThan(-20);
    expect(seen.at(-1)).toBeLessThan(-8);
    const { length } = seen;
    pointer(window, 'pointermove', { clientY: -100 });
    expect(seen).toHaveLength(length);
  });

  it.each([[Fader, -20], [Knob, 40]])('that swipes the page on gives the value back', (Control, start) => {
    render(<Held of={Control} start={start} />);
    pointer(rail(), 'pointerdown', { clientY: 100 });
    pointer(window, 'pointermove', { clientY: 95 });
    pointer(window, 'pointercancel', { clientY: 95 });
    expect(seen.at(-1)).toBe(start);
    expect(rail().style.touchAction).toBe('pan-x');
  });

  it('turns a knob', () => {
    render(<Held of={Knob} start={40} />);
    pointer(rail(), 'pointerdown', { clientY: 100 });
    pointer(window, 'pointermove', { clientY: 60 });
    pointer(window, 'pointerup', { clientY: 60 });
    expect(seen.at(-1)).toBeCloseTo(60, 5);
  });

  it('draws a slider along, or taps a place on it', () => {
    const { container } = render(<Held of={Slider} start={0.2} min={0} max={1} width={200} orientation="horizontal" />);
    const track = container.querySelector('[data-slider-track]');
    pointer(track, 'pointerdown', { clientX: 150 });
    expect(seen).toEqual([]); // the list may still be scrolled
    pointer(window, 'pointermove', { clientX: 100 });
    expect(seen.at(-1)).toBeCloseTo(0.5, 2);
    pointer(window, 'pointerup', { clientX: 100 });
    pointer(track, 'pointerdown', { clientX: 150 });
    pointer(window, 'pointerup', { clientX: 150 });
    expect(seen.at(-1)).toBeCloseTo(0.75, 2);
  });

  it('leaves the mouse as it was', () => {
    render(<Held of={Fader} start={-20} />);
    fireEvent.mouseDown(rail(), { clientY: HEIGHT / 2 });
    fireEvent.mouseUp(window);
    expect(seen).toHaveLength(1);
  });
});

describe('the keyboard', () => {
  const press = (key, more = {}) => fireEvent.keyDown(screen.getByRole('slider'), { key, ...more });
  it('moves a fader by 1 dB, with Shift by 0.2, and to its ends', () => {
    render(<Held of={Fader} start={-10} aria-label="Kick ses" />);
    const fader = screen.getByRole('slider', { name: 'Kick ses' });
    expect(fader.tabIndex).toBe(0);
    press('ArrowUp'); press('ArrowDown', { shiftKey: true }); press('Home'); press('End');
    expect(seen.map((v) => +v.toFixed(2))).toEqual([-9, -9.2, -60, 12]);
    expect(fader.getAttribute('aria-valuetext')).toBe('+12.0 dB');
  });
  it('turns a knob by a hundredth, and Ctrl is not for it', () => {
    render(<Held of={Knob} start={0} min={-100} max={100} aria-label="Kick pan" valueFormatter={(v) => (v < 0 ? `L${-v}` : `R${v}`)} />);
    press('ArrowLeft'); press('ArrowLeft', { ctrlKey: true });
    expect(seen).toEqual([-2]);
    expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('L2');
  });
});
