import { create } from 'zustand';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useSessions } from './useSessions';
import { studioRequest } from './sessionTransport';

export const ROOM_MESSAGE_LIMIT = 1000;
const idle = { messages: [], open: false, unread: 0, error: null };
let active;
export const useRoomChat = create(set => ({
  ...idle,
  setOpen: open => set(open ? { open, unread: 0 } : { open }),
  send: text => active?.send(text) ?? false,
  retry: clientId => active?.retry(clientId) ?? false,
}));
const key = message => message.userId + '/' + message.clientId;
const copy = (tr, en) => useLocaleStore.getState().locale === 'tr' ? tr : en;

// The socket/heartbeat announces only the room's latest number. Reading the
// messages in one ordered batch also heals gaps after sleep or reconnect.
export function startRoomChat({ roomId, userId }) {
  let conversation, joinedAt;
  function sync({ session }) {
    const member = session?.id === roomId && session.members?.find(person => person.id === userId);
    // An eviction followed by a quick re-invite can land in one roster
    // refresh. Abort old reads and clear local history even when the ID matches.
    if (!member || joinedAt !== member.joinedAt) {
      conversation?.close();
      conversation = null;
    }
    if (!member) return;
    joinedAt = member.joinedAt;
    conversation ??= openConversation(roomId, userId);
    conversation.sync(session.messageId);
  }
  const stop = useSessions.subscribe(sync);
  sync(useSessions.getState());
  return () => {
    stop();
    conversation?.close();
  };
}

function openConversation(roomId, userId) {
  const controller = new AbortController();
  const { signal } = controller;
  const path = '/sessions/' + roomId + '/messages';
  const timeout = () => AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  const here = () => !signal.aborted && active === chat && useSessions.getState().session?.id === roomId;
  let cursor = 0, latest = 0, fetching = false, timer;

  function confirm(batch) {
    if (!here()) return;
    useRoomChat.setState(({ messages, unread, open }) => {
      const all = new Map(messages.map(m => [key(m), m]));
      for (const message of batch) {
        if (!open && message.userId !== userId && !all.has(key(message))) unread++;
        all.set(key(message), message);
      }
      const ordered = [...all.values()].sort((a, b) => (a.id ?? Infinity) - (b.id ?? Infinity));
      return { messages: ordered.slice(-100), unread: Math.min(unread, 100), error: null };
    });
  }

  async function read() {
    if (!here() || fetching || timer || latest <= cursor) return;
    fetching = true;
    const announced = latest;
    try {
      const { messages } = await studioRequest(path + '?afterId=' + cursor, undefined, timeout());
      if (!here()) return;
      confirm(messages);
      // A POST acknowledgement can arrive ahead of someone else's message.
      // Advance the read cursor only from an ordered list, never from a POST.
      // A new participant cannot read earlier messages. An empty response
      // covers only what was announced before the request began.
      cursor = messages.at(-1)?.id ?? announced;
    } catch (error) {
      if (!here() || error.status === 403 || error.status === 404) return;
      useRoomChat.setState({ error: copy('Mesajlar alınamadı. Yeniden deneniyor…', 'Retrying message delivery…') });
      timer = setTimeout(() => { timer = null; read(); }, 3000);
      return;
    } finally { fetching = false; }
    if (latest > cursor) read();
  }

  function send(raw, clientId = crypto.randomUUID()) {
    const text = raw.trim();
    if (!here() || !text || text.length > ROOM_MESSAGE_LIMIT || useSessions.getState().session.members.length < 2) return false;
    const pending = { clientId, userId, text, id: null, createdAt: new Date().toISOString(), status: 'pending' };
    useRoomChat.setState(({ messages }) => ({
      messages: [...messages.filter(m => key(m) !== key(pending)), pending].slice(-100), error: null,
    }));
    studioRequest(path, { clientId, text }, timeout())
      .then(({ message }) => confirm([message]))
      .catch(error => {
        if (!here()) return;
        useRoomChat.setState(({ messages }) => ({
          messages: messages.map(m => key(m) === key(pending) && !m.id ? { ...m, status: 'failed' } : m),
          error: error.status === 429 ? copy('Çok hızlı yazıyorsun. Biraz bekleyip tekrar dene.', 'Wait a moment before retrying.') : null,
        }));
      });
    return true;
  }
  const chat = {
    send,
    retry(clientId) {
      const failed = useRoomChat.getState().messages.find(m => m.userId === userId && m.clientId === clientId && m.status === 'failed');
      return failed ? send(failed.text, clientId) : false;
    },
  };
  active = chat;
  useRoomChat.setState(idle);
  return {
    sync(messageId) {
      latest = Math.max(latest, messageId || 0);
      read();
    },
    close() {
      controller.abort();
      clearTimeout(timer);
      if (active === chat) {
        active = null;
        useRoomChat.setState(idle);
      }
    },
  };
}
