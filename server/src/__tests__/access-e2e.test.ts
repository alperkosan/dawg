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
  return { status: response.status, headers: response.headers, type, bytes, data };
}

/** A file that starts like a WAV recording */
function wav(size: number): Buffer {
  const bytes = Buffer.from(Uint8Array.from({ length: size }, (_, i) => (i * 31) % 251));
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(size - 8, 4);
  bytes.write('WAVEfmt ', 8);
  return bytes;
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

  it('accepts a direct multipart asset with optional fields omitted and preserves its bytes', async () => {
    const path = '/admin/system/assets';
    const bytes = wav(4000);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }), 'kick.wav');
    expect((await call('POST', path, admin.token, form)).status).toBe(400);

    form.set('name', `Kick ${run}`);
    form.set('description', '');
    form.set('bpm', '112');
    form.set('isActive', 'false');
    const { status, data } = await call('POST', path, admin.token, form);
    expect(status).toBe(200);
    try {
      expect(data).toMatchObject({ name: `Kick ${run}`, bpm: 112, isActive: false });
      const file = await call('GET', `/assets/system/${data.id}/file`);
      expect(file.bytes.equals(bytes)).toBe(true);
    } finally {
      await call('DELETE', `${path}/${data.id}`, admin.token);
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
    const bytes = wav(2 * CHUNK + 5);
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
  it('rejects missing or empty preview duration before publishing', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), 'p.wav');
    const upload = () => call('POST', `/projects/${publicId}/upload-preview`, owner.token, form);
    expect((await upload()).status).toBe(400);
    form.set('duration', '');
    expect((await upload()).status).toBe(400);
  });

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

describe('project tempo', () => {
  const tempoOf = async (id: string) => (await call('GET', `/projects/${id}`, owner.token)).data.project.bpm;

  it('keeps a tempo with decimals on create and on save', async () => {
    const created = await call('POST', '/projects', owner.token, { title: `Tempo ${run}`, bpm: 116.5, projectData: { x: 1 } });
    expect(created.status).toBe(201);
    const { id } = created.data.project;
    expect(await tempoOf(id)).toBe(116.5);

    expect((await call('PUT', `/projects/${id}`, owner.token, { bpm: 92.7 })).status).toBe(200);
    expect(await tempoOf(id)).toBe(92.7);
  });

  it('takes every tempo the studio can play and refuses the rest', async () => {
    for (const bpm of [0.1, 320, 999]) {
      expect((await call('PUT', `/projects/${secretId}`, owner.token, { bpm })).status, String(bpm)).toBe(200);
      expect(await tempoOf(secretId)).toBe(bpm);
    }
    for (const bpm of [0, -5, 1000]) {
      expect((await call('PUT', `/projects/${secretId}`, owner.token, { bpm })).status, String(bpm)).toBe(400);
    }
  });
});

/** A small sound in the owner's library. */
async function uploadSound(member: Member): Promise<string> {
  const bytes = new Uint8Array(wav(1000));
  const { assetId } = (
    await call('POST', '/assets/upload/request', member.token, { filename: 's.wav', size: bytes.length, mimeType: 'audio/wav' })
  ).data;
  await call('PUT', `/assets/upload/${assetId}/chunks/0`, member.token, bytes, { 'content-type': 'application/octet-stream' });
  expect((await call('POST', `/assets/upload/complete/${assetId}`, member.token)).status).toBe(200);
  return assetId;
}

const newProject = async (member: Member, body: object = {}) =>
  (await call('POST', '/projects', member.token, { title: `Song ${run}`, projectData: { x: 1 }, ...body })).data.project.id as string;

describe('uploaded sounds of a project', () => {
  const statusFor = async (assetId: string, token: string | null) => (await call('GET', `/assets/${assetId}/file`, token)).status;

  it('are open to listeners exactly while the project is published', async () => {
    const assetId = await uploadSound(owner);
    const id = await newProject(owner, { projectData: { instruments: [{ url: `/api/assets/${assetId}/file` }] } });
    const seen = async () => [await statusFor(assetId, stranger.token), await statusFor(assetId, null)];

    expect(await seen()).toEqual([404, 404]);
    await call('PUT', `/projects/${id}`, owner.token, { isPublic: true });
    expect(await seen()).toEqual([200, 200]);
    await call('PUT', `/projects/${id}`, owner.token, { isPublic: false });
    expect(await seen()).toEqual([404, 404]);

    await call('PUT', `/projects/${id}`, owner.token, { isPublic: true });
    await call('DELETE', `/projects/${id}`, owner.token);
    expect(await seen()).toEqual([404, 404]);
    expect(await statusFor(assetId, owner.token)).toBe(200);
  });

  it('do not open because someone else names them in a public project', async () => {
    const assetId = await uploadSound(owner);
    await newProject(stranger, { isPublic: true, projectData: { url: `/api/assets/${assetId}/file` } });
    expect(await statusFor(assetId, stranger.token)).toBe(404);
    expect(await statusFor(assetId, null)).toBe(404);
  });

  it('are not kept by a listener\'s browser, so unpublishing really closes them', async () => {
    const assetId = await uploadSound(owner);
    await newProject(owner, { isPublic: true, projectData: { url: `/api/assets/${assetId}/file` } });
    const response = await fetch(`${BASE}/assets/${assetId}/file`);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
  });
});

describe('listens', () => {
  const plays = async (id: string) =>
    (await call('GET', `/projects?limit=1000&userId=${owner.id}`, owner.token)).data.projects.find((p: any) => p.id === id).playCount;
  const play = (id: string, token: string | null) => call('POST', `/interactions/projects/${id}/play`, token);

  it('count playing the song, not opening the project', async () => {
    const id = await newProject(owner, { isPublic: true });
    await call('GET', `/projects/${id}`, stranger.token);
    expect(await plays(id)).toBe(0);
    expect((await play(id, stranger.token)).data).toEqual({ plays: 1 });
    expect(await plays(id)).toBe(1);
  });

  it('count each listener once in a while, and never the owner', async () => {
    const id = await newProject(owner, { isPublic: true });
    for (const token of [stranger.token, stranger.token, null, null, owner.token]) expect((await play(id, token)).status).toBe(200);
    expect(await plays(id)).toBe(2);
  });

  it('are refused for a private project', async () => {
    expect((await play(secretId, stranger.token)).status).toBe(404);
  });
});

describe('repeated clicks', () => {
  const received = async (member: Member, type: string) =>
    (await call('GET', '/notifications?limit=100', member.token)).data.notifications.filter((n: any) => n.type === type).length;

  it('like, unlike, like tells the owner once', async () => {
    const [author, fan] = [await register('author'), await register('fan')];
    const id = await newProject(author, { isPublic: true });
    for (let i = 0; i < 5; i++) await call('POST', `/interactions/projects/${id}/like`, fan.token);
    expect(await received(author, 'project_liked')).toBe(1);

    const other = await newProject(author, { isPublic: true });
    await call('POST', `/interactions/projects/${other}/like`, fan.token);
    expect(await received(author, 'project_liked')).toBe(2);
  });

  it('follow, unfollow, follow tells the member once', async () => {
    const [author, fan, second] = [await register('author2'), await register('fan2'), await register('fan3')];
    for (let i = 0; i < 3; i++) await call('POST', `/interactions/users/${author.id}/follow`, fan.token);
    expect(await received(author, 'user_followed')).toBe(1);
    await call('POST', `/interactions/users/${author.id}/follow`, second.token);
    expect(await received(author, 'user_followed')).toBe(2);
  });
});

describe('publishing', () => {
  const load = async (id: string, token: string | null = owner.token) => (await call('GET', `/projects/${id}`, token)).data.project;
  const upload = (id: string) => {
    const form = new FormData();
    form.append('duration', '2');
    form.append('file', new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), 'p.wav');
    return call('POST', `/projects/${id}/upload-preview`, owner.token, form);
  };

  it('remembers when the project was first published', async () => {
    const id = await newProject(owner);
    expect((await load(id)).publishedAt).toBeNull();
    await call('PUT', `/projects/${id}`, owner.token, { isPublic: true });
    const { publishedAt } = await load(id);
    expect(publishedAt).toBeTruthy();
    await call('PUT', `/projects/${id}`, owner.token, { title: 'Other title', isPublic: true });
    expect((await load(id)).publishedAt).toBe(publishedAt);
  });

  it('marks the preview outdated when the music changes, until a new one arrives', async () => {
    const id = await newProject(owner, { isPublic: true });
    const status = async () => (await load(id)).previewAudioStatus;
    await upload(id);
    expect(await status()).toBe('ready');
    await call('PUT', `/projects/${id}`, owner.token, { title: 'Only the title' });
    expect(await status()).toBe('ready');
    await call('PUT', `/projects/${id}`, owner.token, { projectData: { x: 2 } });
    expect(await status()).toBe('outdated');
    await upload(id);
    expect(await status()).toBe('ready');
  });

  it('tells the studio whose project it is and whether the viewer may save it', async () => {
    const id = await newProject(owner, { isPublic: true });
    const author = { id: owner.id, displayName: `owner_${run}` };
    expect(await load(id)).toMatchObject({ canEdit: true, author });
    expect(await load(id, stranger.token)).toMatchObject({ canEdit: false, author });
    expect(await load(id, null)).toMatchObject({ canEdit: false, author });
  });
});

describe('a member\'s own sounds', () => {
  const MB = 1024 * 1024;
  let member: Member;
  let other: Member;
  beforeAll(async () => {
    member = await register('sounds');
    other = await register('neighbour');
  });

  const ask = (filename: string, size: number, who = member) =>
    call('POST', '/assets/upload/request', who.token, { filename, size, mimeType: 'audio/wav' });
  const send = (id: string, bytes: Buffer) =>
    call('PUT', `/assets/upload/${id}/chunks/0`, member.token, new Uint8Array(bytes), { 'content-type': 'application/octet-stream' });
  const finish = (id: string) => call('POST', `/assets/upload/complete/${id}`, member.token);
  const upload = async (filename: string, bytes: Buffer) => {
    const { assetId } = (await ask(filename, bytes.length)).data;
    await send(assetId, bytes);
    return { assetId, done: await finish(assetId) };
  };
  const used = async () => (await call('GET', '/assets/quota', member.token)).data.used_bytes;
  const listed = async () => (await call('GET', '/assets?limit=1000', member.token)).data.assets.map((a: any) => a.id);
  const folder = async (name: string, who = member) => (await call('POST', '/assets/folders', who.token, { name })).data.id;
  const move = (id: string, parentFolderId: string | null) =>
    call('PATCH', `/assets/${id}/move`, member.token, { folderPath: '/', parentFolderId });

  it('take only sound files, by name and by content', async () => {
    for (const name of ['page.html', 'picture.png', 'song.mid']) expect((await ask(name, 100)).status, name).toBe(400);
    const { assetId, done } = await upload('text.wav', Buffer.from('this is not a sound'));
    expect(done.status).toBe(400);
    expect(await listed()).not.toContain(assetId);
    expect(await used()).toBe(0);
  });

  it('take the formats a browser can play', async () => {
    const starts: Record<string, Buffer> = {
      'a.wav': wav(64),
      'a.ogg': Buffer.from('OggS'.padEnd(64)),
      'a.flac': Buffer.from('fLaC'.padEnd(64)),
      'tagged.mp3': Buffer.from('ID3'.padEnd(64)),
      'plain.MP3': Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0]), Buffer.alloc(60)]),
      'a.m4a': Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypM4A '.padEnd(60))]),
      'a.webm': Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60)]),
    };
    for (const [name, bytes] of Object.entries(starts)) {
      const { assetId, done } = await upload(name, bytes);
      expect(done.status, name).toBe(200);
      await call('DELETE', `/assets/${assetId}`, member.token);
    }
  });

  it('have a request limit of their own, wide enough for a whole sample pack', async () => {
    const limit = (r: { headers: Headers }) => Number(r.headers.get('x-ratelimit-limit'));
    const asked = await ask('pack.wav', 64);
    const { assetId } = asked.data;
    const sent = await send(assetId, wav(64));
    const done = await finish(assetId);
    for (const answer of [asked, sent, done]) expect(limit(answer)).toBe(1000);
    expect(limit(await call('GET', '/assets/quota', member.token))).not.toBe(1000);
    await call('DELETE', `/assets/${assetId}`, member.token);
  });

  it('that never arrived are not listed, and give their room back', async () => {
    const { assetId } = (await ask('half.wav', 50 * MB)).data;
    await send(assetId, wav(64));
    expect(await listed()).not.toContain(assetId);
    expect(await used()).toBe(50 * MB); // reserved while it is on its way
    await getDatabase().query("UPDATE user_assets SET updated_at = NOW() - INTERVAL '2 hours' WHERE id = $1", [assetId]);
    expect(await used()).toBe(0);
    expect((await finish(assetId)).status).toBe(404);
  });

  it('are kept when only the last step was lost', async () => {
    const { assetId } = await upload('kept.wav', wav(64));
    await getDatabase().query("UPDATE user_assets SET processing_status = 'uploading', updated_at = NOW() - INTERVAL '2 hours' WHERE id = $1", [assetId]);
    expect(await used()).toBe(64);
    expect(await listed()).toContain(assetId);
    await call('DELETE', `/assets/${assetId}`, member.token);
  });

  it('never go over the limit, even when many are asked for at once', async () => {
    const answers = await Promise.all(Array.from({ length: 7 }, (_, i) => ask(`big${i}.wav`, 200 * MB)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(5);
    expect(await used()).toBe(1000 * MB);
    for (const a of answers) if (a.data.assetId) await call('DELETE', `/assets/${a.data.assetId}`, member.token);
    expect(await used()).toBe(0);
  });

  it('move into a folder of the same member and back out', async () => {
    const { assetId } = await upload('moved.wav', wav(64));
    const mine = await folder('Mine');
    expect((await move(assetId, mine)).data.parent_folder_id).toBe(mine);
    expect((await move(assetId, null)).data.parent_folder_id).toBe(null);
    expect((await move(assetId, await folder('Theirs', other))).status).toBe(400);
    expect((await move(assetId, assetId)).status).toBe(400); // not a folder
  });

  it('a folder does not go into itself, and one that already did can still be deleted', async () => {
    const [outer, inner] = [await folder('Outer'), await folder('Inner')];
    expect((await move(inner, outer)).status).toBe(200);
    expect((await move(outer, outer)).status).toBe(400);
    expect((await move(outer, inner)).status).toBe(400);
    await getDatabase().query('UPDATE user_assets SET parent_folder_id = $1 WHERE id = $2', [inner, outer]);
    expect((await call('DELETE', `/assets/folders/${outer}`, member.token)).status).toBe(200);
    const left = await listed();
    expect(left).not.toContain(outer);
    expect(left).not.toContain(inner);
  });

  it('folder names are checked', async () => {
    for (const name of ['', '   ', 'x'.repeat(300), 5]) {
      expect((await call('POST', '/assets/folders', member.token, { name })).status, String(name)).toBe(400);
    }
    const id = await folder('  Vocals ');
    expect((await call('PATCH', `/assets/${id}/rename`, member.token, { newName: '   ' })).status).toBe(400);
    expect((await call('PATCH', `/assets/${id}/rename`, member.token, { newName: ' Choir ' })).data.filename).toBe('Choir');
  });

  it('tell which of the member\'s projects use them', async () => {
    const { assetId } = await upload('used.wav', wav(64));
    const uses = async (who = member) => call('GET', `/assets/${assetId}/usage`, who.token);
    expect((await uses()).data.projects).toEqual([]);
    const projectData = { instruments: [{ url: `/api/assets/${assetId}/file` }] };
    const { id } = (await call('POST', '/projects', member.token, { title: 'With sound', projectData })).data.project;
    expect((await uses()).data.projects).toEqual([{ id, title: 'With sound' }]);
    expect((await uses(other)).status).toBe(404);
    await call('DELETE', `/projects/${id}`, member.token);
    expect((await uses()).data.projects).toEqual([]);
  });
});

describe('project revisions', () => {
  it('accepts one of two concurrent saves and preserves the winning edit', async () => {
    const { data: { project } } = await call('POST', '/projects', owner.token, {
      title: 'Concurrent save', projectData: { take: 0 },
    });
    const path = `/projects/${project.id}`;
    const saves = await Promise.all([1, 2].map(take =>
      call('PUT', path, owner.token, { title: `Take ${take}`, projectData: { take }, expectedVersion: project.version })
    ));
    expect(saves.map(save => save.status).sort()).toEqual([200, 409]);
    const winner = saves.findIndex(save => save.status === 200) + 1;
    expect(saves.find(save => save.status === 409)?.data.error.code).toBe('PROJECT_VERSION_CONFLICT');
    const next = project.version + 1;
    const current = (await call('GET', path, owner.token)).data.project;
    expect(current).toMatchObject({ version: next, title: `Take ${winner}`, projectData: { take: winner } });
    expect((await call('PUT', path, owner.token, { expectedVersion: -1, projectData: {} })).status).toBe(400);
    expect((await call('PUT', path, owner.token, { description: 'notes' })).data.project.version).toBe(next);
    const retry = await call('PUT', path, owner.token, { expectedVersion: next, projectData: { take: 3 } });
    expect(retry.data.project.version).toBe(next + 1);
  });
});
