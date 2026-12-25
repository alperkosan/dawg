import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import ChannelContextMenu from '@/components/ChannelContextMenu';
import { closeNativeMenu } from '@/nativeMenu';

let restore;
beforeEach(() => { restore = closeNativeMenu(); });
afterEach(() => { restore(); document.body.innerHTML = ''; });

const opens = (html, selector) => {
  document.body.innerHTML = html;
  return document.querySelector(selector).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
};

it.each([
  ['<canvas></canvas>', 'canvas'], ['<svg><path/></svg>', 'path'], ['<a href="/x"><b>x</b></a>', 'b'], ['<button>x</button>', 'button'],
  ['<input type="range">', 'input'], ['<input type="checkbox">', 'input'], ['<input disabled>', 'input'], ['<p contenteditable="false">x</p>', 'p'],
])('keeps the browser menu shut on %s', (html, selector) => expect(opens(html, selector)).toBe(false));

it.each([
  ['<input>', 'input'], ['<input type="search">', 'input'], ['<textarea></textarea>', 'textarea'], ['<div contenteditable="true"><b>x</b></div>', 'b'],
])('leaves it where one types: %s', (html, selector) => expect(opens(html, selector)).toBe(true));

it('still lets our own menus open, also when they stop the event', () => {
  document.body.innerHTML = '<div><i></i></div>';
  const own = vi.fn((e) => e.stopPropagation());
  document.querySelector('div').addEventListener('contextmenu', own);
  expect(document.querySelector('i').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))).toBe(false);
  expect(own).toHaveBeenCalledOnce();
});

it('draws no empty box when a file has nothing to offer', () => {
  const { rerender, unmount } = render(<ChannelContextMenu x={0} y={0} options={[]} onClose={() => {}} />);
  expect(document.querySelector('ul')).toBeNull();
  rerender(<ChannelContextMenu x={0} y={0} options={[{ label: 'Sil' }]} onClose={() => {}} />);
  expect(document.querySelectorAll('li')).toHaveLength(1);
  unmount();
});
