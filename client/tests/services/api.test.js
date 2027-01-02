import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, failureReason, setToastHandler } from '@/services/api.js';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';

let told, answers, requests;
const json = (status, body = {}) => new Response(JSON.stringify(body), { status });
const settle = () => new Promise((resolve) => setTimeout(resolve, 90));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  told = [];
  requests = [];
  setToastHandler((...toast) => told.push(toast));
  useLocaleStore.setState({ locale: 'tr' });
  useAuthStore.setState({ user: { id: 'me' }, accessToken: 'old', isAuthenticated: true, isGuest: false });
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    requests.push([url.replace(/^.*\/api/, ''), init.headers.Authorization]);
    return answers(url, init);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setToastHandler(null);
  useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false, isGuest: true });
});

describe('what the user is told', () => {
  it('says nothing by itself when something worked', async () => {
    answers = () => json(200, { message: 'Project deleted successfully' });
    await apiClient.request('/x', { method: 'DELETE' });
    await settle();
    expect(told).toEqual([]);
  });

  it('gives the reason in the language of the user', async () => {
    answers = () => json(500, { error: { message: 'Internal server error' } });
    await apiClient.request('/x').catch(() => {});
    await settle();
    expect(told.map(([text, type]) => [text, type])).toEqual([['Sunucuda bir hata oldu. Biraz sonra yeniden dene.', 'error']]);
    answers = () => { throw new TypeError('Failed to fetch'); };
    await apiClient.request('/x').catch(() => {});
    await settle();
    expect(told[1][0]).toContain('Sunucuya ulaşılamadı');
  });

  it('makes one message of what was tried and why it failed', async () => {
    answers = () => json(403);
    await apiClient.request('/x').catch(() => apiClient.showToast('Yorum eklenemedi', 'error'));
    await settle();
    expect(told.map(([text]) => text)).toEqual(['Yorum eklenemedi: Buna yetkin yok']);
  });

  it('shows one message when many requests fail together', async () => {
    answers = () => json(500);
    await Promise.allSettled(Array.from({ length: 12 }, () => apiClient.request('/x')));
    await settle();
    expect(told).toHaveLength(1);
  });

  it('stays quiet when the caller tells it, and when the request was called off', async () => {
    answers = () => json(500);
    await apiClient.request('/x', { suppressToasts: true }).catch(() => {});
    answers = (_, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const leaving = new AbortController();
    const request = apiClient.request('/x', { signal: leaving.signal });
    leaving.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await settle();
    expect(told).toEqual([]);
  });

  it('gives up on a server that does not answer', async () => {
    answers = (_, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const error = await apiClient.request('/x', { timeoutMs: 20, suppressToasts: true }).catch((e) => e);
    expect(failureReason(error)).toBe('Sunucu zamanında yanıt vermedi');
  });
});

describe('a token that has run out', () => {
  const server = (renewal) => (url, init) => {
    if (url.endsWith('/auth/refresh')) return renewal();
    return init.headers.Authorization === 'Bearer new' ? json(200, { ok: true }) : json(401);
  };

  it('is renewed once for everybody, and the requests go on', async () => {
    answers = server(() => json(200, { accessToken: 'new' }));
    const results = await Promise.all([1, 2, 3].map((n) => apiClient.request(`/${n}`)));
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(requests.filter(([url]) => url === '/auth/refresh')).toHaveLength(1);
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'new', user: { id: 'me' } });
    await settle();
    expect(told).toEqual([]);
  });

  it('that another tab has renewed already is taken from there', async () => {
    answers = server(() => json(401));
    localStorage.setItem('dawg-auth-storage', JSON.stringify({ state: { user: { id: 'me' }, accessToken: 'new' } }));
    expect(await apiClient.request('/x')).toEqual({ ok: true });
    expect(requests.some(([url]) => url === '/auth/refresh')).toBe(false);
  });

  it('that cannot be renewed asks to sign in, and throws nothing of the member away', async () => {
    answers = server(() => json(401));
    await expect(apiClient.request('/x')).rejects.toMatchObject({ status: 401 });
    await settle();
    expect(told[0][0]).toBe('Oturumun kapanmış. Yeniden giriş yap.');
    expect(useAuthStore.getState().user).toEqual({ id: 'me' });
  });
});
