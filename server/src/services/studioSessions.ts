import { isDeepStrictEqual } from 'node:util';
import { projectCreditsSql, withoutCredits } from './projects.js';
import type { Pool, PoolClient } from 'pg';
import { applyDraftChanges, encodeStudioDraft, type StudioWrite } from './studioDraft.js';
import { getDatabase } from './database.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';

type Connection = Pool | PoolClient;
type ProjectData = Record<string, unknown>;
type Person = { id: string; username: string; displayName: string; avatarUrl: string | null; online: boolean };
const capacity = 8;
type Role = 'editor' | 'listener';
type Invite = { id: string; role: Role; sessionId: string | null; from: Person; to: Person; projectId: string; title: string; expiresAt: string };
export type Session = {
  id: string; projectId: string; title: string; ownerId: string; pilotId: string;
  messageId?: number; playback?: { epoch: number; seq: number; n: number; at: number } | null;
  epoch: number; seq: number; freeControl: boolean; requestedBy: string | null; capacity: number; rosterVersion: number;
  members: (Person & { role: 'owner' | Role; joinedAt: string })[];
};

async function transaction<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getDatabase().connect();
  try {
    await db.query('BEGIN');
    const value = await work(db);
    await db.query('COMMIT');
    return value;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

// Aliases are SQL identifiers defined here. User input is always passed as parameters.
const online = (alias: string) => `(${alias}.is_active AND EXISTS (
  SELECT 1 FROM studio_presence h WHERE h.user_id=${alias}.id
  AND h.seen_at > now() - interval '45 seconds'))`;
const person = (alias: string) => `jsonb_build_object(
  'id', ${alias}.id, 'username', ${alias}.username,
  'displayName', COALESCE(${alias}.display_name, ${alias}.username),
  'avatarUrl', ${alias}.avatar_url, 'online', ${online(alias)})`;

const inviteSelect = `SELECT i.id, i.studio_session_id AS "sessionId", i.studio_role AS role, i.project_id AS "projectId", p.title,
  i.expires_at AT TIME ZONE 'UTC' AS "expiresAt", ${person('a')} AS "from", ${person('b')} AS "to"
  FROM collaboration_requests i JOIN projects p ON p.id=i.project_id
  JOIN users a ON a.id=i.from_user_id JOIN users b ON b.id=i.to_user_id
  WHERE i.studio_version IS NOT NULL AND i.status='pending'
  AND i.expires_at > timezone('UTC', now()) AND p.deleted_at IS NULL`;

// Both branches read membership, revision and payload in one database snapshot.
// Never fetch either payload for presence, cursor or playback requests.
const deltaMatches = `s.seq - 1 = $3 AND s.epoch = $4
  AND s.last_delta->>'fromSeq' = $3::int::text AND s.last_delta->>'fromEpoch' = $4::int::text`;
const snapshotColumns = `, CASE WHEN ${deltaMatches} THEN NULL ELSE s.draft END AS "projectData",
    CASE WHEN ${deltaMatches} THEN s.last_delta END AS delta`;
const sessionSelect = (scope: 'member' | 'draft' | 'room' = 'member') => `SELECT s.id, p.title, s.project_id AS "projectId",
  s.owner_id AS "ownerId", s.pilot_id AS "pilotId", s.requested_by AS "requestedBy", s.epoch, s.seq,
  s.free_control AS "freeControl",
  COALESCE((SELECT m.id FROM studio_messages m WHERE m.session_id=s.id ORDER BY id DESC LIMIT 1),0) AS "messageId",
  CASE WHEN (s.playback->>'epoch')::int=s.epoch AND (s.playback->>'seq')::int=s.seq
    THEN s.playback END AS playback,
  s.roster_version AS "rosterVersion", ${capacity} AS capacity, roster.members
  ${scope === 'draft' ? snapshotColumns : ''}
  ${scope === 'room' ? ', roster.authorized' : ''}
  FROM studio_sessions s JOIN projects p ON p.studio_session_id=s.id AND p.id=s.project_id
  JOIN users a ON a.id=s.owner_id
  ${scope === 'room' ? '' : `JOIN studio_session_members caller ON caller.session_id=s.id
    AND caller.user_id=$1 AND caller.left_at IS NULL
    JOIN users account ON account.id=caller.user_id AND account.is_active`}
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(${person('u')} || jsonb_build_object('role',m.role,
               'joinedAt',to_char(m.joined_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
             ORDER BY m.role='owner' DESC, m.joined_at, m.user_id) AS members,
           array_agg(m.user_id) FILTER (WHERE u.is_active) AS authorized
      FROM studio_session_members m JOIN users u ON u.id=m.user_id
      WHERE m.session_id=s.id AND m.left_at IS NULL
  ) roster
  WHERE s.ended_at IS NULL AND p.deleted_at IS NULL AND a.is_active
  ${scope === 'room' ? 'AND s.id=$1' : ''}`;

async function sessionFor(db: Connection, userId: string, id?: string, lock = false): Promise<Session | null> {
  if (id && lock) {
    // Read membership in a fresh statement after the lock. An UPDATE waiting
    // for this row can otherwise see the preceding roster at READ COMMITTED.
    const locked = await db.query(`SELECT s.id FROM studio_sessions s
      JOIN studio_session_members m ON m.session_id=s.id AND m.user_id=$1 AND m.left_at IS NULL
      WHERE s.id=$2 AND s.ended_at IS NULL FOR UPDATE OF s`, [userId, id]);
    if (!locked.rowCount) return null;
  }
  const result = await db.query<Session>(
    sessionSelect() + (id ? ' AND s.id=$2' : ''), id ? [userId, id] : [userId]
  );
  return result.rows[0] ?? null;
}

export function getStudioSession(userId: string, sessionId: string) {
  return sessionFor(getDatabase(), userId, sessionId);
}

// Resolve the common, non-draft state and delivery rights in one database
// snapshot. Never infer authorization from the visible members or presence.
export async function studioPeerStates(id: string, users: Iterable<string>) {
  const { rows: [row] } = await getDatabase().query<Session & { authorized: string[] }>(
    sessionSelect('room'), [id]);
  const states = new Map<string, Session>();
  if (row) {
    const { authorized, ...session } = row;
    for (const user of users) {
      if (authorized.includes(user)) states.set(user, session);
    }
  }
  return states;
}

const missing = () => new NotFoundError('Studio session not found', 'SESSION_NOT_FOUND');
const unavailable = () => new ConflictError('Invitation is no longer available', 'INVITE_EXPIRED');
const busy = () => new ConflictError('One participant already has a studio session', 'SESSION_BUSY');
const notOwner = () => new ForbiddenError('Only the room owner may manage members', 'NOT_OWNER');
const listener = () => new ForbiddenError('Listeners cannot control the studio', 'LISTENER_ONLY');
const changed = () => new ConflictError('The project has changed', 'PROJECT_VERSION_CONFLICT');

type BaseRevision = { fromSeq: number; fromEpoch: number };

export async function studioSnapshot(userId: string, sessionId: string, base?: BaseRevision) {
  const { rows } = await getDatabase().query<Session & {
    projectData: ProjectData | null;
    delta: (BaseRevision & { changes: unknown[] }) | null;
  }>(sessionSelect('draft') + ' AND s.id=$2', [userId, sessionId, base?.fromSeq ?? null, base?.fromEpoch ?? null]);
  if (!rows[0]) throw missing();
  const { projectData, delta, ...session } = rows[0];
  return { session, snapshotDelta: 1, ...(delta ? { changes: delta.changes } : { projectData }) };
}

export async function studioProjects(userId: string) {
  const { rows } = await getDatabase().query(
    `SELECT id, title, version, ${projectCreditsSql} FROM projects p WHERE user_id=$1 AND deleted_at IS NULL
       AND NOT is_public AND NOT is_unlisted AND studio_session_id IS NULL
       ORDER BY updated_at DESC, id LIMIT 200`, [userId]);
  return { projects: rows };
}

export async function studioSync(userId: string, clientId: string, visible: string[], search: string) {
  const db = getDatabase();
  // Skip recent tabs before attempting the upsert. PostgreSQL locks the
  // conflicting row even when DO UPDATE's WHERE condition rejects a write.
  // The conflict guard still handles concurrent heartbeats for the same tab.
  await db.query(
    `WITH stale AS (
            DELETE FROM studio_presence WHERE (user_id,client_id) IN (
              SELECT user_id,client_id FROM studio_presence
              WHERE seen_at < now() - interval '5 minutes' AND (user_id,client_id) <> ($1::uuid,$2::uuid)
              ORDER BY seen_at LIMIT 64 FOR UPDATE SKIP LOCKED
            )
          ),
          expired AS (
            UPDATE collaboration_requests SET status='expired', responded_at=now()
             WHERE studio_version IS NOT NULL AND status='pending' AND expires_at<=timezone('UTC',now())
               AND (to_user_id=$1 OR from_user_id=$1)
             RETURNING id
          ),
          dismissed AS (DELETE FROM notifications n USING expired e
                         WHERE n.type='studio_invite' AND n.data->>'inviteId'=e.id::text)
     INSERT INTO studio_presence(user_id, client_id)
     SELECT $1::uuid, $2::uuid WHERE NOT EXISTS (
       SELECT 1 FROM studio_presence WHERE user_id=$1 AND client_id=$2
         AND seen_at >= now() - interval '10 seconds'
     )
     ON CONFLICT (user_id, client_id) DO UPDATE SET seen_at=now()
     WHERE studio_presence.seen_at < now() - interval '10 seconds'`, [userId, clientId]);
  const [profiles, invites, session] = await Promise.all([
    db.query<{ profile: Person }>(
      `WITH picked AS (
        (SELECT user_id AS id FROM studio_presence
          WHERE $3='' AND user_id<>$1 AND seen_at>now()-interval '45 seconds'
          GROUP BY user_id ORDER BY max(seen_at) DESC LIMIT 24)
        UNION
        (SELECT u.id FROM users u WHERE $3<>'' AND u.id<>$1 AND u.is_active AND
          (strpos(lower(u.username),lower($3))>0 OR strpos(lower(u.display_name),lower($3))>0)
          ORDER BY ${online('u')} DESC, u.username LIMIT 24)
        UNION SELECT unnest($2::uuid[])
      )
      SELECT ${person('u')} AS profile FROM picked JOIN users u USING (id)
       WHERE u.id<>$1 AND u.is_active ORDER BY ${online('u')} DESC, u.username`, [userId, visible, search]),
    db.query<Invite>(inviteSelect + ' AND (i.from_user_id=$1 OR i.to_user_id=$1) ORDER BY i.created_at DESC', [userId]),
    sessionFor(db, userId),
  ]);
  return {
    people: profiles.rows.map(row => row.profile),
    incoming: invites.rows.filter(i => i.to.id === userId),
    outgoing: invites.rows.filter(i => i.from.id === userId),
    session,
  };
}

// Lock users in a stable order before locking rooms and then invitations.
async function lockParticipants(db: PoolClient, a: string, b: string) {
  const { rows } = await db.query<{ id: string; online: boolean }>(
    `SELECT u.id, ${online('u')} AS online FROM users u WHERE u.id=ANY($1::uuid[]) AND u.is_active
      ORDER BY u.id FOR NO KEY UPDATE OF u`, [[a, b]]);
  if (rows.length !== 2) throw new NotFoundError('User not available', 'USER_UNAVAILABLE');
  return rows;
}

async function checkFree(db: PoolClient, users: string[]) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM studio_session_members WHERE left_at IS NULL AND user_id=ANY($1::uuid[])', [users]);
  if (rowCount) throw busy();
}

function requireSpace(session: Session) {
  if (session.members.length >= capacity) throw new ConflictError('Studio session full', 'SESSION_FULL');
}

export function inviteToStudio(sender: string, recipient: string, projectId: string,
    role: Role = 'editor', sessionId?: string) {
  if (sender === recipient) throw new BadRequestError('Choose another musician');
  return transaction(async db => {
    const users = await lockParticipants(db, sender, recipient);
    if (sessionId) {
      const room = await sessionFor(db, sender, sessionId, true);
      if (!room || room.projectId !== projectId) throw missing();
      if (room.ownerId !== sender) throw notOwner();
      requireSpace(room);
    }
    if (!users.find(u => u.id === recipient)?.online) throw new ConflictError('User offline', 'USER_OFFLINE');
    await checkFree(db, sessionId ? [recipient] : [sender, recipient]);
    const { rows: [project] } = await db.query(
      `SELECT title, version FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL
        AND NOT is_public AND NOT is_unlisted AND studio_session_id IS NOT DISTINCT FROM $3::uuid FOR UPDATE`,
      [projectId, sender, sessionId]);
    if (!project) throw new NotFoundError('Private project not found', 'PRIVATE_PROJECT_REQUIRED');
    const existing = await db.query<Invite>(
      inviteSelect + ` AND i.from_user_id=$1 AND i.to_user_id=$2 AND i.project_id=$3 AND i.studio_version=$4
        AND i.studio_session_id IS NOT DISTINCT FROM $5::uuid`,
      [sender, recipient, projectId, project.version, sessionId]);
    if (existing.rows[0]) {
      if (existing.rows[0].role !== role) throw new ConflictError('Cancel the pending invitation first', 'INVITE_ROLE_CONFLICT');
      return { invite: existing.rows[0] };
    }
    // This limit follows the authenticated sender across IPs and application instances.
    const count = await db.query(
      `SELECT 1 FROM collaboration_requests WHERE from_user_id=$1 AND studio_version IS NOT NULL
         AND created_at > now()-interval '1 minute' OFFSET 9 LIMIT 1`, [sender]);
    if (count.rowCount) throw new ConflictError('Wait before inviting more musicians', 'INVITE_LIMIT');
    const { rows: [created] } = await db.query(
      `INSERT INTO collaboration_requests (project_id,from_user_id,to_user_id,requested_role,studio_version,studio_role,studio_session_id,expires_at)
        VALUES ($1,$2,$3,'session',$4,$5,$6,timezone('UTC',now())+interval '90 seconds') RETURNING id`,
      [projectId, sender, recipient, project.version, role, sessionId]);
    const { rows: [invite] } = await db.query<Invite>(inviteSelect + ' AND i.id=$1', [created.id]);
    await db.query(`INSERT INTO notifications(user_id,type,data) VALUES($1,'studio_invite',$2)`,
      [recipient, JSON.stringify({ inviteId: created.id, fromUserId: sender, fromUsername: invite.from.username,
        projectTitle: project.title, role, sessionId: invite.sessionId, expiresAt: invite.expiresAt })]);
    return { invite };
  });
}

async function closeInvite(db: PoolClient, id: string, status: string) {
  await db.query('UPDATE collaboration_requests SET status=$2, responded_at=now() WHERE id=$1', [id, status]);
  await db.query("DELETE FROM notifications WHERE type='studio_invite' AND data->>'inviteId'=$1", [id]);
}

export function dismissInvite(userId: string, id: string, cancel: boolean) {
  return transaction(async db => {
    const { rows: [invite] } = await db.query(
      `SELECT status FROM collaboration_requests WHERE id=$1 AND studio_version IS NOT NULL
       AND ${cancel ? 'from_user_id' : 'to_user_id'}=$2 FOR UPDATE`, [id, userId]);
    if (!invite) throw new NotFoundError('Invite not found');
    const status = cancel ? 'cancelled' : 'declined';
    if (invite.status === 'pending') await closeInvite(db, id, status);
    else if (invite.status !== status) throw unavailable();
    return { ok: true };
  });
}

async function cancelPending(db: PoolClient, users: string[], sessionId?: string) {
  await db.query(
    `WITH superseded AS (
       UPDATE collaboration_requests SET status='cancelled', responded_at=now()
        WHERE id IN (SELECT id FROM collaboration_requests WHERE studio_version IS NOT NULL
          AND status='pending' AND (from_user_id=ANY($1::uuid[]) OR to_user_id=ANY($1::uuid[]) OR studio_session_id=$2)
          ORDER BY id FOR UPDATE)
        RETURNING id
     )
     DELETE FROM notifications n USING superseded i
      WHERE n.type='studio_invite' AND n.data->>'inviteId'=i.id::text`, [users, sessionId]);
}

export function acceptStudioInvite(userId: string, id: string) {
  return transaction(async db => {
    const { rows: [sender] } = await db.query(
      `SELECT from_user_id, studio_session_id FROM collaboration_requests
       WHERE id=$1 AND to_user_id=$2 AND studio_version IS NOT NULL`, [id, userId]);
    if (!sender) throw new NotFoundError('Invite not found');
    const owner = sender.from_user_id;
    const people = await lockParticipants(db, owner, userId);
    const existingId: string | null = sender.studio_session_id;
    const room = existingId ? await sessionFor(db, owner, existingId, true) : null;
    const { rows: [i] } = await db.query(
      `SELECT project_id, status, studio_version, studio_role, expires_at > timezone('UTC',clock_timestamp()) AS valid
         FROM collaboration_requests WHERE id=$1 AND to_user_id=$2 FOR UPDATE`, [id, userId]);
    if (i?.status === 'accepted') {
      // Idempotent only for this exact, still-active membership.
      const { rows: [session] } = await db.query<Session>(sessionSelect() + ' AND caller.invite_id=$2', [userId, id]);
      if (session) return { session };
    }
    if (!i?.valid || i.status !== 'pending') throw unavailable();
    if (existingId && (!room || room.ownerId !== owner || room.projectId !== i.project_id)) throw unavailable();
    if (room) requireSpace(room);
    if (!people.find(u => u.id === owner)?.online) throw new ConflictError('Host offline', 'USER_OFFLINE');
    const joining = room ? [userId] : [owner, userId];
    await checkFree(db, joining);
    const { rows: [project] } = await db.query(
      `SELECT version FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL AND
       NOT is_public AND NOT is_unlisted AND studio_session_id IS NOT DISTINCT FROM $3::uuid FOR UPDATE`,
      [i.project_id, owner, existingId]);
    if (!project || project.version !== i.studio_version) throw changed();
    let sessionId: string;
    if (room) {
      sessionId = room.id;
      await db.query('DELETE FROM studio_socket_tickets WHERE session_id=$1 AND user_id=$2', [sessionId, userId]);
      await db.query(
        `UPDATE studio_sessions SET roster_version=roster_version+1,
           guest_left_at=CASE WHEN guest_id=$2 THEN NULL ELSE guest_left_at END WHERE id=$1`,
        [sessionId, userId]);
    } else {
      const { rows: [opened] } = await db.query(
        `INSERT INTO studio_sessions(invite_id,project_id,owner_id,guest_id,pilot_id,base_version,draft)
         SELECT $1, id, user_id, $2, user_id, version, project_data FROM projects WHERE id=$3 RETURNING id`,
        [id, userId, i.project_id]);
      sessionId = opened.id;
      await db.query('UPDATE projects SET studio_session_id=$1 WHERE id=$2', [sessionId, i.project_id]);
      await db.query("INSERT INTO studio_session_members(session_id,user_id,role) VALUES ($1,$2,'owner')", [sessionId, owner]);
    }
    // The same room lock guards message numbering. A rejoin keeps earned credit
    // but starts a new, private message window and consumes a fresh invitation.
    await db.query(
      `INSERT INTO studio_session_members(session_id,user_id,role,invite_id,joined_after_message_id)
       VALUES ($1,$2,$3,$4,COALESCE((SELECT max(id) FROM studio_messages WHERE session_id=$1),0))
       ON CONFLICT (session_id,user_id) DO UPDATE SET
         role=excluded.role, invite_id=excluded.invite_id, joined_at=excluded.joined_at,
         joined_after_message_id=excluded.joined_after_message_id, left_at=NULL`,
      [sessionId, userId, i.studio_role, id]);
    await closeInvite(db, id, 'accepted');
    // Preserve the host's other room invitations when an additional participant joins.
    await cancelPending(db, joining);
    const session = await sessionFor(db, userId, sessionId);
    if (!session) throw missing();
    return { session };
  });
}

async function lockedSession(db: PoolClient, userId: string, id: string, epoch: number, seq?: number) {
  const session = await sessionFor(db, userId, id, true);
  if (!session) throw missing();
  if (session.epoch !== epoch) {
    throw new ConflictError('Control has changed', 'STALE_EPOCH');
  }
  if (seq !== undefined && session.seq !== seq) {
    throw new ConflictError('Newer session snapshot available', 'STALE_SNAPSHOT');
  }
  return session;
}

export function setControlMode(userId: string, id: string, epoch: number, freeControl: boolean, seq?: number) {
  return transaction(async db => {
    const session = await lockedSession(db, userId, id, epoch, seq);
    if (userId !== session.ownerId) throw new ForbiddenError('Only the owner may change control mode', 'NOT_OWNER');
    // Mode is independent of the current gesture. Invalidate pending requests,
    // but don't invalidate a snapshot that the current pilot is still sending.
    await db.query('UPDATE studio_sessions SET free_control=$2, requested_by=NULL, roster_version=roster_version+1 WHERE id=$1', [id, freeControl]);
    return { session: { ...session, freeControl, requestedBy: null, rosterVersion: session.rosterVersion + 1 } };
  });
}

export function requestControl(userId: string, id: string, epoch: number) {
  return transaction(async db => {
    const session = await lockedSession(db, userId, id, epoch);
    if (session.members.find(m => m.id === userId)?.role === 'listener') throw listener();
    if (session.pilotId === userId) throw new ConflictError('Already in control', 'ALREADY_PILOT');
    if (session.requestedBy === userId) return { session };
    if (session.members.some(m => m.id === session.requestedBy && m.online)) {
      throw new ConflictError('Another control request is pending', 'CONTROL_PENDING');
    }
    await db.query('UPDATE studio_sessions SET requested_by=$2, roster_version=roster_version+1 WHERE id=$1', [id, userId]);
    return { session: { ...session, requestedBy: userId, rosterVersion: session.rosterVersion + 1 } };
  });
}

export function handoffControl(userId: string, id: string, epoch: number, seq?: number, automatic = false, toUserId?: string) {
  return transaction(async db => {
    const session = await lockedSession(db, userId, id, epoch, seq);
    const recovering = session.pilotId !== userId;
    if (automatic) {
      if (recovering) throw new ForbiddenError('Only the pilot may pass control', 'NOT_PILOT');
      if (!session.freeControl || !session.requestedBy || (toUserId && toUserId !== session.requestedBy)) {
        throw new ConflictError('Automatic handoff is no longer requested', 'NO_CONTROL_REQUEST');
      }
    } else if (recovering) {
      // An offline pilot can only be recovered by the host, to the host.
      if (session.ownerId !== userId || session.members.find(u => u.id === session.pilotId)?.online ||
          (toUserId && toUserId !== userId)) {
        throw new ForbiddenError('Only the pilot can transfer control', 'NOT_PILOT');
      }
    }
    const eligible = session.members.filter(m => m.id !== session.pilotId && m.role !== 'listener');
    const target = recovering ? userId : toUserId ?? session.requestedBy ?? (eligible.length === 1 ? eligible[0].id : null);
    if (!target) throw new ConflictError('Select an editor to take control', 'HANDOFF_TARGET_REQUIRED');
    if (target === session.pilotId) throw new ConflictError('Already in control', 'ALREADY_PILOT');
    const next = session.members.find(m => m.id === target);
    if (next?.role === 'listener') throw listener();
    if (!next?.online) throw new ConflictError('Other participant offline', 'USER_OFFLINE');
    await db.query('UPDATE studio_sessions SET pilot_id=$2, requested_by=NULL, playback=NULL, last_delta=NULL, epoch=epoch+1 WHERE id=$1', [id, next.id]);
    return { session: { ...session, pilotId: next.id, requestedBy: null, playback: null, epoch: epoch+1 } };
  });
}

// A role change must not invalidate the pilot's in-flight edits. Only a control
// recovery or the last guest leaving closes the existing playback epoch.
async function updateMember(db: PoolClient, session: Session, targetId: string, role?: Role) {
  const member = session.members.find(m => m.id === targetId);
  if (!member) throw missing();
  if (member.role === 'owner') throw new ForbiddenError('The owner must end the session', 'OWNER_MUST_END');
  if (role === member.role) return session;
  const reset = member.id === session.pilotId || (!role && session.members.length === 2);
  if (role) {
    await db.query('UPDATE studio_session_members SET role=$3 WHERE session_id=$1 AND user_id=$2', [session.id, targetId, role]);
  } else {
    await db.query('UPDATE studio_session_members SET left_at=clock_timestamp() WHERE session_id=$1 AND user_id=$2', [session.id, targetId]);
    await db.query('DELETE FROM studio_socket_tickets WHERE session_id=$1 AND user_id=$2', [session.id, targetId]);
  }
  await db.query(
    `UPDATE studio_sessions SET roster_version=roster_version+1,
       guest_left_at=CASE WHEN guest_id=$2 AND $3 THEN clock_timestamp() ELSE guest_left_at END,
       pilot_id=CASE WHEN $4 THEN owner_id ELSE pilot_id END,
       playback=CASE WHEN $4 THEN NULL ELSE playback END,
       last_delta=CASE WHEN $4 THEN NULL ELSE last_delta END,
       requested_by=CASE WHEN $4 OR requested_by=$2 THEN NULL ELSE requested_by END,
       epoch=epoch+CASE WHEN $4 THEN 1 ELSE 0 END
     WHERE id=$1`, [session.id, targetId, !role, reset]);
  const current = await sessionFor(db, session.ownerId, session.id);
  if (!current) throw missing();
  return current;
}

export function moderateStudioMember(userId: string, id: string, epoch: number, targetId: string, role?: Role) {
  return transaction(async db => {
    const session = await lockedSession(db, userId, id, epoch);
    if (session.ownerId !== userId) throw notOwner();
    if (targetId !== userId && targetId === session.pilotId && role !== 'editor' &&
        session.members.find(m => m.id === targetId)?.online) {
      throw new ConflictError('Take back control before removing the pilot', 'PILOT_ACTIVE');
    }
    return { session: await updateMember(db, session, targetId, role) };
  });
}

export function leaveStudio(userId: string, id: string, epoch: number) {
  return transaction(async db => {
    const session = await lockedSession(db, userId, id, epoch);
    await updateMember(db, session, userId);
    return { ok: true };
  });
}

export function endStudio(userId: string, id: string, epoch: number, seq: number, save: boolean) {
  return transaction(async db => {
    const session = await lockedSession(db, userId, id, epoch, seq);
    if (session.ownerId !== userId) throw new ForbiddenError('Only the owner may close the session', 'NOT_OWNER');
    if (save && session.pilotId !== userId) {
      throw new ConflictError('Take back control before saving the project', 'CONTROL_REQUIRED');
    }
    const result = await db.query(
      `UPDATE projects p SET studio_session_id=NULL
       ${save ? `, project_data=s.draft, data_bytes=NULL, version=p.version+1, studio_versioned=true, updated_at=now(),
          bpm=COALESCE((s.draft->'metadata'->>'bpm')::double precision,p.bpm),
          time_signature=COALESCE(s.draft->'metadata'->>'time_signature',p.time_signature),
          key_signature=COALESCE(s.draft->'metadata'->>'key_signature',p.key_signature),
          preview_audio_status=CASE WHEN p.preview_audio_status='ready' THEN 'outdated' ELSE p.preview_audio_status END` : ''}
       FROM studio_sessions s WHERE p.id=s.project_id AND p.user_id=$1 AND s.id=$2
       AND p.studio_session_id=s.id AND p.deleted_at IS NULL ${save ? 'AND p.version=s.base_version' : ''}`,
      [userId, id]);
    if (result.rowCount !== 1) throw changed();
    if (save) {
      await db.query(
        `INSERT INTO project_credits(project_id, user_id, session_id)
         SELECT s.project_id, m.user_id, s.id FROM studio_sessions s
         JOIN studio_session_members m ON m.session_id=s.id
         WHERE s.id=$1 AND m.user_id<>s.owner_id AND m.contributed
         ON CONFLICT (project_id, user_id) DO NOTHING`, [id]);
    }
    await cancelPending(db, [], id);
    await db.query('UPDATE studio_session_members SET left_at=clock_timestamp() WHERE session_id=$1 AND left_at IS NULL', [id]);
    await db.query('DELETE FROM studio_socket_tickets WHERE session_id=$1', [id]);
    await db.query('DELETE FROM studio_messages WHERE session_id=$1', [id]);
    await db.query('UPDATE studio_sessions SET ended_at=clock_timestamp(), draft=NULL, pilot_id=owner_id, requested_by=NULL, playback=NULL, last_delta=NULL WHERE id=$1', [id]);
    return { ok: true };
  });
}

// The first version shares existing resources only. In particular, never grant a
// participant access to another private recording by trusting a draft reference.
function externalReferences(data: unknown, refs = new Set<string>(), depth = 0): Set<string> {
  if (depth > 64) throw new BadRequestError('Project structure too deep');
  if (typeof data === 'string') {
    if (/^(?:(?:https?|ftp|wss?|file|blob|data|javascript):|[/\\]{2}|[/\\]?api[/\\]|.*\.\.[/\\])/i.test(data.trim())) refs.add(data);
  } else if (data && typeof data === 'object') {
    for (const [key, value] of Object.entries(data)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new BadRequestError('Invalid project field');
      externalReferences(value, refs, depth+1);
    }
  }
  return refs;
}

// Match the studio's project change tracker. Switching windows, loading a new
// local scale, opening empty automation lanes or reserializing timestamps is
// not a contribution. Compare against the immediately preceding draft, not
// the room's opening version, which may already have been edited by the host.
function musicalContent(data: ProjectData) {
  const { bpm, key_signature, time_signature } = (data.metadata ?? {}) as ProjectData;
  const patterns = Array.isArray(data.patterns) ? data.patterns.map(pattern => {
    const { automation, ...rest } = pattern ?? {};
    const recorded = Object.fromEntries(Object.entries(automation ?? {}).flatMap(([id, lanes]) => {
      if (!Array.isArray(lanes)) return [];
      const played = lanes.filter(lane => lane?.ccData?.events?.length);
      return played.length ? [[id, played]] : [];
    }));
    return { ...rest, automation: recorded };
  }) : [];
  return {
    bpm, key_signature, time_signature, patterns,
    instruments: data.instruments, patternOrder: data.pattern_order,
    arrangement: data.arrangement, mixer: data.mixer, audioAssets: data.audio_assets,
  };
}

export function writeStudioSnapshot(userId: string, id: string, epoch: number, seq: number, write: StudioWrite) {
  return transaction(async db => {
    const session = await lockedSession(db, userId, id, epoch, seq);
    if (session.pilotId !== userId) throw new ForbiddenError('Only the pilot may edit', 'NOT_PILOT');
    const { rows: [original] } = await db.query(
      `SELECT p.project_data, m.role='editor' AND NOT m.contributed AS check_credit,
              CASE WHEN $4::boolean OR (m.role='editor' AND NOT m.contributed) THEN s.draft END AS previous
         FROM projects p JOIN studio_sessions s ON s.id=p.studio_session_id
         JOIN studio_session_members m ON m.session_id=s.id AND m.user_id=$3 AND m.left_at IS NULL
         WHERE s.id=$1 AND p.id=$2 AND m.role IN ('owner','editor')`, [id, session.projectId, userId, 'changes' in write]);
    if (!original) throw missing();
    const data = 'changes' in write ? applyDraftChanges(original.previous, write.changes) : write.projectData;
    const draft = withoutCredits(data);
    for (const key of ['workspace', 'active_pattern_id']) {
      delete draft[key];
      if (Object.hasOwn(original.project_data, key)) draft[key] = original.project_data[key];
    }
    const approved = externalReferences(original.project_data);
    for (const ref of externalReferences(draft)) {
      if (!approved.has(ref)) throw new BadRequestError('New resource URLs are not shared in this session', 'SESSION_ASSET');
    }
    const json = encodeStudioDraft(draft);
    const assetIds = json.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/ig);
    if (assetIds) {
      const { rowCount } = await db.query(
        `SELECT 1 FROM user_assets WHERE id=ANY($1::uuid[]) AND strpos($2::text, id::text)=0 LIMIT 1`,
        [[...new Set(assetIds)], JSON.stringify(original.project_data)]);
      if (rowCount) throw new BadRequestError('Unshared audio file', 'SESSION_ASSET');
    }
    const contributed = original.check_credit &&
      !isDeepStrictEqual(musicalContent(original.previous), musicalContent(draft));
    const delta = 'changes' in write ? { fromSeq: seq, fromEpoch: epoch, changes: write.changes } : null;
    if (contributed) {
      await db.query('UPDATE studio_session_members SET contributed=true WHERE session_id=$1 AND user_id=$2', [id, userId]);
    }
    await db.query(
      `UPDATE studio_sessions SET draft=$2, seq=seq+1,
         guest_contributed=guest_contributed OR ($3 AND guest_id IS NOT DISTINCT FROM $5::uuid), last_delta=$4 WHERE id=$1`,
      [id, json, contributed, delta, userId]);
    return { session: { ...session, seq: session.seq + 1 } };
  });
}
