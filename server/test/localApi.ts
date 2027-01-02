/**
 * The whole backend on this computer: a database in memory and the API on top of it, files in a temporary folder.
 * Every key of server/.env is emptied for it, so nothing here can reach the live database or file storage.
 *
 * `npm test` starts one for the e2e tests; `npm run dev:local` keeps one open for trying things in the browser.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** In the process itself, not in a child of it: stopping it leaves nothing behind. */
const withTypes = (script: string) => ['--import', pathToFileURL(path.join(ROOT, 'node_modules/tsx/dist/loader.mjs')).href, path.join(ROOT, script)];

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

function emptiedKeys(): Record<string, string> {
  const file = path.join(ROOT, '.env');
  if (!existsSync(file)) return {};
  const names = readFileSync(file, 'utf8').split(/\r?\n/).map((line) => /^\uFEFF?\s*([A-Za-z_0-9]+)\s*=/.exec(line)?.[1]);
  return Object.fromEntries(names.filter(Boolean).map((name) => [name, '']));
}

/** Runs a script of this package to its end. */
const run = (script: string, env: NodeJS.ProcessEnv) =>
  new Promise<void>((resolve, reject) => {
    let said = '';
    const child = spawn(process.execPath, withTypes(script), { cwd: ROOT, env });
    child.stdout.on('data', (text) => { said += text; });
    child.stderr.on('data', (text) => { said += text; });
    child.once('exit', (code) => (code ? reject(new Error(`${script} failed:\n${said.slice(-3000)}`)) : resolve()));
  });

export async function startLocalApi(options: { port?: number; env?: Record<string, string> } = {}) {
  const db = await PGlite.create({ extensions: { pg_trgm, pgcrypto, uuid_ossp } });
  await db.exec("SET TIME ZONE 'UTC'"); // as the live database; every connection shares this one session
  const databasePort = await freePort();
  const database = new PGLiteSocketServer({ db, port: databasePort, host: '127.0.0.1', maxConnections: 40 });
  await database.start();

  const port = options.port ?? (await freePort());
  const url = `http://127.0.0.1:${port}`;
  const databaseUrl = `postgresql://postgres@127.0.0.1:${databasePort}/postgres`;
  const files = mkdtempSync(path.join(tmpdir(), 'dawg-local-'));
  const env = {
    ...process.env,
    ...emptiedKeys(),
    DATABASE_URL: databaseUrl,
    NEON_DATABASE_URL: '',
    dawg_DATABASE_URL: '',
    BUNNY_STORAGE_API_KEY: '',
    CDN_PROVIDER: 'local',
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(port),
    JWT_SECRET: randomBytes(32).toString('hex'),
    COOKIE_SECRET: randomBytes(32).toString('hex'),
    RATE_LIMIT_MAX: '100000',
    DB_POOL_MAX: '1', // the database in memory mixes up queries that run side by side
    ...options.env,
  };
  const log: string[] = [];
  const api = spawn(process.execPath, withTypes('src/index.ts'), {
    cwd: files,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const keep = (text: Buffer) => { log.push(String(text)); if (log.length > 400) log.shift(); };
  api.stdout.on('data', keep);
  api.stderr.on('data', keep);

  const stop = async () => {
    if (api.exitCode === null) {
      const gone = new Promise((resolve) => api.once('exit', resolve));
      api.kill();
      await gone;
    }
    await database.stop();
    await db.close();
    rmSync(files, { recursive: true, force: true });
  };

  for (const end = Date.now() + 60_000; ; await new Promise((resolve) => setTimeout(resolve, 150))) {
    if ((await fetch(`${url}/health`).catch(() => null))?.ok) break;
    if (api.exitCode !== null || Date.now() > end) {
      await stop();
      throw new Error(`The local API did not start:\n${log.join('').slice(-4000)}`);
    }
  }
  await run('scripts/seed-media-community.ts', env); // the members and songs of Media
  return { url, databaseUrl, log, stop };
}
