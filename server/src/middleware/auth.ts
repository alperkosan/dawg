/**
 * Authentication & authorization
 *
 * - authenticate: a valid token is required (401)
 * - optionalAuth: fills request.user when a valid token is sent, never rejects
 * - requireAdmin: a valid token AND the admin role are required (401 / 403)
 */

import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createSigner, createVerifier } from 'fast-jwt';
import { z } from 'zod';
import { isAdmin } from '../services/auth.js';

const accessClaims = z.object({
  userId: z.string().min(1),
  email: z.string(),
  username: z.string(),
  type: z.literal('access'),
  iat: z.number(),
  exp: z.number(),
});

type JWTPayload = z.infer<typeof accessClaims>;
type AccessIdentity = Omit<JWTPayload, 'iat' | 'exp'>;

type Guard = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

declare module 'fastify' {
  interface FastifyRequest {
    user: JWTPayload;
  }
  interface FastifyInstance {
    jwt: {
      sign: (identity: AccessIdentity) => string;
      verify: (token: string) => JWTPayload;
    };
    authenticate: Guard;
    optionalAuth: Guard;
    requireAdmin: Guard;
  }
}

/** Id of the signed-in user, or null for a visitor (use behind optionalAuth). */
export function currentUserId(request: FastifyRequest): string | null {
  return (request.user as JWTPayload | null | undefined)?.userId ?? null;
}

export async function registerAuthMiddleware(
  server: FastifyInstance,
  { secret, expiresIn }: { secret: string; expiresIn: string }
) {
  // Keep the algorithm and lifetime of access tokens issued by the previous plugin.
  const sign = createSigner<AccessIdentity>({ key: secret, algorithm: 'HS256', expiresIn });
  const verify = createVerifier({ key: secret, algorithms: ['HS256'] });
  server.decorate('jwt', {
    sign,
    verify: (token: string) => accessClaims.parse(verify(token)),
  });
  server.decorateRequest('user', null);

  const readUser = async (request: FastifyRequest): Promise<JWTPayload | null> => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    try {
      return server.jwt.verify(header.substring(7));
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
