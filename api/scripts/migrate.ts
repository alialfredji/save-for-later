import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createDatabase } from '../src/db.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const db = createDatabase(databaseUrl);
try {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const directory = resolve('migrations');
  for (const filename of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
    const applied = await db.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [filename]);
    if (applied.rowCount) continue;
    const sql = await readFile(resolve(directory, filename), 'utf8');
    const migration = sql
      .replace(/^\s*BEGIN;\s*/i, '')
      .replace(/\s*COMMIT;\s*$/i, '');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(migration);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      await client.query('COMMIT');
      console.log(`Applied ${filename}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
} finally { await db.end(); }
