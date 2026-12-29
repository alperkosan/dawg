/** API and gateway run as separate processes against one disposable local database. */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const api = process.env.TEST_API_URL;
const ws = process.env.TEST_STUDIO_WS_URL;
const second = process.env.TEST_STUDIO_WS_SECOND_URL;
const local = (url?: string) => !!url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
type Member = { id: string; token: string };
const users: Member[] = [];
const sockets: WebSocket[] = [];
async function call(user: Member | null, route: string, body?: object) {
  const result = await fetch(api + '/api' + route, {
    method: body ? 'POST' : 'GET',
    headers: { ...(user && { authorization: 'Bearer ' + user.token }),
      ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  expect(result.ok, route + ' (' + result.status + ')').toBe(true);
  return await result.json() as any;
}
async function member() {
  const username = 'socket_' + randomUUID().slice(0, 8);
  const account = await call(null, '/auth/register', {
    username, email: username + '@studio.test', password: randomUUID() + 'Ab1!',
  });
  const user = { id: account.user.id, token: account.accessToken };
  users.push(user);
  await call(user, '/studio/sync', { clientId: randomUUID() });
  return user;
}
async function connect(user: Member, room: string, target = ws, reused?: string) {
  const { ticket, wsUrl, sameOriginWs } = reused ? { ticket: reused } : await call(user, room + '/ticket', {});
  if (!reused && second) {
    expect(sameOriginWs).toBe(true);
    expect(wsUrl).toBeUndefined();
  } else if (!reused) expect(wsUrl).toBe(ws);
  const socket = new WebSocket(target!);
  sockets.push(socket);
  const packets: any[] = [];
  let closed = 0;
  socket.onopen = () => socket.send(JSON.stringify({ ticket }));
  socket.onmessage = event => packets.push(JSON.parse(String(event.data)));
  socket.onclose = event => { closed = event.code; };
  await wait(() => packets.length > 0 || !!closed);
  return { socket, packets, ticket, closed: () => closed };
}
function wait(check: () => boolean) {
  // Must arrive before the 5 s reconciliation timer.
  return vi.waitFor(() => expect(check()).toBe(true), { interval: 25, timeout: 2500 });
}

async function openRoom() {
  const [a, b] = await Promise.all([member(), member()]);
  const { project } = await call(a, '/projects', { title: 'Socket test', projectData: {
    instruments: [{ id: 'kit' }], patterns: [{ id: 'pat' }],
    arrangement: { tracks: [], clips: [] }, mixer: { tracks: [] }, metadata: { bpm: 116 },
  } });
  const { invite } = await call(a, '/studio/invites', { projectId: project.id, toUserId: b.id });
  const { session } = await call(b, '/studio/invites/' + invite.id + '/accept', {});
  const room = '/studio/sessions/' + session.id;
  return { a, b, room, session };
}

describe.runIf(local(api) && local(ws) && (!second || local(second)) && local(process.env.DATABASE_URL))('studio gateway', () => {
  afterAll(async () => {
    for (const socket of sockets) socket.close();
    await getDatabase().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users.map(u => u.id)]);
    await closeDatabase();
  });
  it('bridges both transports, relays committed state and revokes sockets on close', async () => {
    const { a, b, room, session } = await openRoom();
    const old = await connect(a, room, api!.replace('http:', 'ws:') + '/ws/studio');
    expect(old.closed()).toBe(1012);
    const first = await connect(a, room);
    expect(first.packets[0].session.id).toBe(session.id);
    expect((await connect(a, room, ws, first.ticket)).closed()).toBe(1008);
    const frame = { v: 1, n: 1, epoch: 1, pointer: { panel: 'mixer', x: 12, y: 17 } };
    const point = { epoch: 1, x: 0.6, y: 0.5 };
    first.socket.send(JSON.stringify(frame));
    await call(b, room + '/view', { point });
    await wait(() => first.packets.some(p => p.point?.x === 0.6));
    await vi.waitFor(async () => expect((await call(b, room + '/view')).frame).toEqual(frame),
      { timeout: 2000, interval: 100 });
    const second = await connect(b, room);
    expect(second.packets[0].session.id).toBe(session.id);
    first.socket.send(JSON.stringify({ ...frame, n: 2 }));
    await wait(() => second.packets.some(p => p.frame?.n === 2));
    expect(first.packets[0].livePlayback).toBe(true);
    const play = {
      epoch: 1, seq: 0, n: 10, state: 'playing', mode: 'pattern', step: 4, bpm: 116, patternId: 'pat', loop: null,
    };
    second.socket.send(JSON.stringify({ playback: { ...play, n: 30 } }));
    first.socket.send(JSON.stringify({ playback: { ...play, seq: 1, n: 31 } }));
    first.socket.send(JSON.stringify({ playback: { ...play, n: 32, unexpected: 'extra' } }));
    first.socket.send(JSON.stringify({ playback: play }));
    await wait(() => second.packets.some(p => p.playback?.n === 10));
    first.socket.send(JSON.stringify({ playback: { ...play, n: 9 } }));
    await call(a, room + '/playback', play);
    await wait(() => second.packets.some(p => p.session?.playback?.n === 10));
    await call(a, room + '/messages', { clientId: randomUUID(), text: 'Only in HTTP history' });
    await wait(() => second.packets.some(p => p.session?.messageId === 1));
    expect(first.packets.some(p => p.playback)).toBe(false);
    expect(second.packets.filter(p => p.playback).map(p => p.playback.n)).toEqual([10]);
    expect(JSON.stringify(second.packets)).not.toContain('Only in HTTP history');
    await call(a, room + '/handoff', { epoch: 1, seq: 0 });
    await wait(() => [first, second].every(p => p.packets.some(msg => msg.session?.pilotId === b.id)));
    first.socket.send(JSON.stringify({ ...frame, n: 3 }));
    second.socket.send(JSON.stringify({ ...frame, epoch: 2, n: 4 }));
    await wait(() => first.packets.some(p => p.frame?.n === 4));
    expect(second.packets.some(p => p.frame?.n === 3)).toBe(false);
    first.socket.close();
    await wait(() => !!first.closed());
    await call(a, room + '/view', { point: { ...point, epoch: 2 } });
    await wait(() => second.packets.some(p => p.point?.epoch === 2));
    await call(a, room + '/end', { epoch: 2, seq: 0, save: false });
    await wait(() => second.closed() === 1008);
  }, 20000);

  it.runIf(second)('bridges two Fluid instances, including reconnect, handoff and revocation', async () => {
    const { a, b, room } = await openRoom();
    const owner = await connect(a, room);
    const guest = await connect(b, room, second);
    const frame = { v: 1, n: 1, epoch: 1, pointer: { panel: 'mixer', x: 12, y: 17 } };
    for (let n = 1; n <= 20; n++) owner.socket.send(JSON.stringify({ ...frame, n }));
    await wait(() => guest.packets.some(p => p.frame?.n === 20));
    guest.socket.send(JSON.stringify({ point: { epoch: 1, x: 0.75, y: 0.5 } }));
    await wait(() => owner.packets.some(p => p.point?.x === 0.75));
    await call(a, room + '/playback', {
      epoch: 1, seq: 0, n: 9, state: 'playing', mode: 'pattern', step: 4, bpm: 116, patternId: 'pat', loop: null,
    });
    await wait(() => guest.packets.some(p => p.session?.playback?.n === 9));
    guest.socket.close();
    await wait(() => !!guest.closed());
    expect((await connect(b, room, second, guest.ticket)).closed()).toBe(1008);
    const back = await connect(b, room, second);
    expect(back.packets[0].session.playback.n).toBe(9);
    await call(a, room + '/handoff', { epoch: 1, seq: 0 });
    await wait(() => [owner, back].every(p => p.packets.some(msg => msg.session?.pilotId === b.id)));
    back.socket.send(JSON.stringify({ ...frame, epoch: 2, n: 21 }));
    await wait(() => owner.packets.some(p => p.frame?.n === 21));
    await call(a, room + '/end', { epoch: 2, seq: 0, save: false });
    await wait(() => [owner, back].every(p => p.closed() === 1008));
  }, 20000);

  it('revokes only the disabled guest when re-reading a shared room', async () => {
    const { a, b, room } = await openRoom();
    const owner = await connect(a, room);
    const guest = await connect(b, room);
    await getDatabase().query('UPDATE users SET is_active=false WHERE id=$1', [b.id]);
    await call(a, room + '/mode', { epoch: 1, seq: 0, freeControl: true });
    await wait(() => guest.closed() === 1008);
    await wait(() => owner.packets.some(msg => msg.session?.freeControl === true));
    expect(guest.packets.some(msg => msg.session?.freeControl === true)).toBe(false);
    expect(owner.closed()).toBe(0);
    await call(a, room + '/end', { epoch: 1, seq: 0, save: false });
  }, 15000);
});
