/**
 * User routes
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUserId } from '../middleware/auth.js';
import { getDatabase } from '../services/database.js';
import { NotFoundError } from '../utils/errors.js';

const UpdateMeSchema = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  bio: z.string().trim().max(1000).nullable().optional(),
  avatarUrl: z.string().url().max(2000).nullable().optional(),
});

/** Public profile: no email, no settings. */
async function getProfile(userId: string, viewerId: string | null) {
  const result = await getDatabase().query(
    `SELECT u.id, u.username, COALESCE(u.display_name, u.username) AS "displayName", u.avatar_url AS "avatarUrl", u.bio,
            u.is_verified AS "isVerified", u.created_at AS "createdAt",
            EXISTS (SELECT 1 FROM user_follows f WHERE f.following_id = u.id AND f.follower_id = $2::uuid) AS "isFollowing",
            json_build_object(
              'projects', (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id AND p.is_public = true AND p.deleted_at IS NULL),
              'followers', (SELECT COUNT(*) FROM user_follows f WHERE f.following_id = u.id),
              'following', (SELECT COUNT(*) FROM user_follows f WHERE f.follower_id = u.id)
            ) AS stats
     FROM users u WHERE u.id = $1 AND u.is_active IS NOT FALSE`,
    [userId, viewerId]
  );
  if (!result.rows[0]) throw new NotFoundError('User not found');
  return result.rows[0];
}

export async function userRoutes(server: FastifyInstance) {
  server.get('/:id', { preHandler: [server.optionalAuth] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid('Invalid id') }).parse(request.params);
    return { user: await getProfile(id, currentUserId(request)) };
  });

  server.put('/me', { preHandler: [server.authenticate] }, async (request) => {
    const body = UpdateMeSchema.parse(request.body);
    const { userId } = request.user;
    // undefined = leave as it is, null = clear
    await getDatabase().query(
      `UPDATE users SET
         display_name = COALESCE($2, display_name),
         bio = CASE WHEN $3 THEN $4 ELSE bio END,
         avatar_url = CASE WHEN $5 THEN $6 ELSE avatar_url END,
         updated_at = NOW()
       WHERE id = $1`,
      [userId, body.displayName ?? null, body.bio !== undefined, body.bio ?? null, body.avatarUrl !== undefined, body.avatarUrl ?? null]
    );
    return { user: await getProfile(userId, userId) };
  });
}
