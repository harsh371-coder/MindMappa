import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { sha256Hex } from './crypto.js';

export interface ErrorField {
  name: string;
  problem: string;
}

export function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  requestId: string,
  fields?: readonly ErrorField[]
): FastifyReply {
  return reply.code(statusCode).send({
    error: {
      code,
      message,
      ...(fields && fields.length > 0 ? { fields } : {}),
      request_id: requestId
    }
  });
}

// In-memory sliding-window rate limiter (120 req/min general, 10 req/min AI per user)
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs = 60_000): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const list = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);
  if (list.length >= maxRequests) {
    const oldest = list[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, list);
    return { allowed: false, retryAfterSec };
  }
  list.push(now);
  rateBuckets.set(key, list);
  return { allowed: true, retryAfterSec: 0 };
}

export function parseUnknownFilters(
  query: Record<string, unknown>,
  allowedKeys: string[]
): string[] {
  const allowed = new Set([...allowedKeys, 'page_size', 'cursor']);
  return Object.keys(query).filter((k) => !allowed.has(k));
}

export function parsePageSize(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 25;
  return Math.min(100, Math.floor(n));
}

/**
 * Checks Idempotency-Key header inside the tenant transaction.
 * If already executed with the same body hash, returns the stored response.
 * If reused with a different body hash, signals 422 IDEMPOTENCY_CONFLICT.
 */
export async function checkIdempotency(
  client: pg.PoolClient,
  orgId: string,
  actorId: string,
  operation: string,
  req: FastifyRequest,
  body: unknown
): Promise<
  | { hit: false; idemKey: string | null; requestHash: string }
  | { hit: true; conflict: false; statusCode: number; responseBody: unknown }
  | { hit: true; conflict: true }
> {
  const rawKey = req.headers['idempotency-key'];
  if (!rawKey || typeof rawKey !== 'string' || !rawKey.trim()) {
    return { hit: false, idemKey: null, requestHash: '' };
  }
  const idemKey = rawKey.trim().slice(0, 128);
  const requestHash = sha256Hex(JSON.stringify(body ?? {}));

  const existing = await client.query(
    `SELECT actor_id, request_hash, status_code, response_body
     FROM idempotency_key
     WHERE organization_id = $1 AND idem_key = $2 AND operation = $3 AND expires_at > now()`,
    [orgId, idemKey, operation]
  );

  if (existing.rowCount && existing.rowCount > 0) {
    const row = existing.rows[0]!;
    if (row.actor_id !== actorId || row.request_hash !== requestHash) {
      return { hit: true, conflict: true };
    }
    return { hit: true, conflict: false, statusCode: row.status_code, responseBody: row.response_body };
  }
  return { hit: false, idemKey, requestHash };
}

export async function storeIdempotency(
  client: pg.PoolClient,
  orgId: string,
  actorId: string,
  operation: string,
  idemKey: string | null,
  requestHash: string,
  statusCode: number,
  responseBody: unknown
): Promise<void> {
  if (!idemKey) return;
  await client.query(
    `INSERT INTO idempotency_key (organization_id, idem_key, actor_id, operation, request_hash, status_code, response_body)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (organization_id, idem_key, operation) DO NOTHING`,
    [orgId, idemKey, actorId, operation, requestHash, statusCode, JSON.stringify(responseBody)]
  );
}

export function formatIsoIST(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const shifted = new Date(date.getTime() + istOffsetMs);
  return shifted.toISOString().replace('Z', '+05:30');
}

export function parseIfMatchVersion(req: FastifyRequest): number | null {
  const raw = req.headers['if-match'];
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/"/g, '').trim();
  const n = Number(cleaned);
  return Number.isInteger(n) && n >= 1 ? n : null;
}
