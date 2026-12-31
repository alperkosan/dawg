import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api.js';
import { projectService } from '@/services/projectService';
import * as uploads from '@/lib/services/uploadService';
import { forgetSounds, soundsOutside } from '@/lib/project/projectSounds';

const sound = (letter, size = 90_000) => `data:audio/ogg;base64,${letter.repeat(size)}`;
const project = (over) => ({ metadata: {}, instruments: [], audio_assets: [], ...over });

beforeEach(() => {
  forgetSounds();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('sounds that lie in the project', () => {
  it('become files of the user; the same one is stored once, small ones and addresses stay', async () => {
    const store = vi.spyOn(apiClient, 'requestUpload').mockImplementation(async () => ({ assetId: `id-${store.mock.calls.length}` }));
    vi.spyOn(apiClient, 'completeUpload').mockImplementation(async (id) => ({ id }));
    vi.stubGlobal('XMLHttpRequest', class {
      upload = { addEventListener() {} }; on = {};
      addEventListener(type, f) { this.on[type] = f; } open() {} setRequestHeader() {}
      send() { this.status = 200; this.responseText = '{}'; this.on.load(); }
    });
    const before = project({
      audio_assets: [{ id: 'a', name: 'Vocal.ogg', url: sound('A') }, { id: 'b', name: 'Kick', url: 'https://x/kick.wav' }, { id: 'c', url: sound('C', 40) }],
      instruments: [{ id: 'i', name: 'Vox', url: sound('A') }, { id: 'j', name: 'Keys', multiSamples: [{ url: sound('B'), midi: 60 }] }],
    });
    const after = await soundsOutside(before);
    const at = (id) => `${apiClient.baseURL}/assets/${id}/file`;
    expect(after.audio_assets.map((a) => a.url)).toEqual([at('id-1'), 'https://x/kick.wav', sound('C', 40)]);
    expect(after.instruments[0].url).toBe(at('id-1'));
    expect(after.instruments[1].multiSamples).toEqual([{ url: at('id-2'), midi: 60 }]);
    expect(store.mock.calls.map(([f]) => [f.filename, f.mimeType, f.size])).toEqual([['Vocal.ogg', 'audio/ogg', 67500], ['Keys.ogg', 'audio/ogg', 67500]]);
    expect(before.audio_assets[0].url).toBe(sound('A')); // the open project plays on
    await soundsOutside(before);
    expect(store).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('stay in the project when they cannot be stored, such as with a full account', async () => {
    vi.spyOn(apiClient, 'requestUpload').mockRejectedValue(new Error('Storage quota exceeded'));
    const full = project({ audio_assets: [{ id: 'a', url: sound('A') }] });
    expect((await soundsOutside(full)).audio_assets).toEqual(full.audio_assets);
  });

  it('are not sent again with every save while the storage refuses them', async () => {
    const ask = vi.spyOn(apiClient, 'requestUpload').mockRejectedValue(new Error('Internal server error'));
    const now = vi.spyOn(Date, 'now').mockReturnValue(1e12);
    const two = project({ audio_assets: [{ id: 'a', url: sound('A') }, { id: 'b', url: sound('B') }] });
    expect((await soundsOutside(two)).audio_assets).toEqual(two.audio_assets);
    await soundsOutside(two);
    expect(ask).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1e12 + 11 * 60_000);
    await soundsOutside(two);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe('a project too large for one request', () => {
  it('is sent in pieces, and the request itself only names it', async () => {
    const chunks = [], requests = [];
    vi.stubGlobal('XMLHttpRequest', class {
      upload = { addEventListener() {} }; on = {};
      addEventListener(type, f) { this.on[type] = f; } open(method, url) { this.url = url; } setRequestHeader() {}
      send(body) { chunks.push([this.url, body]); this.status = 200; this.responseText = '{}'; this.on.load(); }
    });
    vi.spyOn(apiClient, 'request').mockImplementation(async (path, o) => { requests.push(o.body); return { project: { id: 'p', version: 2 } }; });
    const big = project({ note: 'ğ'.repeat(3_000_000) }); // 6 MB, in 3 million letters
    await projectService.saveProject('p', { title: 'Büyük', ...big }, {}, 1);
    const sent = JSON.parse(requests[0]);
    expect(sent).toMatchObject({ title: 'Büyük', expectedVersion: 1, dataUpload: { id: expect.any(String) } });
    expect(sent.projectData).toBeUndefined();
    expect(chunks).toHaveLength(2);
    expect(chunks.every(([, c]) => c.size <= uploads.CHUNK_SIZE)).toBe(true);
    expect(chunks.reduce((n, [, c]) => n + c.size, 0)).toBe(sent.dataUpload.size);
    expect(chunks[1][0]).toContain(`/projects/data/${sent.dataUpload.id}/chunks/1`);
    await projectService.saveProject('p', project({ note: 'a' }), {}, 1);
    expect(JSON.parse(requests[1]).projectData.note).toBe('a');
    expect(chunks).toHaveLength(2);
    vi.unstubAllGlobals();
  });
});
