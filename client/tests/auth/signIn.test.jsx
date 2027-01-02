import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthScreen from '@/components/auth/AuthScreen';
import LoginPrompt from '@/components/common/LoginPrompt';
import QuickAuthModal from '@/components/common/QuickAuthModal';
import { apiClient, setToastHandler } from '@/services/api.js';
import { authService } from '@/services/authService.js';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';

const json = (status, body = {}) => new Response(JSON.stringify(body), { status });
const settle = (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const write = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = () => fireEvent.submit(document.querySelector('form'));
const member = { id: 'me', username: 'ben' };

let told, requests, answers;
beforeEach(() => {
  told = [];
  requests = [];
  setToastHandler((...toast) => told.push(toast));
  localStorage.clear();
  useLocaleStore.setState({ locale: 'tr' });
  useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false, isGuest: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    requests.push([url.replace(/^.*\/api/, ''), init.body && JSON.parse(init.body)]);
    return answers(url, init);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setToastHandler(null); });

describe.each([
  ['the page', () => render(<MemoryRouter><AuthScreen onSuccess={() => {}} /></MemoryRouter>)],
  ['the window', () => render(<QuickAuthModal isOpen onClose={() => {}} />)],
])('signing in on %s', (_, open) => {
  it('tells a mistake before anything is sent, by the rules of the server', async () => {
    open();
    fireEvent.click(screen.getAllByRole('button', { name: 'Kayıt Ol' })[0]);
    write('E-posta', 'ben@');
    write('Kullanıcı Adı', 'çok güzel');
    write('Şifre', 'kisa123');
    send();
    expect(screen.getAllByRole('alert').map((e) => e.textContent)).toEqual([
      'Bu bir e-posta adresine benzemiyor', 'Yalnız İngilizce harf, rakam ve alt çizgi kullanılabilir', 'En az 8 karakter olmalı',
    ]);
    write('Şifre', 'uzunsifre');
    send();
    expect(screen.getByText('Büyük harf, küçük harf ve rakam içermeli')).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('says why in the language of the user, once, and keeps what was written', async () => {
    let answer;
    answers = () => new Promise((resolve) => { answer = resolve; });
    open();
    write('E-posta', ' ben@dawg.test ');
    write('Şifre', 'yanlis');
    send();
    send();
    expect(screen.getByRole('button', { name: 'Giriş yapılıyor…' })).toBeDisabled();
    expect(requests).toEqual([['/auth/login', { email: 'ben@dawg.test', password: 'yanlis' }]]);
    await act(async () => answer(json(401, { error: { message: 'Invalid email or password', code: 'WRONG_CREDENTIALS' } })));
    await settle(90);
    expect(screen.getByRole('alert')).toHaveTextContent('E-posta ya da şifre yanlış');
    expect(screen.getByLabelText('Şifre')).toHaveValue('yanlis');
    expect(told).toEqual([]);
  });

  it('puts a name that is taken at its field', async () => {
    answers = () => json(409, { error: { message: 'Username already taken', code: 'USERNAME_TAKEN' } });
    open();
    fireEvent.click(screen.getAllByRole('button', { name: 'Kayıt Ol' })[0]);
    write('E-posta', 'ben@dawg.test');
    write('Kullanıcı Adı', 'ben_');
    write('Şifre', 'Uzun1234');
    send();
    await settle();
    expect(screen.getByRole('alert').parentElement).toContainElement(screen.getByLabelText('Kullanıcı Adı'));
    expect(screen.getByRole('alert')).toHaveTextContent('Bu kullanıcı adı alınmış');
  });
});

it('the window asking a guest to sign in opens the form that was chosen, and is done once', async () => {
  answers = () => json(200, { user: member, accessToken: 't' });
  const done = vi.fn(), close = vi.fn();
  render(<LoginPrompt isOpen onClose={close} onLogin={done} />);
  fireEvent.click(screen.getByRole('button', { name: 'Kayıt Ol' }));
  write('E-posta', 'ben@dawg.test');
  write('Kullanıcı Adı', 'ben_');
  write('Şifre', 'Uzun1234');
  send();
  await settle();
  expect(requests[0][0]).toBe('/auth/register');
  expect(done).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState()).toMatchObject({ user: member, isAuthenticated: true });
});

describe('coming back', () => {
  const here = (accessToken = 'old') => useAuthStore.setState({ user: member, accessToken, isAuthenticated: true, isGuest: false });

  it('an access token that has run out is renewed on the way in', async () => {
    here();
    answers = (url, init) => (url.endsWith('/refresh') ? json(200, { accessToken: 'new', userId: 'me' })
      : init.headers.Authorization === 'Bearer new' ? json(200, { user: { ...member, isAdmin: true } }) : json(401));
    expect(await authService.checkAuth()).toBe(true);
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'new', user: { isAdmin: true } });
  });

  it('only a clear no signs out; a server that is away does not', async () => {
    here();
    answers = () => json(401);
    expect(await authService.checkAuth()).toBe(false);
    expect(useAuthStore.getState()).toMatchObject({ user: null, isGuest: true });
    for (const away of [() => json(500), () => { throw new TypeError('Failed to fetch'); },
      (url) => (url.endsWith('/refresh') ? json(503) : json(401)), () => json(429)]) { // after a 429 the client itself waits, so it is the last
      here();
      answers = away;
      expect(await authService.checkAuth()).toBe(true);
      expect(useAuthStore.getState().user).toEqual(member);
    }
    expect(told).toEqual([]);
  });

  it('never goes on with the token of somebody else who signed in in this browser', async () => {
    here();
    answers = (url) => (url.endsWith('/refresh') ? json(200, { accessToken: 'theirs', userId: 'other' }) : json(401));
    await expect(apiClient.request('/projects', { method: 'POST', body: '{}' })).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore.getState()).toMatchObject({ user: member, accessToken: 'old' });
    await settle(90);
    expect(told[0].slice(0, 2)).toEqual(['Oturumun kapanmış. Yeniden giriş yap.', 'error']);
    told[0][3].onClick(); // signing in right here keeps what is open
    expect(useAuthStore.getState().signInOpen).toBe(true);
    useAuthStore.setState({ signInOpen: false });
  });

  it('says that the server is away when the token could not be renewed because of that', async () => {
    here();
    answers = (url) => { if (url.endsWith('/refresh')) throw new TypeError('Failed to fetch'); return json(401); };
    await apiClient.request('/projects').catch(() => {});
    await settle(90);
    expect(told.map(([text]) => text)).toEqual(['Sunucuya ulaşılamadı. Bağlantını kontrol et.']);
  });
});

it('asks a visitor to sign in instead of saying that a session has ended', async () => {
  answers = () => json(401);
  await apiClient.request('/x').catch(() => {});
  await settle(90);
  expect(told.map(([text]) => text)).toEqual(['Bunun için giriş yapman gerekiyor']);
});
