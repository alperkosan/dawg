import { createServer } from 'node:http';
import { buildStudioGateway } from '../server/src/studioGateway.js';

// Vercel hands upgrades to the exported HTTP server. Share a single Fastify
// hub and direct LISTEN connection for the lifetime of overlapping requests.
async function start() {
  const { server } = await buildStudioGateway({ fluid: true });
  try {
    await server.ready();
    return server;
  } catch (error) {
    await server.close().catch(() => {});
    throw error;
  }
}

let instance: ReturnType<typeof start> | undefined;
let active = 0;
function acquire() {
  active++;
  return instance ??= start();
}
function release() {
  if (--active) return;
  const idle = instance;
  instance = undefined;
  // A suspended instance may never run an idle timer.
  void idle?.then(server => server.close()).catch(() => {});
}

const http = createServer(async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/json');
  if (req.method !== 'GET' || !['/ready', '/api/studio-ws'].includes(req.url?.split('?')[0] ?? '')) {
    res.writeHead(426).end('{"status":"upgrade required"}');
    return;
  }
  try {
    const app = await acquire();
    const result = await app.inject({ method: 'GET', url: '/ready' });
    res.writeHead(result.statusCode).end(result.body);
  } catch {
    res.writeHead(503).end('{"status":"unavailable"}');
  } finally {
    release();
  }
});

http.on('upgrade', async (req, socket, head) => {
  if (req.method !== 'GET' || !['/ws/studio', '/api/studio-ws'].includes(req.url ?? '')) {
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    return;
  }
  const app = acquire();
  socket.once('close', release);
  socket.on('error', () => socket.destroy());
  try {
    const gateway = await app;
    if (socket.destroyed) return;
    req.url = '/ws/studio';
    gateway.server.emit('upgrade', req, socket, head);
  } catch {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
  }
});

export default http;
