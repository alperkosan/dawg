/** Requires a disposable local API and its matching PostgreSQL database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';
import { listStudioMessages, type StudioMessage } from '../services/studioMessages.js';

const api = process.env.TEST_API_URL;
const local = (url?: string) => !!url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
type Member = { id: string; token: string };
const users: string[] = [];
let host: Member, guest: Member, other: Member;
let roomId: string, room: string, path: string;

async function call(user: Member | null, route: string, body?: object) {
  const response = await fetch(`${api}/api${route}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(user && { authorization: `Bearer ${user.token}` }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, cache: response.headers.get('cache-control'), data: await response.json() as any };
}
async function register() {
  const username = 'chat_' + randomUUID().slice(0, 8);
  const { data } = await call(null, '/auth/register', {
    username, email: username + '@studio.test', password: randomUUID() + 'Ab1!',
  });
  users.push(data.user.id);
  return { id: data.user.id, token: data.accessToken };
}
const send = (user: Member, text: string, clientId: string = randomUUID()) => call(user, path, { clientId, text });
const close = (save = false, epoch = 1) => call(host, room + '/end', { epoch, seq: 0, save });
const stored = async () => (await getDatabase().query('SELECT 1 FROM studio_messages WHERE session_id=$1', [roomId])).rowCount;

describe.runIf(local(api) && local(process.env.DATABASE_URL))('DAWG Sessions · private messages', () => {
  beforeAll(async () => { other = await register(); });
  beforeEach(async () => {
    [host, guest] = await Promise.all([register(), register()]);
    await Promise.all([host, guest].map(u => call(u, '/studio/sync', { clientId: randomUUID() })));
    const { data: { project } } = await call(host, '/projects', {
      title: 'Duet', projectData: { instruments: [{ id: 'bass' }], patterns: [{ id: 'verse' }] },
    });
    const { data: { invite } } = await call(host, '/studio/invites', { projectId: project.id, toUserId: guest.id });
    const { data: { session } } = await call(guest, `/studio/invites/${invite.id}/accept`, {});
    roomId = session.id;
    room = '/studio/sessions/' + roomId;
    path = room + '/messages';
  });
  afterAll(async () => {
    await getDatabase().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await closeDatabase();
  });

  it('allows the spectator and the pilot, serializes retries and never touches musical state', async () => {
    const empty = await call(guest, path);
    expect(empty.data).toEqual({ messages: [] });
    expect(empty.cache).toContain('no-store');
    const clientId = randomUUID();
    const replies = await Promise.all([send(guest, '  Selam 🎧  ', clientId), send(guest, 'Selam 🎧', clientId)]);
    const first: StudioMessage = replies[0].data.message;
    expect(first).toEqual({ id: 1, userId: guest.id, clientId, text: 'Selam 🎧', createdAt: expect.any(String) });
    expect(new Date(first.createdAt).toISOString()).toBe(first.createdAt);
    expect(replies[1].data.message).toEqual(first);
    expect((await send(guest, 'Edited', clientId)).status).toBe(409);
    const second = (await send(host, 'Merhaba', clientId)).data.message;
    expect(second).toMatchObject({ id: 2, userId: host.id, text: 'Merhaba' });
    expect((await call(guest, path)).data.messages).toEqual([first, second]);
    expect((await call(host, path + '?afterId=1')).data.messages).toEqual([second]);
    expect(await listStudioMessages(host.id, roomId, 2)).toEqual({ messages: [] });
    expect((await call(guest, room)).data.session).toMatchObject({ pilotId: host.id, epoch: 1, seq: 0 });
    expect((await close(true)).status).toBe(200);
    expect(await stored()).toBe(0);
  });

  it('rejects outsiders, invalid content, forged authors and departed guests', async () => {
    expect((await call(null, path)).status).toBe(401);
    expect((await call(other, path)).status).toBe(404);
    expect((await send(other, 'hello')).status).toBe(404);
    await expect(listStudioMessages(other.id, roomId)).rejects.toMatchObject({ statusCode: 404 });
    expect((await call(host, '/studio/sessions/' + randomUUID() + '/messages')).status).toBe(404);
    expect((await call(host, path + '?afterId=-1')).status).toBe(400);
    for (const body of [
      { text: '   ' }, { text: 'a\0b' }, { text: 'a'.repeat(1001) },
      { text: 'test', userId: host.id }, { text: 'test', clientId: 'bad' },
    ]) {
      expect((await call(guest, path, { clientId: randomUUID(), ...body })).status).toBe(400);
    }
    expect((await send(guest, 'a'.repeat(1000))).status).toBe(200);
    expect((await call(guest, room + '/leave', { epoch: 1 })).status).toBe(200);
    expect((await call(guest, path)).status).toBe(404);
    expect((await send(guest, 'late')).status).toBe(404);
    await expect(listStudioMessages(guest.id, roomId)).rejects.toMatchObject({ statusCode: 404 });
    expect((await close(false, 2)).status).toBe(200);
    expect(await stored()).toBe(0);
  });

  it('orders the newest 100, enforces a per-author quota and permits retries at the limit', async () => {
    const db = getDatabase();
    await db.query(
      `INSERT INTO studio_messages (session_id,id,user_id,client_id,text,created_at)
       SELECT $1,n,$2,gen_random_uuid(),n::text,CASE WHEN n<=75 THEN now()-interval '2 minutes' ELSE now() END
       FROM generate_series(1,105) n`, [roomId, guest.id]);
    const messages: StudioMessage[] = (await call(host, path)).data.messages;
    expect(messages.map(m => m.id)).toEqual(Array.from({ length: 100 }, (_, i) => i+6));
    expect((await listStudioMessages(guest.id, roomId, 103)).messages).toEqual(messages.slice(-2));
    expect((await send(guest, 'more')).status).toBe(429);
    expect((await send(guest, '105', messages[99].clientId)).data.message).toEqual(messages[99]);
    expect((await send(host, 'reply')).data.message.id).toBe(106);
    expect((await close()).status).toBe(200);
  });

  it('does not retain a message racing a room closure', async () => {
    const [write, ended] = await Promise.all([send(guest, 'last'), close()]);
    expect([200, 404]).toContain(write.status);
    expect(ended.status).toBe(200);
    expect(await stored()).toBe(0);
    for (const user of [host, guest]) {
      expect((await call(user, path)).status).toBe(404);
      expect((await send(user, 'late')).status).toBe(404);
    }
  });
});
