// Older two-person rooms supplied no roles. Once a roster is available, an
// absent member must never gain editor rights from this compatibility path.
export function memberRole(session, userId) {
  if (!session || !userId) return null;
  const member = session.members?.find(person => person.id === userId);
  if (session.members && !member) return null;
  if (userId === session.ownerId) return 'owner';
  return member?.role ?? 'editor';
}

export function canEditSession(session, userId) {
  const role = memberRole(session, userId);
  return role === 'owner' || role === 'editor';
}

export function isSessionPilot(session, userId) {
  return session?.pilotId === userId && canEditSession(session, userId);
}

export function availableEditors(session, exceptId) {
  return session?.members?.filter(person => person.online !== false
    && person.id !== exceptId && canEditSession(session, person.id)) ?? [];
}

export function activeRequester(session) {
  const user = session?.requestedBy;
  if (!canEditSession(session, user) || session.pilotId === user) return null;
  return session.members?.find(person => person.id === user)?.online === false ? null : user;
}
