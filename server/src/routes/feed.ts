/**
 * Feed routes for media panel
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { getDatabase } from '../services/database.js';
import { logger } from '../utils/logger.js';
import { JWTPayload } from '../middleware/auth.js';

const FeedQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['recent', 'popular', 'trending']).default('recent'),
  filter: z.enum(['all', 'following', 'genre']).default('all'),
  genre: z.string().optional(),
});

const TrendingQuerySchema = z.object({
  period: z.enum(['24h', '7d', '30d', 'all']).optional(),
  timeframe: z.enum(['24h', '7d', '30d', 'all']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

async function resolveOptionalUserId(server: FastifyInstance, request: FastifyRequest): Promise<string | undefined> {
  if (request.user?.userId) return request.user.userId;
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.substring(7);
      const decoded = await server.jwt.verify<JWTPayload>(token);
      if (typeof decoded === 'object' && decoded !== null && 'userId' in decoded) {
        return (decoded as JWTPayload).userId;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function mapFeedRow(row: any) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    thumbnailUrl: row.thumbnail_url,
    bpm: row.bpm,
    keySignature: row.key_signature,
    timeSignature: row.time_signature,
    isPublic: row.is_public,
    isUnlisted: row.is_unlisted,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updated_at: row.updated_at,
    previewAudioUrl: row.preview_audio_url,
    preview_audio_url: row.preview_audio_url,
    previewAudioDuration: row.preview_audio_duration,
    preview_audio_duration: row.preview_audio_duration,
    previewAudioStatus: row.preview_audio_status,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name || row.username,
      avatarUrl: row.avatar_url,
      isFollowing: Boolean(row.is_following),
    },
    stats: {
      likes: parseInt(row.like_count || '0', 10),
      comments: parseInt(row.comment_count || '0', 10),
      remixes: parseInt(row.remix_count || '0', 10),
      views: Math.max(parseInt(row.view_count || '0', 10), parseInt(row.play_count || '0', 10)),
    },
    isLiked: Boolean(row.is_liked),
    ...(row.trending_score !== undefined ? { trendingScore: parseFloat(row.trending_score || '0') } : {}),
  };
}

export async function feedRoutes(server: FastifyInstance) {
  // GET /api/feed - Get feed projects
  server.get('/', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const query = FeedQuerySchema.parse(request.query);
      const db = getDatabase();
      const userId = await resolveOptionalUserId(server, request);

      const conditions: string[] = ['p.is_public = true', 'p.deleted_at IS NULL'];
      const params: any[] = [];
      let paramIndex = 1;

      // Filter by following
      if (query.filter === 'following') {
        if (!userId) {
          return reply.send({
            projects: [],
            pagination: { page: query.page, limit: query.limit, total: 0, hasMore: false },
          });
        }
        conditions.push(`p.user_id IN (SELECT following_id FROM user_follows WHERE follower_id = $${paramIndex})`);
        params.push(userId);
        paramIndex++;
      }

      let isLikedQuery = 'false';
      let isFollowingQuery = 'false';
      if (userId) {
        const userParam = `$${paramIndex}`;
        params.push(userId);
        paramIndex++;
        isLikedQuery = `EXISTS(SELECT 1 FROM project_likes pl2 WHERE pl2.project_id = p.id AND pl2.user_id = ${userParam})`;
        isFollowingQuery = `EXISTS(SELECT 1 FROM user_follows uf2 WHERE uf2.follower_id = ${userParam} AND uf2.following_id = u.id)`;
      }

      const whereClause = `WHERE ${conditions.join(' AND ')}`;
      const trendingExpr = `(
        COUNT(DISTINCT CASE WHEN pl.created_at > NOW() - INTERVAL '24 hours' THEN pl.id END) * 2 +
        COUNT(DISTINCT CASE WHEN pc.created_at > NOW() - INTERVAL '24 hours' THEN pc.id END) * 3 +
        COUNT(DISTINCT CASE WHEN pv.created_at > NOW() - INTERVAL '24 hours' THEN pv.id END) * 0.5
      )`;

      let orderClause = 'ORDER BY p.created_at DESC';
      if (query.sort === 'popular') {
        orderClause = 'ORDER BY like_count DESC, view_count DESC, p.play_count DESC, p.created_at DESC';
      } else if (query.sort === 'trending') {
        orderClause = 'ORDER BY trending_score DESC, like_count DESC, p.created_at DESC';
      }

      const offset = (query.page - 1) * query.limit;
      const limitParam = `$${paramIndex}`;
      const offsetParam = `$${paramIndex + 1}`;
      params.push(query.limit, offset);

      const projectsQuery = `
        SELECT
          p.id,
          p.title,
          p.description,
          p.thumbnail_url,
          p.bpm,
          p.key_signature,
          p.time_signature,
          p.is_public,
          p.is_unlisted,
          p.play_count,
          p.created_at,
          p.updated_at,
          p.preview_audio_url,
          p.preview_audio_duration,
          p.preview_audio_status,
          u.id as user_id,
          u.username,
          u.display_name,
          u.avatar_url,
          COUNT(DISTINCT pl.id) as like_count,
          COUNT(DISTINCT pc.id) as comment_count,
          COUNT(DISTINCT pr.id) as remix_count,
          COUNT(DISTINCT pv.id) as view_count,
          ${isLikedQuery} as is_liked,
          ${isFollowingQuery} as is_following,
          ${trendingExpr} as trending_score
        FROM projects p
        INNER JOIN users u ON p.user_id = u.id
        LEFT JOIN project_likes pl ON pl.project_id = p.id
        LEFT JOIN project_comments pc ON pc.project_id = p.id AND pc.is_deleted = false
        LEFT JOIN project_remixes pr ON pr.original_project_id = p.id
        LEFT JOIN project_views pv ON pv.project_id = p.id
        ${whereClause}
        GROUP BY p.id, u.id, u.username, u.display_name, u.avatar_url
        ${orderClause}
        LIMIT ${limitParam} OFFSET ${offsetParam}
      `;

      const result = await db.query(projectsQuery, params);

      const countParams: any[] = [];
      const countConditions = ['p.is_public = true', 'p.deleted_at IS NULL'];
      if (query.filter === 'following' && userId) {
        countConditions.push('p.user_id IN (SELECT following_id FROM user_follows WHERE follower_id = $1)');
        countParams.push(userId);
      }

      const countResult = await db.query(
        `SELECT COUNT(DISTINCT p.id) as total FROM projects p WHERE ${countConditions.join(' AND ')}`,
        countParams
      );
      const total = parseInt(countResult.rows[0]?.total || '0', 10);

      const projects = result.rows.map(mapFeedRow);

      return reply.send({
        projects,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          hasMore: offset + projects.length < total,
        },
      });
    } catch (error) {
      logger.error('Error fetching feed:', error);
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: 'Invalid query parameters', details: error.errors });
      }
      return reply.code(500).send({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  });

  // GET /api/feed/trending - Get trending projects
  server.get('/trending', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const query = TrendingQuerySchema.parse(request.query);
      const period = query.period || query.timeframe || '24h';
      const db = getDatabase();
      const userId = await resolveOptionalUserId(server, request);

      const intervalFilter =
        period === 'all'
          ? ''
          : `WHERE_WINDOW_${period === '24h' ? '24 hours' : period === '7d' ? '168 hours' : '720 hours'}`;

      const windowSql = (col: string) =>
        period === 'all'
          ? 'true'
          : `${col} > NOW() - INTERVAL '${period === '24h' ? '24 hours' : period === '7d' ? '168 hours' : '720 hours'}'`;

      void intervalFilter;

      const params: any[] = [];
      let isLikedQuery = 'false';
      let isFollowingQuery = 'false';
      if (userId) {
        params.push(userId);
        isLikedQuery = 'EXISTS(SELECT 1 FROM project_likes pl2 WHERE pl2.project_id = p.id AND pl2.user_id = $1)';
        isFollowingQuery = 'EXISTS(SELECT 1 FROM user_follows uf2 WHERE uf2.follower_id = $1 AND uf2.following_id = u.id)';
      }
      params.push(query.limit);
      const limitParam = `$${params.length}`;

      const result = await db.query(
        `SELECT
          p.id,
          p.title,
          p.description,
          p.thumbnail_url,
          p.bpm,
          p.key_signature,
          p.time_signature,
          p.is_public,
          p.is_unlisted,
          p.play_count,
          p.created_at,
          p.updated_at,
          p.preview_audio_url,
          p.preview_audio_duration,
          p.preview_audio_status,
          u.id as user_id,
          u.username,
          u.display_name,
          u.avatar_url,
          COUNT(DISTINCT pl.id) as like_count,
          COUNT(DISTINCT pc.id) as comment_count,
          COUNT(DISTINCT pr.id) as remix_count,
          COUNT(DISTINCT pv.id) as view_count,
          ${isLikedQuery} as is_liked,
          ${isFollowingQuery} as is_following,
          (
            COUNT(DISTINCT CASE WHEN ${windowSql('pl.created_at')} THEN pl.id END) * 2 +
            COUNT(DISTINCT CASE WHEN ${windowSql('pc.created_at')} THEN pc.id END) * 3 +
            COUNT(DISTINCT CASE WHEN ${windowSql('pr.created_at')} THEN pr.id END) * 4 +
            COUNT(DISTINCT CASE WHEN ${windowSql('pv.created_at')} THEN pv.id END) * 0.5
          ) as trending_score
        FROM projects p
        INNER JOIN users u ON p.user_id = u.id
        LEFT JOIN project_likes pl ON pl.project_id = p.id
        LEFT JOIN project_comments pc ON pc.project_id = p.id AND pc.is_deleted = false
        LEFT JOIN project_remixes pr ON pr.original_project_id = p.id
        LEFT JOIN project_views pv ON pv.project_id = p.id
        WHERE p.is_public = true AND p.deleted_at IS NULL
        GROUP BY p.id, u.id, u.username, u.display_name, u.avatar_url
        ORDER BY trending_score DESC, like_count DESC, p.created_at DESC
        LIMIT ${limitParam}`,
        params
      );

      return reply.send({
        projects: result.rows.map(mapFeedRow),
        period,
      });
    } catch (error) {
      logger.error('Error fetching trending projects:', error);
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: 'Invalid query parameters', details: error.errors });
      }
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });
}
