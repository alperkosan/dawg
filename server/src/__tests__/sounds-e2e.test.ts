/** What a member does with many sounds and folders at once. Disposable local test API only. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../services/database.js';

const api = process.env.TEST_API_URL;
const local = (url?: string) => !!url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
const MISSING = '00000000-0000-4000-8000-000000000000';
const MB = 1024 * 1024;

type Member = { token: string; id: string };
async function call(who: Member | null, method: string, path: string, body?: object | Uint8Array) {
  const raw = body instanceof Uint8Array;
  const response = await fetch(`${api}/api${path}`, {
    method,
    headers: {
      ...(who && { authorization: `Bearer ${who.token}` }),
      ...(body && { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
    },
    body: body && (raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body)),
  });
  return { status: response.status, data: (await response.json().catch(() => ({}))) as any };
}
async function register(): Promise<Member> {
  const username = 'pack_' + randomUUID().slice(0, 8);
  const { data } = await call(null, 'POST', '/auth/register', { username, email: username + '@studio.test', password: randomUUID() + 'Ab1!' });
  return { token: data.accessToken, id: data.user.id };
}
function wav(size = 64): Uint8Array {
  const bytes = Buffer.alloc(size, 7);
  bytes.write('RIFF', 0);
  bytes.write('WAVEfmt ', 8);
  return new Uint8Array(bytes);
}

describe.runIf(local(api) && local(process.env.DATABASE_URL))('many sounds of a member', () => {
  let member: Member, other: Member;
  const ask = (filename: string, size = 64, parentFolderId: string | null = null, who = member) =>
    call(who, 'POST', '/assets/upload/request', { filename, size, mimeType: 'audio/wav', parentFolderId });
  const upload = async (filename: string, parentFolderId: string | null = null, who = member): Promise<string> => {
    const { assetId } = (await ask(filename, 64, parentFolderId, who)).data;
    await call(who, 'PUT', `/assets/upload/${assetId}/chunks/0`, wav());
    expect((await call(who, 'POST', `/assets/upload/complete/${assetId}`)).status).toBe(200);
    return assetId;
  };
  const folder = async (name: string, parentFolderId: string | null = null, who = member): Promise<string> =>
    (await call(who, 'POST', '/assets/folders', { name, parentFolderId })).data.id;
  const list = async (who = member) => (await call(who, 'GET', '/assets?limit=1000')).data.assets as any[];
  const used = async (who = member) => (await call(who, 'GET', '/assets/quota')).data.used_bytes as number;
  const remove = (ids: string[], who = member) => call(who, 'POST', '/assets/delete', { ids });
  const move = (ids: string[], parentFolderId: string | null, who = member) => call(who, 'POST', '/assets/move', { ids, parentFolderId });
  /** Records without files, as many as a large pack has */
  const many = (count: number, parent: string | null, size = 1000) => getDatabase().query(
    `INSERT INTO user_assets (user_id, filename, original_filename, file_size, mime_type, storage_key, storage_url, parent_folder_id, processing_status)
     SELECT $1, n || '.wav', n || '.wav', $4::int, 'audio/wav', 'user-assets/none/' || n || '/a.wav', '/x', $2, 'completed' FROM generate_series(1, $3::int) n`,
    [member.id, parent, count, size]);

  beforeAll(async () => { [member, other] = [await register(), await register()]; });
  beforeEach(async () => { await getDatabase().query('DELETE FROM user_assets WHERE user_id = ANY($1::uuid[])', [[member.id, other.id]]); });
  afterAll(async () => {
    await getDatabase().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[member.id, other.id]]);
    await closeDatabase();
  });

  it('are all listed, page after page, with their real number', async () => {
    await many(1203, null);
    const seen = new Set<string>();
    for (let offset = 0; offset < 1203; offset += 500) {
      const { data } = await call(member, 'GET', `/assets?limit=500&offset=${offset}`);
      expect(data.total).toBe(1203);
      data.assets.forEach((a: any) => seen.add(a.id));
    }
    expect(seen.size).toBe(1203); // none twice and none left out, though all arrived at once
    expect((await call(member, 'GET', '/assets?offset=5000')).data).toMatchObject({ assets: [], total: 1203 });
    expect((await call(other, 'GET', '/assets')).data.total).toBe(0);
  });

  it('a whole pack is deleted in one go, its files and its room too', async () => {
    const pack = await folder('Pack'), kicks = await folder('Kicks', pack);
    const real = await upload('kick.wav', kicks);
    const kept = await upload('kept.wav');
    await many(800, kicks);
    expect(await used()).toBe(800 * 1000 + 128);
    const { status, data } = await remove([pack]);
    expect([status, data.done, data.failed]).toEqual([200, [pack], []]);
    expect(data.quota.used_bytes).toBe(64);
    expect((await list()).map((a) => a.id)).toEqual([kept]);
    expect((await call(member, 'GET', `/assets/${real}/file`)).status).toBe(404);
    expect((await fetch(`${api}/api/assets/${kept}/file`, { headers: { authorization: `Bearer ${member.token}` } })).status).toBe(200);
  });

  it('what is not there, or belongs to somebody else, is named and stops nothing', async () => {
    const mine = await upload('mine.wav');
    const theirs = await upload('theirs.wav', null, other);
    const theirFolder = await folder('Theirs', null, other);
    const { data } = await remove([mine, theirs, theirFolder, MISSING]);
    expect(data.done).toEqual([mine]);
    expect(data.failed).toEqual([theirs, theirFolder, MISSING].map((id) => ({ id, code: 'NOT_FOUND' })));
    expect(await used(other)).toBe(64);
    expect(await list(other)).toHaveLength(2);
  });

  it('an upload on its way into a deleted folder gives its room back', async () => {
    const pack = await folder('Pack');
    const { assetId } = (await ask('half.wav', 50 * MB, pack)).data;
    await call(member, 'PUT', `/assets/upload/${assetId}/chunks/0`, wav());
    await remove([pack]);
    expect(await used()).toBe(0);
    expect((await call(member, 'PUT', `/assets/upload/${assetId}/chunks/1`, wav())).status).toBe(404);
  });

  it('tell how much would go, and which projects would fall silent', async () => {
    const pack = await folder('Pack'), kicks = await folder('Kicks', pack);
    const inside = await upload('kick.wav', kicks), loose = await upload('loose.wav');
    const project = async (title: string, sound: string, who = member) => (await call(who, 'POST', '/projects', {
      title, projectData: { instruments: [{ url: `/api/assets/${sound}/file` }, { url: `/api/assets/${MISSING}/file` }] },
    })).data.project.id as string;
    const a = await project('With the kick', inside);
    await project('Without', MISSING);
    await project('Of a neighbour', inside, other);
    const usage = async (ids: string[], who = member) => (await call(who, 'POST', '/assets/usage', { ids })).data;
    expect(await usage([pack])).toEqual({ sounds: 1, bytes: 64, projects: [{ id: a, title: 'With the kick', inTrash: false }] });
    expect(await usage([pack, inside, loose])).toMatchObject({ sounds: 2, bytes: 128, projects: [{ id: a }] });
    expect(await usage([loose])).toMatchObject({ sounds: 1, projects: [] });
    expect(await usage([pack, loose], other)).toEqual({ sounds: 0, bytes: 0, projects: [] });
    await call(member, 'DELETE', `/projects/${a}`);
    expect((await usage([pack])).projects).toEqual([{ id: a, title: 'With the kick', inTrash: true }]); // it can be taken back
  });

  it('move together; what cannot go there is named', async () => {
    const [drums, loops, oldKicks] = [await folder('Drums'), await folder('Loops'), await folder('Kicks')];
    const kicks = await folder('kicks', drums);
    const [sound, inLoops] = [await upload('a.wav'), await upload('b.wav', loops)];
    const theirs = await upload('theirs.wav', null, other);
    const { data } = await move([sound, loops, inLoops, drums, oldKicks, theirs], drums);
    expect(data.done).toEqual([sound, loops, inLoops]);
    expect(data.failed).toEqual([
      { id: drums, code: 'INTO_ITSELF' }, { id: oldKicks, code: 'NAME_TAKEN' }, { id: theirs, code: 'NOT_FOUND' },
    ]);
    const parents = Object.fromEntries((await list()).map((a) => [a.id, a.parent_folder_id]));
    // The sound in Loops came along with it and is still in there
    expect(parents).toMatchObject({ [sound]: drums, [loops]: drums, [inLoops]: loops, [drums]: null, [oldKicks]: null, [kicks]: drums });
    expect((await move([drums], kicks)).data.failed).toEqual([{ id: drums, code: 'INTO_ITSELF' }]);
    expect((await move([sound], null)).data).toEqual({ done: [sound], failed: [] });
    for (const target of [MISSING, sound, await folder('Theirs', null, other)]) {
      const refused = await move([loops], target);
      expect([refused.status, refused.data.error.code]).toEqual([404, 'FOLDER_GONE']);
    }
  });

  it('a folder name is there once in each place', async () => {
    const drums = await folder('Drums');
    const again = await call(member, 'POST', '/assets/folders', { name: ' drums ' });
    expect([again.status, again.data.error.code]).toEqual([409, 'NAME_TAKEN']);
    const inside = await folder('Drums', drums);
    expect(inside).toBeTruthy();
    const loops = await folder('Loops');
    const rename = (id: string, newName: string) => call(member, 'PATCH', `/assets/${id}/rename`, { newName });
    expect((await rename(loops, 'DRUMS')).data.error.code).toBe('NAME_TAKEN');
    expect((await rename(drums, 'DRUMS')).status).toBe(200); // its own name, written differently
    expect((await call(member, 'PATCH', `/assets/${inside}/move`, { parentFolderId: null })).data.error.code).toBe('NAME_TAKEN');
    expect((await rename(await upload('a.wav'), 'Loops')).status).toBe(200); // a sound may share a name
    const twice = await Promise.all([1, 2, 3].map(() => call(member, 'POST', '/assets/folders', { name: 'At once' })));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  it('a folder goes where it was asked to, or nowhere', async () => {
    for (const parentFolderId of [MISSING, await folder('Theirs', null, other), await upload('a.wav')]) {
      expect((await call(member, 'POST', '/assets/folders', { name: 'Lost', parentFolderId })).data.error.code).toBe('FOLDER_GONE');
      expect((await ask('lost.wav', 64, parentFolderId)).data.error.code).toBe('FOLDER_GONE');
      expect((await call(member, 'POST', '/assets/folders/paths', { paths: [['Lost']], parentFolderId })).data.error.code).toBe('FOLDER_GONE');
    }
    expect(await used()).toBe(64);
  });

  it('the folders of a pack are made once and found again', async () => {
    const home = await folder('Packs');
    const ensure = async (paths: string[][]) => (await call(member, 'POST', '/assets/folders/paths', { paths, parentFolderId: home })).data.ids as string[];
    const [kicks, root, deep] = await ensure([['Trap', 'Kicks'], ['Trap'], ['Trap', 'Loops', '90 BPM']]);
    const folders = Object.fromEntries((await list()).map((a) => [a.id, a]));
    expect(Object.values(folders).map((f: any) => f.filename).sort()).toEqual(['90 BPM', 'Kicks', 'Loops', 'Packs', 'Trap']);
    expect(folders[kicks].parent_folder_id).toBe(root);
    expect(folders[root].parent_folder_id).toBe(home);
    expect(folders[folders[deep].parent_folder_id].filename).toBe('Loops');
    expect((await ensure([['trap', 'KICKS'], ['Trap', 'Snares']]))[0]).toBe(kicks);
    expect(await list()).toHaveLength(6);
    // macOS hands out "Ö" in two characters
    const [composed] = await ensure([['\u00d6zel']]);
    expect(await ensure([['O\u0308zel']])).toEqual([composed]);
    expect((await call(other, 'POST', '/assets/folders/paths', { paths: [['x']], parentFolderId: home })).status).toBe(404);
    for (const paths of [[], [[]], [['']], [['x'.repeat(300)]]]) {
      expect((await call(member, 'POST', '/assets/folders/paths', { paths })).status).toBe(400);
    }
  });

  it('are known again by what is in them', async () => {
    const sha256 = 'a1'.repeat(32);
    const request = { filename: 'O\u0308zel.wav', size: 64, mimeType: 'audio/wav' };
    const { assetId } = (await call(member, 'POST', '/assets/upload/request', { ...request, sha256 })).data;
    await call(member, 'PUT', `/assets/upload/${assetId}/chunks/0`, wav());
    await call(member, 'POST', `/assets/upload/complete/${assetId}`);
    expect(await list()).toMatchObject([{ id: assetId, filename: '\u00d6zel.wav', file_size: 64, metadata: { sha256 } }]);
    expect((await call(member, 'POST', '/assets/upload/request', { ...request, sha256: 'not a hash' })).status).toBe(400);
  });

  it('say that the room is used up in a way the client can tell apart', async () => {
    const answer = await ask('a.wav', 200 * MB);
    for (let i = 0; i < 4; i++) await ask(`${i}.wav`, 200 * MB);
    expect(answer.status).toBe(200);
    const full = await ask('more.wav', 200 * MB);
    expect([full.status, full.data.error.code]).toEqual([400, 'STORAGE_FULL']);
  });

  it('a malformed id is a mistake of the caller, never of the server', async () => {
    const asks: [string, string, object?][] = [
      ['DELETE', '/assets/nope'], ['DELETE', '/assets/folders/nope'], ['GET', '/assets/folders?parentFolderId=nope'], ['GET', '/assets?parentFolderId=nope'],
      ['PATCH', '/assets/nope/rename', { newName: 'a' }], ['PATCH', '/assets/nope/move', { parentFolderId: null }], ['PATCH', `/assets/${MISSING}/move`, { parentFolderId: 'nope' }],
      ['POST', '/assets/folders', { name: 'a', parentFolderId: 'nope' }], ['POST', '/assets/move', { ids: [MISSING], parentFolderId: 'nope' }],
      ...['delete', 'usage', 'move'].flatMap((path): [string, string, object][] => [
        ['POST', `/assets/${path}`, { ids: ['nope'] }], ['POST', `/assets/${path}`, { ids: [] }], ['POST', `/assets/${path}`, { ids: Array(1001).fill(MISSING) }],
      ]),
    ];
    for (const [method, path, body] of asks) expect((await call(member, method, path, body)).status, `${method} ${path}`).toBe(400);
    for (const [method, path, body] of asks) expect((await call(null, method, path, body)).status, `${method} ${path}`).toBe(401);
  });
});
