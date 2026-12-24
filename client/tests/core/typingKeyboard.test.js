import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TypingKeyboard } from '../../src/lib/midi/typingKeyboard';

const key = (code, extra = {}) => ({ code, preventDefault: vi.fn(), ...extra });

describe('typing keyboard', () => {
  let target, settings, on, off, keys;
  beforeEach(() => {
    target = 'piano';
    settings = { baseOctave: 4, scale: 'chromatic' };
    on = vi.fn();
    off = vi.fn();
    keys = new TypingKeyboard({ getTarget: () => target, getSettings: () => settings, noteOn: on, noteOff: off });
  });

  it('plays two rows like a piano, whatever the keyboard language', () => {
    ['KeyZ', 'KeyS', 'KeyX', 'KeyQ', 'Digit2', 'KeyW'].forEach((code) => expect(keys.keyDown(key(code))).toBe(true));
    expect(on.mock.calls.map(([id, pitch]) => [id, pitch])).toEqual(
      [60, 61, 62, 72, 73, 74].map((pitch) => ['piano', pitch])
    );
  });

  it('starts a held key once and ends it on the instrument it began on', () => {
    keys.keyDown(key('KeyZ'));
    keys.keyDown(key('KeyZ', { repeat: true }));
    target = 'bass';
    settings = { ...settings, baseOctave: 2 };
    keys.keyUp(key('KeyZ'));
    expect(on).toHaveBeenCalledTimes(1);
    expect(off.mock.calls).toEqual([['piano', 60]]);
  });

  it('leaves shortcuts and other keys alone', () => {
    expect(keys.keyDown(key('KeyZ', { ctrlKey: true }))).toBe(false);
    expect(keys.keyDown(key('Space'))).toBe(false);
    expect(on).not.toHaveBeenCalled();
  });

  it('lets a note go even when Ctrl is down by then', () => {
    keys.keyDown(key('KeyZ'));
    keys.keyUp(key('KeyZ', { ctrlKey: true }));
    expect(off).toHaveBeenCalledTimes(1);
  });

  it('follows the octave and the scale of the settings', () => {
    settings = { baseOctave: 3, scale: 'pentatonic' };
    keys.keyDown(key('KeyZ'));
    keys.keyDown(key('KeyV')); // F is not in the scale, E is
    expect(on.mock.calls.map((c) => c[1])).toEqual([48, 52]);
  });

  it('releases everything at once', () => {
    keys.keyDown(key('KeyZ'));
    keys.keyDown(key('KeyX'));
    keys.releaseAll();
    expect(off).toHaveBeenCalledTimes(2);
  });
});
