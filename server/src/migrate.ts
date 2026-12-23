/**
 * Database migration runner
 */

import { readdir, readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import type { PoolClient } from 'pg';
import { getDatabase } from './services/database.js';
import { logger } from './utils/logger.js';

// ✅ FIX: Get migrations directory relative to this file
// Works both in local dev (server/src/migrate.ts) and Vercel (api/index.ts imports from server/src/migrate.ts)
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// From server/src/migrate.ts -> server/migrations
const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');

interface Migration {
  filename: string;
  version: string;
  up: string;
  down?: string;
}

async function loadMigrations(): Promise<Migration[]> {
  const files = await readdir(MIGRATIONS_DIR);
  const sqlFiles = files.filter(f => f.endsWith('.sql')).sort();

  const migrations: Migration[] = [];

  for (const file of sqlFiles) {
    const content = await readFile(join(MIGRATIONS_DIR, file), 'utf-8');
    const parts = content.split('-- DOWN');
    
    migrations.push({
      filename: file,
      version: file.replace('.sql', ''),
      up: parts[0].replace('-- UP', '').trim(),
      down: parts[1]?.trim(),
    });
  }

  return migrations;
}

async function ensureMigrationsTable() {
  const db = getDatabase();
  await db.query(`
    CREATE TABLE IF NOT EXISTS migrations (
      id SERIAL PRIMARY KEY,
      version VARCHAR(255) UNIQUE NOT NULL,
      filename VARCHAR(255) NOT NULL,
      applied_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

async function getAppliedMigrations(): Promise<string[]> {
  const db = getDatabase();
  const result = await db.query('SELECT version FROM migrations ORDER BY id');
  return result.rows.map(r => r.version);
}

/**
 * Runs work in a real transaction. BEGIN and COMMIT must go over the same
 * connection, so this takes one client instead of calling pool.query().
 * The lock keeps two servers that start together from applying the same migration.
 */
async function inTransaction(work: (client: PoolClient) => Promise<void>) {
  const client = await getDatabase().connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('dawg-migrations'))");
    await work(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function applyMigration(migration: Migration) {
  await inTransaction(async (client) => {
    const done = await client.query('SELECT 1 FROM migrations WHERE version = $1', [migration.version]);
    if (done.rows.length > 0) return;
    await client.query(migration.up);
    await client.query('INSERT INTO migrations (version, filename) VALUES ($1, $2)', [migration.version, migration.filename]);
    logger.info(`Migration ${migration.version} applied`);
  });
}

async function rollbackMigration(migration: Migration) {
  const { down } = migration;
  if (!down) {
    logger.warn(`No rollback script for migration: ${migration.version}`);
    return;
  }
  await inTransaction(async (client) => {
    await client.query(down);
    await client.query('DELETE FROM migrations WHERE version = $1', [migration.version]);
    logger.info(`Migration ${migration.version} rolled back`);
  });
}

export async function runMigrations() {
  logger.info('Starting database migrations...');
  
  await ensureMigrationsTable();
  const applied = await getAppliedMigrations();
  const migrations = await loadMigrations();
  
  const pending = migrations.filter(m => !applied.includes(m.version));
  
  if (pending.length === 0) {
    logger.info('No pending migrations');
    return;
  }

  logger.info(`Found ${pending.length} pending migration(s)`);

  for (const migration of pending) {
    await applyMigration(migration);
  }

  logger.info('All migrations completed');
}

export async function rollbackLastMigration() {
  logger.info('Rolling back last migration...');
  
  await ensureMigrationsTable();
  const applied = await getAppliedMigrations();
  const migrations = await loadMigrations();
  
  const lastApplied = applied[applied.length - 1];
  const migration = migrations.find(m => m.version === lastApplied);
  
  if (!migration) {
    logger.warn('No migration to rollback');
    return;
  }

  await rollbackMigration(migration);
}

// CLI. pathToFileURL also handles spaces and letters like İ in the folder name.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2];

  if (command === 'up') {
    runMigrations().then(() => process.exit(0)).catch(err => {
      logger.error(err);
      process.exit(1);
    });
  } else if (command === 'down') {
    rollbackLastMigration().then(() => process.exit(0)).catch(err => {
      logger.error(err);
      process.exit(1);
    });
  } else {
    console.log('Usage: npm run migrate [up|down]');
    process.exit(1);
  }
}

