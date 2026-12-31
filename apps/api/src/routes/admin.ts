import type { FastifyInstance } from 'fastify';
import { ClassImportPreviewSchema } from '@ai/contracts';
import { parseRosterCsv } from '@ai/domain';
import { getConfig, getNow } from '../config.js';
import { withTenant } from '../db/pool.js';
import { writeAuditEvent } from '../lib/audit.js';
import { requireAuth, requireRoles } from '../lib/auth.js';
import { hashPassword, randomToken } from '../lib/crypto.js';
import { sendError } from '../lib/http.js';

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/competencies', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(`SELECT id, code, unit, title, description, order_index FROM competency WHERE status = 'active' ORDER BY order_index ASC`);
      return res.rows;
    });
    return reply.send({ competencies: rows });
  });

  // Admin overview (accounts, classes, consent status, AI budget — NO answers or counsellor notes!)
  app.get('/api/v1/admin/overview', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['admin', 'coordinator'], req, reply)) return;
    const today = getNow().toISOString().slice(0, 10);

    const data = await withTenant(user.organizationId, async (client) => {
      const users = await client.query(
        `SELECT id, full_name, email, roles, status, locked_until, preferred_language, created_at
         FROM app_user ORDER BY full_name ASC`
      );
      const classes = await client.query(
        `SELECT c.id, c.display_id, c.name, c.grade, c.section, c.roster_refreshed_at,
                (SELECT count(*)::int FROM enrolment e WHERE e.class_id = c.id AND e.status = 'active') AS learner_count
         FROM class_group c ORDER BY c.grade DESC, c.section ASC`
      );
      const consents = await client.query(
        `SELECT gc.id, u.full_name AS learner_name, c.name AS class_name, gc.scope, gc.given_by, gc.valid_until, gc.withdrawn_at
         FROM guidance_consent gc
         JOIN enrolment e ON e.id = gc.enrolment_id
         JOIN app_user u ON u.id = e.learner_id
         JOIN class_group c ON c.id = e.class_id
         ORDER BY gc.updated_at DESC`
      );
      const budget = await client.query(
        `SELECT budget_date, limit_paise, reserved_paise, spent_paise, warned_80
         FROM daily_budget WHERE budget_date = $1`,
        [today]
      );
      const aiCalls = await client.query(
        `SELECT id, task, mode, model, prompt_version, validation_status, tokens_in, tokens_out,
                cost_paise, latency_ms, created_at
         FROM ai_call ORDER BY created_at DESC LIMIT 25`
      );
      return {
        users: users.rows,
        classes: classes.rows,
        consents: consents.rows,
        budget: budget.rows[0]
          ? {
              ...budget.rows[0],
              limit_inr: Number((budget.rows[0].limit_paise / 100).toFixed(2)),
              spent_inr: Number((budget.rows[0].spent_paise / 100).toFixed(2)),
              pct_used: Math.round(((budget.rows[0].spent_paise + budget.rows[0].reserved_paise) / Math.max(1, budget.rows[0].limit_paise)) * 100)
            }
          : { limit_inr: getConfig().AI_DAILY_LIMIT_INR, spent_inr: 0, pct_used: 0, warned_80: false },
        ai_calls: aiCalls.rows.map((a) => ({
          ...a,
          cost_inr: Number((a.cost_paise / 100).toFixed(2)),
          currency: 'INR'
        }))
      };
    });
    return reply.send(data);
  });

  // Admin: create a new teacher, learner, or staff account (and optionally assign/enrol in a class)
  app.post('/api/v1/admin/users', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['admin'], req, reply)) return;

    const body = (req.body ?? {}) as {
      full_name?: string;
      email?: string;
      role?: string;
      class_id?: string;
      subject?: string;
      password?: string;
    };
    const fullName = (body.full_name ?? '').trim();
    const email = (body.email ?? '').trim().toLowerCase();
    const allowedRoles = ['learner', 'teacher', 'reviewer', 'coordinator', 'trainer', 'counsellor', 'admin'];
    const role = (body.role ?? '').trim().toLowerCase();

    if (fullName.length < 2 || !email.includes('@') || !allowedRoles.includes(role)) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Provide a valid full_name, email, and role.', req.reqId);
    }
    if (body.password && body.password.length < 8) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Password must be at least 8 characters (or leave blank to auto-generate).', req.reqId);
    }

    const tempPassword = body.password?.trim() || `Temp-${randomToken(6)}`;
    const pwHash = await hashPassword(tempPassword);

    const outcome = await withTenant(user.organizationId, async (client) => {
      const exists = await client.query(`SELECT 1 FROM app_user WHERE lower(email::text) = lower($1)`, [email]);
      if (exists.rowCount && exists.rowCount > 0) {
        return { err: [409, 'EMAIL_EXISTS', 'An account with this email already exists in this school.'] as const };
      }

      const uIns = await client.query(
        `INSERT INTO app_user (organization_id, email, full_name, password_hash, roles, status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,'active',$6,$6)
         RETURNING id, full_name, email, roles, status, created_at`,
        [user.organizationId, email, fullName, pwHash, [role], user.id]
      );
      const createdUser = uIns.rows[0]!;
      let assignedClass: string | null = null;

      if (body.class_id && (role === 'teacher' || role === 'learner')) {
        const clsRes = await client.query(`SELECT id, name FROM class_group WHERE id = $1`, [body.class_id]);
        if (!clsRes.rowCount) {
          return { err: [404, 'NOT_FOUND', 'Selected class not found.'] as const };
        }
        assignedClass = clsRes.rows[0]!.name as string;
        if (role === 'teacher') {
          await client.query(
            `INSERT INTO teacher_assignment (organization_id, class_id, teacher_id, subject, created_by, updated_by)
             VALUES ($1,$2,$3,$4,$5,$5) ON CONFLICT DO NOTHING`,
            [user.organizationId, body.class_id, createdUser.id, (body.subject ?? 'Physics').trim() || 'Physics', user.id]
          );
        } else {
          const nextRollRes = await client.query(
            `SELECT coalesce(max(roll_number), 0)::int + 1 AS next_roll FROM enrolment WHERE class_id = $1`,
            [body.class_id]
          );
          const roll = Number(nextRollRes.rows[0]!.next_roll);
          const codePrefix = String(assignedClass).replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'CLS';
          await client.query(
            `INSERT INTO enrolment (organization_id, class_id, learner_id, roll_number, display_code, created_by, updated_by)
             VALUES ($1,$2,$3,$4,$5,$6,$6)`,
            [user.organizationId, body.class_id, createdUser.id, roll, `${codePrefix}-${String(roll).padStart(2, '0')}`, user.id]
          );
        }
      }

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'admin.user_created',
        objectType: 'app_user',
        objectId: createdUser.id,
        afterState: { email, role, class_name: assignedClass },
        requestId: req.reqId
      });

      return {
        body: {
          user: createdUser,
          assigned_class: assignedClass,
          temporary_password: tempPassword
        }
      };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.code(201).send(outcome.body);
  });

  // Admin: reset any user's password in the same school, unlock account & revoke existing sessions
  app.post('/api/v1/admin/users/:id/reset-password', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['admin'], req, reply)) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { new_password?: string };

    if (body.new_password && body.new_password.length < 8) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'New password must be at least 8 characters (or leave blank to auto-generate).', req.reqId);
    }
    const tempPassword = body.new_password?.trim() || `Reset-${randomToken(6)}`;
    const pwHash = await hashPassword(tempPassword);

    const updated = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `UPDATE app_user
         SET password_hash = $1, failed_login_attempts = 0, locked_until = NULL, updated_at = now(), updated_by = $2
         WHERE id = $3
         RETURNING id, full_name, email`,
        [pwHash, user.id, id]
      );
      if (!res.rowCount) return null;
      await client.query(`UPDATE user_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'admin.password_reset',
        objectType: 'app_user',
        objectId: id,
        afterState: { unlocked: true, sessions_revoked: true },
        requestId: req.reqId
      });
      return res.rows[0]!;
    });

    if (!updated) return sendError(reply, 404, 'NOT_FOUND', 'User not found in this school.', req.reqId);
    return reply.send({
      user: updated,
      temporary_password: tempPassword,
      message: 'Password reset, account unlocked, and active sessions revoked.'
    });
  });

  // CSV class roster import preview & confirmed import (AC-S8)
  app.post('/api/v1/admin/class-imports', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['admin'], req, reply)) return;
    const parsed = ClassImportPreviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Provide CSV text (name,roll_number,class).', req.reqId);
    }

    const preview = parseRosterCsv(parsed.data.csv);
    if (!parsed.data.confirm) {
      return reply.send({ mode: 'preview', ...preview });
    }

    const imported = await withTenant(user.organizationId, async (client) => {
      let insertedCount = 0;
      const skipped: string[] = [];

      for (const row of preview.rows) {
        if (row.error) {
          skipped.push(row.error);
          continue;
        }
        let clsRes = await client.query(`SELECT id FROM class_group WHERE lower(name) = lower($1) OR lower(display_id) = lower($1) LIMIT 1`, [row.className]);
        if (!clsRes.rowCount) {
          const [grade = '10', section = 'A'] = row.className.split('-');
          clsRes = await client.query(
            `INSERT INTO class_group (organization_id, display_id, name, grade, section, created_by, updated_by)
             VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING id`,
            [user.organizationId, `CLS-${row.className}`, row.className, grade, section, user.id]
          );
        }
        const classId = clsRes.rows[0]!.id as string;

        const existingRoll = await client.query(`SELECT 1 FROM enrolment WHERE class_id = $1 AND roll_number = $2`, [classId, row.rollNumber]);
        if (existingRoll.rowCount && existingRoll.rowCount > 0) {
          skipped.push(`Row ${row.rowNumber}: roll number ${row.rollNumber} already exists in ${row.className}`);
          continue;
        }

        const safeSlug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
        const email = `${safeSlug}.${row.rollNumber}@import.example`;
        const pwHash = await hashPassword(randomToken(12));
        const uRes = await client.query(
          `INSERT INTO app_user (organization_id, email, full_name, password_hash, roles, status, created_by, updated_by)
           VALUES ($1,$2,$3,$4,ARRAY['learner']::text[],'active',$5,$5)
           ON CONFLICT (organization_id, email) DO UPDATE SET full_name = EXCLUDED.full_name
           RETURNING id`,
          [user.organizationId, email, row.name, pwHash, user.id]
        );
        await client.query(
          `INSERT INTO enrolment (organization_id, class_id, learner_id, roll_number, display_code, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$6) ON CONFLICT DO NOTHING`,
          [user.organizationId, classId, uRes.rows[0]!.id, row.rollNumber, `${row.className}-${String(row.rollNumber).padStart(2, '0')}`, user.id]
        );
        insertedCount += 1;
      }

      await client.query(`UPDATE class_group SET roster_refreshed_at = now() WHERE organization_id = $1`, [user.organizationId]);
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'admin.class_import_confirmed',
        objectType: 'class_group',
        afterState: { insertedCount, skippedCount: skipped.length },
        requestId: req.reqId
      });

      return { mode: 'imported', inserted_count: insertedCount, skipped };
    });

    return reply.send(imported);
  });
}
