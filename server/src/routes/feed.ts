/**
 * Feed routes for the media panel
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUserId } from '../middleware/auth.js';
import { getFeed, getTrending } from '../services/media.js';

const FeedQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['recent', 'popular', 'trending']).default('recent'),
  filter: z.enum(['all', 'following']).default('all'),
  search: z.string().trim().max(100).optional(),
});

const Period = z.enum(['24h', '7d', '30d', 'all']);
const TrendingQuerySchema = z.object({
  period: Period.optional(),
  timeframe: Period.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export async function feedRoutes(server: FastifyInstance) {
  server.get('/', { preHandler: [server.optionalAuth] }, async (request) => {
    const { page, limit, sort, filter, search } = FeedQuerySchema.parse(request.query);
    const offset = (page - 1) * limit;
    const { projects, total } = await getFeed({
      viewerId: currentUserId(request),
      sort,
      search,
      followingOnly: filter === 'following',
      limit,
      offset,
    });
    return { projects, pagination: { page, limit, total, hasMore: offset + projects.length < total } };
  });

  server.get('/trending', { preHandler: [server.optionalAuth] }, async (request) => {
    const query = TrendingQuerySchema.parse(request.query);
    const period = query.period || query.timeframe || '24h';
    const { projects } = await getTrending(currentUserId(request), period, query.limit);
    return { projects, period };
  });
}
