/**
 * System Assets Service
 * Manages system assets (DAWG Library) - premium packs, admin-managed assets
 */

import { getDatabase } from './database.js';
import { ConflictError, NotFoundError } from '../utils/errors.js';
import { storageService } from './storage.js';
import { logger } from '../utils/logger.js';
import type { SystemAsset, SystemAssetPack, SystemAssetCategory } from '../types/index.js';
import crypto from 'crypto';

function toPack(row: any): SystemAssetPack {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    coverImageUrl: row.cover_image_url,
    isFree: row.is_free,
    price: row.price ? parseFloat(row.price) : undefined,
    currency: row.currency || 'USD',
    categoryId: row.category_id,
    tags: row.tags || [],
    assetCount: parseInt(row.asset_count) || 0,
    downloadCount: parseInt(row.download_count) || 0,
    isActive: row.is_active,
    isFeatured: row.is_featured,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Counted, not read from asset_count: its trigger misses a sound that moves in from or out to no pack at all
const PACK_COLUMNS = `id, name, slug, description, cover_image_url, is_free, price, currency, category_id, tags,
  (SELECT COUNT(*) FROM system_assets a WHERE a.pack_id = system_asset_packs.id) AS asset_count, download_count,
  is_active, is_featured, created_by, created_at, updated_at`;

/** Writes the given fields of one row and leaves the others as they are. */
async function updateRow(table: string, id: string, columns: Record<string, string>, updates: Record<string, unknown>): Promise<void> {
  const names = Object.keys(columns).filter((name) => updates[name] !== undefined);
  if (!names.length) return;
  await getDatabase().query(
    `UPDATE ${table} SET ${names.map((name, i) => `${columns[name]} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
    [id, ...names.map((name) => updates[name])]
  );
}

/** A slug belongs to one row; the unique index has the last word. */
const slugTaken = (error: { code?: string }) => {
  if (error.code !== '23505') throw error;
  throw new ConflictError('This slug is already in use', 'SLUG_TAKEN');
};

export const systemAssetsService = {
  /**
   * List system assets with filters
   */
  async listAssets(params: {
    categoryId?: string;
    packId?: string;
    tags?: string[];
    bpm?: number;
    keySignature?: string;
    isActive?: boolean;
    isPremium?: boolean;
    isFeatured?: boolean;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ assets: SystemAsset[]; total: number }> {
    const db = getDatabase();
    const {
      categoryId,
      packId,
      tags,
      bpm,
      keySignature,
      isActive, // ✅ FIX: Remove default value - let caller decide
      isPremium,
      isFeatured,
      search,
      limit = 50,
      offset = 0,
    } = params;

    logger.info(`🔍 listAssets called with params: ${JSON.stringify({ isActive, limit, offset, categoryId, packId })}`);

    let query = `
      SELECT 
        id, category_id, name, filename, description,
        storage_key, storage_url, storage_provider,
        file_size, mime_type, bpm, key_signature, time_signature,
        tags, duration_seconds, sample_rate, bit_depth, channels,
        pack_id, pack_name, sort_order,
        is_active, is_premium, is_featured,
        download_count, usage_count, last_used_at,
        version, previous_version_id,
        thumbnail_url, waveform_data, preview_url,
        metadata, created_by, created_at, updated_at
      FROM system_assets
      WHERE 1=1
    `;
    const queryParams: any[] = [];
    let paramIndex = 1;

    // ✅ FIX: Only filter by isActive if explicitly provided
    if (isActive !== undefined) {
      query += ` AND is_active = $${paramIndex}`;
      queryParams.push(isActive);
      paramIndex++;
      logger.info(`✅ Added isActive filter: ${isActive}`);
    } else {
      logger.info(`ℹ️ No isActive filter (showing all assets)`);
    }

    if (categoryId) {
      query += ` AND category_id = $${paramIndex}`;
      queryParams.push(categoryId);
      paramIndex++;
    }

    if (packId) {
      query += ` AND pack_id = $${paramIndex}`;
      queryParams.push(packId);
      paramIndex++;
    }

    if (tags && tags.length > 0) {
      query += ` AND tags && $${paramIndex}::text[]`;
      queryParams.push(tags);
      paramIndex++;
    }

    if (bpm) {
      query += ` AND bpm = $${paramIndex}`;
      queryParams.push(bpm);
      paramIndex++;
    }

    if (keySignature) {
      query += ` AND key_signature = $${paramIndex}`;
      queryParams.push(keySignature);
      paramIndex++;
    }

    if (isPremium !== undefined) {
      query += ` AND is_premium = $${paramIndex}`;
      queryParams.push(isPremium);
      paramIndex++;
    }

    if (isFeatured !== undefined) {
      query += ` AND is_featured = $${paramIndex}`;
      queryParams.push(isFeatured);
      paramIndex++;
    }

    if (search) {
      query += ` AND (
        to_tsvector('english', name || ' ' || COALESCE(description, '')) @@ plainto_tsquery('english', $${paramIndex})
        OR name ILIKE $${paramIndex + 1}
      )`;
      queryParams.push(search, `%${search}%`);
      paramIndex += 2;
    }

    // Get total count - build WHERE clause separately
    let countWhereClause = 'WHERE 1=1';
    const countParams: any[] = [];
    let countParamIndex = 1;
    
    if (isActive !== undefined) {
      countWhereClause += ` AND is_active = $${countParamIndex}`;
      countParams.push(isActive);
      countParamIndex++;
    }
    if (categoryId) {
      countWhereClause += ` AND category_id = $${countParamIndex}`;
      countParams.push(categoryId);
      countParamIndex++;
    }
    if (packId) {
      countWhereClause += ` AND pack_id = $${countParamIndex}`;
      countParams.push(packId);
      countParamIndex++;
    }
    if (tags && tags.length > 0) {
      countWhereClause += ` AND tags && $${countParamIndex}::text[]`;
      countParams.push(tags);
      countParamIndex++;
    }
    if (bpm) {
      countWhereClause += ` AND bpm = $${countParamIndex}`;
      countParams.push(bpm);
      countParamIndex++;
    }
    if (keySignature) {
      countWhereClause += ` AND key_signature = $${countParamIndex}`;
      countParams.push(keySignature);
      countParamIndex++;
    }
    if (isPremium !== undefined) {
      countWhereClause += ` AND is_premium = $${countParamIndex}`;
      countParams.push(isPremium);
      countParamIndex++;
    }
    if (isFeatured !== undefined) {
      countWhereClause += ` AND is_featured = $${countParamIndex}`;
      countParams.push(isFeatured);
      countParamIndex++;
    }
    if (search) {
      countWhereClause += ` AND (
        to_tsvector('english', name || ' ' || COALESCE(description, '')) @@ plainto_tsquery('english', $${countParamIndex})
        OR name ILIKE $${countParamIndex + 1}
      )`;
      countParams.push(search, `%${search}%`);
      countParamIndex += 2;
    }
    
    const countQuery = `SELECT COUNT(*) as count FROM system_assets ${countWhereClause}`;
    const countResult = await db.query(countQuery, countParams);
    const total = countResult.rows && countResult.rows.length > 0 && countResult.rows[0]?.count
      ? parseInt(countResult.rows[0].count, 10)
      : 0;

    // Add ordering and pagination
    query += ` ORDER BY sort_order ASC, name ASC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    queryParams.push(limit, offset);

    logger.info(`📊 Executing query with ${queryParams.length} params`);
    logger.info(`📊 Query: ${query.substring(0, 200)}...`);
    
    const result = await db.query(query, queryParams);
    
    logger.info(`📊 Query result: ${result.rows.length} rows returned`);

    const assets: SystemAsset[] = result.rows.map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      name: row.name,
      filename: row.filename,
      description: row.description,
      storageKey: row.storage_key,
      storageUrl: row.storage_url,
      storageProvider: row.storage_provider,
      fileSize: parseInt(row.file_size),
      mimeType: row.mime_type,
      bpm: row.bpm ? parseInt(row.bpm) : undefined,
      keySignature: row.key_signature,
      timeSignature: row.time_signature || '4/4',
      tags: row.tags || [],
      durationSeconds: row.duration_seconds ? parseFloat(row.duration_seconds) : undefined,
      sampleRate: row.sample_rate ? parseInt(row.sample_rate) : undefined,
      bitDepth: row.bit_depth ? parseInt(row.bit_depth) : undefined,
      channels: row.channels ? parseInt(row.channels) : undefined,
      packId: row.pack_id,
      packName: row.pack_name,
      sortOrder: row.sort_order || 0,
      isActive: row.is_active,
      isPremium: row.is_premium,
      isFeatured: row.is_featured,
      downloadCount: parseInt(row.download_count) || 0,
      usageCount: parseInt(row.usage_count) || 0,
      lastUsedAt: row.last_used_at,
      version: parseInt(row.version) || 1,
      previousVersionId: row.previous_version_id,
      thumbnailUrl: row.thumbnail_url,
      waveformData: row.waveform_data,
      previewUrl: row.preview_url,
      metadata: row.metadata || {},
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    return { assets, total };
  },

  /**
   * Get asset by ID
   */
  async getAssetById(assetId: string): Promise<SystemAsset> {
    const db = getDatabase();
    const result = await db.query(
      `SELECT 
        id, category_id, name, filename, description,
        storage_key, storage_url, storage_provider,
        file_size, mime_type, bpm, key_signature, time_signature,
        tags, duration_seconds, sample_rate, bit_depth, channels,
        pack_id, pack_name, sort_order,
        is_active, is_premium, is_featured,
        download_count, usage_count, last_used_at,
        version, previous_version_id,
        thumbnail_url, waveform_data, preview_url,
        metadata, created_by, created_at, updated_at
      FROM system_assets
      WHERE id = $1`,
      [assetId]
    );

    if (result.rows.length === 0) {
      throw new NotFoundError('System asset not found');
    }

    const row = result.rows[0];
    return {
      id: row.id,
      categoryId: row.category_id,
      name: row.name,
      filename: row.filename,
      description: row.description,
      storageKey: row.storage_key,
      storageUrl: row.storage_url,
      storageProvider: row.storage_provider,
      fileSize: parseInt(row.file_size),
      mimeType: row.mime_type,
      bpm: row.bpm ? parseInt(row.bpm) : undefined,
      keySignature: row.key_signature,
      timeSignature: row.time_signature || '4/4',
      tags: row.tags || [],
      durationSeconds: row.duration_seconds ? parseFloat(row.duration_seconds) : undefined,
      sampleRate: row.sample_rate ? parseInt(row.sample_rate) : undefined,
      bitDepth: row.bit_depth ? parseInt(row.bit_depth) : undefined,
      channels: row.channels ? parseInt(row.channels) : undefined,
      packId: row.pack_id,
      packName: row.pack_name,
      sortOrder: row.sort_order || 0,
      isActive: row.is_active,
      isPremium: row.is_premium,
      isFeatured: row.is_featured,
      downloadCount: parseInt(row.download_count) || 0,
      usageCount: parseInt(row.usage_count) || 0,
      lastUsedAt: row.last_used_at,
      version: parseInt(row.version) || 1,
      previousVersionId: row.previous_version_id,
      thumbnailUrl: row.thumbnail_url,
      waveformData: row.waveform_data,
      previewUrl: row.preview_url,
      metadata: row.metadata || {},
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  /**
   * List asset packs
   */
  async listPacks(params: {
    categoryId?: string;
    isFree?: boolean;
    isActive?: boolean; // ✅ FIX: undefined = show all, true/false = filter
    isFeatured?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<{ packs: SystemAssetPack[]; total: number }> {
    const db = getDatabase();
    const { categoryId, isFree, isActive, isFeatured, limit = 50, offset = 0 } = params;
    // ✅ FIX: Don't default isActive to true - if undefined, show all packs

    logger.info({ categoryId, isFree, isActive, isFeatured, limit, offset }, '📦 [SERVICE] listPacks called with params');

    let query = `
      SELECT ${PACK_COLUMNS}
      FROM system_asset_packs
      WHERE 1=1
    `;
    const queryParams: any[] = [];
    let paramIndex = 1;

    if (isActive !== undefined) {
      query += ` AND is_active = $${paramIndex}`;
      queryParams.push(isActive);
      logger.info({ isActive }, '📦 [SERVICE] Added isActive filter');
      paramIndex++;
    } else {
      logger.info('📦 [SERVICE] No isActive filter - showing all packs');
    }

    if (categoryId) {
      query += ` AND category_id = $${paramIndex}`;
      queryParams.push(categoryId);
      paramIndex++;
    }

    if (isFree !== undefined) {
      query += ` AND is_free = $${paramIndex}`;
      queryParams.push(isFree);
      paramIndex++;
    }

    if (isFeatured !== undefined) {
      query += ` AND is_featured = $${paramIndex}`;
      queryParams.push(isFeatured);
      paramIndex++;
    }

    // ✅ FIX: Get total count with proper WHERE clause
    let countQuery = `SELECT COUNT(*) as count FROM system_asset_packs WHERE 1=1`;
    const countParams: any[] = [];
    let countParamIndex = 1;

    if (isActive !== undefined) {
      countQuery += ` AND is_active = $${countParamIndex}`;
      countParams.push(isActive);
      countParamIndex++;
    }

    if (categoryId) {
      countQuery += ` AND category_id = $${countParamIndex}`;
      countParams.push(categoryId);
      countParamIndex++;
    }

    if (isFree !== undefined) {
      countQuery += ` AND is_free = $${countParamIndex}`;
      countParams.push(isFree);
      countParamIndex++;
    }

    if (isFeatured !== undefined) {
      countQuery += ` AND is_featured = $${countParamIndex}`;
      countParams.push(isFeatured);
      countParamIndex++;
    }

    const countResult = await db.query(countQuery, countParams);
    const total = parseInt(countResult.rows[0]?.count || '0', 10);

    query += ` ORDER BY is_featured DESC, download_count DESC, name ASC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    queryParams.push(limit, offset);

    logger.info({ query, queryParams }, '📦 [SERVICE] Executing query');
    
    const result = await db.query(query, queryParams);
    
    logger.info({ 
      rowCount: result.rows.length, 
      total: result.rows.length,
      sampleRows: result.rows.slice(0, 3).map(r => ({ id: r.id, name: r.name, isActive: r.is_active })) 
    }, '📦 [SERVICE] Query result');

    const packs = result.rows.map(toPack);

    return { packs, total };
  },

  /**
   * Get category by ID
   */
  async getCategoryById(categoryId: string): Promise<SystemAssetCategory | null> {
    const db = getDatabase();
    const result = await db.query(
      `SELECT id, name, slug, description, icon, parent_id, sort_order, created_at, updated_at
       FROM system_asset_categories
       WHERE id = $1`,
      [categoryId]
    );

    if (result.rows.length === 0) {
      return null;
    }

    const row = result.rows[0];
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      icon: row.icon,
      parentId: row.parent_id,
      sortOrder: row.sort_order || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  /**
   * Get pack by ID
   */
  async getPackById(packId: string): Promise<SystemAssetPack | null> {
    const db = getDatabase();
    const result = await db.query(
      `SELECT ${PACK_COLUMNS} FROM system_asset_packs WHERE id = $1`,
      [packId]
    );

    if (result.rows.length === 0) {
      return null;
    }

    return toPack(result.rows[0]);
  },

  /**
   * List categories
   */
  async listCategories(): Promise<SystemAssetCategory[]> {
    const db = getDatabase();
    const result = await db.query(
      `SELECT id, name, slug, description, icon, parent_id, sort_order, created_at, updated_at
       FROM system_asset_categories
       ORDER BY sort_order ASC, name ASC`
    );

    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      icon: row.icon,
      parentId: row.parent_id,
      sortOrder: row.sort_order || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  },

  /**
   * Track asset usage
   */
  async trackUsage(
    assetId: string,
    userId: string,
    usageType: 'loaded' | 'used_in_project' | 'exported',
    projectId?: string
  ): Promise<void> {
    const db = getDatabase();

    // Upsert usage record
    await db.query(
      `INSERT INTO system_asset_usage (asset_id, user_id, project_id, usage_type, usage_count, first_used_at, last_used_at)
       VALUES ($1, $2, $3, $4, 1, NOW(), NOW())
       ON CONFLICT (asset_id, user_id, usage_type)
       DO UPDATE SET
         usage_count = system_asset_usage.usage_count + 1,
         last_used_at = NOW(),
         project_id = COALESCE(EXCLUDED.project_id, system_asset_usage.project_id)`,
      [assetId, userId, projectId || null, usageType]
    );

    // Update asset usage count
    await db.query(
      `UPDATE system_assets
       SET usage_count = usage_count + 1,
           last_used_at = NOW()
       WHERE id = $1`,
      [assetId]
    );
  },

  /**
   * Create system asset (admin)
   */
  async createAsset(
    userId: string,
    assetData: {
      id?: string;
      name: string;
      filename: string;
      description?: string | null;
      categoryId?: string;
      packId?: string;
      bpm?: number | null;
      keySignature?: string | null;
      tags?: string[];
      isPremium?: boolean;
      isFeatured?: boolean;
      isActive?: boolean;
      storageKey: string;
      storageUrl: string;
      fileSize: number;
      mimeType: string;
      durationSeconds?: number;
      sampleRate?: number;
      bitDepth?: number;
      channels?: number;
    }
  ): Promise<SystemAsset> {
    const db = getDatabase();
    const assetId = assetData.id || crypto.randomUUID();

    // Get pack name if packId provided
    let packName: string | undefined;
    if (assetData.packId) {
      const packResult = await db.query('SELECT name FROM system_asset_packs WHERE id = $1', [assetData.packId]);
      packName = packResult.rows[0]?.name;
    }

    await db.query(
      `INSERT INTO system_assets (
        id, category_id, name, filename, description,
        storage_key, storage_url, storage_provider, file_size, mime_type,
        bpm, key_signature, time_signature, tags,
        duration_seconds, sample_rate, bit_depth, channels,
        pack_id, pack_name, sort_order,
        is_active, is_premium, is_featured,
        created_by, version
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)`,
      [
        assetId,
        assetData.categoryId || null,
        assetData.name,
        assetData.filename,
        assetData.description || null,
        assetData.storageKey,
        assetData.storageUrl,
        'bunny', // Storage provider (Bunny CDN)
        assetData.fileSize,
        assetData.mimeType,
        assetData.bpm || null,
        assetData.keySignature || null,
        '4/4', // Default time signature
        assetData.tags || [],
        assetData.durationSeconds || null,
        assetData.sampleRate || null,
        assetData.bitDepth || null,
        assetData.channels || null,
        assetData.packId || null,
        packName || null,
        0, // Default sort order
        assetData.isActive !== undefined ? assetData.isActive : true, // is_active (default: true)
        assetData.isPremium || false,
        assetData.isFeatured || false,
        userId,
        1, // version
      ]
    );

    return this.getAssetById(assetId);
  },

  /**
   * Update system asset (admin)
   */
  async updateAsset(assetId: string, updates: Record<string, unknown>): Promise<SystemAsset> {
    const { categoryId, packId } = updates;
    const packName = packId ? (await this.getPackById(packId as string))?.name : null;
    await updateRow('system_assets', assetId, {
      name: 'name',
      description: 'description',
      categoryId: 'category_id',
      packId: 'pack_id',
      packName: 'pack_name',
      bpm: 'bpm',
      keySignature: 'key_signature',
      tags: 'tags',
      isActive: 'is_active',
      isPremium: 'is_premium',
      isFeatured: 'is_featured',
      sortOrder: 'sort_order',
    }, {
      ...updates,
      ...(categoryId !== undefined && { categoryId: categoryId || null }),
      ...(packId !== undefined && { packId: packId || null, packName }),
    });
    return this.getAssetById(assetId);
  },

  /**
   * Delete system asset (admin)
   */
  async deleteAsset(assetId: string): Promise<void> {
    const db = getDatabase();
    const asset = await this.getAssetById(assetId);

    // Delete from storage
    try {
      await storageService.deleteFile(asset.storageKey);
    } catch (error) {
      console.warn(`⚠️ Failed to delete file from storage: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Delete from database
    await db.query('DELETE FROM system_assets WHERE id = $1', [assetId]);
  },

  /**
   * Create pack (admin)
   */
  async createPack(
    userId: string,
    packData: {
      name: string;
      slug: string;
      description?: string | null;
      coverImageUrl?: string | null;
      isFree?: boolean;
      price?: number | null;
      currency?: string;
      categoryId?: string | null;
      tags?: string[];
      isFeatured?: boolean;
    }
  ): Promise<SystemAssetPack> {
    const db = getDatabase();
    
    // ✅ FIX: Check if slug already exists (case-insensitive)
    const existingPack = await db.query(
      'SELECT id FROM system_asset_packs WHERE LOWER(slug) = LOWER($1)',
      [packData.slug]
    );
    
    if (existingPack.rows.length > 0) {
      throw new ConflictError('This slug is already in use', 'SLUG_TAKEN');
    }
    
    const packId = crypto.randomUUID();

    await db.query(
        `INSERT INTO system_asset_packs (
          id, name, slug, description, cover_image_url,
          is_free, price, currency, category_id, tags,
          is_active, is_featured, created_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          packId,
          packData.name,
          packData.slug,
          packData.description || null,
          packData.coverImageUrl || null,
          packData.isFree !== undefined ? packData.isFree : true,
          packData.price || null,
          packData.currency || 'USD',
          packData.categoryId || null,
          packData.tags || [],
          true, // is_active
          packData.isFeatured || false,
          userId,
        ]
      ).catch(slugTaken);

    const result = await db.query('SELECT * FROM system_asset_packs WHERE id = $1', [packId]);
    return toPack(result.rows[0]);
  },

  /**
   * Update pack (admin)
   */
  async updatePack(packId: string, updates: Record<string, unknown>): Promise<SystemAssetPack> {
    await updateRow('system_asset_packs', packId, {
      name: 'name',
      slug: 'slug',
      description: 'description',
      coverImageUrl: 'cover_image_url',
      isFree: 'is_free',
      price: 'price',
      currency: 'currency',
      categoryId: 'category_id',
      tags: 'tags',
      isActive: 'is_active',
      isFeatured: 'is_featured',
    }, updates.categoryId === '' ? { ...updates, categoryId: null } : updates).catch(slugTaken);
    // The sounds carry the name of their pack with them
    if (updates.name) {
      await getDatabase().query('UPDATE system_assets SET pack_name = $2 WHERE pack_id = $1 AND pack_name IS DISTINCT FROM $2', [packId, updates.name]);
    }
    const pack = await this.getPackById(packId);
    if (!pack) throw new NotFoundError('Pack not found');
    return pack;
  },

  /**
   * Delete packs (admin). One that still holds sounds stays.
   */
  async deletePacks(ids: string[]): Promise<{ done: string[]; failed: { id: string; code: 'PACK_NOT_EMPTY' | 'NOT_FOUND' }[] }> {
    const db = getDatabase();
    const { rows } = await db.query<{ id: string }>(
      `DELETE FROM system_asset_packs p WHERE p.id = ANY($1::uuid[])
         AND NOT EXISTS (SELECT 1 FROM system_assets a WHERE a.pack_id = p.id) RETURNING p.id`,
      [ids]
    );
    const done = rows.map((row) => row.id);
    const { rows: kept } = await db.query<{ id: string }>('SELECT id FROM system_asset_packs WHERE id = ANY($1::uuid[])', [ids]);
    const full = new Set(kept.map((row) => row.id));
    return {
      done,
      failed: ids.filter((id) => !done.includes(id)).map((id) => ({ id, code: full.has(id) ? 'PACK_NOT_EMPTY' : 'NOT_FOUND' })),
    };
  },

  /**
   * Update category (admin)
   */
  async updateCategory(
    categoryId: string,
    updates: Record<string, unknown>
  ): Promise<SystemAssetCategory> {
    await updateRow('system_asset_categories', categoryId, { name: 'name', slug: 'slug', description: 'description' }, updates).catch(slugTaken);
    const category = await this.getCategoryById(categoryId);
    if (!category) throw new NotFoundError('Category not found');
    return category;
  },
};
