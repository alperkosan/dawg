/**
 * DAWG Backend Server
 */

import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { config } from './config/index.js';
import { logger } from './utils/logger.js';

let server: FastifyInstance | undefined;

async function shutdown() {
  logger.info('Shutting down gracefully...');
  await server?.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
  server = await buildApp({ logger });
  await server.listen({ port: config.port, host: config.host });
} catch (error) {
  logger.error(error);
  process.exit(1);
}
