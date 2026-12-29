import { getDatabase } from './database.js';
import { AppError, ConflictError, NotFoundError } from '../utils/errors.js';

export type StudioMessage = {
  id: number;
  clientId: string;
  userId: string;
  text: string;
  createdAt: string;
};
type MessageRow = Omit<StudioMessage, 'createdAt'> & { createdAt: Date };
const asMessage = (row: MessageRow): StudioMessage => ({ ...row, createdAt: row.createdAt.toISOString() });
const columns = 'id, client_id AS "clientId", user_id AS "userId", text, created_at AS "createdAt"';
const missing = () => new NotFoundError('Studio session not found', 'SESSION_NOT_FOUND');

// Also used from the socket transport, independently of Fastify's authentication hook.
// A departed guest loses access immediately. The host can read until the room ends.
const memberRoom = `SELECT s.id
  FROM studio_sessions s
  JOIN projects p ON p.id=s.project_id AND p.studio_session_id=s.id
  JOIN users host ON host.id=s.owner_id AND host.is_active
  JOIN users guest ON guest.id=s.guest_id
  WHERE s.id=$2 AND s.ended_at IS NULL AND p.deleted_at IS NULL
    AND (s.owner_id=$1 OR (s.guest_id=$1 AND s.guest_left_at IS NULL AND guest.is_active))`;

export async function listStudioMessages(userId: string, roomId: string, afterId = 0) {
  // A single snapshot checks access and reads messages. LEFT JOIN distinguishes
  // an empty history from a room the caller cannot read.
  const { rows } = await getDatabase().query<MessageRow | { id: null }>(
    `WITH room AS (${memberRoom})
     SELECT m.* FROM room
       LEFT JOIN LATERAL (
         SELECT ${columns} FROM studio_messages
         WHERE session_id=room.id AND id>$3 ORDER BY id DESC LIMIT 100
       ) m ON true ORDER BY m.id`, [userId, roomId, afterId]);
  if (!rows.length) throw missing();
  return { messages: rows.flatMap(row => row.id === null ? [] : [asMessage(row)]) };
}

export async function postStudioMessage(userId: string, roomId: string, clientId: string, text: string) {
  const db = await getDatabase().connect();
  try {
    await db.query('BEGIN');
    // Match the lock used by leave/end. Allocate a number only after acquiring
    // it, so another tab cannot see message n+1 ahead of message n.
    const room = await db.query(memberRoom + ' AND s.guest_left_at IS NULL AND guest.is_active FOR UPDATE OF s',
      [userId, roomId]);
    if (!room.rowCount) throw missing();
    const { rows: [existing] } = await db.query<MessageRow>(
      `SELECT ${columns} FROM studio_messages WHERE session_id=$1 AND user_id=$2 AND client_id=$3`,
      [roomId, userId, clientId]);
    if (existing && existing.text !== text) {
      throw new ConflictError('Message id already used', 'MESSAGE_ID_CONFLICT');
    }
    let message = existing;
    if (!message) {
      // Per-author quota across tabs and API instances. Retries never count twice.
      const { rows } = await db.query<MessageRow>(
        `INSERT INTO studio_messages(session_id,id,user_id,client_id,text)
         SELECT $1, COALESCE((SELECT max(id) FROM studio_messages WHERE session_id=$1),0)+1, $2, $3, $4
         WHERE NOT EXISTS (
           SELECT 1 FROM studio_messages WHERE session_id=$1 AND user_id=$2
             AND created_at > now()-interval '1 minute' OFFSET 29 LIMIT 1
         ) RETURNING ${columns}`, [roomId, userId, clientId, text]);
      if (!rows.length) throw new AppError(429, 'Too many messages', 'MESSAGE_LIMIT');
      message = rows[0];
    }
    await db.query('COMMIT');
    return { message: asMessage(message) };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}
