/**
 * Project service
 */

import { getDatabase } from './database.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import type { Project } from '../types/index.js';
import crypto from 'crypto';

// Shared by the project, activity and Media queries. Attribution is read from
// relational data only, never the client's document or the access-control table.
export const projectCreditsSql = `COALESCE((
  SELECT jsonb_agg(jsonb_build_object(
      'id', musician.id, 'username', musician.username,
      'displayName', COALESCE(NULLIF(musician.display_name,''), musician.username),
      'avatarUrl', musician.avatar_url
    ) ORDER BY c.credited_at, c.user_id)
    FROM project_credits c JOIN users musician ON musician.id=c.user_id
   WHERE c.project_id=p.id AND c.user_id<>p.user_id AND musician.is_active
), '[]'::jsonb) AS collaborators`;

export function withoutCredits(data: Record<string, unknown>) {
  const copy = { ...data };
  delete copy.collaborators;
  return copy;
}

/**
 * Generate share token
 */
export function generateShareToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Create project
 */
export async function createProject(data: {
  userId: string;
  title: string;
  description?: string;
  thumbnailUrl?: string;
  bpm?: number;
  keySignature?: string;
  timeSignature?: string;
  projectData: Record<string, any>;
}): Promise<Project> {
  const db = getDatabase();

  const result = await db.query<Project>(
    `INSERT INTO projects (
      user_id, title, description, thumbnail_url, bpm, key_signature,
      time_signature, project_data, version, is_public, is_unlisted
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING id, user_id, title, description, thumbnail_url, bpm, key_signature,
              time_signature, project_data, version, is_public, is_unlisted,
              share_token, play_count, like_count, remix_count, created_at,
              updated_at, published_at, deleted_at, '[]'::jsonb AS collaborators`,
    [
      data.userId,
      data.title,
      data.description || null,
      data.thumbnailUrl || null,
      data.bpm || 120,
      data.keySignature || null,
      data.timeSignature || '4/4',
      JSON.stringify(withoutCredits(data.projectData)),
      1,
      false,
      false,
    ]
  );

  const project = result.rows[0];

  // Add owner as collaborator
  await db.query(
    `INSERT INTO project_collaborators (project_id, user_id, role, can_edit, can_delete, can_share, can_export)
     VALUES ($1, $2, 'owner', true, true, true, true)
     ON CONFLICT (project_id, user_id) DO NOTHING`,
    [project.id, data.userId]
  );

  return project;
}

/**
 * Find project by ID
 */
export async function findProjectById(id: string, includeDeleted: boolean = false): Promise<Project | null> {
  const db = getDatabase();

  let query = `
    SELECT id, user_id, title, description, thumbnail_url, bpm, key_signature,
           time_signature, project_data, version, is_public, is_unlisted,
           share_token, play_count, like_count, remix_count, created_at,
           updated_at, published_at, deleted_at, preview_audio_url,
           preview_audio_duration, preview_audio_rendered_at, preview_audio_status, ${projectCreditsSql}
    FROM projects p
    WHERE id = $1
  `;

  if (!includeDeleted) {
    query += ' AND deleted_at IS NULL';
  }

  const result = await db.query<Project>(query, [id]);
  return result.rows[0] || null;
}

/**
 * Find project by share token
 */
export async function findProjectByShareToken(token: string): Promise<Project | null> {
  const db = getDatabase();

  const result = await db.query<Project>(
    `SELECT id, user_id, title, description, thumbnail_url, bpm, key_signature,
            time_signature, project_data, version, is_public, is_unlisted,
            share_token, play_count, like_count, remix_count, created_at,
            updated_at, published_at, deleted_at, preview_audio_url,
            preview_audio_duration, preview_audio_rendered_at, preview_audio_status, ${projectCreditsSql}
     FROM projects p
     WHERE share_token = $1 AND deleted_at IS NULL`,
    [token]
  );

  return result.rows[0] || null;
}

/**
 * Update project
 */
export async function updateProject(
  id: string,
  data: {
    title?: string;
    description?: string;
    thumbnailUrl?: string;
    bpm?: number;
    keySignature?: string;
    timeSignature?: string;
    projectData?: Record<string, any>;
    expectedVersion?: number;
    isPublic?: boolean;
    isUnlisted?: boolean;
    previewAudioUrl?: string;
    previewAudioDuration?: number;
    previewAudioRenderedAt?: Date;
    previewAudioStatus?: 'pending' | 'rendering' | 'ready' | 'failed';
  }
): Promise<Project> {
  const db = getDatabase();

  const updates: string[] = [];
  const values: any[] = [];
  let paramIndex = 1;

  if (data.title !== undefined) {
    updates.push(`title = $${paramIndex++}`);
    values.push(data.title);
  }
  if (data.description !== undefined) {
    updates.push(`description = $${paramIndex++}`);
    values.push(data.description);
  }
  if (data.thumbnailUrl !== undefined) {
    updates.push(`thumbnail_url = $${paramIndex++}`);
    values.push(data.thumbnailUrl);
  }
  if (data.bpm !== undefined) {
    updates.push(`bpm = $${paramIndex++}`);
    values.push(data.bpm);
  }
  if (data.keySignature !== undefined) {
    updates.push(`key_signature = $${paramIndex++}`);
    values.push(data.keySignature);
  }
  if (data.timeSignature !== undefined) {
    updates.push(`time_signature = $${paramIndex++}`);
    values.push(data.timeSignature);
  }
  if (data.projectData !== undefined) {
    updates.push(`project_data = $${paramIndex++}`);
    values.push(JSON.stringify(withoutCredits(data.projectData)));
    updates.push(`version = version + 1`);
    // The published audio no longer matches the music
    if (data.previewAudioStatus === undefined) {
      updates.push(`preview_audio_status = CASE WHEN preview_audio_status = 'ready' THEN 'outdated' ELSE preview_audio_status END`);
    }
  }
  if (data.isPublic !== undefined) {
    updates.push(`is_public = $${paramIndex++}`);
    values.push(data.isPublic);
    if (data.isPublic) updates.push(`published_at = COALESCE(published_at, NOW())`);
  }
  if (data.isUnlisted !== undefined) {
    updates.push(`is_unlisted = $${paramIndex++}`);
    values.push(data.isUnlisted);
  }

  // ✅ NEW: Preview audio fields
  if (data.previewAudioUrl !== undefined) {
    updates.push(`preview_audio_url = $${paramIndex++}`);
    values.push(data.previewAudioUrl);
  }
  if (data.previewAudioDuration !== undefined) {
    updates.push(`preview_audio_duration = $${paramIndex++}`);
    values.push(data.previewAudioDuration);
  }
  if (data.previewAudioRenderedAt !== undefined) {
    updates.push(`preview_audio_rendered_at = $${paramIndex++}`);
    values.push(data.previewAudioRenderedAt);
  }
  if (data.previewAudioStatus !== undefined) {
    updates.push(`preview_audio_status = $${paramIndex++}`);
    values.push(data.previewAudioStatus);
  }

  if (updates.length === 0) {
    throw new BadRequestError('No fields to update');
  }

  // ✅ DISABLED: Client-side render is now used instead of Puppeteer
  // Audio render is now handled client-side in the publish modal
  // This allows user interaction for AudioContext resume
  // Puppeteer render is only triggered if explicitly requested via triggerPuppeteerRender flag
  let shouldTriggerRender = false;
  let wasPrivate = false;
  let hasReadyPreview = false;

  // Only trigger Puppeteer render if explicitly requested (not for normal publish)
  if (data.isPublic === true && (data as any).triggerPuppeteerRender === true) {
    // Get previous project state BEFORE the update
    const previousProjectResult = await db.query<Project>(
      `SELECT is_public, preview_audio_status FROM projects WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );

    if (previousProjectResult.rows.length > 0) {
      const previousProject = previousProjectResult.rows[0];
      wasPrivate = !previousProject.is_public;
      hasReadyPreview = previousProject.preview_audio_status === 'ready';

      logger.info(`🎬 [PUBLISH] Project ${id} publish check (BEFORE update):`, {
        wasPrivate,
        hasReadyPreview,
        previousStatus: previousProject.preview_audio_status,
      });

      // Trigger render if: project was private OR doesn't have ready preview
      shouldTriggerRender = wasPrivate || !hasReadyPreview;
    } else {
      logger.warn(`⚠️ [PUBLISH] Project ${id} not found before update check`);
    }
  } else if (data.isPublic === true) {
    logger.info(`ℹ️ [PUBLISH] Project ${id} is being published - client-side render will handle audio preview`);
  }

  updates.push(`updated_at = NOW()`);
  // Compare and increment in one UPDATE. A separate read races concurrent writers.
  const guard = data.projectData !== undefined && data.expectedVersion !== undefined;
  const versionClause = guard ? ` AND version = $${paramIndex++}`
    : data.projectData !== undefined ? ' AND NOT studio_versioned' : '';
  if (guard) values.push(data.expectedVersion);
  values.push(id);

  const result = await db.query<Project>(
    `UPDATE projects p
     SET ${updates.join(', ')}
     WHERE id = $${paramIndex} AND deleted_at IS NULL AND studio_session_id IS NULL${versionClause}
     RETURNING id, user_id, title, description, thumbnail_url, bpm, key_signature,
               time_signature, project_data, version, is_public, is_unlisted,
               share_token, play_count, like_count, remix_count, created_at,
               updated_at, published_at, deleted_at, preview_audio_url,
               preview_audio_duration, preview_audio_rendered_at, preview_audio_status, ${projectCreditsSql}`,
    values
  );

  if (result.rows.length === 0) {
    await explainBlockedWrite(id);
  }

  const updatedProject = result.rows[0];

  // ✅ NEW: Delete preview audio from CDN when project is unpublished
  if (data.isPublic === false) {
    // Get previous project state to check if it had a preview audio
    const previousProjectResult = await db.query<Project>(
      `SELECT preview_audio_url FROM projects WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );

    if (previousProjectResult.rows.length > 0) {
      const previousProject = previousProjectResult.rows[0];
      const previewAudioUrl = previousProject.preview_audio_url;

      if (previewAudioUrl) {
        try {
          // Extract storage key from CDN URL
          // URL format examples:
          // - https://dawg.b-cdn.net/project-previews/{id}/{filename} (pull zone)
          // - https://storage.bunnycdn.com/{zone}/project-previews/{id}/{filename} (storage API)
          let storageKey: string | null = null;

          // Try to extract storage key from URL
          // Look for "project-previews/" pattern in URL
          const urlMatch = previewAudioUrl.match(/project-previews\/[^?]+/);
          if (urlMatch) {
            storageKey = urlMatch[0];
            logger.info(`🔍 [UNPUBLISH] Extracted storage key from URL: ${storageKey}`);
          } else {
            // Fallback: construct storage key from project ID
            // Assuming filename format: {id}-preview.wav (matches upload format)
            storageKey = `project-previews/${id}/${id}-preview.wav`;
            logger.info(`🔍 [UNPUBLISH] Constructed storage key from project ID: ${storageKey}`);
          }

          if (storageKey) {
            logger.info(`🗑️ [UNPUBLISH] Deleting preview audio from CDN for project ${id}: ${storageKey}`);
            const { storageService } = await import('./storage.js');
            await storageService.deleteFile(storageKey);
            logger.info(`✅ [UNPUBLISH] Preview audio deleted from CDN for project ${id}`);
          }
        } catch (error) {
          logger.warn(`⚠️ [UNPUBLISH] Failed to delete preview audio from CDN for project ${id}:`, error);
          // Continue with unpublish even if CDN deletion fails
        }
      }

      // Clear preview audio fields in database
      try {
        await db.query(
          `UPDATE projects 
           SET preview_audio_url = NULL, 
               preview_audio_duration = NULL, 
               preview_audio_rendered_at = NULL, 
               preview_audio_status = NULL
           WHERE id = $1 AND deleted_at IS NULL`,
          [id]
        );
        logger.info(`✅ [UNPUBLISH] Cleared preview audio fields for project ${id}`);
      } catch (error) {
        logger.warn(`⚠️ [UNPUBLISH] Failed to clear preview audio fields for project ${id}:`, error);
      }
    }
  }

  // ✅ NEW: Trigger audio render if project is made public
  if (shouldTriggerRender) {
    // Project just became public OR doesn't have ready preview - trigger render in background
    logger.info(`🎬 [PUBLISH] Project ${id} ${wasPrivate ? 'just became public' : 'needs preview render'}, triggering audio render...`);
    // Don't await - let it run in background
    import('./audioRender.js').then(({ getAudioRenderService }) => {
      logger.info(`🎬 [PUBLISH] Initializing render service for project ${id}...`);
      getAudioRenderService()
        .initialize()
        .then(() => {
          logger.info(`🎬 [PUBLISH] Starting render for project ${id}...`);
          return getAudioRenderService().renderProjectPreview(id);
        })
        .then(() => {
          logger.info(`✅ [PUBLISH] Render completed successfully for project ${id}`);
        })
        .catch((error) => {
          logger.error(`❌ [PUBLISH] Failed to render preview for project ${id}:`, error);
          logger.error(`❌ [PUBLISH] Error details:`, {
            message: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
            projectId: id,
          });
        });
    }).catch((error) => {
      logger.error(`❌ [PUBLISH] Failed to import render service:`, error);
    });
  } else if (data.isPublic === true) {
    logger.info(`ℹ️ [PUBLISH] Project ${id} was already public with ready preview, skipping render trigger`);
  }

  return updatedProject;
}

async function explainBlockedWrite(id: string): Promise<never> {
  const { rows: [project] } = await getDatabase().query(
    'SELECT studio_session_id FROM projects WHERE id=$1 AND deleted_at IS NULL', [id]);
  if (!project) throw new NotFoundError('Project not found');
  if (project.studio_session_id) throw new ConflictError('The project is in DAWG Sessions', 'SESSION_ACTIVE');
  throw new ConflictError('This project was saved elsewhere. Save your changes as a copy.', 'PROJECT_VERSION_CONFLICT');
}

/**
 * Delete project (soft delete)
 */
export async function deleteProject(id: string): Promise<void> {
  const db = getDatabase();

  const result = await db.query(
    `UPDATE projects
     SET deleted_at = NOW()
     WHERE id = $1 AND deleted_at IS NULL AND studio_session_id IS NULL`,
    [id]
  );

  if (result.rowCount === 0) await explainBlockedWrite(id);
}

/**
 * List projects
 */
export async function listProjects(options: {
  userId?: string;
  isPublic?: boolean;
  /** Only public projects and those of this user (null = visitor). Leave out for an admin. */
  visibleTo?: string | null;
  search?: string;
  page?: number;
  limit?: number;
  sortBy?: 'created_at' | 'updated_at' | 'play_count' | 'like_count';
  sortOrder?: 'asc' | 'desc';
}): Promise<{ projects: Project[]; total: number }> {
  const db = getDatabase();

  const page = options.page || 1;
  const limit = options.limit || 20;
  const offset = (page - 1) * limit;
  const sortBy = options.sortBy || 'created_at';
  // Goes into the SQL text, so only these two words are possible
  const sortOrder = options.sortOrder === 'asc' ? 'ASC' : 'DESC';

  const conditions: string[] = ['p.deleted_at IS NULL'];
  const values: any[] = [];
  let paramIndex = 1;

  if (options.userId) {
    conditions.push(`p.user_id = $${paramIndex++}`);
    values.push(options.userId);
  }

  if (options.isPublic !== undefined) {
    conditions.push(`p.is_public = $${paramIndex++}`);
    values.push(options.isPublic);
  }

  if (options.visibleTo !== undefined) {
    conditions.push(`(p.is_public = true OR p.user_id = $${paramIndex++}::uuid)`);
    values.push(options.visibleTo);
  }

  if (options.search) {
    conditions.push(`(p.title ILIKE $${paramIndex} OR p.description ILIKE $${paramIndex})`);
    values.push(`%${options.search}%`);
    paramIndex++;
  }

  const whereClause = conditions.join(' AND ');

  // Get total count
  const countResult = await db.query(
    `SELECT COUNT(*) as total FROM projects p WHERE ${whereClause}`,
    values
  );
  const total = parseInt(countResult.rows[0].total, 10);

  const safeSortCol =
    sortBy === 'updated_at'
      ? 'p.updated_at'
      : sortBy === 'play_count'
      ? 'p.play_count'
      : sortBy === 'like_count'
      ? 'live_like_count'
      : 'p.created_at';

  // Get projects with author handle and live counts
  const projectsResult = await db.query<Project>(
    `SELECT p.id, p.user_id, p.title, p.description, p.thumbnail_url, p.bpm, p.key_signature,
            p.time_signature, p.version, p.is_public, p.is_unlisted,
            p.share_token, p.play_count, p.created_at,
            p.updated_at, p.published_at, p.deleted_at, p.preview_audio_url,
            p.preview_audio_duration, p.preview_audio_rendered_at, p.preview_audio_status,
            ${projectCreditsSql},
            u.username as author_username,
            u.display_name as author_display_name,
            GREATEST(COALESCE(p.like_count, 0), (SELECT COUNT(*) FROM project_likes pl WHERE pl.project_id = p.id)::int) as like_count,
            GREATEST(COALESCE(p.remix_count, 0), (SELECT COUNT(*) FROM project_remixes pr WHERE pr.original_project_id = p.id)::int) as remix_count,
            (SELECT COUNT(*) FROM project_likes pl WHERE pl.project_id = p.id)::int as live_like_count
     FROM projects p
     LEFT JOIN users u ON p.user_id = u.id
     WHERE ${whereClause}
     ORDER BY ${safeSortCol} ${sortOrder}
     LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
    [...values, limit, offset]
  );

  return {
    projects: projectsResult.rows,
    total,
  };
}

/**
 * Check if user can access project
 */
export async function canAccessProject(userId: string | null, projectId: string): Promise<boolean> {
  const db = getDatabase();

  const project = await findProjectById(projectId);
  if (!project) {
    return false;
  }

  // Owner can always access
  if (project.user_id === userId) {
    return true;
  }

  // Public projects
  if (project.is_public) {
    return true;
  }

  // Check if user is collaborator
  if (userId) {
    const collaboratorResult = await db.query(
      `SELECT 1 FROM project_collaborators
       WHERE project_id = $1 AND user_id = $2 AND is_active = true`,
      [projectId, userId]
    );

    if (collaboratorResult.rows.length > 0) {
      return true;
    }
  }

  return false;
}

/**
 * Check if user can edit project
 */
export async function canEditProject(userId: string, projectId: string): Promise<boolean> {
  const db = getDatabase();

  const project = await findProjectById(projectId);
  if (!project) {
    return false;
  }

  // Owner can always edit
  if (project.user_id === userId) {
    return true;
  }

  // Check collaborator permissions
  const collaboratorResult = await db.query(
    `SELECT can_edit FROM project_collaborators
     WHERE project_id = $1 AND user_id = $2 AND is_active = true`,
    [projectId, userId]
  );

  if (collaboratorResult.rows.length > 0) {
    return collaboratorResult.rows[0].can_edit;
  }

  return false;
}

/**
 * Duplicate project
 */
export async function duplicateProject(projectId: string, userId: string, newTitle?: string): Promise<Project> {
  const original = await findProjectById(projectId);
  if (!original) {
    throw new NotFoundError('Project not found');
  }

  // Check access
  const hasAccess = await canAccessProject(userId, projectId);
  if (!hasAccess) {
    throw new ForbiddenError('Access denied');
  }

  // Create new project
  const newProject = await createProject({
    userId,
    title: newTitle || `${original.title} (Copy)`,
    description: original.description || undefined,
    thumbnailUrl: original.thumbnail_url || undefined,
    bpm: original.bpm || undefined,
    keySignature: original.key_signature || undefined,
    timeSignature: original.time_signature || undefined,
    projectData: original.project_data as Record<string, any>,
  });

  return newProject;
}
