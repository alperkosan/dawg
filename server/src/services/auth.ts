/**
 * Authentication service
 */

import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { getDatabase } from './database.js';
import { logger } from '../utils/logger.js';
import { ConflictError } from '../utils/errors.js';
import type { User } from '../types/index.js';

const SALT_ROUNDS = 12;
export const SESSION_DAYS = 7;

/**
 * Hash password
 */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Verify password
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/**
 * Generate refresh token
 */
export function generateRefreshToken(): string {
  return crypto.randomUUID();
}

/**
 * Create user
 */
export async function createUser(data: {
  email: string;
  username: string;
  password: string;
  displayName?: string;
}): Promise<User> {
  const db = getDatabase();
  const passwordHash = await hashPassword(data.password);

  // Check if this is the first user (will be admin)
  const userCountResult = await db.query('SELECT COUNT(*) as count FROM users');
  const isFirstUser = parseInt(userCountResult.rows[0].count) === 0;

  // Two people asked for the same name at the same moment
  const taken = (error: { code?: string; constraint?: string }) => {
    if (error.code !== '23505') throw error;
    throw error.constraint?.includes('email')
      ? new ConflictError('Email already registered', 'EMAIL_TAKEN')
      : new ConflictError('Username already taken', 'USERNAME_TAKEN');
  };
  const result = await db.query<User>(
    `INSERT INTO users (email, username, password_hash, display_name)
     VALUES ($1, $2, $3, $4)
     RETURNING id, email, username, display_name, avatar_url, bio, is_verified, 
               is_active, created_at, updated_at, last_login, settings`,
    [data.email, data.username, passwordHash, data.displayName || data.username]
  ).catch(taken);

  const user = result.rows[0];

  // ✅ Make first user admin
  if (isFirstUser) {
    try {
      await db.query(
        `INSERT INTO user_roles (user_id, role_type, is_verified, verified_at)
         VALUES ($1, 'admin', true, NOW())
         ON CONFLICT (user_id, role_type) DO NOTHING`,
        [user.id]
      );
      logger.info(`✅ First user created and assigned admin role: ${user.username}`);
    } catch (error) {
      // If user_roles table doesn't exist yet (migration not run), log warning
      logger.warn('Could not assign admin role (user_roles table may not exist yet):', error);
    }
  }

  return user;
}

/**
 * Find user by email (with password hash for login). Capitals do not matter, as in every mailbox;
 * where two older accounts differ only by them, the exact one comes first.
 */
export async function findUserByEmail(email: string, includePassword: boolean = false): Promise<(User & { password_hash?: string }) | null> {
  const db = getDatabase();
  const passwordField = includePassword ? 'password_hash,' : '';
  const result = await db.query(
    `SELECT id, email, username, display_name, avatar_url, bio, is_verified,
            is_active, ${passwordField} created_at, updated_at, last_login, settings
     FROM users
     WHERE LOWER(email) = LOWER($1) ORDER BY (email = $1) DESC LIMIT 1`,
    [email]
  );

  return result.rows[0] || null;
}

/**
 * Find user by ID
 */
export async function findUserById(id: string): Promise<User | null> {
  const db = getDatabase();
  const result = await db.query<User>(
    `SELECT id, email, username, display_name, avatar_url, bio, is_verified,
            is_active, created_at, updated_at, last_login, settings
     FROM users
     WHERE id = $1`,
    [id]
  );

  return result.rows[0] || null;
}

/**
 * Create session (refresh token). Sweeps out those of the member that are over.
 */
export async function createSession(data: {
  userId: string;
  refreshToken: string;
  deviceInfo?: Record<string, any>;
  ipAddress?: string;
}): Promise<void> {
  const db = getDatabase();
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND expires_at < NOW()', [data.userId]);
  await db.query(
    `INSERT INTO sessions (user_id, refresh_token, device_info, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + make_interval(days => $5))`,
    [data.userId, data.refreshToken, data.deviceInfo || {}, data.ipAddress, SESSION_DAYS]
  );
}

/**
 * Find session by refresh token
 */
export async function findSessionByToken(refreshToken: string): Promise<{
  id: string;
  userId: string;
  expiresAt: Date;
} | null> {
  const db = getDatabase();
  const result = await db.query(
    `SELECT id, user_id, expires_at
     FROM sessions
     WHERE refresh_token = $1 AND expires_at > NOW()`,
    [refreshToken]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return {
    id: result.rows[0].id,
    userId: result.rows[0].user_id,
    expiresAt: result.rows[0].expires_at,
  };
}

/**
 * The cookie of a renewed session stays good for a moment: the answer that carried the new one may
 * have been lost with a page that was closed, and another tab may have asked at the same time.
 */
export async function retireSession(sessionId: string): Promise<void> {
  await getDatabase().query(
    `UPDATE sessions SET last_used_at = NOW(), expires_at = LEAST(expires_at, NOW() + INTERVAL '30 seconds') WHERE id = $1`,
    [sessionId]
  );
}

/** Signs out: this session and the ones it has just replaced. */
export async function endSession(refreshToken: string): Promise<void> {
  await getDatabase().query(
    `DELETE FROM sessions s USING sessions mine
     WHERE mine.refresh_token = $1 AND s.user_id = mine.user_id
       AND (s.id = mine.id OR s.expires_at < NOW() + INTERVAL '1 minute')`,
    [refreshToken]
  );
}

/**
 * Update user last login
 */
export async function updateUserLastLogin(userId: string): Promise<void> {
  const db = getDatabase();
  await db.query(
    `UPDATE users SET last_login = NOW() WHERE id = $1`,
    [userId]
  );
}

/**
 * Check if email exists
 */
export async function emailExists(email: string): Promise<boolean> {
  const db = getDatabase();
  const result = await db.query(
    `SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)`,
    [email]
  );
  return result.rows.length > 0;
}

/**
 * Check if username exists
 */
export async function usernameExists(username: string): Promise<boolean> {
  const db = getDatabase();
  const result = await db.query(
    `SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)`,
    [username]
  );
  return result.rows.length > 0;
}


/**
 * Does the user hold the admin role? Read on every admin request, so taking
 * the role away works at once and does not wait for the token to expire.
 */
export async function isAdmin(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const result = await getDatabase().query(
    `SELECT 1 FROM user_roles r
     JOIN users u ON u.id = r.user_id
     WHERE r.user_id = $1 AND r.role_type = 'admin' AND u.is_active IS NOT FALSE`,
    [userId]
  );
  return result.rows.length > 0;
}
