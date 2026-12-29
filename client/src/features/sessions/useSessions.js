import { create } from 'zustand';
import { useLocaleStore } from '@/store/useLocaleStore';
import { savesDone } from '@/lib/project/pendingSaves';
import { studioRequest } from './sessionTransport';
import { activeRequester, availableEditors, canEditSession, isSessionPilot, memberRole } from './sessionRoles';

const localized = (tr, en) => useLocaleStore.getState().locale === 'tr' ? tr : en;
export function sessionError(error) {
  if (error.code === 'UNSAVED') return localized('Önce açık projendeki değişiklikleri kaydet.', 'Save your open project before joining.');
  if (error.code === 'SESSION_ASSET') return localized('Bu oturumda yeni yerel ses dosyaları paylaşılamıyor.', 'New local audio files cannot be shared in this session.');
  if (error.code === 'USER_OFFLINE') return localized('Müzisyen artık çevrimiçi değil.', 'This musician is no longer online.');
  if (error.code === 'SESSION_FULL') return localized('Oda dolu.', 'This room is full.');
  if (error.code === 'LISTENER_ONLY') return localized('Dinleyiciler kontrol alamaz.', 'Listeners cannot take control.');
  if (error.code === 'CONTROL_PENDING') return localized('Sırada bir kontrol isteği var.', 'A control request is already pending.');
  if (error.code === 'HANDOFF_TARGET_REQUIRED') return localized('Kontrolü devredeceğin kişiyi seç.', 'Select who should take control.');
  if (error.code === 'PILOT_ACTIVE') return localized('Önce stüdyo kontrolünü devret.', 'Transfer studio control first.');
  if (error.code === 'NOT_OWNER') return localized('Bu işlemi yalnızca oda sahibi yapabilir.', 'Only the room owner can do this.');
  if (error.code === 'INVITE_ROLE_CONFLICT') return localized('Rolü değiştirmek için önce bekleyen daveti iptal et.', 'Cancel the pending invitation before changing its role.');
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
export function followsSession() {
  const { session, ready, blocked } = current();
  return Boolean(workspace && ((ready && blocked) || !isSessionPilot(session, workspace.userId)));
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
  if (prev && (prev.id !== next.id || next.epoch < prev.epoch || next.seq < prev.seq
      || (next.rosterVersion ?? 0) < (prev.rosterVersion ?? 0))) return false;
  if (account && !memberRole(next, account.user)) {
    if (prev) exitRoom();
    return false;
  }
  const changed = prev && (prev.epoch !== next.epoch || prev.seq !== next.seq);
  // The next pilot must have the last confirmed snapshot before input is enabled.
  if (changed && workspace && !workspace.hasRevision(next)) patch({ blocked: true });
  patch({ session: next, connected: true });
  return true;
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
function exitRoom(remote = true) {
  if (account) account.generation++;
  const wasOpen = new URLSearchParams(location.search).has('session');
  const roomId = current().session?.id;
  patch({ session: null, ready: false, blocked: false, saveState: 'saved',
    // A missing membership can also mean removal. Only announce what we know.
    error: remote && wasOpen ? localized('Oturumun sona erdi. Medya’ya döndün.', 'Your session ended. You’re back in Media.') : null,
    outgoing: current().outgoing.filter(invite => !roomId || invite.sessionId !== roomId) });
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
function reject(code = 'SESSION_CHANGED') {
  throw Object.assign(new Error(code), { code, status: 409 });
}

function checkControl(session, user, command, body) {
  if (command === 'leave') return;
  if (!canEditSession(session, user)) reject('LISTENER_ONLY');
  const pilot = isSessionPilot(session, user);
  const owner = user === session.ownerId;
  if (command === 'mode' || command === 'end') {
    if (!owner) reject('NOT_OWNER');
    if (body.save && !pilot) reject('PILOT_ACTIVE');
    return;
  }
  if (command === 'request') {
    if (pilot || activeRequester(session)) reject('CONTROL_PENDING');
    return;
  }
  if (command === 'pass' && (!pilot || !session.freeControl || activeRequester(session) !== body.toUserId)) reject();
  if (!pilot) {
    const previous = session.members?.find(member => member.id === session.pilotId);
    if (!owner || previous?.online !== false || body.toUserId !== user) reject('PILOT_ACTIVE');
  }
  if (!availableEditors(session, session.pilotId).some(person => person.id === body.toUserId)) {
    reject('HANDOFF_TARGET_REQUIRED');
  }
}

async function control(command, body = {}) {
  const session = current().session;
  const client = account;
  const editor = workspace;
  if (!session || !editor) reject();
  const pilot = isSessionPilot(session, client.user);
  // Pin the recipient before flushing. A new request or a participant leaving
  // during the save must never redirect control to somebody else.
  if (command === 'pass') body.toUserId = session.requestedBy;
  if (command === 'handoff' && !body.toUserId) {
    const others = availableEditors(session, session.pilotId);
    if (!pilot) body.toUserId = client.user;
    else if (activeRequester(session)) body.toUserId = session.requestedBy;
    else if (others.length === 1) body.toUserId = others[0].id;
  }
  checkControl(session, client.user, command, body);
  if (pilot && command !== 'mode' && (command !== 'end' || body.save)) await editor.flush();
  const latest = current().session;
  if (client !== account || workspace !== editor || latest?.id !== session.id || latest.epoch !== session.epoch) reject();
  checkControl(latest, client.user, command, body);
  const res = await studioRequest('/sessions/' + session.id + '/' + command, {
    epoch: session.epoch, ...(command === 'request' ? {} : { seq: latest.seq }), ...body,
  }, client.signal);
  if (client !== account || current().session?.id !== session.id) return;
  if (res.session) receiveSession(res.session);
  else if (command === 'leave' || command === 'end') exitRoom(false);
}

function changeMember(userId, command, role) {
  return action(async client => {
    const room = current().session;
    if (!room || room.ownerId !== client.user || userId === client.user) reject('NOT_OWNER');
    if (!room.members?.some(member => member.id === userId)) reject();
    if (command === 'role' && !['editor', 'listener'].includes(role)) reject();
    if (userId === room.pilotId) reject('PILOT_ACTIVE');
    const { session } = await studioRequest('/sessions/' + room.id + '/members/' + encodeURIComponent(userId) + '/' + command,
      { epoch: room.epoch, ...(command === 'role' ? { role } : {}) }, client.signal);
    if (client === account && current().session?.id === room.id) receiveSession(session);
  });
}

function dismiss(id, command) {
  return action(async client => {
    await studioRequest('/invites/' + id + '/' + command, {}, client.signal);
    if (client !== account) return;
    client.sent.delete(id);
    const list = command === 'decline' ? 'incoming' : 'outgoing';
    patch({ [list]: current()[list].filter(invite => invite.id !== id) });
  });
}

export const useSessions = create(() => ({
  ...idle,
  clearError: () => patch({ error: null }),
  sendView(data) {
    if (isSessionPilot(current().session, account?.user ?? workspace?.userId)) workspace?.send(data);
  },
  sendPointer(point) {
    const user = account?.user ?? workspace?.userId;
    const session = current().session;
    if (canEditSession(session, user) && session.pilotId !== user) workspace?.point(point);
  },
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
  invite: (toUserId, projectId, role = 'editor', sessionId) => action(async client => {
    const room = current().session;
    if (!['editor', 'listener'].includes(role)) reject();
    if (room) {
      if (room.ownerId !== client.user) reject('NOT_OWNER');
      if ((sessionId && sessionId !== room.id) || (projectId && projectId !== room.projectId)) reject('SESSION_BUSY');
      if (room.members.some(person => person.id === toUserId)) reject('SESSION_BUSY');
      if (room.members.length >= (room.capacity ?? 8)) reject('SESSION_FULL');
      projectId = room.projectId;
      sessionId = room.id;
    } else {
      if (sessionId) reject();
      await safeToOpen();
      if (client !== account || current().session) reject();
    }
    if (projectId === 'new') {
      const { ProjectSerializer } = await import('@/lib/project/ProjectSerializer');
      const { projectService } = await import('@/services/projectService');
      if (account !== client || current().session) reject();
      const project = await projectService.createProject({
        ...ProjectSerializer.createEmptyProjectTemplate({ forceEmpty: true }),
        title: 'DAWG Sessions · ' + new Date().toLocaleDateString(),
      });
      projectId = project.id;
    }
    if (account !== client || current().session?.id !== room?.id) reject();
    const { invite } = await studioRequest('/invites', { toUserId, projectId, role, sessionId }, client.signal);
    if (account !== client || current().session?.id !== room?.id) return;
    if (!room) client.sent.add(invite.id);
    patch({ outgoing: [invite, ...current().outgoing.filter(i => i.id !== invite.id)] });
  }),
  accept: id => action(async client => {
    if (current().session) reject('SESSION_BUSY');
    await safeToOpen();
    if (client !== account || current().session) reject('SESSION_BUSY');
    const { session } = await studioRequest('/invites/' + id + '/accept', {}, client.signal);
    if (account !== client) return;
    receiveSession(session);
    client.sent.clear();
    patch({ incoming: [], outgoing: [] });
    await safeToOpen();
    if (client === account && current().session?.id === session.id) openRoom(session);
  }),
  decline: id => dismiss(id, 'decline'),
  cancel: id => dismiss(id, 'cancel'),
  rejoin: () => action(async client => { await safeToOpen(); if (account === client) openRoom(current().session); }),
  setFreeControl: freeControl => action(() => control('mode', { freeControl })),
  requestControl: () => action(() => control('request')),
  passControl: () => action(() => control('pass'), true),
  handoff: toUserId => action(() => control('handoff', { toUserId }), true),
  setMemberRole: (userId, role) => changeMember(userId, 'role', role),
  removeMember: userId => changeMember(userId, 'remove'),
  end: save => action(() => control('end', { save }), true),
  leave: () => action(() => control('leave'), true),
  saveDraft() {
    if (isSessionPilot(current().session, account?.user ?? workspace?.userId)) return workspace?.flush().catch(() => {});
  },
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
    const beforeRead = current().session;
    try {
      const result = await studioRequest('/sync', {
        clientId, visibleUserIds: [...watched.keys()].slice(-250), search: client.search,
      }, AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]));
      if (account !== client || generation !== client.generation) return;
      const { session, ...directory } = result;
      const previous = current();
      const startedHere = !previous.session && session?.ownerId === user &&
        previous.outgoing.some(i => !i.sessionId && client.sent.has(i.id) && i.projectId === session.projectId);
      patch({ ...directory, connected: true });
      if (previous.session && session?.id !== previous.session.id) {
        // A sync started before a new membership cannot evict that membership.
        if (beforeRead?.id !== previous.session.id || beforeRead.rosterVersion !== previous.session.rosterVersion) return;
        exitRoom();
      }
      if (session) receiveSession(session);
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
