import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from '@/providers/ToastProvider';

let say;
const Speaker = () => { say = useToast().showToast; return null; };
const texts = () => [...document.querySelectorAll('.toast__message')].map((e) => e.textContent);
const show = (...toast) => act(async () => say(...toast));
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); render(<ToastProvider><Speaker /></ToastProvider>); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('a new message leaves the others as they are', async () => {
  await show('bir');
  const first = document.querySelector('.toast');
  await show('iki');
  expect(document.querySelector('.toast')).toBe(first);
  await wait(4000);
  await wait(300);
  expect(texts()).toEqual([]);
});

it('the same message stands there once and stays longer', async () => {
  await show('aynı', 'info', 1000);
  await wait(800);
  await show('aynı', 'info', 1000);
  expect(texts()).toEqual(['aynı']);
  await wait(800);
  expect(texts()).toEqual(['aynı']);
});

it('a flood keeps the newest four', async () => {
  for (let i = 0; i < 30; i++) await show(`mesaj ${i}`);
  expect(texts()).toEqual(['mesaj 26', 'mesaj 27', 'mesaj 28', 'mesaj 29']);
});

it('does not stay just because it appeared under a resting mouse', async () => {
  await show('silindi', 'success', 1000);
  fireEvent.pointerEnter(document.querySelector('.toast'));
  await wait(1000);
  await wait(300);
  expect(texts()).toEqual([]);
});

it('stays under the mouse, and its button works once', async () => {
  const undo = vi.fn();
  await show('silindi', 'success', 1000, { label: 'Geri al', onClick: undo });
  fireEvent.pointerMove(document.querySelector('.toast'));
  await wait(5000);
  expect(texts()).toEqual(['silindi']);
  fireEvent.click(screen.getByRole('button', { name: 'Geri al' }));
  await wait(300);
  expect(undo).toHaveBeenCalledTimes(1);
  expect(texts()).toEqual([]);
});
