import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { config } from '../config/index.js';
import { getDatabase } from './database.js';
import { parsePlayback } from './studioPlayback.js';
import { getStudioSession, studioPeerStates, type Session } from './studioSessions.js';
import { frameSchema, pointForPilot, pointSchema, readView, saveView, type ViewPacket } from './studioView.js';

type Peer = {
  socket: WebSocket;
  user: string;
  session: Session;
  latest?: { packet: ViewPacket; time: number; persisted?: boolean };
  publishing?: boolean;
};
type Room = {
  peers: Set<Peer>;
  timer: NodeJS.Timeout;
  refreshing?: Promise<void>;
  dirty: boolean;
  lastLive?: { epoch: number; n: number };
};
const ticketSchema = z.object({ ticket: z.string().uuid() }).strict();

function emit(socket: WebSocket, packet: object, essential = false) {
  if (socket.readyState !== 1) return;
  if (socket.bufferedAmount > 65536) {
    // Drop transient cursor samples. A state update must either arrive or
    // force a reconnect so a client cannot retain an obsolete control grant.
    if (essential) socket.close(1013);
    return;
  }
  socket.send(JSON.stringify(packet));
}

function canPublish(session: Session, user: string) {
  return session.members.some(m => m.id === user && (m.role === 'owner' || m.role === 'editor'));
}

function installState(peer: Peer, session: Session | null) {
  if (!session) { peer.socket.close(1008); return; }
  if (session.epoch < peer.session.epoch || session.seq < peer.session.seq ||
      session.rosterVersion < peer.session.rosterVersion) return;
  // A quick removal and re-invite can collapse into a single refresh.
  // The previous socket may not survive into the new membership.
  if (session.members.find(m => m.id === peer.user)?.joinedAt !==
      peer.session.members.find(m => m.id === peer.user)?.joinedAt) {
    peer.socket.close(1008);
    return;
  }
  if (peer.session.epoch !== session.epoch || peer.session.rosterVersion !== session.rosterVersion) peer.latest = undefined;
  peer.session = session;
  emit(peer.socket, { session, livePlayback: true }, true);
}

// Both the all-in-one development API and the standalone gateway use the
// same room policy. Only authenticated peers enter the map.
export function createStudioHub(server: FastifyInstance, acceptsRoom: (id: string) => boolean = () => true, distributed = false) {
  const rooms = new Map<string, Room>();

  // Coalesce notifications while a read is in flight. A second read after a
  // concurrent commit prevents late query results from rolling state back.
  function refresh(id: string): Promise<void> {
    const room = rooms.get(id);
    if (!room) return Promise.resolve();
    if (room.refreshing) {
      room.dirty = true;
      return room.refreshing;
    }
    room.refreshing = (async () => {
      do {
        room.dirty = false;
        const peers = Array.from(room.peers);
        try {
          const states = await studioPeerStates(id, peers.map(peer => peer.user));
          for (const peer of peers) {
            if (room.peers.has(peer)) installState(peer, states.get(peer.user) ?? null);
          }
        } catch {
          for (const peer of peers) peer.socket.close(1011);
        }
      } while (room.dirty && rooms.get(id) === room);
    })().finally(() => { room.refreshing = undefined; });
    return room.refreshing;
  }

  function join(peer: Peer) {
    const id = peer.session.id;
    let room = rooms.get(id);
    if (!room) {
      // Membership, account disablement and missed notifications are checked
      // even during a listener restart. No timer remains for an empty room.
      const timer = setInterval(() => { void refresh(id); }, 5000);
      timer.unref();
      room = { peers: new Set(), timer, dirty: false };
      rooms.set(id, room);
    }
    room.peers.add(peer);
    installState(peer, peer.session);
  }

  function leave(peer: Peer) {
    const room = rooms.get(peer.session.id);
    if (!room || !room.peers.delete(peer) || room.peers.size) return;
    clearInterval(room.timer);
    rooms.delete(peer.session.id);
  }

  // The playhead must not wait for a disk flush. HTTP still commits the
  // same sequence number for mixed rooms and reconnects. Re-read grants
  // against the primary before forwarding a live, strictly typed sample.
  async function livePlayback(peer: Peer, input: unknown) {
    const { id, pilotId } = peer.session;
    const room = rooms.get(id);
    if (!room || pilotId !== peer.user) return;
    const peers = [...room.peers];
    if (!peers.some(other => other.user !== peer.user)) return;
    let packet: ReturnType<typeof parsePlayback>;
    try { packet = parsePlayback(input); } catch { return; }
    const states = await studioPeerStates(id, peers.map(p => p.user));
    const state = states.get(peer.user);
    if (!state || !canPublish(state, peer.user) || !room.peers.has(peer) || state.pilotId !== peer.user ||
        state.epoch !== packet.epoch || state.seq !== packet.seq ||
        (state.playback && state.playback.n > packet.n) ||
        (room.lastLive?.epoch === packet.epoch && room.lastLive.n >= packet.n)) return;
    room.lastLive = { epoch: packet.epoch, n: packet.n };
    for (const other of peers) {
      if (other.user === peer.user || !states.has(other.user) || !room.peers.has(other) ||
          other.session.epoch !== packet.epoch || other.session.seq !== packet.seq) continue;
      emit(other.socket, { playback: packet });
    }
  }

  // Fluid can put peers on different instances. Keep at most one write in
  // flight per sender and coalesce pointer bursts into the latest full frame.
  async function publishView(peer: Peer) {
    const sample = peer.latest;
    if (peer.publishing || !sample || sample.persisted || peer.socket.readyState !== 1) return;
    peer.publishing = true;
    try {
      await saveView(peer.session.id, peer.user, peer.session.epoch, sample.packet, true);
      sample.persisted = true;
    } catch {
      peer.socket.close(1011);
      return;
    } finally {
      const timer = setTimeout(() => {
        peer.publishing = false;
        if (peer.latest !== sample) void publishView(peer);
      }, 100);
      timer.unref();
    }
  }

  function relay(peer: Peer, input: unknown) {
    const { id, pilotId, epoch } = peer.session;
    if (!canPublish(peer.session, peer.user)) return;
    const pilot = peer.user === pilotId;
    const msg = pilot ? frameSchema.safeParse(input) : pointSchema.safeParse((input as { point?: unknown })?.point);
    if (!msg.success || msg.data.epoch !== epoch) return;
    const packet: ViewPacket = 'v' in msg.data ? { frame: msg.data } : { point: msg.data };
    const outgoing = 'point' in packet
      ? { point: pointForPilot({ point: packet.point, pointUserId: peer.user }, peer.session.members.length) }
      : packet;
    // Keep the last complete layout for mixed HTTP/WS rooms. Pointer-only
    // updates normally omit the layout and mustn't discard it.
    const previous = peer.latest?.packet;
    const latest = 'frame' in packet && !packet.frame.layout && previous && 'frame' in previous && previous.frame.layout
      ? { frame: { ...packet.frame, layout: previous.frame.layout } } : packet;
    peer.latest = { packet: latest, time: Date.now() };
    const room = rooms.get(id);
    if (!room) return;
    const local = distributed && new Set([...room.peers].map(p => p.user));
    if (local && peer.session.members.some(m => !local.has(m.id))) {
      // The committed view wakes all instances, including local recipients.
      void publishView(peer);
      return;
    }
    for (const other of room.peers) {
      if (other.user === peer.user || other.session.epoch !== epoch || (!pilot && other.user !== pilotId)) continue;
      emit(other.socket, outgoing);
    }
  }

  // An HTTP poll is a pull signal. Only when the other participant uses HTTP
  // do we persist a coalesced socket sample at the slower polling cadence.
  async function exchange(id: string, epoch: number, pilot: boolean) {
    const room = rooms.get(id);
    if (!room) return;
    const recipients = [...room.peers].filter(p => p.session.epoch === epoch &&
      (p.user === p.session.pilotId) !== pilot && p.socket.readyState === 1);
    if (!recipients.length) return;
    const from = recipients.filter(p => p.latest && canPublish(p.session, p.user)).sort((a, b) => b.latest!.time - a.latest!.time)[0];
    const sample = from?.latest;
    if (sample && !from.publishing && !sample.persisted && Date.now() - sample.time < ('frame' in sample.packet ? 5000 : 1000)) {
      await saveView(id, from.user, epoch, sample.packet);
      sample.persisted = true;
    }
    const view = await readView(id, epoch);
    if (pilot ? !view?.frame : !view?.point) return;
    for (const peer of recipients) {
      if (peer.session.epoch !== epoch || !room.peers.has(peer)) continue;
      emit(peer.socket, pilot ? { frame: view?.frame } : { point: pointForPilot(view, peer.session.members.length) });
    }
  }

  server.get('/ws/studio', {
    websocket: true,
    config: { rateLimit: { max: 360, timeWindow: 60_000 } },
  }, (socket, req) => {
    const origin = req.headers.origin;
    if (origin && !config.cors.origin.includes(origin) &&
        !['https://', 'http://'].some(protocol => origin === protocol + req.headers.host)) {
      socket.close(1008); return;
    }
    let alive = true;
    const ping = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      if (socket.readyState === 1) socket.ping();
    }, 15000);
    ping.unref();
    socket.on('pong', () => { alive = true; });
    let peer: Peer | undefined;
    let authenticating = false;
    let start = Date.now(), count = 0, playCount = 0;
    const timeout = setTimeout(() => socket.close(1008), 6000);
    socket.on('close', () => {
      clearTimeout(timeout);
      clearInterval(ping);
      if (peer) leave(peer);
    });
    socket.on('message', async (raw, binary) => {
      if (socket.readyState !== 1) return;
      if (Date.now() - start > 1000) { start = Date.now(); count = 0; playCount = 0; }
      if (binary || ++count > 60 || Array.isArray(raw) || raw.byteLength > 16384) return socket.close(1008);
      let input: unknown;
      try { input = JSON.parse(raw.toString()); } catch { return socket.close(1008); }
      if (peer) {
        if (input && typeof input === 'object' && 'playback' in input) {
          if (raw.byteLength <= 2048 && ++playCount <= 12) {
            await livePlayback(peer, input.playback).catch(() => { /* HTTP remains authoritative */ });
          }
          return;
        }
        return relay(peer, input);
      }
      const auth = ticketSchema.safeParse(input);
      if (authenticating || !auth.success) return socket.close(1008);
      authenticating = true;
      try {
        const { rows: [grant] } = await getDatabase().query(
          'DELETE FROM studio_socket_tickets WHERE id=$1 AND expires_at>now() RETURNING session_id,user_id',
          [auth.data.ticket]);
        if (!grant || socket.readyState !== 1) return socket.close(1008);
        if (!acceptsRoom(grant.session_id)) return socket.close(1012);
        const session = await getStudioSession(grant.user_id, grant.session_id);
        if (!session || socket.readyState !== 1) return socket.close(1008);
        if (!acceptsRoom(session.id)) return socket.close(1012);
        clearTimeout(timeout);
        peer = { user: grant.user_id, socket, session };
        join(peer);
      } catch { socket.close(1011); }
    });
  });

  return {
    has: (id: string) => rooms.has(id),
    refresh,
    exchange,
    resync() { for (const id of rooms.keys()) void refresh(id); },
    playback(id: string, user: string, playback: NonNullable<Session['playback']>) {
      for (const peer of rooms.get(id)?.peers ?? []) {
        if (peer.user !== user && peer.session.epoch === playback.epoch) emit(peer.socket, { playback });
      }
    },
    drain() {
      for (const room of rooms.values()) {
        clearInterval(room.timer);
        for (const peer of room.peers) peer.socket.close(1012);
      }
      rooms.clear();
    },
  };
}
