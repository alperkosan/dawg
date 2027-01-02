/**
 * Media queries: the feed, trending and the user's own activity all return the
 * same project card, so they share one SELECT.
 */

import { getDatabase } from './database.js';
import { canAccessProject, projectCreditsSql } from './projects.js';
import { NotFoundError } from '../utils/errors.js';
import type { Project } from '../types/index.js';

export type ActivityKind = 'liked' | 'commented' | 'shared' | 'remixes' | 'playlisted' | 'collabs';
export type FeedSort = 'recent' | 'popular' | 'trending';
export type TrendingPeriod = '24h' | '7d' | '30d' | 'all';

const PERIOD_HOURS: Record<TrendingPeriod, number> = { '24h': 24, '7d': 168, '30d': 720, all: 24 * 365 * 100 };

/** $1 is always the viewer (null for a visitor), $2 what is searched for. */
const ACTIVITY_SOURCE: Record<ActivityKind, string> = {
  collabs: `SELECT c.project_id, MAX(c.credited_at) AS at
    FROM project_credits c JOIN projects song ON song.id = c.project_id
    JOIN users musician ON musician.id = c.user_id AND musician.is_active
    WHERE song.is_public AND (c.user_id = $1 OR song.user_id = $1)
    GROUP BY c.project_id`,
  liked: 'SELECT project_id, created_at AS at FROM project_likes WHERE user_id = $1',
  commented:
    'SELECT project_id, MAX(created_at) AS at FROM project_comments WHERE user_id = $1 AND is_deleted = false GROUP BY project_id',
  shared: 'SELECT project_id, MAX(created_at) AS at FROM project_shares WHERE user_id = $1 GROUP BY project_id',
  remixes:
    'SELECT original_project_id AS project_id, MAX(created_at) AS at FROM project_remixes WHERE user_id = $1 GROUP BY original_project_id',
  playlisted: `SELECT pp.project_id, MAX(pp.created_at) AS at FROM playlist_projects pp
    JOIN playlists pl ON pl.id = pp.playlist_id WHERE pl.user_id = $1 GROUP BY pp.project_id`,
};

/** Everything a card shows in words; "collab" finds what was made together. */
const SEARCH = `(
  p.title ILIKE $2 OR p.description ILIKE $2 OR p.key_signature ILIKE $2 OR (p.bpm::float || ' bpm') ILIKE $2
  OR '@' || u.username ILIKE $2 OR u.display_name ILIKE $2
  OR EXISTS (
    SELECT 1 FROM project_credits c JOIN users musician ON musician.id = c.user_id AND musician.is_active
    WHERE c.project_id = p.id AND c.user_id <> p.user_id
      AND ('@' || musician.username ILIKE $2 OR musician.display_name ILIKE $2 OR LOWER($2) = '%collab%')))`;

interface CardQuery {
  viewerId: string | null;
  search?: string;
  where: string;
  orderBy: string;
  join?: string;
  periodHours?: number;
  limit: number;
  offset: number;
}

async function queryCards(options: CardQuery): Promise<{ projects: ReturnType<typeof toCard>[]; total: number }> {
  const db = getDatabase();
  const search = `%${(options.search ?? '').replace(/[\\%_]/g, '\\$&')}%`;
  const from = `FROM projects p JOIN users u ON u.id = p.user_id ${options.join || ''}
    WHERE p.deleted_at IS NULL AND ${options.where} ${options.search ? `AND ${SEARCH}` : ''}`;

  const recent = (table: string, column: string) =>
    `(SELECT COUNT(*) FROM ${table} x WHERE x.${column} = p.id AND x.created_at > NOW() - make_interval(hours => $3::int))`;

  const [cards, count] = await Promise.all([
    db.query(
      `SELECT p.*, ${projectCreditsSql} FROM (
         SELECT p.id, p.title, p.description, p.thumbnail_url, p.bpm, p.key_signature, p.time_signature,
                p.is_public, p.is_unlisted, p.play_count, p.created_at, p.updated_at,
                p.preview_audio_url, p.preview_audio_duration, p.preview_audio_status,
                u.id AS user_id, u.username, u.display_name, u.avatar_url,
                ${options.join ? 'activity.at' : 'NULL::timestamp'} AS activity_at,
                (SELECT COUNT(*) FROM project_likes x WHERE x.project_id = p.id)::int AS like_count,
                (SELECT COUNT(*) FROM project_comments x WHERE x.project_id = p.id AND x.is_deleted = false)::int AS comment_count,
                (SELECT COUNT(*) FROM project_remixes x WHERE x.original_project_id = p.id)::int AS remix_count,
                (SELECT COUNT(*) FROM project_views x WHERE x.project_id = p.id)::int AS view_count,
                EXISTS (SELECT 1 FROM project_likes x WHERE x.project_id = p.id AND x.user_id = $1::uuid) AS is_liked, $2::text AS search,
                EXISTS (SELECT 1 FROM user_follows x WHERE x.following_id = u.id AND x.follower_id = $1::uuid) AS is_following,
                (${recent('project_likes', 'project_id')} * 2 + ${recent('project_comments', 'project_id')} * 3 +
                 ${recent('project_remixes', 'original_project_id')} * 4 + ${recent('project_views', 'project_id')} * 0.5)::float AS trending_score
         ${from}
       ) p
       ORDER BY ${options.orderBy}, id
       LIMIT $4 OFFSET $5`,
      [options.viewerId, search, options.periodHours ?? 24, options.limit, options.offset]
    ),
    db.query(`SELECT COUNT(*)::int AS total, $1::uuid AS viewer, $2::text AS search ${from}`, [options.viewerId, search]),
  ]);

  return { projects: cards.rows.map(toCard), total: count.rows[0]?.total ?? 0 };
}

function toCard(row: any) {
  return {
    id: row.id,
    collaborators: row.collaborators,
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
      isFollowing: row.is_following,
    },
    stats: {
      likes: row.like_count,
      comments: row.comment_count,
      remixes: row.remix_count,
      views: Math.max(row.view_count, row.play_count || 0),
    },
    isLiked: row.is_liked,
    trendingScore: row.trending_score,
  };
}

const FEED_ORDER: Record<FeedSort, string> = {
  recent: 'created_at DESC',
  popular: 'like_count DESC, view_count DESC, play_count DESC, created_at DESC',
  trending: 'trending_score DESC, like_count DESC, created_at DESC',
};

export function getFeed(options: {
  viewerId: string | null;
  sort: FeedSort;
  followingOnly: boolean;
  search?: string;
  limit: number;
  offset: number;
}) {
  return queryCards({
    ...options,
    where: options.followingOnly
      ? 'p.is_public = true AND p.user_id IN (SELECT following_id FROM user_follows WHERE follower_id = $1::uuid)'
      : 'p.is_public = true',
    orderBy: FEED_ORDER[options.sort],
  });
}

export function getTrending(viewerId: string | null, period: TrendingPeriod, limit: number) {
  return queryCards({
    viewerId,
    where: 'p.is_public = true',
    orderBy: FEED_ORDER.trending,
    periodHours: PERIOD_HOURS[period],
    limit,
    offset: 0,
  });
}

/** Projects the user liked, commented on, shared, remixed or put in a playlist. */
export function getActivity(userId: string, kind: ActivityKind, limit: number, offset: number) {
  return queryCards({
    viewerId: userId,
    join: `JOIN (${ACTIVITY_SOURCE[kind]}) activity ON activity.project_id = p.id`,
    where: '(p.is_public = true OR p.user_id = $1::uuid)',
    orderBy: 'activity_at DESC',
    limit,
    offset,
  });
}

/**
 * What is needed of the project to react to it, if this person may see it. A private project answers
 * exactly like a missing one, so its existence does not leak. The contents, often megabytes, stay where they are.
 */
export async function getVisibleProject(projectId: string, userId: string | null) {
  const { rows } = (await canAccessProject(userId, projectId))
    ? await getDatabase().query<Pick<Project, 'id' | 'user_id' | 'title' | 'play_count' | 'collaborators'>>(
      `SELECT p.id, p.user_id, p.title, p.play_count, ${projectCreditsSql} FROM projects p WHERE p.id = $1 AND p.deleted_at IS NULL`,
      [projectId])
    : { rows: [] };
  if (!rows[0]) throw new NotFoundError('Project not found');
  return rows[0];
}
