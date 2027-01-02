/**
 * Interaction routes for the media panel: likes, comments, shares, remixes,
 * follows, reports and the user's own activity lists.
 *
 * Every project is loaded through getVisibleProject, so a private project cannot
 * be read or written to by someone who may not see it.
 */

import { FastifyInstance, FastifyRequest } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import { currentUserId } from '../middleware/auth.js';
import { findUserById } from '../services/auth.js';
import { getDatabase } from '../services/database.js';
import { ActivityKind, getActivity, getVisibleProject } from '../services/media.js';
import { createNotification, createNotificationOnce } from '../services/notifications.js';
import { duplicateProject, projectCreditsSql } from '../services/projects.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const Id = z.string().uuid('Invalid id');
const ProjectParams = z.object({ projectId: Id });

const CommentSchema = z.object({
  content: z.string().trim().min(1).max(5000),
  parentId: Id.nullable().optional(),
});
const ShareSchema = z.object({ platform: z.enum(['twitter', 'facebook', 'copy_link']).nullable().optional() });
const RemixSchema = z.object({
  changesSummary: z.string().max(1000).nullable().optional(),
  credits: z.string().max(500).nullable().optional(),
});
const pageQuery = (limit: number) =>
  z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(limit),
  });

const toComment = (row: any) => ({
  id: row.id,
  projectId: row.project_id,
  userId: row.user_id,
  parentId: row.parent_id,
  text: row.text,
  likeCount: Number(row.like_count || 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  author: { id: row.user_id, username: row.username, avatarUrl: row.avatar_url },
});

async function count(sql: string, params: unknown[]): Promise<number> {
  const result = await getDatabase().query(`SELECT COUNT(*)::int AS n FROM ${sql}`, params);
  return result.rows[0].n;
}

const countComments = (projectId: string) =>
  count('project_comments WHERE project_id = $1 AND is_deleted = false', [projectId]);

export async function interactionRoutes(server: FastifyInstance) {
  const signedIn = { preHandler: [server.authenticate] };
  const username = async (request: FastifyRequest) =>
    (await findUserById(request.user.userId))?.username || request.user.username;

  // Like / unlike. `liked` says what is wanted; without it this is a switch, which goes the wrong way
  // when the screen was not up to date (another tab, a second click). The same for `following` below.
  server.post('/projects/:projectId/like', signedIn, async (request) => {
    const { projectId } = ProjectParams.parse(request.params);
    const { liked: wanted } = z.object({ liked: z.boolean().optional() }).parse(request.body ?? {});
    const { userId } = request.user;
    const db = getDatabase();
    const project = await getVisibleProject(projectId, userId);

    const removed = wanted
      ? 0
      : (await db.query('DELETE FROM project_likes WHERE project_id = $1 AND user_id = $2', [projectId, userId])).rowCount;
    const liked = wanted ?? removed === 0;
    if (liked) {
      const added = await db.query('INSERT INTO project_likes (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [projectId, userId]);
      if (added.rowCount && project.user_id !== userId) {
        await createNotificationOnce(
          db,
          {
            userId: project.user_id,
            type: 'project_liked',
            data: { projectId, projectTitle: project.title, likedByUserId: userId, likedByUsername: await username(request) },
          },
          { projectId, likedByUserId: userId }
        );
      }
    }
    return { liked, likeCount: await count('project_likes WHERE project_id = $1', [projectId]) };
  });

  // Somebody pressed play. The same listener counts once per half hour, the owner never.
  server.post('/projects/:projectId/play', { preHandler: [server.optionalAuth] }, async (request) => {
    const { projectId } = ProjectParams.parse(request.params);
    const userId = currentUserId(request);
    const project = await getVisibleProject(projectId, userId);
    return { plays: project.user_id === userId ? project.play_count : await countPlay(projectId, userId, visitorMark(request)) };
  });

  // Add a comment or a reply
  server.post('/projects/:projectId/comments', signedIn, async (request) => {
    const { projectId } = ProjectParams.parse(request.params);
    const body = CommentSchema.parse(request.body);
    const { userId } = request.user;
    const db = getDatabase();
    const project = await getVisibleProject(projectId, userId);

    let parentAuthorId: string | null = null;
    if (body.parentId) {
      const parent = await db.query(
        'SELECT user_id FROM project_comments WHERE id = $1 AND project_id = $2 AND is_deleted = false',
        [body.parentId, projectId]
      );
      if (parent.rows.length === 0) throw new NotFoundError('Parent comment not found');
      parentAuthorId = parent.rows[0].user_id;
    }

    const inserted = await db.query(
      `WITH c AS (
         INSERT INTO project_comments (project_id, user_id, parent_id, text) VALUES ($1, $2, $3, $4) RETURNING *
       )
       SELECT c.*, u.username, u.avatar_url FROM c JOIN users u ON u.id = c.user_id`,
      [projectId, userId, body.parentId || null, body.content]
    );
    const comment = toComment(inserted.rows[0]);
    const about = { projectId, projectTitle: project.title, commentId: comment.id };

    if (project.user_id !== userId) {
      await createNotification(db, {
        userId: project.user_id,
        type: 'project_commented',
        data: { ...about, commentedByUserId: userId, commentedByUsername: comment.author.username },
      });
    }
    if (parentAuthorId && parentAuthorId !== userId && parentAuthorId !== project.user_id) {
      await createNotification(db, {
        userId: parentAuthorId,
        type: 'comment_replied',
        data: { ...about, parentCommentId: body.parentId!, repliedByUserId: userId, repliedByUsername: comment.author.username },
      });
    }
    return { comment, commentCount: await countComments(projectId) };
  });

  // List comments with their replies
  server.get('/projects/:projectId/comments', { preHandler: [server.optionalAuth] }, async (request) => {
    const { projectId } = ProjectParams.parse(request.params);
    const { page, limit } = pageQuery(50).parse(request.query);
    const offset = (page - 1) * limit;
    const db = getDatabase();
    await getVisibleProject(projectId, currentUserId(request));

    const select = 'SELECT c.*, u.username, u.avatar_url FROM project_comments c JOIN users u ON u.id = c.user_id';
    const top = await db.query(
      `${select} WHERE c.project_id = $1 AND c.is_deleted = false AND c.parent_id IS NULL
       ORDER BY c.created_at DESC LIMIT $2 OFFSET $3`,
      [projectId, limit, offset]
    );
    const replies = await db.query(
      `${select} WHERE c.parent_id = ANY($1::uuid[]) AND c.is_deleted = false ORDER BY c.created_at ASC`,
      [top.rows.map((row) => row.id)]
    );
    const comments = top.rows.map((row) => ({
      ...toComment(row),
      replies: replies.rows.filter((reply) => reply.parent_id === row.id).map(toComment),
    }));
    const total = await count('project_comments WHERE project_id = $1 AND is_deleted = false AND parent_id IS NULL', [projectId]);
    return {
      comments,
      commentCount: await countComments(projectId),
      pagination: { page, limit, total, hasMore: offset + comments.length < total },
    };
  });

  // Edit a comment: its author only
  server.patch('/comments/:commentId', signedIn, async (request) => {
    const { commentId } = z.object({ commentId: Id }).parse(request.params);
    const { content } = CommentSchema.pick({ content: true }).parse(request.body);
    const result = await getDatabase().query(
      `UPDATE project_comments SET text = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND is_deleted = false RETURNING text`,
      [commentId, request.user.userId, content]
    );
    if (!result.rows[0]) throw new NotFoundError('Comment not found');
    return { success: true, text: result.rows[0].text };
  });

  // Delete a comment: its author or the project owner. Replies go with it.
  server.delete('/comments/:commentId', signedIn, async (request) => {
    const { commentId } = z.object({ commentId: Id }).parse(request.params);
    const { userId } = request.user;
    const db = getDatabase();
    const found = await db.query(
      `SELECT c.user_id, c.project_id, p.user_id AS owner_id FROM project_comments c
       JOIN projects p ON p.id = c.project_id WHERE c.id = $1 AND c.is_deleted = false`,
      [commentId]
    );
    const comment = found.rows[0];
    if (!comment) throw new NotFoundError('Comment not found');
    if (comment.user_id !== userId && comment.owner_id !== userId) {
      throw new ForbiddenError('You can only delete your own comments');
    }
    await db.query('UPDATE project_comments SET is_deleted = true, updated_at = NOW() WHERE id = $1 OR parent_id = $1', [commentId]);
    return { success: true, commentCount: await countComments(comment.project_id) };
  });

  server.post('/projects/:projectId/share', signedIn, async (request) => {
    const { projectId } = ProjectParams.parse(request.params);
    const { platform } = ShareSchema.parse(request.body ?? {});
    const { userId } = request.user;
    const db = getDatabase();
    await getVisibleProject(projectId, userId);

    const shareToken = crypto.randomBytes(16).toString('hex');
    await db.query('INSERT INTO project_shares (project_id, user_id, share_token, is_public) VALUES ($1, $2, $3, true)', [
      projectId,
      userId,
      shareToken,
    ]);
    await saveInteraction(projectId, userId, 'share', { platform: platform || 'copy_link', shareToken });
    return { success: true, shareToken };
  });

  // Copy the project into the user's own, private projects
  server.post('/projects/:projectId/remix', signedIn, async (request) => {
    const { projectId } = ProjectParams.parse(request.params);
    const body = RemixSchema.parse(request.body ?? {});
    const { userId } = request.user;
    const db = getDatabase();
    const original = await getVisibleProject(projectId, userId);
    const answer = (remixProject: { id: string; title: string; collaborators: typeof original.collaborators }, isNew: boolean) => ({
      remixProject,
      originalProject: { id: original.id, title: original.title, user_id: original.user_id, collaborators: original.collaborators },
      isNew,
    });

    // A remix the user has deleted since then does not count
    const existing = await db.query(
      `SELECT p.id, p.title, ${projectCreditsSql} FROM project_remixes r JOIN projects p ON p.id = r.remix_project_id
       WHERE r.original_project_id = $1 AND r.user_id = $2 AND p.deleted_at IS NULL
       ORDER BY r.created_at DESC LIMIT 1`,
      [projectId, userId]
    );
    if (existing.rows[0]) return answer(existing.rows[0], false);

    const remix = await duplicateProject(projectId, userId, `${original.title} (Remix)`.slice(0, 255));
    await db.query(
      'INSERT INTO project_remixes (original_project_id, remix_project_id, user_id, changes_summary, credits) VALUES ($1, $2, $3, $4, $5)',
      [projectId, remix.id, userId, body.changesSummary || null, body.credits || null]
    );
    if (original.user_id !== userId) {
      await createNotification(db, {
        userId: original.user_id,
        type: 'project_remixed',
        data: {
          projectId,
          originalProjectId: projectId,
          originalProjectTitle: original.title,
          remixProjectId: remix.id,
          remixProjectTitle: remix.title,
          remixedByUserId: userId,
          remixedByUsername: await username(request),
        },
      });
    }
    return answer({ id: remix.id, title: remix.title, collaborators: remix.collaborators }, true);
  });

  server.post('/projects/:projectId/report', signedIn, async (request) => {
    const { projectId } = ProjectParams.parse(request.params);
    const { reason } = z.object({ reason: z.string().max(1000).optional() }).parse(request.body ?? {});
    await getVisibleProject(projectId, request.user.userId);
    await saveInteraction(projectId, request.user.userId, 'report', { reason: reason || null });
    return { success: true };
  });

  // Follow / unfollow
  server.post('/users/:userId/follow', signedIn, async (request) => {
    const { userId: targetId } = z.object({ userId: Id }).parse(request.params);
    const { following: wanted } = z.object({ following: z.boolean().optional() }).parse(request.body ?? {});
    const { userId } = request.user;
    const db = getDatabase();
    if (targetId === userId) throw new BadRequestError('Cannot follow yourself');
    if (!(await findUserById(targetId))) throw new NotFoundError('User not found');

    const removed = wanted
      ? 0
      : (await db.query('DELETE FROM user_follows WHERE follower_id = $1 AND following_id = $2', [userId, targetId])).rowCount;
    const following = wanted ?? removed === 0;
    if (following) {
      await db.query('INSERT INTO user_follows (follower_id, following_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, targetId]);
      await createNotificationOnce(
        db,
        {
          userId: targetId,
          type: 'user_followed',
          data: { followerUserId: userId, followerUsername: await username(request) },
        },
        { followerUserId: userId }
      );
    }
    return {
      following,
      isFollowing: following,
      followerCount: await count('user_follows WHERE following_id = $1', [targetId]),
      followingCount: await count('user_follows WHERE follower_id = $1', [targetId]),
    };
  });

  // The user's own activity
  const kinds: ActivityKind[] = ['liked', 'commented', 'shared', 'remixes', 'playlisted', 'collabs'];
  for (const kind of kinds) {
    server.get(`/${kind}`, signedIn, async (request) => {
      const { page, limit } = pageQuery(20).parse(request.query);
      const offset = (page - 1) * limit;
      const { projects, total } = await getActivity(request.user.userId, kind, limit, offset);
      return { projects, pagination: { page, limit, total, hasMore: offset + projects.length < total } };
    });
  }
}

/** Tells visitors apart for a day without keeping their address. */
function visitorMark(request: FastifyRequest): string {
  const day = new Date().toISOString().slice(0, 10);
  return crypto.createHash('sha256').update(`${day}|${request.ip}|${request.headers['user-agent'] || ''}`).digest('hex');
}

async function countPlay(projectId: string, userId: string | null, visitor: string): Promise<number> {
  const db = getDatabase();
  const counted = await db.query(
    `INSERT INTO project_views (project_id, user_id, user_agent)
     SELECT $1, $2::uuid, $3::text WHERE NOT EXISTS (
       SELECT 1 FROM project_views
       WHERE project_id = $1 AND created_at > NOW() - INTERVAL '30 minutes'
         AND (user_id = $2::uuid OR ($2::uuid IS NULL AND user_agent = $3::text))
     )`,
    [projectId, userId, userId ? null : visitor]
  );
  const result = await db.query(
    'UPDATE projects SET play_count = play_count + $2::int WHERE id = $1 RETURNING play_count',
    [projectId, counted.rowCount]
  );
  return result.rows[0].play_count;
}

async function saveInteraction(projectId: string, userId: string, type: string, data: object) {
  await getDatabase().query(
    `INSERT INTO project_interactions (project_id, user_id, interaction_type, data) VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, user_id, interaction_type) DO UPDATE SET data = EXCLUDED.data, created_at = NOW()`,
    [projectId, userId, type, JSON.stringify(data)]
  );
}
