import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '@/store/useAuthStore';
import { useSessions } from '@/features/sessions/useSessions';
import { openSessionWorkspace } from '@/features/sessions/sessionWorkspace';
import { SessionRuntime } from '@/features/sessions/SessionRuntime';

vi.mock('@/features/sessions/sessionWorkspace', () => ({ openSessionWorkspace: vi.fn() }));

const id = '99999999-9999-9999-9999-999999999999';
const update = (joinedAt, role) => useSessions.setState({ session: { id, members: [{ id: 'me', joinedAt, role }] } });

beforeEach(() => {
  vi.useFakeTimers();
  useAuthStore.setState({ user: { id: 'me' } });
});

afterEach(() => {
  cleanup();
  for (const store of [useAuthStore, useSessions]) store.setState(store.getInitialState(), true);
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('renews the workspace on a fresh membership without reconnecting for a role or initial deep link', () => {
  const close = vi.fn();
  openSessionWorkspace.mockReturnValue(close);
  render(<MemoryRouter initialEntries={['/daw?session=' + id]}><SessionRuntime engineStatus="ready" /></MemoryRouter>);
  act(() => vi.advanceTimersByTime(0));
  act(() => update('first', 'editor'));
  act(() => update('first', 'listener'));
  act(() => vi.advanceTimersByTime(0));
  expect(openSessionWorkspace).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  act(() => update('next', 'listener'));
  expect(close).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(0));
  expect(openSessionWorkspace).toHaveBeenCalledTimes(2);
});
