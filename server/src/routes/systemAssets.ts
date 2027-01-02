/**
 * System Assets Routes
 * Public and admin endpoints for system assets (DAWG Library)
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import path from 'path';
import { systemAssetsService } from '../services/systemAssets.js';
import { currentUserId } from '../middleware/auth.js';
import { isAdmin } from '../services/auth.js';
import { assembleChunks, CHUNK_SIZE, MAX_UPLOAD_SIZE, saveChunk } from '../services/chunkedUpload.js';
import { BadRequestError, ConflictError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { acceptChunks, audioMimeType, queryBoolean, readUpload, sendAudio } from '../utils/http.js';
import { storageService } from '../services/storage.js';
import { logger } from '../utils/logger.js';

// Validation schemas
const listAssetsSchema = z.object({
  categoryId: z.string().uuid().optional(),
  packId: z.string().uuid().optional(),
  tags: z.array(z.string()).optional(),
  bpm: z.coerce.number().int().positive().optional(),
  keySignature: z.string().optional(),
  isActive: queryBoolean.optional(),
  isPremium: queryBoolean.optional(),
  isFeatured: queryBoolean.optional(),
  search: z.string().optional(),
  limit: z.coerce.number().int().positive().max(1000).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});

const listPacksSchema = z.object({
  categoryId: z.string().uuid().optional(),
  isFree: queryBoolean.optional(),
  isActive: queryBoolean.optional(),
  isFeatured: queryBoolean.optional(),
  limit: z.coerce.number().int().positive().max(1000).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});

const Id = z.string().uuid('Invalid id');
const AssetParams = z.object({ assetId: Id });
const PackParams = z.object({ packId: Id });
/** An empty choice in a form arrives as "", which clears the column. */
const OptionalId = Id.or(z.literal('')).nullish();

// As wide as the columns
const assetFields = {
  name: z.string().trim().min(1).max(255),
  description: z.string().max(5000).nullish(),
  bpm: z.number().int().positive().max(999).nullish(),
  keySignature: z.string().trim().max(10).nullish(),
  tags: z.array(z.string().max(50)).max(50).optional(),
  isPremium: z.boolean().optional(),
  isFeatured: z.boolean().optional(),
  isActive: z.boolean().optional(),
};
const UpdateAssetSchema = z.object({
  ...assetFields,
  categoryId: OptionalId,
  packId: OptionalId,
  sortOrder: z.number().int().optional(),
}).partial();

const Slug = z.string().trim().regex(/^[a-z0-9-]+$/i, 'Only letters, numbers and dashes').max(255);
const CreatePackSchema = z.object({
  name: z.string().trim().min(1).max(255),
  slug: Slug,
  description: z.string().max(5000).nullish(),
  coverImageUrl: z.string().max(500).nullish(),
  isFree: z.boolean().optional(),
  price: z.number().min(0).max(99_999_999).nullish(),
  currency: z.string().length(3).optional(),
  categoryId: OptionalId,
  tags: z.array(z.string().max(50)).max(50).optional(),
  isFeatured: z.boolean().optional(),
});
const UpdatePackSchema = CreatePackSchema.partial().extend({ isActive: z.boolean().optional() });
const UpdateCategorySchema = z.object({ name: z.string().trim().min(1).max(255), slug: Slug, description: z.string().max(5000).nullish() }).partial();

const systemAssetUploadRequestSchema = z.object({
  filename: z.string().min(1).max(255),
  size: z.number().int().positive().max(MAX_UPLOAD_SIZE),
  mimeType: z.string().min(1),
  categoryId: z.string().uuid().optional(),
  packId: z.string().uuid().optional(),
});

const systemAssetUploadCompleteSchema = z.object({
  assetId: z.string().uuid(),
  filename: z.string().min(1).max(255),
  mimeType: z.string().min(1),
  fileSize: z.number().int().positive().max(MAX_UPLOAD_SIZE),
  ...assetFields,
  categoryId: z.string().uuid().optional(),
  packId: z.string().uuid().optional(),
});

function buildSystemAssetStorageKey(assetId: string, filename: string, categorySlug: string, packSlug: string): string {
  const fileExtension = path.extname(filename) || '.wav';
  const storageFilename = `${assetId}${fileExtension}`;
  return `system-assets/${categorySlug}/${packSlug}/${assetId}/${storageFilename}`;
}

async function resolveCategoryAndPackSlugs(categoryId?: string, packId?: string) {
  let categorySlug = 'uncategorized';
  let packSlug = 'default';

  if (categoryId) {
    const category = await systemAssetsService.getCategoryById(categoryId);
    if (!category) {
      throw new BadRequestError('Category not found');
    }
    categorySlug = category.slug || 'uncategorized';
  }

  if (packId) {
    const pack = await systemAssetsService.getPackById(packId);
    if (!pack) {
      throw new BadRequestError('Pack not found');
    }
    packSlug = pack.slug || 'default';
  }

  return { categorySlug, packSlug };
}

function parseTags(value?: string): string[] | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // Not JSON: a comma separated list
  }
  return value.split(',').map((tag) => tag.trim()).filter(Boolean);
}

export async function systemAssetsRoutes(fastify: FastifyInstance) {
  acceptChunks(fastify);

  // ==================== PUBLIC ENDPOINTS ====================

  // List system assets (public)
  fastify.get<{ Querystring: z.infer<typeof listAssetsSchema> }>(
    '/system',
    { preHandler: [fastify.optionalAuth] },
    async (request, reply) => {
      const query = listAssetsSchema.parse(request.query);
      
      // Hidden items are for admins only
      const admin = await isAdmin(currentUserId(request));
      const isActiveFilter = admin ? query.isActive : true;

      const result = await systemAssetsService.listAssets({
        ...query,
        isActive: isActiveFilter,
        // Only show premium assets if user is authenticated
        isPremium: currentUserId(request) ? query.isPremium : false,
      });
      
      logger.info(`📦 Assets found: ${result.assets.length}, total: ${result.total}`);

      return reply.send({
        assets: result.assets,
        total: result.total,
        limit: query.limit,
        offset: query.offset,
      });
    }
  );

  // Get asset by ID (public)
  fastify.get(
    '/system/:assetId',
    { preHandler: [fastify.optionalAuth] },
    async (request, reply) => {
      const asset = await systemAssetsService.getAssetById(AssetParams.parse(request.params).assetId);
      if (asset.isPremium && !currentUserId(request)) {
        throw new UnauthorizedError('Premium assets require authentication');
      }

      return reply.send(asset);
    }
  );

  // Asset file. Premium sounds need a signed-in user.
  fastify.get(
    '/system/:assetId/file',
    { preHandler: [fastify.optionalAuth], config: { rateLimit: false } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { assetId } = z.object({ assetId: z.string().uuid('Invalid id') }).parse(request.params);
      const asset = await systemAssetsService.getAssetById(assetId);
      if (asset.isPremium && !currentUserId(request)) {
        throw new UnauthorizedError('Premium assets require authentication');
      }
      const buffer = await storageService.getFile(asset.storageKey);
      const cache = asset.isPremium ? 'private, max-age=31536000' : 'public, max-age=31536000';
      return sendAudio(request, reply, buffer, audioMimeType(asset.filename, asset.mimeType), cache);
    }
  );

  // List asset packs (public, but checks auth for admin view)
  // ✅ Single Source of Truth: Backend determines what to show based on authentication
  fastify.get<{ Querystring: z.infer<typeof listPacksSchema> }>(
    '/system/packs',
    { preHandler: [fastify.optionalAuth] },
    async (request, reply) => {
      const query = listPacksSchema.parse(request.query);
      
      // Hidden packs are for admins only
      const admin = await isAdmin(currentUserId(request));
      const isActiveFilter = admin ? query.isActive : true;

      const result = await systemAssetsService.listPacks({
        ...query,
        isActive: isActiveFilter,
      });


      return reply.send({
        packs: result.packs,
        total: result.total,
        limit: query.limit,
        offset: query.offset,
      });
    }
  );

  // Get pack by ID (public)
  fastify.get(
    '/system/packs/:packId',
    { preHandler: [fastify.optionalAuth] },
    async (request, reply) => {
      const pack = await systemAssetsService.getPackById(PackParams.parse(request.params).packId);

      // Hidden packs are for admins only
      if (!pack || (!pack.isActive && !(await isAdmin(currentUserId(request))))) {
        throw new NotFoundError('Pack not found');
      }

      return reply.send(pack);
    }
  );

  // List categories (public)
  fastify.get('/system/categories', async (_request: FastifyRequest, reply: FastifyReply) => {
    const categories = await systemAssetsService.listCategories();
    return reply.send({ categories });
  });

  // Track asset usage (requires authentication)
  fastify.post(
    '/system/:assetId/usage',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const userId = request.user.userId;
      const { assetId } = AssetParams.parse(request.params);
      const { usageType, projectId } = z
        .object({ usageType: z.enum(['loaded', 'used_in_project', 'exported']), projectId: Id.optional() })
        .parse(request.body);
      await systemAssetsService.getAssetById(assetId); // 404 when there is none

      await systemAssetsService.trackUsage(assetId, userId, usageType, projectId);

      return reply.send({ success: true });
    }
  );

  // ==================== ADMIN ENDPOINTS ====================

  // Announce a library upload (admin)
  fastify.post<{ Body: z.infer<typeof systemAssetUploadRequestSchema> }>(
    '/admin/system/assets/upload/request',
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const body = systemAssetUploadRequestSchema.parse(request.body);

      await resolveCategoryAndPackSlugs(body.categoryId, body.packId);
      return reply.send({ assetId: crypto.randomUUID(), chunkSize: CHUNK_SIZE });
    }
  );

  fastify.put(
    '/admin/system/assets/upload/:assetId/chunks/:index',
    { preHandler: [fastify.requireAdmin] },
    async (request) => {
      const { assetId, index } = z.object({ assetId: z.string().uuid('Invalid id'), index: z.string() }).parse(request.params);
      await saveChunk(`system-${assetId}`, index, MAX_UPLOAD_SIZE, request.body);
      return { success: true };
    }
  );

  // Join the pieces and create the library entry (admin)
  fastify.post<{ Body: z.infer<typeof systemAssetUploadCompleteSchema> }>(
    '/admin/system/assets/upload/complete',
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const userId = request.user.userId;
      const body = systemAssetUploadCompleteSchema.parse(request.body);

      const { categorySlug, packSlug } = await resolveCategoryAndPackSlugs(body.categoryId, body.packId);
      const storageKey = buildSystemAssetStorageKey(body.assetId, body.filename, categorySlug, packSlug);
      const storageUrl = storageService.getCDNUrl(storageKey);
      await assembleChunks(`system-${body.assetId}`, body.fileSize, storageKey);

      const asset = await systemAssetsService.createAsset(userId, {
        id: body.assetId,
        name: body.name,
        filename: body.filename,
        description: body.description,
        categoryId: body.categoryId,
        packId: body.packId,
        bpm: body.bpm,
        keySignature: body.keySignature,
        tags: body.tags,
        isPremium: body.isPremium || false,
        isFeatured: body.isFeatured || false,
        isActive: body.isActive !== undefined ? body.isActive : true,
        storageKey,
        storageUrl,
        fileSize: body.fileSize,
        mimeType: body.mimeType,
      });

      return reply.send(asset);
    }
  );

  // Upload system asset (admin)
  fastify.post(
    '/admin/system/assets',
    { preHandler: [fastify.requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userId = request.user.userId;
      
      const { fields, file } = await readUpload(request);
      if (!file) throw new BadRequestError('No file provided');
      if (!fields.name) throw new BadRequestError('Name is required');

      const formData = {
        name: fields.name,
        filename: fields.filename || undefined,
        description: fields.description || undefined,
        categoryId: fields.categoryId || undefined,
        packId: fields.packId || undefined,
        bpm: fields.bpm ? parseInt(fields.bpm, 10) : undefined,
        keySignature: fields.keySignature || undefined,
        tags: parseTags(fields.tags),
        isPremium: fields.isPremium === 'true',
        isFeatured: fields.isFeatured === 'true',
        isActive: fields.isActive !== 'false',
      };
      const { buffer } = file;
      const assetId = crypto.randomUUID();
      const filename = formData.filename || file.filename || 'asset.wav';
      
      logger.info(`🆔 Asset ID: ${assetId}`);
      logger.info(`📝 Filename: ${filename}`);
      logger.info(`📝 Name: ${formData.name}`);
      
      // ✅ Get category and pack slugs for organized folder structure
      let categorySlug = 'uncategorized';
      let packSlug = 'default';
      
      if (formData.categoryId) {
        logger.info(`📂 Fetching category: ${formData.categoryId}`);
        const category = await systemAssetsService.getCategoryById(formData.categoryId);
        categorySlug = category?.slug || 'uncategorized';
        logger.info(`📂 Category slug: ${categorySlug}`);
      }
      
      if (formData.packId) {
        logger.info(`📦 Fetching pack: ${formData.packId}`);
        const pack = await systemAssetsService.getPackById(formData.packId);
        packSlug = pack?.slug || 'default';
        logger.info(`📦 Pack slug: ${packSlug}`);
      }

      // ✅ CDN: Upload to storage (Bunny CDN or local) with organized folder structure
      logger.info('☁️ Starting storage upload...');
      const storageResult = await storageService.uploadFile(
        'system', // System assets don't belong to a user
        assetId,
        filename,
        buffer,
        true, // isSystemAsset = true
        categorySlug, // Category slug for folder organization
        packSlug // Pack slug for folder organization
      );

      // Extract audio metadata (basic - can be enhanced later)
      const fileSize = buffer.length;
      logger.info(`✅ Storage upload completed: ${storageResult.storageKey}`);

      // Create asset record
      logger.info('💾 Creating asset record in database...');
      logger.info(`📋 Asset data: name=${formData.name}, categoryId=${formData.categoryId}, packId=${formData.packId}`);
      
      const asset = await systemAssetsService.createAsset(userId, {
        name: formData.name,
        filename,
        description: formData.description,
        categoryId: formData.categoryId,
        packId: formData.packId,
        bpm: formData.bpm,
        keySignature: formData.keySignature,
        tags: formData.tags,
        isPremium: formData.isPremium,
        isFeatured: formData.isFeatured,
        isActive: formData.isActive,
        storageKey: storageResult.storageKey,
        storageUrl: storageResult.storageUrl,
        fileSize,
        mimeType: file.mimetype || 'audio/wav',
      });

      logger.info(`✅ Asset created successfully: ${asset.id}`);
      logger.info(`📋 Created asset: ${JSON.stringify({ id: asset.id, name: asset.name, isActive: asset.isActive })}`);
      return reply.send(asset);
    }
  );

  // Update system asset (admin)
  fastify.put(
    '/admin/system/assets/:assetId',
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const { assetId } = AssetParams.parse(request.params);
      const updates = UpdateAssetSchema.parse(request.body);
      await resolveCategoryAndPackSlugs(updates.categoryId || undefined, updates.packId || undefined); // both exist

      const asset = await systemAssetsService.updateAsset(assetId, updates);
      return reply.send(asset);
    }
  );

  // Delete system asset (admin)
  fastify.delete(
    '/admin/system/assets/:assetId',
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const { assetId } = AssetParams.parse(request.params);

      await systemAssetsService.deleteAsset(assetId);
      return reply.send({ success: true });
    }
  );

  // Create pack (admin)
  fastify.post('/admin/system/packs', { preHandler: [fastify.requireAdmin] }, async (request) => {
    const body = CreatePackSchema.parse(request.body);
    await resolveCategoryAndPackSlugs(body.categoryId || undefined);
    return systemAssetsService.createPack(request.user.userId, body);
  });

  // Update pack (admin)
  fastify.put('/admin/system/packs/:packId', { preHandler: [fastify.requireAdmin] }, async (request) => {
    const body = UpdatePackSchema.parse(request.body);
    await resolveCategoryAndPackSlugs(body.categoryId || undefined);
    return systemAssetsService.updatePack(PackParams.parse(request.params).packId, body);
  });

  // Delete pack (admin)
  fastify.delete(
    '/admin/system/packs/:packId',
    { preHandler: [fastify.requireAdmin] },
    async (request) => {
      const { failed: [reason] } = await systemAssetsService.deletePacks([PackParams.parse(request.params).packId]);
      if (reason?.code === 'NOT_FOUND') throw new NotFoundError('Pack not found');
      if (reason) throw new ConflictError('The pack still holds sounds', reason.code);
      return { success: true };
    }
  );

  // Many packs in one request. The answer names the ones that stayed.
  fastify.post('/admin/system/packs/delete', { preHandler: [fastify.requireAdmin] }, async (request) =>
    systemAssetsService.deletePacks(z.object({ ids: z.array(Id).min(1).max(1000) }).parse(request.body).ids));

  // Update category (admin)
  fastify.put(
    '/admin/system/categories/:categoryId',
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const { categoryId } = z.object({ categoryId: Id }).parse(request.params);
      const category = await systemAssetsService.updateCategory(categoryId, UpdateCategorySchema.parse(request.body ?? {}));
      return reply.send(category);
    }
  );
}