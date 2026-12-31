import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig } from '../config.js';
import { closePools, getAdminPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../../../db/migrations');

export async function runMigrations(): Promise<string[]> {
  const cfg = getConfig();
  const pool = getAdminPool();
  const client = await pool.connect();
  const applied: string[] = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migration (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const files = (await fs.readdir(MIGRATIONS_DIR))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const check = await client.query('SELECT 1 FROM schema_migration WHERE id = $1', [file]);
      if (check.rowCount && check.rowCount > 0) continue;

      const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migration (id) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        console.log(`[migrate] applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    // Set ai_app password from env if provided (safe literal escaping via format)
    if (cfg.APP_DB_PASSWORD) {
      await client.query(
        `DO $$ BEGIN EXECUTE format('ALTER ROLE ai_app WITH PASSWORD %L', $1); END $$;`.replace('$1', `'${cfg.APP_DB_PASSWORD.replace(/'/g, "''")}'`)
      );
    }

    return applied;
  } finally {
    client.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations()
    .then(async (list) => {
      console.log(`[migrate] complete (${list.length} new migration(s)).`);
      await closePools();
    })
    .catch(async (err) => {
      console.error('[migrate] failed:', err);
      await closePools();
      process.exit(1);
    });
}
