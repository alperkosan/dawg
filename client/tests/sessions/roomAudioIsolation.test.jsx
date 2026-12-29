import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useAuthStore } from '@/store/useAuthStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useSessions } from '@/features/sessions/useSessions';
import { receivePointer } from '@/features/sessions/sessionPointer';
import SharedScreen from '@/features/sessions/SharedScreen';

const sendPointer = vi.fn(), sendView = vi.fn(), requestControl = vi.fn();
const session = { id: 'test', epoch: 5, pilotId: 'pilot', freeControl: true, members: [{ id: 'pilot' }, { id: 'editor' }] };
const bounds = { left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 };

function mount(user) {
  useAuthStore.setState({ user: { id: user } });
  useSessions.setState({ session, ready: true, connected: true, blocked: false, sendView, sendPointer, requestControl });
  usePanelsStore.setState({ workspace: { width: 900, height: 600 } });
  const keys = vi.fn();
  const { getByRole } = render(<>
    <main data-session-workspace><div className="workspace__main-content" /></main>
    <section data-session-ui data-session-chat>
      <textarea onKeyDown={keys} />
    </section>
    <SharedScreen />
  </>);
  document.querySelector('.workspace__main-content').getBoundingClientRect = () => bounds;
  document.querySelector('[data-session-chat]').getBoundingClientRect = () => ({
    left: 300, top: 100, width: 500, height: 400, right: 800, bottom: 500,
  });
  return { keys, input: getByRole('textbox') };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  for (const store of [useAuthStore, useSessions, usePanelsStore]) store.setState(store.getInitialState(), true);
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('lets a following editor write in chat while keys, pointing and takeover stay isolated from the studio', () => {
  const { keys, input } = mount('editor');
  for (const key of ['s', 'ğ', ' ', 'Enter']) expect(fireEvent.keyDown(input, { key })).toBe(true);
  expect(keys).toHaveBeenCalledTimes(4);
  const point = { bubbles: true, clientX: 400, clientY: 200, button: 0, detail: 1 };
  fireEvent(input, new MouseEvent('pointermove', point));
  act(() => vi.advanceTimersByTime(100));
  // Even when the inert editor retargets the event, chat still owns this region.
  const overlay = document.querySelector('.session-takeover');
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click']) fireEvent(overlay, new MouseEvent(type, point));
  act(() => vi.advanceTimersByTime(100));
  expect(sendPointer).not.toHaveBeenCalled();
  expect(requestControl).not.toHaveBeenCalled();
  expect(sendView).not.toHaveBeenCalled();
});

it('keeps the remote cursor off the pilot’s chat and never shares composer coordinates', () => {
  const { input } = mount('pilot');
  const cursor = document.querySelector('.session-pointer');
  receivePointer({ epoch: 5, x: 0.1, y: 0.5 });
  expect(cursor.hidden).toBe(false);
  receivePointer({ epoch: 5, x: 0.5, y: 0.5 });
  expect(cursor.hidden).toBe(true);
  fireEvent(input, new MouseEvent('pointermove', { bubbles: true, clientX: 450, clientY: 300 }));
  act(() => vi.advanceTimersByTime(1600));
  expect(sendView).toHaveBeenCalled();
  expect(sendView.mock.calls.every(([m]) => m.pointer === null)).toBe(true);
});
