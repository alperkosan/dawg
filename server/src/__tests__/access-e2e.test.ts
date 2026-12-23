/**
 * Who may see and do what, plus the media features built on it.
 * Runs against a live backend, like media-e2e:  TEST_API_URL=... npm run test:access
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const BASE = `${process.env.TEST_API_URL || 'http://localhost:3001'}/api`;
const MISSING = '00000000-0000-4000-8000-000000000000';
const CHUNK = 4 * 1024 * 1024;

interface Member { token: string; id: string }

async function call(method: string, path: string, token?: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const raw = body instanceof FormData || body instanceof Uint8Array;
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body && !raw ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? (raw ? (body as FormData) : JSON.stringify(body)) : undefined,
  });
  const type = response.headers.get('content-type') || '';
  const bytes = Buffer.from(await response.arrayBuffer());
  const data: any = type.includes('json') ? JSON.parse(bytes.toString() || '{}') : {};
  return { status: response.status, type, bytes, data };
}

const run = Date.now().toString(36);
const ids: string[] = [];
async function register(name: string): Promise<Member> {
  const { data } = await call('POST', '/auth/register', null, {
    email: `${name}_${run}@access.test`,
    username: `${name}_${run}`,
    password: 'AccessTest123!',
  });
  ids.push(data.user.id);
  return { token: data.accessToken, id: data.user.id };
}

let owner: Member;
let stranger: Member;
let admin: Member;
let secretId: string;
let publicId: string;

beforeAll(async () => {
  owner = await register('owner');
  stranger = await register('stranger');
  admin = await register('admin');
  const db = getDatabase();
  await db.query("DELETE FROM user_roles WHERE user_id = ANY($1::uuid[]) AND role_type = 'admin'", [[owner.id, stranger.id]]);
  await db.query("INSERT INTO user_roles (user_id, role_type) VALUES ($1, 'admin') ON CONFLICT DO NOTHING", [admin.id]);
  const create = async (title: string, isPublic: boolean) =>
    (await call('POST', '/projects', owner.token, { title, isPublic, projectData: { x: 1 } })).data.project.id;
  secretId = await create(`Secret ${run}`, false);
  publicId = await create(`Public ${run}`, true);
});

afterAll(async () => {
  await getDatabase().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
  await closeDatabase();
});

describe('admin endpoints', () => {
  const routes: [string, string][] = [
    ['POST', '/admin/system/assets/upload/request'],
    ['PUT', `/admin/system/assets/upload/${MISSING}/chunks/0`],
    ['POST', '/admin/system/assets/upload/complete'],
    ['POST', '/admin/system/assets'],
    ['PUT', `/admin/system/assets/${MISSING}`],
    ['DELETE', `/admin/system/assets/${MISSING}`],
    ['POST', '/admin/system/packs'],
    ['PUT', `/admin/system/packs/${MISSING}`],
    ['DELETE', `/admin/system/packs/${MISSING}`],
    ['PUT', `/admin/system/categories/${MISSING}`],
    ['DELETE', `/presets/admin/${MISSING}`],
  ];
  it.each(routes)('%s %s is closed to members and visitors', async (method, path) => {
    const body = method === 'DELETE' ? undefined : {};
    for (const prefix of path.startsWith('/admin') ? ['', '/assets'] : ['']) {
      expect((await call(method, prefix + path, stranger.token, body)).status).toBe(403);
      expect((await call(method, prefix + path, null, body)).status).toBe(401);
    }
  });

  it('works for an admin, never exposes the storage key, and stops when the role is taken away', async () => {
    const bytes = Buffer.alloc(CHUNK + 1000, 7);
    const asked = await call('POST', '/admin/system/assets/upload/request', admin.token, {
      filename: 'kick.wav', size: bytes.length, mimeType: 'audio/wav',
    });
    expect(asked.status).toBe(200);
    expect(Object.keys(asked.data).sort()).toEqual(['assetId', 'chunkSize']);
    const { assetId } = asked.data;
    for (const [i, part] of [bytes.subarray(0, CHUNK), bytes.subarray(CHUNK)].entries()) {
      const sent = await call('PUT', `/admin/system/assets/upload/${assetId}/chunks/${i}`, admin.token, new Uint8Array(part), {
        'content-type': 'application/octet-stream',
      });
      expect(sent.status).toBe(200);
    }
    const hidden = await call('POST', '/admin/system/assets/upload/complete', admin.token, {
      assetId, filename: 'kick.wav', mimeType: 'audio/wav', fileSize: bytes.length, name: `Kick ${run}`, isActive: false,
    });
    expect(hidden.status).toBe(200);
    const file = await call('GET', `/assets/system/${assetId}/file`);
    expect(file.bytes.equals(bytes)).toBe(true);

    const sees = async (token: string | null) =>
      (await call('GET', '/assets/system?limit=1000', token)).data.assets.some((a: any) => a.id === assetId);
    expect(await sees(admin.token)).toBe(true);
    expect(await sees(stranger.token)).toBe(false);

    expect((await call('DELETE', `/admin/system/assets/${assetId}`, admin.token)).status).toBe(200);
    expect((await call('GET', '/auth/me', admin.token)).data.user.isAdmin).toBe(true);
    expect((await call('GET', '/auth/me', stranger.token)).data.user.isAdmin).toBe(false);
    await getDatabase().query("DELETE FROM user_roles WHERE user_id = $1 AND role_type = 'admin'", [admin.id]);
    expect((await call('DELETE', `/admin/system/assets/${MISSING}`, admin.token)).status).toBe(403);
  });
});

describe('private projects', () => {
  it('are listed only for their owner', async () => {
    const listed = async (token: string | null, query = '') =>
      (await call('GET', `/projects?limit=1000${query}`, token)).data.projects.map((p: any) => p.id);
    expect(await listed(owner.token)).toContain(secretId);
    for (const token of [null, stranger.token]) {
      for (const query of ['', '&public=false', `&userId=${owner.id}`]) {
        expect(await listed(token, query)).not.toContain(secretId);
      }
      expect(await listed(token, `&userId=${owner.id}`)).toContain(publicId);
    }
  });

  it('cannot be read, commented, liked, shared, remixed or put in a list by others', async () => {
    const path = `/interactions/projects/${secretId}`;
    expect((await call('GET', `/projects/${secretId}`, stranger.token)).status).toBe(403);
    expect((await call('GET', `${path}/comments`, stranger.token)).status).toBe(404);
    for (const action of ['like', 'share', 'remix', 'report']) {
      expect((await call('POST', `${path}/${action}`, stranger.token, {})).status).toBe(404);
    }
    expect((await call('POST', `${path}/comments`, stranger.token, { content: 'x' })).status).toBe(404);
    const { playlist } = (await call('POST', '/playlists', stranger.token, { name: 'mine' })).data;
    expect((await call('PUT', `/playlists/${playlist.id}/projects/${secretId}`, stranger.token)).status).toBe(404);
    expect((await call('PUT', `/playlists/${playlist.id}/projects/${publicId}`, owner.token)).status).toBe(404);
  });
});

describe('input checks', () => {
  it('sort order cannot carry SQL', async () => {
    expect((await call('GET', `/projects?sortOrder=${encodeURIComponent('desc, (select 1 from pg_sleep(1))')}`)).status).toBe(400);
  });
  it('a malformed id is not a server error, and errors have a readable message', async () => {
    const malformed = await call('GET', '/projects/not-an-id', owner.token);
    expect(malformed.status).toBe(400);
    const missing = await call('POST', `/interactions/projects/${MISSING}/like`, owner.token);
    expect(missing.status).toBe(404);
    expect(missing.data.error.message).toBe('Project not found');
  });
  it('paid AI generation needs a signed-in user', async () => {
    expect((await call('POST', '/co-producer/generate', null, { prompt: 'x' })).status).toBe(401);
  });
});

describe('uploads', () => {
  it('no endpoint hands out the storage key', async () => {
    const asked = await call('POST', '/assets/upload/request', owner.token, { filename: 'a.wav', size: 10, mimeType: 'audio/wav' });
    expect(JSON.stringify(asked.data)).not.toMatch(/accessKey|uploadUrl/);
    expect((await call('POST', `/assets/upload/${asked.data.assetId}/credentials`, owner.token)).status).toBe(404);
  });

  it('a file above the serverless limit arrives intact, and only for its owner', async () => {
    const bytes = Buffer.from(Uint8Array.from({ length: 2 * CHUNK + 5 }, (_, i) => (i * 31) % 251));
    const { assetId } = (
      await call('POST', '/assets/upload/request', owner.token, { filename: 'big.wav', size: bytes.length, mimeType: 'audio/wav' })
    ).data;
    const send = (index: number, token: string) =>
      call('PUT', `/assets/upload/${assetId}/chunks/${index}`, token, new Uint8Array(bytes.subarray(index * CHUNK, (index + 1) * CHUNK)), {
        'content-type': 'application/octet-stream',
      });
    expect((await send(0, stranger.token)).status).toBe(404);
    expect((await send(0, owner.token)).status).toBe(200);
    expect((await send(3, owner.token)).status).toBe(400);
    expect((await call('POST', `/assets/upload/complete/${assetId}`, owner.token)).status).toBe(404); // pieces missing
    await send(1, owner.token);
    await send(2, owner.token);
    expect((await call('POST', `/assets/upload/complete/${assetId}`, owner.token)).status).toBe(200);
    expect((await call('GET', `/assets/${assetId}/file`, owner.token)).bytes.equals(bytes)).toBe(true);
    expect((await call('GET', `/assets/${assetId}/file`, stranger.token)).status).toBe(404);
    expect((await call('DELETE', `/assets/${assetId}`, owner.token)).status).toBe(200);
  });
});

describe('media', () => {
  it('a published preview plays for everyone and can be seeked; a private one does not', async () => {
    const upload = async (id: string, token: string) => {
      const form = new FormData();
      form.append('duration', '2');
      form.append('file', new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), 'p.wav');
      return call('POST', `/projects/${id}/upload-preview`, token, form);
    };
    expect((await upload(publicId, stranger.token)).status).toBe(403);
    const { previewAudioUrl } = (await upload(publicId, owner.token)).data;
    await upload(secretId, owner.token);
    if (previewAudioUrl.startsWith('/api')) {
      const path = previewAudioUrl.replace(/^\/api/, '');
      const all = await call('GET', path);
      expect([all.status, all.type, all.bytes.length]).toEqual([200, 'audio/wav', 4000]);
      const part = await call('GET', path, null, undefined, { range: 'bytes=0-99' });
      expect([part.status, part.bytes.length]).toEqual([206, 100]);
      expect((await call('GET', path.replace(publicId, secretId))).status).toBe(404);
    }
  });

  it('activity tabs list exactly what the user did', async () => {
    const path = `/interactions/projects/${publicId}`;
    const titles = async (kind: string) =>
      (await call('GET', `/interactions/${kind}`, stranger.token)).data.projects.map((p: any) => p.id);
    for (const kind of ['liked', 'commented', 'shared', 'remixes', 'playlisted']) expect(await titles(kind)).toEqual([]);

    await call('POST', `${path}/like`, stranger.token);
    expect(await titles('liked')).toEqual([publicId]);
    expect(await titles('commented')).toEqual([]);

    const first = (await call('POST', `${path}/comments`, stranger.token, { content: 'hi' })).data;
    expect(await titles('commented')).toEqual([publicId]);
    const second = await register('third');
    const comment = `/interactions/comments/${first.comment.id}`;
    expect((await call('PATCH', comment, second.token, { content: 'no' })).status).toBe(404);
    expect((await call('PATCH', comment, stranger.token, { content: 'edited' })).data.text).toBe('edited');
    expect((await call('DELETE', comment, second.token)).status).toBe(403);
    expect((await call('DELETE', `/interactions/comments/${first.comment.id}`, stranger.token)).data.commentCount).toBe(0);
    expect(await titles('commented')).toEqual([]);

    await call('POST', `${path}/share`, stranger.token, { platform: null });
    expect(await titles('shared')).toEqual([publicId]);

    const remix = (await call('POST', `${path}/remix`, stranger.token, {})).data;
    expect((await call('POST', `${path}/remix`, stranger.token, {})).data.remixProject.id).toBe(remix.remixProject.id);
    const copy = (await call('GET', `/projects/${remix.remixProject.id}`, stranger.token)).data.project;
    expect([copy.userId, copy.isPublic, copy.projectData]).toEqual([stranger.id, false, { x: 1 }]);
    expect(await titles('remixes')).toEqual([publicId]);

    const { playlist } = (await call('POST', '/playlists', stranger.token, { name: 'Gece' })).data;
    await call('PUT', `/playlists/${playlist.id}/projects/${publicId}`, stranger.token);
    expect(await titles('playlisted')).toEqual([publicId]);
    const lists = (await call('GET', `/playlists?projectId=${publicId}`, stranger.token)).data.playlists;
    expect(lists.find((l: any) => l.id === playlist.id)).toMatchObject({ projectCount: 1, hasProject: true });
    await call('DELETE', `/playlists/${playlist.id}/projects/${publicId}`, stranger.token);
    expect(await titles('playlisted')).toEqual([]);
  });

  it('profiles are public without the email, and notifications can be filtered and configured', async () => {
    const profile = await call('GET', `/users/${owner.id}`);
    expect(profile.data.user.stats.projects).toBe(1);
    expect(JSON.stringify(profile.data)).not.toContain('@');

    await call('PUT', '/notifications/read-all', owner.token);
    const all = (await call('GET', '/notifications?unreadOnly=false', owner.token)).data;
    expect(all.notifications.length).toBeGreaterThan(0);
    expect((await call('GET', '/notifications?unreadOnly=true', owner.token)).data.notifications).toEqual([]);

    await call('PUT', '/notifications/settings', owner.token, { emailOnLike: false });
    expect((await call('GET', '/notifications/settings', owner.token)).data).toMatchObject({ emailOnLike: false, emailOnComment: true });
  });
});
