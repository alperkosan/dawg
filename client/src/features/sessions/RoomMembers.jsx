import { useEffect, useId, useState } from 'react';
import { ArrowRightLeft, ChevronDown, Crown, Headphones, MousePointerClick, Search, UserMinus, UserPlus, X } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import { useSessions } from './useSessions';
import { activeRequester, availableEditors, isSessionPilot, memberRole } from './sessionRoles';

const personName = person => person?.displayName || person?.username;
const roleLabel = (role, tr) => role === 'owner' ? (tr ? 'Moderatör' : 'Moderator')
  : role === 'listener' ? (tr ? 'Dinleyici' : 'Listener') : (tr ? 'Editör' : 'Editor');

export function RolePicker({ role, onChange, disabled }) {
  const tr = useLocale().locale === 'tr';
  const id = useId();
  return <fieldset className="session-roles" disabled={disabled} aria-describedby={id}>
    <legend>{tr ? 'Davet rolü' : 'Invite as'}</legend>
    <div>
      {['editor', 'listener'].map(value => <label key={value}>
        <input type="radio" name={id} checked={role === value} value={value} onChange={() => onChange(value)} />
        {value === 'editor' ? <MousePointerClick size={15} /> : <Headphones size={15} />}
        {roleLabel(value, tr)}
      </label>)}
    </div>
    <p id={id}>{role === 'listener'
      ? (tr ? 'Dinleyebilir, ekranı izleyebilir ve sohbete katılabilir. Kontrolü alamaz.'
        : 'Can listen, watch the shared screen and chat, without taking control.')
      : (tr ? 'Kontrolü aldığında projeyi düzenleyebilir. Aynı anda tek kişi düzenler.'
        : 'Can edit when in control. Only one person edits at a time.')}</p>
  </fieldset>;
}

function Avatar({ person, role, pilot }) {
  const tr = useLocale().locale === 'tr';
  const name = personName(person);
  const label = [name, roleLabel(role, tr), pilot && (tr ? 'Kontrol sahibi' : 'In control'),
    !person.online && (tr ? 'Çevrimdışı' : 'Offline')].filter(Boolean).join(' · ');
  return <span className="session-member" data-pilot={pilot} data-online={person.online}
    title={label} aria-label={label} role="img">
    <span className="session-member__avatar" aria-hidden="true">
      {name?.charAt(0).toLocaleUpperCase(tr ? 'tr' : 'en')}
      {person.avatarUrl && <img key={person.avatarUrl} alt="" src={person.avatarUrl} onError={e => { e.currentTarget.hidden = true; }} />}
      {role === 'owner' && <Crown size={13} strokeWidth={2.5} />}
    </span>
  </span>;
}

export function MemberGroup({ session, open, onOpen }) {
  const tr = useLocale().locale === 'tr';
  const { members } = session;
  const visible = members.slice(0, 3);
  const pilot = members.find(m => m.id === session.pilotId);
  if (pilot && !visible.includes(pilot)) visible[2] = pilot;
  const label = tr ? 'Katılımcılar' : 'Participants';
  return <button type="button" className="session-strip__members" aria-haspopup="dialog" aria-expanded={open}
    onClick={onOpen} aria-label={label} title={label + ' · ' + members.length + '/' + (session.capacity ?? 8)}>
    {visible.map(person => <Avatar key={person.id} person={person}
      role={memberRole(session, person.id)} pilot={isSessionPilot(session, person.id)} />)}
    <span className="session-strip__count">{members.length > 3 ? '+' + (members.length - 3) : members.length}</span>
    <ChevronDown size={13} />
  </button>;
}

function InviteList({ session, pending, disabled }) {
  const tr = useLocale().locale === 'tr';
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('listener');
  const people = useSessions(s => s.people);
  const searchPeople = useSessions(s => s.searchPeople);
  useEffect(() => {
    const timer = setTimeout(() => searchPeople(query.trim().replace(/^@/, '')), query ? 220 : 0);
    return () => clearTimeout(timer);
  }, [query, searchPeople]);
  useEffect(() => () => { searchPeople(''); }, [searchPeople]);
  const needle = query.trim().replace(/^@/, '').toLocaleLowerCase(tr ? 'tr' : 'en');
  const excluded = new Set([...session.members.map(m => m.id), ...pending.map(i => i.to.id)]);
  const results = people.filter(p => p.online && !excluded.has(p.id) && [p.displayName, p.username]
    .some(name => name?.toLocaleLowerCase(tr ? 'tr' : 'en').includes(needle)));
  const placeholder = tr ? 'Çevrimiçi müzisyen ara' : 'Search online musicians';
  return <>
    <RolePicker role={role} onChange={setRole} disabled={disabled} />
    <label className="session-directory__search">
      <Search size={16} />
      <input type="search" aria-label={placeholder} placeholder={placeholder} autoComplete="off" maxLength={64}
        value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    {!results.length && <p role="status">{tr ? 'Davet edebileceğin çevrimiçi müzisyen bulunamadı.' : 'No matching musicians online.'}</p>}
    <ul className="session-roster__results">
      {results.map(person => <li key={person.id}>
        <div className="session-directory__name">
          <strong>{personName(person)}</strong>{person.username && <span>@{person.username}</span>}
        </div>
        <button type="button" className="session-button session-button--invite" disabled={disabled}
          aria-label={(tr ? 'Davet et · ' : 'Invite · ') + personName(person)}
          onClick={() => useSessions.getState().invite(person.id, undefined, role, session.id)}>
          <UserPlus size={14} />{tr ? 'Davet et' : 'Invite'}
        </button>
      </li>)}
    </ul>
  </>;
}

function MemberRow({ session, person, me, disabled, canHandoff, onClose }) {
  const tr = useLocale().locale === 'tr';
  const [removing, setRemoving] = useState(false);
  const display = personName(person);
  const duplicate = session.members.some(other => other.id !== person.id && personName(other) === display);
  const name = duplicate && person.username ? display + ' @' + person.username : display;
  const role = memberRole(session, person.id);
  const pilot = isSessionPilot(session, person.id);
  const manage = session.ownerId === me && person.id !== me && !pilot;
  const transferLabel = tr ? 'Kontrolü devret' : 'Hand over control';
  const removeLabel = tr ? 'Odadan çıkar' : 'Remove from room';
  const info = [roleLabel(role, tr), !person.online ? (tr ? 'Çevrimdışı' : 'Offline')
    : pilot ? (tr ? 'Kontrol sahibi' : 'In control')
    : person.id === activeRequester(session) ? (tr ? 'Kontrol istiyor' : 'Requesting control')
    : (tr ? 'Çevrimiçi' : 'Online')].join(' · ');
  const handoff = async () => {
    if (await useSessions.getState().handoff(person.id)) onClose();
  };
  return <li>
    <Avatar person={person} role={role} pilot={pilot} />
    <div className="session-directory__name">
      <strong title={name}>{name}{me === person.id && (tr ? ' (Sen)' : ' (You)')}</strong>
      <span title={info} data-pilot={pilot}>{info}</span>
    </div>
    {manage && removing ? <div className="session-roster__actions">
      <button type="button" className="session-button" onClick={() => setRemoving(false)} disabled={disabled}>
        {tr ? 'Vazgeç' : 'Cancel'}
      </button>
      <button type="button" className="session-button session-button--danger" aria-label={removeLabel + ' · ' + name}
        disabled={disabled} onClick={() => useSessions.getState().removeMember(person.id)}>{removeLabel}</button>
    </div> : <div className="session-roster__actions">
      {canHandoff && <button type="button" className="session-button session-button--invite" disabled={disabled}
        aria-label={transferLabel + ' · ' + name} title={transferLabel} onClick={handoff}>
        <ArrowRightLeft size={15} />{tr ? 'Devret' : 'Hand over'}
      </button>}
      {manage && <>
        <select value={role} aria-label={(tr ? 'Rol · ' : 'Role · ') + name} disabled={disabled}
          onChange={e => useSessions.getState().setMemberRole(person.id, e.target.value)}>
          <option value="editor">{roleLabel('editor', tr)}</option>
          <option value="listener">{roleLabel('listener', tr)}</option>
        </select>
        <button type="button" className="session-button session-button--icon" title={removeLabel}
          disabled={disabled} aria-label={removeLabel + '… · ' + name} onClick={() => setRemoving(true)}>
          <UserMinus size={16} />
        </button>
      </>}
    </div>}
  </li>;
}

export function RoomMembers({ session, me, disabled, onClose }) {
  const tr = useLocale().locale === 'tr';
  const [inviting, setInviting] = useState(false);
  const outgoing = useSessions(s => s.outgoing);
  const owner = session.ownerId === me;
  const capacity = session.capacity ?? 8;
  const pending = outgoing.filter(i => i.sessionId === session.id);
  const full = session.members.length >= capacity;
  const targets = isSessionPilot(session, me) && !(session.freeControl && activeRequester(session))
    ? availableEditors(session, me) : [];
  const cancel = tr ? 'Daveti iptal et' : 'Cancel invite';
  return <div className="session-roster">
    <div className="session-roster__summary">
      <span>{session.members.length} / {capacity} {tr ? 'kişi' : 'people'}</span>
      {owner && !full && <button type="button" className="session-button session-button--invite"
        aria-expanded={inviting} onClick={() => setInviting(!inviting)}>
        {inviting ? <X size={15} /> : <UserPlus size={15} />}
        {inviting ? (tr ? 'Davetleri kapat' : 'Close invites') : (tr ? 'Davet et' : 'Invite')}
      </button>}
      {full && <span>{tr ? 'Oda dolu' : 'Room full'}</span>}
    </div>
    {owner && inviting && !full && <InviteList session={session} pending={pending} disabled={disabled} />}
    {owner && pending.length > 0 && <section>
      <h3>{tr ? 'Bekleyen davetler' : 'Pending invites'}</h3>
      <ul>{pending.map(i => <li key={i.id}>
        <div className="session-directory__name">
          <strong>{personName(i.to)}</strong>
          <span>{roleLabel(i.role, tr)}</span>
        </div>
        <button type="button" className="session-button" disabled={disabled}
          aria-label={cancel + ' · ' + personName(i.to)} onClick={() => useSessions.getState().cancel(i.id)}>
          {cancel}
        </button>
      </li>)}</ul>
    </section>}
    <ul>{session.members.map(person => <MemberRow key={person.id} session={session} person={person} me={me}
      canHandoff={targets.some(m => m.id === person.id)} disabled={disabled} onClose={onClose} />)}</ul>
  </div>;
}
