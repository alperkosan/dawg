import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDatabase } from '../services/database.js';
import { listStudioMessages, postStudioMessage } from '../services/studioMessages.js';
import {
  acceptStudioInvite, dismissInvite, endStudio, handoffControl, inviteToStudio,
  leaveStudio, requestControl, setControlMode, studioProjects, studioSnapshot, studioSync, writeStudioSnapshot,
} from '../services/studioSessions.js';
import { ForbiddenError } from '../utils/errors.js';

const uuid = z.string().uuid().transform(s => s.toLowerCase());
const params = z.object({ id: uuid });
const heartbeat = z.object({
  clientId: uuid,
  visibleUserIds: z.array(uuid).max(250).default([]),
  search: z.string().trim().max(100).default(''),
});
const invite = z.object({ toUserId: uuid, projectId: uuid });
const control = z.object({ epoch: z.number().int().positive() });
const checkpoint = control.extend({ seq: z.number().int().nonnegative() });
const transfer = checkpoint.partial({ seq: true });
const messageCursor = z.object({
  afterId: z.coerce.number().int().min(0).max(2147483647).default(0),
}).strict();
const messageInput = z.object({
  clientId: uuid,
  text: z.string().trim().min(1).max(2000).refine(s => !s.includes('\0') && [...s].length <= 1000,
    'Expected at most 1000 characters without null bytes'),
}).strict();
const snapshot = checkpoint.extend({
  projectData: z.object({
    metadata: z.object({
      bpm: z.number().min(0.1).max(999).optional(),
      time_signature: z.string().max(10).nullish(),
      key_signature: z.string().max(10).nullish(),
    }).passthrough().optional(),
    patterns: z.array(z.record(z.unknown())),
    instruments: z.array(z.record(z.unknown())),
    arrangement: z.object({ tracks: z.array(z.unknown()), clips: z.array(z.unknown()) }).passthrough(),
    mixer: z.object({ tracks: z.array(z.unknown()) }).passthrough(),
  }).passthrough().refine(data =>
    !!(data.patterns.length || data.instruments.length || data.mixer.tracks.length),
  'The project has no instruments, patterns or mixer channels'),
});

export async function studioRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', async (request, reply) => {
    const { rowCount } = await getDatabase().query('SELECT 1 FROM users WHERE id=$1 AND is_active', [request.user.userId]);
    if (!rowCount) throw new ForbiddenError('Inactive account');
    reply.header('cache-control', 'private, no-store');
  });
  const frequent = { config: { rateLimit: { max: 600, timeWindow: 60_000 } } };

  server.post('/sync', frequent, async req => {
    const { clientId, visibleUserIds, search } = heartbeat.parse(req.body);
    return studioSync(req.user.userId, clientId, visibleUserIds, search);
  });
  server.get('/projects', async req => studioProjects(req.user.userId));

  server.post('/invites', { config: { rateLimit: { max: 120, timeWindow: 60_000 } } }, async req => {
    const { projectId, toUserId } = invite.parse(req.body);
    return inviteToStudio(req.user.userId, toUserId, projectId);
  });
  server.post('/invites/:id/accept', async req => acceptStudioInvite(req.user.userId, params.parse(req.params).id));
  server.post('/invites/:id/decline', async req => dismissInvite(req.user.userId, params.parse(req.params).id, false));
  server.post('/invites/:id/cancel', async req => dismissInvite(req.user.userId, params.parse(req.params).id, true));

  server.get('/sessions/:id', frequent, async req => studioSnapshot(req.user.userId, params.parse(req.params).id));
  server.get('/sessions/:id/messages', frequent, async req => {
    const { afterId } = messageCursor.parse(req.query);
    return listStudioMessages(req.user.userId, params.parse(req.params).id, afterId);
  });
  server.post('/sessions/:id/messages', {
    bodyLimit: 16 * 1024, config: { rateLimit: { max: 120, timeWindow: 60_000 } },
  }, async req => {
    const { clientId, text } = messageInput.parse(req.body);
    return postStudioMessage(req.user.userId, params.parse(req.params).id, clientId, text);
  });
  server.post('/sessions/:id/mode', async req => {
    const { epoch, seq, freeControl } = transfer.extend({ freeControl: z.boolean() }).strict().parse(req.body);
    return setControlMode(req.user.userId, params.parse(req.params).id, epoch, freeControl, seq);
  });
  server.post('/sessions/:id/request', frequent, async req =>
    requestControl(req.user.userId, params.parse(req.params).id, control.strict().parse(req.body).epoch));
  server.post('/sessions/:id/handoff', frequent, async req => {
    const { epoch, seq } = transfer.strict().parse(req.body);
    return handoffControl(req.user.userId, params.parse(req.params).id, epoch, seq);
  });
  server.post('/sessions/:id/pass', frequent, async req => {
    const { epoch, seq } = checkpoint.strict().parse(req.body);
    return handoffControl(req.user.userId, params.parse(req.params).id, epoch, seq, true);
  });
  server.post('/sessions/:id/leave', async req =>
    leaveStudio(req.user.userId, params.parse(req.params).id, control.parse(req.body).epoch));
  server.post('/sessions/:id/end', async req => {
    const { epoch, save, seq } = checkpoint.extend({ save: z.boolean() }).parse(req.body);
    return endStudio(req.user.userId, params.parse(req.params).id, epoch, seq, save);
  });
  server.post('/sessions/:id/snapshot', frequent, async req => {
    const { epoch, seq, projectData } = snapshot.parse(req.body);
    return writeStudioSnapshot(req.user.userId, params.parse(req.params).id, epoch, seq, projectData);
  });
}
