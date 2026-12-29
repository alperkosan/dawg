import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { writePlayback } from '../services/studioPlayback.js';
import { config } from '../config/index.js';
import { getDatabase } from '../services/database.js';
import { getStudioSession, type Session } from '../services/studioSessions.js';
import { BadRequestError, ForbiddenError } from '../utils/errors.js';

const panel = z.enum(['channel-rack', 'piano-roll', 'arrangement-v2', 'mixer', 'instrument-editor']);
const id = z.string().min(1).max(160);
const num = z.number().finite().min(-1e8).max(1e8);
const rect = z.object({ x: num, y: num, w: num, h: num });
const ids = z.array(id).max(256);
const pointSchema = z.object({
  epoch: z.number().int().positive(), x: z.number().min(0).max(1), y: z.number().min(0).max(1),
}).strict();
const frameSchema = z.object({
  v: z.literal(1), epoch: z.number().int().positive(), n: z.number().int().nonnegative(),
  layout: z.object({
    panels: z.array(rect.extend({ id: panel, hidden: z.boolean() })).max(5),
    full: panel.nullable(), piano: id.nullable(), instrument: id.nullable(),
    pattern: id.nullable(), channel: id.nullable(), clips: ids, channels: ids,
    ranges: z.record(panel, rect.extend({ notes: ids.optional() })).optional(),
  }).optional(),
  pointer: z.object({ panel: panel.nullable(), x: num, y: num, grid: z.boolean().optional(), channel: id.optional() }).nullable().optional(),
});
const packetSchema = z.union([frameSchema.pick({ epoch: true }), z.object({ point: pointSchema })]);
const route = '/api/studio/sessions/:id';
const sessionId = (params: unknown) => {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(params);
  if (!parsed.success) throw new BadRequestError('Invalid session');
  return parsed.data.id;
};

export async function registerStudioSocket(server: FastifyInstance) {
  // HTTP clients poll only if the host does not offer WebSocket upgrades.
  const auth = { preHandler: [server.authenticate], config: { rateLimit: { max: 360, timeWindow: 60000 } } };
  server.post(route + '/ticket', auth, async (req, reply) => {
    const room = sessionId(req.params);
    if (!await getStudioSession(req.user.userId, room)) throw new ForbiddenError('Session closed');
    const { rows } = await getDatabase().query(
      `WITH expired AS (DELETE FROM studio_socket_tickets WHERE expires_at < now())
       INSERT INTO studio_socket_tickets(session_id,user_id) VALUES ($1,$2) RETURNING id`, [room, req.user.userId]);
    return reply.header('cache-control', 'no-store').send({ ticket: rows[0].id, serverTime: Date.now() });
  });
  // Coalesce the two directions in one row. A guest can update only their
  // pointer, never overwrite the pilot's layout or authorize a room transition.
  async function exchange(room: string, user: string, input?: unknown) {
    const session = await getStudioSession(user, room);
    if (!session) return { closed: true };
    const pilot = user === session.pilotId;
    if (input !== undefined) {
      // The role can change while the previous gesture is in flight.
      const sent = packetSchema.safeParse(input);
      if (sent.success && ('point' in sent.data ? sent.data.point : sent.data).epoch !== session.epoch) return { session };
      const packet = pilot ? z.object({ frame: frameSchema }).safeParse({ frame: input })
        : z.object({ point: pointSchema }).strict().safeParse(input);
      if (!packet.success) throw new BadRequestError('Invalid view');
      await getDatabase().query(`
        WITH stale AS (DELETE FROM studio_views WHERE sent_at < now()-interval '2 minutes' AND session_id<>$1)
        INSERT INTO studio_views(session_id,epoch,frame)
        SELECT id,epoch,$3::jsonb || CASE WHEN $5 THEN '{}'::jsonb
          ELSE jsonb_build_object('pointAt', now()) END FROM studio_sessions
        WHERE id=$1 AND epoch=$2 AND ended_at IS NULL AND (pilot_id=$4)=$5
        ON CONFLICT (session_id) DO UPDATE SET epoch=EXCLUDED.epoch,
          frame=CASE WHEN studio_views.epoch=EXCLUDED.epoch THEN studio_views.frame || EXCLUDED.frame
                ELSE EXCLUDED.frame END, sent_at=now()
        WHERE studio_views.epoch <= EXCLUDED.epoch`,
      [room, session.epoch, packet.data, user, pilot]);
    }
    const { rows } = await getDatabase().query(
      `SELECT CASE WHEN (frame->>'pointAt')::timestamptz > now()-interval '1 second'
        THEN frame ELSE frame - 'point' END AS frame
        FROM studio_views WHERE session_id=$1 AND epoch=$2 AND sent_at > now()-interval '10 seconds'`,
      [room, session.epoch]);
    const view = rows[0]?.frame;
    return { session, serverTime: Date.now(), ...(pilot ? { point: view?.point } : { frame: view?.frame }) };
  }
  server.post(route + '/view', { ...auth, bodyLimit: 16384 }, async (req, reply) =>
    reply.header('cache-control', 'no-store').send(await exchange(sessionId(req.params), req.user.userId, req.body)));
  server.get(route + '/view', auth, async (req, reply) =>
    reply.header('cache-control', 'no-store').send(await exchange(sessionId(req.params), req.user.userId)));

  // Never broadcast project JSON or accept arbitrary store actions over this channel.
  type Listener = { user: string; emit: (data: string) => void; close: () => void };
  const rooms = new Map<string, Set<Listener>>();
  // Both WebSocket and HTTP-only peers publish through the same guarded write.
  // WebSocket peers get the accepted position immediately. The other clients
  // recover the same position with their next view or reconnect.
  server.post(route + '/playback', { ...auth, bodyLimit: 2048, config: {
    rateLimit: { max: 600, timeWindow: 60_000 },
  } }, async (req, reply) => {
    const room = sessionId(req.params);
    const playback = await writePlayback(room, req.user.userId, req.body);
    if (playback) {
      const body = JSON.stringify({ playback });
      for (const peer of rooms.get(room) ?? []) {
        if (peer.user !== req.user.userId) peer.emit(body);
      }
    }
    return reply.header('cache-control', 'no-store').send({ accepted: !!playback, serverTime: Date.now() });
  });

  const refresh = async (room: string) => {
    const peers = rooms.get(room);
    if (!peers) return;
    await Promise.all([...peers].map(async peer => {
      const state = await getStudioSession(peer.user, room).catch(() => null);
      if (state) peer.emit(JSON.stringify({ session: state }));
      else peer.close();
    }));
  };
  server.addHook('onResponse', async req => {
    if (req.method !== 'POST' || !req.routeOptions.url?.match(/^\/api\/studio\/sessions\/:id\/(mode|pass|handoff|leave|request|snapshot|messages|end)$/)) return;
    const room = (req.params as { id?: string }).id;
    if (room && rooms.has(room)) await refresh(room);
  });
  server.get('/ws/studio', { websocket: true }, (socket, req) => {
    const origin = req.headers.origin;
    if (origin && !config.cors.origin.includes(origin) &&
        !['https://', 'http://'].some(protocol => origin === protocol + req.headers.host)) {
      socket.close(1008); return;
    }
    let room = '';
    let state: Session | null = null;
    let authenticating = false;
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(() => socket.close(1008), 6000);
    const peer: Listener = {
      user: '',
      emit: raw => {
        if (socket.readyState !== 1) return;
        const current = JSON.parse(raw).session as Session | undefined;
        if (current) {
          if (state && (current.epoch < state.epoch || current.seq < state.seq)) return;
          state = current;
        }
        if (socket.bufferedAmount < 65536) socket.send(raw);
      },
      close: () => socket.close(1008),
    };
    socket.on('close', () => {
      clearTimeout(timeout);
      clearInterval(interval);
      const peers = rooms.get(room);
      peers?.delete(peer);
      if (!peers?.size) rooms.delete(room);
    });
    let start = Date.now(), count = 0;
    socket.on('message', async raw => {
      try {
        if (Date.now() - start > 1000) { count = 0; start = Date.now(); }
        if (++count > 60 || (Array.isArray(raw) ? raw.reduce((n, b) => n + b.byteLength, 0) : raw.byteLength) > 16384) return peer.close();
        const msg = JSON.parse(raw.toString());
        if (!state) {
          if (authenticating) return peer.close();
          authenticating = true;
          const ticket = z.string().uuid().parse(msg.ticket);
          const { rows } = await getDatabase().query(
            'DELETE FROM studio_socket_tickets WHERE id=$1 AND expires_at>now() RETURNING session_id,user_id', [ticket]);
          if (!rows.length || socket.readyState !== 1) return peer.close();
          room = rows[0].session_id;
          peer.user = rows[0].user_id;
          const session = await getStudioSession(peer.user, room);
          if (!session || socket.readyState !== 1) return peer.close();
          clearTimeout(timeout);
          if (!rooms.has(room)) rooms.set(room, new Set());
          rooms.get(room)!.add(peer);
          peer.emit(JSON.stringify({ session }));
          interval = setInterval(async () => {
            const next = await getStudioSession(peer.user, room).catch(() => null);
            if (!next) return peer.close();
            peer.emit(JSON.stringify({ session: next }));
          }, 5000);
          return;
        }
        const pilot = state.pilotId === peer.user;
        const frame = pilot ? frameSchema.safeParse(msg) : pointSchema.safeParse(msg.point);
        if (!frame.success || frame.data.epoch !== state.epoch) return;
        const body = JSON.stringify(pilot ? { frame: frame.data } : { point: frame.data });
        for (const other of rooms.get(room) ?? []) {
          if (other.user !== peer.user) other.emit(body);
        }
      } catch { peer.close(); }
    });
  });
}
