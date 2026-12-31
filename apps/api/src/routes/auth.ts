import type { FastifyInstance } from 'fastify';
import { LoginRequestSchema } from '@ai/contracts';
import { getConfig, getNow } from '../config.js';
import { withAppClient, withTenant } from '../db/pool.js';
import { writeAuditEvent } from '../lib/audit.js';
import { hasRole, requireAuth } from '../lib/auth.js';
import { hashPassword, randomToken, sha256Hex, verifyPassword } from '../lib/crypto.js';
import { checkRateLimit, formatIsoIST, sendError } from '../lib/http.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/auth/login', async (req, reply) => {
    const parsed = LoginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Valid email and password are required.', req.reqId);
    }
    const { email, password } = parsed.data;
    const rl = checkRateLimit(`login:${req.ip}:${email.toLowerCase()}`, 10, 60_000);
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSec));
      return sendError(reply, 429, 'RATE_LIMITED', 'Too many login attempts. Please wait and try again.', req.reqId);
    }

    const candidates = await withAppClient(async (client) => {
      const res = await client.query('SELECT * FROM auth_lookup_users_by_email($1)', [email]);
      return res.rows;
    });

    if (candidates.length === 0) {
      return sendError(reply, 401, 'INVALID_LOGIN', 'Invalid email or password.', req.reqId);
    }

    const userRow = candidates[0]!;
    const now = getNow();
    if (userRow.locked_until && new Date(userRow.locked_until).getTime() > now.getTime()) {
      return sendError(reply, 423, 'LOGIN_LOCKED', 'Sign-in is temporarily locked after repeated failed attempts. Try again in 15 minutes.', req.reqId);
    }

    if (userRow.status !== 'active') {
      return sendError(reply, 401, 'INVALID_LOGIN', 'Invalid email or password.', req.reqId);
    }

    // Match against any candidate matching email across orgs (usually 1 unique user)
    let matched = null;
    for (const c of candidates) {
      if (c.status === 'active' && (await verifyPassword(c.password_hash, password))) {
        matched = c;
        break;
      }
    }

    if (!matched) {
      await withTenant(userRow.organization_id, async (client) => {
        const nextFails = Number(userRow.failed_login_attempts ?? 0) + 1;
        const lockUntil = nextFails >= 5 ? new Date(now.getTime() + 15 * 60 * 1000).toISOString() : null;
        await client.query(
          `UPDATE app_user SET failed_login_attempts = $1, locked_until = $2, updated_at = now() WHERE id = $3`,
          [nextFails, lockUntil, userRow.id]
        );
        await writeAuditEvent(client, {
          organizationId: userRow.organization_id,
          actorId: userRow.id,
          action: 'auth.login_failed',
          objectType: 'app_user',
          objectId: userRow.id,
          afterState: { failedAttempts: nextFails, locked: Boolean(lockUntil) },
          requestId: req.reqId
        });
      });
      return sendError(reply, 401, 'INVALID_LOGIN', 'Invalid email or password.', req.reqId);
    }

    const cfg = getConfig();
    const rawToken = randomToken(32);
    const tokenHash = sha256Hex(rawToken);
    const csrfToken = randomToken(24);
    const expiresAt = new Date(Date.now() + 10 * 60 * 60 * 1000);

    await withTenant(matched.organization_id, async (client) => {
      await client.query(
        `UPDATE app_user SET failed_login_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1`,
        [matched.id]
      );
      await client.query(
        `INSERT INTO user_session (organization_id, user_id, token_hash, csrf_token, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [matched.organization_id, matched.id, tokenHash, csrfToken, expiresAt.toISOString()]
      );
      await writeAuditEvent(client, {
        organizationId: matched.organization_id,
        actorId: matched.id,
        action: 'auth.login_success',
        objectType: 'user_session',
        objectId: matched.id,
        afterState: { roles: matched.roles },
        requestId: req.reqId
      });
    });

    const isSecure = cfg.APP_ORIGIN.startsWith('https://');
    reply
      .setCookie(cfg.SESSION_COOKIE_NAME, rawToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecure,
        path: '/',
        expires: expiresAt
      })
      .setCookie(cfg.CSRF_COOKIE_NAME, csrfToken, {
        httpOnly: false,
        sameSite: 'lax',
        secure: isSecure,
        path: '/',
        expires: expiresAt
      });

    return reply.send({
      user: {
        id: matched.id,
        name: matched.full_name,
        email: matched.email,
        roles: matched.roles,
        preferred_language: matched.preferred_language ?? 'en'
      },
      organization: {
        id: matched.organization_id,
        name: matched.organization_name,
        slug: matched.organization_slug
      },
      csrf_token: csrfToken,
      expires_at: formatIsoIST(expiresAt)
    });
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const cfg = getConfig();

    await withTenant(user.organizationId, async (client) => {
      await client.query(`UPDATE user_session SET revoked_at = now() WHERE id = $1`, [user.sessionId]);
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'auth.logout',
        objectType: 'user_session',
        objectId: user.sessionId,
        requestId: req.reqId
      });
    });

    reply
      .clearCookie(cfg.SESSION_COOKIE_NAME, { path: '/' })
      .clearCookie(cfg.CSRF_COOKIE_NAME, { path: '/' });
    return reply.send({ logged_out: true });
  });

  // Self-service password change for any signed-in user (all 7 roles)
  app.post('/api/v1/auth/change-password', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as { current_password?: string; new_password?: string };
    const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';

    if (!currentPassword || newPassword.length < 8) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Current password and a new password of at least 8 characters are required.', req.reqId);
    }
    if (newPassword === currentPassword) {
      return sendError(reply, 422, 'VALIDATION_ERROR', 'New password must be different from your current password.', req.reqId);
    }

    const result = await withTenant(user.organizationId, async (client) => {
      const uRes = await client.query(`SELECT id, password_hash FROM app_user WHERE id = $1`, [user.id]);
      if (!uRes.rowCount) return { err: [404, 'NOT_FOUND', 'Account not found.'] as const };
      const ok = await verifyPassword(uRes.rows[0]!.password_hash, currentPassword);
      if (!ok) {
        return { err: [401, 'INVALID_LOGIN', 'Current password is incorrect.'] as const };
      }

      const nextHash = await hashPassword(newPassword);
      await client.query(
        `UPDATE app_user SET password_hash = $1, failed_login_attempts = 0, locked_until = NULL, updated_at = now(), updated_by = $2 WHERE id = $2`,
        [nextHash, user.id]
      );
      // Revoke all other active sessions for this user (keep current session alive)
      await client.query(
        `UPDATE user_session SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
        [user.id, user.sessionId]
      );
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'auth.password_changed',
        objectType: 'app_user',
        objectId: user.id,
        afterState: { other_sessions_revoked: true },
        requestId: req.reqId
      });
      return { body: { changed: true, message: 'Password updated successfully.' } };
    });

    if ('err' in result && result.err) {
      return sendError(reply, result.err[0], result.err[1], result.err[2], req.reqId);
    }
    return reply.send(result.body);
  });

  app.get('/api/v1/me', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const cfg = getConfig();

    const extra = await withTenant(user.organizationId, async (client) => {
      const enrol = await client.query(
        `SELECT e.id AS enrolment_id, e.class_id, c.name AS class_name, c.display_id AS class_display_id, e.roll_number
         FROM enrolment e
         JOIN class_group c ON c.id = e.class_id
         WHERE e.learner_id = $1 AND e.status = 'active'
         LIMIT 1`,
        [user.id]
      );
      return { enrolment: enrol.rows[0] ?? null };
    });

    return reply.send({
      user: {
        id: user.id,
        name: user.fullName,
        email: user.email,
        roles: user.roles,
        preferred_language: user.preferredLanguage
      },
      organization: {
        id: user.organizationId,
        name: user.organizationName,
        slug: user.organizationSlug
      },
      enrolment: extra.enrolment,
      csrf_token: user.csrfToken,
      demo_mode: cfg.DEMO_MODE,
      ai_mode: cfg.AI_MODE,
      expires_at: formatIsoIST(user.expiresAt)
    });
  });

  app.put('/api/v1/me/language', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as { language?: string };
    const lang = body.language;
    if (lang !== 'en' && lang !== 'hi' && lang !== 'mr') {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Language must be en, hi, or mr.', req.reqId);
    }
    await withTenant(user.organizationId, async (client) => {
      await client.query(`UPDATE app_user SET preferred_language = $1, updated_at = now() WHERE id = $2`, [lang, user.id]);
    });
    return reply.send({ language: lang });
  });

  app.get('/api/v1/jobs/:job_id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { job_id } = req.params as { job_id: string };
    if (!/^[0-9a-f-]{36}$/i.test(job_id)) {
      return sendError(reply, 404, 'NOT_FOUND', 'Job not found.', req.reqId);
    }

    const row = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT id, kind, status, result, error_message, attempts, max_attempts, created_at, updated_at
         FROM job WHERE id = $1`,
        [job_id]
      );
      return res.rows[0] ?? null;
    });

    if (!row) {
      return sendError(reply, 404, 'NOT_FOUND', 'Job not found.', req.reqId);
    }
    return reply.send(row);
  });

  app.get('/api/v1/audit', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      if (hasRole(user, ['admin', 'coordinator'])) {
        const res = await client.query(
          `SELECT a.id, a.occurred_at, a.actor_id, u.full_name AS actor_name, a.action,
                  a.object_type, a.object_id, a.before_state, a.after_state, a.request_id
           FROM audit_event a
           LEFT JOIN app_user u ON u.id = a.actor_id
           ORDER BY a.occurred_at DESC
           LIMIT 100`
        );
        return res.rows;
      }
      const res = await client.query(
        `SELECT a.id, a.occurred_at, a.actor_id, u.full_name AS actor_name, a.action,
                a.object_type, a.object_id, a.before_state, a.after_state, a.request_id
         FROM audit_event a
         LEFT JOIN app_user u ON u.id = a.actor_id
         WHERE a.actor_id = $1
         ORDER BY a.occurred_at DESC
         LIMIT 100`,
        [user.id]
      );
      return res.rows;
    });
    return reply.send({ events: rows });
  });
}
