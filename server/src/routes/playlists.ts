/**
 * Playlists: private lists of projects, visible only to their owner
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDatabase } from '../services/database.js';
import { getVisibleProject } from '../services/media.js';
import { NotFoundError } from '../utils/errors.js';

const Id = z.string().uuid('Invalid id');
const Name = z.object({ name: z.string().trim().min(1).max(120) });

async function requireOwnPlaylist(playlistId: string, userId: string) {
  const result = await getDatabase().query('SELECT 1 FROM playlists WHERE id = $1 AND user_id = $2', [playlistId, userId]);
  if (result.rows.length === 0) throw new NotFoundError('Playlist not found');
}

export async function playlistRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // ?projectId= also tells which lists already hold that project
  server.get('/', async (request) => {
    const { projectId } = z.object({ projectId: Id.optional() }).parse(request.query);
    const result = await getDatabase().query(
      `SELECT pl.id, pl.name, pl.created_at AS "createdAt",
              (SELECT COUNT(*)::int FROM playlist_projects x JOIN projects p ON p.id = x.project_id
               WHERE x.playlist_id = pl.id AND p.deleted_at IS NULL) AS "projectCount",
              EXISTS (SELECT 1 FROM playlist_projects x WHERE x.playlist_id = pl.id AND x.project_id = $2::uuid) AS "hasProject"
       FROM playlists pl WHERE pl.user_id = $1 ORDER BY pl.created_at DESC LIMIT 200`,
      [request.user.userId, projectId ?? null]
    );
    return { playlists: result.rows };
  });

  server.post('/', async (request, reply) => {
    const { name } = Name.parse(request.body);
    const result = await getDatabase().query(
      'INSERT INTO playlists (user_id, name) VALUES ($1, $2) RETURNING id, name, created_at AS "createdAt"',
      [request.user.userId, name]
    );
    return reply.code(201).send({ playlist: { ...result.rows[0], projectCount: 0, hasProject: false } });
  });

  server.patch('/:playlistId', async (request) => {
    const { playlistId } = z.object({ playlistId: Id }).parse(request.params);
    const { name } = Name.parse(request.body);
    await requireOwnPlaylist(playlistId, request.user.userId);
    await getDatabase().query('UPDATE playlists SET name = $2 WHERE id = $1', [playlistId, name]);
    return { playlist: { id: playlistId, name } };
  });

  server.delete('/:playlistId', async (request) => {
    const { playlistId } = z.object({ playlistId: Id }).parse(request.params);
    await requireOwnPlaylist(playlistId, request.user.userId);
    await getDatabase().query('DELETE FROM playlists WHERE id = $1', [playlistId]);
    return { success: true };
  });

  const ItemParams = z.object({ playlistId: Id, projectId: Id });

  server.put('/:playlistId/projects/:projectId', async (request) => {
    const { playlistId, projectId } = ItemParams.parse(request.params);
    await requireOwnPlaylist(playlistId, request.user.userId);
    await getVisibleProject(projectId, request.user.userId);
    await getDatabase().query(
      'INSERT INTO playlist_projects (playlist_id, project_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [playlistId, projectId]
    );
    return { success: true };
  });

  server.delete('/:playlistId/projects/:projectId', async (request) => {
    const { playlistId, projectId } = ItemParams.parse(request.params);
    await requireOwnPlaylist(playlistId, request.user.userId);
    await getDatabase().query('DELETE FROM playlist_projects WHERE playlist_id = $1 AND project_id = $2', [playlistId, projectId]);
    return { success: true };
  });
}
