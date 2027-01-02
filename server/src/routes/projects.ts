/**
 * Project routes
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  canAccessProject,
  canDeleteProject,
  canEditProject,
  createProject,
  deleteProject,
  duplicateProject,
  findProjectById,
  listProjects,
  projectExists,
  purgeProjects,
  restoreProjects,
  trashProjects,
  updateProject,
} from '../services/projects.js';
import type { Project } from '../types/index.js';
import { findUserById, isAdmin } from '../services/auth.js';
import { assembleChunks, MAX_PREVIEW_SIZE, MAX_PROJECT_SIZE, saveChunk } from '../services/chunkedUpload.js';
import { savePiece, takePieces } from '../services/projectPieces.js';
import { storageService } from '../services/storage.js';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { acceptChunks, queryBoolean, readUpload, sendAudio } from '../utils/http.js';
import { currentUserId } from '../middleware/auth.js';

const ProjectParams = z.object({ id: z.string().uuid('Invalid id') });

const CreateProjectSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(5000).optional(),
  thumbnailUrl: z.string().url().optional(),
  bpm: z.number().min(0.1).max(999).optional(), // Decimals too, over the whole range of the tempo box
  keySignature: z.string().max(10).optional(), // the width of both columns
  timeSignature: z.string().max(10).optional(),
  projectData: z.record(z.any()),
  isPublic: z.boolean().optional(),
  isUnlisted: z.boolean().optional(),
});

const UpdateProjectSchema = CreateProjectSchema.partial().extend({
  // null empties them
  description: z.string().max(5000).nullish(),
  keySignature: z.string().max(10).nullish(),
  expectedVersion: z.number().int().nonnegative().optional(),
  // ✅ FIX: Add preview audio fields for client-side upload
  previewAudioUrl: z.string().url().or(z.string().startsWith('/api/')).optional(),
  previewAudioDuration: z.number().int().nonnegative().optional(),
  previewAudioRenderedAt: z.union([
    z.string(), // ISO string - will be converted to Date in updateProject
    z.date(),
  ]).optional(),
  previewAudioStatus: z.enum(['pending', 'rendering', 'ready', 'failed']).optional(),
});

/** A project that was too large for one request: its pieces came before, see `data/:uploadId/chunks`. */
const DataUploadSchema = z.object({
  dataUpload: z.object({ id: z.string().uuid(), size: z.number().int().positive().max(MAX_PROJECT_SIZE) }),
});

async function withUploadedData(body: unknown, userId: string): Promise<{ body: unknown; large: boolean }> {
  if (!body || typeof body !== 'object' || !('dataUpload' in body)) return { body, large: false };
  const { dataUpload: { id, size } } = DataUploadSchema.parse(body);
  const { dataUpload: _sent, ...rest } = body as Record<string, unknown>;
  const text = (await takePieces(userId, id, size)).toString('utf8');
  try {
    return { body: { ...rest, projectData: JSON.parse(text) }, large: true };
  } catch {
    throw new BadRequestError('Invalid project data');
  }
}

const ProjectIds = z.object({
  ids: z.array(z.string().uuid('Invalid id')).min(1).max(1000).transform((ids) => [...new Set(ids)]),
});

const ListProjectsSchema = z.object({
  userId: z.string().uuid().optional(),
  deleted: queryBoolean.optional(), // the trash of the member who asks
  public: queryBoolean.optional(),
  search: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(1000).default(20),
  sortBy: z.enum(['created_at', 'updated_at', 'play_count', 'like_count']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});

const PreviewSchema = z.object({
  size: z.coerce.number().int().positive().max(MAX_PREVIEW_SIZE),
  duration: z.coerce.number().positive().max(24 * 3600),
});

// Apart from the general limit: a large project that saves itself would soon use that up
const pieces = { rateLimit: { max: 1000, timeWindow: 60_000 } };

const previewKey = (projectId: string) => `project-previews/${projectId}/${projectId}-preview.wav`;

/** Points the project at its freshly stored preview. ?v= gets past cached older ones. */
async function publishPreview(projectId: string, duration: number) {
  const previewAudioUrl = `${storageService.getCDNUrl(previewKey(projectId))}?v=${Date.now()}`;
  await updateProject(projectId, {
    previewAudioUrl,
    previewAudioDuration: Math.round(duration),
    previewAudioRenderedAt: new Date(),
    previewAudioStatus: 'ready',
  });
  return { previewAudioUrl, duration: Math.round(duration) };
}

async function requireOwnProject(projectId: string, userId: string) {
  const project = await findProjectById(projectId);
  if (!project) throw new NotFoundError('Project not found');
  if (project.user_id !== userId) throw new ForbiddenError('You do not own this project');
}

/** A project as the clients read it, without its contents. */
const projectJson = (project: Project) => ({
  id: project.id,
  userId: project.user_id,
  collaborators: project.collaborators,
  title: project.title,
  description: project.description,
  thumbnailUrl: project.thumbnail_url,
  bpm: project.bpm,
  keySignature: project.key_signature,
  timeSignature: project.time_signature,
  version: project.version,
  isPublic: project.is_public,
  isUnlisted: project.is_unlisted,
  playCount: project.play_count,
  likeCount: project.like_count,
  remixCount: project.remix_count,
  createdAt: project.created_at,
  updatedAt: project.updated_at,
  publishedAt: project.published_at,
  deletedAt: project.deleted_at,
  previewAudioUrl: project.preview_audio_url,
  previewAudioDuration: project.preview_audio_duration,
  previewAudioRenderedAt: project.preview_audio_rendered_at,
  previewAudioStatus: project.preview_audio_status,
});

export async function projectRoutes(server: FastifyInstance) {
  acceptChunks(server);

  // List projects. Visitors and members see public projects plus their own;
  // an admin sees everything.
  server.get('/', { preHandler: [server.optionalAuth] }, async (request: FastifyRequest) => {
    const query = ListProjectsSchema.parse(request.query);
    const viewerId = currentUserId(request);
    if (query.deleted && !viewerId) throw new UnauthorizedError();
    const own = Boolean(viewerId) && (query.deleted || query.userId === viewerId);

    const { projects, total } = await listProjects({
      userId: own ? viewerId! : query.userId,
      isPublic: query.public,
      visibleTo: !own && (await isAdmin(viewerId)) ? undefined : viewerId,
      deleted: query.deleted,
      search: query.search,
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    return {
      projects: projects.map((project: any) => ({
        ...projectJson(project),
        authorUsername: project.author_username || null,
        authorDisplayName: project.author_display_name || project.author_username || null,
        ...(own && { dataBytes: project.data_bytes ?? null }),
      })),
      ...(own && { maxDataBytes: MAX_PROJECT_SIZE }),
      pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) },
    };
  });

  // Many projects of the member at once, in one request. What could be done is done; the answer names the rest.
  const inBulk = (path: string, work: typeof trashProjects) =>
    server.post(path, { preHandler: [server.authenticate] }, async (request: FastifyRequest) =>
      work(request.user.userId, ProjectIds.parse(request.body).ids));
  inBulk('/trash', trashProjects);
  inBulk('/restore', restoreProjects);
  inBulk('/purge', async (userId, ids) => {
    const result = await purgeProjects(userId, ids);
    for (let i = 0; i < result.done.length; i += 10) {
      await Promise.all(result.done.slice(i, i + 10).map((id) => storageService.deleteFile(previewKey(id)))); // never throws
    }
    return result;
  });

  // Create project
  server.post('/', { preHandler: [server.authenticate] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { userId } = request.user;
    const { body: sent, large } = await withUploadedData(request.body, userId);
    const project = await createProject({ userId, ...CreateProjectSchema.parse(sent) });
    reply.code(201);
    return { project: { ...projectJson(project), dataBytes: project.data_bytes, ...(!large && { projectData: project.project_data }) } };
  });

  // Get project by ID (optional auth - public projects can be accessed without login)
  server.get('/:id', { preHandler: [server.optionalAuth] }, async (request: FastifyRequest) => {
    const { id } = ProjectParams.parse(request.params);
    const userId = currentUserId(request);

    if (!(await canAccessProject(userId, id))) {
      if (await projectExists(id)) throw new ForbiddenError('Access denied');
      throw new NotFoundError('Project not found');
    }
    const project = await findProjectById(id);
    if (!project) throw new NotFoundError('Project not found');
    const author = await findUserById(project.user_id);

    return {
      project: {
        ...projectJson(project),
        projectData: project.project_data,
        ...(project.user_id === userId && { shareToken: project.share_token }),
        author: { id: project.user_id, displayName: author?.display_name || author?.username || null },
        canEdit: userId !== null && (await canEditProject(userId, id)),
      },
    };
  });

  // Update project. The answer never repeats the contents: renaming a project would send megabytes back.
  server.put('/:id', { preHandler: [server.authenticate] }, async (request: FastifyRequest) => {
    const { userId } = request.user;
    const { id } = ProjectParams.parse(request.params);
    if (!(await canEditProject(userId, id))) {
      if (await canAccessProject(userId, id) || await projectExists(id)) {
        throw new ForbiddenError('You do not have permission to edit this project');
      }
      throw new NotFoundError('Project not found');
    }

    const { body: sent } = await withUploadedData(request.body, userId);
    const { previewAudioRenderedAt, ...changes } = UpdateProjectSchema.parse(sent);
    const project = await updateProject(id, {
      ...changes,
      ...(previewAudioRenderedAt && { previewAudioRenderedAt: new Date(previewAudioRenderedAt) }),
    });
    return { project: { ...projectJson(project), dataBytes: project.data_bytes } };
  });

  // One project to the trash
  server.delete('/:id', { preHandler: [server.authenticate] }, async (request: FastifyRequest) => {
    const { id } = ProjectParams.parse(request.params);
    if (!(await canDeleteProject(request.user.userId, id))) {
      if (await projectExists(id)) throw new ForbiddenError('You do not have permission to delete this project');
      throw new NotFoundError('Project not found');
    }
    await deleteProject(id);
    return { success: true };
  });

  // Render project preview
  server.post('/:id/render-preview', {
    preHandler: [server.authenticate],
  }, async (request: FastifyRequest) => { // Removed unused reply
    try {
      if (!request.user) {
        throw new ForbiddenError('Authentication required');
      }

      const { id } = ProjectParams.parse(request.params);

      // Check if user can edit
      const canEdit = await canEditProject(request.user.userId, id);
      if (!canEdit) {
        throw new ForbiddenError('You do not have permission to render this project');
      }

      // Trigger render (async, don't wait)
      const { getAudioRenderService } = await import('../services/audioRender.js');
      const renderService = getAudioRenderService();

      // Initialize if needed
      await renderService.initialize();

      // Start render in background
      renderService.renderProjectPreview(id).catch((error) => {
        logger.error(`Failed to render preview for project ${id}:`, error);
      });

      return {
        message: 'Render started',
        status: 'queued',
      };
    } catch (error: any) {
      throw error;
    }
  });

  // Preview audio, small file in one request
  server.post('/:id/upload-preview', { preHandler: [server.authenticate] }, async (request: FastifyRequest) => {
    const { id } = ProjectParams.parse(request.params);
    await requireOwnProject(id, request.user.userId);

    const { fields, file } = await readUpload(request);
    if (!file) throw new BadRequestError('No audio file provided');
    const { duration } = PreviewSchema.parse({ size: file.buffer.length, duration: fields.duration });
    await storageService.putFile(previewKey(id), file.buffer);
    return publishPreview(id, duration);
  });

  // A project of any size: send the pieces of its data, then create or update it with `dataUpload`
  server.put('/data/:uploadId/chunks/:index', { preHandler: [server.authenticate], config: pieces }, async (request: FastifyRequest) => {
    const { uploadId, index } = z.object({ uploadId: z.string().uuid(), index: z.string() }).parse(request.params);
    await savePiece(request.user.userId, uploadId, index, request.body);
    return { success: true };
  });

  // Preview audio, any size: send the pieces, then complete
  server.put('/:id/preview/chunks/:index', { preHandler: [server.authenticate], config: pieces }, async (request: FastifyRequest) => {
    const { id, index } = ProjectParams.extend({ index: z.string() }).parse(request.params);
    await requireOwnProject(id, request.user.userId);
    await saveChunk(`preview-${id}`, index, MAX_PREVIEW_SIZE, request.body);
    return { success: true };
  });

  server.post('/:id/preview/complete', { preHandler: [server.authenticate] }, async (request: FastifyRequest) => {
    const { id } = ProjectParams.parse(request.params);
    const { size, duration } = PreviewSchema.parse(request.body);
    await requireOwnProject(id, request.user.userId);
    await assembleChunks(`preview-${id}`, size, previewKey(id));
    return publishPreview(id, duration);
  });

  // Preview audio when there is no CDN. <audio> cannot send a token, so this
  // follows the project's visibility: public for everyone, private for its people.
  server.get(
    '/:id/preview-audio',
    { preHandler: [server.optionalAuth], config: { rateLimit: false } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = ProjectParams.parse(request.params);
      if (!(await canAccessProject(currentUserId(request), id))) throw new NotFoundError('Preview not found');
      const buffer = await storageService.getFile(previewKey(id));
      return sendAudio(request, reply, buffer, 'audio/wav', 'no-cache');
    }
  );

  // Duplicate project
  server.post('/:id/duplicate', { preHandler: [server.authenticate] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = ProjectParams.parse(request.params);
    const { title } = z.object({ title: CreateProjectSchema.shape.title.optional() }).parse(request.body ?? {});
    const project = await duplicateProject(id, request.user.userId, title);
    reply.code(201);
    return { project: projectJson(project) };
  });
}
