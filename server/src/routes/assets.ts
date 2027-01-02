/**
 * Assets routes for file browser
 * Handles user file uploads, listing, deletion, and management
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { assetsService } from '../services/assets.js';
import { storageService } from '../services/storage.js';
import { CHUNK_SIZE, MAX_UPLOAD_SIZE, saveChunk } from '../services/chunkedUpload.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { currentUserId } from '../middleware/auth.js';
import { acceptChunks, audioMimeType, sendAudio } from '../utils/http.js';

// Validation schemas
const uploadRequestSchema = z.object({
  filename: z.string().min(1).max(255).transform((name) => name.normalize('NFC')),
  size: z.number().int().positive().max(MAX_UPLOAD_SIZE),
  mimeType: z.string().refine((val) => val.startsWith('audio/'), { // ✅ FIX: More flexible mimeType validation
    message: 'Mime type must start with "audio/"'
  }),
  folderPath: z.string().default('/'),
  parentFolderId: z.string().uuid().optional().nullable(), // ✅ FIX: Allow null values
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(), // lets the client see that it has sent this very file before
});

const listAssetsSchema = z.object({
  folderPath: z.string().optional(),
  parentFolderId: z.string().uuid().optional(),
  limit: z.coerce.number().int().positive().max(1000).default(50), // Increased max to 1000
  offset: z.coerce.number().int().nonnegative().default(0),
});

// One file takes three requests and one more for every 4 MB, so a sample pack would soon
// run into the general limit. The storage quota is what bounds uploads.
const uploadLimit = { rateLimit: { max: 1000, timeWindow: 60_000 } };

// macOS writes "Ö" as two characters; the same name from two computers is then two names
const nameSchema = z.string().trim().min(1).max(255).transform((name) => name.normalize('NFC'));
const folderSchema = z.string().uuid('Invalid id').nullish().transform((id) => id ?? null); // null: outside every folder

const renameAssetSchema = z.object({
  newName: nameSchema,
});

const moveAssetSchema = z.object({ parentFolderId: folderSchema });

const createFolderSchema = z.object({
  name: nameSchema,
  parentFolderId: folderSchema,
});

const ensureFoldersSchema = z.object({
  paths: z.array(z.array(nameSchema).min(1).max(40)).min(1).max(500),
  parentFolderId: folderSchema,
});

const AssetIds = z.object({
  ids: z.array(z.string().uuid('Invalid id')).min(1).max(1000).transform((ids) => [...new Set(ids)]),
});

const AssetParams = z.object({ assetId: z.string().uuid('Invalid id') });
const FolderParams = z.object({ folderId: z.string().uuid('Invalid id') });

export async function assetsRoutes(fastify: FastifyInstance) {
  acceptChunks(fastify);

  // Get user storage quota
  fastify.get(
    '/quota',
    { preHandler: [fastify.authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userId = request.user.userId;
      const quota = await assetsService.getUserQuota(userId);
      return reply.send(quota);
    }
  );

  // List user assets
  fastify.get<{ Querystring: z.infer<typeof listAssetsSchema> }>(
    '/',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const userId = request.user.userId;
      const query = listAssetsSchema.parse(request.query);
      
      const { assets, total } = await assetsService.listUserAssets(userId, query);

      return reply.send({
        assets,
        total,
        limit: query.limit,
        offset: query.offset,
      });
    }
  );

  // Announce an upload: reserves the room and creates the record
  fastify.post<{ Body: z.infer<typeof uploadRequestSchema> }>(
    '/upload/request',
    { preHandler: [fastify.authenticate], config: uploadLimit },
    async (request, reply) => {
      const { userId } = request.user;
      const body = uploadRequestSchema.parse(request.body);
      const uploadRequest = await assetsService.createUploadRequest(
        userId,
        body.filename,
        body.size,
        body.mimeType,
        body.folderPath,
        body.parentFolderId || undefined,
        body.sha256 ? { sha256: body.sha256 } : {}
      );
      return reply.send({ ...uploadRequest, chunkSize: CHUNK_SIZE });
    }
  );

  // Send one piece of a requested upload (see services/chunkedUpload.ts)
  fastify.put('/upload/:assetId/chunks/:index', { preHandler: [fastify.authenticate], config: uploadLimit }, async (request) => {
    const { assetId, index } = AssetParams.extend({ index: z.string() }).parse(request.params);
    const asset = await assetsService.getAssetById(request.user.userId, assetId);
    if (asset.processing_status === 'completed') throw new BadRequestError('Upload is already complete');
    await saveChunk(assetId, index, asset.file_size, request.body);
    await assetsService.touchUpload(assetId);
    return { success: true };
  });

  // Join the pieces and mark the asset as uploaded
  fastify.post('/upload/complete/:assetId', { preHandler: [fastify.authenticate], config: uploadLimit }, async (request) => {
    const { assetId } = AssetParams.parse(request.params);
    return assetsService.finishUpload(request.user.userId, assetId);
  });

  // What would go with these sounds and folders, and which projects of the member would fall silent
  fastify.post('/usage', { preHandler: [fastify.authenticate] }, async (request) =>
    assetsService.getUsage(request.user.userId, AssetIds.parse(request.body).ids));

  // Many sounds and folders at once. What could be done is done; the answer names the rest.
  fastify.post('/delete', { preHandler: [fastify.authenticate] }, async (request) => {
    const { userId } = request.user;
    const result = await assetsService.deleteAssets(userId, AssetIds.parse(request.body).ids);
    return { ...result, quota: await assetsService.getUserQuota(userId) };
  });
  fastify.post('/move', { preHandler: [fastify.authenticate] }, async (request) => {
    const { ids, parentFolderId } = AssetIds.merge(moveAssetSchema).parse(request.body);
    return assetsService.moveAssets(request.user.userId, ids, parentFolderId);
  });

  // The owner's file, or a sound of a project the viewer may open. Read through the
  // server, so the browser needs no CORS setup.
  fastify.get(
    '/:assetId/file',
    { preHandler: [fastify.optionalAuth], config: { rateLimit: false } },
    async (request, reply) => {
      const { assetId } = AssetParams.parse(request.params);
      const viewerId = currentUserId(request);
      const asset = await assetsService.getAudibleAsset(viewerId, assetId);
      const buffer = await storageService.getFile(asset.storage_key);
      // A listener asks again every time: the project may have been unpublished
      const cache = asset.user_id === viewerId ? 'private, max-age=31536000' : 'private, no-cache';
      return sendAudio(request, reply, buffer, audioMimeType(asset.filename, asset.mime_type), cache);
    }
  );

  // One sound, or an upload that is taken back
  fastify.delete('/:assetId', { preHandler: [fastify.authenticate] }, async (request) => {
    const { userId } = request.user;
    const { assetId } = AssetParams.parse(request.params);
    const { failed } = await assetsService.deleteAssets(userId, [assetId]);
    if (failed.length) throw new NotFoundError('Asset not found');
    return { success: true, quota: await assetsService.getUserQuota(userId) };
  });

  fastify.patch('/:assetId/rename', { preHandler: [fastify.authenticate] }, async (request) => {
    const { assetId } = AssetParams.parse(request.params);
    return assetsService.renameAsset(request.user.userId, assetId, renameAssetSchema.parse(request.body).newName);
  });

  fastify.patch('/:assetId/move', { preHandler: [fastify.authenticate] }, async (request) => {
    const { assetId } = AssetParams.parse(request.params);
    return assetsService.moveAsset(request.user.userId, assetId, moveAssetSchema.parse(request.body).parentFolderId);
  });

  fastify.post('/folders', { preHandler: [fastify.authenticate] }, async (request) => {
    const { name, parentFolderId } = createFolderSchema.parse(request.body);
    return assetsService.createFolder(request.user.userId, name, parentFolderId);
  });

  // The folders of a pack in one request
  fastify.post('/folders/paths', { preHandler: [fastify.authenticate] }, async (request) => {
    const { paths, parentFolderId } = ensureFoldersSchema.parse(request.body);
    return { ids: await assetsService.ensureFolders(request.user.userId, paths, parentFolderId) };
  });

  fastify.get('/folders', { preHandler: [fastify.authenticate] }, async (request) => {
    const { parentFolderId } = z.object({ parentFolderId: z.string().uuid('Invalid id').optional() }).parse(request.query);
    return { folders: await assetsService.listUserFolders(request.user.userId, parentFolderId) };
  });

  // A folder with everything in it
  fastify.delete('/folders/:folderId', { preHandler: [fastify.authenticate] }, async (request) => {
    const { userId } = request.user;
    const { folderId } = FolderParams.parse(request.params);
    const folder = await assetsService.getAssetById(userId, folderId);
    if (folder.mime_type !== 'folder') throw new BadRequestError('Asset is not a folder');
    await assetsService.deleteAssets(userId, [folderId]);
    return { success: true, quota: await assetsService.getUserQuota(userId) };
  });
}
