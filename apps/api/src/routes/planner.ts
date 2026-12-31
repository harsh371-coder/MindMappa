import type { FastifyInstance } from 'fastify';
import { ContentDecisionSchema, LessonPlanDraftRequestSchema } from '@ai/contracts';
import { validateLessonDraft, type LessonPart } from '@ai/domain';
import { getConfig } from '../config.js';
import { withTenant } from '../db/pool.js';
import { callAiGateway } from '../lib/aiGateway.js';
import { writeAuditEvent } from '../lib/audit.js';
import { canAccessClass, hasRole, requireAuth, requireRoles } from '../lib/auth.js';
import { checkIdempotency, checkRateLimit, sendError, storeIdempotency } from '../lib/http.js';

export async function plannerAndReviewRoutes(app: FastifyInstance): Promise<void> {
  // Source library
  app.get('/api/v1/content/sources', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'reviewer', 'coordinator'], req, reply)) return;
    const sources = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT cs.id, cs.code, cs.title, cs.page_ref, cs.passage, cs.origin_note, cs.status,
                cs.retired_at, cs.version, cs.review_comment, c.code AS competency_code, c.title AS competency_title,
                u.full_name AS author_name
         FROM content_source cs
         JOIN competency c ON c.id = cs.competency_id
         LEFT JOIN app_user u ON u.id = cs.author_id
         ORDER BY cs.code ASC`
      );
      return res.rows;
    });
    return reply.send({ sources });
  });

  // Reviewer queue (AC-S8 — reviewer NEVER sees learner names or marks!)
  app.get('/api/v1/content/review-queue', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['reviewer', 'teacher'], req, reply)) return;

    const queue = await withTenant(user.organizationId, async (client) => {
      const items = await client.query(
        `SELECT i.id, i.display_id AS code, 'item' AS object_type, i.stem AS title, i.status, i.review_comment,
                u.full_name AS author_name, c.code AS competency_code,
                (SELECT count(*)::int FROM item_option o WHERE o.item_id = i.id AND o.is_correct) AS correct_count,
                (SELECT count(*)::int FROM item_option o WHERE o.item_id = i.id AND o.misconception_id IS NOT NULL) AS tagged_count
         FROM item i
         JOIN competency c ON c.id = i.competency_id
         LEFT JOIN app_user u ON u.id = i.author_id
         ORDER BY CASE WHEN i.status = 'in_review' THEN 0 WHEN i.status = 'returned' THEN 1 ELSE 2 END, i.display_id ASC`
      );
      const sources = await client.query(
        `SELECT cs.id, cs.code, 'content_source' AS object_type, cs.title, cs.status, cs.review_comment,
                u.full_name AS author_name, c.code AS competency_code
         FROM content_source cs
         JOIN competency c ON c.id = cs.competency_id
         LEFT JOIN app_user u ON u.id = cs.author_id
         ORDER BY cs.code ASC`
      );
      const experiments = await client.query(
        `SELECT ev.id, ex.code, 'experiment_version' AS object_type, ex.title || ' (' || ev.version_label || ')' AS title,
                ev.status, ev.review_comment, 'Physics Dept' AS author_name, 'LAB' AS competency_code
         FROM experiment_version ev
         JOIN experiment ex ON ex.id = ev.experiment_id
         ORDER BY ex.code ASC`
      );
      return {
        items: items.rows,
        sources: sources.rows,
        experiments: experiments.rows
      };
    });
    return reply.send(queue);
  });

  // Reviewer approves, returns (comment required), or retires content
  app.post('/api/v1/content/:id/decision', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['reviewer'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = ContentDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid content decision payload.', req.reqId);
    }
    const { object_type, decision, comment } = parsed.data;
    if (decision === 'returned' && (!comment || comment.trim().length < 5)) {
      return sendError(reply, 422, 'REASON_REQUIRED', 'A comment is required when returning content to its author.', req.reqId);
    }

    const updated = await withTenant(user.organizationId, async (client) => {
      let table = 'item';
      if (object_type === 'content_source') table = 'content_source';
      else if (object_type === 'experiment_version') table = 'experiment_version';
      else if (object_type === 'misconception') table = 'misconception';

      if (table === 'item' && decision === 'approved') {
        const check = await client.query(
          `SELECT i.kind, (SELECT count(*)::int FROM item_option o WHERE o.item_id = i.id AND o.is_correct) AS correct_cnt
           FROM item i WHERE i.id = $1`,
          [id]
        );
        if (check.rows[0]?.kind === 'choice' && Number(check.rows[0].correct_cnt) !== 1) {
          return { err: [422, 'VALIDATION_ERROR', 'Choice item must have exactly one correct option before approval.'] as const };
        }
      }

      const retiredSet = table === 'content_source' && decision === 'retired' ? ', retired_at = now()' : '';
      const res = await client.query(
        `UPDATE ${table} SET status = $1, review_comment = $2 ${retiredSet}, version = version + 1, updated_at = now(), updated_by = $3
         WHERE id = $4 RETURNING id, status`,
        [decision, comment ?? null, user.id, id]
      );
      if (!res.rowCount) return { err: [404, 'NOT_FOUND', 'Content item not found.'] as const };

      await client.query(
        `INSERT INTO review_decision (organization_id, object_type, object_id, reviewer_id, decision, comment, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$4,$4)`,
        [user.organizationId, object_type, id, user.id, decision, comment ?? null]
      );
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: `content.${decision}`,
        objectType: object_type,
        objectId: id,
        afterState: { decision, comment },
        requestId: req.reqId
      });
      return { body: res.rows[0] };
    });

    if ('err' in updated && updated.err) {
      return sendError(reply, updated.err[0], updated.err[1], updated.err[2], req.reqId);
    }
    return reply.send(updated.body);
  });

  // List teacher lesson plans
  app.get('/api/v1/lesson-plans', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'reviewer'], req, reply)) return;

    const plans = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT lp.*, c.name AS class_name,
                (SELECT json_build_object('version_number', v.version_number, 'parts', v.parts, 'total_min', v.total_min, 'adjusted', v.adjusted, 'adjustment_note', v.adjustment_note, 'issues', v.issues)
                 FROM lesson_plan_version v WHERE v.lesson_plan_id = lp.id ORDER BY v.version_number DESC LIMIT 1) AS latest_version,
                EXISTS (
                  SELECT 1 FROM lesson_plan_source lps
                  JOIN content_source cs ON cs.id = lps.content_source_id
                  WHERE lps.lesson_plan_id = lp.id AND cs.status = 'retired'
                ) AS has_retired_source
         FROM lesson_plan lp
         JOIN class_group c ON c.id = lp.class_id
         WHERE ($1::boolean OR EXISTS (SELECT 1 FROM teacher_assignment ta WHERE ta.class_id = lp.class_id AND ta.teacher_id = $2))
         ORDER BY lp.created_at DESC`,
        [hasRole(user, ['reviewer']), user.id]
      );
      return res.rows;
    });
    return reply.send({ plans });
  });

  // TeachPilot: generate source-grounded lesson plan draft (AC-M3, T-16, T-17)
  app.post('/api/v1/lesson-plans/drafts', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;

    const aiRl = checkRateLimit(`ai:${user.id}`, 10, 60_000);
    if (!aiRl.allowed) {
      reply.header('Retry-After', String(aiRl.retryAfterSec));
      return sendError(reply, 429, 'RATE_LIMITED', 'AI task limit reached (10 per minute). Please wait.', req.reqId);
    }

    const parsed = LessonPlanDraftRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid lesson plan request.', req.reqId);
    }
    const cfg = getConfig();
    const rawBody = req.body as Record<string, unknown>;
    const modeOverride = cfg.DEMO_MODE && typeof rawBody['mode_override'] === 'string'
      ? (rawBody['mode_override'] as 'fixed' | 'slow' | 'invalid_json' | 'wrong_quote' | 'down')
      : undefined;
    const body = parsed.data;

    const outcome = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, body.class_id, req.reqId);
      if (!ok) return { err: [404, 'NOT_FOUND', 'Class not found or not assigned.'] as const };

      const idem = await checkIdempotency(client, user.organizationId, user.id, 'lesson_draft', req, body);
      if (idem.hit) return idem;

      // Permission-filtered approved sources BEFORE calling model!
      const srcRes = await client.query(
        `SELECT cs.id, cs.code, cs.competency_id, cs.title, cs.page_ref, cs.passage
         FROM content_source cs
         WHERE cs.competency_id = ANY($1::uuid[]) AND cs.status = 'approved'
         ORDER BY cs.code ASC`,
        [body.competency_ids]
      );

      // EVERY selected competency must have at least one approved source (blocks ELE-01 + ELE-06 with ZERO AI calls!)
      const coveredCompIds = new Set(srcRes.rows.map((s) => s.competency_id as string));
      const missingCompIds = body.competency_ids.filter((cid) => !coveredCompIds.has(cid));
      if (srcRes.rows.length === 0 || missingCompIds.length > 0) {
        const missingRes = missingCompIds.length > 0
          ? await client.query(`SELECT code FROM competency WHERE id = ANY($1::uuid[]) ORDER BY code ASC`, [missingCompIds])
          : { rows: [] };
        const missingCodes = missingRes.rows.map((r) => r.code as string).join(', ');
        return {
          err: [
            422,
            'NO_APPROVED_SOURCE',
            missingCodes
              ? `No reviewed material exists for: ${missingCodes}. Remove uncovered competencies or use the manual template.`
              : 'No reviewed material exists for the selected competency. Please use the empty manual template.'
          ] as const
        };
      }

      // Gather synthetic learner names & roll codes for free-text PII scrubbing before calling AI (T-16)
      const rosterRes = await client.query(
        `SELECT u.full_name, e.display_code, e.roll_number::text AS roll
         FROM enrolment e JOIN app_user u ON u.id = e.learner_id WHERE e.class_id = $1`,
        [body.class_id]
      );
      const rosterTerms: string[] = [];
      for (const r of rosterRes.rows) {
        const full = String(r.full_name ?? '');
        if (full.length >= 3) rosterTerms.push(full);
        const first = full.split(' ')[0] ?? '';
        if (first.length >= 3) rosterTerms.push(first);
        if (r.display_code) rosterTerms.push(String(r.display_code));
      }

      // Gather anonymous class misconception counts ONLY (NO learner names or roll numbers — T-16!)
      const countRes = await client.query(
        `SELECT m.code, m.title, count(*)::int AS learner_count
         FROM learner_misconception lm
         JOIN misconception m ON m.id = lm.misconception_id
         JOIN enrolment e ON e.id = lm.enrolment_id
         WHERE e.class_id = $1 AND lm.status IN ('suspected', 'confirmed')
         GROUP BY m.id`,
        [body.class_id]
      );
      const usesClassEvidence = (countRes.rowCount ?? 0) > 0;

      const safePayload = {
        duration_min: body.duration_min,
        resources: body.resources,
        language: body.language,
        teacher_note: body.note ?? '',
        class_counts: countRes.rows.map((r) => ({ code: r.code, learners: r.learner_count })),
        passages: srcRes.rows.map((s) => ({ code: s.code, title: s.title, page_ref: s.page_ref, text: s.passage }))
      };

      const ai = await callAiGateway(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        task: 'lesson_draft',
        promptVersion: 'lesson-draft.v1',
        modeOverride,
        safePayload,
        rosterTerms,
        requestId: req.reqId
      });

      if (!ai.ok) {
        const status = ai.errorCode === 'DAILY_AI_LIMIT' ? 429 : 503;
        return {
          err: [status, ai.errorCode ?? 'AI_UNAVAILABLE', ai.errorMessage ?? 'AI unavailable. Use previous approved plan or blank template.'] as const
        };
      }

      const approvedCodes = srcRes.rows.map((s) => s.code as string);
      const validated = validateLessonDraft(ai.data, body.duration_min, approvedCodes, body.resources);

      const lpIns = await client.query(
        `INSERT INTO lesson_plan (
           organization_id, class_id, title, competency_ids, duration_min, resources,
           language, teacher_note, status, uses_class_evidence, ai_mode, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9,$10,$11,$11)
         RETURNING id, status, duration_min, uses_class_evidence, ai_mode`,
        [
          user.organizationId,
          body.class_id,
          `Lesson plan (${body.duration_min} min) — ${usesClassEvidence ? 'evidence-grounded' : 'general plan'}`,
          JSON.stringify(body.competency_ids),
          body.duration_min,
          JSON.stringify(body.resources),
          body.language,
          body.note ?? null,
          usesClassEvidence,
          ai.mode,
          user.id
        ]
      );
      const lp = lpIns.rows[0]!;

      await client.query(
        `INSERT INTO lesson_plan_version (
           organization_id, lesson_plan_id, version_number, parts, total_min, adjusted, adjustment_note, issues, source_prompt_version, created_by, updated_by
         ) VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8,$9,$9)`,
        [
          user.organizationId,
          lp.id,
          JSON.stringify(validated.parts),
          validated.totalMin,
          validated.adjusted,
          validated.adjustmentNote,
          JSON.stringify(validated.issues),
          ai.promptVersion,
          user.id
        ]
      );

      for (const s of srcRes.rows) {
        await client.query(
          `INSERT INTO lesson_plan_source (organization_id, lesson_plan_id, content_source_id, source_code, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$5) ON CONFLICT DO NOTHING`,
          [user.organizationId, lp.id, s.id, s.code, user.id]
        );
      }

      const respBody = {
        plan_id: lp.id,
        status: lp.status,
        uses_class_evidence: lp.uses_class_evidence,
        ai_mode: ai.mode,
        total_min: validated.totalMin,
        adjusted: validated.adjusted,
        adjustment_note: validated.adjustmentNote,
        valid: validated.valid,
        issues: validated.issues,
        parts: validated.parts,
        sources: srcRes.rows
      };
      await storeIdempotency(client, user.organizationId, user.id, 'lesson_draft', idem.idemKey, idem.requestHash, 201, respBody);
      return { statusCode: 201, body: respBody };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    if ('conflict' in outcome && outcome.conflict) {
      return sendError(reply, 422, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different body.', req.reqId);
    }
    if ('hit' in outcome && outcome.hit) {
      return reply.code(outcome.statusCode).send(outcome.responseBody);
    }
    return reply.code(201).send((outcome as { body: unknown }).body);
  });

  // Persist a manual lesson plan template (works cleanly when AI is down or uncovered competency!)
  app.post('/api/v1/lesson-plans/manual', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const body = (req.body ?? {}) as {
      class_id?: string;
      competency_ids?: string[];
      title?: string;
      duration_min?: number;
      language?: string;
      resources?: string[];
      parts?: LessonPart[];
    };
    if (!body.class_id || !Array.isArray(body.parts) || body.parts.length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'class_id and at least one lesson part are required.', req.reqId);
    }
    const durationMin = Math.min(120, Math.max(20, Number(body.duration_min ?? 40)));

    const created = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, body.class_id!, req.reqId);
      if (!ok) return null;

      const lpIns = await client.query(
        `INSERT INTO lesson_plan (
           organization_id, class_id, title, competency_ids, duration_min, resources,
           language, status, uses_class_evidence, ai_mode, is_manual, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'draft',false,'manual',true,$8,$8)
         RETURNING id, status, duration_min, is_manual, ai_mode`,
        [
          user.organizationId,
          body.class_id,
          body.title?.trim() || `Manual lesson plan (${durationMin} min)`,
          JSON.stringify(body.competency_ids ?? []),
          durationMin,
          JSON.stringify(body.resources ?? []),
          body.language ?? 'en',
          user.id
        ]
      );
      const lp = lpIns.rows[0]!;
      const totalMin = body.parts!.reduce((s, p) => s + Number(p.min || 0), 0);
      await client.query(
        `INSERT INTO lesson_plan_version (
           organization_id, lesson_plan_id, version_number, parts, total_min, adjusted, issues, source_prompt_version, created_by, updated_by
         ) VALUES ($1,$2,1,$3,$4,false,'[]'::jsonb,'manual',$5,$5)`,
        [user.organizationId, lp.id, JSON.stringify(body.parts), totalMin, user.id]
      );
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'lesson_plan.manual_created',
        objectType: 'lesson_plan',
        objectId: lp.id,
        afterState: { duration_min: durationMin, total_min: totalMin },
        requestId: req.reqId
      });
      return {
        plan_id: lp.id,
        status: lp.status,
        duration_min: lp.duration_min,
        total_min: totalMin,
        ai_mode: 'manual',
        is_manual: true,
        parts: body.parts
      };
    });

    if (!created) return sendError(reply, 404, 'NOT_FOUND', 'Class not found or not assigned.', req.reqId);
    return reply.code(201).send(created);
  });

  // Update lesson plan parts (revalidate edits server-side)
  app.put('/api/v1/lesson-plans/:id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { parts?: LessonPart[]; title?: string };
    if (!Array.isArray(body.parts)) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'parts array is required.', req.reqId);
    }

    const res = await withTenant(user.organizationId, async (client) => {
      const lpRes = await client.query(`SELECT * FROM lesson_plan WHERE id = $1`, [id]);
      if (!lpRes.rowCount) return null;
      const lp = lpRes.rows[0]!;
      const ok = await canAccessClass(client, user, lp.class_id, req.reqId);
      if (!ok) return null;

      const srcRes = await client.query(`SELECT source_code FROM lesson_plan_source WHERE lesson_plan_id = $1`, [id]);
      const validated = validateLessonDraft(
        { parts: body.parts },
        Number(lp.duration_min),
        srcRes.rows.map((s) => s.source_code as string),
        Array.isArray(lp.resources) ? lp.resources : []
      );
      const maxVer = await client.query(`SELECT coalesce(max(version_number), 0)::int AS v FROM lesson_plan_version WHERE lesson_plan_id = $1`, [id]);
      const nextVer = (maxVer.rows[0]?.v ?? 0) + 1;

      await client.query(
        `INSERT INTO lesson_plan_version (organization_id, lesson_plan_id, version_number, parts, total_min, adjusted, adjustment_note, issues, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
        [
          user.organizationId,
          id,
          nextVer,
          JSON.stringify(validated.parts),
          validated.totalMin,
          validated.adjusted,
          validated.adjustmentNote,
          JSON.stringify(validated.issues),
          user.id
        ]
      );
      if (body.title) {
        await client.query(`UPDATE lesson_plan SET title = $1, version = version + 1, updated_at = now() WHERE id = $2`, [body.title, id]);
      }
      return { plan_id: id, version_number: nextVer, ...validated };
    });

    if (!res) return sendError(reply, 404, 'NOT_FOUND', 'Lesson plan not found.', req.reqId);
    return reply.send(res);
  });

  // Approve lesson plan (blocked if blocking validation issues remain!)
  app.post('/api/v1/lesson-plans/:id/approve', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };

    const outcome = await withTenant(user.organizationId, async (client) => {
      const lpRes = await client.query(`SELECT * FROM lesson_plan WHERE id = $1`, [id]);
      if (!lpRes.rowCount) return { err: [404, 'NOT_FOUND', 'Lesson plan not found.'] as const };
      const ok = await canAccessClass(client, user, lpRes.rows[0]!.class_id, req.reqId);
      if (!ok) return { err: [404, 'NOT_FOUND', 'Lesson plan not found.'] as const };

      const vRes = await client.query(
        `SELECT issues FROM lesson_plan_version WHERE lesson_plan_id = $1 ORDER BY version_number DESC LIMIT 1`,
        [id]
      );
      const issues = Array.isArray(vRes.rows[0]?.issues) ? vRes.rows[0]!.issues : [];
      const blocking = issues.filter((i: { kind?: string }) =>
        ['schema', 'unknown_source', 'math_mismatch', 'minute_drift'].includes(i.kind ?? '')
      );
      if (blocking.length > 0) {
        return {
          err: [422, 'VALIDATION_ERROR', 'Resolve all calculation, source, and timing issues before approving this plan.'] as const
        };
      }

      await client.query(
        `UPDATE lesson_plan SET status = 'approved', approved_by = $1, approved_at = now(), version = version + 1, updated_at = now() WHERE id = $2`,
        [user.id, id]
      );
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'lesson_plan.approved',
        objectType: 'lesson_plan',
        objectId: id,
        requestId: req.reqId
      });
      return { body: { plan_id: id, status: 'approved', approved_by: user.fullName } };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  app.post('/api/v1/lesson-plans/:id/reflect', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { reflection?: string };
    if (!body.reflection || body.reflection.trim().length < 5) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Enter a short reflection (at least 5 characters).', req.reqId);
    }
    await withTenant(user.organizationId, async (client) => {
      await client.query(`UPDATE lesson_plan SET reflection = $1, updated_at = now() WHERE id = $2`, [body.reflection!.trim(), id]);
    });
    return reply.send({ plan_id: id, reflection: body.reflection.trim() });
  });
}
