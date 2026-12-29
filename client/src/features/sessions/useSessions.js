import { create } from 'zustand';
import { useLocaleStore } from '@/store/useLocaleStore';
import { savesDone } from '@/lib/project/pendingSaves';
import { studioRequest } from './sessionTransport';

const localized = (tr, en) => useLocaleStore.getState().locale === 'tr' ? tr : en;
export function sessionError(error) {
  if (error.code === 'UNSAVED') return localized('Önce açık projendeki değişiklikleri kaydet.', 'Save your open project before joining.');
  if (error.code === 'SESSION_ASSET') return localized('Bu oturumda yeni yerel ses dosyaları paylaşılamıyor.', 'New local audio files cannot be shared in this session.');
  if (error.code === 'USER_OFFLINE') return localized('Müzisyen artık çevrimiçi değil.', 'This musician is no longer online.');
  if (error.code === 'SESSION_BUSY') return localized('Müzisyenlerden biri başka bir oturumda.', 'One of you is already in a session.');
  if (error.code === 'INVITE_LIMIT') return localized('Çok sık davet gönderdin. Bir dakika sonra tekrar dene.', 'Too many invitations. Try again in a minute.');
  if (error.code === 'INVITE_EXPIRED') return localized('Bu davetin süresi doldu.', 'The invitation expired.');
  if (error.status === 409) return localized('Proje veya kontrol değişti. Güncel durumu kontrol et.', 'Project or control changed. Check the current state.');
  if (error.status === 403 || error.status === 404) return localized('Bu oturuma erişilemiyor.', 'This session is unavailable.');
  return localized('Oturum işlemi tamamlanamadı. Bağlantını kontrol edip yeniden dene.', 'Session action failed. Check the connection and try again.');
}

let account;
let workspace;
let guard;
const viewers = new Set();
const watched = new Map();
export function onSessionView(fn) { viewers.add(fn); return () => viewers.delete(fn); }
export function receiveFrame(frame) {
  if (frame.epoch === useSessions.getState().session?.epoch) viewers.forEach(fn => fn(frame));
}
export function protectCurrentProject(fn) {
  guard = fn;
  return () => { if (guard === fn) guard = null; };
}
export function bindWorkspace(editor) {
  workspace = editor;
  return () => { if (workspace === editor) workspace = null; };
}

const idle = {
  people: [], projects: [], incoming: [], outgoing: [], session: null,
  connected: false, ready: false, busy: false, blocked: false, error: null, saveState: 'saved',
};
const current = () => useSessions.getState();
const patch = changes => useSessions.setState(changes);
export function receiveSession(next) {
  const prev = current().session;
  if (prev && (prev.id !== next.id || next.epoch < prev.epoch || next.seq < prev.seq)) return;
  const changed = prev && (prev.epoch !== next.epoch || prev.seq !== next.seq);
  // The next pilot must have the last confirmed snapshot before input is enabled.
  if (changed && workspace && !workspace.hasRevision(next)) patch({ blocked: true });
  patch({ session: next, connected: true });
}
async function safeToOpen() {
  await savesDone();
  if (guard && !guard()) throw Object.assign(new Error('Unsaved project'), { code: 'UNSAVED' });
}
function openRoom(room) {
  if (!room || !account) return;
  sessionStorage.setItem('daw-auto-start', 'true');
  account.navigate('/daw?project=' + room.projectId + '&session=' + room.id);
}
export function checkMembership() {
  patch({ connected: false });
  account?.schedule(0);
}
function exitRoom() {
  const wasOpen = new URLSearchParams(location.search).has('session');
  patch({ session: null, ready: false, blocked: false, saveState: 'saved' });
  if (wasOpen) account?.navigate('/media', { replace: true });
}
async function action(fn, block = false) {
  if (!account || current().busy) return false;
  const client = account;
  client.generation++;
  patch({ busy: true, error: null, ...(block ? { blocked: true } : {}) });
  try {
    await fn(client);
    return client === account;
  } catch (error) {
    if (client === account) patch({ error: sessionError(error) });
    return false;
  } finally {
    if (client === account) {
      const blocked = !!(workspace && current().session && !workspace.hasRevision(current().session));
      patch({ busy: false, blocked });
      client.schedule(current().session ? 2300 : 550);
    }
  }
}
async function control(command, body = {}) {
  const session = current().session;
  if (!session || !workspace) throw new Error('Studio closed');
  if (session.pilotId === account.user && command !== 'mode' && (command !== 'end' || body.save)) await workspace.flush();
  const latest = current().session;
  if (latest?.id !== session.id || latest.epoch !== session.epoch) throw new Error('Control changed');
  const res = await studioRequest('/sessions/' + session.id + '/' + command, {
    epoch: session.epoch, ...(command === 'request' ? {} : { seq: latest.seq }), ...body,
  }, account.signal);
  if (res.session) receiveSession(res.session);
  else if (command === 'leave' || command === 'end') exitRoom();
}

export const useSessions = create(() => ({
  ...idle,
  clearError: () => patch({ error: null }),
  sendView: data => workspace?.send(data),
  sendPointer: point => workspace?.point(point),
  searchPeople(query) {
    if (!account) return;
    account.search = query.replace(/^@/, '').slice(0, 100);
    account.schedule(50);
  },
  watchUser(id) {
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) return () => {};
    watched.set(id, (watched.get(id) || 0) + 1);
    if (watched.get(id) === 1) account?.schedule(180);
    return () => {
      const count = watched.get(id) - 1;
      if (count) watched.set(id, count); else watched.delete(id);
    };
  },
  loadProjects: () => action(async client => {
    const { projects } = await studioRequest('/projects', undefined, client.signal);
    if (account === client) patch({ projects });
  }),
  invite: (toUserId, projectId) => action(async client => {
    await safeToOpen();
    if (projectId === 'new') {
      const { ProjectSerializer } = await import('@/lib/project/ProjectSerializer');
      const { projectService } = await import('@/services/projectService');
      if (account !== client) return;
      const project = await projectService.createProject({
        ...ProjectSerializer.createEmptyProjectTemplate({ forceEmpty: true }),
        title: 'DAWG Sessions · ' + new Date().toLocaleDateString(),
      });
      projectId = project.id;
    }
    const { invite } = await studioRequest('/invites', { toUserId, projectId }, client.signal);
    if (account !== client) return;
    client.sent.add(invite.id);
    patch({ outgoing: [invite, ...current().outgoing.filter(i => i.id !== invite.id)] });
  }),
  accept: id => action(async client => {
    await safeToOpen();
    const { session } = await studioRequest('/invites/' + id + '/accept', {}, client.signal);
    if (account !== client) return;
    receiveSession(session);
    patch({ incoming: [] });
    await safeToOpen();
    openRoom(session);
  }),
  decline: id => action(client => studioRequest('/invites/' + id + '/decline', {}, client.signal)),
  cancel: id => action(client => studioRequest('/invites/' + id + '/cancel', {}, client.signal)),
  rejoin: () => action(async client => { await safeToOpen(); if (account === client) openRoom(current().session); }),
  setFreeControl: freeControl => action(() => control('mode', { freeControl })),
  requestControl: () => action(() => control('request')),
  passControl: () => action(() => control('pass'), true),
  handoff: () => action(() => control('handoff'), true),
  end: save => action(() => control('end', { save }), true),
  leave: () => action(() => control('leave'), true),
  saveDraft: () => workspace?.flush().catch(() => {}),
}));

// The account stays reachable while moving between Media and the studio.
// Invalidate outstanding reads on sign-out and on every explicit mutation.
export function startSessions(user, navigate) {
  const abort = new AbortController();
  let timer, running = false, again = false, lastSync = 0;
  const client = {
    user, navigate, signal: abort.signal, generation: 0, search: '', sent: new Set(),
    schedule(ms) {
      clearTimeout(timer);
      if (!abort.signal.aborted) timer = setTimeout(sync, Math.max(ms, lastSync + 1550 - Date.now()));
    },
  };
  const clientId = crypto.randomUUID();
  account = client;
  async function sync() {
    if (running) { again = true; return; }
    if (current().busy || account !== client) return;
    running = true;
    lastSync = Date.now();
    const generation = client.generation;
    try {
      const result = await studioRequest('/sync', {
        clientId, visibleUserIds: [...watched.keys()].slice(-250), search: client.search,
      }, AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]));
      if (account !== client || generation !== client.generation) return;
      const { session, ...directory } = result;
      const previous = current();
      const startedHere = !previous.session && session?.ownerId === user &&
        previous.outgoing.some(i => client.sent.has(i.id) && i.projectId === session.projectId);
      patch({ ...directory, connected: true });
      if (session) receiveSession(session);
      else if (previous.session) exitRoom();
      if (startedHere) {
        client.sent.clear();
        await safeToOpen();
        if (client === account && current().session?.id === session.id) openRoom(session);
      }
    } catch (error) {
      if (client === account && generation === client.generation) {
        if (error.code === 'UNSAVED') patch({ error: sessionError(error) });
        else patch({ connected: false });
      }
    } finally {
      running = false;
      if (account === client) {
        const delay = current().outgoing.length ? 1550 : document.hidden ? 12000 : current().session ? 3000 : 4500;
        client.schedule(again ? 0 : delay);
        again = false;
      }
    }
  }
  const wake = () => { if (!document.hidden) client.schedule(0); };
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  client.schedule(0);
  return () => {
    clearTimeout(timer);
    abort.abort();
    window.removeEventListener('online', wake);
    document.removeEventListener('visibilitychange', wake);
    if (client === account) { account = null; patch(idle); }
  };
}
