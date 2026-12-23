/**
 * Notification routes for the media panel
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDatabase } from '../services/database.js';
import {
  deleteNotification,
  getNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../services/notifications.js';
import { NotFoundError } from '../utils/errors.js';
import { queryBoolean } from '../utils/http.js';

const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: queryBoolean.optional(),
  type: z.string().max(50).optional(),
});

const SettingsSchema = z.object({
  emailOnLike: z.boolean().optional(),
  emailOnComment: z.boolean().optional(),
  emailOnFollow: z.boolean().optional(),
  emailOnRemix: z.boolean().optional(),
  pushEnabled: z.boolean().optional(),
});

const DEFAULT_SETTINGS = {
  emailOnLike: true,
  emailOnComment: true,
  emailOnFollow: true,
  emailOnRemix: true,
  pushEnabled: true,
};

const Params = z.object({ notificationId: z.string().uuid('Invalid id') });

export async function notificationRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  server.get('/', async (request) => {
    const query = ListQuery.parse(request.query);
    const result = await getNotifications(getDatabase(), request.user.userId, query);
    return {
      notifications: result.notifications,
      unreadCount: result.unreadCount,
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        hasMore: (query.page - 1) * query.limit + result.notifications.length < result.total,
      },
    };
  });

  server.put('/read-all', async (request) => {
    const count = await markAllNotificationsAsRead(getDatabase(), request.user.userId);
    return { success: true, count };
  });

  server.put('/:notificationId/read', async (request) => {
    const { notificationId } = Params.parse(request.params);
    if (!(await markNotificationAsRead(getDatabase(), notificationId, request.user.userId))) {
      throw new NotFoundError('Notification not found');
    }
    return { success: true };
  });

  server.delete('/:notificationId', async (request) => {
    const { notificationId } = Params.parse(request.params);
    if (!(await deleteNotification(getDatabase(), notificationId, request.user.userId))) {
      throw new NotFoundError('Notification not found');
    }
    return { success: true };
  });

  // Preferences live in users.settings.notifications
  server.get('/settings', async (request) => {
    const result = await getDatabase().query("SELECT settings->'notifications' AS saved FROM users WHERE id = $1", [
      request.user.userId,
    ]);
    return { ...DEFAULT_SETTINGS, ...(result.rows[0]?.saved || {}) };
  });

  server.put('/settings', async (request) => {
    const changes = SettingsSchema.parse(request.body);
    const result = await getDatabase().query(
      `UPDATE users SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{notifications}',
         COALESCE(settings->'notifications', '{}'::jsonb) || $2::jsonb), updated_at = NOW()
       WHERE id = $1 RETURNING settings->'notifications' AS saved`,
      [request.user.userId, JSON.stringify(changes)]
    );
    return { success: true, settings: { ...DEFAULT_SETTINGS, ...(result.rows[0]?.saved || {}) } };
  });
}
