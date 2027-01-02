import { startLocalApi } from './localApi.js';

const api = await startLocalApi({ port: Number(process.env.PORT) || 3001, env: { RATE_LIMIT_MAX: process.env.RATE_LIMIT_MAX || '100' } });
console.log(`Local API: ${api.url} (database in memory, gone when this stops)`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => api.stop().then(() => process.exit(0)));
