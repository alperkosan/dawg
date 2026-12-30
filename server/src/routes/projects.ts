/**
 * Project routes
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  createProject,
  findProjectById,
  updateProject,
  deleteProject,
  listProjects,
  canAccessProject,
  canEditProject,
  duplicateProject,
} from '../services/projects.js';
import { findUserById, isAdmin } from '../services/auth.js';
import { assembleChunks, discardChunks, joinChunks, MAX_PREVIEW_SIZE, MAX_PROJECT_SIZE, saveChunk } from '../services/chunkedUpload.js';
import { storageService } from '../services/storage.js';
import { NotFoundError, ForbiddenError, BadRequestError, ConflictError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { acceptChunks, queryBoolean, readUpload, sendAudio } from '../utils/http.js';
import { currentUserId } from '../middleware/auth.js';

const ProjectParams = z.object({ id: z.string().uuid('Invalid id') });

const CreateProjectSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().max(5000).optional(),
  thumbnailUrl: z.string().url().optional(),
  bpm: z.number().min(0.1).max(999).optional(), // Decimals too, over the whole range of the tempo box
  keySignature: z.string().optional(),
  timeSignature: z.string().optional(),
  projectData: z.record(z.any()),
  isPublic: z.boolean().optional(),
  isUnlisted: z.boolean().optional(),
});

const UpdateProjectSchema = CreateProjectSchema.partial().extend({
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
// Under the user's own name: nobody can save the pieces of somebody else
const projectPieces = (userId: string, uploadId: string) => `project-${userId}-${uploadId}`;

async function withUploadedData(body: unknown, userId: string): Promise<{ body: unknown; large: boolean }> {
  if (!body || typeof body !== 'object' || !('dataUpload' in body)) return { body, large: false };
  const { dataUpload: { id, size } } = DataUploadSchema.parse(body);
  const pieces = projectPieces(userId, id);
  const { dataUpload: _sent, ...rest } = body as Record<string, unknown>;
  const text = (await joinChunks(pieces, size)).toString('utf8');
  await discardChunks(pieces, size).catch((error) => logger.warn('Project pieces were not removed:', error));
  try {
    return { body: { ...rest, projectData: JSON.parse(text) }, large: true };
  } catch {
    throw new BadRequestError('Invalid project data');
  }
}

const ListProjectsSchema = z.object({
  userId: z.string().uuid().optional(),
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

export async function projectRoutes(server: FastifyInstance) {
  acceptChunks(server);

  // List projects. Visitors and members see public projects plus their own;
  // an admin sees everything.
  server.get('/', { preHandler: [server.optionalAuth] }, async (request: FastifyRequest) => {
    try {
      const query = ListProjectsSchema.parse(request.query);
      const viewerId = currentUserId(request);

      const result = await listProjects({
        userId: query.userId,
        isPublic: query.public,
        visibleTo: (await isAdmin(viewerId)) ? undefined : viewerId,
        search: query.search,
        page: query.page,
        limit: query.limit,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
      });

      return {
        projects: result.projects.map((p: any) => ({
          id: p.id,
          userId: p.user_id,
          collaborators: p.collaborators,
          authorUsername: p.author_username || null,
          authorDisplayName: p.author_display_name || p.author_username || null,
          title: p.title,
          description: p.description,
          thumbnailUrl: p.thumbnail_url,
          bpm: p.bpm,
          keySignature: p.key_signature,
          timeSignature: p.time_signature,
          version: p.version,
          isPublic: p.is_public,
          isUnlisted: p.is_unlisted,
          playCount: p.play_count,
          likeCount: p.like_count,
          remixCount: p.remix_count,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
          publishedAt: p.published_at,
          previewAudioUrl: p.preview_audio_url,
          previewAudioDuration: p.preview_audio_duration,
          previewAudioRenderedAt: p.preview_audio_rendered_at,
          previewAudioStatus: p.preview_audio_status,
        })),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          totalPages: Math.ceil(result.total / query.limit),
        },
      };
    } catch (error: any) {
      throw error;
    }
  });

  // Create project
  server.post('/', {
    preHandler: [server.authenticate],
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      if (!request.user) {
        throw new ForbiddenError('Authentication required');
      }

      const { body: sent } = await withUploadedData(request.body, request.user.userId);
      const body = CreateProjectSchema.parse(sent);

      const project = await createProject({
        userId: request.user.userId,
        title: body.title,
        description: body.description,
        thumbnailUrl: body.thumbnailUrl,
        bpm: body.bpm,
        keySignature: body.keySignature,
        timeSignature: body.timeSignature,
        projectData: body.projectData,
      });

      // Update public/unlisted if provided
      if (body.isPublic !== undefined || body.isUnlisted !== undefined) {
        await updateProject(project.id, {
          isPublic: body.isPublic,
          isUnlisted: body.isUnlisted,
        });
      }

      reply.code(201);

      return {
        project: {
          id: project.id,
          userId: project.user_id,
          collaborators: project.collaborators,
          title: project.title,
          description: project.description,
          thumbnailUrl: project.thumbnail_url,
          bpm: project.bpm,
          keySignature: project.key_signature,
          timeSignature: project.time_signature,
          projectData: project.project_data,
          version: project.version,
          isPublic: project.is_public,
          isUnlisted: project.is_unlisted,
          playCount: project.play_count,
          likeCount: project.like_count,
          remixCount: project.remix_count,
          createdAt: project.created_at,
          updatedAt: project.updated_at,
        },
      };
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        throw new BadRequestError('Validation failed', JSON.stringify(error.errors));
      }
      throw error;
    }
  });

  // Get project by ID (optional auth - public projects can be accessed without login)
  server.get('/:id', { preHandler: [server.optionalAuth] }, async (request: FastifyRequest) => { // Removed unused reply
    try {
      const { id } = ProjectParams.parse(request.params);

      const userId = currentUserId(request);

      const project = await findProjectById(id);
      if (!project) {
        throw new NotFoundError('Project not found');
      }

      // Check access
      const hasAccess = await canAccessProject(userId, id);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied');
      }

      const author = await findUserById(project.user_id);

      return {
        project: {
          id: project.id,
          userId: project.user_id,
          collaborators: project.collaborators,
          title: project.title,
          description: project.description,
          thumbnailUrl: project.thumbnail_url,
          bpm: project.bpm,
          keySignature: project.key_signature,
          timeSignature: project.time_signature,
          projectData: project.project_data,
          version: project.version,
          isPublic: project.is_public,
          isUnlisted: project.is_unlisted,
          shareToken: project.share_token,
          playCount: project.play_count,
          likeCount: project.like_count,
          remixCount: project.remix_count,
          createdAt: project.created_at,
          updatedAt: project.updated_at,
          publishedAt: project.published_at,
          previewAudioStatus: project.preview_audio_status,
          author: { id: project.user_id, displayName: author?.display_name || author?.username || null },
          canEdit: userId !== null && (await canEditProject(userId, id)),
        },
      };
    } catch (error: any) {
      throw error;
    }
  });

  // Update project
  server.put('/:id', {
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
        throw new ForbiddenError('You do not have permission to edit this project');
      }

      // ✅ FIX: Better error handling for validation
      let body, large;
      try {
        const sent = await withUploadedData(request.body, request.user.userId);
        large = sent.large;
        body = UpdateProjectSchema.parse(sent.body);
      } catch (validationError) {
        logger.error(`❌ [UPDATE_PROJECT] Validation error for project ${id}:`, validationError);
        if (validationError instanceof z.ZodError) {
          throw new BadRequestError('Validation failed', JSON.stringify(validationError.errors));
        }
        throw validationError;
      }

      // ✅ FIX: Convert previewAudioRenderedAt string to Date if needed
      const previewAudioRenderedAt = body.previewAudioRenderedAt
        ? (typeof body.previewAudioRenderedAt === 'string'
          ? new Date(body.previewAudioRenderedAt)
          : body.previewAudioRenderedAt)
        : undefined;

      logger.info(`📝 [UPDATE_PROJECT] Updating project ${id} with preview audio: ${body.previewAudioUrl ? 'yes' : 'no'}`);

      const project = await updateProject(id, {
        title: body.title,
        description: body.description,
        thumbnailUrl: body.thumbnailUrl,
        bpm: body.bpm,
        keySignature: body.keySignature,
        timeSignature: body.timeSignature,
        projectData: body.projectData,
        expectedVersion: body.expectedVersion,
        isPublic: body.isPublic,
        isUnlisted: body.isUnlisted,
        // ✅ FIX: Include preview audio fields from client-side upload
        previewAudioUrl: body.previewAudioUrl,
        previewAudioDuration: body.previewAudioDuration,
        previewAudioRenderedAt: previewAudioRenderedAt,
        previewAudioStatus: body.previewAudioStatus,
      });

      return {
        project: {
          id: project.id,
          userId: project.user_id,
          collaborators: project.collaborators,
          title: project.title,
          description: project.description,
          thumbnailUrl: project.thumbnail_url,
          bpm: project.bpm,
          keySignature: project.key_signature,
          timeSignature: project.time_signature,
          ...(!large && { projectData: project.project_data }), // it has just come from there
          version: project.version,
          isPublic: project.is_public,
          isUnlisted: project.is_unlisted,
          playCount: project.play_count,
          likeCount: project.like_count,
          remixCount: project.remix_count,
          createdAt: project.created_at,
          updatedAt: project.updated_at,
        },
      };
    } catch (error: any) {
      logger.error(`❌ [UPDATE_PROJECT] Error updating project:`, error);
      if (error instanceof z.ZodError) {
        throw new BadRequestError('Validation failed', JSON.stringify(error.errors));
      }
      if (error instanceof ConflictError || error instanceof BadRequestError || error instanceof ForbiddenError || error instanceof NotFoundError) {
        throw error;
      }
      // Re-throw as internal server error for unexpected errors
      throw new Error(`Failed to update project: ${error.message || 'Unknown error'}`);
    }
  });

  // Delete project
  server.delete('/:id', {
    preHandler: [server.authenticate],
  }, async (request: FastifyRequest) => { // Removed unused reply
    try {
      if (!request.user) {
        throw new ForbiddenError('Authentication required');
      }

      const { id } = ProjectParams.parse(request.params);

      // Check if user owns project
      const project = await findProjectById(id);
      if (!project) {
        throw new NotFoundError('Project not found');
      }

      if (project.user_id !== request.user.userId) {
        // Check if user can delete (collaborator with can_delete permission)
        const canEdit = await canEditProject(request.user.userId, id);
        if (!canEdit) {
          throw new ForbiddenError('You do not have permission to delete this project');
        }

        // Check collaborator delete permission
        const db = (await import('../services/database.js')).getDatabase();
        const collaboratorResult = await db.query(
          `SELECT can_delete FROM project_collaborators
           WHERE project_id = $1 AND user_id = $2 AND is_active = true`,
          [id, request.user.userId]
        );

        if (collaboratorResult.rows.length === 0 || !collaboratorResult.rows[0].can_delete) {
          throw new ForbiddenError('You do not have permission to delete this project');
        }
      }

      await deleteProject(id);

      return {
        message: 'Project deleted successfully',
      };
    } catch (error: any) {
      throw error;
    }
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
  server.put('/data/:uploadId/chunks/:index', { preHandler: [server.authenticate] }, async (request: FastifyRequest) => {
    const { uploadId, index } = z.object({ uploadId: z.string().uuid(), index: z.string() }).parse(request.params);
    await saveChunk(projectPieces(request.user.userId, uploadId), index, MAX_PROJECT_SIZE, request.body);
    return { success: true };
  });

  // Preview audio, any size: send the pieces, then complete
  server.put('/:id/preview/chunks/:index', { preHandler: [server.authenticate] }, async (request: FastifyRequest) => {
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
  server.post('/:id/duplicate', {
    preHandler: [server.authenticate],
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      if (!request.user) {
        throw new ForbiddenError('Authentication required');
      }

      const { id } = ProjectParams.parse(request.params);
      const body = request.body as { title?: string } | undefined;

      const newProject = await duplicateProject(id, request.user.userId, body?.title);

      reply.code(201);

      return {
        project: {
          id: newProject.id,
          userId: newProject.user_id,
          collaborators: newProject.collaborators,
          title: newProject.title,
          description: newProject.description,
          thumbnailUrl: newProject.thumbnail_url,
          bpm: newProject.bpm,
          keySignature: newProject.key_signature,
          timeSignature: newProject.time_signature,
          projectData: newProject.project_data,
          version: newProject.version,
          isPublic: newProject.is_public,
          isUnlisted: newProject.is_unlisted,
          playCount: newProject.play_count,
          likeCount: newProject.like_count,
          remixCount: newProject.remix_count,
          createdAt: newProject.created_at,
          updatedAt: newProject.updated_at,
        },
      };
    } catch (error: any) {
      throw error;
    }
  });
}
