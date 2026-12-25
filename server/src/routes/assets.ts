/**
 * Assets routes for file browser
 * Handles user file uploads, listing, deletion, and management
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { assetsService } from '../services/assets.js';
import { storageService } from '../services/storage.js';
import { CHUNK_SIZE, MAX_UPLOAD_SIZE, saveChunk } from '../services/chunkedUpload.js';
import { BadRequestError } from '../utils/errors.js';
import { currentUserId } from '../middleware/auth.js';
import { acceptChunks, audioMimeType, sendAudio } from '../utils/http.js';

// Validation schemas
const uploadRequestSchema = z.object({
  filename: z.string().min(1).max(255),
  size: z.number().int().positive().max(MAX_UPLOAD_SIZE),
  mimeType: z.string().refine((val) => val.startsWith('audio/'), { // ✅ FIX: More flexible mimeType validation
    message: 'Mime type must start with "audio/"'
  }),
  folderPath: z.string().default('/'),
  parentFolderId: z.string().uuid().optional().nullable(), // ✅ FIX: Allow null values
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

const nameSchema = z.string().trim().min(1).max(255);

const renameAssetSchema = z.object({
  newName: nameSchema,
});

const moveAssetSchema = z.object({
  folderPath: z.string(),
  parentFolderId: z.string().uuid().nullish(), // null: out of every folder
});

const createFolderSchema = z.object({
  name: nameSchema,
  parentFolderId: z.string().uuid().nullish(),
});

const AssetParams = z.object({ assetId: z.string().uuid('Invalid id') });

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
      
      const assets = await assetsService.listUserAssets(
        userId,
        query.folderPath,
        query.parentFolderId,
        query.limit,
        query.offset
      );
      
      return reply.send({
        assets,
        total: assets.length,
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
        body.parentFolderId || undefined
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

  // Which of the owner's projects would fall silent without this sound
  fastify.get('/:assetId/usage', { preHandler: [fastify.authenticate] }, async (request) => {
    const { assetId } = AssetParams.parse(request.params);
    return { projects: await assetsService.getAssetUsage(request.user.userId, assetId) };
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

  // Delete asset
  fastify.delete<{ Params: { assetId: string } }>(
    '/:assetId',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const userId = request.user.userId;
      const { assetId } = request.params;

      // ✅ FIX: Delete asset (trigger will update quota automatically)
      await assetsService.deleteAsset(userId, assetId);
      
      // ✅ FIX: Return updated quota in response
      const quota = await assetsService.getUserQuota(userId);
      
      return reply.send({ 
        success: true,
        quota // ✅ Include updated quota in response
      });
    }
  );

  // Rename asset
  fastify.patch<{ Params: { assetId: string }; Body: z.infer<typeof renameAssetSchema> }>(
    '/:assetId/rename',
    { preHandler: [fastify.authenticate] },
    async (
      request,
      reply
    ) => {
      const userId = request.user.userId;
      const { assetId } = request.params;
      const body = renameAssetSchema.parse(request.body);

      const asset = await assetsService.renameAsset(userId, assetId, body.newName);
      return reply.send(asset);
    }
  );

  // Move asset (change folder)
  fastify.patch<{ Params: { assetId: string }; Body: z.infer<typeof moveAssetSchema> }>(
    '/:assetId/move',
    { preHandler: [fastify.authenticate] },
    async (
      request,
      reply
    ) => {
      const userId = request.user.userId;
      const { assetId } = request.params;
      const body = moveAssetSchema.parse(request.body);

      const asset = await assetsService.moveAsset(userId, assetId, body.folderPath, body.parentFolderId);
      return reply.send(asset);
    }
  );

  // Create folder
  fastify.post<{ Body: z.infer<typeof createFolderSchema> }>(
    '/folders',
    { preHandler: [fastify.authenticate] },
    async (
      request,
      reply
    ) => {
      const userId = request.user.userId;
      const { name, parentFolderId } = createFolderSchema.parse(request.body);

      // ✅ FIX: Create folder in database
      const folder = await assetsService.createFolder(userId, name, parentFolderId || undefined);
      return reply.send(folder);
    }
  );

  // List folders
  fastify.get<{ Querystring: { parentFolderId?: string } }>(
    '/folders',
    { preHandler: [fastify.authenticate] },
    async (
      request,
      reply
    ) => {
      const userId = request.user.userId;
      const { parentFolderId } = request.query;
      
      const folders = await assetsService.listUserFolders(userId, parentFolderId);
      return reply.send({ folders });
    }
  );

  // Delete folder
  fastify.delete<{ Params: { folderId: string } }>(
    '/folders/:folderId',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const userId = request.user.userId;
      const { folderId } = request.params;

      // ✅ FIX: Delete folder (recursively deletes all contents)
      await assetsService.deleteFolder(userId, folderId);
      
      // ✅ FIX: Return updated quota in response
      const quota = await assetsService.getUserQuota(userId);
      
      return reply.send({ 
        success: true,
        quota // ✅ Include updated quota in response
      });
    }
  );
}

