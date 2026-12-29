import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { ArrowRightLeft, DoorOpen, Headphones, LoaderCircle, Monitor, MonitorPlay, MousePointerClick, Radio, ShieldCheck, UserPlus, Users, VolumeX, X } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import { useSessions } from './useSessions';
import { useRoomAudio } from './useRoomAudio';
import SessionChat from './SessionChat';
import { MemberGroup, RolePicker, RoomMembers } from './RoomMembers';
import { activeRequester, availableEditors, canEditSession, isSessionPilot } from './sessionRoles';
import { collaboratorHandles } from '@/lib/project/collaborators';
import './SessionsUI.css';

const personName = person => person?.displayName || person?.username;
const useTurkish = () => useLocale().locale === 'tr';

export function SessionDialog({ title, children, onClose, busy, className = '' }) {
  const tr = useTurkish();
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      dialog.close?.();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return createPortal(
    <dialog ref={ref} className={'session-dialog ' + className} data-session-ui aria-labelledby={id}
      onKeyDown={e => e.stopPropagation()} onKeyUp={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!busy) onClose(); }}>
      <div className="session-dialog__brand">
        <span><Radio size={16} /> DAWG Sessions</span>
        <button className="session-button session-button--icon" type="button" disabled={busy}
          aria-label={tr ? 'Kapat' : 'Close'} onClick={onClose}><X size={16} /></button>
      </div>
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>,
    document.body
  );
}

function SessionError() {
  const error = useSessions(s => s.error);
  const clearError = useSessions(s => s.clearError);
  const tr = useTurkish();
  if (!error) return null;
  return <div className="session-error" role="alert">
    <span>{error}</span>
    <button type="button" className="session-button session-button--icon" onClick={clearError}
      aria-label={tr ? 'Uyarıyı kapat' : 'Dismiss error'}><X size={15} /></button>
  </div>;
}

function InviteDialog({ recipient, online, onClose }) {
  const tr = useTurkish();
  const [project, setProject] = useState('new');
  const [role, setRole] = useState('editor');
  const projects = useSessions(s => s.projects);
  const busy = useSessions(s => s.busy);
  const invite = useSessions(s => s.invite);
  const loadProjects = useSessions(s => s.loadProjects);
  useEffect(() => { loadProjects(); }, [loadProjects]);
  const submit = async e => {
    e.preventDefault();
    if (busy || !online) return;
    const sent = role === 'editor' ? await invite(recipient.id, project) : await invite(recipient.id, project, role);
    if (sent) onClose();
  };
  return <SessionDialog title={tr ? 'Stüdyoya davet et' : 'Invite to studio'} busy={busy} onClose={onClose}>
    <form onSubmit={submit}>
      <p className="session-dialog__recipient"><Users size={16} /> <strong>{personName(recipient)}</strong>
        <Presence online={online} />
      </p>
      <label className="session-dialog__field">
        {tr ? 'Birlikte çalışacağınız proje' : 'Project to work on together'}
        <select value={project} onChange={e => setProject(e.target.value)} disabled={busy}>
          <option value="new">{tr ? 'Yeni özel proje' : 'New private project'}</option>
          {projects.map(p => <option value={p.id} key={p.id}>{[p.title, collaboratorHandles(p)].filter(Boolean).join(' · ')}</option>)}
        </select>
      </label>
      <RolePicker role={role} onChange={setRole} disabled={busy} />
      <SessionError />
      <div className="session-actions">
        <button type="button" className="session-button" disabled={busy} onClick={onClose}>{tr ? 'Vazgeç' : 'Cancel'}</button>
        <button type="submit" className="session-button session-button--primary" disabled={busy || !online}>
          <UserPlus size={15} /> {tr ? 'Davet gönder' : 'Send invite'}
        </button>
      </div>
    </form>
  </SessionDialog>;
}

function Presence({ online }) {
  const tr = useTurkish();
  return <span className="session-presence" data-online={online}>
    {online ? (tr ? 'Çevrimiçi' : 'Online') : (tr ? 'Çevrimdışı' : 'Offline')}
  </span>;
}

/** A feed card subscribes to an author, the directory already has the live row. */
export function SessionInvite({ person, directory = false }) {
  const tr = useTurkish();
  const me = useAuthStore(s => s.user?.id);
  const { id } = person;
  const current = useSessions(s => s.people.find(p => p.id === id));
  const connected = useSessions(s => s.connected);
  const inSession = useSessions(s => Boolean(s.session));
  const pending = useSessions(s => s.outgoing.some(i => i.to.id === id));
  const received = useSessions(s => s.incoming.some(i => i.from.id === id));
  const watchUser = useSessions(s => s.watchUser);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (me && id && id !== me && !directory) return watchUser(id);
  }, [watchUser, me, id, directory]);
  if (!me || !id || me === id || inSession) return null;
  const online = connected && Boolean(current?.online);
  const label = tr ? 'Stüdyoya davet et' : 'Invite to studio';
  if (!open && (!connected || !current)) return null;
  return <div className="session-invite" data-session-ui>
    <Presence online={online} />
    {received ? <span>{tr ? 'Seni davet etti' : 'Invited you'}</span>
      : pending ? <span>{tr ? 'Davet gönderildi' : 'Invited'}</span>
      : online && <button className="session-button session-button--invite" type="button"
        aria-label={label + ' · ' + personName(person)} title={label} onClick={() => setOpen(true)}>
        <UserPlus size={14} />{directory ? label : tr ? 'Davet et' : 'Invite'}
      </button>}
    {open && !received && !pending && <InviteDialog recipient={person} online={online} onClose={() => setOpen(false)} />}
  </div>;
}

export function CreditNotice({ owner = false, role }) {
  const tr = useTurkish();
  if (role === 'listener') return <small className="session-credit-notice">{tr
    ? 'Dinleyici olarak ekranı izleyebilir, dinleyebilir ve sohbete katılabilirsin.'
    : 'As a listener, you can watch the screen, listen and chat.'}</small>;
  return <small className="session-credit-notice">{owner
    ? (tr ? 'Projeyi Medya’da paylaştığında katkıda bulunanlar otomatik olarak etiketlenir.'
      : 'Contributors are tagged automatically when you share the project in Media.')
    : (tr ? 'Katkıda bulunduğun proje Medya’da paylaşılırsa otomatik olarak etiketlenirsin.'
      : 'If you contribute, you’ll be tagged automatically when the project is shared in Media.')}</small>;
}

function InviteNotice({ invite, received }) {
  const tr = useTurkish();
  const busy = useSessions(s => s.busy);
  const connected = useSessions(s => s.connected);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining = Math.ceil((Date.parse(invite.expiresAt) - now) / 1000);
  if (remaining <= 0) return null;
  const name = personName(received ? invite.from : invite.to);
  const disabled = busy || !connected;
  return <div className="session-notice">
    <div className="session-notice__heading">
      <span><Radio size={15} /> DAWG Sessions</span>
      {Number.isFinite(remaining) && <time>{remaining}{tr ? ' sn' : 's'}</time>}
    </div>
    <div role="status">
      <strong>{invite.title}</strong>
      <p>{received ? (tr ? name + ' seni stüdyoya davet etti.' : name + ' invited you to the studio.')
        : (tr ? name + ' için davet gönderildi.' : 'Invite sent to ' + name + '.')}</p>
      {received && <CreditNotice role={invite.role} />}
    </div>
    <div className="session-actions">
      <span className="session-mode">{invite.role === 'listener'
        ? <><Headphones size={14} />{tr ? 'Dinleyici' : 'Listener'}</>
        : <><MousePointerClick size={14} />{tr ? 'Editör' : 'Editor'}</>}</span>
      {received ? <>
        <button type="button" className="session-button" disabled={disabled}
          onClick={() => useSessions.getState().decline(invite.id)}>{tr ? 'Reddet' : 'Decline'}</button>
        <button type="button" className="session-button session-button--primary" disabled={disabled}
          onClick={() => useSessions.getState().accept(invite.id)}>{tr ? 'Katıl' : 'Join'}</button>
      </> : <button type="button" className="session-button" disabled={disabled}
        onClick={() => useSessions.getState().cancel(invite.id)}>{tr ? 'Daveti iptal et' : 'Cancel invite'}</button>}
    </div>
  </div>;
}

function EndSession({ owner, pilot, listener, onClose, transfer, waiting, unavailable, requested, reclaim }) {
  const tr = useTurkish();
  const busy = useSessions(s => s.busy);
  const [discarding, setDiscarding] = useState(false);
  const waitForControl = owner && !pilot && !discarding;
  const disabled = busy || (owner && !discarding && (waitForControl || unavailable));
  const confirm = async () => {
    if (disabled) return;
    const { end, leave } = useSessions.getState();
    if (await (owner ? end(!discarding) : leave())) onClose();
  };
  return <SessionDialog busy={busy} onClose={onClose} title={owner
    ? (tr ? 'Oturumu bitir' : 'End session') : (tr ? 'Oturumdan ayrıl' : 'Leave session')}>
    <p>{owner
      ? waitForControl && reclaim
        ? (tr ? 'Diğer müzisyen çevrimdışı. Kontrolü geri aldığında son aktarılan taslağı kaydedebilirsin.' : 'The other musician is offline. Take back control to save the last synced draft.')
        : waitForControl && requested
        ? (tr ? 'Kontrol isteğin gönderildi. Son düzenlemelerin aktarılmasını bekle.' : 'Control requested. Wait for the last edits to sync.')
        : waitForControl
        ? (tr ? 'Kaydetmeden önce kontrolü geri al. Böylece diğer müzisyenin son düzenlemeleri de aktarılır.' : 'Take back control before saving so the other musician’s last edits can sync.')
        : discarding
        ? (tr ? 'Bu oturumdaki değişiklikler silinecek. Projenin oturumdan önceki hali korunacak.' : 'This session’s edits will be discarded. The original project will be kept.')
        : (tr ? 'Ortak düzenlemeleri projene kaydedip oturumu herkes için bitirebilirsin.' : 'Save the shared edits to your project and end this session for everyone.')
      : listener ? (tr ? 'Ayrıldığında ortak dinleme ve oda sohbeti senin için kapanacak.' : 'Leaving will close shared listening and room chat for you.')
      : (tr ? 'Düzenlemelerin oturumda kalacak. Projeyi sahibi kaydedebilir.' : 'Your edits will stay in the session. The project owner can save them.')}</p>
    {waitForControl && <div className="session-actions">
      <button type="button" className="session-button session-button--primary" disabled={waiting} onClick={transfer}>
        <ArrowRightLeft size={15} />{tr ? 'Kontrolü geri al' : 'Take back control'}
      </button>
    </div>}
    {!discarding && !listener && <CreditNotice owner={owner} />}
    <SessionError />
    <div className="session-actions">
      <button className="session-button" type="button" onClick={onClose} disabled={busy}>{tr ? 'Vazgeç' : 'Cancel'}</button>
      {owner && !discarding && <button type="button" className="session-button" disabled={busy} onClick={() => setDiscarding(true)}>
        {tr ? 'Kaydetmeden bitir…' : 'End without saving…'}</button>}
      <button type="button" className={'session-button ' + (discarding ? 'session-button--danger' : 'session-button--primary')}
        disabled={disabled} onClick={confirm}>
        {owner ? discarding ? (tr ? 'Değişiklikleri sil' : 'Discard edits') : (tr ? 'Kaydet ve bitir' : 'Save and end')
          : tr ? 'Ayrıl' : 'Leave'}
      </button>
    </div>
  </SessionDialog>;
}

function ControlPolicy({ owner, free, disabled }) {
  const tr = useTurkish();
  const label = tr ? 'Serbest kontrol' : 'Free control';
  const description = tr
    ? 'Serbest kontrolde editörler stüdyoya tıklayarak kontrolü alabilir.'
    : 'With free control, editors can take over by clicking in the studio.';
  const policy = free ? label : (tr ? 'Onaylı kontrol' : 'Moderated control');
  if (!owner) return <span className="session-policy session-policy--readonly" title={policy}>
    {free ? <MousePointerClick size={15} /> : <ShieldCheck size={15} />}
    <span>{policy}</span>
  </span>;
  // Preserve the active editor when clicked. Tab, Space and Enter remain native.
  return <button type="button" className="session-policy" role="switch" aria-checked={free}
    aria-label={label} title={description} aria-disabled={disabled}
    onMouseDown={e => e.preventDefault()}
    onClick={() => { if (!disabled) useSessions.getState().setFreeControl(!free); }}>
    <span aria-hidden="true">{tr ? 'Onaylı' : 'Moderated'}</span>
    <span className="session-policy__track" aria-hidden="true" />
    <span aria-hidden="true">{tr ? 'Serbest' : 'Free'}</span>
  </button>;
}

function RoomAudio({ pilot }) {
  const tr = useTurkish();
  const listening = useRoomAudio(s => s.listening);
  const status = useRoomAudio(s => s.status);
  const setListening = useRoomAudio(s => s.setListening);
  const blocked = status === 'blocked' || status === 'error';
  const enabled = !blocked && (pilot || listening);
  const title = tr ? 'Ortak dinleme' : 'Shared listening';
  const text = status === 'error' ? (tr ? 'Ses hatası' : 'Audio error')
    : status === 'blocked' ? (tr ? 'Sesi aç' : 'Enable audio')
    : !enabled ? (tr ? 'Ses kapalı' : 'Muted')
    : status === 'playing' ? (tr ? 'Çalıyor' : 'Playing')
    : status === 'paused' ? (tr ? 'Duraklatıldı' : 'Paused')
    : status === 'syncing' ? (tr ? 'Eşitleniyor' : 'Syncing')
    : pilot ? title : (tr ? 'Dinleme açık' : 'Listening');
  const description = text === title ? title : title + ' · ' + text;
  const content = <>
    {!enabled ? <VolumeX size={16} /> : status === 'syncing'
      ? <LoaderCircle size={15} className="session-turn" /> : <Headphones size={16} />}
    <span>{text}</span>
  </>;
  if (pilot) return <span className="session-audio" data-session-audio={status} role="group"
    aria-label={description} title={description}>{content}</span>;
  const action = status === 'error' ? (tr ? 'Dinlemeyi tekrar dene' : 'Retry listening')
    : enabled ? (tr ? 'Dinlemeyi kapat' : 'Mute shared audio')
    : (tr ? 'Dinlemeyi aç' : 'Enable shared audio');
  return <button type="button" className="session-button session-audio" data-session-audio={status}
    aria-pressed={enabled} aria-label={action} aria-description={description}
    title={description + ' · ' + action} onMouseDown={e => e.preventDefault()}
    onClick={() => setListening(!enabled)}>{content}</button>;
}

/** Rendered in the existing studio header so it never covers the transport. */
export function SessionBar({ session }) {
  const tr = useTurkish();
  const me = useAuthStore(s => s.user?.id);
  const [ending, setEnding] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const connected = useSessions(s => s.connected);
  const ready = useSessions(s => s.ready);
  const blocked = useSessions(s => s.blocked);
  const busy = useSessions(s => s.busy);
  const saved = useSessions(s => s.saveState);
  const owner = session.ownerId === me;
  const membershipKey = [session.id, me, session.members.find(m => m.id === me)?.joinedAt].join('/');
  const listener = !canEditSession(session, me);
  const pilot = isSessionPilot(session, me);
  const pilotMember = session.members.find(m => m.id === session.pilotId);
  const pilotName = personName(pilotMember);
  const hasCompany = session.members.length > 1;
  const targets = availableEditors(session, me);
  const requestId = activeRequester(session);
  const requester = targets.find(m => m.id === requestId);
  const free = session.freeControl === true;
  const requested = requestId === me;
  const reclaim = owner && !pilot && !pilotMember?.online;
  const transferring = free && !!requestId && !!pilotMember?.online;
  const requestReceived = pilot && !free && !!requester;
  const status = !connected ? (tr ? 'Yeniden bağlanıyor…' : 'Reconnecting…')
    : !ready ? (tr ? 'Stüdyo hazırlanıyor…' : 'Preparing studio…')
    : saved === 'error' ? (tr ? 'Oturum kaydedilemedi' : 'Session not saved')
    : transferring ? (tr ? 'Kontrol geçiyor…' : 'Transferring control…')
    : requestReceived ? (tr ? personName(requester) + ' kontrol istiyor' : personName(requester) + ' requested control')
    : !hasCompany ? (tr ? 'Katılımcı ayrıldı · Kontrol sende' : 'Guest left · You have control')
    : !pilotMember?.online ? (tr ? pilotName + ' çevrimdışı' : pilotName + ' is offline')
    : pilot ? (tr ? 'Kontrol sende' : 'You have control')
    : (tr ? 'Kontrol · ' + pilotName : pilotName + ' has control');
  const pending = saved === 'pending' || saved === 'saving';
  const hint = listener ? (tr ? 'Dinleyici' : 'Listener')
    : pending ? (tr ? 'Kaydediliyor…' : 'Saving…')
    : !ready || !connected || !pilotMember?.online || saved === 'error' ? null
    : !pilot && !free && requester ? (tr ? personName(requester) + ' kontrol istiyor' : personName(requester) + ' requested control')
    : !free || !targets.length || transferring ? null
    : pilot ? (tr ? 'Editörler tıklayıp devralabilir' : 'Editors can click to take over')
    : (tr ? 'Devralmak için stüdyoya tıkla' : 'Click in the studio to take over');
  const label = reclaim ? (tr ? 'Kontrolü geri al' : 'Take back control')
    : pilot ? (tr ? 'Kontrolü devret' : 'Hand over control')
    : free ? (tr ? 'Kontrolü al' : 'Take control')
    : requested ? (tr ? 'İstek gönderildi' : 'Control requested') : (tr ? 'Kontrol iste' : 'Request control');
  const endLabel = owner ? (tr ? 'Oturumu bitir' : 'End session') : (tr ? 'Oturumdan ayrıl' : 'Leave session');
  const unavailable = !ready || busy || blocked || !connected;
  const waiting = unavailable || (!reclaim && (transferring || (!pilot && (!pilotMember?.online || !!requestId))));
  const transfer = () => {
    if (waiting || listener) return;
    const { handoff, requestControl } = useSessions.getState();
    if (reclaim) handoff(me);
    else if (!pilot) requestControl();
    else if (requester || targets.length === 1) handoff((requester || targets[0]).id);
    else setMembersOpen(true);
  };
  return <section className="session-strip" data-session-ui aria-label="DAWG Sessions">
    <div className="session-strip__identity">
      <span className="session-strip__brand"><Radio size={15} /> Sessions</span>
      <span className="session-strip__project" title={session.title}>{session.title}</span>
    </div>
    <span className="session-mode"><Monitor size={15} />{tr ? 'Tek ekran' : 'Shared view'}</span>
    <MemberGroup session={session} open={membersOpen} onOpen={() => setMembersOpen(true)} />
    <div className="session-strip__info" role="status" aria-atomic="true"
      data-alert={!connected || saved === 'error' || requestReceived || !pilotMember?.online}>
      <span className="session-strip__status" title={status}>
        {transferring && <LoaderCircle className="session-turn" size={14} />}{status}
      </span>
      {hint && <span className="session-strip__hint" title={hint}>{hint}</span>}
    </div>
    {!listener && (pilot ? targets.length > 0 : hasCompany || reclaim) && <>
      <ControlPolicy owner={owner} free={free} disabled={unavailable || transferring} />
      <button type="button" className={'session-button session-control' + (requestReceived ? ' session-button--primary' : '')}
        aria-disabled={!!waiting} onMouseDown={e => e.preventDefault()} onClick={transfer}
        title={label} aria-label={label}>
        {free && !pilot && !reclaim ? <MousePointerClick size={15} /> : <ArrowRightLeft size={15} />}
        <span>{label}</span>
      </button>
    </>}
    <div className="session-strip__tools">
      {hasCompany && <RoomAudio pilot={pilot} />}
      <SessionChat key={membershipKey} members={session.members} me={me} />
    </div>
    <button type="button" className="session-button session-end" onClick={() => setEnding(true)}
      title={endLabel} aria-label={endLabel} disabled={busy}>
      <DoorOpen size={15} /><span>{endLabel}</span>
    </button>
    {membersOpen && <SessionDialog key={membershipKey} className="session-dialog--members" busy={busy}
      title={tr ? 'Katılımcılar' : 'Participants'} onClose={() => setMembersOpen(false)}>
      <SessionError />
      <RoomMembers session={session} me={me} disabled={unavailable} onClose={() => setMembersOpen(false)} />
    </SessionDialog>}
    {ending && <EndSession owner={owner} pilot={pilot} listener={listener} transfer={transfer}
      waiting={waiting} unavailable={unavailable} requested={requested} reclaim={reclaim} onClose={() => setEnding(false)} />}
  </section>;
}

export default function SessionsUI() {
  const tr = useTurkish();
  const { pathname, search } = useLocation();
  const me = useAuthStore(s => s.user?.id);
  const session = useSessions(s => s.session);
  const error = useSessions(s => s.error);
  const busy = useSessions(s => s.busy);
  const incoming = useSessions(s => s.incoming);
  const outgoing = useSessions(s => s.outgoing);
  const inRoom = pathname === '/daw' && new URLSearchParams(search).get('session') === session?.id;
  if (!me || (!error && (session ? inRoom : !incoming.length && !outgoing.length))) return null;
  return <aside className="session-notices" data-media={pathname === '/media'} data-session-ui aria-label="DAWG Sessions">
    <SessionError />
    {session && !inRoom && <div className="session-notice">
      <div className="session-notice__heading"><span><Radio size={15} /> DAWG Sessions</span></div>
      <strong>{session.title}</strong>
      <button type="button" className="session-button session-button--primary" disabled={busy}
        onClick={() => useSessions.getState().rejoin()}>
        <MonitorPlay size={15} />{tr ? 'Oturuma dön' : 'Return to session'}</button>
    </div>}
    {!session && incoming.map(i => <InviteNotice key={i.id} invite={i} received />)}
    {!session && outgoing.map(i => <InviteNotice key={i.id} invite={i} />)}
  </aside>;
}
