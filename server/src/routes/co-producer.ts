import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { coProducerService, ProjectContext } from '../services/CoProducerService.js';
import { logger } from '../utils/logger.js';

export async function coProducerRoutes(server: FastifyInstance) {
    /**
     * POST /api/co-producer/suggestions
     * Returns ranked library matches based on project context
     */
    server.post('/suggestions', async (request: FastifyRequest, reply: FastifyReply) => {
        try {
            const context = request.body as ProjectContext;
            const suggestions = await coProducerService.getSuggestions(context);
            return { suggestions };
        } catch (error) {
            logger.error('❌ Co-Producer suggestions failed:', error);
            return reply.status(500).send({ error: { message: 'Internal server error', code: 'INTERNAL_ERROR' } });
        }
    });

    /**
     * POST /api/co-producer/generate
     * Sign-in required: every call spends paid AI credits.
     * Triggers AI audio generation based on prompt and context
     */
    server.post('/generate', { preHandler: [server.authenticate] }, async (request: FastifyRequest, reply: FastifyReply) => {
        try {
            const { prompt, context, options } = request.body as { prompt: string, context: ProjectContext, options?: any };
            const result = await coProducerService.generateVariation(prompt, context, options);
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
