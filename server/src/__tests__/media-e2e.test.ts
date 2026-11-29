/**
 * DAWG Media & Community End-to-End Integration Test Suite
 *
 * Tests the live backend API (http://localhost:3001) across:
 * 1. Health & seeded community accounts login
 * 2. Ephemeral producer registration & project creation/publishing
 * 3. Public feed, sorting (recent/popular/trending), following feed & trending timeframes
 * 4. Real interactions: like/unlike, comment + nested reply, share, remix, follow/unfollow
 * 5. Real notifications: creation on interactions, unread badge count, mark read, mark all read, delete
 * 6. Full cleanup of ephemeral test entities so seeded data remains pristine
 *
 * Run with: npm run test:media
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getDatabase, closeDatabase } from '../services/database.js';

const API_BASE = process.env.TEST_API_URL || 'http://localhost:3001';

async function api<T = any>(
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<{ status: number; data: T }> {
  const { token, headers, ...rest } = options;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

describe('DAWG Media & Community Live E2E', () => {
  const runSuffix = Date.now().toString(36);
  const ephemeralEmail = `e2e_${runSuffix}@dawg.studio`;
  const ephemeralUsername = `e2e_wolf_${runSuffix}`;
  const ephemeralPassword = 'DawgTest123!';

  let kurtToken = '';
  let kurtUserId = '';
  let ephemeralToken = '';
  let ephemeralUserId = '';
  let publishedProjectId = '';
  let parentCommentId = '';
  let remixProjectId = '';

  beforeAll(async () => {
    // 0. Ensure backend is reachable
    const health = await api('/health');
    expect(health.status).toBe(200);
    expect(health.data.status).toBe('ok');

    // 1. Login as seeded producer @kurt_808
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'kurt@dawg.studio',
        password: 'DawgTest123!',
      }),
    });
    expect(login.status).toBe(200);
    expect(login.data.accessToken).toBeTruthy();
    kurtToken = login.data.accessToken;
    kurtUserId = login.data.user.id;

    // 2. Register an ephemeral producer for write/publish/interaction testing
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: ephemeralEmail,
        username: ephemeralUsername,
        password: ephemeralPassword,
        displayName: `Test Producer ${runSuffix}`,
      }),
    });
    expect(reg.status).toBe(200);
    expect(reg.data.accessToken).toBeTruthy();
    ephemeralToken = reg.data.accessToken;
    ephemeralUserId = reg.data.user.id;
  });

  afterAll(async () => {
    // Clean up ephemeral test records so only clean seeded producers remain
    try {
      const db = getDatabase();
      if (remixProjectId) {
        await db.query('DELETE FROM projects WHERE id = $1', [remixProjectId]);
      }
      if (publishedProjectId) {
        await db.query('DELETE FROM projects WHERE id = $1', [publishedProjectId]);
      }
      if (ephemeralUserId) {
        await db.query(
          `DELETE FROM notifications WHERE user_id = $1 OR data->>'likedByUserId' = $2 OR data->>'commentedByUserId' = $2 OR data->>'followerUserId' = $2 OR data->>'remixedByUserId' = $2`,
          [ephemeralUserId, ephemeralUserId]
        );
        await db.query('DELETE FROM users WHERE id = $1', [ephemeralUserId]);
      }
    } finally {
      await closeDatabase();
    }
  });

  it('returns seeded producers and playable preview projects in public feed', async () => {
    const res = await api('/api/feed?sort=recent&filter=all&limit=20', { token: kurtToken });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data.projects)).toBe(true);
    expect(res.data.projects.length).toBeGreaterThanOrEqual(6);

    const gece = res.data.projects.find((p: any) => p.title === 'Gece Vardiyası');
    expect(gece).toBeDefined();
    expect(gece.previewAudioUrl).toContain('/audio/previews/gece-vardiyasi.wav');
    expect(gece.author.username).toBe('kurt_808');
    expect(gece.stats.likes).toBeGreaterThan(0);
    expect(gece.stats.comments).toBeGreaterThan(0);
  });

  it('supports popular, trending, and following feed modes + trending timeframes', async () => {
    const popular = await api('/api/feed?sort=popular&filter=all', { token: kurtToken });
    expect(popular.status).toBe(200);
    expect(popular.data.projects.length).toBeGreaterThan(0);

    const following = await api('/api/feed?sort=recent&filter=following', { token: kurtToken });
    expect(following.status).toBe(200);
    expect(following.data.projects.length).toBeGreaterThan(0);
    // Every project in following feed must be from an author kurt follows
    for (const p of following.data.projects) {
      expect(p.author.isFollowing).toBe(true);
    }

    for (const period of ['24h', '7d', '30d', 'all']) {
      const trending = await api(`/api/feed/trending?period=${period}&limit=10`, { token: kurtToken });
      expect(trending.status).toBe(200);
      expect(Array.isArray(trending.data.projects)).toBe(true);
      expect(trending.data.projects.length).toBeGreaterThan(0);
    }
  });

  it('creates and publishes a new project and exposes it in the live feed', async () => {
    const created = await api('/api/projects', {
      method: 'POST',
      token: ephemeralToken,
      body: JSON.stringify({
        title: `E2E Gece Beat ${runSuffix}`,
        description: 'Automated E2E publish test beat',
        bpm: 138,
        keySignature: 'G Minor',
        isPublic: true,
        projectData: {
          metadata: { version: '1.0.0', bpm: 138, time_signature: '4/4' },
          instruments: [],
          patterns: {},
        },
      }),
    });
    expect(created.status).toBe(201);
    publishedProjectId = created.data.project.id;
    expect(publishedProjectId).toBeTruthy();

    const feed = await api('/api/feed?sort=recent&filter=all&limit=20', { token: kurtToken });
    expect(feed.status).toBe(200);
    const found = feed.data.projects.find((p: any) => p.id === publishedProjectId);
    expect(found).toBeDefined();
    expect(found.author.username).toBe(ephemeralUsername);
  });

  it('handles like/unlike toggle and delivers notification to project owner', async () => {
    const likeRes = await api(`/api/interactions/projects/${publishedProjectId}/like`, {
      method: 'POST',
      token: kurtToken,
    });
    expect(likeRes.status).toBe(200);
    expect(likeRes.data.liked).toBe(true);
    expect(likeRes.data.likeCount).toBe(1);

    // Owner receives project_liked notification with liker username
    const notifs = await api('/api/notifications?unreadOnly=true', { token: ephemeralToken });
    expect(notifs.status).toBe(200);
    const likeNotif = notifs.data.notifications.find(
      (n: any) => n.type === 'project_liked' && n.data?.projectId === publishedProjectId
    );
    expect(likeNotif).toBeDefined();
    expect(likeNotif.data.likedByUsername).toBe('kurt_808');

    // Toggle unlike
    const unlikeRes = await api(`/api/interactions/projects/${publishedProjectId}/like`, {
      method: 'POST',
      token: kurtToken,
    });
    expect(unlikeRes.status).toBe(200);
    expect(unlikeRes.data.liked).toBe(false);
    expect(unlikeRes.data.likeCount).toBe(0);
  });

  it('handles comments, threaded replies, share, and remix end-to-end', async () => {
    // 1. Kurt comments on ephemeral project
    const cRes = await api(`/api/interactions/projects/${publishedProjectId}/comments`, {
      method: 'POST',
      token: kurtToken,
      body: JSON.stringify({ content: 'E2E test yorumu: 808 çok temiz.' }),
    });
    expect(cRes.status).toBe(200);
    parentCommentId = cRes.data.comment.id;
    expect(cRes.data.commentCount).toBe(1);

    // 2. Owner replies to Kurt's comment
    const rRes = await api(`/api/interactions/projects/${publishedProjectId}/comments`, {
      method: 'POST',
      token: ephemeralToken,
      body: JSON.stringify({ content: 'Eyvallah, miksini biraz daha açtım.', parentId: parentCommentId }),
    });
    expect(rRes.status).toBe(200);
    expect(rRes.data.comment.parentId).toBe(parentCommentId);

    // 3. Fetch comment tree
    const listRes = await api(`/api/interactions/projects/${publishedProjectId}/comments`);
    expect(listRes.status).toBe(200);
    expect(listRes.data.comments.length).toBe(1);
    expect(listRes.data.comments[0].replies.length).toBe(1);

    // 4. Share project (with null platform like client does)
    const shareRes = await api(`/api/interactions/projects/${publishedProjectId}/share`, {
      method: 'POST',
      token: kurtToken,
      body: JSON.stringify({ platform: null }),
    });
    expect(shareRes.status).toBe(200);
    expect(shareRes.data.success).toBe(true);

    // 5. Remix project
    const remixRes = await api(`/api/interactions/projects/${publishedProjectId}/remix`, {
      method: 'POST',
      token: kurtToken,
      body: JSON.stringify({ changesSummary: 'E2E remix test', credits: 'Orig by E2E' }),
    });
    expect(remixRes.status).toBe(200);
    expect(remixRes.data.isNew).toBe(true);
    remixProjectId = remixRes.data.remixProject.id;
    expect(remixProjectId).toBeTruthy();
  });

  it('handles follow/unfollow and notification read/delete lifecycle', async () => {
    // Follow ephemeral user as kurt
    const followRes = await api(`/api/interactions/users/${ephemeralUserId}/follow`, {
      method: 'POST',
      token: kurtToken,
    });
    expect(followRes.status).toBe(200);
    expect(followRes.data.isFollowing).toBe(true);
    expect(followRes.data.followerCount).toBe(1);

    // Ephemeral user checks notifications, marks one read, marks all read, deletes one
    const notifs = await api('/api/notifications', { token: ephemeralToken });
    expect(notifs.status).toBe(200);
    expect(notifs.data.notifications.length).toBeGreaterThanOrEqual(3);
    expect(notifs.data.unreadCount).toBeGreaterThanOrEqual(3);

    const firstId = notifs.data.notifications[0].id;
    const markOne = await api(`/api/notifications/${firstId}/read`, {
      method: 'PUT',
      token: ephemeralToken,
    });
    expect(markOne.status).toBe(200);

    const markAll = await api('/api/notifications/read-all', {
      method: 'PUT',
      token: ephemeralToken,
    });
    expect(markAll.status).toBe(200);

    const delOne = await api(`/api/notifications/${firstId}`, {
      method: 'DELETE',
      token: ephemeralToken,
    });
    expect(delOne.status).toBe(200);

    // Unfollow
    const unfollowRes = await api(`/api/interactions/users/${ephemeralUserId}/follow`, {
      method: 'POST',
      token: kurtToken,
    });
    expect(unfollowRes.status).toBe(200);
    expect(unfollowRes.data.isFollowing).toBe(false);
    expect(unfollowRes.data.followerCount).toBe(0);
  });
});
