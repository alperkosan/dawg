import { Suspense } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { pluginRegistry } from '@/config/pluginConfig';

for (const name of ['ResizeObserver', 'IntersectionObserver']) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
// jsdom has no canvas: accept every call a picture makes
const pen = new Proxy({}, { get: (own, key) => own[key] ?? (() => pen), set: (own, key, value) => { own[key] = value; return true; } });
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => pen);
afterEach(cleanup);

const open = async (type, settings = {}) => {
  const definition = pluginRegistry[type];
  const View = definition.uiComponent;
  const effect = { id: 'fx', type, settings: { ...definition.defaultSettings, ...settings }, bypass: false };
  let shown;
  await act(async () => {
    shown = render(
      <Suspense fallback={null}>
        <View trackId="t" effect={effect} effectNode={null} definition={definition} onChange={() => {}} />
      </Suspense>
    );
  });
  await vi.waitFor(() => expect(shown.container.querySelector('button')).toBeTruthy(), { timeout: 5000 });
  return shown.container;
};

it.each(Object.keys(pluginRegistry))('opens the window of %s', async (type) => {
  expect((await open(type)).textContent).not.toBe('');
}, 20000);

it('lists the notes that play a recorded movement on the scratcher', async () => {
  const gestures = [{ pitch: 60, name: 'Pull', source: 'chirp', startMs: 0, speed: [[0, 0, 1], [1, 0, 1]], fader: [[0, 0, 1], [1, 0, 0]] }];
  const box = await open('Scratcher', { gestures });
  expect(box.textContent).toContain('C4 · Chirp');
  expect(box.textContent).toContain('Pull');
}, 20000);
