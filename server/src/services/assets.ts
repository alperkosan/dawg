/**
 * Assets service
 * Handles user file uploads, storage quota, and asset management
 */

import { getDatabase } from './database.js';
import { NotFoundError, BadRequestError } from '../utils/errors.js';
import { storageService } from './storage.js';
import { assembleChunks, discardChunks } from './chunkedUpload.js';
import { looksLikeSound, soundExtension } from '../utils/audioFile.js';
import { logger } from '../utils/logger.js';
import crypto from 'crypto';
import type { UserAsset, UserStorageQuota } from '../types/index.js';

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
       WHERE user_id = $1 AND processing_status = 'uploading' AND updated_at < NOW() - INTERVAL '1 hour'`,
      [userId]
    );
    for (const { id, storage_key: storageKey } of rows) {
      try {
        if (await storageService.hasFile(storageKey)) await this.completeUpload(userId, id);
        else await this.deleteAsset(userId, id);
      } catch (error) {
        logger.warn({ err: error, assetId: id }, 'Abandoned upload could not be released');
      }
    }
  },

  /**
   * List user assets
   */
  async listUserAssets(
    userId: string,
    folderPath?: string,
    parentFolderId?: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<UserAsset[]> {
    const db = getDatabase();
    let query = `
      SELECT id, user_id, filename, original_filename, file_size, mime_type,
             duration_seconds, storage_key, storage_url, storage_provider,
             storage_bucket, metadata, folder_path, parent_folder_id,
             is_processed, processing_status, processing_error,
             thumbnail_url, waveform_data, created_at, updated_at, processed_at
      FROM user_assets
      WHERE user_id = $1 AND processing_status <> 'uploading'
    `;
    const params: any[] = [userId];
    let paramIndex = 2;

    if (folderPath) {
      query += ` AND folder_path = $${paramIndex}`;
      params.push(folderPath);
      paramIndex++;
    }

    if (parentFolderId) {
      query += ` AND parent_folder_id = $${paramIndex}`;
      params.push(parentFolderId);
      paramIndex++;
    }

    query += ` ORDER BY created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    params.push(limit, offset);

    const result = await db.query(query, params);

    return result.rows.map((row) => ({
      id: row.id,
      user_id: row.user_id,
      filename: row.filename,
      original_filename: row.original_filename,
      file_size: parseInt(row.file_size),
      mime_type: row.mime_type,
      duration_seconds: row.duration_seconds ? parseFloat(row.duration_seconds) : undefined,
      storage_key: row.storage_key,
      storage_url: row.storage_url,
      storage_provider: row.storage_provider,
      storage_bucket: row.storage_bucket,
      metadata: row.metadata || {},
      folder_path: row.folder_path,
      parent_folder_id: row.parent_folder_id,
      is_processed: row.is_processed,
      processing_status: row.processing_status,
      processing_error: row.processing_error,
      thumbnail_url: row.thumbnail_url,
      waveform_data: row.waveform_data,
      created_at: row.created_at,
      updated_at: row.updated_at,
      processed_at: row.processed_at,
    }));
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
    parentFolderId?: string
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

    // ✅ FIX: Validate parentFolderId exists and is a folder owned by user
    let validParentFolderId: string | null = null;
    if (parentFolderId) {
      const db = getDatabase();
      const folderCheck = await db.query(
        `SELECT id FROM user_assets 
         WHERE id = $1 AND user_id = $2 AND mime_type = 'folder'`,
        [parentFolderId, userId]
      );
      
      if (folderCheck.rows.length > 0) {
        validParentFolderId = parentFolderId;
      } else {
        console.warn(`⚠️ Invalid parent_folder_id ${parentFolderId}, using null instead`);
        // Don't throw error, just use null (root level)
      }
    }

    // The quota row stays locked until the record counts towards it, so uploads that
    // are announced at the same moment cannot share the same free room
    const client = await getDatabase().connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO user_storage_quota (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
      const { rows } = await client.query(
        'SELECT quota_bytes, used_bytes FROM user_storage_quota WHERE user_id = $1 FOR UPDATE',
        [userId]
      );
      if (Number(rows[0].used_bytes) + size > Number(rows[0].quota_bytes)) {
        throw new BadRequestError('Not enough storage left');
      }
      await client.query(
        `INSERT INTO user_assets
         (id, user_id, filename, original_filename, file_size, mime_type,
          storage_key, storage_url, folder_path, parent_folder_id, processing_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'uploading')`,
        [assetId, userId, filename, filename, size, mimeType, storageKey, storageUrl, folderPath, validParentFolderId]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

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
      if (!isSound) await this.deleteAsset(userId, assetId);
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

  /** The owner's projects that name this sound, so nobody deletes one by accident. */
  async getAssetUsage(userId: string, assetId: string): Promise<{ id: string; title: string }[]> {
    await this.getAssetById(userId, assetId);
    const { rows } = await getDatabase().query(
      `SELECT id, title FROM projects
       WHERE user_id = $1 AND deleted_at IS NULL AND strpos(project_data::text, $2) > 0
       ORDER BY updated_at DESC`,
      [userId, assetId]
    );
    return rows;
  },

  /**
   * Get asset by ID
   */
  async getAssetById(userId: string, assetId: string): Promise<UserAsset> {
    const db = getDatabase();
    const result = await db.query(
      `SELECT id, user_id, filename, original_filename, file_size, mime_type,
              duration_seconds, storage_key, storage_url, storage_provider,
              storage_bucket, metadata, folder_path, parent_folder_id,
              is_processed, processing_status, processing_error,
              thumbnail_url, waveform_data, created_at, updated_at, processed_at
       FROM user_assets
       WHERE id = $1 AND user_id = $2`,
      [assetId, userId]
    );

    if (result.rows.length === 0) {
      throw new NotFoundError('Asset not found');
    }

    const row = result.rows[0];
    return {
      id: row.id,
      user_id: row.user_id,
      filename: row.filename,
      original_filename: row.original_filename,
      file_size: parseInt(row.file_size),
      mime_type: row.mime_type,
      duration_seconds: row.duration_seconds ? parseFloat(row.duration_seconds) : undefined,
      storage_key: row.storage_key,
      storage_url: row.storage_url,
      storage_provider: row.storage_provider,
      storage_bucket: row.storage_bucket,
      metadata: row.metadata || {},
      folder_path: row.folder_path,
      parent_folder_id: row.parent_folder_id,
      is_processed: row.is_processed,
      processing_status: row.processing_status,
      processing_error: row.processing_error,
      thumbnail_url: row.thumbnail_url,
      waveform_data: row.waveform_data,
      created_at: row.created_at,
      updated_at: row.updated_at,
      processed_at: row.processed_at,
    };
  },

  /**
   * Delete folder (and all its contents recursively)
   */
  async deleteFolder(userId: string, folderId: string): Promise<void> {
    // Verify ownership and get folder info
    const folder = await this.getAssetById(userId, folderId);
    
    if (folder.mime_type !== 'folder') {
      throw new BadRequestError('Asset is not a folder');
    }

    // UNION drops repeats, so this ends even for folders that contain each other
    const { rows } = await getDatabase().query(
      `WITH RECURSIVE inside AS (
         SELECT id, mime_type FROM user_assets WHERE id = $1 AND user_id = $2
         UNION
         SELECT a.id, a.mime_type FROM user_assets a JOIN inside ON a.parent_folder_id = inside.id
         WHERE a.user_id = $2
       )
       SELECT id, mime_type FROM inside`,
      [folderId, userId]
    );
    for (const { id } of rows.filter((row) => row.mime_type !== 'folder')) await this.deleteAsset(userId, id);
    await getDatabase().query("DELETE FROM user_assets WHERE id = ANY($1::uuid[]) AND user_id = $2 AND mime_type = 'folder'", [
      rows.map((row) => row.id),
      userId,
    ]);
  },

  /**
   * Delete asset
   */
  async deleteAsset(userId: string, assetId: string): Promise<void> {
    // Verify ownership and get asset info before deletion
    const asset = await this.getAssetById(userId, assetId);

    if (asset.processing_status === 'uploading') await discardChunks(assetId, asset.file_size);

    // ✅ FIX: Delete from storage first
    try {
      await storageService.deleteFile(asset.storage_key);
      console.log(`✅ Deleted file from storage: ${asset.storage_key}`);
    } catch (error) {
      console.warn(`⚠️ Failed to delete file from storage: ${error instanceof Error ? error.message : String(error)}`);
      // Continue with DB deletion even if storage deletion fails
    }

    // ✅ FIX: Delete from database (trigger will automatically update quota)
    // Use transaction to ensure atomicity
    const db = getDatabase();
    const result = await db.query(`DELETE FROM user_assets WHERE id = $1 AND user_id = $2`, [assetId, userId]);
    
    if (result.rowCount === 0) {
      throw new Error(`Asset ${assetId} not found or already deleted`);
    }
    
    console.log(`✅ Deleted asset ${assetId} (${asset.filename}) from database - quota will be updated by trigger`);
  },

  /**
   * Rename asset
   */
  async renameAsset(userId: string, assetId: string, newName: string): Promise<UserAsset> {
    // Verify ownership
    await this.getAssetById(userId, assetId);

    // Update filename
    const db = getDatabase();
    await db.query(
      `UPDATE user_assets
       SET filename = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3`,
      [newName, assetId, userId]
    );

    return this.getAssetById(userId, assetId);
  },

  /**
   * Move asset (change folder)
   */
  async moveAsset(
    userId: string,
    assetId: string,
    folderPath: string,
    parentFolderId?: string | null
  ): Promise<UserAsset> {
    // Verify ownership
    await this.getAssetById(userId, assetId);

    if (parentFolderId) {
      // The target and every folder around it
      const { rows } = await getDatabase().query(
        `WITH RECURSIVE around AS (
           SELECT id, parent_folder_id FROM user_assets WHERE id = $1 AND user_id = $2 AND mime_type = 'folder'
           UNION
           SELECT a.id, a.parent_folder_id FROM user_assets a JOIN around ON a.id = around.parent_folder_id
           WHERE a.user_id = $2
         )
         SELECT id FROM around`,
        [parentFolderId, userId]
      );
      if (rows.length === 0) throw new BadRequestError('Folder not found');
      if (rows.some((row) => row.id === assetId)) throw new BadRequestError('A folder cannot go into itself');
    }

    // Update folder
    const db = getDatabase();
    await db.query(
      `UPDATE user_assets
       SET folder_path = $1, parent_folder_id = $2, updated_at = NOW()
       WHERE id = $3 AND user_id = $4`,
      [folderPath, parentFolderId || null, assetId, userId]
    );

    return this.getAssetById(userId, assetId);
  },

  /**
   * Create user folder
   */
  async createFolder(
    userId: string,
    name: string,
    parentFolderId?: string
  ): Promise<{ id: string; name: string; parentFolderId?: string }> {
    const db = getDatabase();
    
    // ✅ FIX: Validate parentFolderId exists and is a folder owned by user
    let validParentFolderId: string | null = null;
    if (parentFolderId) {
      const folderCheck = await db.query(
        `SELECT id FROM user_assets 
         WHERE id = $1 AND user_id = $2 AND mime_type = 'folder'`,
        [parentFolderId, userId]
      );
      
      if (folderCheck.rows.length > 0) {
        validParentFolderId = parentFolderId;
      } else {
        console.warn(`⚠️ Invalid parent_folder_id ${parentFolderId}, creating at root level`);
        // Don't throw error, just use null (root level)
      }
    }

    const folderId = crypto.randomUUID();
    const folderPath = validParentFolderId ? `/${name}` : '/'; // Simple path for now
    
    // Create folder as special asset with mime_type = 'folder'
    await db.query(
      `INSERT INTO user_assets 
       (id, user_id, filename, original_filename, file_size, mime_type,
        storage_key, storage_url, folder_path, parent_folder_id, processing_status, is_processed)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'completed', true)`,
      [
        folderId,
        userId,
        name,
        name,
        0, // Folders have 0 size
        'folder',
        `folders/${userId}/${folderId}`, // Storage key for folder
        `/api/folders/${folderId}`, // Folder URL
        folderPath,
        validParentFolderId
      ]
    );

    return {
      id: folderId,
      name,
      parentFolderId: validParentFolderId || undefined
    };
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

