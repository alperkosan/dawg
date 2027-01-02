/**
 * Preset routes: the community's library of sounds
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUserId } from '../middleware/auth.js';
import { isAdmin } from '../services/auth.js';
import {
    createPreset,
    deletePreset,
    deletePresets,
    downloadPreset,
    findPresetById,
    getUserDownloads,
    listPresets,
    Preset,
    ratePreset,
    updatePreset,
} from '../services/presets.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';
import { queryBoolean } from '../utils/http.js';

const CreatePresetSchema = z.object({
    name: z.string().trim().min(1).max(255),
    description: z.string().trim().max(2000).nullish(),
    presetType: z.enum(['instrument', 'effect']),
    engineType: z.string().min(1).max(50),
    category: z.string().max(50).nullish(),
    presetData: z.record(z.any()),
    tags: z.array(z.string().trim().min(1).max(50)).max(10).optional(),
    genre: z.string().max(50).nullish(),
    isPublic: z.boolean().optional(),
});

const UpdatePresetSchema = CreatePresetSchema.partial().omit({ presetType: true, engineType: true });

const PageSchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(1000).default(20),
    presetType: z.enum(['instrument', 'effect']).optional(),
    engineType: z.string().max(50).optional(),
    search: z.string().trim().max(100).optional(),
});

const ListSchema = PageSchema.extend({
    userId: z.string().uuid('Invalid id').optional(),
    category: z.string().max(50).optional(),
    tags: z.string().max(600).transform((tags) => tags.split(',').filter(Boolean)).optional(),
    genre: z.string().max(50).optional(),
    public: queryBoolean.optional(),
    featured: queryBoolean.optional(),
    sortBy: z.enum(['created_at', 'downloads_count', 'rating_avg']).default('created_at'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

const Params = z.object({ id: z.string().uuid('Invalid id') });

/** A preset in a list. Its sound, which may hold whole waves, is only sent where it is asked for by itself. */
const presetJson = (p: Preset) => ({
    id: p.id,
    userId: p.user_id,
    userName: p.userName,
    name: p.name,
    description: p.description,
    presetType: p.preset_type,
    engineType: p.engine_type,
    category: p.category,
    tags: p.tags,
    genre: p.genre,
    downloadsCount: p.downloads_count,
    ratingAvg: Number(p.rating_avg), // PostgreSQL hands out decimals as text
    ratingCount: p.rating_count,
    isPublic: p.is_public,
    isFeatured: p.is_featured,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
});

/** The preset, if this person may see it. */
async function visiblePreset(id: string, userId: string | null) {
    const preset = await findPresetById(id);
    if (!preset) throw new NotFoundError('Preset not found');
    if (!preset.is_public && preset.user_id !== userId) throw new ForbiddenError('Access denied');
    return preset;
}

export async function presetRoutes(server: FastifyInstance) {
    // Visitors and members see public presets plus their own; an admin sees everything
    server.get('/', { preHandler: [server.optionalAuth] }, async (request) => {
        const { public: isPublic, featured, ...query } = ListSchema.parse(request.query);
        const viewerId = currentUserId(request);
        const { presets, total } = await listPresets({
            ...query,
            isPublic,
            isFeatured: featured || undefined,
            visibleTo: (await isAdmin(viewerId)) ? undefined : viewerId,
        });
        const { page, limit } = query;
        return {
            presets: presets.map(presetJson),
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasMore: page * limit < total },
        };
    });

    server.post('/', { preHandler: [server.authenticate] }, async (request, reply) => {
        const body = CreatePresetSchema.parse(request.body);
        const preset = await createPreset({ ...body, userId: request.user.userId });
        return reply.code(201).send({ preset: { ...presetJson(preset), presetData: preset.preset_data } });
    });

    server.get('/:id', { preHandler: [server.optionalAuth] }, async (request) => {
        const preset = await visiblePreset(Params.parse(request.params).id, currentUserId(request));
        return { preset: { ...presetJson(preset), presetData: preset.preset_data } };
    });

    const requireOwn = async (id: string, userId: string) => {
        const preset = await findPresetById(id);
        if (!preset) throw new NotFoundError('Preset not found');
        if (preset.user_id !== userId) throw new ForbiddenError('This preset belongs to somebody else');
    };

    server.put('/:id', { preHandler: [server.authenticate] }, async (request) => {
        const { id } = Params.parse(request.params);
        await requireOwn(id, request.user.userId);
        return { preset: presetJson(await updatePreset(id, UpdatePresetSchema.parse(request.body))) };
    });

    server.delete('/:id', { preHandler: [server.authenticate] }, async (request) => {
        const { id } = Params.parse(request.params);
        await requireOwn(id, request.user.userId);
        await deletePreset(id);
        return { success: true };
    });

    server.delete('/admin/:id', { preHandler: [server.requireAdmin] }, async (request) => {
        await deletePreset(Params.parse(request.params).id);
        return { success: true };
    });

    // Many at once, in one request. Those that are not there any more are named.
    server.post('/admin/delete', { preHandler: [server.requireAdmin] }, async (request) => {
        const { ids } = z.object({ ids: z.array(z.string().uuid('Invalid id')).min(1).max(1000) }).parse(request.body);
        const done = await deletePresets(ids);
        return { done, failed: ids.filter((id) => !done.includes(id)).map((id) => ({ id, code: 'NOT_FOUND' })) };
    });

    server.post('/:id/download', { preHandler: [server.authenticate] }, async (request) => {
        const { userId } = request.user;
        const preset = await visiblePreset(Params.parse(request.params).id, userId);
        const downloadsCount = await downloadPreset({ presetId: preset.id, userId });
        return { preset: { ...presetJson(preset), downloadsCount, presetData: preset.preset_data } };
    });

    server.post('/:id/rate', { preHandler: [server.authenticate] }, async (request) => {
        const { rating } = z.object({ rating: z.number().int().min(1).max(5) }).parse(request.body);
        const { userId } = request.user;
        const preset = await visiblePreset(Params.parse(request.params).id, userId);
        return { rating, ...(await ratePreset({ presetId: preset.id, userId, rating })) };
    });

    server.get('/downloads/me', { preHandler: [server.authenticate] }, async (request) => {
        const query = PageSchema.parse(request.query);
        const { presets, total } = await getUserDownloads(request.user.userId, query);
        const { page, limit } = query;
        return {
            presets: presets.map(presetJson),
            total,
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasMore: page * limit < total },
        };
    });
}
