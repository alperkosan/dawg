import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { coProducerService } from '../services/CoProducerService.js';
import { isAdmin } from '../services/auth.js';
import { logger } from '../utils/logger.js';

const ContextSchema = z.object({
    bpm: z.number().finite().nullish().transform((bpm) => bpm ?? undefined),
    key: z.string().max(20).nullish().transform((key) => key ?? undefined),
    energy: z.number().finite().nullish().transform((energy) => energy ?? undefined),
    tags: z.array(z.string().max(50)).max(30).optional(),
});
const GenerateSchema = z.object({
    prompt: z.string().trim().min(1).max(1000),
    context: ContextSchema.default({}),
    options: z.object({ promptInfluence: z.number().min(0).max(1).optional() }).optional(),
});

export async function coProducerRoutes(server: FastifyInstance) {
    /**
     * POST /api/co-producer/suggestions
     * Returns ranked library matches based on project context
     */
    server.post('/suggestions', async (request: FastifyRequest, reply: FastifyReply) => {
        const context = ContextSchema.parse(request.body ?? {});
        try {
            const suggestions = await coProducerService.getSuggestions(context);
            return { suggestions };
        } catch (error) {
            logger.error('❌ Co-Producer suggestions failed:', error);
            return reply.status(500).send({ error: { message: 'Internal server error', code: 'INTERNAL_ERROR' } });
        }
    });

    /**
     * POST /api/co-producer/generate
     * Every call spends paid AI credits and there is no limit per member yet, so only an admin gets a real sound.
     * Triggers AI audio generation based on prompt and context
     */
    server.post('/generate', { preHandler: [server.authenticate] }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { prompt, context, options } = GenerateSchema.parse(request.body);
        try {
            const result = await coProducerService.generateVariation(prompt, context, { ...options, paid: await isAdmin(request.user.userId) });
            return result;
        } catch (error) {
            logger.error('❌ Co-Producer generation failed:', error);
            return reply.status(500).send({ error: { message: 'Internal server error', code: 'INTERNAL_ERROR' } });
        }
    });

    /**
     * GET /api/co-producer/status
     * Simple health check for the AI service
     */
    server.get('/status', async () => {
        return { status: 'online', service: 'Co-Producer AI Orchestrator' };
    });
}
