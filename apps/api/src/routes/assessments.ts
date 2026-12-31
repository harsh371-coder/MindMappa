import type { FastifyInstance } from 'fastify';
import {
  PublishAssessmentSchema,
  SaveMarkSchema,
  SaveResponseSchema
} from '@ai/contracts';
import {
  computeItemAnalysis,
  markChoice,
  markNumeric,
  validateBlueprint,
  validateRubricSuggestions,
  type BlueprintCellSpec,
  type Difficulty,
  type RubricPoint
} from '@ai/domain';
import { getConfig, getNow } from '../config.js';
import { withTenant } from '../db/pool.js';
import { callAiGateway } from '../lib/aiGateway.js';
import { writeAuditEvent } from '../lib/audit.js';
import { canAccessClass, hasRole, requireAuth, requireRoles } from '../lib/auth.js';
import { randomToken } from '../lib/crypto.js';
import { recomputeMisconceptionsForEnrolment, recordMasteryEventAndRecompute } from '../lib/evidence.js';
import { checkIdempotency, formatIsoIST, parsePageSize, parseUnknownFilters, sendError, storeIdempotency } from '../lib/http.js';

export async function assessmentRoutes(app: FastifyInstance): Promise<void> {
  // Search question bank (teacher & reviewer only — never learners)
  app.get('/api/v1/items', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'reviewer', 'coordinator'], req, reply)) return;

    const query = (req.query ?? {}) as Record<string, string | undefined>;
    const unknown = parseUnknownFilters(query, ['competency', 'difficulty', 'kind', 'status', 'q', 'not_used_since']);
    if (unknown.length > 0) {
      return sendError(reply, 400, 'UNKNOWN_FILTER', `Unknown filter parameter(s): ${unknown.join(', ')}`, req.reqId);
    }
    const pageSize = parsePageSize(query.page_size);

    const items = await withTenant(user.organizationId, async (client) => {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (query.competency) { params.push(query.competency); clauses.push(`c.code = $${params.length}`); }
      if (query.difficulty) { params.push(query.difficulty); clauses.push(`i.difficulty = $${params.length}`); }
      if (query.kind) { params.push(query.kind); clauses.push(`i.kind = $${params.length}`); }
      if (query.status) { params.push(query.status); clauses.push(`i.status = $${params.length}`); }
      if (query.q) { params.push(`%${query.q}%`); clauses.push(`(i.stem ILIKE $${params.length} OR i.display_id ILIKE $${params.length})`); }
      if (query.not_used_since) {
        params.push(query.not_used_since);
        clauses.push(`NOT EXISTS (SELECT 1 FROM assessment_item ai JOIN assessment a ON a.id = ai.assessment_id WHERE ai.item_id = i.id AND a.published_at >= $${params.length}::timestamptz)`);
      }
      params.push(pageSize);
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const res = await client.query(
        `SELECT i.id, i.display_id, c.code AS competency_code, c.title AS competency_title,
                i.kind, i.stem, i.difficulty, i.max_marks, i.unit, i.status, i.source_ref, i.review_label
         FROM item i
         JOIN competency c ON c.id = i.competency_id
         ${where}
         ORDER BY i.display_id ASC
         LIMIT $${params.length}`,
        params
      );
      return res.rows;
    });

    return reply.send({ items, next_cursor: null });
  });

  app.get('/api/v1/blueprints', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'coordinator', 'reviewer'], req, reply)) return;
    const blueprints = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(`SELECT id, code, name, unit, cells, total_marks, status FROM blueprint WHERE status = 'active' ORDER BY code ASC`);
      return res.rows;
    });
    return reply.send({ blueprints });
  });

  app.get('/api/v1/assessments', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      if (hasRole(user, ['teacher', 'coordinator'])) {
        const res = await client.query(
          `SELECT a.*, c.name AS class_name,
                  (SELECT count(*)::int FROM attempt at WHERE at.assessment_id = a.id) AS started_count,
                  (SELECT count(*)::int FROM attempt at WHERE at.assessment_id = a.id AND at.status IN ('submitted', 'marked', 'released')) AS submitted_count,
                  (SELECT coalesce(sum(ai.marks), 0)::float FROM assessment_item ai WHERE ai.assessment_id = a.id AND NOT ai.cancelled) AS total_marks
           FROM assessment a
           JOIN class_group c ON c.id = a.class_id
           WHERE ($1::boolean OR EXISTS (SELECT 1 FROM teacher_assignment ta WHERE ta.class_id = a.class_id AND ta.teacher_id = $2))
           ORDER BY a.opens_at DESC`,
          [hasRole(user, ['coordinator']), user.id]
        );
        return res.rows;
      }
      const res = await client.query(
        `SELECT a.id, a.display_id, a.title, a.kind, a.opens_at, a.duration_min, a.status,
                at.id AS attempt_id, at.status AS attempt_status, at.score, at.max_score
         FROM assessment a
         JOIN enrolment e ON e.class_id = a.class_id AND e.learner_id = $1 AND e.status = 'active'
         LEFT JOIN attempt at ON at.assessment_id = a.id AND at.enrolment_id = e.id
         WHERE a.status IN ('published', 'closed', 'released')
         ORDER BY a.opens_at DESC`,
        [user.id]
      );
      return res.rows;
    });
    return reply.send({ assessments: rows });
  });

  // Create draft assessment from builder (AC-S4)
  app.post('/api/v1/assessments', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const body = (req.body ?? {}) as {
      class_id?: string;
      blueprint_id?: string;
      title?: string;
      kind?: 'diagnostic' | 'unit_test' | 'retest';
      opens_at?: string;
      duration_min?: number;
      item_ids?: string[];
    };
    if (!body.class_id || !body.title || !body.item_ids || body.item_ids.length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'class_id, title, and at least one item are required.', req.reqId);
    }

    const created = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, body.class_id!, req.reqId);
      if (!ok) return null;
      const displayId = `ASMT-${Date.now().toString(36).toUpperCase()}-${randomToken(4).toUpperCase()}`;
      const opensAt = body.opens_at ?? new Date(getNow().getTime() + 60 * 60 * 1000).toISOString();
      const duration = Math.min(180, Math.max(5, Number(body.duration_min ?? 40)));
      const ins = await client.query(
        `INSERT INTO assessment (organization_id, display_id, class_id, blueprint_id, title, kind, opens_at, duration_min, status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9,$9)
         RETURNING *`,
        [user.organizationId, displayId, body.class_id, body.blueprint_id ?? null, body.title, body.kind ?? 'unit_test', opensAt, duration, user.id]
      );
      const asmt = ins.rows[0]!;
      const itemRows = await client.query(`SELECT id, max_marks FROM item WHERE id = ANY($1::uuid[])`, [body.item_ids]);
      const markMap = new Map(itemRows.rows.map((r) => [r.id as string, Number(r.max_marks)]));
      for (let i = 0; i < body.item_ids!.length; i++) {
        const itemId = body.item_ids![i]!;
        await client.query(
          `INSERT INTO assessment_item (organization_id, assessment_id, item_id, position, marks, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$6)`,
          [user.organizationId, asmt.id, itemId, i + 1, markMap.get(itemId) ?? 1, user.id]
        );
      }
      return asmt;
    });
    if (!created) return sendError(reply, 404, 'NOT_FOUND', 'Class not found or not assigned.', req.reqId);
    return reply.code(201).send(created);
  });

  // Publish assessment with blueprint validation (T-09)
  app.post('/api/v1/assessments/:id/publish', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = PublishAssessmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Valid class_id, opens_at, and duration_min (5–180) are required.', req.reqId);
    }
    const { class_id, opens_at, duration_min, override_reason } = parsed.data;

    const result = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, class_id, req.reqId);
      if (!ok) return { err: [404, 'NOT_FOUND', 'Class not found or not assigned.'] as const };

      const asmtRes = await client.query(`SELECT * FROM assessment WHERE id = $1 AND class_id = $2`, [id, class_id]);
      if (!asmtRes.rowCount) return { err: [404, 'NOT_FOUND', 'Assessment not found.'] as const };
      const asmt = asmtRes.rows[0]!;
      if (asmt.status !== 'draft') {
        return { err: [409, 'ALREADY_PUBLISHED', 'This assessment has already been published.'] as const };
      }

      const itemsRes = await client.query(
        `SELECT i.id, i.difficulty, i.status, i.author_id, c.code AS comp_code, ai.marks
         FROM assessment_item ai
         JOIN item i ON i.id = ai.item_id
         JOIN competency c ON c.id = i.competency_id
         WHERE ai.assessment_id = $1 AND NOT ai.cancelled`,
        [id]
      );

      for (const it of itemsRes.rows) {
        if (it.status !== 'approved' && it.author_id !== user.id) {
          return { err: [422, 'VALIDATION_ERROR', 'Only approved items or your own draft items can be published to your class.'] as const };
        }
      }

      // Validate blueprint cells if linked (T-09)
      let totalMarks = itemsRes.rows.reduce((s, r) => s + Number(r.marks), 0);
      if (asmt.blueprint_id) {
        const bpRes = await client.query(`SELECT cells, total_marks FROM blueprint WHERE id = $1`, [asmt.blueprint_id]);
        if (bpRes.rowCount && bpRes.rowCount > 0) {
          const cells = bpRes.rows[0]!.cells as BlueprintCellSpec[];
          const validation = validateBlueprint(
            cells,
            itemsRes.rows.map((r) => ({
              competencyCode: r.comp_code as string,
              difficulty: r.difficulty as Difficulty,
              marks: Number(r.marks)
            }))
          );
          if (!validation.valid && !override_reason) {
            return {
              err: [
                422,
                'BLUEPRINT_MISMATCH',
                `Paper has ${validation.totalChosen} of ${validation.totalNeeded} marks required by the blueprint.`,
                [
                  ...validation.deficits.map((d) => ({ name: d.name, problem: d.problem })),
                  ...validation.excesses.map((e) => ({ name: e.name, problem: e.problem }))
                ]
              ] as const
            };
          }
          totalMarks = validation.totalChosen;
        }
      }

      await client.query(
        `UPDATE assessment SET status = 'published', opens_at = $1, duration_min = $2,
                override_reason = $3, published_at = now(), version = version + 1, updated_at = now(), updated_by = $4
         WHERE id = $5`,
        [opens_at, duration_min, override_reason ?? null, user.id, id]
      );
      const countRes = await client.query(`SELECT count(*)::int AS cnt FROM enrolment WHERE class_id = $1 AND status = 'active'`, [class_id]);

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'assessment.published',
        objectType: 'assessment',
        objectId: id,
        afterState: { opens_at, duration_min, total_marks: totalMarks, override_reason: override_reason ?? null },
        requestId: req.reqId
      });

      return {
        body: {
          assessment_id: id,
          status: 'published',
          learners: countRes.rows[0]?.cnt ?? 0,
          total_marks: totalMarks
        }
      };
    });

    if ('err' in result && result.err) {
      return sendError(reply, result.err[0], result.err[1], result.err[2], req.reqId, result.err[3]);
    }
    return reply.send(result.body);
  });

  // Start or resume learner attempt (T-14 blocks early access with 403 NOT_OPEN_YET and NO question text!)
  app.post('/api/v1/assessments/:id/attempts', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { id } = req.params as { id: string };
    const reqBody = (req.body ?? {}) as { device_token?: string };
    const now = getNow();

    const outcome = await withTenant(user.organizationId, async (client) => {
      const asmtRes = await client.query(`SELECT * FROM assessment WHERE id = $1`, [id]);
      if (!asmtRes.rowCount) return { err: [404, 'NOT_FOUND', 'Assessment not found.'] as const };
      const asmt = asmtRes.rows[0]!;

      const enrRes = await client.query(
        `SELECT id FROM enrolment WHERE class_id = $1 AND learner_id = $2 AND status = 'active'`,
        [asmt.class_id, user.id]
      );
      if (!enrRes.rowCount) return { err: [404, 'NOT_FOUND', 'Assessment not found.'] as const };
      const enrolmentId = enrRes.rows[0]!.id as string;

      if (asmt.status === 'draft') {
        return { err: [403, 'NOT_OPEN_YET', 'This paper has not opened yet.'] as const };
      }
      if (new Date(asmt.opens_at).getTime() > now.getTime()) {
        return { err: [403, 'NOT_OPEN_YET', `This paper opens at ${formatIsoIST(asmt.opens_at)}.`] as const };
      }

      const existing = await client.query(
        `SELECT * FROM attempt WHERE assessment_id = $1 AND enrolment_id = $2`,
        [id, enrolmentId]
      );

      let attemptRow;
      if (existing.rowCount && existing.rowCount > 0) {
        attemptRow = existing.rows[0]!;
        if (attemptRow.status === 'in_progress') {
          // Do NOT rotate device_token on routine reconnect from the same device!
          const callerMatches = reqBody.device_token && attemptRow.device_token && reqBody.device_token === attemptRow.device_token;
          if (!callerMatches) {
            const newDeviceToken = randomToken(16);
            const upd = await client.query(
              `UPDATE attempt SET device_version = device_version + 1, device_token = $1, updated_at = now() WHERE id = $2 RETURNING *`,
              [newDeviceToken, attemptRow.id]
            );
            attemptRow = upd.rows[0]!;
          }
        }
      } else {
        if (asmt.status === 'closed' || asmt.status === 'released') {
          return { err: [403, 'ATTEMPT_CLOSED', 'This paper is closed for new attempts.'] as const };
        }
        const newDeviceToken = randomToken(16);
        const endsAt = new Date(now.getTime() + Number(asmt.duration_min) * 60 * 1000);
        const ins = await client.query(
          `INSERT INTO attempt (organization_id, assessment_id, enrolment_id, started_at, ends_at, device_version, device_token, status, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,1,$6,'in_progress',$7,$7)
           RETURNING *`,
          [user.organizationId, id, enrolmentId, now.toISOString(), endsAt.toISOString(), newDeviceToken, user.id]
        );
        attemptRow = ins.rows[0]!;
      }

      // Return items WITHOUT answer keys or misconception tags!
      const itemsRes = await client.query(
        `SELECT ai.position, ai.marks, i.id AS item_id, i.display_id, i.kind, i.stem, i.unit
         FROM assessment_item ai
         JOIN item i ON i.id = ai.item_id
         WHERE ai.assessment_id = $1 AND NOT ai.cancelled
         ORDER BY ai.position ASC`,
        [id]
      );

      const items = [];
      for (const it of itemsRes.rows) {
        const opts = it.kind === 'choice'
          ? (await client.query(`SELECT id, label, body FROM item_option WHERE item_id = $1 ORDER BY label ASC`, [it.item_id])).rows
          : [];
        items.push({ ...it, options: opts });
      }

      const savedResp = await client.query(
        `SELECT item_id, answer, time_spent_s, flagged, answered_at FROM response WHERE attempt_id = $1`,
        [attemptRow.id]
      );

      return {
        body: {
          attempt_id: attemptRow.id,
          assessment_id: asmt.id,
          title: asmt.title,
          status: attemptRow.status,
          started_at: new Date(attemptRow.started_at).toISOString(),
          ends_at: new Date(attemptRow.ends_at).toISOString(),
          server_time: now.toISOString(),
          device_token: attemptRow.device_token,
          device_version: attemptRow.device_version,
          items,
          responses: savedResp.rows
        }
      };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  // Read attempt (T-12: another learner's attempt returns 404!)
  app.get('/api/v1/attempts/:id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const row = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT a.*, e.learner_id, e.class_id, asmt.title, asmt.status AS assessment_status
         FROM attempt a
         JOIN enrolment e ON e.id = a.enrolment_id
         JOIN assessment asmt ON asmt.id = a.assessment_id
         WHERE a.id = $1`,
        [id]
      );
      if (!res.rowCount) return null;
      const a = res.rows[0]!;
      if (a.learner_id === user.id) return a;
      if (hasRole(user, ['teacher']) && (await canAccessClass(client, user, a.class_id, req.reqId))) return a;
      return null;
    });
    if (!row) return sendError(reply, 404, 'NOT_FOUND', 'Attempt not found.', req.reqId);
    return reply.send(row);
  });

  // Save one answer (T-22: accepts pre-deadline offline answers arriving within 5 minutes of ends_at,
  // enforces strict device ownership, and re-scores timeout-closed attempts cleanly!)
  app.put('/api/v1/attempts/:attempt_id/responses/:item_id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { attempt_id, item_id } = req.params as { attempt_id: string; item_id: string };
    const parsed = SaveResponseSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid response payload.', req.reqId);
    }
    const body = parsed.data;
    const now = getNow();

    const outcome = await withTenant(user.organizationId, async (client) => {
      const attRes = await client.query(
        `SELECT a.*, e.learner_id, asmt.kind AS assessment_kind, asmt.negative_marks
         FROM attempt a
         JOIN enrolment e ON e.id = a.enrolment_id
         JOIN assessment asmt ON asmt.id = a.assessment_id
         WHERE a.id = $1
         FOR UPDATE OF a`,
        [attempt_id]
      );
      if (!attRes.rowCount || attRes.rows[0]!.learner_id !== user.id) {
        return { err: [404, 'NOT_FOUND', 'Attempt not found.'] as const };
      }
      const att = attRes.rows[0]!;
      // Strict device ownership check whenever a device_token is bound to this attempt
      if (att.device_token && body.device_token !== att.device_token) {
        return { err: [409, 'OPENED_ON_OTHER_DEVICE', 'This attempt was opened on another device. This window is read-only.'] as const };
      }

      const endsMs = new Date(att.ends_at).getTime();
      const answeredMs = new Date(body.answered_at).getTime();
      const graceEndMs = endsMs + 5 * 60 * 1000; // 5-minute late-sync window (T-22)

      const isLateSync = now.getTime() > endsMs;
      const withinGrace = answeredMs <= endsMs && now.getTime() <= graceEndMs;

      // Reject mutations on deliberately submitted, marked, or released attempts!
      // Grace recovery applies ONLY to in_progress or timeout-closed attempts.
      if (att.status !== 'in_progress' && !(att.completed_by_timeout && withinGrace)) {
        return { err: [403, 'ATTEMPT_CLOSED', 'This attempt is already submitted and cannot be modified.'] as const };
      }
      if (now.getTime() > endsMs && !withinGrace) {
        return { err: [403, 'ATTEMPT_CLOSED', 'The deadline and 5-minute recovery window have passed.'] as const };
      }

      const countsAsEvidence = body.time_spent_s >= 3; // T-05
      const upRes = await client.query(
        `INSERT INTO response (organization_id, attempt_id, item_id, answer, answered_at, received_at, late_sync, flagged, time_spent_s, counts_as_evidence, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
         ON CONFLICT (attempt_id, item_id) DO UPDATE SET
           answer = EXCLUDED.answer,
           answered_at = EXCLUDED.answered_at,
           received_at = EXCLUDED.received_at,
           late_sync = EXCLUDED.late_sync,
           flagged = EXCLUDED.flagged,
           time_spent_s = EXCLUDED.time_spent_s,
           counts_as_evidence = EXCLUDED.counts_as_evidence,
           version = response.version + 1,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by
         RETURNING id`,
        [
          user.organizationId,
          attempt_id,
          item_id,
          JSON.stringify(body.answer),
          body.answered_at,
          now.toISOString(),
          isLateSync,
          Boolean(body.flagged),
          body.time_spent_s,
          countsAsEvidence,
          user.id
        ]
      );

      // If this late pre-deadline answer landed on an already timeout-closed attempt,
      // IMMEDIATELY re-score that item, supersede prior code mark, update attempt total,
      // and deterministically update mastery & misconceptions so scores never drift!
      let rescored = false;
      if (att.status !== 'in_progress' && att.completed_by_timeout && withinGrace) {
        const itRes = await client.query(
          `SELECT ai.marks, i.competency_id, i.kind, i.numeric_key, i.tolerance, i.unit
           FROM assessment_item ai JOIN item i ON i.id = ai.item_id
           WHERE ai.assessment_id = $1 AND ai.item_id = $2 AND NOT ai.cancelled`,
          [att.assessment_id, item_id]
        );
        if (itRes.rowCount) {
          const it = itRes.rows[0]!;
          const respId = upRes.rows[0]!.id as string;
          const itemMarks = Number(it.marks);
          const ans = body.answer as { option?: string; option_id?: string; value?: number; unit?: string };
          if (it.kind === 'choice') {
            const optRows = await client.query(`SELECT id, label, is_correct, misconception_id FROM item_option WHERE item_id = $1`, [item_id]);
            const correctOpt = optRows.rows.find((o) => o.is_correct);
            const chosenOpt = optRows.rows.find((o) => (ans.option_id && o.id === ans.option_id) || (ans.option && o.label === ans.option));
            const scored = markChoice(chosenOpt?.id, correctOpt?.id ?? '', itemMarks, Number(att.negative_marks ?? 0));
            await client.query(`UPDATE response SET is_correct = $1, auto_marks = $2, chosen_misconception_id = $3, updated_at = now() WHERE id = $4`, [scored.isCorrect, scored.marks, chosenOpt?.misconception_id ?? null, respId]);
            await client.query(`UPDATE mark SET superseded_at = now(), superseded_by = $2 WHERE response_id = $1 AND rubric_point_id = 'total' AND confirmed_at IS NOT NULL AND superseded_at IS NULL`, [respId, user.id]);
            await client.query(`INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, confirmed_at, created_by, updated_by) VALUES ($1,$2,'total',$3,'code',now(),$4,$4)`, [user.organizationId, respId, scored.marks, user.id]);
            if (countsAsEvidence) {
              await recordMasteryEventAndRecompute(client, {
                organizationId: user.organizationId,
                enrolmentId: att.enrolment_id,
                competencyId: it.competency_id,
                sourceEventId: `response:${respId}`,
                sourceKind: att.assessment_kind,
                isBinary: true,
                isCorrect: scored.isCorrect,
                occurredAt: new Date(body.answered_at).toISOString(),
                actorId: user.id
              });
            }
          } else if (it.kind === 'numeric') {
            const scored = markNumeric(ans.value, ans.unit, Number(it.numeric_key), it.unit, Number(it.tolerance ?? 0.05), itemMarks);
            await client.query(`UPDATE response SET is_correct = $1, auto_marks = $2, updated_at = now() WHERE id = $3`, [scored.isCorrect, scored.marks, respId]);
            await client.query(`UPDATE mark SET superseded_at = now(), superseded_by = $2 WHERE response_id = $1 AND rubric_point_id = 'total' AND confirmed_at IS NOT NULL AND superseded_at IS NULL`, [respId, user.id]);
            await client.query(`INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, confirmed_at, created_by, updated_by) VALUES ($1,$2,'total',$3,'code',now(),$4,$4)`, [user.organizationId, respId, scored.marks, user.id]);
            if (countsAsEvidence) {
              await recordMasteryEventAndRecompute(client, {
                organizationId: user.organizationId,
                enrolmentId: att.enrolment_id,
                competencyId: it.competency_id,
                sourceEventId: `response:${respId}`,
                sourceKind: att.assessment_kind,
                isBinary: true,
                isCorrect: scored.isCorrect,
                occurredAt: new Date(body.answered_at).toISOString(),
                actorId: user.id
              });
            }
          }
          const sumRes = await client.query(
            `SELECT coalesce(sum(m.value), 0)::float AS total
             FROM mark m JOIN response r ON r.id = m.response_id
             WHERE r.attempt_id = $1 AND m.confirmed_at IS NOT NULL AND m.superseded_at IS NULL`,
            [attempt_id]
          );
          await client.query(`UPDATE attempt SET score = $1, version = version + 1, updated_at = now() WHERE id = $2`, [Number(sumRes.rows[0]?.total ?? 0), attempt_id]);
          await recomputeMisconceptionsForEnrolment(client, user.organizationId, att.enrolment_id, user.id);
          rescored = true;
        }
      }

      return {
        body: {
          saved: true,
          late_sync: isLateSync,
          rescored,
          counts_as_evidence: countsAsEvidence,
          server_time: now.toISOString(),
          ends_at: new Date(att.ends_at).toISOString()
        }
      };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  // Submit & automatically score objective items + update BKT & misconceptions
  app.post('/api/v1/attempts/:attempt_id/submit', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { attempt_id } = req.params as { attempt_id: string };
    const reqBody = (req.body ?? {}) as { device_token?: string; timeout?: boolean };

    const outcome = await withTenant(user.organizationId, async (client) => {
      const attRes = await client.query(
        `SELECT a.*, e.learner_id, asmt.kind AS assessment_kind, asmt.negative_marks
         FROM attempt a
         JOIN enrolment e ON e.id = a.enrolment_id
         JOIN assessment asmt ON asmt.id = a.assessment_id
         WHERE a.id = $1
         FOR UPDATE OF a`,
        [attempt_id]
      );
      if (!attRes.rowCount || attRes.rows[0]!.learner_id !== user.id) {
        return { err: [404, 'NOT_FOUND', 'Attempt not found.'] as const };
      }
      const att = attRes.rows[0]!;
      if (att.device_token && reqBody.device_token !== att.device_token) {
        return { err: [409, 'OPENED_ON_OTHER_DEVICE', 'This attempt was opened on another device.'] as const };
      }
      if (att.status !== 'in_progress') {
        if (att.completed_by_timeout) {
          return {
            body: {
              attempt_id,
              status: att.status,
              score: Number(att.score),
              max: Number(att.max_score),
              waiting_for_teacher: 0,
              already_submitted_by_timeout: true,
              message: 'Your saved answers were submitted automatically when time expired.'
            }
          };
        }
        return {
          err: [409, 'ALREADY_SUBMITTED', 'This attempt has already been submitted.'] as const
        };
      }

      const itemsRes = await client.query(
        `SELECT ai.item_id, ai.marks, i.competency_id, i.kind, i.numeric_key, i.tolerance, i.unit
         FROM assessment_item ai
         JOIN item i ON i.id = ai.item_id
         WHERE ai.assessment_id = $1 AND NOT ai.cancelled`,
        [att.assessment_id]
      );

      let totalScore = 0;
      let maxScore = 0;
      let waitingForTeacher = 0;

      for (const it of itemsRes.rows) {
        const itemMarks = Number(it.marks);
        maxScore += itemMarks;

        const rRes = await client.query(
          `SELECT * FROM response WHERE attempt_id = $1 AND item_id = $2`,
          [attempt_id, it.item_id]
        );
        if (!rRes.rowCount) {
          if (it.kind === 'short_text') waitingForTeacher += 1;
          continue;
        }
        const resp = rRes.rows[0]!;
        const ans = (resp.answer ?? {}) as { option?: string; option_id?: string; value?: number; unit?: string; text?: string };

        if (it.kind === 'choice') {
          const optRows = await client.query(
            `SELECT id, label, is_correct, misconception_id FROM item_option WHERE item_id = $1`,
            [it.item_id]
          );
          const correctOpt = optRows.rows.find((o) => o.is_correct);
          const chosenOpt = optRows.rows.find(
            (o) => (ans.option_id && o.id === ans.option_id) || (ans.option && o.label === ans.option)
          );
          const scored = markChoice(chosenOpt?.id, correctOpt?.id ?? '', itemMarks, Number(att.negative_marks ?? 0));
          totalScore += scored.marks;
          await client.query(
            `UPDATE response SET is_correct = $1, auto_marks = $2, chosen_misconception_id = $3, updated_at = now() WHERE id = $4`,
            [scored.isCorrect, scored.marks, chosenOpt?.misconception_id ?? null, resp.id]
          );
          await client.query(
            `UPDATE mark SET superseded_at = now(), superseded_by = $2
             WHERE response_id = $1 AND rubric_point_id = 'total' AND confirmed_at IS NOT NULL AND superseded_at IS NULL`,
            [resp.id, user.id]
          );
          await client.query(
            `INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, confirmed_at, created_by, updated_by)
             VALUES ($1,$2,'total',$3,'code',now(),$4,$4)`,
            [user.organizationId, resp.id, scored.marks, user.id]
          );

          if (resp.counts_as_evidence) {
            await recordMasteryEventAndRecompute(client, {
              organizationId: user.organizationId,
              enrolmentId: att.enrolment_id,
              competencyId: it.competency_id,
              sourceEventId: `response:${resp.id}`,
              sourceKind: att.assessment_kind,
              isBinary: true,
              isCorrect: scored.isCorrect,
              occurredAt: new Date(resp.answered_at).toISOString(),
              actorId: user.id
            });
          }
        } else if (it.kind === 'numeric') {
          const scored = markNumeric(ans.value, ans.unit, Number(it.numeric_key), it.unit, Number(it.tolerance ?? 0.05), itemMarks);
          totalScore += scored.marks;
          await client.query(
            `UPDATE response SET is_correct = $1, auto_marks = $2, updated_at = now() WHERE id = $3`,
            [scored.isCorrect, scored.marks, resp.id]
          );
          await client.query(
            `UPDATE mark SET superseded_at = now(), superseded_by = $2
             WHERE response_id = $1 AND rubric_point_id = 'total' AND confirmed_at IS NOT NULL AND superseded_at IS NULL`,
            [resp.id, user.id]
          );
          await client.query(
            `INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, confirmed_at, created_by, updated_by)
             VALUES ($1,$2,'total',$3,'code',now(),$4,$4)`,
            [user.organizationId, resp.id, scored.marks, user.id]
          );
          if (resp.counts_as_evidence) {
            await recordMasteryEventAndRecompute(client, {
              organizationId: user.organizationId,
              enrolmentId: att.enrolment_id,
              competencyId: it.competency_id,
              sourceEventId: `response:${resp.id}`,
              sourceKind: att.assessment_kind,
              isBinary: true,
              isCorrect: scored.isCorrect,
              occurredAt: new Date(resp.answered_at).toISOString(),
              actorId: user.id
            });
          }
        } else {
          waitingForTeacher += 1;
        }
      }

      const nextStatus = waitingForTeacher > 0 ? 'submitted' : 'marked';
      const byTimeout = Boolean(reqBody.timeout) || getNow().getTime() >= new Date(att.ends_at).getTime();
      await client.query(
        `UPDATE attempt SET status = $1, completed_by_timeout = $2, submitted_at = now(), score = $3, max_score = $4, version = version + 1, updated_at = now() WHERE id = $5`,
        [nextStatus, byTimeout, totalScore, maxScore, attempt_id]
      );

      // Update misconceptions server-side (NOT exposed to learner DTO!)
      await recomputeMisconceptionsForEnrolment(client, user.organizationId, att.enrolment_id, user.id);

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'attempt.submitted',
        objectType: 'attempt',
        objectId: attempt_id,
        afterState: { score: totalScore, max_score: maxScore, waiting_for_teacher: waitingForTeacher },
        requestId: req.reqId
      });

      // Learner receives acknowledgement & permitted feedback only (NO internal diagnostic tags!)
      return {
        body: {
          attempt_id,
          status: nextStatus,
          score: waitingForTeacher > 0 ? null : totalScore,
          max: maxScore,
          waiting_for_teacher: waitingForTeacher,
          message: 'Your answers have been saved and submitted. Your teacher will share feedback soon.'
        }
      };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  // AC-S5: Anonymous marking queue (one question across learners, names hidden!)
  app.get('/api/v1/assessments/:id/mark-queue', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const query = (req.query ?? {}) as { show_names?: string };

    const data = await withTenant(user.organizationId, async (client) => {
      const asmtRes = await client.query(`SELECT id, title, class_id, status FROM assessment WHERE id = $1`, [id]);
      if (!asmtRes.rowCount) return null;
      const asmt = asmtRes.rows[0]!;
      const ok = await canAccessClass(client, user, asmt.class_id, req.reqId);
      if (!ok) return null;

      const itemsRes = await client.query(
        `SELECT i.id AS item_id, i.display_id, i.stem, i.max_marks, i.rubric_points, ai.position
         FROM assessment_item ai
         JOIN item i ON i.id = ai.item_id
         WHERE ai.assessment_id = $1 AND i.kind = 'short_text' AND NOT ai.cancelled
         ORDER BY ai.position ASC`,
        [id]
      );

      const responsesRes = await client.query(
        `SELECT r.id AS response_id, r.item_id, r.answer, a.id AS attempt_id,
                e.roll_number, u.full_name,
                (SELECT json_agg(json_build_object('id', m.id, 'rubric_point_id', m.rubric_point_id, 'value', m.value, 'source', m.source, 'met', m.met, 'quote', m.quote, 'comment', m.comment, 'confirmed_at', m.confirmed_at))
                 FROM mark m WHERE m.response_id = r.id AND m.superseded_at IS NULL) AS marks
         FROM response r
         JOIN attempt a ON a.id = r.attempt_id
         JOIN enrolment e ON e.id = a.enrolment_id
         JOIN app_user u ON u.id = e.learner_id
         JOIN item i ON i.id = r.item_id
         WHERE a.assessment_id = $1 AND i.kind = 'short_text'
         ORDER BY e.roll_number ASC`,
        [id]
      );

      const revealNames = query.show_names === '1' && asmt.status === 'released';
      const queue = responsesRes.rows.map((r, idx) => ({
        response_id: r.response_id,
        item_id: r.item_id,
        anonymous_label: `Learner ${idx + 1}, name hidden`,
        learner_name: revealNames ? r.full_name : null,
        answer_text: (r.answer as { text?: string })?.text ?? '',
        marks: r.marks ?? [],
        confirmed: Array.isArray(r.marks) && r.marks.some((m: { confirmed_at?: string | null }) => Boolean(m.confirmed_at))
      }));

      return {
        assessment: { id: asmt.id, title: asmt.title, status: asmt.status },
        questions: itemsRes.rows,
        queue
      };
    });

    if (!data) return sendError(reply, 404, 'NOT_FOUND', 'Assessment not found or not authorized.', req.reqId);
    return reply.send(data);
  });

  // Trigger AI rubric suggestions in anonymous batches <= 20 (T-15, T-16, T-21)
  app.post('/api/v1/assessments/:id/mark-suggestions', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { mode_override?: 'fixed' | 'slow' | 'invalid_json' | 'wrong_quote' | 'down' };

    const result = await withTenant(user.organizationId, async (client) => {
      const asmtRes = await client.query(`SELECT id, class_id FROM assessment WHERE id = $1`, [id]);
      if (!asmtRes.rowCount) return null;
      const ok = await canAccessClass(client, user, asmtRes.rows[0]!.class_id, req.reqId);
      if (!ok) return null;

      const respRes = await client.query(
        `SELECT r.id AS response_id, r.answer, i.stem, i.rubric_points
         FROM response r
         JOIN attempt a ON a.id = r.attempt_id
         JOIN item i ON i.id = r.item_id
         WHERE a.assessment_id = $1 AND i.kind = 'short_text'
         LIMIT 20`,
        [id]
      );

      let suggestedCount = 0;
      let fallbackManual = false;
      let lastError: string | null = null;

      const cfg = getConfig();
      const modeOverride = cfg.DEMO_MODE ? body.mode_override : undefined;
      const rosterRes = await client.query(
        `SELECT u.full_name, e.display_code FROM enrolment e JOIN app_user u ON u.id = e.learner_id WHERE e.class_id = $1`,
        [asmtRes.rows[0]!.class_id]
      );
      const rosterTerms: string[] = [];
      for (const rr of rosterRes.rows) {
        const full = String(rr.full_name ?? '');
        if (full.length >= 3) rosterTerms.push(full);
        const first = full.split(' ')[0] ?? '';
        if (first.length >= 3) rosterTerms.push(first);
        if (rr.display_code) rosterTerms.push(String(rr.display_code));
      }

      for (const r of respRes.rows) {
        const answerText = String((r.answer as { text?: string })?.text ?? '');
        const rubricPoints = (Array.isArray(r.rubric_points) ? r.rubric_points : []) as RubricPoint[];
        const ai = await callAiGateway(client, {
          organizationId: user.organizationId,
          actorId: user.id,
          task: 'suggest_marks',
          promptVersion: 'suggest-marks.v2',
          modeOverride,
          rosterTerms,
          safePayload: {
            question: r.stem,
            rubric_points: rubricPoints,
            anonymous_answer: answerText
          },
          requestId: req.reqId
        });

        if (!ai.ok) {
          fallbackManual = true;
          lastError = ai.errorMessage ?? 'AI unavailable — please mark manually.';
          continue;
        }

        const rawSuggestions = (ai.data as { suggestions?: unknown })?.suggestions ?? ai.data;
        const validated = validateRubricSuggestions(answerText, rubricPoints, rawSuggestions);

        // Store unconfirmed suggestions only (confirmed_at = NULL — hidden from learners!)
        await client.query(`DELETE FROM mark WHERE response_id = $1 AND source = 'model' AND confirmed_at IS NULL`, [r.response_id]);
        for (const v of validated.results) {
          await client.query(
            `INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, met, quote, ai_suggested_value, comment, created_by, updated_by)
             VALUES ($1,$2,$3,$4,'model',$5,$6,$4,$7,$8,$8)`,
            [user.organizationId, r.response_id, v.pointId, v.marks, v.met, v.quote, v.reason ?? null, user.id]
          );
        }
        suggestedCount += 1;
      }

      return {
        suggested_count: suggestedCount,
        total_checked: respRes.rowCount ?? 0,
        manual_fallback: fallbackManual,
        message: fallbackManual
          ? `${lastError ?? 'AI unavailable.'} Manual marking continues normally.`
          : `Suggestions ready for ${suggestedCount} anonymous answer(s). Teacher confirmation is required.`
      };
    });

    if (!result) return sendError(reply, 404, 'NOT_FOUND', 'Assessment not found or not authorized.', req.reqId);
    return reply.send(result);
  });

  // Teacher confirms or changes a mark (always works even when AI is down — T-21)
  app.post('/api/v1/responses/:id/marks', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = SaveMarkSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Valid rubric_point_id and value are required.', req.reqId);
    }
    const { rubric_point_id, value, comment } = parsed.data;
    // Enforce 0.5-mark increments
    if (Math.abs(value * 2 - Math.round(value * 2)) > 1e-6) {
      return sendError(reply, 422, 'VALIDATION_ERROR', 'Marks must be in steps of 0.5.', req.reqId);
    }

    const result = await withTenant(user.organizationId, async (client) => {
      const rRes = await client.query(
        `SELECT r.id, r.attempt_id, a.enrolment_id, a.assessment_id, e.class_id, i.competency_id, i.kind, i.max_marks, i.rubric_points
         FROM response r
         JOIN attempt a ON a.id = r.attempt_id
         JOIN enrolment e ON e.id = a.enrolment_id
         JOIN item i ON i.id = r.item_id
         WHERE r.id = $1
         FOR UPDATE OF r`,
        [id]
      );
      if (!rRes.rowCount) return null;
      const row = rRes.rows[0]!;
      const ok = await canAccessClass(client, user, row.class_id, req.reqId);
      if (!ok) return null;

      // Validate rubric point ID and max bounds
      const rubricPoints = (Array.isArray(row.rubric_points) ? row.rubric_points : []) as RubricPoint[];
      let maxForPoint = Number(row.max_marks);
      if (row.kind === 'short_text' && rubricPoints.length > 0) {
        const rp = rubricPoints.find((p) => p.pointId === rubric_point_id);
        if (!rp) {
          return { err: [422, 'VALIDATION_ERROR', `Unknown rubric_point_id "${rubric_point_id}".`] as const };
        }
        maxForPoint = Number(rp.maxMarks);
      } else if (rubric_point_id !== 'total') {
        return { err: [422, 'VALIDATION_ERROR', `Invalid rubric_point_id "${rubric_point_id}" for objective item.`] as const };
      }
      if (value < 0 || value > maxForPoint) {
        return { err: [422, 'OUT_OF_RANGE', `Mark must be between 0 and ${maxForPoint} for "${rubric_point_id}".`] as const };
      }

      const aiPrev = await client.query(
        `SELECT value FROM mark WHERE response_id = $1 AND rubric_point_id = $2 AND source = 'model' ORDER BY created_at DESC LIMIT 1`,
        [id, rubric_point_id]
      );
      const aiVal = aiPrev.rows[0] ? Number(aiPrev.rows[0].value) : null;

      // Supersede any previous effective confirmed mark so saving/editing twice NEVER inflates totals!
      await client.query(
        `UPDATE mark SET superseded_at = now(), superseded_by = $3
         WHERE response_id = $1 AND rubric_point_id = $2 AND confirmed_at IS NOT NULL AND superseded_at IS NULL`,
        [id, rubric_point_id, user.id]
      );

      await client.query(
        `INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, comment, ai_suggested_value, confirmed_by, confirmed_at, created_by, updated_by)
         VALUES ($1,$2,$3,$4,'teacher',$5,$6,$7,now(),$7,$7)`,
        [user.organizationId, id, rubric_point_id, value, comment ?? null, aiVal, user.id]
      );

      // Recalculate attempt total strictly from EFFECTIVE confirmed marks (one per response + rubric point)
      const sumRes = await client.query(
        `SELECT coalesce(sum(m.value), 0)::float AS total
         FROM mark m JOIN response r ON r.id = m.response_id
         WHERE r.attempt_id = $1 AND m.confirmed_at IS NOT NULL AND m.superseded_at IS NULL`,
        [row.attempt_id]
      );
      const total = Number(sumRes.rows[0]?.total ?? 0);

      // Determine whether ALL mandatory short-answer rubric points for this attempt are confirmed
      const pendingShort = await client.query(
        `SELECT count(*)::int AS pending
         FROM assessment_item ai
         JOIN item i ON i.id = ai.item_id
         LEFT JOIN response r ON r.attempt_id = $1 AND r.item_id = i.id
         WHERE ai.assessment_id = $2 AND i.kind = 'short_text' AND NOT ai.cancelled
           AND (
             r.id IS NULL
             OR jsonb_array_length(COALESCE(i.rubric_points, '[]'::jsonb)) > (
               SELECT count(DISTINCT m.rubric_point_id)::int
               FROM mark m WHERE m.response_id = r.id AND m.confirmed_at IS NOT NULL AND m.superseded_at IS NULL
             )
           )`,
        [row.attempt_id, row.assessment_id]
      );
      const allConfirmed = (pendingShort.rows[0]?.pending ?? 0) === 0;
      await client.query(
        `UPDATE attempt SET score = $1, status = CASE WHEN status = 'submitted' AND $2::boolean THEN 'marked' ELSE status END, updated_at = now() WHERE id = $3`,
        [total, allConfirmed, row.attempt_id]
      );

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'mark.confirmed',
        objectType: 'response',
        objectId: id,
        beforeState: { ai_suggested_value: aiVal },
        afterState: { rubric_point_id, value, comment, attempt_total: total },
        requestId: req.reqId
      });

      return { body: { response_id: id, rubric_point_id, confirmed_value: value, attempt_total: total, attempt_fully_marked: allConfirmed } };
    });

    if (!result) return sendError(reply, 404, 'NOT_FOUND', 'Response not found or not authorized.', req.reqId);
    if ('err' in result && result.err) return sendError(reply, result.err[0], result.err[1], result.err[2], req.reqId);
    return reply.send(result.body);
  });

  // Release assessment results to learners (blocks premature release if any rubric points remain unconfirmed!)
  app.post('/api/v1/assessments/:id/release', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };

    const released = await withTenant(user.organizationId, async (client) => {
      const asmtRes = await client.query(`SELECT id, class_id FROM assessment WHERE id = $1`, [id]);
      if (!asmtRes.rowCount) return null;
      const ok = await canAccessClass(client, user, asmtRes.rows[0]!.class_id, req.reqId);
      if (!ok) return null;

      // Ensure NO submitted short-answer response lacks a full set of confirmed effective marks
      const unconfirmedRes = await client.query(
        `SELECT count(*)::int AS pending
         FROM attempt a
         JOIN assessment_item ai ON ai.assessment_id = a.assessment_id AND NOT ai.cancelled
         JOIN item i ON i.id = ai.item_id AND i.kind = 'short_text'
         LEFT JOIN response r ON r.attempt_id = a.id AND r.item_id = i.id
         WHERE a.assessment_id = $1 AND a.status IN ('submitted', 'marked')
           AND (
             r.id IS NULL
             OR jsonb_array_length(COALESCE(i.rubric_points, '[]'::jsonb)) > (
               SELECT count(DISTINCT m.rubric_point_id)::int
               FROM mark m WHERE m.response_id = r.id AND m.confirmed_at IS NOT NULL AND m.superseded_at IS NULL
             )
           )`,
        [id]
      );
      const pending = unconfirmedRes.rows[0]?.pending ?? 0;
      if (pending > 0) {
        return {
          err: [
            422,
            'VALIDATION_ERROR',
            `Cannot release yet: ${pending} short-answer response(s) still have unconfirmed rubric marks.`
          ] as const
        };
      }

      // Recompute final attempt totals from effective marks before releasing
      await client.query(
        `UPDATE attempt a
         SET score = COALESCE((
           SELECT sum(m.value)::numeric(6,2)
           FROM mark m JOIN response r ON r.id = m.response_id
           WHERE r.attempt_id = a.id AND m.confirmed_at IS NOT NULL AND m.superseded_at IS NULL
         ), 0),
         status = 'released', updated_at = now()
         WHERE a.assessment_id = $1 AND a.status IN ('submitted', 'marked')`,
        [id]
      );
      await client.query(`UPDATE assessment SET status = 'released', released_at = now(), updated_at = now(), updated_by = $1 WHERE id = $2`, [user.id, id]);

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'assessment.released',
        objectType: 'assessment',
        objectId: id,
        requestId: req.reqId
      });
      return { body: { assessment_id: id, status: 'released' } };
    });

    if (!released) return sendError(reply, 404, 'NOT_FOUND', 'Assessment not found or not authorized.', req.reqId);
    if ('err' in released && released.err) return sendError(reply, released.err[0], released.err[1], released.err[2], req.reqId);
    return reply.send(released.body);
  });

  // Private results for learner (unconfirmed AI marks show "Being marked" with NO number!)
  app.get('/api/v1/assessments/:id/results', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const res = await withTenant(user.organizationId, async (client) => {
      const attRes = await client.query(
        `SELECT a.*, asmt.title, asmt.status AS assessment_status
         FROM attempt a
         JOIN enrolment e ON e.id = a.enrolment_id
         JOIN assessment asmt ON asmt.id = a.assessment_id
         WHERE a.assessment_id = $1 AND e.learner_id = $2`,
        [id, user.id]
      );
      if (!attRes.rowCount) return null;
      const att = attRes.rows[0]!;
      if (att.assessment_status !== 'released') {
        return { title: att.title, status: 'being_marked', message: 'Results will appear here once your teacher confirms and releases them.' };
      }

      const itemsRes = await client.query(
        `SELECT i.display_id, i.stem, i.kind, i.max_marks, i.worked_rationale,
                r.id AS response_id, r.answer, r.is_correct,
                (SELECT sum(m.value)::float FROM mark m WHERE m.response_id = r.id AND m.confirmed_at IS NOT NULL AND m.superseded_at IS NULL) AS confirmed_mark
         FROM assessment_item ai
         JOIN item i ON i.id = ai.item_id
         LEFT JOIN response r ON r.attempt_id = $1 AND r.item_id = i.id
         WHERE ai.assessment_id = $2 AND NOT ai.cancelled
         ORDER BY ai.position ASC`,
        [att.id, id]
      );

      const hasUnconfirmed = itemsRes.rows.some((it) => it.response_id && it.confirmed_mark === null);
      const effectiveTotal = itemsRes.rows.reduce((s, it) => s + (it.confirmed_mark !== null ? Number(it.confirmed_mark) : 0), 0);

      return {
        title: att.title,
        status: hasUnconfirmed ? 'being_marked' : 'released',
        score: hasUnconfirmed ? null : Number(effectiveTotal.toFixed(2)),
        max_score: Number(att.max_score),
        items: itemsRes.rows.map((it) => ({
          display_id: it.display_id,
          stem: it.stem,
          kind: it.kind,
          max_marks: Number(it.max_marks),
          mark_display: it.confirmed_mark !== null ? String(it.confirmed_mark) : (it.response_id ? 'Being marked' : '0'),
          is_correct: it.is_correct,
          worked_rationale: it.worked_rationale
        }))
      };
    });

    if (!res) return sendError(reply, 404, 'NOT_FOUND', 'Results not found.', req.reqId);
    return reply.send(res);
  });

  // P1 Item analysis after release (ExamIQ)
  app.get('/api/v1/assessments/:id/analysis', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'coordinator', 'reviewer'], req, reply)) return;
    const { id } = req.params as { id: string };

    const analysis = await withTenant(user.organizationId, async (client) => {
      const asmtRes = await client.query(`SELECT id, title, class_id, status FROM assessment WHERE id = $1`, [id]);
      if (!asmtRes.rowCount) return null;
      const asmt = asmtRes.rows[0]!;
      const itemsRes = await client.query(
        `SELECT i.id, i.display_id, i.stem, i.difficulty, c.code AS competency_code
         FROM assessment_item ai
         JOIN item i ON i.id = ai.item_id
         JOIN competency c ON c.id = i.competency_id
         WHERE ai.assessment_id = $1 AND NOT ai.cancelled
         ORDER BY ai.position ASC`,
        [id]
      );
      const attRes = await client.query(`SELECT id, enrolment_id, score FROM attempt WHERE assessment_id = $1 AND status IN ('submitted', 'marked', 'released')`, [id]);
      const out = [];
      for (const it of itemsRes.rows) {
        const respRes = await client.query(
          `SELECT r.attempt_id, r.is_correct FROM response r JOIN attempt a ON a.id = r.attempt_id WHERE a.assessment_id = $1 AND r.item_id = $2`,
          [id, it.id]
        );
        const rMap = new Map(respRes.rows.map((r) => [r.attempt_id as string, Boolean(r.is_correct)]));
        const stats = computeItemAnalysis(
          attRes.rows.map((a) => ({
            learnerId: a.enrolment_id as string,
            totalScore: Number(a.score),
            answeredThisItem: rMap.has(a.id),
            gotItemCorrect: Boolean(rMap.get(a.id))
          }))
        );
        out.push({
          item_id: it.id,
          display_id: it.display_id,
          competency_code: it.competency_code,
          difficulty_label: it.difficulty,
          ...stats
        });
      }
      return { assessment_id: asmt.id, title: asmt.title, items: out };
    });

    if (!analysis) return sendError(reply, 404, 'NOT_FOUND', 'Assessment not found.', req.reqId);
    return reply.send(analysis);
  });
}
