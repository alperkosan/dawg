import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PresetLibraryPanel from '@/features/preset_library/PresetLibraryPanel';
import PresetUploadModal from '@/features/preset_library/components/PresetUploadModal';
import { PresetMenu } from '@/components/plugins/kit/Faceplate';
import { apiClient, setToastHandler } from '@/services/api.js';
import { listPresets } from '@/services/instrumentPresets';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';

const failure = (status, code) => Object.assign(new Error('English words of the server'), { status, code });
const settle = (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const preset = (id, more) => ({ id, name: `Bas ${id}`, presetType: 'instrument', engineType: 'zenith', tags: [], ratingCount: 0, downloadsCount: 0, createdAt: new Date().toISOString(), ...more });
const answer = (presets, hasMore = false) => ({ presets, pagination: { hasMore } });
const names = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const button = (name) => screen.getByRole('button', { name });

let told;
beforeEach(() => {
  told = [];
  localStorage.clear();
  setToastHandler((text, type) => told.push([text, type]));
  useLocaleStore.setState({ locale: 'tr' });
  useAuthStore.setState({ user: { id: 'me' }, accessToken: 't', isAuthenticated: true, isGuest: false, signInOpen: false });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); setToastHandler(null); vi.restoreAllMocks(); useAuthStore.setState({ user: null, accessToken: null }); });

describe('the library', () => {
  it('that could not be loaded does not look empty', async () => {
    vi.spyOn(apiClient, 'getPresets').mockRejectedValueOnce(failure(500)).mockResolvedValue(answer([preset('1')]));
    render(<PresetLibraryPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Presetler yüklenemedi');
    fireEvent.click(button('Tekrar Dene'));
    await settle();
    expect(names()).toEqual(['Bas 1']);
  });

  it('adds the next page to the first, and begins anew for another order', async () => {
    const ask = vi.spyOn(apiClient, 'getPresets').mockResolvedValueOnce(answer([preset('1')], true)).mockResolvedValue(answer([preset('2')]));
    render(<PresetLibraryPanel />);
    await settle();
    fireEvent.click(button('Daha fazla'));
    await settle();
    expect(names()).toEqual(['Bas 1', 'Bas 2']);
    fireEvent.click(button('Çok İndirilen'));
    await settle();
    expect(names()).toEqual(['Bas 2']);
    expect(ask.mock.calls.map(([q]) => [q.page, q.sortBy])).toEqual([[1, 'created_at'], [2, 'created_at'], [1, 'downloads_count']]);
  });

  it('asks once when the typing stops, not for every letter', async () => {
    const ask = vi.spyOn(apiClient, 'getPresets').mockResolvedValue(answer([]));
    render(<PresetLibraryPanel />);
    await settle();
    for (const value of ['b', 'ba', 'bas']) fireEvent.change(screen.getByRole('textbox'), { target: { value } });
    await settle(400);
    expect(ask.mock.calls.map(([q]) => q.search)).toEqual([undefined, 'bas']);
    expect(screen.getByText('Aramana uyan preset yok')).toBeInTheDocument();
  });

  it('a download is asked for once, is there for the instruments, and says where', async () => {
    vi.spyOn(apiClient, 'getPresets').mockResolvedValue(answer([preset('1')]));
    let give;
    const ask = vi.spyOn(apiClient, 'downloadPreset').mockReturnValue(new Promise((resolve) => { give = resolve; }));
    render(<PresetLibraryPanel />);
    await settle();
    fireEvent.click(button('İndir: Bas 1'));
    fireEvent.click(button('İndir: Bas 1'));
    expect(button('İndir: Bas 1')).toBeDisabled();
    await act(async () => give({ preset: preset('1', { downloadsCount: 7, presetData: { a: 1 } }) }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(listPresets('zenith').factory.filter((p) => p.category === 'Community').map((p) => p.name)).toEqual(['Bas 1']);
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(told).toEqual([['“Bas 1” indirildi. Çalgı penceresindeki preset listesinde, Community altında.', 'success']]);
  });

  it('shows the rating of the server, and what failed in the language of the user', async () => {
    vi.spyOn(apiClient, 'getPresets').mockResolvedValue(answer([preset('1')]));
    vi.spyOn(apiClient, 'ratePreset').mockResolvedValueOnce({ ratingAvg: 4, ratingCount: 1 }).mockRejectedValue(failure(500));
    render(<PresetLibraryPanel />);
    await settle();
    fireEvent.click(button('4 yıldız ver'));
    await settle();
    expect(screen.getByText('4.0')).toBeInTheDocument();
    fireEvent.click(button('1 yıldız ver'));
    await settle();
    expect(screen.getByText('4.0')).toBeInTheDocument();
    expect(told.map(([text]) => text)).toEqual(['Puanın kaydedildi', 'Puan verilemedi']);
  });

  it('deletes an upload after asking, and a visitor is asked to sign in', async () => {
    vi.spyOn(apiClient, 'getPresets').mockResolvedValue(answer([preset('1')]));
    const del = vi.spyOn(apiClient, 'deletePreset').mockRejectedValueOnce(failure(500)).mockResolvedValue({});
    render(<PresetLibraryPanel />);
    await settle();
    expect(screen.queryByRole('button', { name: 'Sil: Bas 1' })).toBeNull();
    fireEvent.click(button('Yüklediklerim'));
    await settle();
    fireEvent.click(button('Sil: Bas 1'));
    const sure = () => fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sil' }));
    sure();
    await settle();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Sunucuda bir hata oldu');
    sure();
    await settle();
    expect(del).toHaveBeenCalledTimes(2);
    expect(names()).toEqual([]);
    await act(async () => useAuthStore.setState({ user: null, accessToken: null }));
    expect(screen.getByText('Burası üyelere özel')).toBeInTheDocument();
  });
});

describe('sharing a preset', () => {
  const open = (onClose = () => {}) => render(<PresetUploadModal isOpen onClose={onClose} initialData={{ presetType: 'instrument', engineType: 'zenith', presetData: { a: 1 } }} />);
  const submit = () => fireEvent.submit(document.querySelector('form'));

  it('without a category is sent as the server takes it, once, and the window closes when it is there', async () => {
    const upload = vi.spyOn(apiClient, 'uploadPreset').mockRejectedValueOnce(failure(413)).mockResolvedValue({}), close = vi.fn();
    open(close);
    submit();
    expect(screen.getByRole('alert')).toHaveTextContent('Presetine bir ad ver');
    fireEvent.change(screen.getByLabelText(/^Ad/), { target: { value: ' Karanlık ' } });
    fireEvent.change(screen.getByLabelText(/Etiketler/), { target: { value: Array.from({ length: 12 }, (_, i) => `t${i}`).join(',') } });
    submit();
    submit();
    expect(screen.getByRole('button', { name: 'Yükleniyor…' })).toBeDisabled();
    expect(upload).toHaveBeenCalledTimes(1);
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('Preset paylaşılamadı');
    expect(screen.getByLabelText(/^Ad/)).toHaveValue(' Karanlık ');
    expect(close).not.toHaveBeenCalled();
    submit();
    await settle();
    expect(upload).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Karanlık', category: undefined, genre: undefined, isPublic: true }));
    expect(upload.mock.lastCall[0].tags).toHaveLength(10);
    expect(close).toHaveBeenCalledTimes(1);
    expect(told).toEqual([['“Karanlık” toplulukla paylaşıldı', 'success']]);
  });
});

it('the preset menu of an instrument leads to the library', () => {
  const community = vi.fn(), at = document.createElement('button');
  render(<PresetMenu p={{ presets: { factory: [], user: [] }, packs: { community, save() {}, open() {} } }} anchor={at} onClose={() => {}} />);
  fireEvent.click(button('Topluluk presetleri'));
  expect(community).toHaveBeenCalled();
});
