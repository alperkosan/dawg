/**
 * Builds the Fastify app. Shared by the normal server (src/index.ts) and the
 * Vercel function (/api/index.ts), so both always have the same routes and guards.
 */

import crypto from 'crypto';
import Fastify, { FastifyInstance, FastifyServerOptions } from 'fastify';
import { config } from './config/index.js';
import { runMigrations } from './migrate.js';
import { registerPlugins } from './plugins/index.js';
import { registerRoutes } from './routes/index.js';
import { testConnection } from './services/database.js';

export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  // Validate API-only credentials before attempting migrations.
  if (!config.jwt.secret || !config.cookie.secret) throw new Error('API signing keys are missing');
  if (!(await testConnection())) throw new Error('Database connection failed');
  await runMigrations();

  const server = Fastify({
    requestIdLogLabel: 'reqId',
    genReqId: () => crypto.randomUUID(),
    bodyLimit: 10 * 1024 * 1024,
    ...options,
  });
  await registerPlugins(server);
  await registerRoutes(server);
  server.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));
  return server as unknown as FastifyInstance;
}
