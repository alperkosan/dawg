import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPanel from '@/pages/AdminPanel';
import { apiClient, setToastHandler } from '@/services/api.js';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';

const failure = (status, code) => Object.assign(new Error('English words of the server'), { status, code });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const tab = (name) => act(async () => { fireEvent.click(screen.getByRole('tab', { name: new RegExp(name) })); });
const dialog = () => screen.getByRole('alertdialog');
const sure = () => act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Sil' })); });

const packs = [{ id: 'a', name: 'Boş', slug: 'bos', isActive: true, isFree: true }, { id: 'b', name: 'Dolu', slug: 'dolu', isActive: true, isFree: true }];
const projects = [{ id: 'p', title: 'Benim', userId: 'me', isPublic: true }, { id: 'q', title: 'Onun', userId: 'neon', authorUsername: 'neon', isPublic: true }];

let told;
beforeEach(async () => {
  told = [];
  setToastHandler((text, type) => told.push([text, type]));
  useLocaleStore.setState({ locale: 'tr' });
  useAuthStore.setState({ user: { id: 'me', isAdmin: true }, accessToken: 't', isAuthenticated: true, isGuest: false });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(apiClient, 'listSystemCategories').mockResolvedValue({ categories: [] });
  vi.spyOn(apiClient, 'listSystemPacks').mockResolvedValue({ packs });
  vi.spyOn(apiClient, 'listSystemAssets').mockResolvedValue({ assets: [] });
  vi.spyOn(apiClient, 'getProjects').mockResolvedValue({ projects });
});
afterEach(() => { cleanup(); setToastHandler(null); vi.restoreAllMocks(); useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false }); });
const open = async () => { render(<MemoryRouter><AdminPanel /></MemoryRouter>); await settle(); };

it('a list that could not be loaded does not look empty', async () => {
  apiClient.listSystemAssets.mockRejectedValueOnce(failure(500)).mockResolvedValue({ assets: [{ id: 's', name: 'Kick', isActive: true }] });
  await open();
  expect(screen.getByRole('alert')).toHaveTextContent('Liste yüklenemedi: Sunucuda bir hata oldu');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tekrar Dene' })); });
  expect(screen.getByText('Kick')).toBeInTheDocument();
});

describe('deleting', () => {
  it('many packs is one request and one message; those that stay are named and the window too', async () => {
    const del = vi.spyOn(apiClient, 'deleteSystemPacks').mockResolvedValueOnce({ done: ['a'], failed: [{ id: 'b', code: 'PACK_NOT_EMPTY' }] })
      .mockResolvedValue({ done: ['b'], failed: [] });
    await open();
    await tab('Paketler');
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü Seç' }));
    fireEvent.click(screen.getByRole('button', { name: /Seçilenleri Sil/ }));
    expect(dialog()).toHaveTextContent('2 paket silinecek');
    await sure();
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('1 silindi, 1 silinemedi: İçinde hâlâ ses var');
    expect(screen.queryByText('Boş')).toBeNull();
    expect(told).toEqual([]);
    await sure();
    expect(del.mock.calls).toEqual([[['a', 'b']], [['b']]]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(told).toEqual([['“Dolu” silindi', 'success']]);
  });

  it('a project tells that it is under way, where it goes, and that an admin may not when so', async () => {
    let fail;
    vi.spyOn(apiClient, 'changeProjects').mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValue({ done: [], failed: [{ id: 'q', code: 'NOT_FOUND' }] });
    await open();
    await tab('Projeler');
    fireEvent.click(within(screen.getByText('Onun').closest('tr')).getByTitle('Sil'));
    expect(dialog()).toHaveTextContent('“Onun” sahibinin Silinenler bölümüne taşınır');
    await sure();
    expect(dialog()).toHaveAttribute('aria-busy', 'true');
    expect(dialog()).toHaveTextContent('Siliniyor…');
    await act(async () => fail(failure(500)));
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Silinemedi: Sunucuda bir hata oldu');
    await sure();
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Silinemedi: Buna yetkin yok');
    expect(screen.getByText('Onun')).toBeInTheDocument();
  });
});

describe('a form', () => {
  const name = () => screen.getAllByRole('textbox')[0];
  it('stays with what was written until the pack is there, and is sent once', async () => {
    let fail;
    const create = vi.spyOn(apiClient, 'createSystemPack').mockReturnValueOnce(new Promise((_, reject) => { fail = reject; })).mockResolvedValue({});
    await open();
    await tab('Paketler');
    fireEvent.click(screen.getByRole('button', { name: 'Paket Oluştur' }));
    for (const value of ['G', 'Gece', 'Gece Işıkları']) fireEvent.change(name(), { target: { value } });
    expect(screen.getAllByRole('textbox')[1]).toHaveValue('gece-isiklari');
    const form = name().form;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(within(form).getByRole('button', { name: 'Kaydediliyor…' })).toBeDisabled();
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => fail(failure(409, 'SLUG_TAKEN')));
    expect(screen.getByRole('alert')).toHaveTextContent('Kaydedilemedi: Bu slug başka yerde kullanılıyor');
    expect(name()).toHaveValue('Gece Işıkları');
    fireEvent.submit(form);
    await settle();
    expect(told).toEqual([['“Gece Işıkları” oluşturuldu', 'success']]);
  });
});

it('a visibility that could not be changed is told and stays as it was', async () => {
  const change = vi.spyOn(apiClient, 'updateProject').mockRejectedValue(failure(403));
  await open();
  await tab('Projeler');
  const row = screen.getByText('Onun').closest('tr');
  fireEvent.click(within(row).getByTitle('Gizliye Al'));
  expect(within(row).getByTitle('Gizliye Al')).toBeDisabled();
  await settle();
  expect(change).toHaveBeenCalledWith('q', { isPublic: false });
  expect(told.map(([text]) => text)).toEqual(['Görünürlük değiştirilemedi']);
  expect(within(row).getByTitle('Gizliye Al')).toBeEnabled();
});
