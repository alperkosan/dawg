/**
 * Preset service
 * Handles CRUD operations for community preset library
 */

import { getDatabase } from './database.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

export interface Preset {
    id: string;
    user_id: string;
    userName?: string; // Author's display name or username
    name: string;
    description: string | null;
    preset_type: 'instrument' | 'effect';
    engine_type: string;
    category: string | null;
    preset_data: Record<string, any>;
    tags: string[];
    genre: string | null;
    downloads_count: number;
    rating_avg: number;
    rating_count: number;
    is_public: boolean;
    is_featured: boolean;
    is_flagged: boolean;
    flag_reason: string | null;
    created_at: Date;
    updated_at: Date;
}

/** Everything but the sound itself */
const LIST_COLUMNS = `p.id, p.user_id, p.name, p.description, p.preset_type, p.engine_type, p.category, p.tags, p.genre,
  p.downloads_count, p.rating_avg, p.rating_count, p.is_public, p.is_featured, p.created_at, p.updated_at,
  COALESCE(u.display_name, u.username) AS "userName"`;

/**
 * Create preset
 */
export async function createPreset(data: {
    userId: string;
    name: string;
    description?: string | null;
    presetType: 'instrument' | 'effect';
    engineType: string;
    category?: string | null;
    presetData: Record<string, any>;
    tags?: string[];
    genre?: string | null;
    isPublic?: boolean;
}): Promise<Preset> {
    const db = getDatabase();

    const result = await db.query<Preset>(
        `INSERT INTO presets (
      user_id, name, description, preset_type, engine_type, category,
      preset_data, tags, genre, is_public
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING *`,
        [
            data.userId,
            data.name,
            data.description || null,
            data.presetType,
            data.engineType,
            data.category || null,
            JSON.stringify(data.presetData),
            data.tags || [],
            data.genre || null,
            data.isPublic !== undefined ? data.isPublic : true,
        ]
    );

    logger.info(`✅ Preset created: ${result.rows[0].id} by user ${data.userId}`);
    return result.rows[0];
}

/**
 * Find preset by ID
 */
export async function findPresetById(id: string): Promise<Preset | null> {
    const db = getDatabase();

    const result = await db.query<Preset>(
        `SELECT p.*, COALESCE(u.display_name, u.username) as "userName"
         FROM presets p
         LEFT JOIN users u ON u.id = p.user_id
         WHERE p.id = $1`,
        [id]
    );

    return result.rows[0] || null;
}

/**
 * Update preset
 */
export async function updatePreset(
    id: string,
    data: {
        name?: string;
        description?: string | null;
        category?: string | null;
        presetData?: Record<string, any>;
        tags?: string[];
        genre?: string | null;
        isPublic?: boolean;
    }
): Promise<Preset> {
    const db = getDatabase();

    const updates: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;

    if (data.name !== undefined) {
        updates.push(`name = $${paramIndex++}`);
        values.push(data.name);
    }
    if (data.description !== undefined) {
        updates.push(`description = $${paramIndex++}`);
        values.push(data.description);
    }
    if (data.category !== undefined) {
        updates.push(`category = $${paramIndex++}`);
        values.push(data.category);
    }
    if (data.presetData !== undefined) {
        updates.push(`preset_data = $${paramIndex++}`);
        values.push(JSON.stringify(data.presetData));
    }
    if (data.tags !== undefined) {
        updates.push(`tags = $${paramIndex++}`);
        values.push(data.tags);
    }
    if (data.genre !== undefined) {
        updates.push(`genre = $${paramIndex++}`);
        values.push(data.genre);
    }
    if (data.isPublic !== undefined) {
        updates.push(`is_public = $${paramIndex++}`);
        values.push(data.isPublic);
    }

    if (updates.length === 0) {
        throw new BadRequestError('No fields to update');
    }

    updates.push(`updated_at = NOW()`);
    values.push(id);

    const result = await db.query<Preset>(
        `UPDATE presets
     SET ${updates.join(', ')}
     WHERE id = $${paramIndex}
     RETURNING *`,
        values
    );

    if (result.rows.length === 0) {
        throw new NotFoundError('Preset not found');
    }

    return result.rows[0];
}

/**
 * Delete preset
 */
export async function deletePreset(id: string): Promise<void> {
    const db = getDatabase();

    const result = await db.query(
        `DELETE FROM presets WHERE id = $1`,
        [id]
    );

    if (result.rowCount === 0) {
        throw new NotFoundError('Preset not found');
    }

    logger.info(`🗑️ Preset deleted: ${id}`);
}

/** Deletes many, and says which were there. */
export async function deletePresets(ids: string[]): Promise<string[]> {
    const { rows } = await getDatabase().query<{ id: string }>('DELETE FROM presets WHERE id = ANY($1::uuid[]) RETURNING id', [ids]);
    return rows.map((row) => row.id);
}

/**
 * List presets with filters. The caller has checked sortBy and sortOrder: they go into the SQL as they are.
 */
export async function listPresets(options: {
    /** Only public presets and those of this user (null = visitor). Leave out for an admin. */
    visibleTo?: string | null;
    userId?: string;
    presetType?: 'instrument' | 'effect';
    engineType?: string;
    category?: string;
    tags?: string[];
    genre?: string;
    search?: string;
    isPublic?: boolean;
    isFeatured?: boolean;
    page: number;
    limit: number;
    sortBy: 'created_at' | 'downloads_count' | 'rating_avg';
    sortOrder: 'asc' | 'desc';
}): Promise<{ presets: Preset[]; total: number }> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const where = (condition: (param: string) => string, value: unknown) => {
        values.push(value);
        conditions.push(condition(`$${values.length}`));
    };

    if (options.visibleTo !== undefined) where((v) => `(p.is_public OR p.user_id = ${v}::uuid)`, options.visibleTo);
    if (options.userId) where((v) => `p.user_id = ${v}`, options.userId);
    if (options.presetType) where((v) => `p.preset_type = ${v}`, options.presetType);
    if (options.engineType) where((v) => `p.engine_type = ${v}`, options.engineType);
    if (options.category) where((v) => `p.category = ${v}`, options.category);
    if (options.tags?.length) where((v) => `p.tags && ${v}`, options.tags);
    if (options.genre) where((v) => `p.genre = ${v}`, options.genre);
    if (options.isPublic !== undefined) where((v) => `p.is_public = ${v}`, options.isPublic);
    if (options.isFeatured !== undefined) where((v) => `p.is_featured = ${v}`, options.isFeatured);
    if (options.search) {
        // Parts of words too: the list is searched while somebody types
        where(contains, anyPlace(options.search));
    }
    return findList(
        `FROM presets p LEFT JOIN users u ON u.id = p.user_id ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}`,
        `p.${options.sortBy} ${options.sortOrder}`, values, options);
}

const contains = (v: string) =>
    `(p.name ILIKE ${v} OR p.description ILIKE ${v} OR p.tags::text ILIKE ${v} OR u.username ILIKE ${v} OR u.display_name ILIKE ${v})`;
const anyPlace = (words: string) => `%${words.replace(/[\\%_]/g, '\\$&')}%`;

async function findList(from: string, orderBy: string, values: unknown[], { page, limit }: { page: number; limit: number }) {
    const db = getDatabase();
    const count = await db.query<{ total: number }>(`SELECT COUNT(*)::int AS total ${from}`, values);
    const { rows } = await db.query<Preset>(
        `SELECT ${LIST_COLUMNS} ${from} ORDER BY ${orderBy}, p.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, (page - 1) * limit]
    );
    return { presets: rows, total: count.rows[0].total };
}

/** The member's opinion, one for each preset. Returns what all opinions come to now. */
export async function ratePreset({ presetId, userId, rating }: { presetId: string; userId: string; rating: number }) {
    const db = getDatabase();
    await db.query(
        `INSERT INTO preset_ratings (preset_id, user_id, rating) VALUES ($1, $2, $3)
         ON CONFLICT (preset_id, user_id) DO UPDATE SET rating = $3, created_at = NOW()`,
        [presetId, userId, rating]
    );
    const { rows: [now] } = await db.query('SELECT rating_avg, rating_count FROM presets WHERE id = $1', [presetId]);
    if (!now) throw new NotFoundError('Preset not found');
    return { ratingAvg: Number(now.rating_avg), ratingCount: now.rating_count as number };
}

/** Counts each member once. Returns the number of downloads. */
export async function downloadPreset({ presetId, userId }: { presetId: string; userId: string }): Promise<number> {
    const db = getDatabase();
    await db.query(
        'INSERT INTO user_preset_downloads (user_id, preset_id) VALUES ($1, $2) ON CONFLICT (user_id, preset_id) DO NOTHING',
        [userId, presetId]
    );
    const { rows: [now] } = await db.query<{ downloads_count: number }>('SELECT downloads_count FROM presets WHERE id = $1', [presetId]);
    return now?.downloads_count ?? 0;
}

/** What the member has downloaded, the latest first. */
export async function getUserDownloads(userId: string, options: {
    page: number;
    limit: number;
    presetType?: 'instrument' | 'effect';
    engineType?: string;
    search?: string;
}): Promise<{ presets: Preset[]; total: number }> {
    return findList(
        `FROM user_preset_downloads upd JOIN presets p ON p.id = upd.preset_id LEFT JOIN users u ON u.id = p.user_id
         WHERE upd.user_id = $1 AND ($2::text IS NULL OR p.preset_type = $2) AND ($3::text IS NULL OR p.engine_type = $3)
           AND ${contains('$4')}`,
        'upd.downloaded_at DESC', [userId, options.presetType ?? null, options.engineType ?? null, anyPlace(options.search ?? '')], options);
}
