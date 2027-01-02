/**
 * What the screens of Media, the preset library, sign in and the admin panel ask the server,
 * at the edges: a stale screen, a wrong id, too much text, somebody else's things, many at once.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const BASE = `${process.env.TEST_API_URL}/api`;
const MISSING = '00000000-0000-4000-8000-000000000000';

async function call(method: string, path: string, token?: string | null, body?: unknown, cookie?: string) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(token && { authorization: `Bearer ${token}` }),
      ...(cookie && { cookie }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: any = await response.json().catch(() => ({}));
  const set = response.headers.get('set-cookie') || '';
  return { status: response.status, data, code: data.error?.code, cookie: set.split(';')[0] };
}

interface Member { id: string; token: string; cookie: string; email: string; username: string }
const password = 'MediaTest123!';
const ids: string[] = [];
async function member(): Promise<Member> {
  const name = `m_${randomUUID().slice(0, 8)}`;
  const answer = await call('POST', '/auth/register', null, { email: `${name}@media.test`, username: name, password });
  expect(answer.status).toBe(200);
  ids.push(answer.data.user.id);
  return { id: answer.data.user.id, token: answer.data.accessToken, cookie: answer.cookie, email: `${name}@media.test`, username: name };
}

let ada: Member, can: Member, admin: Member;
let song: string;

beforeAll(async () => {
  [ada, can, admin] = [await member(), await member(), await member()];
  await getDatabase().query("INSERT INTO user_roles (user_id, role_type) VALUES ($1, 'admin') ON CONFLICT DO NOTHING", [admin.id]);
  await getDatabase().query("DELETE FROM user_roles WHERE user_id = ANY($1::uuid[]) AND role_type = 'admin'", [[ada.id, can.id]]);
  song = (await call('POST', '/projects', ada.token, { title: `100%_Gece ${ada.username}`, bpm: 87.5, keySignature: 'F#m', isPublic: true, projectData: { x: 1 } })).data.project.id;
});
afterAll(async () => {
  await getDatabase().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
  await closeDatabase();
});

describe('signing in', () => {
  it('names what is wrong with a code, so the screen can say it in its language', async () => {
    const taken = (body: object) => call('POST', '/auth/register', null, { email: 'x@media.test', username: 'somebody_new', password, ...body });
    expect(await taken({ email: ada.email.toUpperCase() })).toMatchObject({ status: 409, code: 'EMAIL_TAKEN' });
    expect(await taken({ username: ada.username.toUpperCase() })).toMatchObject({ status: 409, code: 'USERNAME_TAKEN' });
    expect(await taken({ password: 'short' })).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await taken({ email: `${'a'.repeat(300)}@media.test` })).toMatchObject({ status: 400 });
    expect(await call('POST', '/auth/login', null, { email: ada.email, password: 'wrong' })).toMatchObject({ status: 401, code: 'WRONG_CREDENTIALS' });
    expect(await call('POST', '/auth/login', null, { email: 'nobody@media.test', password })).toMatchObject({ status: 401, code: 'WRONG_CREDENTIALS' });
  });

  it('two people asking for one name at the same moment do not break the server', async () => {
    const name = `t_${randomUUID().slice(0, 8)}`;
    const answers = await Promise.all([1, 2].map((n) => call('POST', '/auth/register', null, { email: `${name}${n}@media.test`, username: name, password })));
    for (const { data } of answers) if (data.user) ids.push(data.user.id);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(answers.find((a) => a.status === 409)!.code).toBe('USERNAME_TAKEN');
  });

  it('does not mind capitals or a space in the email', async () => {
    const answer = await call('POST', '/auth/login', null, { email: ` ${ada.email.toUpperCase()} `, password });
    expect(answer.status).toBe(200);
    expect(answer.data.user.id).toBe(ada.id);
  });

  it('two tabs can renew with the same cookie, which then soon runs out', async () => {
    const { cookie } = await call('POST', '/auth/login', null, { email: can.email, password });
    const tabs = await Promise.all([1, 2].map(() => call('POST', '/auth/refresh', null, undefined, cookie)));
    expect(tabs.map((a) => a.status)).toEqual([200, 200]);
    expect(tabs[0].data.userId).toBe(can.id);
    expect(tabs[0].cookie).not.toBe(tabs[1].cookie);
    await getDatabase().query("UPDATE sessions SET expires_at = expires_at - INTERVAL '31 seconds' WHERE refresh_token = $1", [cookie.split('=')[1]]);
    expect(await call('POST', '/auth/refresh', null, undefined, cookie)).toMatchObject({ status: 401, code: 'SESSION_OVER' });
    expect((await call('POST', '/auth/refresh', null, undefined, tabs[0].cookie)).status).toBe(200);
  });

  it('signing out ends the session although the access token has run out', async () => {
    const { cookie } = await call('POST', '/auth/login', null, { email: can.email, password });
    const renewed = await call('POST', '/auth/refresh', null, undefined, cookie);
    expect((await call('POST', '/auth/logout', 'run-out', undefined, renewed.cookie)).status).toBe(200);
    for (const old of [cookie, renewed.cookie]) expect((await call('POST', '/auth/refresh', null, undefined, old)).status).toBe(401);
  });

  it('a deactivated member is told so, and cannot go on with an old token', async () => {
    const gone = await member();
    await getDatabase().query('UPDATE users SET is_active = false WHERE id = $1', [gone.id]);
    expect(await call('POST', '/auth/login', null, { email: gone.email, password })).toMatchObject({ status: 401, code: 'ACCOUNT_INACTIVE' });
    expect((await call('GET', '/auth/me', gone.token)).status).toBe(401);
  });
});

describe('liking and following', () => {
  it('do what the button said, however often and from however old a screen', async () => {
    const like = (liked: boolean) => call('POST', `/interactions/projects/${song}/like`, can.token, { liked });
    for (const wanted of [true, true, false, false, true]) {
      expect((await like(wanted)).data).toEqual({ liked: wanted, likeCount: wanted ? 1 : 0 });
    }
    const follow = (following: boolean) => call('POST', `/interactions/users/${ada.id}/follow`, can.token, { following });
    for (const wanted of [true, true, false, true]) {
      expect((await follow(wanted)).data).toMatchObject({ isFollowing: wanted, followerCount: wanted ? 1 : 0 });
    }
    const told = (await call('GET', '/notifications?limit=100', ada.token)).data.notifications.map((n: any) => n.type);
    expect(told.filter((type: string) => type === 'project_liked' || type === 'user_followed').sort()).toEqual(['project_liked', 'user_followed']);
  });

  it('many at the same moment leave one like', async () => {
    const answers = await Promise.all(Array.from({ length: 8 }, () => call('POST', `/interactions/projects/${song}/like`, can.token, { liked: true })));
    expect(answers.every((a) => a.status === 200)).toBe(true);
    expect(answers.at(-1)!.data.likeCount).toBe(1);
  });
});

describe('the feed', () => {
  it('is searched as a whole, not only its first page, and takes signs literally', async () => {
    const found = async (search: string) =>
      (await call('GET', `/feed?limit=1&search=${encodeURIComponent(search)}`)).data;
    for (const search of [ada.username, `@${ada.username.toUpperCase()}`, '100%_gece']) {
      const { projects, pagination } = await found(search);
      expect(projects.map((p: any) => p.id)).toEqual([song]);
      expect(pagination).toMatchObject({ total: 1, hasMore: false });
    }
    expect((await found('87.5 bpm')).projects).toHaveLength(1);
    expect((await found('100x_gece')).projects).toEqual([]);
    expect((await call('GET', `/feed?search=${'x'.repeat(101)}`)).status).toBe(400);
  });
});

describe('comments', () => {
  const at = () => `/interactions/projects/${song}/comments`;
  it('refuse what cannot be kept with 400, and the owner of the song may take one down', async () => {
    for (const content of ['', '   ', 'x'.repeat(5001), 'zero\u0000byte']) {
      expect((await call('POST', at(), can.token, { content })).status).toBe(400);
    }
    const { comment } = (await call('POST', at(), can.token, { content: 'x'.repeat(5000) })).data;
    expect((await call('POST', at(), can.token, { content: 'a', parentId: MISSING })).status).toBe(404);
    expect((await call('DELETE', `/interactions/comments/${comment.id}`, admin.token)).status).toBe(403);
    expect((await call('DELETE', `/interactions/comments/${comment.id}`, ada.token)).data.commentCount).toBe(0);
    expect((await call('DELETE', `/interactions/comments/${comment.id}`, ada.token)).status).toBe(404);
    for (const path of ['/interactions/comments/x', '/notifications/x', '/playlists/x', '/presets/x']) {
      expect((await call('DELETE', path, can.token)).status).toBe(400);
    }
  });
});

describe('playlists', () => {
  it('can be renamed and deleted by their owner only', async () => {
    const { playlist } = (await call('POST', '/playlists', can.token, { name: 'Gece' })).data;
    const at = `/playlists/${playlist.id}`;
    expect((await call('PATCH', at, ada.token, { name: 'mine' })).status).toBe(404);
    expect((await call('PATCH', at, can.token, { name: ' ' })).status).toBe(400);
    expect((await call('PATCH', at, can.token, { name: 'x'.repeat(121) })).status).toBe(400);
    expect((await call('PATCH', at, can.token, { name: ' Sabah ' })).data.playlist.name).toBe('Sabah');
    expect((await call('GET', '/playlists', can.token)).data.playlists.map((p: any) => p.name)).toEqual(['Sabah']);
    expect((await call('DELETE', at, ada.token)).status).toBe(404);
    expect((await call('DELETE', at, can.token)).status).toBe(200);
    expect((await call('GET', '/playlists', can.token)).data.playlists).toEqual([]);
  });
});

describe('the preset library', () => {
  const upload = async (by: Member, body: object = {}) =>
    (await call('POST', '/presets', by.token, { name: 'Bas', presetType: 'instrument', engineType: 'zenith', presetData: { wave: 'saw' }, ...body })).data.preset.id as string;
  const list = async (by: Member | null, query = '') => (await call('GET', `/presets?limit=1000${query}`, by?.token)).data.presets;

  it('keeps a private preset out of everybody else\'s list, and out of their reach', async () => {
    const hidden = await upload(ada, { isPublic: false });
    const sees = async (by: Member | null, query = '') => (await list(by, query)).some((p: any) => p.id === hidden);
    expect(await sees(ada, `&userId=${ada.id}`)).toBe(true);
    expect(await sees(admin)).toBe(true);
    for (const by of [null, can]) for (const query of ['', '&public=false', `&userId=${ada.id}`]) expect(await sees(by, query)).toBe(false);
    expect((await call('POST', `/presets/${hidden}/rate`, can.token, { rating: 1 })).status).toBe(403);
    expect((await call('POST', `/presets/${hidden}/download`, can.token)).status).toBe(403);
  });

  it('takes a preset without category and genre, as the form sends one', async () => {
    const sent = await call('POST', '/presets', ada.token, {
      name: ' Karanlık Bas ', description: '', presetType: 'instrument', engineType: 'zenith', category: null, genre: null, tags: ['gece'], presetData: {},
    });
    expect(sent.status).toBe(201);
    expect(sent.data.preset.name).toBe('Karanlık Bas');
    // Part of a word, while somebody is still typing
    expect((await list(null, `&search=${encodeURIComponent('karanl')}`)).map((p: any) => p.id)).toContain(sent.data.preset.id);
  });

  it('answers a rating and a download with the new numbers, and a list without the sounds', async () => {
    const id = await upload(ada);
    expect((await call('POST', `/presets/${id}/rate`, can.token, { rating: 4 })).data).toEqual({ rating: 4, ratingAvg: 4, ratingCount: 1 });
    expect((await call('POST', `/presets/${id}/rate`, can.token, { rating: 2 })).data).toMatchObject({ ratingAvg: 2, ratingCount: 1 });
    for (let i = 0; i < 2; i++) {
      expect((await call('POST', `/presets/${id}/download`, can.token)).data.preset).toMatchObject({ downloadsCount: 1, presetData: { wave: 'saw' } });
    }
    const mine = (await call('GET', '/presets/downloads/me', can.token)).data;
    expect(mine.presets[0]).toMatchObject({ id, ratingAvg: 2, userName: ada.username });
    expect(mine.pagination).toMatchObject({ total: 1, hasMore: false });
    for (const preset of [mine.presets[0], ...(await list(ada))]) expect(preset).not.toHaveProperty('presetData');
  });

  it('lets the member who uploaded one delete it, and nobody else', async () => {
    const id = await upload(ada);
    expect((await call('DELETE', `/presets/${id}`, can.token)).status).toBe(403);
    expect((await call('DELETE', `/presets/${id}`, ada.token)).status).toBe(200);
    expect((await call('DELETE', `/presets/${id}`, ada.token)).status).toBe(404);
  });

  it('refuses an order with SQL in it, and pages that do not exist', async () => {
    for (const query of [`sortBy=${encodeURIComponent('name; SELECT 1')}`, `sortOrder=${encodeURIComponent('desc, (SELECT 1)')}`, 'page=-1', 'page=x', 'limit=-5', 'userId=x']) {
      expect((await call('GET', `/presets?${query}`)).status).toBe(400);
    }
  });

  it('an admin deletes many in one request', async () => {
    const many = [await upload(ada), await upload(can)];
    expect((await call('POST', '/presets/admin/delete', ada.token, { ids: many })).status).toBe(403);
    const { data } = await call('POST', '/presets/admin/delete', admin.token, { ids: [...many, MISSING] });
    expect(data.done.sort()).toEqual([...many].sort());
    expect(data.failed).toEqual([{ id: MISSING, code: 'NOT_FOUND' }]);
  });
});

describe('the library of the studio, in the admin panel', () => {
  const pack = async (name: string) => (await call('POST', '/admin/system/packs', admin.token, { name, slug: `p-${randomUUID()}`, categoryId: '' })).data;
  async function sound(packId?: string): Promise<string> {
    const { rows } = await getDatabase().query(
      `INSERT INTO system_assets (name, filename, storage_key, storage_url, file_size, mime_type, pack_id) VALUES ('Kick', 'k.wav', 'none', 'none', 1, 'audio/wav', $1) RETURNING id`,
      [packId ?? null]);
    return rows[0].id;
  }

  it('says what is wrong with a pack instead of failing', async () => {
    const first = await pack('Bir'), second = await pack('İki');
    expect(await call('POST', '/admin/system/packs', admin.token, { name: 'x', slug: first.slug })).toMatchObject({ status: 409, code: 'SLUG_TAKEN' });
    expect(await call('PUT', `/admin/system/packs/${second.id}`, admin.token, { slug: first.slug })).toMatchObject({ status: 409, code: 'SLUG_TAKEN' });
    for (const wrong of [{ name: '' }, { slug: 'a b' }, { categoryId: 'x' }, { categoryId: MISSING }, { price: -1 }, { name: 'x'.repeat(256) }]) {
      expect((await call('PUT', `/admin/system/packs/${first.id}`, admin.token, wrong)).status).toBe(400);
    }
    expect((await call('PUT', `/admin/system/packs/${MISSING}`, admin.token, { name: 'x' })).status).toBe(404);
    expect((await call('PUT', `/admin/system/packs/${first.id}`, admin.token, { slug: `${first.slug}-2`, isActive: false })).data.slug).toBe(`${first.slug}-2`);
    expect((await call('GET', `/assets/system/packs/${first.id}`)).status).toBe(404);
    expect((await call('GET', `/assets/system/packs/${second.id}`)).status).toBe(200);
  });

  it('a sound can change its pack, leave it, and lose its tempo and key', async () => {
    const home = await pack('Ev'), id = await sound();
    const change = (body: object) => call('PUT', `/admin/system/assets/${id}`, admin.token, body);
    expect((await change({ packId: home.id, bpm: 90, keySignature: 'F#m' })).data).toMatchObject({ packName: 'Ev', bpm: 90 });
    await call('PUT', `/admin/system/packs/${home.id}`, admin.token, { name: 'Yeni Ev' });
    expect((await call('GET', `/assets/system/${id}`)).data.packName).toBe('Yeni Ev');
    expect((await call('GET', `/assets/system/packs/${home.id}`)).data.assetCount).toBe(1);
    const cleared = (await change({ packId: '', bpm: null, keySignature: null })).data;
    expect([cleared.packId, cleared.packName, cleared.bpm, cleared.keySignature]).toEqual([null, null, undefined, null]);
    for (const wrong of [{ name: '' }, { keySignature: 'longer than ten' }, { packId: MISSING }, { bpm: 1e12 }]) expect((await change(wrong)).status).toBe(400);
    await getDatabase().query('DELETE FROM system_assets WHERE id = $1', [id]);
  });

  it('many packs go in one request; one that still holds sounds stays and is named', async () => {
    const empty = await pack('Boş'), full = await pack('Dolu'), id = await sound(full.id);
    const { data } = await call('POST', '/admin/system/packs/delete', admin.token, { ids: [empty.id, full.id, MISSING] });
    expect(data).toEqual({ done: [empty.id], failed: [{ id: full.id, code: 'PACK_NOT_EMPTY' }, { id: MISSING, code: 'NOT_FOUND' }] });
    expect(await call('DELETE', `/admin/system/packs/${full.id}`, admin.token)).toMatchObject({ status: 409, code: 'PACK_NOT_EMPTY' });
    await getDatabase().query('DELETE FROM system_assets WHERE id = $1', [id]);
    expect((await call('DELETE', `/admin/system/packs/${full.id}`, admin.token)).status).toBe(200);
  });

  it('a category with a slug that is taken is refused', async () => {
    const [one, two] = (await call('GET', '/assets/system/categories')).data.categories;
    const change = (body: object) => call('PUT', `/admin/system/categories/${one.id}`, admin.token, body);
    expect(await change({ slug: two.slug })).toMatchObject({ status: 409, code: 'SLUG_TAKEN' });
    expect((await change({ name: '' })).status).toBe(400);
    expect((await change({ description: one.description })).data.slug).toBe(one.slug);
  });

  it('a sound for members asks a visitor to sign in, also for its description', async () => {
    const id = await sound();
    await getDatabase().query('UPDATE system_assets SET is_premium = true WHERE id = $1', [id]);
    expect((await call('GET', `/assets/system/${id}`)).status).toBe(401);
    expect((await call('GET', `/assets/system/${id}`, can.token)).status).toBe(200);
    expect((await call('POST', `/assets/system/${id}/usage`, can.token, { usageType: 'eaten' })).status).toBe(400);
    expect((await call('POST', `/assets/system/${MISSING}/usage`, can.token, { usageType: 'loaded' })).status).toBe(404);
    await getDatabase().query('DELETE FROM system_assets WHERE id = $1', [id]);
  });
});

describe('the co-producer', () => {
  it('takes a song that nothing is known about, and a tempo with decimals', async () => {
    for (const body of [undefined, {}, { bpm: null, key: null }, { bpm: 92.4, key: 'F', tags: [] }]) {
      expect((await call('POST', '/co-producer/suggestions', null, body)).status).toBe(200);
    }
    expect((await call('POST', '/co-producer/suggestions', null, { bpm: 'fast' })).status).toBe(400);
    expect((await call('POST', '/co-producer/generate', can.token, {})).status).toBe(400);
  });
});

it('a member cannot spend the paid AI credits', async () => {
  const { data } = await call('POST', '/co-producer/generate', can.token, { prompt: 'a dark pad' });
  expect(data).toMatchObject({ mock: true, serviceError: 'AI sounds are not open to members yet' });
});

describe('the addresses in the client', () => {
  it('all exist on the server', async () => {
    // A variable, so that the compiler of the server does not follow it into the client
    const file = pathToFileURL(path.resolve('../client/src/services/api.js')).href;
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const { apiClient } = await import(file);
    vi.stubGlobal('localStorage', undefined);

    const missing: string[] = [], asked = new Set<string>();
    apiClient.request = async (endpoint: string, { method = 'GET' } = {}) => {
      const { status, data } = await call(method, endpoint, null, method === 'GET' || method === 'DELETE' ? undefined : {});
      asked.add(`${method} ${endpoint}`);
      // Fastify answers so when it knows no such route; "Project not found" looks different
      if (status === 404 && /^Route /.test(data.message)) missing.push(`${method} ${endpoint}`);
      return data;
    };
    const own = ['constructor', 'request', 'getToken', 'showToast', 'renewToken'];
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(apiClient)).filter((name) => !own.includes(name) && !name.startsWith('_'));
    const words: Record<string, string> = { changeProjects: 'trash', getInteractions: 'liked' };
    for (const name of methods) await apiClient[name](words[name] || MISSING, MISSING, MISSING);
    // The pieces of files go past the client, see lib/services/uploadService.js
    for (const pieces of ['/assets/upload/ID/chunks/0', '/assets/admin/system/assets/upload/ID/chunks/0', '/projects/ID/preview/chunks/0', '/projects/data/ID/chunks/0']) {
      await apiClient.request(pieces.replace('ID', MISSING), { method: 'PUT' });
    }
    await apiClient.request(`/projects/${MISSING}/preview/complete`, { method: 'POST' });
    expect(missing).toEqual([]);
    expect(asked.size).toBeGreaterThan(50);
  });
});
