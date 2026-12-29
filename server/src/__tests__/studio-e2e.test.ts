/** Run only against the local test API and matching disposable PostgreSQL instance. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getDatabase, closeDatabase } from '../services/database.js';
import { assetsService } from '../services/assets.js';

const base = process.env.TEST_API_URL;
const database = process.env.DATABASE_URL;
const isolated = !!base && !!database && ['localhost', '127.0.0.1'].includes(new URL(base).hostname)
  && ['localhost', '127.0.0.1'].includes(new URL(database).hostname);
type Member = { id: string; token: string; clientId: string };
const users: string[] = [];
let a: Member, b: Member, c: Member;

async function call(member: Member | null, path: string, body?: object, method = body ? 'POST' : 'GET') {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      ...(member && { authorization: `Bearer ${member.token}` }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as any };
}

async function register() {
  const username = 'session_' + randomUUID().slice(0, 8);
  const { data } = await call(null, '/auth/register', {
    username, email: username + '@studio.test', password: randomUUID() + 'Ab1!',
  });
  users.push(data.user.id);
  return { id: data.user.id, token: data.accessToken, clientId: randomUUID() };
}

const song = {
  instruments: [{ id: 'kit' }], patterns: [{ id: 'verse' }], active_pattern_id: 'verse',
  arrangement: { tracks: [], clips: [] }, mixer: { tracks: [] },
  workspace: { layout: 'owner' }, metadata: { bpm: 108 },
};
const project = async (data: object = {}) => (await call(a, '/projects', {
  title: 'Duet', projectData: song, ...data,
})).data.project.id as string;
const sync = (member: Member, fields = {}) => call(member, '/studio/sync', { clientId: member.clientId, ...fields });
const invite = (projectId: string, recipient = b) => call(a, '/studio/invites', { projectId, toUserId: recipient.id });
const accept = (id: string, member = b) => call(member, `/studio/invites/${id}/accept`, {});
async function open(projectId: string) {
  await Promise.all([sync(a), sync(b)]);
  const { status, data } = await invite(projectId);
  expect(status, data.error?.code).toBe(200);
  const { data: { session } } = await accept(data.invite.id);
  return `/studio/sessions/${session.id}`;
}

describe.runIf(isolated)('DAWG Sessions · private studio', () => {
  beforeAll(async () => { [b, c] = await Promise.all([register(), register()]); });
  // Each case has its own sender, including its real per-minute invite quota.
  beforeEach(async () => {
    a = await register();
    await Promise.all([sync(a), sync(b)]);
  });
  afterAll(async () => {
    await getDatabase().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await closeDatabase();
  });

  it('leaves fresh heartbeats untouched and renews the same tab after its write interval', async () => {
    const db = getDatabase();
    const read = async () => (await db.query(
      'SELECT seen_at, xmax::text AS lock FROM studio_presence WHERE user_id=$1 AND client_id=$2',
      [a.id, a.clientId])).rows[0];
    const before = await read();
    expect((await sync(a)).status).toBe(200);
    expect(await read()).toEqual(before);
    await db.query("UPDATE studio_presence SET seen_at=now()-interval '12 seconds' WHERE user_id=$1 AND client_id=$2",
      [a.id, a.clientId]);
    const old = await read();
    expect((await sync(a)).status).toBe(200);
    expect((await read()).seen_at.getTime()).toBeGreaterThan(old.seen_at.getTime());
  });

  it('requires authentication, a private owned project and online recipient', async () => {
    const id = await project();
    const published = await project({ isPublic: true });
    expect((await call(null, '/studio/sync', {})).status).toBe(401);
    await sync(a);
    expect((await invite(id, c)).data.error.code).toBe('USER_OFFLINE');
    await sync(b);
    const { people } = (await sync(a, { visibleUserIds: [b.id, c.id] })).data;
    expect(people).toContainEqual(expect.objectContaining({ id: b.id, online: true }));
    expect(people).toContainEqual(expect.objectContaining({ id: c.id, online: false }));
    expect((await invite(published)).status).toBe(404);
    expect((await invite(id, a)).status).toBe(400);
    expect((await call(b, '/studio/invites', { projectId: id, toUserId: a.id })).status).toBe(404);
    const ids = (await call(a, '/studio/projects')).data.projects.map((p: { id: string }) => p.id);
    expect(ids).toContain(id);
    expect(ids).not.toContain(published);
  });

  it('deduplicates invites and removes the actionable notification after decline, cancellation and expiry', async () => {
    const id = await project();
    const [{ data: first }, { data: second }] = await Promise.all([invite(id), invite(id)]);
    expect(first.invite.id).toBe(second.invite.id);
    const pending = async () => (await getDatabase().query(
      "SELECT 1 FROM notifications WHERE type='studio_invite' AND user_id=$1", [b.id])).rowCount;
    expect(await pending()).toBe(1);
    const path = `/studio/invites/${first.invite.id}`;
    expect((await accept(first.invite.id, c)).status).toBe(404);
    expect((await call(b, path + '/cancel', {})).status).toBe(404);
    expect((await call(b, path + '/decline', {})).status).toBe(200);
    expect((await accept(first.invite.id)).status).toBe(409);
    expect(await pending()).toBe(0);
    const next = (await invite(id)).data.invite;
    expect((await call(a, `/studio/invites/${next.id}/cancel`, {})).status).toBe(200);
    const expired = (await invite(id)).data.invite;
    await getDatabase().query("UPDATE collaboration_requests SET expires_at=now()-interval '1 second' WHERE id=$1", [expired.id]);
    expect((await accept(expired.id)).status).toBe(409);
    expect((await sync(b)).data.incoming).toEqual([]);
    expect(await pending()).toBe(0);
  });

  it('admits two tabs to one room, protects the original, applies exactly one racing snapshot and one owner save', async () => {
    const id = await project();
    const { data: { invite: invitation } } = await invite(id);
    const attempts = await Promise.all([accept(invitation.id), accept(invitation.id)]);
    const { session } = attempts[0].data;
    expect(attempts[1].data.session.id).toBe(session.id);
    expect(session.pilotId).toBe(a.id);
    const room = `/studio/sessions/${session.id}`;
    const direct = `/projects/${id}`;
    expect((await call(c, room)).status).toBe(404);
    expect((await call(c, room + '/ticket', {})).status).toBe(403);
    expect((await call(b, direct)).status).not.toBe(200);
    expect((await call(a, direct, { isPublic: true }, 'PUT')).status).toBe(409);
    expect((await call(a, direct, undefined, 'DELETE')).status).toBe(409);
    expect((await call(a, direct, { projectData: song }, 'PUT')).status).toBe(409);
    expect((await call(b, room + '/request', { epoch: 1 })).data.session.requestedBy).toBe(b.id);
    expect((await call(b, room + '/handoff', { epoch: 1 })).status).toBe(403);
    expect((await call(a, room + '/handoff', { epoch: 1 })).data.session.pilotId).toBe(b.id);
    const write = (u: Member, epoch: number, bpm: number) => call(u, room + '/snapshot', {
      epoch, seq: 0, projectData: { ...song, metadata: { bpm }, workspace: { layout: 'guest' } },
    });
    expect((await write(a, 1, 96)).status).toBe(409);
    expect((await write(a, 2, 96)).status).toBe(403);
    const writes = await Promise.all([write(b, 2, 110.5), write(b, 2, 105.5)]);
    expect(writes.map(r => r.status).sort()).toEqual([200, 409]);
    const read = (await call(b, room)).data;
    expect(read.projectData.workspace).toEqual(song.workspace);
    expect(read.session.seq).toBe(1);
    expect((await call(a, direct)).data.project.projectData).toEqual(song);
    expect((await call(a, room + '/end', { epoch: 2, seq: 1, save: true })).status).toBe(409);
    expect((await call(b, room + '/end', { epoch: 2, seq: 1, save: true })).status).toBe(403);
    await call(b, room + '/handoff', { epoch: 2 });
    expect((await call(a, room + '/end', { epoch: 3, seq: 0, save: true })).status).toBe(409);
    expect((await call(a, room + '/end', { epoch: 3, seq: 1, save: true })).status).toBe(200);
    const { data: { project: saved } } = await call(a, direct);
    expect(saved.version).toBe(2);
    expect(saved.projectData).toEqual(read.projectData);
    expect(saved.bpm).toBe(read.projectData.metadata.bpm);
    expect((await call(b, room)).status).toBe(404);
    expect((await accept(invitation.id)).status).toBe(409);
    expect((await call(a, direct, { projectData: song }, 'PUT')).status).toBe(409);
    expect((await call(a, direct, { projectData: song, expectedVersion: 2 }, 'PUT')).status).toBe(200);
  });

  it('grants only existing project sounds, revokes on leave, and discards a draft without touching the original', async () => {
    const { rows } = await getDatabase().query(
      `INSERT INTO user_assets(user_id, filename, original_filename, file_size, mime_type, storage_key, storage_url)
       SELECT $1, 'test.wav','test.wav',4,'audio/wav',gen_random_uuid()::text,'local' FROM generate_series(1,2) RETURNING id`, [a.id]);
    const shared = rows[0].id, other = rows[1].id;
    const original = { ...song, instruments: [{ id: 'kit', assetId: shared }] };
    const id = await project({ projectData: original });
    const room = await open(id);
    await expect(assetsService.getAudibleAsset(b.id, shared)).resolves.toMatchObject({ id: shared });
    await expect(assetsService.getAudibleAsset(b.id, other)).rejects.toMatchObject({ statusCode: 404 });
    await call(a, room + '/handoff', { epoch: 1 });
    const write = (fields: object) => call(b, room + '/snapshot', {
      epoch: 2, seq: 0, projectData: { ...original, ...fields },
    });
    expect((await write({ instruments: [{ assetId: other }] })).status).toBe(400);
    expect((await write({ instruments: [{ url: 'https://example.invalid/sample.wav' }] })).status).toBe(400);
    expect((await write({ metadata: { bpm: 90 } })).status).toBe(200);
    expect((await call(b, room + '/leave', { epoch: 2 })).status).toBe(200);
    expect((await call(b, room)).status).toBe(404);
    await expect(assetsService.getAudibleAsset(b.id, shared)).rejects.toMatchObject({ statusCode: 404 });
    expect((await call(a, room + '/end', { epoch: 3, seq: 1, save: false })).status).toBe(200);
    expect((await call(a, `/projects/${id}`)).data.project.projectData).toEqual(original);
  });

  it('rejects a stale project invitation and never sends fresh content implicitly', async () => {
    const id = await project();
    const { data: { invite: offer } } = await invite(id);
    expect((await call(a, `/projects/${id}`, { projectData: { ...song, title: 'Other material' } }, 'PUT')).status).toBe(200);
    expect((await accept(offer.id)).data.error.code).toBe('PROJECT_VERSION_CONFLICT');
    expect((await sync(b)).data.session).toBeNull();
    await call(a, `/studio/invites/${offer.id}/cancel`, {});
  });

  it('serializes competing accepts for different guests and withdraws the obsolete offer', async () => {
    await sync(c);
    const id = await project();
    const first = (await invite(id, b)).data.invite;
    const second = (await invite(id, c)).data.invite;
    const responses = await Promise.all([accept(first.id, b), accept(second.id, c)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    const session = (await sync(a)).data.session;
    const loser = responses[0].status === 200 ? c : b;
    const other = await sync(loser);
    expect(other.data.session).toBeNull();
    expect(other.data.incoming).toEqual([]);
    const room = `/studio/sessions/${session.id}`;
    expect((await call(loser, room)).status).toBe(404);
    expect((await call(a, room + '/end', { epoch: 1, seq: 0, save: false })).status).toBe(200);
  });

  it('recovers control only after all pilot tabs expire and invalidates old view frames', async () => {
    const id = await project();
    const room = await open(id);
    await sync(b, { clientId: randomUUID() });
    expect((await call(a, room + '/handoff', { epoch: 1 })).status).toBe(200);
    const view = { v: 1, n: 4, epoch: 2, pointer: { panel: 'mixer', x: 0.5, y: 0.2 } };
    expect((await call(b, room + '/view', view)).status).toBe(200);
    expect((await call(a, room + '/view')).data.frame).toEqual(view);
    expect((await call(c, room + '/view')).data).toEqual({ closed: true });
    await getDatabase().query("UPDATE studio_presence SET seen_at=now()-interval '1 minute' WHERE user_id=$1 AND client_id=$2",
      [b.id, b.clientId]);
    expect((await call(a, room + '/handoff', { epoch: 2 })).status).toBe(403);
    await getDatabase().query("UPDATE studio_presence SET seen_at=now()-interval '1 minute' WHERE user_id=$1", [b.id]);
    const recovered = await call(a, room + '/handoff', { epoch: 2 });
    expect(recovered.data.session.pilotId).toBe(a.id);
    expect(recovered.data.session.epoch).toBe(3);
    const stale = (await call(b, room + '/view', view)).data;
    expect(stale.session.epoch).toBe(3);
    expect(stale.frame).toBeUndefined();
    expect((await call(a, room + '/view')).data.point).toBeUndefined();
    expect((await call(a, room + '/snapshot', {
      epoch: 3, seq: 0, projectData: { ...song, instruments: [], patterns: [] },
    })).status).toBe(400);
    expect((await call(a, room + '/end', { epoch: 3, seq: 0, save: false })).status).toBe(200);
  });

  it('separates the two cursor directions and accepts a socket ticket only once', async () => {
    const room = await open(await project());
    const frame = { v: 1, n: 1, epoch: 1, pointer: { panel: 'piano-roll', x: 20, y: 40 } };
    const point = { epoch: 1, x: 0.1, y: 0.9 };
    const path = room + '/view';
    expect((await call(a, path, frame)).status).toBe(200);
    expect((await call(b, path, frame)).status).toBe(400);
    expect((await call(b, path, { point: { ...point, x: 80 } })).status).toBe(400);
    expect((await call(b, path, { point })).data.frame).toEqual(frame);
    expect((await call(a, path)).data.point).toEqual(point);
    expect((await call(c, path)).data).toEqual({ closed: true });
    const { ticket } = (await call(b, room + '/ticket', {})).data;
    const connect = () => new Promise<string>((resolve, reject) => {
      const socket = new WebSocket(base!.replace('http:', 'ws:') + '/ws/studio');
      socket.onopen = () => socket.send(JSON.stringify({ ticket }));
      socket.onerror = () => reject(new Error('Socket failed'));
      socket.onmessage = event => { resolve(JSON.parse(String(event.data)).session.id); socket.close(); };
      socket.onclose = event => resolve(String(event.code));
    });
    expect(await connect()).toBe(room.split('/').pop());
    expect(await connect()).toBe('1008');
    expect((await call(a, room + '/end', { epoch: 1, seq: 0, save: false })).status).toBe(200);
    expect((await call(b, path)).data).toEqual({ closed: true });
  });

  it('keeps the newest playhead private and prevents an old seek restarting playback', async () => {
    const room = await open(await project());
    const route = room + '/playback';
    const sample = { epoch: 1, seq: 0, n: 8, state: 'playing', mode: 'pattern', step: 2.5,
      patternId: 'verse', loop: { start: 0, end: 16 }, bpm: 123.5 };
    expect((await call(null, route, sample)).status).toBe(401);
    expect((await call(c, route, sample)).status).toBe(404);
    expect((await call(b, route, sample)).status).toBe(403);
    for (const change of [{ step: -1 }, { loop: { start: 5, end: 4 } }, { state: 'edit' },
      { patternId: 'x'.repeat(161) }, { userId: a.id }, { bpm: 0 }]) {
      expect((await call(a, route, { ...sample, ...change })).status).toBe(400);
    }
    const start = await call(a, route, { ...sample, measuredAt: 0 });
    expect(start.data.accepted).toBe(true);
    const view = (await call(b, room + '/view')).data;
    expect(view.session.playback).toMatchObject(sample);
    expect(view.serverTime - view.session.playback.at).toBeLessThan(3500);
    expect((await call(c, room + '/view')).data).toEqual({ closed: true });
    const stopped = { ...sample, state: 'stopped', n: 10, step: 0 };
    expect((await call(a, route, stopped)).data.accepted).toBe(true);
    expect((await call(a, route, { ...sample, n: 9 })).data.accepted).toBe(false);
    expect((await call(a, route, { ...sample, n: 11, seq: 2 })).data.accepted).toBe(false);
    expect((await call(b, room)).data.session).toMatchObject({ seq: 0, playback: stopped });
    expect((await call(a, room + '/handoff', { epoch: 1, seq: 0 })).status).toBe(200);
    expect((await call(b, room)).data.session.playback).toBeNull();
    expect((await call(a, route, { ...sample, n: 12 })).data.accepted).toBe(false);
    expect((await call(b, route, { ...sample, epoch: 2, n: 1, mode: 'song', loop: null })).data.accepted).toBe(true);
    expect((await call(a, room + '/end', { seq: 0, epoch: 2, save: false })).status).toBe(200);
    expect((await call(b, route, sample)).status).toBe(404);
    const check = await getDatabase().query('SELECT playback FROM studio_sessions WHERE id=$1', [room.split('/').pop()]);
    expect(check.rows[0].playback).toBeNull();
  });

  it('lets only the moderator enable free control and only the active pilot fulfil a live request', async () => {
    const room = await open(await project());
    const post = (u: Member, action: string, data: object = {}) =>
      call(u, room + '/' + action, { epoch: 1, ...data });
    const initial = (await call(a, room)).data.session;
    expect(initial.freeControl).toBe(false);
    expect((await post(b, 'mode', { freeControl: true })).status).toBe(403);
    expect((await post(c, 'mode', { freeControl: true })).status).toBe(404);
    expect((await post(a, 'request')).status).toBe(409);
    expect((await post(b, 'request', { force: true })).status).toBe(400);
    expect((await post(b, 'request')).data.session.requestedBy).toBe(b.id);
    expect((await post(a, 'pass', { seq: 0 })).status).toBe(409);
    const enabled = await post(a, 'mode', { freeControl: true, seq: 0 });
    expect(enabled.data.session).toMatchObject({ freeControl: true, requestedBy: null, pilotId: a.id, epoch: 1, seq: 0 });
    expect((await post(a, 'pass', { seq: 0 })).status).toBe(409);
    const requests = await Promise.all([post(b, 'request'), post(b, 'request')]);
    for (const r of requests) expect(r.data.session).toMatchObject({ requestedBy: b.id, pilotId: a.id });
    expect((await post(b, 'pass', { seq: 0 })).status).toBe(403);
    const draft = { ...song, metadata: { bpm: 124 } };
    expect((await post(a, 'snapshot', { seq: 0, projectData: draft })).status).toBe(200);
    expect((await post(a, 'pass', { seq: 0 })).data.error.code).toBe('STALE_SNAPSHOT');
    const passes = await Promise.all([post(a, 'pass', { seq: 1 }), post(a, 'pass', { seq: 1 })]);
    expect(passes.map(r => r.status).sort()).toEqual([200, 409]);
    const current = (await call(b, room)).data;
    expect(current.projectData).toEqual(draft);
    expect(current.session).toMatchObject({ pilotId: b.id, epoch: 2, seq: 1, requestedBy: null, freeControl: true });
    expect((await post(a, 'request')).data.error.code).toBe('STALE_EPOCH');
    expect((await post(b, 'mode', { epoch: 2, freeControl: false })).status).toBe(403);
    await post(a, 'request', { epoch: 2 });
    const disabled = await post(a, 'mode', { epoch: 2, freeControl: false });
    expect(disabled.data.session).toMatchObject({ requestedBy: null, pilotId: b.id, epoch: 2, seq: 1 });
    expect((await post(b, 'pass', { epoch: 2, seq: 1 })).status).toBe(409);
    expect((await post(b, 'handoff', { epoch: 2, seq: 1 })).status).toBe(200);
    expect((await post(a, 'end', { epoch: 3, seq: 1, save: false })).status).toBe(200);
  });
});
