import pg from 'pg';
import { getConfig } from '../config.js';

const { Pool } = pg;

let appPool: pg.Pool | null = null;
let adminPool: pg.Pool | null = null;

export function getAppPool(): pg.Pool {
  if (!appPool) {
    appPool = new Pool({
      connectionString: getConfig().DATABASE_URL,
      max: 25,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
  }
  return appPool;
}

export function getAdminPool(): pg.Pool {
  if (!adminPool) {
    const cfg = getConfig();
    const url = cfg.DATABASE_ADMIN_URL || cfg.DATABASE_URL;
    adminPool = new Pool({
      connectionString: url,
      max: 5,
      idleTimeoutMillis: 15000
    });
  }
  return adminPool;
}

export async function closePools(): Promise<void> {
  if (appPool) {
    await appPool.end();
    appPool = null;
  }
  if (adminPool) {
    await adminPool.end();
    adminPool = null;
  }
}

/**
 * Runs a callback inside a PostgreSQL transaction scoped to a single tenant via RLS.
 * Fails closed: if orgId is empty, app.current_org_id is reset so policies return zero rows.
 */
export async function withTenant<T>(
  orgId: string,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  if (!orgId || !/^[0-9a-f-]{36}$/i.test(orgId)) {
    throw new Error('Invalid tenant organization ID');
  }
  const client = await getAppPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_org_id', $1, true)`, [orgId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Runs a callback inside a transaction WITHOUT setting tenant context (used ONLY for
 * SECURITY DEFINER lookups such as auth login/session/share-link/job-claim).
 */
export async function withAppClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getAppPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
