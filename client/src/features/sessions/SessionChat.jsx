import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, Clock3, MessageCircle, RotateCw, Send, X } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import { ROOM_MESSAGE_LIMIT, useRoomChat } from './useRoomChat';
import './SessionChat.css';

const ChatMessage = memo(function ChatMessage({ message, name, mine, readOnly, tr }) {
  const pending = message.status === 'pending';
  const failed = message.status === 'failed';
  const time = new Date(message.createdAt);
  return <div className="session-chat__message" data-mine={mine} data-state={message.status}>
    <div className="session-chat__byline">
      <strong>{name || (tr ? 'Katılımcı' : 'Participant')}</strong>
      <time dateTime={message.createdAt}>
        {time.toLocaleTimeString(tr ? 'tr-TR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}
      </time>
    </div>
    <p dir="auto">{message.text}</p>
    {pending && <span className="session-chat__delivery"><Clock3 size={12} />
      {tr ? 'Gönderiliyor…' : 'Sending…'}</span>}
    {failed && <span className="session-chat__delivery">
      {tr ? 'Gönderilemedi' : 'Not sent'}
      {!readOnly && <button type="button" onClick={() => useRoomChat.getState().retry(message.clientId)}>
        <RotateCw size={12} />{tr ? 'Tekrar dene' : 'Retry'}
      </button>}
    </span>}
  </div>;
});

const MessageLog = memo(function MessageLog({ members, me, readOnly, tr, follow }) {
  const messages = useRoomChat(s => s.messages);
  const log = useRef(null);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    if (follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, follow]);
  useLayoutEffect(() => {
    const node = log.current;
    if (typeof ResizeObserver !== 'function') return;
    const resize = new ResizeObserver(() => {
      if (follow.current) node.scrollTop = node.scrollHeight;
    });
    resize.observe(node);
    return () => resize.disconnect();
  }, [follow]);

  const scroll = () => {
    const node = log.current;
    follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 28;
    setAway(!follow.current);
  };
  return <div className="session-chat__history">
    <div ref={log} role="log" className="session-chat__log" tabIndex={0} onScroll={scroll}
      aria-live="polite" aria-relevant="additions" aria-label={tr ? 'Mesajlar' : 'Messages'}>
      {!messages.length && <div className="session-chat__empty">
        <MessageCircle size={26} strokeWidth={1.6} />
        {tr ? 'Henüz mesaj yok' : 'No messages yet'}
      </div>}
      {messages.map(message => {
        const person = members.find(m => m.id === message.userId);
        return <ChatMessage key={message.userId + '/' + (message.clientId ?? message.id)}
          message={message} name={person?.displayName || person?.username}
          mine={message.userId === me} readOnly={readOnly} tr={tr} />;
      })}
    </div>
    {away && <button className="session-chat__latest" type="button" onClick={() => {
      log.current.scrollTop = log.current.scrollHeight;
      scroll();
    }}><ArrowDown size={13} />{tr ? 'Son mesaja git' : 'Jump to latest'}</button>}
  </div>;
});

export default function SessionChat({ members, me }) {
  const tr = useLocale().locale === 'tr';
  const id = useId();
  const open = useRoomChat(s => s.open);
  const unread = useRoomChat(s => s.unread);
  const error = useRoomChat(s => s.error);
  const setOpen = useRoomChat(s => s.setOpen);
  const button = useRef(null);
  const input = useRef(null);
  const dismiss = useRef(null);
  const follow = useRef(true);
  const [draft, setDraft] = useState('');
  const title = tr ? 'Oda sohbeti' : 'Room chat';
  const label = !open && unread ? title + ' · ' + unread + (tr ? ' okunmamış mesaj' : ' unread') : title;
  const readOnly = !members.some(m => m.id !== me);
  const valid = !readOnly && draft.trim() && draft.length <= ROOM_MESSAGE_LIMIT;
  useLayoutEffect(() => {
    if (open) (input.current || dismiss.current)?.focus({ preventScroll: true });
    else follow.current = true;
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  const send = () => {
    if (!valid) return;
    if (useRoomChat.getState().send(draft.trim())) {
      follow.current = true;
      setDraft('');
    }
    input.current?.focus({ preventScroll: true });
  };
  const keyDown = e => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.target === input.current && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) send();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
    }
  };

  return <>
    <button type="button" className="session-button session-chat-toggle" ref={button} data-session-chat-toggle
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      aria-label={label} title={label} onClick={() => open ? close() : setOpen(true)}>
      <MessageCircle size={16} aria-hidden="true" />
      {!open && unread > 0 && <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>
    {open && createPortal(
      <section id={id} data-session-ui data-session-chat className="session-chat" role="dialog"
        aria-labelledby={id + '-title'} onKeyDown={keyDown} onKeyUp={e => e.stopPropagation()}>
        <header>
          <div>
            <h2 id={id + '-title'}>{title}</h2>
            <p>{tr ? 'Mesajlar yalnızca bu oturum boyunca saklanır.' : 'Messages are kept only for this session.'}</p>
          </div>
          <button ref={dismiss} type="button" title={tr ? 'Sohbeti kapat' : 'Close chat'}
            aria-label={tr ? 'Sohbeti kapat' : 'Close chat'} onClick={close}><X size={17} /></button>
        </header>
        <MessageLog members={members} me={me} readOnly={readOnly} tr={tr} follow={follow} />
        <footer>
          {error && <p role="alert">{error}</p>}
          {readOnly ? <p>{tr ? 'Katılımcı ayrıldı. Yalnızca geçmişi okuyabilirsin.' : 'Your partner left. Chat is now read-only.'}</p>
            : <>
              <div className="session-chat__composer">
                <textarea ref={input} rows={1} value={draft} maxLength={ROOM_MESSAGE_LIMIT} dir="auto"
                  aria-label={tr ? 'Mesaj' : 'Message'} placeholder={tr ? 'Mesaj yaz…' : 'Write a message…'}
                  aria-describedby={id + '-keys'} onChange={e => setDraft(e.target.value)} />
                <button type="button" data-session-chat-send disabled={!valid} onClick={send}
                  aria-label={tr ? 'Gönder' : 'Send'} title={tr ? 'Gönder' : 'Send'}><Send size={15} /></button>
              </div>
              <div className="session-chat__help">
                <span id={id + '-keys'}>{tr ? 'Enter gönderir · Shift + Enter yeni satır' : 'Enter to send · Shift + Enter for a new line'}</span>
                {draft.length >= ROOM_MESSAGE_LIMIT * .8 && <span>{draft.length}/{ROOM_MESSAGE_LIMIT}</span>}
              </div>
            </>}
        </footer>
      </section>, document.body)}
  </>;
}
