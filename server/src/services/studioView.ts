import { z } from 'zod';
import { getDatabase } from './database.js';

const panel = z.enum(['channel-rack', 'piano-roll', 'arrangement-v2', 'mixer', 'instrument-editor']);
const id = z.string().min(1).max(160);
const num = z.number().finite().min(-1e8).max(1e8);
const rect = z.object({ x: num, y: num, w: num, h: num });
const ids = z.array(id).max(256);
export const pointSchema = z.object({
  epoch: z.number().int().positive(), x: z.number().min(0).max(1), y: z.number().min(0).max(1),
}).strict();
export const frameSchema = z.object({
  v: z.literal(1), epoch: z.number().int().positive(), n: z.number().int().nonnegative(),
  layout: z.object({
    panels: z.array(rect.extend({ id: panel, hidden: z.boolean() })).max(5),
    full: panel.nullable(), piano: id.nullable(), instrument: id.nullable(),
    pattern: id.nullable(), channel: id.nullable(), clips: ids, channels: ids,
    ranges: z.record(panel, rect.extend({ notes: ids.optional() })).optional(),
  }).optional(),
  pointer: z.object({ panel: panel.nullable(), x: num, y: num, grid: z.boolean().optional(), channel: id.optional() }).nullable().optional(),
});
export const packetSchema = z.union([frameSchema.pick({ epoch: true }), z.object({ point: pointSchema })]);

export type ViewPacket = { frame: z.infer<typeof frameSchema> } | { point: z.infer<typeof pointSchema> };

// A second membership check at write time prevents a late packet from
// restoring a previous pilot's view after handoff or departure.
export async function saveView(room: string, user: string, epoch: number, packet: ViewPacket, broadcast = false) {
  await getDatabase().query(`
    WITH stale AS (DELETE FROM studio_views WHERE sent_at < now()-interval '2 minutes' AND session_id<>$1)
    INSERT INTO studio_views(session_id,epoch,frame)
    SELECT id,epoch,$3::jsonb || CASE WHEN $5 THEN '{}'::jsonb
      ELSE jsonb_build_object('pointAt', now(), 'pointUserId', $4::uuid) END FROM studio_sessions s
    WHERE s.id=$1 AND s.epoch=$2 AND s.ended_at IS NULL AND (s.pilot_id=$4)=$5
      AND EXISTS (SELECT 1 FROM studio_session_members m JOIN users u ON u.id=m.user_id AND u.is_active
                  WHERE m.session_id=s.id AND m.user_id=$4 AND m.left_at IS NULL AND m.role IN ('owner','editor'))
    ON CONFLICT (session_id) DO UPDATE SET epoch=EXCLUDED.epoch,
      frame=CASE WHEN studio_views.epoch=EXCLUDED.epoch THEN studio_views.frame || EXCLUDED.frame
            ELSE EXCLUDED.frame END, sent_at=now()
    WHERE studio_views.epoch <= EXCLUDED.epoch
    RETURNING CASE WHEN $6::text IS NOT NULL THEN pg_notify('dawg_studio_view', $6) END`,
  [room, epoch, packet, user, 'frame' in packet,
    broadcast ? room + ':' + epoch + ('frame' in packet ? ':pilot' : ':guest') : null]);
}

// A poll can ask a remote gateway for its latest cursor. This SELECT also
// fires for the very first GET when there isn't a studio_views row yet.
export async function readView(room: string, epoch: number, notifyPilot?: boolean) {
  const { rows } = await getDatabase().query(
    `SELECT (SELECT CASE WHEN (frame->>'pointAt')::timestamptz > now()-interval '1 second'
       AND EXISTS (SELECT 1 FROM studio_session_members m WHERE m.session_id=$1 AND m.left_at IS NULL
                   AND m.role IN ('owner','editor') AND m.user_id=(frame->>'pointUserId')::uuid)
       THEN frame ELSE frame - 'point' END FROM studio_views
       WHERE session_id=$1 AND epoch=$2 AND sent_at > now()-interval '10 seconds') AS frame,
       CASE WHEN $3::text IS NOT NULL THEN pg_notify('dawg_studio_view', $3) END`,
    [room, epoch, notifyPilot == null ? null : room + ':' + epoch + (notifyPilot ? ':pilot' : ':guest')]);
  return rows[0]?.frame as { pointUserId?: string; frame?: z.infer<typeof frameSchema>; point?: z.infer<typeof pointSchema> } | undefined;
}

// Two-person clients expect the original point shape. With several editors,
// identify the sender from the authenticated connection, never from input.
export function pointForPilot(view: { point?: z.infer<typeof pointSchema>; pointUserId?: string } | undefined, size: number) {
  return view?.point && size > 2 && view.pointUserId ? { ...view.point, userId: view.pointUserId } : view?.point;
}
