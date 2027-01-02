/**
 * Assets service
 * Handles user file uploads, storage quota, and asset management
 */

import type pg from 'pg';
import { getDatabase } from './database.js';
import { NotFoundError, BadRequestError, ConflictError } from '../utils/errors.js';
import { storageService } from './storage.js';
import { assembleChunks, inBatches, partKeys } from './chunkedUpload.js';
import { looksLikeSound, soundExtension } from '../utils/audioFile.js';
import { logger } from '../utils/logger.js';
import crypto from 'crypto';
import type { UserAsset, UserStorageQuota } from '../types/index.js';

const COLUMNS = `id, user_id, filename, original_filename, file_size, mime_type,
  duration_seconds, storage_key, storage_url, storage_provider,
  storage_bucket, metadata, folder_path, parent_folder_id,
  is_processed, processing_status, processing_error,
  thumbnail_url, waveform_data, created_at, updated_at, processed_at`;

const toAsset = (row: any): UserAsset => ({
  ...row,
  file_size: parseInt(row.file_size),
  duration_seconds: row.duration_seconds ? parseFloat(row.duration_seconds) : undefined,
  metadata: row.metadata || {},
});

type Folder = { id: string; filename: string; parent_folder_id: string | null };
export type MoveRefusal = 'NOT_FOUND' | 'INTO_ITSELF' | 'NAME_TAKEN';
export interface BulkResult<Code = 'NOT_FOUND'> {
  done: string[];
  failed: { id: string; code: Code }[];
}

/** The list and the files of a pack are on screen together: "Kicks" and "kicks" are one folder to a person. */
const sameName = (name: string) => name.normalize('NFC').toLowerCase();
const placeOf = (parentId: string | null, name: string) => `${parentId ?? ''}/${sameName(name)}`;

/**
 * One after another for each member: the room that is left, and the names in a folder, stay true until the change is
 * written. The quota row comes first everywhere, or two of these could wait for each other.
 */
async function alone<T>(userId: string, work: (db: pg.PoolClient, quota: { quota_bytes: string; used_bytes: string }) => Promise<T>): Promise<T> {
  const client = await getDatabase().connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO user_storage_quota (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
    const { rows } = await client.query(
      'SELECT quota_bytes, used_bytes FROM user_storage_quota WHERE user_id = $1 FOR UPDATE', [userId]);
    const result = await work(client, rows[0]);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** All folders of the member. There are few of them, also when there are thousands of sounds. */
async function foldersOf(db: pg.PoolClient, userId: string): Promise<Map<string, Folder>> {
  const { rows } = await db.query<Folder>(
    "SELECT id, filename, parent_folder_id FROM user_assets WHERE user_id = $1 AND mime_type = 'folder'", [userId]);
  return new Map(rows.map((row) => [row.id, row]));
}

/** The folders an item lies in, nearest first. Ends also for old folders that contain each other. */
function foldersAround(folders: Map<string, Folder>, parentId: string | null): Set<string> {
  const around = new Set<string>();
  for (let id = parentId; id && !around.has(id); id = folders.get(id)?.parent_folder_id ?? null) around.add(id);
  return around;
}

const folderGone = () => new NotFoundError('Folder not found', 'FOLDER_GONE');
const nameTaken = () => new ConflictError('A folder of this name is already there', 'NAME_TAKEN');

const insertFolders = (db: pg.PoolClient, userId: string, folders: Folder[]) =>
  db.query(
    `INSERT INTO user_assets
     (id, user_id, filename, original_filename, file_size, mime_type, storage_key, storage_url, parent_folder_id, processing_status, is_processed)
     SELECT id, $1::uuid, name, name, 0, 'folder', 'folders/' || $1::uuid || '/' || id, '/api/folders/' || id, parent, 'completed', true
     FROM unnest($2::uuid[], $3::text[], $4::uuid[]) AS f(id, name, parent)`,
    [userId, folders.map((f) => f.id), folders.map((f) => f.filename), folders.map((f) => f.parent_folder_id)]);

/** $1 and everything in it, of the member $2. UNION drops repeats, so this ends even for folders that contain each other. */
const INSIDE = `WITH RECURSIVE inside AS (
  SELECT id FROM user_assets WHERE id = ANY($1::uuid[]) AND user_id = $2
  UNION
  SELECT a.id FROM user_assets a JOIN inside ON a.parent_folder_id = inside.id WHERE a.user_id = $2
)`;

const FILES_AT_ONCE = 20;
const FILES_MS = 10_000;
/**
 * The records are gone by now, so the answer does not wait for a slow storage until the function is cut off.
 * What is left over then costs nobody anything but disk space.
 */
async function removeFiles(keys: string[]): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    inBatches(keys.length, (i) => storageService.deleteFile(keys[i]), FILES_AT_ONCE), // never throws
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        logger.warn({ files: keys.length }, 'Deleting files takes long; the answer does not wait');
        resolve();
      }, FILES_MS);
    }),
  ]);
  clearTimeout(timer);
}

export const assetsService = {
  /**
   * Get user storage quota
   */
  async getUserQuota(userId: string): Promise<UserStorageQuota> {
    await this.releaseAbandonedUploads(userId);
    const db = getDatabase();
    const result = await db.query(
      `SELECT user_id, quota_bytes, used_bytes
       FROM user_storage_quota
       WHERE user_id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      // Initialize quota for new user
      await db.query(
        `INSERT INTO user_storage_quota (user_id, quota_bytes, used_bytes)
         VALUES ($1, 1073741824, 0)
         ON CONFLICT (user_id) DO NOTHING`,
        [userId]
      );
      
      return {
        user_id: userId,
        quota_bytes: 1073741824,
        used_bytes: 0,
        created_at: new Date(),
        updated_at: new Date(),
      };
    }

    const row = result.rows[0];
    return {
      user_id: row.user_id,
      quota_bytes: parseInt(row.quota_bytes),
      used_bytes: parseInt(row.used_bytes),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  },

  /**
   * An upload reserves its room when it is announced. One that has received nothing for
   * an hour gives it back, unless its file did arrive and only the last step was lost.
   */
  async releaseAbandonedUploads(userId: string): Promise<void> {
    const db = getDatabase();
    const { rows } = await db.query(
      `SELECT id, storage_key FROM user_assets
       WHERE user_id = $1 AND processing_status = 'uploading' AND updated_at < NOW() - INTERVAL '1 hour'
       LIMIT 10`,
      [userId]
    );
    await Promise.all(rows.map(async ({ id, storage_key: storageKey }) => {
      try {
        if (await storageService.hasFile(storageKey)) await this.completeUpload(userId, id);
        else await this.deleteAssets(userId, [id]);
      } catch (error) {
        logger.warn({ err: error, assetId: id }, 'Abandoned upload could not be released');
        await this.touchUpload(id); // in an hour again: else every request waits for a storage that does not answer
      }
    }));
  },

  /** One page of the member's folders and sounds, and how many there are in all. */
  async listUserAssets(
    userId: string,
    { folderPath, parentFolderId, limit = 50, offset = 0 }: { folderPath?: string; parentFolderId?: string; limit?: number; offset?: number } = {}
  ): Promise<{ assets: UserAsset[]; total: number }> {
    const db = getDatabase();
    const from = `FROM user_assets
      WHERE user_id = $1 AND processing_status <> 'uploading'
        AND ($2::text IS NULL OR folder_path = $2) AND ($3::uuid IS NULL OR parent_folder_id = $3)`;
    const which = [userId, folderPath ?? null, parentFolderId ?? null];
    const [page, count] = await Promise.all([
      // With the id, so that no page repeats or leaves out sounds that arrived in the same moment
      db.query(`SELECT ${COLUMNS} ${from} ORDER BY created_at DESC, id LIMIT $4 OFFSET $5`, [...which, limit, offset]),
      db.query<{ total: number }>(`SELECT COUNT(*)::int AS total ${from}`, which),
    ]);
    return { assets: page.rows.map(toAsset), total: count.rows[0].total };
  },

  /**
   * Create upload request (presigned URL)
   */
  async createUploadRequest(
    userId: string,
    filename: string,
    size: number,
    mimeType: string,
    folderPath: string = '/',
    parentFolderId?: string,
    metadata: Record<string, unknown> = {}
  ): Promise<{ assetId: string; uploadId: string; storageKey: string }> {
    const fileExtension = soundExtension(filename);
    if (!fileExtension) throw new BadRequestError('This is not a sound file');
    await this.releaseAbandonedUploads(userId);

    const assetId = crypto.randomUUID();
    // ✅ FIX: Use assetId as filename in storage (easier access, no special characters)
    const storageFilename = `${assetId}${fileExtension}`;
    
    // ✅ FIX: Use same format as storageService.uploadFile for consistency
    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const storageKey = `user-assets/${userId}/${yearMonth}/${assetId}/${storageFilename}`;

    // ✅ CDN: Generate CDN URL using storage service
    let storageUrl = storageService.getCDNUrl(storageKey);
    // ✅ FIX: Ensure URL is clean before storing in database (remove any whitespace/newlines)
    storageUrl = storageUrl.replace(/[\n\r\t\s]+/g, '').trim();

    await alone(userId, async (db, quota) => {
      if (Number(quota.used_bytes) + size > Number(quota.quota_bytes)) {
        throw new BadRequestError('Not enough storage left', 'STORAGE_FULL');
      }
      if (parentFolderId && !(await foldersOf(db, userId)).has(parentFolderId)) throw folderGone();
      await db.query(
        `INSERT INTO user_assets
         (id, user_id, filename, original_filename, file_size, mime_type,
          storage_key, storage_url, folder_path, parent_folder_id, metadata, processing_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'uploading')`,
        [assetId, userId, filename, filename, size, mimeType, storageKey, storageUrl, folderPath, parentFolderId ?? null, metadata]
      );
    });

    return {
      assetId,
      uploadId: assetId, // Same as assetId for now
      storageKey,
    };
  },

  /** A piece arrived: the upload is alive. */
  async touchUpload(assetId: string): Promise<void> {
    await getDatabase().query('UPDATE user_assets SET updated_at = NOW() WHERE id = $1', [assetId]);
  },

  /** Joins the pieces. A file that turns out not to be a sound is removed again. */
  async finishUpload(userId: string, assetId: string): Promise<UserAsset> {
    const asset = await this.getAssetById(userId, assetId);
    if (asset.processing_status === 'completed') return asset;
    let isSound = true;
    try {
      await assembleChunks(assetId, asset.file_size, asset.storage_key, (file) => {
        isSound = looksLikeSound(file);
        if (!isSound) throw new BadRequestError('This is not a sound file');
      });
    } catch (error) {
      if (!isSound) await this.deleteAssets(userId, [assetId]);
      throw error;
    }
    return this.completeUpload(userId, assetId);
  },

  /**
   * Complete upload (mark as uploaded)
   * ✅ FIX: Also update storage_url if it's not set (for client-side CDN uploads)
   */
  async completeUpload(userId: string, assetId: string): Promise<UserAsset> {
    // Verify ownership
    const asset = await this.getAssetById(userId, assetId);

    // ✅ FIX: If storage_url is not set or is a fallback URL, generate CDN URL from storage_key
    let storageUrl = asset.storage_url;
    if (!storageUrl || storageUrl.startsWith('/api/')) {
      // Generate CDN URL from storage_key
      const { storageService } = await import('./storage.js');
      storageUrl = storageService.getCDNUrl(asset.storage_key);
      // Clean URL before storing
      storageUrl = storageUrl.replace(/[\n\r\t\s]+/g, '').trim();
    }

    // Update status and storage_url
    const db = getDatabase();
    await db.query(
      `UPDATE user_assets
       SET processing_status = 'completed', 
           is_processed = true, 
           storage_url = $1,
           updated_at = NOW()
       WHERE id = $2 AND user_id = $3`,
      [storageUrl, assetId, userId]
    );

    return this.getAssetById(userId, assetId);
  },

  /**
   * A sound the viewer may hear: their own, or one its owner uses in a project the
   * viewer may open (published, unlisted, or shared with them). Only the owner's projects count,
   * so nobody can open a sound by naming it in a project of their own.
   */
  async getAudibleAsset(viewerId: string | null, assetId: string): Promise<UserAsset> {
    const result = await getDatabase().query(
      `SELECT a.user_id FROM user_assets a
       WHERE a.id = $1 AND (
         a.user_id = $2::uuid OR EXISTS (
           SELECT 1 FROM projects p
           WHERE p.user_id = a.user_id AND p.deleted_at IS NULL
             AND (p.is_public OR p.is_unlisted OR EXISTS (
               SELECT 1 FROM project_collaborators c
               WHERE c.project_id = p.id AND c.user_id = $2::uuid AND c.is_active
             ) OR EXISTS (
               SELECT 1 FROM studio_sessions s
               JOIN studio_session_members sm ON sm.session_id=s.id AND sm.left_at IS NULL
               JOIN users u ON u.id=sm.user_id AND u.is_active
               JOIN users host ON host.id=s.owner_id AND host.is_active
               WHERE s.id=p.studio_session_id AND s.project_id=p.id AND s.owner_id=p.user_id
                 AND sm.user_id=$2::uuid AND s.ended_at IS NULL
             ))
             AND strpos(p.project_data::text, a.id::text) > 0
         )
       )`,
      [assetId, viewerId]
    );
    if (result.rows.length === 0) throw new NotFoundError('Asset not found');
    return this.getAssetById(result.rows[0].user_id, assetId);
  },

  /**
   * What deleting these would take away, folders with everything in them: how many sounds, how much room, and the
   * member's projects that would fall silent. Those in the trash too, since they can be taken back.
   */
  async getUsage(userId: string, ids: string[]): Promise<{ sounds: number; bytes: number; projects: { id: string; title: string; inTrash: boolean }[] }> {
    const db = getDatabase();
    const { rows: items } = await db.query<{ id: string; file_size: string }>(
      `${INSIDE} SELECT id, file_size FROM user_assets
       WHERE id IN (SELECT id FROM inside) AND mime_type <> 'folder' AND processing_status <> 'uploading'`,
      [ids, userId]
    );
    if (!items.length) return { sounds: 0, bytes: 0, projects: [] };
    // Every project is read once, however many sounds are asked for
    const { rows: projects } = await db.query(
      `SELECT id, title, deleted_at IS NOT NULL AS "inTrash" FROM projects
       WHERE user_id = $1 AND EXISTS (
         SELECT 1 FROM regexp_matches(project_data::text, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') AS named(id)
         WHERE named.id[1] = ANY($2::text[])
       )
       ORDER BY deleted_at IS NOT NULL, updated_at DESC`,
      [userId, items.map((item) => item.id)]
    );
    return { sounds: items.length, bytes: items.reduce((sum, item) => sum + Number(item.file_size), 0), projects };
  },

  /**
   * Get asset by ID
   */
  async getAssetById(userId: string, assetId: string): Promise<UserAsset> {
    const { rows } = await getDatabase().query(
      `SELECT ${COLUMNS} FROM user_assets WHERE id = $1 AND user_id = $2`, [assetId, userId]);
    if (rows.length === 0) throw new NotFoundError('Asset not found');
    return toAsset(rows[0]);
  },

  /** Deletes sounds, and folders with everything in them. The trigger on the table gives the room back. */
  async deleteAssets(userId: string, ids: string[]): Promise<BulkResult> {
    const gone = await alone(userId, async (db) => (await db.query<
      { id: string; mime_type: string; file_size: string; storage_key: string; processing_status: string }
    >(
      `${INSIDE} DELETE FROM user_assets WHERE id IN (SELECT id FROM inside)
       RETURNING id, mime_type, file_size, storage_key, processing_status`,
      [ids, userId]
    )).rows);
    await removeFiles(gone.filter((item) => item.mime_type !== 'folder').flatMap((item) => [
      item.storage_key,
      ...(item.processing_status === 'uploading' ? partKeys(item.id, Number(item.file_size)) : []),
    ]));
    const deleted = new Set(gone.map((item) => item.id));
    return {
      done: ids.filter((id) => deleted.has(id)),
      failed: ids.filter((id) => !deleted.has(id)).map((id) => ({ id, code: 'NOT_FOUND' })),
    };
  },

  async renameAsset(userId: string, assetId: string, newName: string): Promise<UserAsset> {
    await alone(userId, async (db) => {
      const folders = await foldersOf(db, userId);
      const folder = folders.get(assetId);
      const taken = folder && [...folders.values()].some((other) => other.id !== assetId
        && placeOf(other.parent_folder_id, other.filename) === placeOf(folder.parent_folder_id, newName));
      if (taken) throw nameTaken();
      await db.query('UPDATE user_assets SET filename = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3', [newName, assetId, userId]);
    });
    return this.getAssetById(userId, assetId);
  },

  /** Moves sounds and folders into a folder, or out of every folder. What cannot go there does not stop the others. */
  async moveAssets(userId: string, ids: string[], parentFolderId: string | null): Promise<BulkResult<MoveRefusal>> {
    return alone(userId, async (db) => {
      const folders = await foldersOf(db, userId);
      if (parentFolderId && !folders.has(parentFolderId)) throw folderGone();
      const { rows } = await db.query<{ id: string; parent_folder_id: string | null }>(
        'SELECT id, parent_folder_id FROM user_assets WHERE id = ANY($1::uuid[]) AND user_id = $2', [ids, userId]);
      const items = new Map(rows.map((row) => [row.id, row]));
      const asked = new Set(ids);
      const around = foldersAround(folders, parentFolderId);
      const names = new Set([...folders.values()]
        .filter((folder) => folder.parent_folder_id === parentFolderId && !asked.has(folder.id))
        .map((folder) => sameName(folder.filename)));
      const result: BulkResult<MoveRefusal> = { done: [], failed: [] };
      const moving: string[] = [];
      for (const id of ids) {
        const item = items.get(id);
        const folder = folders.get(id);
        const refuse = (code: MoveRefusal) => result.failed.push({ id, code });
        if (!item) refuse('NOT_FOUND');
        else if (folder && around.has(id)) refuse('INTO_ITSELF');
        // Chosen together with the folder it lies in: it comes along and stays in there
        else if ([...foldersAround(folders, item.parent_folder_id)].some((outer) => asked.has(outer))) result.done.push(id);
        else if (folder && names.has(sameName(folder.filename))) refuse('NAME_TAKEN');
        else {
          if (folder) names.add(sameName(folder.filename));
          moving.push(id);
          result.done.push(id);
        }
      }
      await db.query('UPDATE user_assets SET parent_folder_id = $1, updated_at = NOW() WHERE id = ANY($2::uuid[]) AND user_id = $3',
        [parentFolderId, moving, userId]);
      return result;
    });
  },

  async moveAsset(userId: string, assetId: string, parentFolderId: string | null): Promise<UserAsset> {
    const { failed: [refused] } = await this.moveAssets(userId, [assetId], parentFolderId);
    if (refused?.code === 'INTO_ITSELF') throw new BadRequestError('A folder cannot go into itself', refused.code);
    if (refused?.code === 'NAME_TAKEN') throw nameTaken();
    return this.getAssetById(userId, assetId);
  },

  async createFolder(userId: string, name: string, parentFolderId: string | null): Promise<{ id: string; name: string; parentFolderId: string | null }> {
    const id = crypto.randomUUID();
    await alone(userId, async (db) => {
      const folders = await foldersOf(db, userId);
      if (parentFolderId && !folders.has(parentFolderId)) throw folderGone();
      const place = placeOf(parentFolderId, name);
      if ([...folders.values()].some((folder) => placeOf(folder.parent_folder_id, folder.filename) === place)) throw nameTaken();
      await insertFolders(db, userId, [{ id, filename: name, parent_folder_id: parentFolderId }]);
    });
    return { id, name, parentFolderId };
  },

  /**
   * The folders of a pack, such as ["Drums", "Kicks"]: those that are there already are used, the others are made.
   * @returns the id of the last folder of each path, in the order asked
   */
  async ensureFolders(userId: string, paths: string[][], parentFolderId: string | null): Promise<string[]> {
    return alone(userId, async (db) => {
      const folders = await foldersOf(db, userId);
      if (parentFolderId && !folders.has(parentFolderId)) throw folderGone();
      const there = new Map([...folders.values()].map((folder) => [placeOf(folder.parent_folder_id, folder.filename), folder.id]));
      const made: Folder[] = [];
      const ends = paths.map((path) => path.reduce<string | null>((parent, name) => {
        const place = placeOf(parent, name);
        if (!there.has(place)) {
          const id = crypto.randomUUID();
          made.push({ id, filename: name, parent_folder_id: parent });
          there.set(place, id);
        }
        return there.get(place)!;
      }, parentFolderId) as string);
      if (made.length) await insertFolders(db, userId, made);
      return ends;
    });
  },

  /**
   * List user folders
   */
  async listUserFolders(userId: string, parentFolderId?: string): Promise<any[]> {
    const db = getDatabase();
    let query = `
      SELECT id, filename as name, folder_path, parent_folder_id, created_at, updated_at
      FROM user_assets
      WHERE user_id = $1 AND mime_type = 'folder'
    `;
    const params: any[] = [userId];
    
    if (parentFolderId) {
      query += ` AND parent_folder_id = $2`;
      params.push(parentFolderId);
    } else {
      query += ` AND (parent_folder_id IS NULL OR parent_folder_id NOT IN (SELECT id FROM user_assets WHERE user_id = $1 AND mime_type = 'folder'))`;
    }
    
    query += ` ORDER BY filename ASC`;
    
    const result = await db.query(query, params);
    return result.rows.map(row => ({
      id: row.id,
      name: row.name,
      folderPath: row.folder_path,
      parentFolderId: row.parent_folder_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  },
};

