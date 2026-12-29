import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { watchTransfer } from '@/features/sessions/autoPass';
import { collaboratorHandles, matchesCollaborator } from '@/lib/project/collaborators';

describe('hands-free control transfer', () => {
  let store, stop, transfer;
  const next = updates => store.setState(s => ({ session: { ...s.session, ...updates } }));
  const tick = () => vi.advanceTimersByTimeAsync(50);
  const send = (type, id) => window.dispatchEvent(Object.assign(new Event(type), { pointerId: id, code: 'KeyA' }));
  beforeEach(() => {
    vi.useFakeTimers();
    store = createStore(() => ({
      connected: true, ready: true, saveState: 'saved',
      session: { id: 'room', pilotId: 'me', freeControl: true },
    }));
    transfer = vi.fn();
    stop = watchTransfer(store, 'me', 'room', transfer);
  });
  afterEach(() => { stop(); vi.useRealTimers(); });

  it('finishes every current gesture before passing once', async () => {
    send('pointerdown', 1);
    send('pointerdown', 2);
    send('keydown');
    next({ requestedBy: 'guest' });
    await tick();
    send('pointercancel', 2);
    send('pointerup', 1);
    await tick();
    expect(transfer).not.toHaveBeenCalled();
    send('keyup');
    next({ requestedBy: 'guest' });
    await tick();
    expect(transfer).toHaveBeenCalledTimes(1);
  });
  it.each([{ freeControl: false }, { pilotId: 'guest' }, { id: 'other' }, { requestedBy: 'me' }])(
    'does not grant an ineligible request %j', async change => {
      next({ requestedBy: 'guest', ...change });
      await tick();
      expect(transfer).not.toHaveBeenCalled();
    });
  it.each([{ blocked: true }, { busy: true }, { connected: false }, { ready: false }, { saveState: 'error' }])(
    'rechecks safety before passing %j', async change => {
      next({ requestedBy: 'guest' });
      store.setState(change);
      await tick();
      expect(transfer).not.toHaveBeenCalled();
    });
  it('withdraws the automatic grant if the requester becomes a listener', async () => {
    next({ requestedBy: 'guest' });
    next({ members: [{ id: 'me', role: 'owner' }, { id: 'guest', role: 'listener' }] });
    await tick();
    expect(transfer).not.toHaveBeenCalled();
  });

  it('gives each new requester a separate gesture delay', async () => {
    next({ requestedBy: 'guest' });
    await vi.advanceTimersByTimeAsync(20);
    next({ requestedBy: 'second' });
    await vi.advanceTimersByTimeAsync(5);
    expect(transfer).not.toHaveBeenCalled();
    await tick();
    expect(transfer).toHaveBeenCalledOnce();
  });

  it('cancels the pending gesture on unmount', async () => {
    next({ requestedBy: 'guest' });
    stop();
    await tick();
    expect(transfer).not.toHaveBeenCalled();
  });
});

it('searches saved credits by handle or name and ignores document metadata', () => {
  const project = { collaborators: [{ username: 'Atlas', displayName: 'Gece' }, { username: 'Ekin' }] };
  expect(collaboratorHandles(project)).toEqual('@Atlas @Ekin');
  expect(matchesCollaborator(project, '@atl')).toBe(true);
  expect(matchesCollaborator(project, 'gece')).toBe(true);
  expect(matchesCollaborator(project, 'ekin')).toBe(true);
  expect(collaboratorHandles({ projectData: project })).toBe('');
});
