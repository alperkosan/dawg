import { writeFileSync } from 'node:fs';
import { startLocalApi } from './localApi.js';

/** The e2e tests run against a backend of their own. TEST_API_URL with a DATABASE_URL on this computer names another one. */
export default async function setup() {
  if (process.env.TEST_API_URL) return undefined;
  const api = await startLocalApi();
  Object.assign(process.env, { TEST_API_URL: api.url, DATABASE_URL: api.databaseUrl, NEON_DATABASE_URL: '', dawg_DATABASE_URL: '' });
  return async () => {
    if (process.env.TEST_API_LOG) writeFileSync(process.env.TEST_API_LOG, api.log.join(''));
    await api.stop();
  };
}
