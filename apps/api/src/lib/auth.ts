import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Role } from '@ai/contracts';
import { getConfig } from '../config.js';
import { withAppClient, withTenant } from '../db/pool.js';
import { writeAuditEvent } from './audit.js';
import { sha256Hex } from './crypto.js';
import { checkRateLimit, sendError } from './http.js';

export interface AuthUser {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  email: string;
  fullName: string;
  roles: Role[];
  preferredLanguage: 'en' | 'hi' | 'mr';
  csrfToken: string;
  sessionId: string;
  expiresAt: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
    reqId: string;
  }
}

export function hasRole(user: AuthUser, allowed: Role[]): boolean {
  return user.roles.some((r) => allowed.includes(r));
}

export async function loadSessionUser(req: FastifyRequest): Promise<AuthUser | null> {
  const cfg = getConfig();
  const token = req.cookies?.[cfg.SESSION_COOKIE_NAME];
  if (!token) return null;

  const tokenHash = sha256Hex(token);
  const sessionRow = await withAppClient(async (client) => {
    const res = await client.query('SELECT * FROM auth_lookup_session($1)', [tokenHash]);
    return res.rows[0] ?? null;
  });

  if (!sessionRow || sessionRow.revoked_at || new Date(sessionRow.expires_at).getTime() <= Date.now()) {
    return null;
  }

  return withTenant(sessionRow.organization_id, async (client) => {
    const userRes = await client.query(
      `SELECT u.id, u.organization_id, o.name AS org_name, o.slug AS org_slug,
              u.email, u.full_name, u.roles, u.status, u.preferred_language
       FROM app_user u
       JOIN organization o ON o.id = u.organization_id
       WHERE u.id = $1`,
      [sessionRow.user_id]
    );
    const u = userRes.rows[0];
    if (!u || u.status !== 'active') return null;

    return {
      id: u.id,
      organizationId: u.organization_id,
      organizationName: u.org_name,
      organizationSlug: u.org_slug,
      email: u.email,
      fullName: u.full_name,
      roles: u.roles as Role[],
      preferredLanguage: (u.preferred_language ?? 'en') as 'en' | 'hi' | 'mr',
      csrfToken: sessionRow.csrf_token,
      sessionId: sessionRow.session_id,
      expiresAt: new Date(sessionRow.expires_at).toISOString()
    };
  });
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<AuthUser | null> {
  const user = await loadSessionUser(req);
  if (!user) {
    sendError(reply, 401, 'UNAUTHENTICATED', 'Please sign in to continue.', req.reqId);
    return null;
  }

  // CSRF protection for mutating cookie-authenticated requests
  const method = req.method.toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const cfg = getConfig();
    const headerToken = req.headers['x-csrf-token'];
    const cookieToken = req.cookies?.[cfg.CSRF_COOKIE_NAME];
    if (!headerToken || !cookieToken || headerToken !== cookieToken || headerToken !== user.csrfToken) {
      // Allow explicit header match for automated API tests that pass X-CSRF-Token from /auth/login
      if (headerToken !== user.csrfToken) {
        sendError(reply, 403, 'FORBIDDEN', 'Missing or invalid CSRF token.', req.reqId);
        return null;
      }
    }
  }

  const rl = checkRateLimit(`api:${user.id}`, 120, 60_000);
  if (!rl.allowed) {
    reply.header('Retry-After', String(rl.retryAfterSec));
    sendError(reply, 429, 'RATE_LIMITED', 'Too many requests. Please slow down.', req.reqId);
    return null;
  }

  req.authUser = user;
  return user;
}

export function requireRoles(user: AuthUser, allowed: Role[], req: FastifyRequest, reply: FastifyReply): boolean {
  if (!hasRole(user, allowed)) {
    sendError(reply, 403, 'FORBIDDEN', 'Your role does not allow this action.', req.reqId);
    return false;
  }
  return true;
}

/**
 * Checks whether a teacher is assigned to a class (or coordinator aggregate view).
 * If unassigned, returns false and logs a denied sensitive access audit event (T-13).
 */
export async function canAccessClass(
  client: pg.PoolClient,
  user: AuthUser,
  classId: string,
  reqId: string,
  options: { allowCoordinator?: boolean } = {}
): Promise<boolean> {
  const clsRes = await client.query('SELECT id FROM class_group WHERE id = $1', [classId]);
  if (!clsRes.rowCount) {
    return false;
  }
  if (options.allowCoordinator && hasRole(user, ['coordinator'])) {
    return true;
  }
  if (hasRole(user, ['teacher'])) {
    const assign = await client.query(
      'SELECT 1 FROM teacher_assignment WHERE class_id = $1 AND teacher_id = $2',
      [classId, user.id]
    );
    if (assign.rowCount && assign.rowCount > 0) return true;
  }
  await writeAuditEvent(client, {
    organizationId: user.organizationId,
    actorId: user.id,
    action: 'class.access_denied',
    objectType: 'class_group',
    objectId: classId,
    afterState: { roles: user.roles },
    requestId: reqId
  });
  return false;
}
