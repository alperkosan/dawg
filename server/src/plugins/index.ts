/**
 * Register Fastify plugins
 */

import { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyMultipart from '@fastify/multipart';
import { config } from '../config/index.js';
import { registerAuthMiddleware } from '../middleware/auth.js';
import { MAX_UPLOAD_SIZE } from '../services/chunkedUpload.js';
import { registerErrorHandler } from './error-handler.js';

export async function registerPlugins(server: FastifyInstance) {
  // Error handler (register first)
  await registerErrorHandler(server);
  
  // CORS
  await server.register(cors, {
    origin: config.cors.origin,
    credentials: true,
  });
  
  // Cookie
  await server.register(cookie, {
    secret: config.cookie.secret,
    parseOptions: {},
  });
  
  // JWT
  await server.register(jwt, {
    secret: config.jwt.secret,
    sign: {
      expiresIn: config.jwt.expiresIn,
    },
  });
  
  // Rate Limiting
  await server.register(rateLimit, {
    max: config.rateLimit.max,
    timeWindow: config.rateLimit.timeWindow,
  });
  
  // WebSocket (for real-time collaboration)
  await server.register(websocket);
  
  // Multipart (for file uploads)
  // The form is not attached to request.body; routes read it with readUpload()
  await server.register(fastifyMultipart, {
    limits: { fileSize: MAX_UPLOAD_SIZE, files: 1 },
  });
  
  // Auth middleware
  await registerAuthMiddleware(server);
}

