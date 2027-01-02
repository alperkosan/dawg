/**
 * Authentication routes. What went wrong is told by a code; the screens say it in the user's language.
 */

import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config/index.js';
import type { User } from '../types/index.js';
import {
  createSession,
  createUser,
  emailExists,
  endSession,
  findSessionByToken,
  findUserByEmail,
  findUserById,
  generateRefreshToken,
  isAdmin,
  retireSession,
  SESSION_DAYS,
  updateUserLastLogin,
  usernameExists,
  verifyPassword,
} from '../services/auth.js';
import { ConflictError, UnauthorizedError } from '../utils/errors.js';

// The screens check the same rules before sending: client/src/components/auth/useAuthForm.js
const RegisterSchema = z.object({
  email: z.string().trim().max(255).email('Invalid email format'),
  username: z.string()
    .min(3, 'Username must be at least 3 characters')
    .max(30, 'Username must be at most 30 characters')
    .regex(/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores'),
  password: z.string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters')
    .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, 'Password must contain at least one uppercase letter, one lowercase letter, and one number'),
  displayName: z.string().trim().max(100).optional(),
});

const LoginSchema = z.object({
  email: z.string().trim().max(255).email('Invalid email format'),
  password: z.string().min(1, 'Password is required').max(1000),
});

const isActive = (user: User) => Boolean(user.is_active || user.isActive);

const memberJson = async (user: User) => ({
  id: user.id,
  email: user.email,
  username: user.username,
  displayName: user.display_name || user.displayName,
  avatarUrl: user.avatar_url || user.avatarUrl,
  isVerified: user.is_verified || user.isVerified || false,
  isAdmin: await isAdmin(user.id),
  createdAt: user.created_at || user.createdAt,
});

export async function authRoutes(server: FastifyInstance) {
  function issueAccessToken({ id, email, username }: Pick<User, 'id' | 'email' | 'username'>) {
    const accessToken = server.jwt.sign({ userId: id, email, username, type: 'access' });
    // Both JWT timestamps are in seconds, including the signer's rounding.
    const { exp, iat } = server.jwt.verify(accessToken);
    return { accessToken, expiresIn: exp - iat };
  }

  async function startSession(user: User, request: FastifyRequest, reply: FastifyReply) {
    const token = issueAccessToken(user);
    const refreshToken = generateRefreshToken();
    await createSession({
      userId: user.id,
      refreshToken,
      deviceInfo: { userAgent: request.headers['user-agent'] },
      ipAddress: request.ip,
    });
    reply.setCookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: config.env === 'production',
      sameSite: 'strict',
      maxAge: SESSION_DAYS * 24 * 60 * 60,
      path: '/api/auth',
    });
    return token;
  }

  server.post('/register', async (request, reply) => {
    const body = RegisterSchema.parse(request.body);
    if (await emailExists(body.email)) throw new ConflictError('Email already registered', 'EMAIL_TAKEN');
    if (await usernameExists(body.username)) throw new ConflictError('Username already taken', 'USERNAME_TAKEN');
    const user = await createUser(body);
    return { user: await memberJson(user), ...(await startSession(user, request, reply)) };
  });

  server.post('/login', async (request, reply) => {
    const body = LoginSchema.parse(request.body);
    const user = await findUserByEmail(body.email, true);
    if (!user?.password_hash || !(await verifyPassword(body.password, user.password_hash))) {
      throw new UnauthorizedError('Invalid email or password', 'WRONG_CREDENTIALS');
    }
    if (!isActive(user)) throw new UnauthorizedError('Account is deactivated', 'ACCOUNT_INACTIVE');
    await updateUserLastLogin(user.id);
    return { user: await memberJson(user), ...(await startSession(user, request, reply)) };
  });

  // A new access token for the cookie, which is exchanged for a new one at the same time
  server.post('/refresh', async (request, reply) => {
    const { refreshToken } = request.cookies;
    const session = refreshToken ? await findSessionByToken(refreshToken) : null;
    if (!session) throw new UnauthorizedError('Invalid or expired refresh token', 'SESSION_OVER');
    const user = await findUserById(session.userId);
    if (!user || !isActive(user)) throw new UnauthorizedError('User not found or inactive', 'SESSION_OVER');

    const token = await startSession(user, request, reply);
    await retireSession(session.id);
    // Whose token it is: another member may have signed in in this browser meanwhile
    return { ...token, userId: user.id };
  });

  // Needs no access token: one that has run out would leave the session open
  server.post('/logout', async (request, reply) => {
    const { refreshToken } = request.cookies;
    if (refreshToken) await endSession(refreshToken);
    reply.clearCookie('refreshToken', { path: '/api/auth' });
    return { success: true };
  });

  server.get('/me', { preHandler: [server.authenticate] }, async (request) => {
    const user = await findUserById(request.user.userId);
    if (!user || !isActive(user)) throw new UnauthorizedError('User not found or inactive', 'SESSION_OVER');
    return {
      user: {
        ...(await memberJson(user)),
        bio: user.bio,
        updatedAt: user.updated_at || user.updatedAt,
        lastLogin: user.last_login || user.lastLogin,
        settings: user.settings,
      },
    };
  });
}
