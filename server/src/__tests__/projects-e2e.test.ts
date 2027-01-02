/** What a member does with their projects: change, delete, take back, share by link. Disposable local test API only. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const api = process.env.TEST_API_URL;
const local = (url?: string) => !!url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
const MISSING = '00000000-0000-4000-8000-000000000000';

async function call(token: string | null, method: string, path: string, body?: object) {
  const response = await fetch(`${api}/api${path}`, {
    method,
    headers: { ...(token && { authorization: 'Bearer ' + token }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json().catch(() => ({}))) as any };
}
async function register() {
  const username = 'vault_' + randomUUID().slice(0, 8);
  const { data } = await call(null, 'POST', '/auth/register', { username, email: username + '@studio.test', password: randomUUID() + 'Ab1!' });
  return { token: data.accessToken as string, id: data.user.id as string };
}

describe.runIf(local(api) && local(process.env.DATABASE_URL))('projects of a member', () => {
  let owner: Awaited<ReturnType<typeof register>>, stranger: typeof owner;
  const create = async (title: string, more = {}) =>
    (await call(owner.token, 'POST', '/projects', { title, projectData: { note: title }, ...more })).data.project;
  const list = async (query = '') => (await call(owner.token, 'GET', `/projects?userId=${owner.id}&limit=1000${query}`)).data;
  const ids = (answer: any) => answer.projects.map((p: any) => p.id);

  beforeAll(async () => { [owner, stranger] = [await register(), await register()]; });
  afterAll(async () => {
    await getDatabase().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[owner.id, stranger.id]]);
    await closeDatabase();
  });

  it('go to the trash many at once, and the answer names those that could not', async () => {
    const mine = await Promise.all(['a', 'b', 'c'].map((title) => create(title)));
    const kept = await create('kept');
    const foreign = (await call(stranger.token, 'POST', '/projects', { title: 'x', projectData: {} })).data.project.id;
    const asked = [...mine.map((p) => p.id), mine[0].id, foreign, MISSING];
    const { status, data } = await call(owner.token, 'POST', '/projects/trash', { ids: asked });
    expect(status).toBe(200);
    expect(data.done.sort()).toEqual(mine.map((p) => p.id).sort());
    expect(data.failed).toEqual([{ id: foreign, code: 'NOT_FOUND' }, { id: MISSING, code: 'NOT_FOUND' }]);
    const left = ids(await list());
    expect(left).toContain(kept.id);
    for (const { id } of mine) expect(left).not.toContain(id);
    expect((await call(stranger.token, 'GET', `/projects/${foreign}`)).status).toBe(200);
  });

  it('that are in a session stay, and do not stop the others', async () => {
    const [free, busy] = [await create('free'), await create('busy')];
    const session = randomUUID();
    const db = getDatabase();
    await db.query('ALTER TABLE projects DISABLE TRIGGER ALL');
    await db.query('UPDATE projects SET studio_session_id = $2 WHERE id = $1', [busy.id, session]);
    await db.query('ALTER TABLE projects ENABLE TRIGGER ALL');
    const { data } = await call(owner.token, 'POST', '/projects/trash', { ids: [free.id, busy.id] });
    expect(data).toEqual({ done: [free.id], failed: [{ id: busy.id, code: 'SESSION_ACTIVE' }] });
    expect((await call(owner.token, 'DELETE', `/projects/${busy.id}`)).data.error.code).toBe('SESSION_ACTIVE');
    await db.query('UPDATE projects SET studio_session_id = NULL WHERE id = $1', [busy.id]);
  });

  it('come back from the trash as they were, and only their owner sees the trash', async () => {
    const song = await create('song', { isPublic: true });
    expect((await call(owner.token, 'DELETE', `/projects/${song.id}`)).status).toBe(200);
    expect((await call(null, 'GET', `/projects/${song.id}`)).status).toBe(404);
    expect((await call(owner.token, 'DELETE', `/projects/${song.id}`)).status).toBe(404);
    const trash = await list('&deleted=true');
    expect(trash.projects.find((p: any) => p.id === song.id).deletedAt).toBeTruthy();
    const others = await call(stranger.token, 'GET', `/projects?deleted=true&userId=${owner.id}`);
    expect(others.data.projects).toEqual([]);
    expect((await call(null, 'GET', '/projects?deleted=true')).status).toBe(401);
    expect((await call(stranger.token, 'POST', '/projects/restore', { ids: [song.id] })).data.done).toEqual([]);
    expect((await call(owner.token, 'POST', '/projects/restore', { ids: [song.id] })).data).toEqual({ done: [song.id], failed: [] });
    const back = (await call(null, 'GET', `/projects/${song.id}`)).data.project;
    expect(back).toMatchObject({ title: 'song', isPublic: true, projectData: { note: 'song' } });
  });

  it('are gone for good only out of the trash', async () => {
    const { id } = await create('gone');
    expect((await call(owner.token, 'POST', '/projects/purge', { ids: [id] })).data.done).toEqual([]);
    await call(owner.token, 'POST', '/projects/trash', { ids: [id] });
    expect((await call(stranger.token, 'POST', '/projects/purge', { ids: [id] })).data.done).toEqual([]);
    expect((await call(owner.token, 'POST', '/projects/purge', { ids: [id] })).data).toEqual({ done: [id], failed: [] });
    expect((await getDatabase().query('SELECT 1 FROM projects WHERE id = $1', [id])).rowCount).toBe(0);
    expect((await call(owner.token, 'POST', '/projects/restore', { ids: [id] })).data.failed).toEqual([{ id, code: 'NOT_FOUND' }]);
  });

  it('bulk requests need a member and proper ids', async () => {
    for (const path of ['trash', 'restore', 'purge']) {
      expect((await call(null, 'POST', `/projects/${path}`, { ids: [MISSING] })).status).toBe(401);
      for (const ids of [[], ['x'], undefined]) expect((await call(owner.token, 'POST', `/projects/${path}`, { ids })).status).toBe(400);
    }
  });

  it('can have a description and a key taken away, and refuse a key the column cannot hold', async () => {
    const { id } = await create('words', { description: 'old', keySignature: 'Am' });
    const change = (body: object) => call(owner.token, 'PUT', `/projects/${id}`, body);
    expect((await change({ description: null, keySignature: null })).data.project).toMatchObject({ description: null, keySignature: null });
    expect((await change({ keySignature: 'C# Phrygian dominant' })).status).toBe(400);
    expect((await change({ title: '   ' })).status).toBe(400);
    expect((await change({ title: '  new  ' })).data.project.title).toBe('new');
  });

  it('do not send their contents back with every change', async () => {
    const { id, version } = await create('big');
    const renamed = (await call(owner.token, 'PUT', `/projects/${id}`, { title: 'bigger' })).data.project;
    expect(renamed.projectData).toBeUndefined();
    expect(renamed.version).toBe(version); // an open studio can still save
  });

  it('tell the owner how large they are and how large they may be, older ones too', async () => {
    const data = { note: 'ğ'.repeat(1000) };
    const made = await create('measured', { projectData: data });
    const size = async () => {
      const answer = await list();
      expect(answer.maxDataBytes).toBe(64 * 1024 * 1024);
      return answer.projects.find((p: any) => p.id === made.id).dataBytes;
    };
    expect(await size()).toBe(Buffer.byteLength(JSON.stringify(data)));
    await getDatabase().query('UPDATE projects SET data_bytes = NULL WHERE id = $1', [made.id]);
    const before = (await call(owner.token, 'GET', `/projects/${made.id}`)).data.project.updatedAt;
    expect(Math.abs((await size()) - Buffer.byteLength(JSON.stringify(data)))).toBeLessThan(10);
    expect((await call(owner.token, 'GET', `/projects/${made.id}`)).data.project.updatedAt).toBe(before);
    const others = await call(stranger.token, 'GET', `/projects?userId=${owner.id}`);
    expect(others.data.maxDataBytes).toBeUndefined();
  });

  it('open for everybody with the link when unlisted, but stay out of every list', async () => {
    const { id, isUnlisted } = await create('by link', { isUnlisted: true });
    expect(isUnlisted).toBe(true);
    const opened = await call(null, 'GET', `/projects/${id}`);
    expect(opened.status).toBe(200);
    expect(opened.data.project).toMatchObject({ canEdit: false });
    expect(opened.data.project.shareToken).toBeUndefined();
    expect((await call(stranger.token, 'PUT', `/projects/${id}`, { title: 'mine' })).status).toBe(403);
    expect((await call(stranger.token, 'DELETE', `/projects/${id}`)).status).toBe(403);
    expect(ids((await call(stranger.token, 'GET', `/projects?userId=${owner.id}&limit=1000`)).data)).not.toContain(id);
    expect((await call(null, 'GET', '/feed?limit=50')).data.projects.map((p: any) => p.id)).not.toContain(id);
    await call(owner.token, 'PUT', `/projects/${id}`, { isUnlisted: false });
    expect((await call(null, 'GET', `/projects/${id}`)).status).toBe(403);
  });
});
