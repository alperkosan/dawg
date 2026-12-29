import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { writePlayback } from '../services/studioPlayback.js';
import { gatewayForRoom, studioGateways } from '../services/studioGateways.js';
import { createStudioHub } from '../services/studioHub.js';
import { frameSchema, packetSchema, pointForPilot, pointSchema, readView, saveView } from '../services/studioView.js';
import { getDatabase } from '../services/database.js';
import { getStudioSession } from '../services/studioSessions.js';
import { BadRequestError, ConflictError, ForbiddenError } from '../utils/errors.js';

const route = '/api/studio/sessions/:id';
const sessionId = (params: unknown) => {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(params);
  if (!parsed.success) throw new BadRequestError('Invalid session');
  return parsed.data.id.toLowerCase();
};

export async function registerStudioSocket(server: FastifyInstance) {
  const endpoints = studioGateways();
  const sameOriginWs = process.env.VERCEL === '1' && !endpoints.length;
  // When a dedicated gateway is configured, a legacy same-origin socket
  // must fall back to HTTP instead of forming a second isolated room.
  const hub = createStudioHub(server, () => !endpoints.length && !sameOriginWs);
  // HTTP clients poll only if the host does not offer WebSocket upgrades.
  const auth = { preHandler: [server.authenticate], config: { rateLimit: { max: 360, timeWindow: 60000 } } };
  server.post(route + '/ticket', auth, async (req, reply) => {
    const room = sessionId(req.params);
    const session = await getStudioSession(req.user.userId, room);
    if (!session) throw new ForbiddenError('Session closed');
    // Serialize issuance against removal. If membership changed before the
    // lock, retry with a fresh grant instead of minting a previous user's ticket.
    const { rows } = await getDatabase().query(
      `WITH expired AS (DELETE FROM studio_socket_tickets WHERE expires_at < now())
       INSERT INTO studio_socket_tickets(session_id,user_id)
       SELECT id,$2 FROM studio_sessions WHERE id=$1 AND ended_at IS NULL AND roster_version=$3
       FOR SHARE RETURNING id`, [room, req.user.userId, session.rosterVersion]);
    if (!rows.length) throw new ConflictError('Session changed', 'SESSION_CHANGED');
    return reply.header('cache-control', 'no-store').send({
      ticket: rows[0].id, serverTime: Date.now(), wsUrl: gatewayForRoom(room, endpoints), sameOriginWs,
    });
  });
  // Coalesce the two directions in one row. A following editor can update their
  // pointer, never overwrite the pilot's layout or authorize a room transition.
  async function exchange(room: string, user: string, input?: unknown) {
    const session = await getStudioSession(user, room);
    if (!session) return { closed: true };
    const pilot = user === session.pilotId;
    if (input !== undefined) {
      if (!session.members.some(m => m.id === user && m.role !== 'listener')) {
        throw new ForbiddenError('Listeners cannot share a cursor', 'LISTENER_ONLY');
      }
      // The role can change while the previous gesture is in flight.
      const sent = packetSchema.safeParse(input);
      if (sent.success && ('point' in sent.data ? sent.data.point : sent.data).epoch !== session.epoch) return { session };
      const packet = pilot ? z.object({ frame: frameSchema }).safeParse({ frame: input })
        : z.object({ point: pointSchema }).strict().safeParse(input);
      if (!packet.success) throw new BadRequestError('Invalid view');
      await saveView(room, user, session.epoch, packet.data);
    }
    if (hub.has(room)) await hub.exchange(room, session.epoch, pilot);
    const view = await readView(room, session.epoch, endpoints.length || sameOriginWs ? pilot : undefined);
    return { session, serverTime: Date.now(), ...(pilot ? { point: pointForPilot(view, session.members.length) } : { frame: view?.frame }) };
  }
  server.post(route + '/view', { ...auth, bodyLimit: 16384 }, async (req, reply) =>
    reply.header('cache-control', 'no-store').send(await exchange(sessionId(req.params), req.user.userId, req.body)));
  server.get(route + '/view', auth, async (req, reply) =>
    reply.header('cache-control', 'no-store').send(await exchange(sessionId(req.params), req.user.userId)));

  // Both WebSocket and HTTP-only peers publish through the same guarded write.
  // WebSocket peers get the accepted position immediately. The other clients
  // recover the same position with their next view or reconnect.
  server.post(route + '/playback', { ...auth, bodyLimit: 2048, config: {
    rateLimit: { max: 600, timeWindow: 60_000 },
  } }, async (req, reply) => {
    const room = sessionId(req.params);
    const playback = await writePlayback(room, req.user.userId, req.body);
    if (playback) hub.playback(room, req.user.userId, playback);
    return reply.header('cache-control', 'no-store').send({ accepted: !!playback, serverTime: Date.now() });
  });

  server.addHook('onResponse', async req => {
    if (req.method !== 'POST') return;
    if (req.studioSessionId) return hub.refresh(req.studioSessionId);
    if (!req.routeOptions.url?.match(/^\/api\/studio\/sessions\/:id\/(mode|pass|handoff|leave|request|snapshot|messages|end|members\/:userId\/(role|remove))$/)) return;
    const room = (req.params as { id?: string }).id;
    if (room) await hub.refresh(room.toLowerCase());
  });
}
