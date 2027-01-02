import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadFile, uploadInChunks } from '@/lib/services/uploadService.js';
import { apiClient } from '@/services/api.js';
import { throughLimit } from '@/lib/utils/throughDrops';

const sent = []; // { url, token }
let answers; // one for each piece: a status, 'drop' or 'hang'; the last one goes on
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  sent.length = 0;
  answers = [200];
  vi.stubGlobal('XMLHttpRequest', class {
    on = {};
    upload = { addEventListener: (name, run) => { this.on[name] = run; } };
    responseText = '{}';
    addEventListener(name, run) { this.on[name] = run; }
    open(_, url) { this.sent = { url }; sent.push(this.sent); }
    setRequestHeader(name, value) { if (name === 'Authorization') this.sent.token = value; }
    abort() { this.on.abort(); }
    send() {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === 'hang') return;
      queueMicrotask(() => {
        if (answer === 'drop') return this.on.error();
        this.status = answer;
        return this.on.load();
      });
    }
  });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const sound = () => new File(['abc'], 'a.wav', { type: 'audio/wav' });
const server = () => vi.spyOn(apiClient, 'request').mockImplementation(async (path) => (path.endsWith('/upload/request') ? { assetId: 'half' } : { id: 'half' }));
const asked = (request) => request.mock.calls.map(([path, o]) => [path, o.method]);
/** To its end, whatever it waits for */
const settle = async (promise) => {
  const outcome = promise.then((value) => ({ value }), (error) => ({ error }));
  await vi.runAllTimersAsync();
  return outcome;
};

describe('an upload that breaks off', () => {
  it('is taken back, so it does not use up storage', async () => {
    answers = ['drop'];
    const request = server();
    expect((await settle(uploadFile(sound()))).error.message).toBe('Network error during upload');
    expect(sent).toHaveLength(3); // it was tried again first
    expect(asked(request)).toEqual([['/assets/upload/request', 'POST'], ['/assets/half', 'DELETE']]);
  });

  it('goes on when only one piece was dropped', async () => {
    answers = ['drop', 200];
    const request = server();
    expect((await settle(uploadFile(sound()))).value).toEqual({ id: 'half' });
    expect(asked(request).at(-1)).toEqual(['/assets/upload/complete/half', 'POST']);
  });

  it('is not waited for when the connection stands still', async () => {
    answers = ['hang', 200];
    server();
    expect((await settle(uploadFile(sound()))).value).toEqual({ id: 'half' });
    expect(sent).toHaveLength(2);
  });

  it('is stopped at once by who started it, and taken back', async () => {
    answers = ['hang'];
    const request = server(), controller = new AbortController();
    const upload = uploadFile(sound(), { signal: controller.signal });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    controller.abort();
    expect((await settle(upload)).error.name).toBe('AbortError');
    expect(sent).toHaveLength(1);
    expect(asked(request).at(-1)).toEqual(['/assets/half', 'DELETE']);
  });
});

it('a token that ran out during a long upload is renewed', async () => {
  vi.spyOn(apiClient, 'getToken').mockReturnValue('old');
  const renew = vi.spyOn(apiClient, 'renewToken').mockResolvedValue('new');
  answers = [401, 200];
  await settle(uploadInChunks(sound(), '/x/chunks'));
  expect([renew.mock.calls, sent.map((s) => s.token)]).toEqual([[['old']], ['Bearer old', 'Bearer new']]);

  renew.mockResolvedValue(null);
  answers = [401];
  expect((await settle(uploadInChunks(sound(), '/x/chunks'))).error.status).toBe(401);
});

it('a save says at once that there is no connection, an upload somebody watches waits for it', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  answers = ['drop'];
  expect((await settle(uploadInChunks(sound(), '/x/chunks'))).error).toBeTruthy();
  expect(sent).toHaveLength(1);
  const done = vi.fn();
  uploadInChunks(sound(), '/x/chunks', undefined, { patient: true }).then(done);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(done).not.toHaveBeenCalled();
  answers = [200];
  window.dispatchEvent(new Event('online'));
  await vi.runAllTimersAsync();
  expect(done).toHaveBeenCalled();
});

it('too many requests in one minute are waited out, other answers are not', async () => {
  const busy = Object.assign(new Error('Too many'), { status: 429 }), gone = Object.assign(new Error('Gone'), { status: 404 });
  const load = vi.fn().mockRejectedValueOnce(busy).mockRejectedValueOnce(busy).mockResolvedValue('there');
  expect((await settle(throughLimit(load))).value).toBe('there');
  expect((await settle(throughLimit(vi.fn().mockRejectedValue(gone)))).error).toBe(gone);
  const always = vi.fn().mockRejectedValue(busy);
  expect((await settle(throughLimit(always))).error).toBe(busy);
  expect(always.mock.calls.length).toBeLessThan(20);
});
