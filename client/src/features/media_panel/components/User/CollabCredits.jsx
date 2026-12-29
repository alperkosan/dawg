import { useState } from 'react';
import { Users } from 'lucide-react';
import { SessionDialog, SessionInvite } from '@/features/sessions/SessionsUI';
import './CollabCredits.css';

function ContributorProfile({ person, onClose }) {
  const name = person.displayName || '@' + person.username;
  const title = <span className="collab-profile">
    {person.avatarUrl
      ? <img className="collab-profile__avatar" src={person.avatarUrl} alt="" />
      : <span className="collab-profile__avatar" aria-hidden="true">{name.replace(/^@/, '').charAt(0).toUpperCase()}</span>}
    <span>{name}{person.displayName && person.username && <small>@{person.username}</small>}</span>
  </span>;
  return <SessionDialog title={title} onClose={onClose}>
    <SessionInvite person={person} />
  </SessionDialog>;
}

export default function CollabCredits({ collaborators, compact = false }) {
  const [profileId, setProfileId] = useState(null);
  if (!collaborators?.length) return null;
  const profile = collaborators.find(person => person.id === profileId);
  return <span className="collab-credits" onClick={e => e.stopPropagation()}>
    <span className="collab-credits__label">{!compact && <Users size={13} aria-hidden="true" />}Collab</span>
    {collaborators.map(person => (
      <button type="button" className="collab-credits__person" key={person.id}
        title={person.displayName || person.username} aria-haspopup="dialog" onClick={() => setProfileId(person.id)}>
        {!compact && person.avatarUrl && <img src={person.avatarUrl} alt="" loading="lazy" />}
        <span>{person.username ? '@' + person.username : person.displayName}</span>
      </button>
    ))}
    {profile && <ContributorProfile person={profile} onClose={() => setProfileId(null)} />}
  </span>;
}
