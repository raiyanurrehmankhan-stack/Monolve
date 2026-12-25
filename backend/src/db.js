import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { logger } from './logger.js';

const migrationsDir = new URL('../migrations/', import.meta.url);

export function createPool({ databaseUrl, databaseSsl }) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    ssl: databaseSsl ? true : undefined,
    max: 5,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000
  });
  // Without this listener a dropped idle connection would crash the process.
  pool.on('error', error => logger.error('Idle database connection failed', error));
  return pool;
}

export async function migrate(pool) {
  const files = (await readdir(migrationsDir)).filter(f => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Stops two instances migrating at once during a deploy.
    await client.query('SELECT pg_advisory_xact_lock(718281)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map(r => r.name));
    for (const file of files.filter(f => !applied.has(f))) {
      await client.query(await readFile(new URL(file, migrationsDir), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      logger.info('Applied migration', { file });
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
