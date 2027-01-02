import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectsPage from '@/pages/ProjectsPage';
import { ToastProvider } from '@/providers/ToastProvider';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';

let server; // { projects, trash }
let calls; // [method, path, body]
let hold; // answers wait for this, when set
let refuse; // (method, path) => status to fail with

const MB = 1024 * 1024;
const answer = async (method, path, body) => {
  const url = new URL(path, 'http://x');
  if (url.pathname === '/assets/quota') return { used_bytes: 900 * MB, quota_bytes: 1024 * MB };
  if (method === 'GET') {
    const all = url.searchParams.get('deleted') ? server.trash : server.projects;
    const page = Number(url.searchParams.get('page'));
    const pages = server.pages || 1;
    return { projects: pages === 1 ? all : all.filter((_, i) => i % pages === page - 1), maxDataBytes: 64 * MB, pagination: { totalPages: pages } };
  }
  if (method === 'PUT') {
    const project = server.projects.find((p) => url.pathname.endsWith(p.id));
    Object.assign(project, body);
    return { project: { ...project } };
  }
  const [from, to] = url.pathname === '/projects/restore' ? ['trash', 'projects'] : ['projects', 'trash'];
  if (url.pathname === '/projects/purge') { server.trash = server.trash.filter((p) => !body.ids.includes(p.id)); return { done: body.ids, failed: [] }; }
  const failed = body.ids.filter((id) => id === server.inSession).map((id) => ({ id, code: 'SESSION_ACTIVE' }));
  const done = body.ids.filter((id) => id !== server.inSession);
  server[to].push(...server[from].filter((p) => done.includes(p.id)));
  server[from] = server[from].filter((p) => !done.includes(p.id));
  return { done, failed };
};

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const open = async () => {
  render(<MemoryRouter><ToastProvider><ProjectsPage /></ToastProvider></MemoryRouter>);
  await settle(10);
};
const press = async (name, where = screen) => {
  await act(async () => { fireEvent.click(where.getByRole('button', { name })); });
  await settle(5);
};
const card = (title) => within(screen.getByRole('heading', { name: title }).closest('article'));
const pick = (title) => act(async () => { fireEvent.click(screen.getByLabelText(`Seç: ${title}`)); });
const titles = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const toasts = () => [...document.querySelectorAll('.toast')].map((e) => e.querySelector('.toast__message').textContent);
const posts = () => calls.filter(([method]) => method !== 'GET');

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  server = {
    projects: ['Gece', 'Sabah', 'Koz'].map((title, i) => ({ id: `p${i}`, title, isPublic: i === 0, dataBytes: (i + 1) * MB, updatedAt: '2027-01-01' })),
    trash: [],
  };
  calls = [];
  hold = null;
  refuse = () => 0;
  useAuthStore.setState({ user: { id: 'me' }, accessToken: 't', isAuthenticated: true, isGuest: false });
  useLocaleStore.setState({ locale: 'tr' });
  vi.stubGlobal('fetch', vi.fn(async (url, { method = 'GET', body } = {}) => {
    const path = url.replace(/^.*?\/api/, '');
    const sent = body && JSON.parse(body);
    calls.push([method, path, sent]);
    if (hold) await hold;
    const status = refuse(method, path);
    return new Response(JSON.stringify(status ? { error: { message: 'Internal server error' } } : await answer(method, path, sent)), { status: status || 200 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false, isGuest: true });
});

describe('deleting', () => {
  it('shows that it is under way, and cannot be started twice or closed meanwhile', async () => {
    await open();
    await press('Sil', card('Gece'));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Silinenler’e taşınır');
    expect(dialog.textContent).toContain('Medya’dan da kalkar');
    let release;
    hold = new Promise((resolve) => { release = resolve; });
    await press('Sil', within(dialog));
    expect(within(dialog).getByRole('status').textContent).toContain('Siliniyor…');
    await press('Sil', within(dialog));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    await act(async () => { release(); });
    await settle(10);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(titles()).toEqual(['Sabah', 'Koz']);
    expect(toasts()).toEqual(['“Gece” silindi']);
  });

  it('many is one request and one message, and the list never goes blank', async () => {
    await open();
    await press('Tümünü Seç');
    await press(/Seçilenleri Sil/);
    const lists = calls.length;
    await press('Sil', within(screen.getByRole('alertdialog')));
    await settle(10);
    expect(posts()).toEqual([['POST', '/projects/trash', { ids: ['p0', 'p1', 'p2'] }]]);
    expect(calls.length).toBe(lists + 1); // nothing was loaded again
    expect(toasts()).toEqual(['3 proje silindi']);
  });

  it('takes only what is on screen, not what a search has hidden', async () => {
    await open();
    await pick('Gece');
    await pick('Koz');
    await act(async () => { fireEvent.change(screen.getByPlaceholderText(/ara/), { target: { value: 'koz' } }); });
    await press(/Seçilenleri Sil \(1\)/);
    await press('Sil', within(screen.getByRole('alertdialog')));
    expect(posts()[0][2]).toEqual({ ids: ['p2'] });
  });

  it('that fails says so in the window and can be tried again', async () => {
    await open();
    await press('Sil', card('Sabah'));
    refuse = (method) => (method === 'POST' ? 500 : 0);
    await press('Sil', within(screen.getByRole('alertdialog')));
    await settle(90);
    expect(within(screen.getByRole('alertdialog')).getByRole('alert').textContent).toBe('Silinemedi: Sunucuda bir hata oldu. Biraz sonra yeniden dene.');
    expect(toasts()).toEqual([]);
    expect(titles()).toHaveLength(3);
    refuse = () => 0;
    await press('Sil', within(screen.getByRole('alertdialog')));
    expect(titles()).toEqual(['Gece', 'Koz']);
  });

  it('keeps what is in a session, names the reason, and leaves it picked', async () => {
    server.inSession = 'p1';
    await open();
    await press('Tümünü Seç');
    await press(/Seçilenleri Sil/);
    await press('Sil', within(screen.getByRole('alertdialog')));
    await settle(10);
    expect(titles()).toEqual(['Sabah']);
    expect(toasts()).toEqual(['2 proje silindi', '1 proje silinemedi: Proje şu an bir DAWG Sessions odasında açık']);
    expect(screen.getByLabelText('Seç: Sabah').checked).toBe(true);
  });

  it('can be undone from the message', async () => {
    await open();
    await press('Sil', card('Koz'));
    await press('Sil', within(screen.getByRole('alertdialog')));
    await press('Geri al');
    await settle(20);
    expect(titles()).toContain('Koz');
  });
});

describe('the trash', () => {
  it('gives projects back, and deletes for good only after a warning', async () => {
    server.trash = [{ id: 't1', title: 'Eski', deletedAt: '2027-01-01' }, { id: 't2', title: 'Kötü', deletedAt: '2027-01-01' }];
    await open();
    await press('Silinenler');
    expect(titles()).toEqual(['Eski', 'Kötü']);
    expect(screen.queryByRole('button', { name: 'Paylaş' })).toBeNull();
    await press('Geri getir', card('Eski'));
    expect(titles()).toEqual(['Kötü']);
    await press('Kalıcı sil', card('Kötü'));
    expect(screen.getByRole('alertdialog').textContent).toContain('Geri getirilemez');
    await press('Kalıcı sil', within(screen.getByRole('alertdialog')));
    expect(posts().map(([, path]) => path)).toEqual(['/projects/restore', '/projects/purge']);
    expect(screen.getByText('Silinmiş proje yok')).toBeTruthy();
    await press('Tümü');
    expect(titles()).toContain('Eski');
  });
});

describe('the list', () => {
  it('that could not be loaded does not look empty', async () => {
    refuse = (method, path) => (path.startsWith('/projects') ? 500 : 0);
    await open();
    expect(screen.getByRole('alert').textContent).toContain('Projelerin yüklenemedi');
    refuse = () => 0;
    await press('Yeniden dene');
    expect(titles()).toHaveLength(3);
  });

  it('has every project, however many pages the server needs', async () => {
    server.pages = 3;
    await open();
    expect(titles().sort()).toEqual(['Gece', 'Koz', 'Sabah']);
  });

  it('shows how full things are before they are full', async () => {
    server.projects[1].dataBytes = 60 * MB;
    await open();
    const [sounds] = screen.getAllByRole('meter');
    expect(sounds.textContent).toContain('900 MB / 1 GB');
    expect(sounds.textContent).toContain('Dolmak üzere: 124 MB kaldı');
    expect(card('Sabah').getByRole('meter').textContent).toContain('60 MB / 64 MB');
    expect(card('Gece').queryByRole('meter')).toBeNull();
    expect(card('Gece').getByText('1 MB')).toBeTruthy();
  });
});

describe('editing and sharing', () => {
  it('takes a description away, waits for the server, and keeps what was typed when it fails', async () => {
    server.projects[0].description = 'eski';
    await open();
    await press('Düzenle', card('Gece'));
    const dialog = within(screen.getByRole('dialog'));
    await act(async () => { fireEvent.change(dialog.getByLabelText('Açıklama'), { target: { value: '' } }); });
    await act(async () => { fireEvent.change(dialog.getByLabelText('Proje Adı'), { target: { value: 'Gece 2' } }); });
    refuse = (method) => (method === 'PUT' ? 500 : 0);
    await press('Kaydet', dialog);
    expect(dialog.getByRole('alert').textContent).toContain('Değişiklik kaydedilemedi');
    expect(dialog.getByLabelText('Proje Adı').value).toBe('Gece 2');
    refuse = () => 0;
    await press('Kaydet', dialog);
    expect(posts().at(-1)[2]).toEqual({ title: 'Gece 2', description: null, keySignature: null });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(titles()).toContain('Gece 2');
  });

  it('says when a link works for nobody else, and the switches follow the server', async () => {
    await open();
    await press('Paylaş', card('Sabah'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/bağlantıyı yalnız sen açabilirsin/)).toBeTruthy();
    const unlisted = dialog.getByRole('checkbox', { name: /Liste Dışı/ });
    await act(async () => { fireEvent.click(unlisted); });
    await settle(10);
    expect(unlisted.checked).toBe(true);
    expect(dialog.queryByText(/bağlantıyı yalnız sen açabilirsin/)).toBeNull();
    refuse = (method) => (method === 'PUT' ? 500 : 0);
    await act(async () => { fireEvent.click(unlisted); });
    await settle(10);
    expect(unlisted.checked).toBe(true);
    expect(toasts().at(-1)).toContain('Değişiklik kaydedilemedi');
  });
});
