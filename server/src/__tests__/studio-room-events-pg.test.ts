/**
 * Opt in with STUDIO_EVENTS_TEST_SOCKET=/tmp/.../pg pointing to a disposable
 * PostgreSQL Unix socket. Do not use the app's DATABASE_URL or shared tables.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { expect, it, vi } from 'vitest';
import { createStudioRoomEvents } from '../services/studioRoomEvents.js';

const socket = process.env.STUDIO_EVENTS_TEST_SOCKET;
it.runIf(socket?.startsWith('/tmp/'))('publishes committed changes, not private content, rollbacks or cursor writes', async () => {
  const url = new URL('postgresql://postgres@localhost:5432/postgres');
  url.searchParams.set('host', socket!);
  const connectionString = url.toString();
  const writer = new pg.Client({ connectionString });
  const schema = 'room_test_' + randomUUID().replaceAll('-', '');
  const rooms: string[] = [];
  const views: unknown[][] = [];
  const room = randomUUID();
  const events = createStudioRoomEvents({
    connectionString, onRoom: id => rooms.push(id), onResync: () => {},
    onView: (...args) => views.push(args),
  });
  const migration = await readFile(new URL('../../migrations/016_studio_room_events.sql', import.meta.url), 'utf8');
  const [up, down] = migration.split('-- DOWN');
  const flush = async () => {
    // A marker on the same connection follows every preceding transaction.
    const marker = randomUUID();
    await writer.query("SELECT pg_notify('dawg_studio_rooms', $1)", [marker]);
    await vi.waitFor(() => expect(rooms.at(-1)).toBe(marker));
    rooms.pop();
  };
  await writer.connect();
  try {
    await writer.query(`
      CREATE SCHEMA ${schema};
      SET search_path = ${schema}, pg_catalog;
      CREATE TABLE studio_sessions(id uuid PRIMARY KEY, draft jsonb, seq integer DEFAULT 0,
        playback jsonb, free_control boolean, guest_left_at timestamptz, ended_at timestamptz);
      CREATE TABLE studio_messages(session_id uuid, text text);
      CREATE TABLE studio_views(session_id uuid, frame jsonb);
    `);
    await writer.query(up);
    await events.start();
    expect(events.isReady()).toBe(true);
    await writer.query('BEGIN');
    await writer.query('INSERT INTO studio_sessions(id,draft) VALUES($1,$2)', [room, { data: 'private'.repeat(5000) }]);
    await writer.query('UPDATE studio_sessions SET free_control=true');
    expect(rooms).toEqual([]);
    await writer.query('COMMIT');
    await flush();
    expect(rooms.splice(0)).toEqual([room]);

    await writer.query('BEGIN');
    await writer.query('UPDATE studio_sessions SET seq=seq+1');
    await writer.query('ROLLBACK');
    await writer.query("INSERT INTO studio_views VALUES($1,'{}')", [room]);
    await flush();
    expect(rooms).toEqual([]);

    await writer.query("INSERT INTO studio_messages VALUES($1, 'private chat')", [room]);
    await writer.query('UPDATE studio_sessions SET seq=seq+1');
    await writer.query('UPDATE studio_sessions SET playback=$1', [{ n: 1 }]);
    await writer.query('UPDATE studio_sessions SET guest_left_at=now()');
    await writer.query('UPDATE studio_sessions SET ended_at=now()');
    await writer.query('DELETE FROM studio_sessions');
    await writer.query("SELECT pg_notify('dawg_studio_view', $1)", [room + ':17:guest']);
    await flush();
    expect(rooms.splice(0)).toEqual(Array(6).fill(room));
    expect(views).toEqual([[room, 17, false]]);

    await writer.query(down);
    await writer.query('INSERT INTO studio_sessions(id) VALUES($1)', [room]);
    await flush();
    expect(rooms).toEqual([]);
  } finally {
    await events.close();
    try {
      await writer.query(`ROLLBACK; DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally { await writer.end(); }
  }
});
