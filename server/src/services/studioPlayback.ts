import { z } from 'zod';
import { getDatabase } from './database.js';
import { getStudioSession } from './studioSessions.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';

const step = z.number().finite().min(0).max(1_000_000);
const position = z.object({
  epoch: z.number().int().positive().max(2147483647),
  seq: z.number().int().nonnegative().max(2147483647),
  n: z.number().int().nonnegative().safe(),
  mode: z.enum(['song', 'pattern']),
  state: z.enum(['playing', 'paused', 'stopped']),
  step,
  bpm: z.number().finite().min(1).max(999),
  patternId: z.string().min(1).max(160).nullable(),
  loop: z.object({ start: step, end: step }).strict().refine(r => r.end - r.start >= 1).nullable(),
  outputDelayMs: z.number().finite().min(0).max(1000).optional(),
  measuredAt: z.number().int().nonnegative().safe().optional(),
}).strict();

// The playhead is ephemeral. Serialize only its latest sample, never a stream
// of notes or a project edit. An in-flight seek must not overtake a later stop.
export function parsePlayback(input: unknown) {
  const { measuredAt, ...packet } = position.parse(input);
  const now = Date.now();
  const at = Math.min(now, Math.max(now - 2000, measuredAt ?? now));
  return { ...packet, at };
}

export async function writePlayback(room: string, user: string, input: unknown) {
  const playback = parsePlayback(input);
  const { rowCount } = await getDatabase().query(
    `UPDATE studio_sessions s SET playback=$3::jsonb
      FROM projects p, users u, users host, studio_session_members sm
      WHERE s.id=$1 AND s.pilot_id=$2 AND u.id=$2 AND u.is_active
        AND p.id=s.project_id AND p.studio_session_id=s.id AND p.deleted_at IS NULL
        AND s.ended_at IS NULL AND host.id=s.owner_id AND host.is_active AND s.epoch=$4 AND s.seq=$5
        AND sm.session_id=s.id AND sm.user_id=$2 AND sm.left_at IS NULL AND sm.role IN ('owner','editor')
        AND EXISTS (SELECT 1 FROM studio_session_members other JOIN users account ON account.id=other.user_id
                    WHERE other.session_id=s.id AND other.left_at IS NULL AND other.user_id<>$2 AND account.is_active)
        AND (s.playback IS NULL OR (s.playback->>'epoch')::int <> $4
             OR (s.playback->>'n')::bigint < $6)`,
    [room, user, playback, playback.epoch, playback.seq, playback.n]);
  if (rowCount) return playback;
  const session = await getStudioSession(user, room);
  if (!session) throw new NotFoundError('Session unavailable');
  if (session.epoch === playback.epoch && session.pilotId !== user) {
    throw new ForbiddenError('Only the pilot may move the shared playhead', 'NOT_PILOT');
  }
  // Packet superseded by a handoff, a newer position or a draft save.
  return null;
}
