/** Disposable local test API only: a project above the 4.5 MB request limit is saved in pieces. */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';

const api = process.env.TEST_API_URL;
const local = (url?: string) => !!url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
const PIECE = 4 * 1024 * 1024;

async function call(token: string | null, method: string, path: string, body?: object | Buffer) {
  const raw = Buffer.isBuffer(body);
  const response = await fetch(`${api}/api${path}`, {
    method,
    headers: {
      ...(token && { authorization: 'Bearer ' + token }),
      ...(body && { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
    },
    body: raw ? new Uint8Array(body) : body && JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json().catch(() => ({}))) as any };
}
async function register(): Promise<string> {
  const username = 'large_' + randomUUID().slice(0, 8);
  const { data } = await call(null, 'POST', '/auth/register', { username, email: username + '@studio.test', password: randomUUID() + 'Ab1!' });
  return data.accessToken;
}
async function sendPieces(token: string, projectData: object) {
  const file = Buffer.from(JSON.stringify(projectData)), id = randomUUID();
  for (let i = 0; i * PIECE < file.length; i++) {
    const { status } = await call(token, 'PUT', `/projects/data/${id}/chunks/${i}`, file.subarray(i * PIECE, (i + 1) * PIECE));
    expect(status).toBe(200);
  }
  return { id, size: file.length };
}

describe.runIf(local(api) && local(process.env.DATABASE_URL))('large projects', () => {
  let owner: string, stranger: string;
  beforeAll(async () => { [owner, stranger] = await Promise.all([register(), register()]); });

  it('creates and updates a project of 14 MB, keeping its version and every letter', async () => {
    const first = { metadata: {}, note: 'ğ1'.repeat(3_000_000) };
    const made = await call(owner, 'POST', '/projects', { title: 'Büyük', dataUpload: await sendPieces(owner, first) });
    expect(made.status).toBe(201);
    const { id, version } = made.data.project;
    const second = { metadata: {}, note: 'ş2'.repeat(5_000_000) };
    const saved = await call(owner, 'PUT', `/projects/${id}`, { expectedVersion: version, dataUpload: await sendPieces(owner, second) });
    expect(saved.status).toBe(200);
    expect(saved.data.project.version).toBe(version + 1);
    expect(saved.data.project.projectData).toBeUndefined();
    const read = await call(owner, 'GET', `/projects/${id}`);
    expect(read.data.project.projectData.note === second.note).toBe(true);
    const late = await call(owner, 'PUT', `/projects/${id}`, { expectedVersion: version, dataUpload: await sendPieces(owner, first) });
    expect(late.status).toBe(409);
  }, 60_000);

  it('takes no pieces of somebody else, no missing piece and no broken text, and changes nothing then', async () => {
    const made = await call(owner, 'POST', '/projects', { title: 'Küçük', projectData: { note: 'a' } });
    const { id } = made.data.project;
    const pieces = await sendPieces(owner, { note: 'b' });
    const mine = await call(stranger, 'POST', '/projects', { title: 'Çalıntı', dataUpload: pieces });
    expect(mine.status).toBeGreaterThanOrEqual(400);
    expect((await call(stranger, 'PUT', `/projects/${id}`, { dataUpload: pieces })).status).toBe(403);
    expect((await call(owner, 'PUT', `/projects/${id}`, { dataUpload: { ...pieces, size: pieces.size + 1 } })).status).toBe(400);
    expect((await call(owner, 'PUT', `/projects/${id}`, { dataUpload: { id: randomUUID(), size: 10 } })).status).toBeGreaterThanOrEqual(400);
    const broken = randomUUID();
    await call(owner, 'PUT', `/projects/data/${broken}/chunks/0`, Buffer.from('{"note":'));
    expect((await call(owner, 'PUT', `/projects/${id}`, { dataUpload: { id: broken, size: 8 } })).status).toBe(400);
    expect((await call(owner, 'GET', `/projects/${id}`)).data.project.projectData.note).toBe('a');
    expect((await call(null, 'PUT', `/projects/data/${randomUUID()}/chunks/0`, Buffer.from('x'))).status).toBe(401);
  });
});
