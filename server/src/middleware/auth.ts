/**
 * Authentication & authorization
 *
 * - authenticate: a valid token is required (401)
 * - optionalAuth: fills request.user when a valid token is sent, never rejects
 * - requireAdmin: a valid token AND the admin role are required (401 / 403)
 */

import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import '@fastify/jwt';
import { isAdmin } from '../services/auth.js';

export interface JWTPayload {
  userId: string;
  email: string;
  username: string;
  type?: string;
  iat?: number;
  exp?: number;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: Omit<JWTPayload, 'iat' | 'exp'>;
    user: JWTPayload;
  }
}

type Guard = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: Guard;
    optionalAuth: Guard;
    requireAdmin: Guard;
  }
}

/** Id of the signed-in user, or null for a visitor (use behind optionalAuth). */
export function currentUserId(request: FastifyRequest): string | null {
  return (request.user as JWTPayload | null | undefined)?.userId ?? null;
}

export async function registerAuthMiddleware(server: FastifyInstance) {
  const readUser = async (request: FastifyRequest): Promise<JWTPayload | null> => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    try {
      const payload = server.jwt.verify<JWTPayload>(header.substring(7));
      return payload?.userId ? payload : null;
    } catch {
      return null;
    }
  };

  const unauthorized = (reply: FastifyReply) =>
    reply.code(401).send({ error: { message: 'Unauthorized', code: 'UNAUTHORIZED' } });

  server.decorate('optionalAuth', async (request: FastifyRequest) => {
    const user = await readUser(request);
    if (user) request.user = user;
  });

  server.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await readUser(request);
    if (!user) return unauthorized(reply);
    request.user = user;
  });

  server.decorate('requireAdmin', async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await readUser(request);
    if (!user) return unauthorized(reply);
    if (!(await isAdmin(user.userId))) {
      return reply.code(403).send({ error: { message: 'Admin access required', code: 'FORBIDDEN' } });
    }
    request.user = user;
  });
}
