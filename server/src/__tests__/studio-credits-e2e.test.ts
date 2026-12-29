/** Session attribution must not become membership, even on a private project. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const api = process.env.TEST_API_URL;
const database = process.env.DATABASE_URL;
const local = (url?: string) => !!url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
type User = { id: string; username: string; token: string };
const users: string[] = [];
let owner: User, guest: User, other: User;

async function call(user: User | null, path: string, body?: object, method = body ? 'POST' : 'GET') {
  const response = await fetch(`${api}/api${path}`, {
    method,
    headers: {
      ...(user && { authorization: `Bearer ${user.token}` }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as any };
}
async function register() {
  const username = 'credit_' + randomUUID().slice(0, 8);
  const { data } = await call(null, '/auth/register', {
    username, email: username + '@credits.test', password: randomUUID() + 'Ab1!',
  });
  users.push(data.user.id);
  return { id: data.user.id, token: data.accessToken, username };
}
function music(velocity: number) {
  return {
    instruments: [{ id: 'piano' }],
    patterns: [{ id: 'p1', data: { piano: [{ id: 'n1', velocity }] } }],
    mixer: { tracks: [] }, arrangement: { tracks: [], clips: [] },
    metadata: { bpm: 100, updated_at: 'a' },
  };
}
async function create() {
  const fake = [{ id: other.id, username: 'fake' }];
  const { data: { project } } = await call(owner, '/projects', {
    title: 'Credits ' + randomUUID(), projectData: { ...music(85), collaborators: fake }, collaborators: fake,
  });
  expect(project.collaborators).toEqual([]);
  expect(project.projectData.collaborators).toBeUndefined();
  return project.id as string;
}
async function open(id: string, musician: User) {
  await Promise.all([owner, musician].map(u => call(u, '/studio/sync', { clientId: randomUUID() })));
  const { data: { invite } } = await call(owner, '/studio/invites', { projectId: id, toUserId: musician.id });
  const { data: { session } } = await call(musician, `/studio/invites/${invite.id}/accept`, {});
  return `/studio/sessions/${session.id}`;
}
const detail = async (id: string) => (await call(owner, '/projects/' + id)).data.project;
const write = (u: User, room: string, epoch: number, seq: number, projectData: object) =>
  call(u, room + '/snapshot', { epoch, seq, projectData });
const end = (room: string, epoch: number, seq: number, save: boolean) =>
  call(owner, room + '/end', { epoch, seq, save });

async function contribute(id: string, musician: User, velocity: number) {
  const room = await open(id, musician);
  expect((await call(owner, room + '/handoff', { epoch: 1 })).status).toBe(200);
  expect((await write(musician, room, 2, 0, music(velocity))).status).toBe(200);
  expect((await call(musician, room + '/leave', { epoch: 2 })).status).toBe(200);
  return room;
}

describe.runIf(local(api) && local(database))('DAWG Sessions · verified project credits', () => {
  beforeAll(async () => { [owner, guest, other] = await Promise.all([register(), register(), register()]); });
  afterAll(async () => {
    await getDatabase().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await closeDatabase();
  });

  it('ignores supplied names, attendance, host edits, identical snapshots and personal UI changes', async () => {
    const id = await create();
    const watch = await open(id, guest);
    expect((await end(watch, 1, 0, true)).status).toBe(200);
    expect((await detail(id)).collaborators).toEqual([]);
    const room = await open(id, guest);
    const editedByHost = music(78);
    await write(owner, room, 1, 0, editedByHost);
    await call(owner, room + '/handoff', { epoch: 1 });
    expect((await write(guest, room, 2, 1, editedByHost)).status).toBe(200);
    const visualChange = {
      ...editedByHost, workspace: { selectedTrackId: 'piano' }, active_pattern_id: 'p1',
      metadata: { bpm: 100, created_at: 'today', updated_at: 'now', scale: 'A' },
      patterns: [{ ...editedByHost.patterns[0], automation: { piano: [{ ccData: { events: [] } }] } }],
      collaborators: [{ id: other.id }], guest_contributed: true,
    };
    expect((await write(guest, room, 2, 2, visualChange)).status).toBe(200);
    await call(guest, room + '/handoff', { epoch: 2 });
    expect((await end(room, 3, 3, true)).status).toBe(200);
    expect((await detail(id)).collaborators).toEqual([]);
  });

  it('discards tentative credit if the owner cancels or the guarded save fails', async () => {
    const id = await create();
    const cancelled = await contribute(id, guest, 68);
    expect((await detail(id)).collaborators).toEqual([]);
    expect((await end(cancelled, 3, 1, false)).status).toBe(200);
    expect((await detail(id)).collaborators).toEqual([]);
    const stale = await contribute(id, guest, 72);
    await getDatabase().query('UPDATE projects SET version=version+1 WHERE id=$1', [id]);
    expect((await end(stale, 3, 1, true)).status).toBe(409);
    expect((await detail(id)).collaborators).toEqual([]);
    expect((await end(stale, 3, 1, false)).status).toBe(200);
  });

  it('retains each contributor once, never grants access and returns current names on every Media surface', async () => {
    const id = await create();
    for (const [musician, velocity] of [[guest, 90], [guest, 95], [other, 98]] as const) {
      const room = await contribute(id, musician, velocity);
      expect((await end(room, 3, 1, true)).status).toBe(200);
      expect((await call(musician, '/projects/' + id)).status).not.toBe(200);
      expect((await call(musician, '/projects/' + id, { title: 'Changed' }, 'PUT')).status).toBe(403);
    }
    const db = getDatabase();
    await db.query("UPDATE users SET display_name='Piano', avatar_url='/piano.png' WHERE id=$1", [guest.id]);
    const expected = [
      { id: guest.id, username: guest.username, displayName: 'Piano', avatarUrl: '/piano.png' },
      { id: other.id, username: other.username, displayName: other.username, avatarUrl: null },
    ];
    expect((await detail(id)).collaborators).toEqual(expected);
    const card = async (u: User | null, path: string) =>
      (await call(u, path)).data.projects.find((p: { id: string }) => p.id === id);
    expect((await card(owner, '/studio/projects')).collaborators).toEqual(expected);
    expect((await card(owner, '/projects?userId=' + owner.id)).collaborators).toEqual(expected);
    const list = '/interactions/collabs';
    expect((await call(null, list)).status).toBe(401);
    expect((await call(guest, list)).data.projects).toEqual([]);
    const publication = await call(owner, '/projects/' + id, { isPublic: true, collaborators: [] }, 'PUT');
    expect(publication.data.project.collaborators).toEqual(expected);
    for (const user of [owner, guest, other]) {
      const response = await call(user, list);
      expect(response.data.pagination.total).toBe(1);
      expect(response.data.projects[0]).toMatchObject({ id, collaborators: expected });
    }
    await call(guest, `/interactions/users/${owner.id}/follow`, {});
    await call(guest, `/interactions/projects/${id}/like`, {});
    await call(guest, `/interactions/projects/${id}/comments`, { content: 'Great session!' });
    await call(guest, `/interactions/projects/${id}/share`, { platform: null });
    const { data: { playlist } } = await call(guest, '/playlists', { name: 'Duets' });
    await call(guest, `/playlists/${playlist.id}/projects/${id}`, {}, 'PUT');
    for (const isNew of [true, false]) {
      const { data } = await call(guest, `/interactions/projects/${id}/remix`, { credits: 'Unverified name' });
      expect(data).toMatchObject({
        isNew, originalProject: { collaborators: expected }, remixProject: { collaborators: [] },
      });
    }
    for (const path of [
      '/feed', '/feed?filter=following', '/feed/trending?limit=50', '/feed?sort=popular', '/feed?sort=trending',
      '/interactions/liked', '/interactions/shared', '/interactions/commented',
      '/interactions/remixes', '/interactions/playlisted',
    ]) {
      expect((await card(guest, path)).collaborators).toEqual(expected);
    }
    expect((await card(null, '/feed')).collaborators).toEqual(expected);
    expect((await call(owner, '/projects/' + id, { isPublic: false }, 'PUT')).status).toBe(200);
    expect((await call(guest, list)).data.projects).toEqual([]);
    expect((await detail(id)).collaborators).toEqual(expected);
  });
});
