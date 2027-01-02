import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import FeedView from '@/features/media_panel/components/Feed/FeedView';
import ProjectCard from '@/features/media_panel/components/Feed/ProjectCard';
import CommentModal from '@/features/media_panel/components/Feed/CommentModal';
import InteractionsView from '@/features/media_panel/components/Interactions/InteractionsView';
import NotificationsView from '@/features/media_panel/components/Notifications/NotificationsView';
import PlaylistSelector from '@/features/media_panel/components/Playlist/PlaylistSelector';
import { apiClient, setToastHandler } from '@/services/api.js';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocaleStore } from '@/store/useLocaleStore';

const failure = (status, code) => Object.assign(new Error('English words of the server'), { status, code });
/** An answer that comes when the test says so */
function later() {
  const answer = {};
  answer.promise = new Promise((resolve, reject) => Object.assign(answer, { resolve, reject }));
  return answer;
}
const settle = (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const page = (content) => render(<MemoryRouter>{content}</MemoryRouter>);
const button = (name) => screen.getByRole('button', { name });
const song = (id, more) => ({ id, title: `Şarkı ${id}`, stats: { likes: 3 }, author: { id: 'neon', username: 'neon' }, ...more });

let told, seen;
beforeEach(() => {
  told = [];
  setToastHandler((text, type, _ms, action) => told.push([text, type, action?.label]));
  useLocaleStore.setState({ locale: 'tr' });
  useAuthStore.setState({ user: { id: 'me', username: 'ben' }, accessToken: 't', isAuthenticated: true, isGuest: false, signInOpen: false });
  seen = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(notice) { this.notice = notice; }
    observe() { seen.push(this); }
    disconnect() { seen = seen.filter((other) => other !== this); }
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  setToastHandler(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false, isGuest: true, signInOpen: false });
});
const scrollToEnd = () => act(async () => seen.forEach((observer) => observer.notice([{ isIntersecting: true }])));

describe('liking', () => {
  const heart = () => screen.getByTitle('Beğen');

  it('shows at once, asks once, and says what is wanted', async () => {
    const answer = later(), ask = vi.spyOn(apiClient, 'setLiked').mockReturnValue(answer.promise);
    page(<ProjectCard project={song('1')} />);
    fireEvent.click(heart());
    fireEvent.click(heart());
    expect(heart()).toHaveTextContent('4');
    expect(ask.mock.calls).toEqual([['1', true]]);
    await act(async () => answer.resolve({ liked: true, likeCount: 9 }));
    expect(heart()).toHaveTextContent('9');
    expect(heart()).toHaveAttribute('aria-pressed', 'true');
  });

  it('goes back exactly when it fails, with one message in the language of the user', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Project not found', code: undefined } }), { status: 404 })));
    page(<ProjectCard project={song('1', { isLiked: true })} />);
    fireEvent.click(heart());
    expect(heart()).toHaveTextContent('2');
    await settle(100);
    expect(heart()).toHaveTextContent('3');
    expect(heart()).toHaveAttribute('aria-pressed', 'true');
    expect(told).toEqual([['Beğeni geri alınamadı: Artık yerinde değil', 'error', undefined]]);
  });

  it('opens the sign-in window for a visitor and asks the server nothing', () => {
    useAuthStore.setState({ user: null, accessToken: null });
    const like = vi.spyOn(apiClient, 'setLiked'), follow = vi.spyOn(apiClient, 'setFollowing');
    page(<ProjectCard project={song('1')} />);
    fireEvent.click(heart());
    expect(useAuthStore.getState().signInOpen).toBe(true);
    useAuthStore.setState({ signInOpen: false });
    fireEvent.click(button('Takip Et'));
    expect(useAuthStore.getState().signInOpen).toBe(true);
    expect(like).not.toHaveBeenCalled();
    expect(follow).not.toHaveBeenCalled();
  });
});

describe('following', () => {
  it('shows on every button of that person, and goes back on all of them when it fails', async () => {
    const ask = vi.spyOn(apiClient, 'setFollowing').mockResolvedValueOnce({ isFollowing: true }).mockRejectedValueOnce(failure(500));
    page(<><ProjectCard project={song('1')} /><ProjectCard project={song('2')} /></>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Takip Et' })[0]);
    await settle();
    expect(screen.getAllByRole('button', { name: 'Takipte' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Takipte' })[1]);
    await settle();
    expect(screen.getAllByRole('button', { name: 'Takipte' })).toHaveLength(2);
    expect(ask.mock.calls).toEqual([['neon', true], ['neon', false]]);
  });
});

it('sharing puts the link on the clipboard; a server that forgets it says nothing', async () => {
  const writeText = vi.fn().mockResolvedValue();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.spyOn(apiClient, 'shareProject').mockRejectedValue(failure(500));
  page(<ProjectCard project={song('1')} />);
  fireEvent.click(screen.getByTitle('Paylaş'));
  await settle();
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/daw?project=1`);
  expect(told).toEqual([['Bağlantı kopyalandı', 'success', undefined]]);
});

describe('the feed', () => {
  const songs = () => screen.queryAllByRole('article').map((card) => within(card).getByRole('heading').textContent);

  it('that could not be loaded does not look empty, and tries again', async () => {
    vi.spyOn(apiClient, 'getFeed').mockRejectedValueOnce(failure(500)).mockResolvedValue({ projects: [song('1')] });
    page(<FeedView />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Akış yüklenemediSunucuda bir hata oldu');
    expect(screen.queryByText('Henüz yayınlanmış beat yok')).toBeNull();
    fireEvent.click(button('Tekrar Dene'));
    await settle();
    expect(songs()).toEqual(['Şarkı 1']);
    expect(told).toEqual([]);
  });

  it('keeps the answer of the last filter, however late an older one comes', async () => {
    const first = later();
    vi.spyOn(apiClient, 'getFeed').mockReturnValueOnce(first.promise).mockResolvedValue({ projects: [song('popular')] });
    page(<FeedView />);
    fireEvent.click(button('Popüler'));
    await settle();
    await act(async () => first.resolve({ projects: [song('recent')] }));
    expect(songs()).toEqual(['Şarkı popular']);
  });

  it('a next page that fails leaves the songs; nothing stands there twice', async () => {
    const more = { pagination: { hasMore: true } };
    const ask = vi.spyOn(apiClient, 'getFeed').mockResolvedValueOnce({ projects: [song('1'), song('2')], ...more })
      .mockRejectedValueOnce(failure(429)).mockResolvedValue({ projects: [song('2'), song('3')], pagination: { hasMore: false } });
    page(<FeedView />);
    await settle();
    await scrollToEnd();
    expect(songs()).toEqual(['Şarkı 1', 'Şarkı 2']);
    expect(screen.getByRole('alert')).toHaveTextContent('Kısa sürede çok istek gitti');
    await scrollToEnd(); // it does not go on asking by itself
    expect(ask).toHaveBeenCalledTimes(2);
    fireEvent.click(button('Tekrar Dene'));
    await settle();
    expect(songs()).toEqual(['Şarkı 1', 'Şarkı 2', 'Şarkı 3']);
    expect(ask.mock.calls.map(([asked]) => asked.page)).toEqual([1, 2, 2]);
  });

  it('asks the server for what is typed, once the typing stops', async () => {
    const ask = vi.spyOn(apiClient, 'getFeed').mockResolvedValue({ projects: [song('1')] });
    page(<FeedView />);
    await settle();
    const box = screen.getByRole('textbox');
    for (const value of ['u', 'uz', 'uza', 'uzak ']) fireEvent.change(box, { target: { value } });
    expect(screen.queryByText('Aramana uyan beat bulunamadı')).toBeNull(); // not known yet
    ask.mockResolvedValue({ projects: [song('far')] });
    await settle(400);
    expect(ask.mock.calls.map(([asked]) => asked.search)).toEqual(['', 'uzak']);
    expect(songs()).toEqual(['Şarkı far']);
  });

  it('of the people one follows asks a visitor to sign in, and tells a member whom to follow', async () => {
    const ask = vi.spyOn(apiClient, 'getFeed').mockResolvedValue({ projects: [] });
    useAuthStore.setState({ user: null, accessToken: null });
    page(<FeedView />);
    await settle();
    fireEvent.click(button('Takip Edilenler'));
    await settle();
    expect(screen.getByText('Burası üyelere özel')).toBeInTheDocument();
    expect(ask).toHaveBeenCalledTimes(1);
    await act(async () => useAuthStore.setState({ user: { id: 'me' }, accessToken: 't' }));
    await settle();
    expect(screen.getByText('Takip ettiklerinden henüz beat yok')).toBeInTheDocument();
  });
});

describe('comments', () => {
  const comment = (id, more) => ({ id, text: `Yorum ${id}`, createdAt: '2027-01-01', author: { id: 'neon', username: 'neon' }, replies: [], ...more });
  const open = (props) => page(<CommentModal projectId="1" ownerId="neon" isOpen onClose={() => {}} {...props} />);
  const box = () => screen.getByPlaceholderText(/Yorum yaz/);

  it('that could not be loaded do not look like none', async () => {
    vi.spyOn(apiClient, 'getComments').mockRejectedValueOnce(failure(500)).mockResolvedValue({ comments: [comment('a')], commentCount: 1 });
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Yorumlar yüklenemedi');
    fireEvent.click(button('Tekrar Dene'));
    expect(await screen.findByText('Yorum a')).toBeInTheDocument();
  });

  it('keeps what was written when it could not be sent, and sends it once', async () => {
    vi.spyOn(apiClient, 'getComments').mockResolvedValue({ comments: [], commentCount: 0 });
    const first = later(), count = vi.fn();
    const send = vi.spyOn(apiClient, 'addComment').mockReturnValueOnce(first.promise)
      .mockResolvedValue({ comment: comment('b', { text: 'Çok iyi' }), commentCount: 8 });
    open({ onCommentCountChange: count });
    await settle();
    fireEvent.change(box(), { target: { value: 'Çok iyi' } });
    const enter = () => fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true });
    enter();
    enter();
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => first.reject(failure(500)));
    expect(box()).toHaveValue('Çok iyi');
    expect(told.map(([text]) => text)).toEqual(['Yorum gönderilemedi']);
    enter();
    await settle();
    expect(box()).toHaveValue('');
    expect(count).toHaveBeenLastCalledWith(8);
  });

  it('asks before deleting, shows that it is under way, and stays when it fails', async () => {
    const reply = comment('r', { parentId: 'a', text: 'Yanıt' });
    vi.spyOn(apiClient, 'getComments').mockResolvedValue({ comments: [comment('a', { author: { id: 'me', username: 'ben' }, replies: [reply] })], commentCount: 2 });
    const first = later();
    const del = vi.spyOn(apiClient, 'deleteComment').mockReturnValueOnce(first.promise).mockResolvedValue({ commentCount: 0 });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Sil' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('1 yanıt');
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sil' }));
    expect(dialog).toHaveTextContent('Siliniyor…');
    await act(async () => first.reject(failure(500)));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Sunucuda bir hata oldu');
    expect(screen.getByText('Yorum a')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sil' }));
    await settle();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByText('Yorum a')).toBeNull();
  });

  it('the owner of the song may take down any, others only their own', async () => {
    vi.spyOn(apiClient, 'getComments').mockResolvedValue({ comments: [comment('a')], commentCount: 1 });
    open({ ownerId: 'somebody' });
    await screen.findByText('Yorum a');
    expect(screen.queryByRole('button', { name: 'Sil' })).toBeNull();
    cleanup();
    open({ ownerId: 'me' });
    expect(await screen.findByRole('button', { name: 'Sil' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Düzenle' })).toBeNull();
  });
});

describe('playlists', () => {
  const lists = [{ id: 'a', name: 'Gece', projectCount: 2, hasProject: false }];
  const open = () => page(<PlaylistSelector projectId="1" isOpen onClose={() => {}} />);

  it('that could not be loaded do not look like none, and nothing is made meanwhile', async () => {
    vi.spyOn(apiClient, 'getPlaylists').mockRejectedValueOnce(failure(500)).mockResolvedValue({ playlists: lists });
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Listeler yüklenemedi');
    expect(screen.getByPlaceholderText('Yeni liste adı…')).toBeDisabled();
    fireEvent.click(button('Tekrar Dene'));
    expect(await screen.findByText('Gece')).toBeInTheDocument();
  });

  it('takes the song in once, also for a quick second click', async () => {
    vi.spyOn(apiClient, 'getPlaylists').mockResolvedValue({ playlists: lists });
    const answer = later(), put = vi.spyOn(apiClient, 'setInPlaylist').mockReturnValue(answer.promise);
    open();
    const row = await screen.findByRole('button', { name: /^Gece/ });
    fireEvent.click(row);
    fireEvent.click(row);
    expect(put.mock.calls).toEqual([['a', '1', true]]);
    await act(async () => answer.resolve({}));
    expect(row).toHaveAttribute('aria-pressed', 'true');
    expect(row).toHaveTextContent('3 proje');
  });

  it('a new list is there although the song did not get into it', async () => {
    vi.spyOn(apiClient, 'getPlaylists').mockResolvedValue({ playlists: [] });
    vi.spyOn(apiClient, 'createPlaylist').mockResolvedValue({ playlist: { id: 'n', name: 'Sabah', projectCount: 0, hasProject: false } });
    vi.spyOn(apiClient, 'setInPlaylist').mockRejectedValue(failure(404));
    open();
    await settle();
    fireEvent.change(screen.getByPlaceholderText('Yeni liste adı…'), { target: { value: 'Sabah' } });
    fireEvent.submit(screen.getByPlaceholderText('Yeni liste adı…').form);
    await settle();
    expect(button(/^Sabah/)).toHaveAttribute('aria-pressed', 'false');
    expect(told.map(([text]) => text)).toEqual(['Liste değiştirilemedi']);
  });

  it('can be renamed and deleted', async () => {
    vi.spyOn(apiClient, 'getPlaylists').mockResolvedValue({ playlists: lists });
    const rename = vi.spyOn(apiClient, 'renamePlaylist').mockResolvedValue({}), del = vi.spyOn(apiClient, 'deletePlaylist').mockResolvedValue({});
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Yeniden adlandır: Gece' }));
    const box = screen.getByRole('textbox', { name: 'Yeniden adlandır' });
    fireEvent.change(box, { target: { value: 'Uzun gece' } });
    fireEvent.submit(box.form);
    await settle();
    expect(rename).toHaveBeenCalledWith('a', 'Uzun gece');
    fireEvent.click(button('Sil: Uzun gece'));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sil' }));
    await settle();
    expect(screen.getByText('Henüz çalma listen yok')).toBeInTheDocument();
  });
});

describe('notifications', () => {
  const notice = (id, isRead = false) => ({ id, type: 'user_followed', isRead, createdAt: '2027-01-01', data: { followerUsername: id } });
  const load = (list, hasMore = false) => vi.spyOn(apiClient, 'getNotifications').mockResolvedValue({ notifications: list, unreadCount: list.filter((n) => !n.isRead).length, pagination: { hasMore } });

  it('are not asked for without a member', () => {
    useAuthStore.setState({ user: null, accessToken: null });
    const ask = load([]), activity = vi.spyOn(apiClient, 'getInteractions');
    page(<><NotificationsView /><InteractionsView /></>);
    expect(screen.getAllByText('Burası üyelere özel')).toHaveLength(2);
    expect(ask).not.toHaveBeenCalled();
    expect(activity).not.toHaveBeenCalled();
  });

  it('one that fails to go stays and says so; one that is gone already just leaves', async () => {
    load([notice('a'), notice('b')]);
    vi.spyOn(apiClient, 'deleteNotification').mockRejectedValueOnce(failure(500)).mockRejectedValueOnce(failure(404));
    page(<NotificationsView />);
    const items = () => screen.queryAllByRole('button', { name: 'Sil' });
    await settle();
    fireEvent.click(items()[0]);
    await settle();
    expect(items()).toHaveLength(2);
    expect(told).toEqual([['Bildirim silinemedi: Sunucuda bir hata oldu. Biraz sonra yeniden dene.', 'error', undefined]]);
    fireEvent.click(items()[0]);
    await settle();
    expect(items()).toHaveLength(1);
    expect(told).toHaveLength(1);
    expect(document.querySelector('.notifications-view__badge')).toHaveTextContent('1');
  });

  it('asks again for the page that moved up when some were deleted', async () => {
    const ask = load(Array.from({ length: 20 }, (_, i) => notice(`n${i}`)), true);
    vi.spyOn(apiClient, 'deleteNotification').mockResolvedValue({});
    page(<NotificationsView />);
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: 'Sil' })[0]);
    await settle();
    await scrollToEnd();
    await waitFor(() => expect(ask.mock.calls.map(([asked]) => asked.page)).toEqual([1, 1]));
  });
});
