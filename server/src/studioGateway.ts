import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import rateLimit from '@fastify/rate-limit';
import { pathToFileURL } from 'node:url';
import { config } from './config/index.js';
import { closeDatabase, getDatabase } from './services/database.js';
import { createStudioHub } from './services/studioHub.js';
import { gatewayForRoom, studioGateways, studioListenerUrl } from './services/studioGateways.js';
import { createStudioRoomEvents } from './services/studioRoomEvents.js';
import { logger } from './utils/logger.js';

// Migrations belong to the API deploy. This service only consumes existing
// grants and listens for committed changes, it never hosts the project API.
export async function buildStudioGateway({ fluid = false } = {}) {
  const endpoints = studioGateways();
  if (fluid && endpoints.length) throw new Error('A dedicated studio gateway is configured');
  const own = studioGateways(process.env.STUDIO_WS_SELF_URL ?? '');
  const self = own[0] ?? endpoints[0];
  if (own.length > 1 || (endpoints.length > 1 && !own.length) ||
      (endpoints.length && !endpoints.includes(self))) {
    throw new Error('Set STUDIO_WS_SELF_URL to this gateway in STUDIO_WS_URLS');
  }
  const trusted = process.env.STUDIO_WS_TRUST_PROXY?.split(',').map(value => value.trim()).filter(Boolean);
  const server = Fastify({ trustProxy: trusted?.length ? trusted : false, logger: false });
  await server.register(rateLimit, { max: 360, timeWindow: 60_000, global: false });
  await server.register(websocket, { options: { maxPayload: 16384, perMessageDeflate: false } });
  function acceptsRoom(id: string): boolean {
    return events.isReady() && (!endpoints.length || gatewayForRoom(id, endpoints) === self);
  }
  const hub = createStudioHub(server, acceptsRoom, fluid);
  const events = createStudioRoomEvents({
    connectionString: process.env.STUDIO_WS_DATABASE_URL?.trim() || (fluid
      ? studioListenerUrl(config.database.url, process.env.DATABASE_URL_UNPOOLED) : config.database.url),
    probe: fluid ? token => getDatabase().query("SELECT pg_notify('dawg_studio_rooms', $1)", [token]) : undefined,
    onRoom: hub.refresh,
    onView: hub.exchange,
    onResync: hub.resync,
    // Without the event feed, peers could miss a control revocation. Move
    // existing sockets to the authenticated HTTP path until LISTEN recovers.
    onDisconnect: hub.drain,
  });
  server.get('/health', async () => ({ status: 'ok' }));
  server.get('/ready', async (_request, reply) => {
    if (!events.isReady()) return reply.code(503).send({ status: 'reconnecting' });
    return { status: 'ready' };
  });
  server.addHook('onReady', async () => {
    // Fail before taking traffic if the service and API schemas disagree.
    const result = await getDatabase().query(
      "SELECT 1 FROM migrations WHERE version='018_studio_members'");
    if (!result.rowCount) throw new Error('Apply DAWG API migrations before starting the studio gateway');
    await events.start();
  });
  server.addHook('onClose', async () => { await events.close(); });
  return { server, drain: hub.drain };
}

async function main() {
  const { server, drain } = await buildStudioGateway();
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    drain();
    const deadline = setTimeout(() => { process.exit(1); }, 10000);
    deadline.unref();
    await server.close();
    await closeDatabase();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  await server.listen({
    host: process.env.STUDIO_WS_HOST || '127.0.0.1',
    port: Number(process.env.STUDIO_WS_PORT || (process.env.NODE_ENV === 'production' && process.env.PORT) || 3010),
  });
  logger.info('Studio WebSocket gateway listening');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    logger.error('Studio gateway startup failed. Check endpoints, database access and migrations.');
    process.exit(1);
  });
}
