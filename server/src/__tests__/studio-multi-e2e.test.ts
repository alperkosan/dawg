/** These cases use real sockets and a matching disposable local API and database. */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { assetsService } from '../services/assets.js';
import { closeDatabase, getDatabase } from '../services/database.js';

const api = process.env.TEST_API_URL;
const gateway = process.env.TEST_STUDIO_WS_URL;
const local = (url?: string) => !!url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
type Member = { id: string; token: string };
const users: Member[] = [];
const sockets: WebSocket[] = [];
const song = {
  instruments: [{ id: 'kit' }], patterns: [{ id: 'verse' }],
  arrangement: { tracks: [], clips: [] }, mixer: { tracks: [] }, metadata: { bpm: 112 },
};

async function request(user: Member | null, route: string, body?: object) {
  const response = await fetch(api + '/api' + route, {
    method: body ? 'POST' : 'GET',
    headers: { ...(user && { authorization: 'Bearer ' + user.token }),
      ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as any };
}
async function call(user: Member | null, route: string, body?: object) {
  const { status, data } = await request(user, route, body);
  expect(status, route + ' ' + (data.error?.code ?? '')).toBeLessThan(300);
  return data;
}
async function member() {
  const username = 'room_' + randomUUID().slice(0, 8);
  const account = await call(null, '/auth/register', {
    username, email: username + '@studio.test', password: randomUUID() + 'Ab1!',
  });
  const user = { id: account.user.id, token: account.accessToken };
  users.push(user);
  await call(user, '/studio/sync', { clientId: randomUUID() });
  return user;
}
async function project(host: Member, projectData: object = song) {
  const { project } = await call(host, '/projects', { title: 'Control room', projectData });
  return async (to: Member, role: 'editor' | 'listener', sessionId?: string) => {
    const { invite } = await call(host, '/studio/invites', { projectId: project.id, toUserId: to.id, role, sessionId });
    expect(invite.role).toBe(role);
    return '/studio/invites/' + invite.id + '/accept';
  };
}
function wait(check: () => boolean) {
  return vi.waitFor(() => expect(check()).toBe(true), { timeout: 3000, interval: 25 });
}
async function connect(user: Member, room: string) {
  const { ticket, wsUrl, sameOriginWs } = await call(user, room + '/ticket', {});
  if (sameOriginWs) expect(wsUrl).toBeUndefined();
  else expect(wsUrl || undefined).toBe(gateway);
  const socket = new WebSocket(wsUrl || (sameOriginWs && gateway) || api!.replace('http:', 'ws:') + '/ws/studio');
  sockets.push(socket);
  const packets: any[] = [];
  socket.onopen = () => socket.send(JSON.stringify({ ticket }));
  socket.onmessage = event => packets.push(JSON.parse(String(event.data)));
  await wait(() => !!packets[0]?.session);
  return { socket, packets, send: (payload: object) => socket.send(JSON.stringify(payload)) };
}

describe.runIf(local(api) && local(process.env.DATABASE_URL) && (!gateway || local(gateway)))('multi-user studio', () => {
  afterAll(async () => {
    sockets.forEach(socket => socket.close());
    await getDatabase().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users.map(u => u.id)]);
    await closeDatabase();
  });

  it('shares playback, view and new messages with a listener, and revokes all access on removal', async () => {
    const [host, editor, listener] = await Promise.all([member(), member(), member()]);
    const { rows: [asset] } = await getDatabase().query(
      `INSERT INTO user_assets(user_id,filename,original_filename,file_size,mime_type,storage_key,storage_url)
       VALUES ($1,'test.wav','test.wav',4,'audio/wav',gen_random_uuid()::text,'local') RETURNING id`, [host.id]);
    const invite = await project(host, { ...song, instruments: [{ id: 'kit', assetId: asset.id }] });
    const { session } = await call(editor, await invite(editor, 'editor'), {});
    const room = '/studio/sessions/' + session.id;
    const post = (user: Member, text: string) => call(user, room + '/messages', { text, clientId: randomUUID() });
    await post(editor, 'Before joining');
    const owner = await connect(host, room);
    await call(listener, await invite(listener, 'listener', session.id), {});
    await wait(() => owner.packets.some(p => p.session?.members.length === 3));
    const follower = await connect(listener, room);
    const musician = await connect(editor, room);
    await expect(assetsService.getAudibleAsset(listener.id, asset.id)).resolves.toMatchObject({ id: asset.id });
    expect((await call(listener, room)).projectData.metadata.bpm).toBe(112);
    expect((await call(listener, room + '/messages')).messages).toEqual([]);
    await post(listener, 'Sounds good');
    expect((await call(listener, room + '/messages')).messages.map((m: any) => m.text)).toEqual(['Sounds good']);
    expect((await call(host, room + '/messages')).messages).toHaveLength(2);
    const point = { epoch: 1, x: 0.25, y: 0.7 };
    const playback = { epoch: 1, seq: 0, n: 3, outputDelayMs: 67.25, state: 'playing', mode: 'pattern', step: 4,
      bpm: 112, patternId: 'verse', loop: null };
    const checkpoint = { epoch: 1, seq: 0 };
    await call(host, room + '/mode', { ...checkpoint, freeControl: true });
    for (const [path, body] of Object.entries({
      view: { point }, playback, request: { epoch: 1 }, handoff: checkpoint, pass: checkpoint,
      snapshot: { ...checkpoint, projectData: song }, mode: { ...checkpoint, freeControl: false },
      end: { ...checkpoint, save: true },
    })) expect((await request(listener, room + '/' + path, body)).status, path).toBe(403);
    expect((await request(host, room + '/handoff', { ...checkpoint, toUserId: listener.id })).data.error.code).toBe('LISTENER_ONLY');
    expect((await request(host, room + '/playback', { ...playback, outputDelayMs: 1001 })).status).toBe(400);
    await call(host, room + '/playback', { ...playback, n: 2 });
    expect((await call(listener, room + '/view')).session.playback.outputDelayMs).toBe(67.25);
    follower.send({ point });
    follower.send({ playback: { ...playback, n: 15 } });
    musician.send({ point: { ...point, userId: listener.id } });
    musician.send({ point: { ...point, x: 0.8 } });
    owner.send({ v: 1, n: 1, epoch: 1, pointer: { panel: 'mixer', x: 1, y: 2 } });
    owner.send({ playback });
    await wait(() => follower.packets.some(p => p.frame?.n === 1) && follower.packets.some(p => p.playback?.n === 3 && p.playback.outputDelayMs === 67.25)
      && owner.packets.some(p => p.point?.userId === editor.id));
    expect(owner.packets.some(p => p.point?.x === point.x || p.playback)).toBe(false);
    expect(follower.packets.some(p => p.point)).toBe(false);
    expect(musician.packets.some(p => p.playback?.n === 15)).toBe(false);
    await call(editor, room + '/view', { point });
    expect((await call(host, room + '/view')).point?.userId).toBe(editor.id);
    const change = room + '/members/' + editor.id + '/role';
    await call(host, change, { epoch: 1, role: 'listener' });
    await wait(() => musician.packets.some(p => p.session?.members.some((m: any) => m.id === editor.id && m.role === 'listener')));
    musician.send({ point: { ...point, x: 0.42 } });
    expect((await request(editor, room + '/view', { point })).status).toBe(403);
    expect((await call(host, room + '/view')).point).toBeUndefined();
    const restored = await call(host, change, { epoch: 1, role: 'editor' });
    await wait(() => musician.packets.some(p => p.session?.rosterVersion === restored.session.rosterVersion));
    musician.send({ point: { ...point, x: 0.65 } });
    await wait(() => owner.packets.some(p => p.point?.x === 0.65));
    expect(owner.packets.some(p => p.point?.x === 0.42)).toBe(false);
    const remove = room + '/members/' + listener.id + '/remove';
    expect((await request(editor, remove, { epoch: 1 })).status).toBe(403);
    await call(host, remove, { epoch: 1 });
    await wait(() => follower.socket.readyState === WebSocket.CLOSED);
    await expect(assetsService.getAudibleAsset(listener.id, asset.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await request(listener, room + '/messages')).status).toBe(404);
    expect((await request(listener, room + '/ticket', {})).status).toBe(403);
    expect((await call(listener, room + '/view')).closed).toBe(true);
    await post(host, 'While away');
    await call(listener, await invite(listener, 'listener', session.id), {});
    expect((await call(listener, room + '/messages')).messages).toEqual([]);
    await call(host, room + '/end', { ...checkpoint, save: false });
  }, 25000);

  it('hands control to the intended editor only and credits actual contributors even after leaving', async () => {
    const [host, a, b, c] = await Promise.all([member(), member(), member(), member()]);
    const invite = await project(host);
    const { session } = await call(a, await invite(a, 'listener'), {});
    const room = '/studio/sessions/' + session.id;
    const role = room + '/members/' + a.id + '/role';
    expect((await request(a, role, { epoch: 1, role: 'editor' })).status).toBe(403);
    await call(host, role, { epoch: 1, role: 'editor' });
    await call(b, await invite(b, 'editor', session.id), {});
    await call(c, await invite(c, 'listener', session.id), {});
    expect((await request(host, room + '/handoff', { epoch: 1 })).data.error.code).toBe('HANDOFF_TARGET_REQUIRED');
    await call(host, room + '/mode', { epoch: 1, freeControl: true });
    await call(a, room + '/request', { epoch: 1 });
    expect((await request(b, room + '/request', { epoch: 1 })).data.error.code).toBe('CONTROL_PENDING');
    expect((await request(host, room + '/pass', { epoch: 1, seq: 0, toUserId: b.id })).status).toBe(409);
    await call(host, room + '/pass', { epoch: 1, seq: 0, toUserId: a.id });
    expect((await request(host, role, { epoch: 2, role: 'listener' })).data.error.code).toBe('PILOT_ACTIVE');
    const write = (user: Member, epoch: number, seq: number) => call(user, room + '/snapshot',
      { epoch, seq, projectData: { ...song, metadata: { bpm: 120 + seq } } });
    await write(a, 2, 0);
    await call(a, room + '/handoff', { epoch: 2, seq: 1, toUserId: b.id });
    await call(host, role, { epoch: 3, role: 'listener' });
    await write(b, 3, 1);
    await call(b, room + '/leave', { epoch: 3 });
    expect((await call(host, room)).session).toMatchObject({ pilotId: host.id, epoch: 4, seq: 2 });
    await call(host, room + '/end', { epoch: 4, seq: 2, save: true });
    const { rows } = await getDatabase().query('SELECT user_id FROM project_credits WHERE project_id=$1', [session.projectId]);
    expect(rows.map(r => r.user_id).sort()).toEqual([a.id, b.id].sort());
  }, 20000);

  it('serializes concurrent invitations for the last seat without replacing another participant', async () => {
    const [host, first, ...others] = await Promise.all(Array.from({ length: 9 }, member));
    const invite = await project(host);
    const { session } = await call(first, await invite(first, 'editor'), {});
    expect(session.capacity).toBe(8);
    const paths = await Promise.all(others.map(u => invite(u, 'listener', session.id)));
    const results = await Promise.all(paths.map((path, i) => request(others[i], path, {})));
    expect(results.filter(r => r.status === 200)).toHaveLength(6);
    const refused = results.findIndex(r => r.status !== 200);
    expect(results[refused].data.error.code).toBe('SESSION_FULL');
    const room = '/studio/sessions/' + session.id;
    const { session: full } = await call(host, room);
    expect(new Set(full.members.map((m: Member) => m.id)).size).toBe(8);
    await call(first, room + '/leave', { epoch: 1 });
    expect((await call(others[refused], paths[refused], {})).session.members).toHaveLength(8);
    await call(host, room + '/end', { epoch: 1, seq: 0, save: false });
  }, 25000);
});
