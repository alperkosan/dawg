import { useEffect, useState } from 'react';
import { Radio, Search, Users } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import { SessionInvite } from '@/features/sessions/SessionsUI';
import { useSessions } from '@/features/sessions/useSessions';

export default function SessionDirectory() {
  const tr = useLocale().locale === 'tr';
  const [query, setQuery] = useState('');
  const me = useAuthStore(s => s.user?.id);
  const people = useSessions(s => s.people);
  const searchPeople = useSessions(s => s.searchPeople);
  const connected = useSessions(s => s.connected);
  const session = useSessions(s => s.session);
  useEffect(() => {
    const timer = setTimeout(() => searchPeople(query.trim().replace(/^@/, '')), query ? 220 : 0);
    return () => clearTimeout(timer);
  }, [query, searchPeople]);

  useEffect(() => () => { searchPeople(''); }, [searchPeople]);

  const needle = query.trim().replace(/^@/, '').toLocaleLowerCase(tr ? 'tr' : 'en');
  const results = people.filter(person => person.id !== me &&
    [person.displayName, person.username].some(name => name?.toLocaleLowerCase(tr ? 'tr' : 'en').includes(needle)))
    .sort((a, b) => Number(b.online) - Number(a.online));
  const placeholder = tr ? 'İsim veya kullanıcı adı ara' : 'Search name or username';
  return <section data-session-ui className="session-directory" aria-label="DAWG Sessions">
    <div className="session-directory__body">
      <header>
        <h2><Radio size={20} /> DAWG Sessions</h2>
        <p>{tr ? 'Çevrimiçi bir müzisyenle aynı stüdyoda çalış.' : 'Work in the same studio with a musician who’s online.'}</p>
      </header>
      <label className="session-directory__search">
        <Search size={17} />
        <input type="search" aria-label={placeholder} placeholder={placeholder}
          autoComplete="off" maxLength={64} value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      {session ? <p role="status">{tr ? 'Etkin bir oturumun var.' : 'You have an active session.'}</p>
        : !connected ? <p role="status">{tr ? 'Bağlantı bekleniyor…' : 'Waiting for a connection…'}</p>
        : !results.length ? <p className="session-directory__empty" role="status"><Users size={20} />
          {needle ? (tr ? 'Bu adla bir müzisyen bulunamadı.' : 'No matching musicians found.')
            : (tr ? 'Şu an çevrimiçi kimse yok. Kullanıcı adıyla arayabilirsin.' : 'Nobody is online right now. Try searching by username.')}</p>
        : <ul>
          {results.map(person => <li key={person.id}>
            <span className="session-directory__avatar" aria-hidden="true">
              {person.avatarUrl ? <img alt="" src={person.avatarUrl} />
                : (person.displayName || person.username)?.charAt(0).toUpperCase()}
            </span>
            <div className="session-directory__name">
              <strong>{person.displayName || person.username}</strong>
              {person.username && <span>@{person.username}</span>}
            </div>
            <SessionInvite person={person} directory />
          </li>)}
        </ul>}
    </div>
  </section>;
}
