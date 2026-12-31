import type pg from 'pg';

const SENSITIVE_KEYS = new Set([
  'password', 'password_hash', 'token', 'token_hash', 'csrf_token',
  'encrypted_contact', 'encrypted_body', 'secret', 'api_key', 'authorization', 'cookie'
]);

export function redactSensitive(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redactSensitive);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'object' && v !== null) {
      out[k] = redactSensitive(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export interface AuditEntry {
  organizationId: string;
  actorId: string | null;
  action: string;
  objectType: string;
  objectId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  requestId: string;
}

export async function writeAuditEvent(client: pg.PoolClient, entry: AuditEntry): Promise<void> {
  await client.query(
    `INSERT INTO audit_event (organization_id, actor_id, action, object_type, object_id, before_state, after_state, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      entry.organizationId,
      entry.actorId,
      entry.action,
      entry.objectType,
      entry.objectId ?? null,
      entry.beforeState !== undefined ? JSON.stringify(redactSensitive(entry.beforeState)) : null,
      entry.afterState !== undefined ? JSON.stringify(redactSensitive(entry.afterState)) : null,
      entry.requestId
    ]
  );
}
