import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { logger } from '../utils/logger.js';

const channel = 'dawg_studio_rooms';
const viewChannel = 'dawg_studio_view';
const roomId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

type RoomEventsOptions = {
  /** A direct, session-persistent PostgreSQL connection, not a transaction pool. */
  connectionString: string;
  /** Confirm that the application writer can reach this exact listener. */
  probe?: (payload: string) => Promise<unknown>;
  onRoom: (id: string) => void;
  onResync: () => void;
  onDisconnect?: () => void;
  onView?: (room: string, epoch: number, pilot: boolean) => void;
};

// The HTTP process is stateless. One dedicated LISTEN connection per gateway
// wakes only its own rooms. Notifications are hints, not proof of membership.
export function createStudioRoomEvents({ connectionString, onRoom, onResync, onView, onDisconnect, probe }: RoomEventsOptions) {
  const channels = onView ? [channel, viewChannel] : [channel];
  let current: pg.Client | undefined;
  let retry: NodeJS.Timeout | undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  let attempts = 0;
  let ready = false;
  let closed = false;

  function scheduleRetry() {
    if (closed || retry) return;
    // Never include the connection string, server error or event payload in logs.
    logger.warn('Studio room listener unavailable. Retrying in the background.');
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempts++, 5));
    retry = setTimeout(() => {
      retry = undefined;
      void start();
    }, delay * (0.8 + Math.random() * 0.2));
    retry.unref();
  }

  async function dispatch(callback: () => void) {
    try { await callback(); }
    catch { logger.warn('Studio room refresh failed.'); }
  }

  async function disconnect() {
    const client = current;
    current = undefined;
    ready = false;
    clearInterval(heartbeat);
    await client?.end().catch(() => {});
  }

  async function start(): Promise<void> {
    if (closed || current || retry) return;
    let client: pg.Client;
    try {
      client = new pg.Client({
        connectionString,
        application_name: 'dawg-studio-room-events',
        connectionTimeoutMillis: 5000,
        query_timeout: 7000,
        keepAlive: true,
      });
    } catch {
      scheduleRetry();
      return;
    }
    current = client;
    const lost = () => {
      if (current !== client) return;
      const wasReady = ready;
      void disconnect();
      if (wasReady && onDisconnect) void dispatch(onDisconnect);
      scheduleRetry();
    };
    client.on('error', lost);
    client.on('end', lost);
    client.on('notification', ({ channel: source, payload }) => {
      if (current !== client || !ready || !payload) return;
      if (source === channel && roomId.test(payload)) void dispatch(() => onRoom(payload));
      if (source !== viewChannel || !onView || payload.length > 53) return;
      const parts = payload.split(':');
      const [room, epoch, role] = parts;
      if (parts.length !== 3 || !roomId.test(room) || !/^[1-9][0-9]{0,9}$/.test(epoch) ||
          Number(epoch) > 2147483647 || (role !== 'pilot' && role !== 'guest')) return;
      void dispatch(() => onView(room, Number(epoch), role === 'pilot'));
    });
    // A socket can stay open while the database session behind it changes.
    // Detect both a silent connection loss and a forgotten LISTEN registration.
    const check = async () => {
      const result = await client.query(
        'SELECT 1 FROM pg_listening_channels() AS c(name) WHERE name=ANY($1::text[])', [channels]);
      if (result.rowCount !== channels.length) throw new Error('Studio subscription lost');
    };

    try {
      // pg may emit only "end" when closed during the connection handshake.
      // Let a concurrent shutdown settle start() even in that case.
      const ended = new Promise<void>(resolve => client.once('end', resolve));
      await Promise.race([client.connect(), ended]);
      if (current !== client) return;
      for (const name of channels) {
        await client.query('LISTEN ' + name);
        if (current !== client) return;
      }
      await check();
      if (current !== client) return;
      // A transaction pool may report both LISTENs on one backend, then
      // release that backend. A stale integration URL can point elsewhere.
      // Require a real round trip from the primary before admitting peers.
      if (probe) {
        const token = 'probe:' + randomUUID();
        let confirm!: () => void;
        const received = new Promise<void>(resolve => { confirm = resolve; });
        const verify = (msg: pg.Notification) => {
          if (msg.channel === channel && msg.payload === token) confirm();
        };
        client.on('notification', verify);
        let timeout: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            Promise.all([probe(token), received]),
            new Promise<never>((_, reject) => {
              timeout = setTimeout(() => reject(new Error('Studio notification probe timed out')), 2500);
            }),
          ]);
        } finally {
          clearTimeout(timeout);
          client.off('notification', verify);
        }
        if (current !== client) return;
      }
      attempts = 0;
      ready = true;
      heartbeat = setInterval(() => { void check().catch(lost); }, 30_000);
      heartbeat.unref();
      // LISTEN is not a durable log. Snapshot each active room after subscription
      // so no commit before startup or during a reconnect can leave it stale.
      void dispatch(onResync);
    } catch { lost(); }
  }

  return {
    start,
    isReady: () => ready,
    async close() {
      closed = true;
      clearTimeout(retry);
      await disconnect();
    },
  };
}
