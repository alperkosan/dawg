/** Disposable local test API only. Exercise the same POST used by full and partial saves. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const api = process.env.TEST_API_URL;
const local = (url?: string) => !!url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
type User = { id: string; token: string };
const users: User[] = [];
let owner: User, guest: User;
async function call(user: User | null, path: string, body?: object) {
  const response = await fetch(`${api}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { ...(user && { authorization: 'Bearer ' + user.token }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as any };
}
async function register() {
  const username = 'delta_' + randomUUID().slice(0, 8);
  const { data } = await call(null, '/auth/register', {
    username, email: username + '@studio.test', password: randomUUID() + 'Ab1!',
  });
  const auth = { id: data.user.id, token: data.accessToken };
  users.push(auth);
  return auth;
}

describe.runIf(local(api) && local(process.env.DATABASE_URL))('studio draft protocol', () => {
  beforeAll(async () => { [owner, guest] = await Promise.all([register(), register()]); });
  afterAll(async () => {
    await getDatabase().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users.map(u => u.id)]);
    await closeDatabase();
  });

  it('checks assets, grants credits and serializes racing writes against the exact control revision', async () => {
    const { rows: [privateAsset] } = await getDatabase().query(
      `INSERT INTO user_assets(user_id, filename, original_filename, file_size, mime_type, storage_key, storage_url)
       VALUES ($1, 'other.wav', 'other.wav', 4, 'audio/wav', gen_random_uuid()::text, 'local') RETURNING id`, [owner.id]);
    const projectData = {
      patterns: [{ id: 'verse', data: { kit: [{ id: 'n1' }] } }], instruments: [{ id: 'kit' }],
      metadata: { bpm: 110 }, arrangement: { tracks: [], clips: [] }, mixer: { tracks: [] },
      workspace: { panel: 'mixer' }, active_pattern_id: 'verse',
    };
    const { data: { project } } = await call(owner, '/projects', { title: 'Delta', projectData });
    await Promise.all([owner, guest].map(u => call(u, '/studio/sync', { clientId: randomUUID() })));
    const { data: { invite } } = await call(owner, '/studio/invites', { projectId: project.id, toUserId: guest.id });
    const { data: { session } } = await call(guest, '/studio/invites/' + invite.id + '/accept', {});
    const room = '/studio/sessions/' + session.id;
    expect((await call(owner, room)).data.snapshotDelta).toBe(1);
    expect((await call(owner, room + '/snapshot', { epoch: 1, seq: 0, projectData })).status).toBe(200);
    expect((await call(owner, room + '/handoff', { epoch: 1, seq: 1 })).status).toBe(200);
    const write = (u: User, changes: object[], fields = {}) => call(u, room + '/snapshot', { epoch: 2, seq: 1, changes, ...fields });
    const add = [{ op: 'splice', path: ['patterns', 0, 'data', 'kit'], start: 0, deleteCount: 0, items: [{ id: 'n0' }] }];
    expect((await write(owner, add)).data.error.code).toBe('NOT_PILOT');
    expect((await write(guest, add, { epoch: 1 })).data.error.code).toBe('STALE_EPOCH');
    expect((await write(guest, add, { projectData })).status).toBe(400);
    for (const change of [{ assetId: privateAsset.id }, { url: 'https://example.invalid/other.wav' }]) {
      expect((await write(guest, [{ op: 'set', path: ['instruments', 0], value: change }])).data.error.code).toBe('SESSION_ASSET');
    }
    expect((await write(guest, [{ op: 'set', path: ['metadata', 'bpm'], value: -2 }])).status).toBe(400);
    expect((await call(owner, room)).data.projectData).toEqual(projectData);
    const acks = await Promise.all([write(guest, add), write(guest, add)]);
    expect(acks.map(r => r.status).sort()).toEqual([200, 409]);
    expect(acks.find(r => r.status === 409)?.data.error.code).toBe('STALE_SNAPSHOT');
    const next = (await call(owner, room + '?fromSeq=1&fromEpoch=2')).data;
    expect(next.changes).toEqual(add);
    expect(next.projectData).toBeUndefined();
    expect(next.session.seq).toBe(2);
    const loaded = (await call(owner, room)).data;
    expect(loaded.session.seq).toBe(2);
    expect(loaded.projectData).toEqual({ ...projectData, patterns: [{ id: 'verse', data: { kit: [{ id: 'n0' }, { id: 'n1' }] } }] });
    for (const query of ['?fromSeq=0&fromEpoch=2', '?fromSeq=1&fromEpoch=1', '?fromSeq=1', '?fromSeq=2&fromEpoch=2']) {
      const fallback = (await call(owner, room + query)).data;
      expect(fallback.projectData).toEqual(loaded.projectData);
      expect(fallback.changes).toBeUndefined();
    }
    expect((await call(guest, room + '/handoff', { epoch: 2, seq: 2 })).status).toBe(200);
    expect((await call(guest, room + '?fromSeq=1&fromEpoch=3')).data.projectData).toEqual(loaded.projectData);
    expect((await call(owner, room + '/end', { epoch: 3, seq: 2, save: true })).status).toBe(200);
    const saved = (await call(owner, '/projects/' + project.id)).data.project;
    expect(saved.projectData).toEqual(loaded.projectData);
    expect(saved.collaborators.map((u: User) => u.id)).toEqual([guest.id]);
    expect((await call(guest, room + '?fromSeq=1&fromEpoch=2')).status).toBe(404);
  });

  it('forgets the last change after a full save or closure and never returns it to a non-member', async () => {
    const projectData = {
      patterns: [{ id: 'verse' }], instruments: [{ id: 'kit' }], metadata: { bpm: 80 },
      arrangement: { tracks: [], clips: [] }, mixer: { tracks: [] },
    };
    const { data: { project } } = await call(owner, '/projects', { title: 'Clear delta', projectData });
    await Promise.all([owner, guest].map(u => call(u, '/studio/sync', { clientId: randomUUID() })));
    const { data: { invite } } = await call(owner, '/studio/invites', { projectId: project.id, toUserId: guest.id });
    const { data: { session } } = await call(guest, '/studio/invites/' + invite.id + '/accept', {});
    const room = '/studio/sessions/' + session.id;
    const changes = [{ op: 'set', path: ['metadata', 'bpm'], value: 125 }];
    const write = (seq: number, values: object) => call(owner, room + '/snapshot', { epoch: 1, seq, ...values });
    expect((await write(0, { changes })).status).toBe(200);
    expect((await call(guest, room + '?fromSeq=&fromEpoch=1')).data.projectData.metadata.bpm).toBe(125);
    expect((await call(guest, room + '?fromSeq=0&fromEpoch=1')).data.changes).toEqual(changes);
    expect((await call(await register(), room + '?fromSeq=0&fromEpoch=1')).status).toBe(404);
    expect((await write(1, { projectData })).status).toBe(200);
    expect((await call(guest, room + '?fromSeq=1&fromEpoch=1')).data.projectData).toEqual(projectData);
    expect((await write(2, { changes })).status).toBe(200);
    expect((await call(guest, room + '?fromSeq=2&fromEpoch=1')).data.changes).toEqual(changes);
    expect((await call(owner, room + '/end', { epoch: 1, seq: 3, save: false })).status).toBe(200);
    const { rows } = await getDatabase().query('SELECT last_delta FROM studio_sessions WHERE id=$1', [session.id]);
    expect(rows[0].last_delta).toBeNull();
  });
});
