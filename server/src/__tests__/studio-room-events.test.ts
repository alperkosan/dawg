import type { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStudioRoomEvents } from '../services/studioRoomEvents.js';

const db = vi.hoisted(() => ({
  clients: [] as EventEmitter[],
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
  warn: vi.fn(),
}));
vi.mock('../utils/logger.js', () => ({ logger: { warn: db.warn } }));
vi.mock('pg', async () => {
  const { EventEmitter } = await import('node:events');
  return { default: { Client: class extends EventEmitter {
    constructor() { super(); db.clients.push(this); }
    connect = db.connect;
    query = db.query;
    end = db.end;
  } } };
});

const room = '785b2499-50a3-45b1-98fa-b84f57113afa';
const notify = (payload: string, channel = 'dawg_studio_rooms', client = db.clients.at(-1)) =>
  client?.emit('notification', { channel, payload });
const options = { connectionString: 'unused', onRoom: vi.fn(), onResync: vi.fn(), onDisconnect: vi.fn(), onView: vi.fn() };
let events: ReturnType<typeof createStudioRoomEvents>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  db.clients.length = 0;
  db.connect.mockResolvedValue(undefined);
  db.end.mockResolvedValue(undefined);
  db.query.mockResolvedValue({ rowCount: 2 });
  events = createStudioRoomEvents(options);
});
afterEach(async () => {
  await events.close();
  vi.useRealTimers();
});

describe('PostgreSQL room listener', () => {
  it('requires the writer probe on the right channel and never relays it as room data', async () => {
    events = createStudioRoomEvents({ ...options, probe: async token => {
      expect(events.isReady()).toBe(false);
      notify(token);
    } });
    await events.start();
    expect(events.isReady()).toBe(true);
    expect(options.onRoom).not.toHaveBeenCalled();
    expect(options.onResync).toHaveBeenCalledOnce();
  });

  it('stays unavailable when LISTEN is registered but the writer cannot reach it', async () => {
    events = createStudioRoomEvents({ ...options, probe: async token => {
      notify(token, 'dawg_studio_view');
      notify(room);
    } });
    const starting = events.start();
    await vi.advanceTimersByTimeAsync(2501);
    await starting;
    expect(events.isReady()).toBe(false);
    expect(options.onResync).not.toHaveBeenCalled();
    expect(db.end).toHaveBeenCalledOnce();
  });

  it('subscribes once and accepts only UUIDs and well-formed HTTP view hints', async () => {
    await Promise.all([events.start(), events.start()]);
    expect(db.clients).toHaveLength(1);
    expect(events.isReady()).toBe(true);
    expect(db.query).toHaveBeenCalledWith('LISTEN dawg_studio_rooms');
    expect(db.query).toHaveBeenCalledWith('LISTEN dawg_studio_view');
    expect(options.onResync).toHaveBeenCalledTimes(1);
    notify(room, 'unrelated');
    notify('{"id":"' + room + '"}');
    notify(room + ':1:pilot');
    notify(room);
    for (const v of [room, 'other:2:guest', room + ':0:guest', room + ':01:pilot', room + ':1e2:guest',
      room + ':2147483648:guest', room + ':2:host', room + ':1:pilot:extra', room + ':2:guest\n',
      room + ':2147483647:pilot', room + ':1:guest']) {
      notify(v, 'dawg_studio_view');
    }
    expect(options.onRoom.mock.calls).toEqual([[room]]);
    expect(options.onView.mock.calls).toEqual([[room, 2147483647, true], [room, 1, false]]);
  });

  it('backs off on startup errors and refuses readiness without both subscriptions', async () => {
    db.connect.mockRejectedValueOnce(new Error('private-db-address'));
    db.query.mockResolvedValue({ rowCount: 1 });
    await events.start();
    expect(events.isReady()).toBe(false);
    expect(JSON.stringify(db.warn.mock.calls)).not.toContain('private-db-address');
    await vi.advanceTimersByTimeAsync(1000);
    expect(db.clients).toHaveLength(2);
    expect(events.isReady()).toBe(false);
    expect(options.onResync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1100);
    expect(db.clients).toHaveLength(2);
    db.query.mockResolvedValue({ rowCount: 2 });
    await vi.advanceTimersByTimeAsync(900);
    expect(events.isReady()).toBe(true);
    expect(db.clients).toHaveLength(3);
    expect(options.onResync).toHaveBeenCalledTimes(1);
  });

  it('recovers once after error and end, ignores stale events and detects a lost subscription', async () => {
    await events.start();
    const stale = db.clients[0];
    stale.emit('error', new Error('disconnected'));
    stale.emit('end');
    expect(options.onDisconnect).toHaveBeenCalledTimes(1);
    expect(events.isReady()).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(db.clients).toHaveLength(2);
    expect(options.onResync).toHaveBeenCalledTimes(2);
    notify(room, 'dawg_studio_rooms', stale);
    expect(options.onRoom).not.toHaveBeenCalled();
    db.query.mockRejectedValueOnce(new Error('timeout'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(events.isReady()).toBe(false);
    await events.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(db.clients).toHaveLength(2);
    expect(db.end).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cannot resurrect a connection if shutdown races startup', async () => {
    db.connect.mockImplementationOnce(() => new Promise<void>(() => {}));
    const pending = events.start();
    await events.close();
    db.clients[0].emit('end');
    await pending;
    await events.start();
    expect(events.isReady()).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
    expect(db.clients).toHaveLength(1);
    expect(db.end).toHaveBeenCalledTimes(1);
  });

  it('keeps the session usable after a failed refresh and allows room-only subscribers', async () => {
    events = createStudioRoomEvents({ ...options, onView: undefined });
    db.query.mockResolvedValue({ rowCount: 1 });
    options.onRoom.mockRejectedValueOnce(new Error('private-room-data'));
    await events.start();
    notify(room);
    await vi.advanceTimersByTimeAsync(0);
    notify(room);
    expect(events.isReady()).toBe(true);
    expect(db.query).not.toHaveBeenCalledWith('LISTEN dawg_studio_view');
    expect(options.onRoom).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(db.warn.mock.calls)).not.toContain('private-room-data');
  });
});
