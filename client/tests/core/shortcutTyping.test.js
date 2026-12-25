import { describe, it, expect, vi, afterEach } from 'vitest';
import ShortcutManager, { SHORTCUT_PRIORITY } from '../../src/lib/core/ShortcutManager';
import { TypingKeyboard } from '../../src/lib/midi/typingKeyboard';

describe('keys pressed after touching a control', () => {
  afterEach(() => ['TYPING', 'EDIT'].forEach((id) => ShortcutManager.unregisterContext(id)));
  const press = (type) => {
    const typing = vi.fn(() => true);
    const edit = vi.fn(() => false);
    ShortcutManager.registerContext('TYPING', SHORTCUT_PRIORITY.MUSICAL_TYPING, { onKeyDown: typing });
    ShortcutManager.registerContext('EDIT', SHORTCUT_PRIORITY.CONTEXTUAL, { onKeyDown: edit });
    const target = Object.assign(document.createElement('input'), { type });
    ShortcutManager.handleKeyDown({ target, stopPropagation() {} });
    return [typing.mock.calls.length, edit.mock.calls.length];
  };
  it('still plays notes from a slider', () => expect(press('range')).toEqual([1, 0]));
  it('plays nothing while text is written', () => expect(press('text')).toEqual([0, 0]));
});

describe('a note held while a text box is clicked', () => {
  afterEach(() => ShortcutManager.unregisterContext('TYPING'));
  const text = Object.assign(document.createElement('input'), { type: 'text' });
  const event = (code, extra) => ({ code, target: text, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra });
  const hold = () => {
    const off = vi.fn();
    const keys = new TypingKeyboard({ getTarget: () => 'bell', getSettings: () => ({}), noteOn: vi.fn(), noteOff: off });
    ShortcutManager.registerContext('TYPING', SHORTCUT_PRIORITY.MUSICAL_TYPING, {
      onKeyDown: (e) => keys.keyDown(e), onKeyUp: (e) => keys.keyUp(e), holds: (code) => keys.held.has(code)
    });
    ShortcutManager.handleKeyDown(event('KeyZ', { target: document.body }));
    return off;
  };

  it('ends when the key is let go', () => {
    const off = hold();
    ShortcutManager.handleKeyUp(event('KeyZ'));
    expect(off).toHaveBeenCalledWith('bell', 60);
  });

  it('does not write its key into the box', () => {
    hold();
    const held = event('KeyZ', { repeat: true });
    const written = event('KeyX', { repeat: true });
    [held, written].forEach((e) => ShortcutManager.handleKeyDown(e));
    expect(held.preventDefault).toHaveBeenCalled();
    expect(written.preventDefault).not.toHaveBeenCalled();
    ShortcutManager.handleKeyUp(event('KeyZ'));
  });
});

it('leaves the song alone while a question is on screen', () => {
  const edit = vi.fn(() => true);
  ShortcutManager.registerContext('EDIT', SHORTCUT_PRIORITY.CONTEXTUAL, { onKeyDown: edit });
  const question = document.createElement('div');
  question.setAttribute('role', 'alertdialog');
  document.body.append(question);
  const press = () => ShortcutManager.handleKeyDown({ target: document.body, code: 'Delete', stopPropagation() {} });
  press();
  expect(edit).not.toHaveBeenCalled();
  question.remove();
  press();
  expect(edit).toHaveBeenCalledOnce();
  ShortcutManager.unregisterContext('EDIT');
});
