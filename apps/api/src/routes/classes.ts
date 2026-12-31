import type { FastifyInstance } from 'fastify';
import {
  CreateAssignmentSchema,
  CreatePracticeSetSchema,
  IdeaDecisionSchema,
  MasteryOverrideSchema
} from '@ai/contracts';
import {
  DEFAULT_MASTERY_RULES,
  LEARNER_MASTERY_LABELS,
  TEACHER_MASTERY_LABELS,
  evaluateMisconception,
  isEvidenceStale,
  markNumeric,
  replayMasteryEvents,
  roundDisplay,
  selectPracticeSet,
  serializeCsv,
  weightedAverageEstimate,
  DEFAULT_BKT_PARAMS,
  type MasteryStatus,
  type MisconceptionEvidenceInput,
  type MisconceptionStatus
} from '@ai/domain';
import { getNow } from '../config.js';
import { withTenant } from '../db/pool.js';
import { writeAuditEvent } from '../lib/audit.js';
import { canAccessClass, hasRole, requireAuth, requireRoles } from '../lib/auth.js';
import { recomputeMisconceptionsForEnrolment, recordMasteryEventAndRecompute } from '../lib/evidence.js';
import { checkIdempotency, formatIsoIST, sendError, storeIdempotency } from '../lib/http.js';

export async function classRoutes(app: FastifyInstance): Promise<void> {
  // List authorized classes for signed-in teacher/coordinator/admin
  app.get('/api/v1/classes', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'coordinator', 'admin'], req, reply)) return;

    const classes = await withTenant(user.organizationId, async (client) => {
      if (hasRole(user, ['coordinator', 'admin'])) {
        const res = await client.query(
          `SELECT c.id, c.display_id, c.name, c.grade, c.section, c.roster_refreshed_at,
                  (SELECT count(*)::int FROM enrolment e WHERE e.class_id = c.id AND e.status = 'active') AS learner_count
           FROM class_group c
           ORDER BY c.grade DESC, c.section ASC`
        );
        return res.rows;
      }
      const res = await client.query(
        `SELECT c.id, c.display_id, c.name, c.grade, c.section, c.roster_refreshed_at,
                (SELECT count(*)::int FROM enrolment e WHERE e.class_id = c.id AND e.status = 'active') AS learner_count
         FROM class_group c
         JOIN teacher_assignment ta ON ta.class_id = c.id
         WHERE ta.teacher_id = $1
         ORDER BY c.grade DESC, c.section ASC`,
        [user.id]
      );
      return res.rows;
    });

    return reply.send({ classes });
  });

  // AC-S1: Ideas to address first (coordinator gets counts only, no learner names!)
  app.get('/api/v1/classes/:class_id/ideas', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'coordinator'], req, reply)) return;
    const { class_id } = req.params as { class_id: string };
    const query = (req.query ?? {}) as { unit?: string; simulate_grid_error?: string };
    const unit = query.unit || 'electricity';

    const data = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, class_id, req.reqId, { allowCoordinator: true });
      if (!ok) return null;

      const clsRes = await client.query(
        `SELECT id, display_id, name, roster_refreshed_at,
                (SELECT count(*)::int FROM enrolment e WHERE e.class_id = $1 AND e.status = 'active') AS learner_count
         FROM class_group WHERE id = $1`,
        [class_id]
      );
      const cls = clsRes.rows[0]!;
      const isCoordinatorOnly = !hasRole(user, ['teacher']) && hasRole(user, ['coordinator']);

      const miscRes = await client.query(
        `SELECT m.id, m.code, m.title, m.linked_activity_label, m.linked_activity_kind,
                m.linked_activity_ref, c.code AS competency_code,
                count(*) FILTER (WHERE lm.status = 'suspected')::int AS suspected_count,
                count(*) FILTER (WHERE lm.status = 'confirmed')::int AS confirmed_count,
                count(*) FILTER (WHERE lm.status = 'resolved')::int AS resolved_count,
                count(*) FILTER (WHERE lm.status = 'watching')::int AS watching_count
         FROM misconception m
         JOIN competency c ON c.id = m.competency_id
         LEFT JOIN learner_misconception lm ON lm.misconception_id = m.id
           AND lm.enrolment_id IN (SELECT id FROM enrolment WHERE class_id = $1 AND status = 'active')
         WHERE m.unit = $2 AND m.status = 'approved'
         GROUP BY m.id, c.code
         ORDER BY (count(*) FILTER (WHERE lm.status IN ('suspected', 'confirmed'))) DESC, m.code ASC`,
        [class_id, unit]
      );

      const ideas = [];
      for (const row of miscRes.rows) {
        let learners: Array<Record<string, unknown>> = [];
        let evidenceItems: string[] = [];
        const lRes = await client.query(
          `SELECT lm.id AS learner_misconception_id, lm.enrolment_id, u.full_name, e.roll_number,
                  lm.chances, lm.shown, lm.evidence_items, lm.status, lm.decision_note, lm.decided_at
           FROM learner_misconception lm
           JOIN enrolment e ON e.id = lm.enrolment_id
           JOIN app_user u ON u.id = e.learner_id
           WHERE e.class_id = $1 AND lm.misconception_id = $2
             AND lm.status IN ('suspected', 'confirmed', 'watching', 'resolved')
           ORDER BY e.roll_number ASC`,
          [class_id, row.id]
        );
        const itemSet = new Set<string>();
        for (const lr of lRes.rows) {
          const evArr = Array.isArray(lr.evidence_items) ? lr.evidence_items : [];
          evArr.forEach((x: string) => itemSet.add(x));
          if (!isCoordinatorOnly) {
            learners.push({
              id: lr.learner_misconception_id,
              enrolment_id: lr.enrolment_id,
              name: lr.full_name,
              roll_number: lr.roll_number,
              chances: lr.chances,
              shown: lr.shown,
              evidence_items: evArr,
              status: lr.status,
              decision_note: lr.decision_note,
              decided_at: lr.decided_at
            });
          }
        }
        evidenceItems = Array.from(itemSet).sort();
        ideas.push({
          id: row.id,
          code: row.code,
          title: row.title,
          competency_code: row.competency_code,
          suspected: row.suspected_count,
          confirmed: row.confirmed_count,
          watching: row.watching_count,
          resolved: row.resolved_count,
          active_count: row.suspected_count + row.confirmed_count,
          evidence_items: evidenceItems,
          activity: row.linked_activity_label,
          activity_kind: row.linked_activity_kind,
          activity_ref: row.linked_activity_ref,
          learners
        });
      }

      // Tasks summary (notebooks waiting, draft lesson plans, active assessments)
      const nbRes = await client.query(
        `SELECT count(*)::int AS cnt FROM lab_notebook n
         JOIN lab_run r ON r.id = n.run_id
         JOIN enrolment e ON e.id = r.enrolment_id
         WHERE e.class_id = $1 AND n.review_status = 'submitted'`,
        [class_id]
      );
      const lpRes = await client.query(
        `SELECT count(*)::int AS cnt FROM lesson_plan WHERE class_id = $1 AND status = 'draft'`,
        [class_id]
      );
      const totalEvRes = await client.query(
        `SELECT count(*)::int AS cnt FROM mastery_event me
         JOIN enrolment e ON e.id = me.enrolment_id
         WHERE e.class_id = $1`,
        [class_id]
      );

      return {
        class_id: cls.id,
        class_name: cls.name,
        display_id: cls.display_id,
        learners: cls.learner_count,
        roster_refreshed_at: formatIsoIST(cls.roster_refreshed_at),
        unit,
        coordinator_aggregate_only: isCoordinatorOnly,
        has_evidence: (totalEvRes.rows[0]?.cnt ?? 0) > 0,
        ideas,
        tasks: {
          notebooks_to_review: nbRes.rows[0]?.cnt ?? 0,
          draft_lesson_plans: lpRes.rows[0]?.cnt ?? 0
        }
      };
    });

    if (!data) {
      return sendError(reply, 404, 'NOT_FOUND', 'Class not found or not assigned.', req.reqId);
    }
    return reply.send(data);
  });

  // Separate endpoint for mastery grid so grid failure leaves ideas usable (AC-S1)
  app.get('/api/v1/classes/:class_id/mastery-grid', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { class_id } = req.params as { class_id: string };
    const query = (req.query ?? {}) as { unit?: string; simulate_error?: string };
    if (query.simulate_error === '1') {
      return sendError(reply, 503, 'GRID_UNAVAILABLE', 'Mastery grid temporarily unavailable. Ideas list still works.', req.reqId);
    }
    const unit = query.unit || 'electricity';

    const grid = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, class_id, req.reqId);
      if (!ok) return null;

      const compRes = await client.query(
        `SELECT id, code, title, order_index FROM competency WHERE unit = $1 AND status = 'active' ORDER BY order_index ASC`,
        [unit]
      );
      const learnerRes = await client.query(
        `SELECT e.id AS enrolment_id, u.full_name, e.roll_number
         FROM enrolment e
         JOIN app_user u ON u.id = e.learner_id
         WHERE e.class_id = $1 AND e.status = 'active'
         ORDER BY e.roll_number ASC`,
        [class_id]
      );
      const stateRes = await client.query(
        `SELECT ms.enrolment_id, ms.competency_id, ms.p_known, ms.evidence_count, ms.evidence_kinds,
                ms.activity_kinds, ms.status, ms.last_evidence_at, ms.override_status, ms.override_reason,
                ms.override_at, ou.full_name AS override_by_name
         FROM mastery_state ms
         JOIN enrolment e ON e.id = ms.enrolment_id
         LEFT JOIN app_user ou ON ou.id = ms.override_by
         WHERE e.class_id = $1`,
        [class_id]
      );

      const stateMap = new Map<string, Record<string, unknown>>();
      for (const s of stateRes.rows) {
        const effStatus = (s.override_status ?? s.status) as MasteryStatus;
        stateMap.set(`${s.enrolment_id}::${s.competency_id}`, {
          p_known: Number(s.p_known),
          p_display: roundDisplay(Number(s.p_known), 3),
          evidence_count: s.evidence_count,
          evidence_kinds: s.evidence_kinds,
          activity_kinds: s.activity_kinds,
          calculated_status: s.status,
          effective_status: effStatus,
          label: TEACHER_MASTERY_LABELS[effStatus],
          check_again: isEvidenceStale(s.last_evidence_at, getNow(), DEFAULT_MASTERY_RULES.staleDays),
          override_status: s.override_status,
          override_reason: s.override_reason,
          override_by_name: s.override_by_name,
          override_at: s.override_at
        });
      }

      const rows = learnerRes.rows.map((l) => ({
        enrolment_id: l.enrolment_id,
        name: l.full_name,
        roll_number: l.roll_number,
        cells: compRes.rows.map((c) => ({
          competency_id: c.id,
          competency_code: c.code,
          ...(stateMap.get(`${l.enrolment_id}::${c.id}`) ?? {
            p_known: 0.3,
            p_display: '0.300',
            evidence_count: 0,
            evidence_kinds: 0,
            activity_kinds: [],
            calculated_status: 'not_started',
            effective_status: 'not_started',
            label: TEACHER_MASTERY_LABELS.not_started,
            check_again: false,
            override_status: null,
            override_reason: null
          })
        }))
      }));

      return { competencies: compRes.rows, rows };
    });

    if (!grid) {
      return sendError(reply, 404, 'NOT_FOUND', 'Class not found or not assigned.', req.reqId);
    }
    return reply.send(grid);
  });

  // Learner evidence drawer (history + P2 BKT vs weighted average comparison!)
  app.get('/api/v1/mastery/:enrolment_id/:competency_id/evidence', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { enrolment_id, competency_id } = req.params as { enrolment_id: string; competency_id: string };

    const result = await withTenant(user.organizationId, async (client) => {
      const enr = await client.query(
        `SELECT e.id, e.class_id, e.learner_id, u.full_name, e.roll_number FROM enrolment e JOIN app_user u ON u.id = e.learner_id WHERE e.id = $1`,
        [enrolment_id]
      );
      if (!enr.rowCount) return null;
      const e = enr.rows[0]!;
      const isOwn = e.learner_id === user.id;
      const isTeacher = hasRole(user, ['teacher']) && (await canAccessClass(client, user, e.class_id, req.reqId));
      if (!isOwn && !isTeacher) return null;

      const stateRes = await client.query(
        `SELECT ms.*, ou.full_name AS override_by_name, c.code AS competency_code, c.title AS competency_title
         FROM mastery_state ms
         JOIN competency c ON c.id = ms.competency_id
         LEFT JOIN app_user ou ON ou.id = ms.override_by
         WHERE ms.enrolment_id = $1 AND ms.competency_id = $2`,
        [enrolment_id, competency_id]
      );
      const evRes = await client.query(
        `SELECT source_event_id, source_kind, is_binary, is_correct, p_before, p_after, param_version, occurred_at
         FROM mastery_event
         WHERE enrolment_id = $1 AND competency_id = $2
         ORDER BY occurred_at ASC, source_event_id ASC`,
        [enrolment_id, competency_id]
      );

      const outcomes = evRes.rows.filter((r) => r.is_binary).map((r) => Boolean(r.is_correct));
      const bktVal = stateRes.rows[0] ? Number(stateRes.rows[0].p_known) : 0.3;

      return {
        enrolment_id: e.id,
        learner_name: e.full_name,
        roll_number: e.roll_number,
        state: stateRes.rows[0] ?? null,
        events: evRes.rows.map((ev) => ({
          ...ev,
          p_before_display: roundDisplay(Number(ev.p_before), 3),
          p_after_display: roundDisplay(Number(ev.p_after), 3)
        })),
        p2_comparison: {
          bkt_strength_of_evidence: Number(bktVal.toFixed(3)),
          weighted_average_decay_0_7: Number(weightedAverageEstimate(outcomes, 0.7).toFixed(3)),
          binary_event_count: outcomes.length,
          note: 'P2 exploratory comparison on identical events (not used for grading).'
        }
      };
    });

    if (!result) return sendError(reply, 404, 'NOT_FOUND', 'Evidence record not found.', req.reqId);
    return reply.send(result);
  });

  // Teacher decision on suspected idea (bulk for class misconception ID or single learner_misconception ID)
  app.post('/api/v1/ideas/:id/decision', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = IdeaDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid idea decision payload.', req.reqId);
    }
    const { decision, note, enrolment_ids } = parsed.data;
    const nextStatus = decision === 'confirm' ? 'confirmed' : decision === 'reject' ? 'rejected' : 'deferred';

    const updated = await withTenant(user.organizationId, async (client) => {
      // Support both learner_misconception.id and misconception.id (+ optional enrolment_ids)
      const lmRes = await client.query(
        `SELECT lm.id, lm.status, lm.enrolment_id, e.class_id
         FROM learner_misconception lm
         JOIN enrolment e ON e.id = lm.enrolment_id
         WHERE lm.id = $1`,
        [id]
      );

      const targets: Array<{ id: string; status: string; class_id: string }> = [];
      if (lmRes.rowCount && lmRes.rowCount > 0) {
        targets.push(lmRes.rows[0]!);
      } else {
        const bulkRes = await client.query(
          `SELECT lm.id, lm.status, lm.enrolment_id, e.class_id
           FROM learner_misconception lm
           JOIN enrolment e ON e.id = lm.enrolment_id
           WHERE lm.misconception_id = $1
             AND ($2::uuid[] IS NULL OR lm.enrolment_id = ANY($2::uuid[]))
             AND lm.status IN ('suspected', 'watching', 'confirmed', 'deferred')`,
          [id, enrolment_ids && enrolment_ids.length > 0 ? enrolment_ids : null]
        );
        targets.push(...bulkRes.rows);
      }

      if (targets.length === 0) return { count: 0, status: nextStatus, ok: false };

      for (const t of targets) {
        const allowed = await canAccessClass(client, user, t.class_id, req.reqId);
        if (!allowed) return { count: 0, status: nextStatus, ok: false };
        await client.query(
          `UPDATE learner_misconception
           SET status = $1, decided_by = $2, decided_at = now(), decision_note = $3,
               version = version + 1, updated_at = now(), updated_by = $2
           WHERE id = $4`,
          [nextStatus, user.id, note ?? null, t.id]
        );
        await client.query(
          `INSERT INTO decision_history (organization_id, learner_misconception_id, actor_id, from_status, to_status, note, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $3, $3)`,
          [user.organizationId, t.id, user.id, t.status, nextStatus, note ?? null]
        );
      }

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: `idea.${decision}`,
        objectType: 'learner_misconception',
        objectId: id,
        afterState: { decision: nextStatus, updated_count: targets.length, note },
        requestId: req.reqId
      });

      return { count: targets.length, status: nextStatus, ok: true };
    });

    if (!updated.ok) {
      return sendError(reply, 404, 'NOT_FOUND', 'Idea record not found or not authorized.', req.reqId);
    }
    return reply.send({ status: updated.status, updated_count: updated.count });
  });

  // Create group assignment (lab, practice, assessment, small group)
  app.post('/api/v1/assignments', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const parsed = CreateAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid assignment payload.', req.reqId);
    }
    const body = parsed.data;

    const result = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, body.class_id, req.reqId);
      if (!ok) return null;

      const idem = await checkIdempotency(client, user.organizationId, user.id, 'create_assignment', req, body);
      if (idem.hit) return idem;

      const ins = await client.query(
        `INSERT INTO assignment (organization_id, class_id, title, activity_type, ref_id, misconception_id, target_enrolment_ids, due_at, instructions, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
         RETURNING id, class_id, title, activity_type, ref_id, target_enrolment_ids, due_at, created_at`,
        [
          user.organizationId,
          body.class_id,
          body.title,
          body.activity_type,
          body.ref_id ?? null,
          body.misconception_id ?? null,
          JSON.stringify(body.target_enrolment_ids),
          body.due_at,
          body.instructions ?? null,
          user.id
        ]
      );
      // Seed per-learner assignment_progress rows so teacher & learner dashboards track individual completion
      for (const targetEnrId of body.target_enrolment_ids) {
        await client.query(
          `INSERT INTO assignment_progress (organization_id, assignment_id, enrolment_id, status)
           VALUES ($1,$2,$3,'assigned')
           ON CONFLICT (assignment_id, enrolment_id) DO NOTHING`,
          [user.organizationId, ins.rows[0]!.id, targetEnrId]
        );
      }

      const created = {
        ...ins.rows[0],
        learner_count: body.target_enrolment_ids.length,
        message: `${body.title} assigned to ${body.target_enrolment_ids.length} learners.`
      };
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'assignment.created',
        objectType: 'assignment',
        objectId: ins.rows[0]!.id,
        afterState: { title: body.title, count: body.target_enrolment_ids.length },
        requestId: req.reqId
      });
      await storeIdempotency(client, user.organizationId, user.id, 'create_assignment', idem.idemKey, idem.requestHash, 201, created);
      return { statusCode: 201, body: created };
    });

    if (!result) return sendError(reply, 404, 'NOT_FOUND', 'Class not found or not assigned.', req.reqId);
    if ('conflict' in result && result.conflict) {
      return sendError(reply, 422, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different body.', req.reqId);
    }
    if ('hit' in result && result.hit) {
      return reply.code(result.statusCode).send(result.responseBody);
    }
    return reply.code((result as { statusCode: number; body: unknown }).statusCode).send((result as { body: unknown }).body);
  });

  app.get('/api/v1/assignments', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      if (hasRole(user, ['teacher'])) {
        const res = await client.query(
          `SELECT a.*,
                  jsonb_array_length(a.target_enrolment_ids)::int AS target_count,
                  (SELECT count(*)::int FROM assignment_progress ap WHERE ap.assignment_id = a.id AND ap.status = 'in_progress') AS in_progress_count,
                  (SELECT count(*)::int FROM assignment_progress ap WHERE ap.assignment_id = a.id AND ap.status = 'completed') AS completed_count,
                  (SELECT COALESCE(json_agg(json_build_object(
                     'enrolment_id', e.id,
                     'name', u.full_name,
                     'status', COALESCE(ap.status, 'assigned'),
                     'lab_run_id', ap.lab_run_id,
                     'practice_set_id', ap.practice_set_id,
                     'completed_at', ap.completed_at
                   ) ORDER BY e.roll_number ASC), '[]'::json)
                   FROM jsonb_array_elements_text(a.target_enrolment_ids) AS tid(eid)
                   JOIN enrolment e ON e.id = tid.eid::uuid
                   JOIN app_user u ON u.id = e.learner_id
                   LEFT JOIN assignment_progress ap ON ap.assignment_id = a.id AND ap.enrolment_id = e.id) AS learners
           FROM assignment a
           JOIN teacher_assignment ta ON ta.class_id = a.class_id
           WHERE ta.teacher_id = $1
           ORDER BY a.due_at ASC, a.created_at DESC`,
          [user.id]
        );
        return res.rows;
      }
      const enr = await client.query(`SELECT id, class_id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
      if (!enr.rowCount) return [];
      const res = await client.query(
        `SELECT a.id, a.title, a.activity_type, a.ref_id, a.due_at, a.instructions,
                COALESCE(ap.status, 'assigned') AS progress_status,
                ap.lab_run_id, ap.practice_set_id, ap.completed_at
         FROM assignment a
         LEFT JOIN assignment_progress ap ON ap.assignment_id = a.id AND ap.enrolment_id = $3
         WHERE a.class_id = $1 AND a.target_enrolment_ids @> $2::jsonb
         ORDER BY a.due_at ASC`,
        [enr.rows[0]!.class_id, JSON.stringify([enr.rows[0]!.id]), enr.rows[0]!.id]
      );
      return res.rows;
    });
    return reply.send({ assignments: rows });
  });

  // Server-side idempotent assignment resolver: creates or resumes the learner's real lab run or practice set
  // without creating duplicates or consuming extra self-initiated daily practice limits!
  app.post('/api/v1/assignments/:id/open', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { id } = req.params as { id: string };

    const outcome = await withTenant(user.organizationId, async (client) => {
      const enrRes = await client.query(`SELECT id, class_id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
      if (!enrRes.rowCount) return { err: [404, 'NOT_FOUND', 'No active enrolment found.'] as const };
      const enr = enrRes.rows[0]!;

      const aRes = await client.query(
        `SELECT * FROM assignment
         WHERE id = $1 AND class_id = $2 AND target_enrolment_ids @> $3::jsonb
         FOR UPDATE`,
        [id, enr.class_id, JSON.stringify([enr.id])]
      );
      if (!aRes.rowCount) return { err: [404, 'NOT_FOUND', 'Assignment not found or not assigned to you.'] as const };
      const asmt = aRes.rows[0]!;

      await client.query(
        `INSERT INTO assignment_progress (organization_id, assignment_id, enrolment_id, status)
         VALUES ($1,$2,$3,'assigned')
         ON CONFLICT (assignment_id, enrolment_id) DO NOTHING`,
        [user.organizationId, asmt.id, enr.id]
      );

      const progRes = await client.query(
        `SELECT * FROM assignment_progress WHERE assignment_id = $1 AND enrolment_id = $2 FOR UPDATE`,
        [asmt.id, enr.id]
      );
      const prog = progRes.rows[0]!;

      if (asmt.activity_type === 'lab') {
        if (prog.lab_run_id) {
          return {
            body: {
              assignment_id: asmt.id,
              activity_type: 'lab',
              lab_run_id: prog.lab_run_id,
              redirect_url: `/labs/${prog.lab_run_id}`,
              status: prog.status,
              resumed: true
            }
          };
        }
        const expCode = asmt.ref_id || 'ohm-law';
        const evRes = await client.query(
          `SELECT ev.id FROM experiment_version ev JOIN experiment e ON e.id = ev.experiment_id
           WHERE e.code = $1 AND ev.status = 'approved'
           ORDER BY ev.created_at DESC LIMIT 1`,
          [expCode]
        );
        if (!evRes.rowCount) {
          return { err: [422, 'VALIDATION_ERROR', `No approved experiment found for "${expCode}".`] as const };
        }
        const seed = Math.floor(Math.random() * 900000 + 100000);
        const runIns = await client.query(
          `INSERT INTO lab_run (organization_id, enrolment_id, experiment_version_id, seed, is_reference, settings, created_by, updated_by)
           VALUES ($1,$2,$3,$4,false,'{"resistor_ohm":10,"temperature_c":25}'::jsonb,$5,$5)
           RETURNING id`,
          [user.organizationId, enr.id, evRes.rows[0]!.id, seed, user.id]
        );
        const runId = runIns.rows[0]!.id as string;
        await client.query(
          `INSERT INTO lab_notebook (organization_id, run_id, review_status, guiding_questions, created_by, updated_by)
           VALUES ($1,$2,'open',$3,$4,$4)`,
          [
            user.organizationId,
            runId,
            JSON.stringify([
              'Compare meters A1 and A2: did the current decrease after passing through the resistor?',
              'Why might your calculated resistance differ slightly from the label value?'
            ]),
            user.id
          ]
        );
        await client.query(
          `UPDATE assignment_progress SET lab_run_id = $1, status = 'in_progress', started_at = COALESCE(started_at, now()), updated_at = now()
           WHERE id = $2`,
          [runId, prog.id]
        );
        await client.query(
          `UPDATE assignment SET status = CASE WHEN status = 'assigned' THEN 'in_progress' ELSE status END, updated_at = now() WHERE id = $1`,
          [asmt.id]
        );
        return {
          body: {
            assignment_id: asmt.id,
            activity_type: 'lab',
            lab_run_id: runId,
            redirect_url: `/labs/${runId}`,
            status: 'in_progress',
            resumed: false
          }
        };
      }

      if (asmt.activity_type === 'practice') {
        if (prog.practice_set_id) {
          return {
            body: {
              assignment_id: asmt.id,
              activity_type: 'practice',
              practice_set_id: prog.practice_set_id,
              redirect_url: `/practice/${prog.practice_set_id}`,
              status: prog.status,
              resumed: true
            }
          };
        }
        const compsRes = await client.query(`SELECT id, code FROM competency WHERE status = 'active'`);
        const codeById = new Map(compsRes.rows.map((c) => [c.id as string, c.code as string]));
        const idByCode = new Map(compsRes.rows.map((c) => [c.code as string, c.id as string]));
        const reqCompCode = asmt.ref_id && idByCode.has(asmt.ref_id) ? asmt.ref_id : null;

        const msRes = await client.query(`SELECT competency_id, p_known FROM mastery_state WHERE enrolment_id = $1`, [enr.id]);
        const masteryMap: Record<string, number> = {};
        for (const c of compsRes.rows) masteryMap[c.code] = 0.3;
        for (const m of msRes.rows) {
          const code = codeById.get(m.competency_id);
          if (code) masteryMap[code] = Number(m.p_known);
        }
        const edgeRes = await client.query(`SELECT from_competency_id, to_competency_id FROM competency_edge`);
        const prereqs: Record<string, string[]> = {};
        for (const e of edgeRes.rows) {
          const toCode = codeById.get(e.to_competency_id);
          const fromCode = codeById.get(e.from_competency_id);
          if (toCode && fromCode) prereqs[toCode] = [...(prereqs[toCode] ?? []), fromCode];
        }
        const itemsRes = await client.query(
          `SELECT i.id, i.display_id, c.code AS comp_code, i.difficulty, i.status,
                  array_remove(array_agg(DISTINCT m.code), NULL) AS misc_codes,
                  (SELECT max(pi.answered_at) FROM practice_item pi JOIN practice_set ps ON ps.id = pi.practice_set_id WHERE ps.enrolment_id = $1 AND pi.item_id = i.id) AS last_practice_at,
                  (SELECT max(r.answered_at) FROM response r JOIN attempt a ON a.id = r.attempt_id WHERE a.enrolment_id = $1 AND r.item_id = i.id) AS last_attempt_at
           FROM item i
           JOIN competency c ON c.id = i.competency_id
           LEFT JOIN item_option o ON o.item_id = i.id
           LEFT JOIN misconception m ON m.id = o.misconception_id
           WHERE i.status = 'approved' AND i.kind IN ('choice', 'numeric')
           GROUP BY i.id, c.code`,
          [enr.id]
        );

        // Select teacher-assigned items (bypasses learner daily self-practice limit!)
        let selection = selectPracticeSet({
          confirmedMisconceptionCode: null,
          confirmedMisconceptionCompetency: null,
          competencyMastery: masteryMap,
          prerequisites: prereqs,
          requestedCompetency: reqCompCode,
          size: 3,
          now: getNow(),
          candidateItems: itemsRes.rows.map((r) => {
            const lp = r.last_practice_at ? new Date(r.last_practice_at).getTime() : 0;
            const la = r.last_attempt_at ? new Date(r.last_attempt_at).getTime() : 0;
            const latest = Math.max(lp, la);
            return {
              id: r.id,
              displayId: r.display_id,
              competencyCode: r.comp_code,
              difficulty: r.difficulty,
              misconceptionCodes: Array.isArray(r.misc_codes) ? r.misc_codes : [],
              lastAnsweredAt: latest > 0 ? new Date(latest).toISOString() : null,
              status: r.status
            };
          })
        });
        if (selection.items.length === 0) {
          return { err: [422, 'NO_ITEMS_LEFT', selection.missingMessage ?? 'No approved practice items available right now.'] as const };
        }
        const expiresAt = new Date(getNow().getTime() + 7 * 24 * 60 * 60 * 1000);
        const targetCompId = reqCompCode ? (idByCode.get(reqCompCode) ?? null) : (selection.targetCompetency ? (idByCode.get(selection.targetCompetency) ?? null) : null);
        const psIns = await client.query(
          `INSERT INTO practice_set (organization_id, enrolment_id, competency_id, reason, size, expires_at, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
           RETURNING id`,
          [user.organizationId, enr.id, targetCompId, `Assigned: ${asmt.title}`, selection.items.length, expiresAt.toISOString(), user.id]
        );
        const psId = psIns.rows[0]!.id as string;
        for (let i = 0; i < selection.items.length; i++) {
          await client.query(
            `INSERT INTO practice_item (organization_id, practice_set_id, item_id, position, created_by, updated_by)
             VALUES ($1,$2,$3,$4,$5,$5)`,
            [user.organizationId, psId, selection.items[i]!.id, i + 1, user.id]
          );
        }
        await client.query(
          `UPDATE assignment_progress SET practice_set_id = $1, status = 'in_progress', started_at = COALESCE(started_at, now()), updated_at = now()
           WHERE id = $2`,
          [psId, prog.id]
        );
        await client.query(
          `UPDATE assignment SET status = CASE WHEN status = 'assigned' THEN 'in_progress' ELSE status END, updated_at = now() WHERE id = $1`,
          [asmt.id]
        );
        return {
          body: {
            assignment_id: asmt.id,
            activity_type: 'practice',
            practice_set_id: psId,
            redirect_url: `/practice/${psId}`,
            status: 'in_progress',
            resumed: false
          }
        };
      }

      return { err: [422, 'VALIDATION_ERROR', `Unsupported assignment activity type: ${asmt.activity_type}`] as const };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  // MentorMind: create targeted 3-item practice set (AC-M1)
  app.post('/api/v1/practice-sets', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const parsed = CreatePracticeSetSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid practice set request.', req.reqId);
    }
    const { enrolment_id, competency_id, size } = parsed.data;

    const outcome = await withTenant(user.organizationId, async (client) => {
      const enrRes = await client.query(
        `SELECT id, class_id, learner_id FROM enrolment WHERE id = $1`,
        [enrolment_id]
      );
      if (!enrRes.rowCount) return { error: [404, 'NOT_FOUND', 'Enrolment not found.'] as const };
      const enr = enrRes.rows[0]!;
      const isOwn = enr.learner_id === user.id;
      const isTeacher = hasRole(user, ['teacher']) && (await canAccessClass(client, user, enr.class_id, req.reqId));
      if (!isOwn && !isTeacher) return { error: [404, 'NOT_FOUND', 'Enrolment not found.'] as const };

      const idem = await checkIdempotency(client, user.organizationId, user.id, 'create_practice_set', req, parsed.data);
      if (idem.hit) return idem;

      // Daily limit: default 3 sets/day
      const todayRes = await client.query(
        `SELECT count(*)::int AS cnt FROM practice_set WHERE enrolment_id = $1 AND created_at::date = now()::date`,
        [enrolment_id]
      );
      if ((todayRes.rows[0]?.cnt ?? 0) >= 3 && !hasRole(user, ['teacher'])) {
        return { error: [409, 'DAILY_LIMIT', 'All 3 practice sets for today are started. New practice tomorrow!'] as const };
      }

      const compsRes = await client.query(`SELECT id, code FROM competency WHERE status = 'active'`);
      const codeById = new Map(compsRes.rows.map((c) => [c.id as string, c.code as string]));
      const idByCode = new Map(compsRes.rows.map((c) => [c.code as string, c.id as string]));

      const msRes = await client.query(
        `SELECT competency_id, p_known FROM mastery_state WHERE enrolment_id = $1`,
        [enrolment_id]
      );
      const masteryMap: Record<string, number> = {};
      for (const c of compsRes.rows) masteryMap[c.code] = 0.3;
      for (const m of msRes.rows) {
        const code = codeById.get(m.competency_id);
        if (code) masteryMap[code] = Number(m.p_known);
      }

      const edgeRes = await client.query(`SELECT from_competency_id, to_competency_id FROM competency_edge`);
      const prereqs: Record<string, string[]> = {};
      for (const e of edgeRes.rows) {
        const toCode = codeById.get(e.to_competency_id);
        const fromCode = codeById.get(e.from_competency_id);
        if (toCode && fromCode) {
          prereqs[toCode] = [...(prereqs[toCode] ?? []), fromCode];
        }
      }

      const confRes = await client.query(
        `SELECT m.code, c.code AS comp_code
         FROM learner_misconception lm
         JOIN misconception m ON m.id = lm.misconception_id
         JOIN competency c ON c.id = m.competency_id
         WHERE lm.enrolment_id = $1 AND lm.status = 'confirmed'
         ORDER BY lm.decided_at DESC NULLS LAST
         LIMIT 1`,
        [enrolment_id]
      );

      const itemsRes = await client.query(
        `SELECT i.id, i.display_id, c.code AS comp_code, i.difficulty, i.status,
                array_remove(array_agg(DISTINCT m.code), NULL) AS misc_codes,
                (SELECT max(pi.answered_at) FROM practice_item pi JOIN practice_set ps ON ps.id = pi.practice_set_id WHERE ps.enrolment_id = $1 AND pi.item_id = i.id) AS last_practice_at,
                (SELECT max(r.answered_at) FROM response r JOIN attempt a ON a.id = r.attempt_id WHERE a.enrolment_id = $1 AND r.item_id = i.id) AS last_attempt_at
         FROM item i
         JOIN competency c ON c.id = i.competency_id
         LEFT JOIN item_option o ON o.item_id = i.id
         LEFT JOIN misconception m ON m.id = o.misconception_id
         WHERE i.status = 'approved' AND i.kind IN ('choice', 'numeric')
         GROUP BY i.id, c.code`,
        [enrolment_id]
      );

      const selection = selectPracticeSet({
        confirmedMisconceptionCode: confRes.rows[0]?.code ?? null,
        confirmedMisconceptionCompetency: confRes.rows[0]?.comp_code ?? null,
        competencyMastery: masteryMap,
        prerequisites: prereqs,
        requestedCompetency: competency_id ? (codeById.get(competency_id) ?? null) : null,
        size,
        now: getNow(),
        candidateItems: itemsRes.rows.map((r) => {
          const lp = r.last_practice_at ? new Date(r.last_practice_at).getTime() : 0;
          const la = r.last_attempt_at ? new Date(r.last_attempt_at).getTime() : 0;
          const latest = Math.max(lp, la);
          return {
            id: r.id,
            displayId: r.display_id,
            competencyCode: r.comp_code,
            difficulty: r.difficulty,
            misconceptionCodes: Array.isArray(r.misc_codes) ? r.misc_codes : [],
            lastAnsweredAt: latest > 0 ? new Date(latest).toISOString() : null,
            status: r.status
          };
        })
      });

      if (selection.items.length === 0) {
        return { error: [422, 'NO_ITEMS_LEFT', selection.missingMessage ?? 'No non-repeating approved items available.'] as const };
      }

      const expiresAt = new Date(getNow().getTime() + 24 * 60 * 60 * 1000);
      const targetCompId = selection.targetCompetency ? (idByCode.get(selection.targetCompetency) ?? null) : null;
      const psIns = await client.query(
        `INSERT INTO practice_set (organization_id, enrolment_id, competency_id, reason, size, expires_at, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
         RETURNING id, reason, size, status, expires_at`,
        [user.organizationId, enrolment_id, targetCompId, selection.reason, selection.items.length, expiresAt.toISOString(), user.id]
      );
      const ps = psIns.rows[0]!;
      for (let i = 0; i < selection.items.length; i++) {
        await client.query(
          `INSERT INTO practice_item (organization_id, practice_set_id, item_id, position, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$5)`,
          [user.organizationId, ps.id, selection.items[i]!.id, i + 1, user.id]
        );
      }

      const respBody = {
        practice_set_id: ps.id,
        reason: hasRole(user, ['teacher']) ? ps.reason : 'Selected just for you',
        items: selection.items.map((x) => x.displayId),
        insufficient: selection.insufficient,
        missing_message: selection.missingMessage,
        expires_at: formatIsoIST(ps.expires_at)
      };
      await storeIdempotency(client, user.organizationId, user.id, 'create_practice_set', idem.idemKey, idem.requestHash, 201, respBody);
      return { statusCode: 201, body: respBody };
    });

    if ('error' in outcome && outcome.error) {
      return sendError(reply, outcome.error[0], outcome.error[1], outcome.error[2], req.reqId);
    }
    if ('conflict' in outcome && outcome.conflict) {
      return sendError(reply, 422, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different body.', req.reqId);
    }
    if ('hit' in outcome && outcome.hit) {
      return reply.code(outcome.statusCode).send(outcome.responseBody);
    }
    return reply.code(201).send((outcome as { body: unknown }).body);
  });

  // Get practice set items (never exposes answer keys or misconception tags to learners!)
  app.get('/api/v1/practice-sets/:id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const data = await withTenant(user.organizationId, async (client) => {
      const psRes = await client.query(
        `SELECT ps.*, e.learner_id, e.class_id, c.title AS competency_title
         FROM practice_set ps
         JOIN enrolment e ON e.id = ps.enrolment_id
         LEFT JOIN competency c ON c.id = ps.competency_id
         WHERE ps.id = $1`,
        [id]
      );
      if (!psRes.rowCount) return null;
      const ps = psRes.rows[0]!;
      const isOwn = ps.learner_id === user.id;
      const isTeacher = hasRole(user, ['teacher']) && (await canAccessClass(client, user, ps.class_id, req.reqId));
      if (!isOwn && !isTeacher) return null;

      const itemsRes = await client.query(
        `SELECT pi.id AS practice_item_id, pi.position, pi.answer, pi.is_correct, pi.hints_used, pi.answered_at,
                i.id AS item_id, i.display_id, i.kind, i.stem, i.unit, i.hints, i.worked_rationale,
                c.title AS item_competency_title
         FROM practice_item pi
         JOIN item i ON i.id = pi.item_id
         JOIN competency c ON c.id = i.competency_id
         WHERE pi.practice_set_id = $1
         ORDER BY pi.position ASC`,
        [id]
      );

      const items = [];
      for (const row of itemsRes.rows) {
        const opts = await client.query(
          `SELECT id, label, body FROM item_option WHERE item_id = $1 ORDER BY label ASC`,
          [row.item_id]
        );
        items.push({
          practice_item_id: row.practice_item_id,
          position: row.position,
          display_id: row.display_id,
          kind: row.kind,
          stem: row.stem,
          unit: row.unit,
          competency_title: row.item_competency_title,
          hints: Array.isArray(row.hints) ? row.hints : [],
          hints_used: row.hints_used,
          options: opts.rows,
          answered: Boolean(row.answered_at),
          answer: row.answer,
          is_correct: row.is_correct,
          worked_rationale: row.answered_at ? row.worked_rationale : null
        });
      }

      return {
        id: ps.id,
        status: ps.status,
        size: ps.size,
        competency_title: ps.competency_title ?? 'Electricity',
        heading: isTeacher ? ps.reason : "Let's practise together",
        items
      };
    });

    if (!data) return sendError(reply, 404, 'NOT_FOUND', 'Practice set not found.', req.reqId);
    return reply.send(data);
  });

  // Answer one practice item -> immediate mark + rationale + mastery update
  app.post('/api/v1/practice-sets/:id/answer', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as {
      practice_item_id?: string;
      answer?: { option?: string; value?: number; unit?: string };
      time_spent_s?: number;
      hints_used?: number;
    };
    if (!body.practice_item_id || !body.answer) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'practice_item_id and answer are required.', req.reqId);
    }
    const timeSpentS = Math.max(0, Math.min(3600, Math.round(body.time_spent_s ?? 15)));

    const res = await withTenant(user.organizationId, async (client) => {
      const piRes = await client.query(
        `SELECT pi.id, pi.item_id, pi.practice_set_id, ps.enrolment_id, e.learner_id,
                i.competency_id, i.kind, i.numeric_key, i.tolerance, i.unit, i.worked_rationale
         FROM practice_item pi
         JOIN practice_set ps ON ps.id = pi.practice_set_id
         JOIN enrolment e ON e.id = ps.enrolment_id
         JOIN item i ON i.id = pi.item_id
         WHERE pi.id = $1 AND ps.id = $2`,
        [body.practice_item_id, id]
      );
      if (!piRes.rowCount) return null;
      const row = piRes.rows[0]!;
      if (row.learner_id !== user.id && !hasRole(user, ['teacher'])) return null;

      let isCorrect = false;
      if (row.kind === 'choice') {
        const chosenOpt = body.answer!.option;
        const optRes = await client.query(
          `SELECT is_correct FROM item_option WHERE item_id = $1 AND (label = $2 OR id::text = $2)`,
          [row.item_id, chosenOpt ?? '']
        );
        isCorrect = Boolean(optRes.rows[0]?.is_correct);
      } else if (row.kind === 'numeric') {
        const scored = markNumeric(
          body.answer!.value,
          body.answer!.unit,
          Number(row.numeric_key),
          row.unit ?? '',
          Number(row.tolerance ?? 0.05),
          1
        );
        isCorrect = scored.isCorrect;
      }

      await client.query(
        `UPDATE practice_item
         SET answer = $1, is_correct = $2, hints_used = $3, time_spent_s = $4, answered_at = now(), updated_at = now()
         WHERE id = $5`,
        [JSON.stringify(body.answer), isCorrect, body.hints_used ?? 0, timeSpentS, row.id]
      );

      // Update mastery ONLY if >= 3s (T-05)
      let fastNotice: string | null = null;
      if (timeSpentS >= 3) {
        await recordMasteryEventAndRecompute(client, {
          organizationId: user.organizationId,
          enrolmentId: row.enrolment_id,
          competencyId: row.competency_id,
          sourceEventId: `practice:${row.id}`,
          sourceKind: 'practice',
          isBinary: true,
          isCorrect,
          occurredAt: getNow().toISOString(),
          actorId: user.id
        });
      } else {
        fastNotice = 'Take your time! We saved your answer, though very quick clicks do not update your progress.';
      }

      // Check if all items in set are answered
      const rem = await client.query(
        `SELECT count(*)::int AS cnt FROM practice_item WHERE practice_set_id = $1 AND answered_at IS NULL`,
        [id]
      );
      if ((rem.rows[0]?.cnt ?? 0) === 0) {
        await client.query(`UPDATE practice_set SET status = 'completed', updated_at = now() WHERE id = $1`, [id]);
        const apUpd = await client.query(
          `UPDATE assignment_progress SET status = 'completed', completed_at = COALESCE(completed_at, now()), updated_at = now()
           WHERE practice_set_id = $1 RETURNING assignment_id`,
          [id]
        );
        for (const rowAp of apUpd.rows) {
          await client.query(
            `UPDATE assignment a SET status = 'completed', updated_at = now()
             WHERE a.id = $1
               AND NOT EXISTS (
                 SELECT 1 FROM assignment_progress ap WHERE ap.assignment_id = a.id AND ap.status <> 'completed'
               )`,
            [rowAp.assignment_id]
          );
        }
      }

      await recomputeMisconceptionsForEnrolment(client, user.organizationId, row.enrolment_id, user.id);

      return {
        is_correct: isCorrect,
        worked_rationale: row.worked_rationale,
        message: isCorrect
          ? 'Nice work! That matches the physics.'
          : 'Good try — read the explanation below to see why.',
        fast_notice: fastNotice,
        set_completed: (rem.rows[0]?.cnt ?? 0) === 0
      };
    });

    if (!res) return sendError(reply, 404, 'NOT_FOUND', 'Practice item not found.', req.reqId);
    return reply.send(res);
  });

  // Mastery override with required reason >= 10 chars (AC-M5)
  app.post('/api/v1/mastery/:enrolment_id/:competency_id/override', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { enrolment_id, competency_id } = req.params as { enrolment_id: string; competency_id: string };
    const parsed = MasteryOverrideSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 422, 'REASON_REQUIRED', 'A written reason of at least 10 characters is required to override mastery.', req.reqId, [
        { name: 'reason', problem: 'Provide at least 10 characters explaining the oral check or evidence.' }
      ]);
    }
    const { status, reason } = parsed.data;

    const result = await withTenant(user.organizationId, async (client) => {
      const enrRes = await client.query(`SELECT id, class_id FROM enrolment WHERE id = $1`, [enrolment_id]);
      if (!enrRes.rowCount) return null;
      const ok = await canAccessClass(client, user, enrRes.rows[0]!.class_id, req.reqId);
      if (!ok) return null;

      await client.query(
        `INSERT INTO mastery_state (organization_id, enrolment_id, competency_id, p_known, status, override_status, override_reason, override_by, override_at, created_by, updated_by)
         VALUES ($1,$2,$3,0.3,'not_started',$4,$5,$6,now(),$6,$6)
         ON CONFLICT (enrolment_id, competency_id) DO UPDATE SET
           override_status = EXCLUDED.override_status,
           override_reason = EXCLUDED.override_reason,
           override_by = EXCLUDED.override_by,
           override_at = now(),
           version = mastery_state.version + 1,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by`,
        [user.organizationId, enrolment_id, competency_id, status, reason, user.id]
      );

      const cur = await client.query(
        `SELECT ms.p_known, ms.status, c.code AS competency_code
         FROM mastery_state ms JOIN competency c ON c.id = ms.competency_id
         WHERE ms.enrolment_id = $1 AND ms.competency_id = $2`,
        [enrolment_id, competency_id]
      );
      const row = cur.rows[0]!;

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'mastery.override',
        objectType: 'mastery_state',
        objectId: `${enrolment_id}:${competency_id}`,
        afterState: { calculated: row.status, override_status: status, reason },
        requestId: req.reqId
      });

      return {
        competency: row.competency_code,
        calculated: { p_known: Number(Number(row.p_known).toFixed(3)), status: row.status },
        override: { status, reason, by: user.fullName }
      };
    });

    if (!result) return sendError(reply, 404, 'NOT_FOUND', 'Learner or competency not found.', req.reqId);
    return reply.send(result);
  });

  // AC-S11: Learner's own learning map, assignments, tests, labs, skill portfolio
  app.get('/api/v1/learn/me', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;

    const data = await withTenant(user.organizationId, async (client) => {
      const enrRes = await client.query(
        `SELECT e.id AS enrolment_id, e.class_id, c.name AS class_name, e.roll_number
         FROM enrolment e JOIN class_group c ON c.id = e.class_id
         WHERE e.learner_id = $1 AND e.status = 'active' LIMIT 1`,
        [user.id]
      );
      if (!enrRes.rowCount) return null;
      const enr = enrRes.rows[0]!;

      const comps = await client.query(`SELECT id, code, title, description, order_index FROM competency WHERE status = 'active' ORDER BY order_index ASC`);
      const edges = await client.query(
        `SELECT cf.code AS from_code, ct.code AS to_code
         FROM competency_edge e
         JOIN competency cf ON cf.id = e.from_competency_id
         JOIN competency ct ON ct.id = e.to_competency_id`
      );
      const msRes = await client.query(`SELECT competency_id, p_known, evidence_count, evidence_kinds, status, override_status FROM mastery_state WHERE enrolment_id = $1`, [enr.enrolment_id]);
      const msMap = new Map(msRes.rows.map((m) => [m.competency_id as string, m]));

      const mapNodes = comps.rows.map((c) => {
        const m = msMap.get(c.id);
        const effStatus = ((m?.override_status ?? m?.status ?? 'not_started') as MasteryStatus);
        return {
          id: c.id,
          code: c.code,
          title: c.title,
          description: c.description,
          status: effStatus,
          label: LEARNER_MASTERY_LABELS[effStatus],
          evidence_count: m?.evidence_count ?? 0,
          evidence_kinds: m?.evidence_kinds ?? 0
        };
      });

      const assignments = await client.query(
        `SELECT a.id, a.title, a.activity_type, a.ref_id, a.due_at, a.instructions,
                COALESCE(ap.status, 'assigned') AS progress_status,
                ap.lab_run_id, ap.practice_set_id, ap.completed_at
         FROM assignment a
         LEFT JOIN assignment_progress ap ON ap.assignment_id = a.id AND ap.enrolment_id = $2
         WHERE a.class_id = $1 AND a.target_enrolment_ids @> $3::jsonb
         ORDER BY a.due_at ASC`,
        [enr.class_id, enr.enrolment_id, JSON.stringify([enr.enrolment_id])]
      );

      const assessments = await client.query(
        `SELECT a.id, a.display_id, a.title, a.kind, a.opens_at, a.duration_min, a.status,
                at.id AS attempt_id, at.status AS attempt_status, at.score, at.max_score
         FROM assessment a
         LEFT JOIN attempt at ON at.assessment_id = a.id AND at.enrolment_id = $2
         WHERE a.class_id = $1 AND a.status IN ('published', 'closed', 'released')
         ORDER BY a.opens_at DESC`,
        [enr.class_id, enr.enrolment_id]
      );

      const labs = await client.query(
        `SELECT r.id, e.code AS experiment_code, e.title, r.review_status, r.result_value, r.result_unit,
                r.computed_slope, r.submitted_at, n.comment AS teacher_comment
         FROM lab_run r
         JOIN experiment_version ev ON ev.id = r.experiment_version_id
         JOIN experiment e ON e.id = ev.experiment_id
         LEFT JOIN lab_notebook n ON n.run_id = r.id
         WHERE r.enrolment_id = $1
         ORDER BY r.created_at DESC`,
        [enr.enrolment_id]
      );

      const practices = await client.query(
        `SELECT id, size, status, created_at FROM practice_set WHERE enrolment_id = $1 ORDER BY created_at DESC LIMIT 5`,
        [enr.enrolment_id]
      );

      const skills = await client.query(
        `SELECT ss.id, s.code, s.title, ss.status, ss.total_score, ss.feedback, ss.assessed_at, ss.assessor_name_snapshot
         FROM skill_submission ss
         JOIN skill s ON s.id = ss.skill_id
         WHERE ss.enrolment_id = $1
         ORDER BY ss.created_at DESC`,
        [enr.enrolment_id]
      );

      return {
        enrolment: enr,
        competencies: mapNodes,
        edges: edges.rows,
        assignments: assignments.rows,
        assessments: assessments.rows,
        labs: labs.rows,
        practice_sets: practices.rows,
        skills: skills.rows
      };
    });

    if (!data) return sendError(reply, 404, 'NOT_FOUND', 'No active class enrolment found for this learner.', req.reqId);
    return reply.send(data);
  });

  function parseDateBoundaryIST(raw: string | undefined, endOfDay: boolean): Date | null {
    if (!raw) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return new Date(`${raw}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+05:30`);
    }
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  async function computeAsOfIdeasComparison(
    client: import('pg').PoolClient,
    classId: string,
    fromRaw?: string,
    toRaw?: string
  ): Promise<{
    fromUsed: string | null;
    toUsed: string;
    rows: Array<{ code: string; title: string; before_count: number; after_count: number; resolved_count: number }>;
    openByEnrolment: Map<string, number>;
    evidenceByEnrolment: Map<string, number>;
  }> {
    const enrRes = await client.query(
      `SELECT id FROM enrolment WHERE class_id = $1 AND status = 'active'`,
      [classId]
    );
    const enrolmentIds = enrRes.rows.map((r) => r.id as string);

    const miscRes = await client.query(
      `SELECT id, code, title FROM misconception WHERE unit = 'electricity' AND status = 'approved' ORDER BY code ASC`
    );

    const earliestAsmt = await client.query(
      `SELECT min(opens_at) AS first_at FROM assessment WHERE class_id = $1 AND status IN ('published', 'closed', 'released')`,
      [classId]
    );
    const fromDate = parseDateBoundaryIST(fromRaw, false)
      ?? (earliestAsmt.rows[0]?.first_at
        ? new Date(new Date(earliestAsmt.rows[0].first_at).toISOString().slice(0, 10) + 'T23:59:59.999+05:30')
        : null);
    const toDate = parseDateBoundaryIST(toRaw, true) ?? getNow();

    // If caller passed an explicit date-only `from` (e.g. 2026-12-07), baseline snapshot is end of that IST day
    const baselineCutoff = fromRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw)
      ? parseDateBoundaryIST(fromRaw, true)
      : fromDate;

    const respEv = enrolmentIds.length > 0
      ? await client.query(
          `SELECT a.enrolment_id, 'response:' || r.id::text AS source_id, i.display_id, r.item_id,
                  r.is_correct, r.time_spent_s, r.answered_at, r.chosen_misconception_id
           FROM response r
           JOIN attempt a ON a.id = r.attempt_id
           JOIN item i ON i.id = r.item_id
           WHERE a.enrolment_id = ANY($1::uuid[]) AND i.kind = 'choice' AND r.answered_at IS NOT NULL`,
          [enrolmentIds]
        )
      : { rows: [] };

    const pracEv = enrolmentIds.length > 0
      ? await client.query(
          `SELECT ps.enrolment_id, 'practice:' || pi.id::text AS source_id, i.display_id, pi.item_id,
                  pi.is_correct, pi.time_spent_s, pi.answered_at,
                  (SELECT o.misconception_id FROM item_option o
                   WHERE o.item_id = pi.item_id
                     AND ((pi.answer->>'option_id' IS NOT NULL AND o.id::text = pi.answer->>'option_id')
                          OR (pi.answer->>'option' IS NOT NULL AND o.label = pi.answer->>'option'))
                   LIMIT 1) AS chosen_misconception_id
           FROM practice_item pi
           JOIN practice_set ps ON ps.id = pi.practice_set_id
           JOIN item i ON i.id = pi.item_id
           WHERE ps.enrolment_id = ANY($1::uuid[]) AND i.kind = 'choice' AND pi.answered_at IS NOT NULL`,
          [enrolmentIds]
        )
      : { rows: [] };

    const allEvents = [...respEv.rows, ...pracEv.rows].sort((a, b) => {
      const dt = new Date(a.answered_at).getTime() - new Date(b.answered_at).getTime();
      return dt !== 0 ? dt : String(a.source_id).localeCompare(String(b.source_id));
    });

    const itemIds = Array.from(new Set(allEvents.map((e) => e.item_id as string)));
    const itemTags = new Map<string, string[]>();
    if (itemIds.length > 0) {
      const optRes = await client.query(
        `SELECT DISTINCT item_id, misconception_id FROM item_option WHERE item_id = ANY($1::uuid[]) AND misconception_id IS NOT NULL`,
        [itemIds]
      );
      for (const r of optRes.rows) {
        itemTags.set(r.item_id, [...(itemTags.get(r.item_id) ?? []), r.misconception_id as string]);
      }
    }

    const decRes = enrolmentIds.length > 0
      ? await client.query(
          `SELECT lm.enrolment_id, lm.misconception_id, dh.to_status, dh.created_at
           FROM decision_history dh
           JOIN learner_misconception lm ON lm.id = dh.learner_misconception_id
           WHERE lm.enrolment_id = ANY($1::uuid[])
           ORDER BY dh.created_at ASC`,
          [enrolmentIds]
        )
      : { rows: [] };

    const statusAt = (enrId: string, miscId: string, cutoff: Date | null): MisconceptionStatus => {
      if (!cutoff) return 'none';
      const cutoffMs = cutoff.getTime();
      const eventsForMisc = allEvents.filter((ev) => {
        if (ev.enrolment_id !== enrId) return false;
        if (new Date(ev.answered_at).getTime() > cutoffMs) return false;
        return (itemTags.get(ev.item_id) ?? []).includes(miscId);
      });
      const decisions = decRes.rows.filter(
        (d) => d.enrolment_id === enrId && d.misconception_id === miscId && new Date(d.created_at).getTime() <= cutoffMs
      );
      if (eventsForMisc.length === 0) {
        return decisions.length > 0 ? (decisions[decisions.length - 1]!.to_status as MisconceptionStatus) : 'none';
      }

      // Replay status incrementally across assessment/practice batches (and apply teacher decisions in chronological order)
      const hist: MisconceptionEvidenceInput[] = [];
      let status: MisconceptionStatus = 'none';
      let decidedAt: string | null = null;
      let dIdx = 0;

      // Group events by timestamp so one sitting (e.g. diagnostic or re-test) updates together cleanly
      for (let i = 0; i < eventsForMisc.length; i++) {
        const ev = eventsForMisc[i]!;
        const evMs = new Date(ev.answered_at).getTime();
        while (dIdx < decisions.length && new Date(decisions[dIdx]!.created_at).getTime() <= evMs) {
          status = decisions[dIdx]!.to_status as MisconceptionStatus;
          decidedAt = new Date(decisions[dIdx]!.created_at).toISOString();
          dIdx += 1;
        }
        hist.push({
          responseId: ev.source_id,
          itemDisplayId: ev.display_id,
          offeredTag: true,
          choseTag: ev.chosen_misconception_id === miscId,
          isCorrect: Boolean(ev.is_correct),
          timeSpentS: Number(ev.time_spent_s ?? 0),
          answeredAt: new Date(ev.answered_at).toISOString()
        });
        const nextEv = eventsForMisc[i + 1];
        if (!nextEv || new Date(nextEv.answered_at).getTime() !== evMs) {
          status = evaluateMisconception(hist, status, decidedAt).status;
        }
      }
      // Apply any teacher decisions after the last event up to cutoff
      while (dIdx < decisions.length) {
        status = decisions[dIdx]!.to_status as MisconceptionStatus;
        decidedAt = new Date(decisions[dIdx]!.created_at).toISOString();
        dIdx += 1;
      }
      return status;
    };

    const isActiveStatus = (s: MisconceptionStatus) => s === 'suspected' || s === 'confirmed';
    const openByEnrolment = new Map<string, number>();
    const evidenceByEnrolment = new Map<string, number>();
    const toMs = toDate.getTime();
    for (const ev of allEvents) {
      if (new Date(ev.answered_at).getTime() <= toMs) {
        evidenceByEnrolment.set(ev.enrolment_id, (evidenceByEnrolment.get(ev.enrolment_id) ?? 0) + 1);
      }
    }

    const rows = miscRes.rows.map((m) => {
      let beforeCount = 0;
      let afterCount = 0;
      let resolvedCount = 0;
      for (const enrId of enrolmentIds) {
        const sBefore = statusAt(enrId, m.id, baselineCutoff);
        const sAfter = statusAt(enrId, m.id, toDate);
        if (isActiveStatus(sBefore)) beforeCount += 1;
        if (isActiveStatus(sAfter)) {
          afterCount += 1;
          openByEnrolment.set(enrId, (openByEnrolment.get(enrId) ?? 0) + 1);
        }
        if (isActiveStatus(sBefore) && sAfter === 'resolved') resolvedCount += 1;
      }
      return {
        code: m.code as string,
        title: m.title as string,
        before_count: beforeCount,
        after_count: afterCount,
        resolved_count: resolvedCount
      };
    });

    return {
      fromUsed: baselineCutoff ? baselineCutoff.toISOString() : null,
      toUsed: toDate.toISOString(),
      rows,
      openByEnrolment,
      evidenceByEnrolment
    };
  }

  // AC-S7: Before/after progress report (genuine as-of event snapshots; coordinator sees totals only!)
  app.get('/api/v1/reports/class-progress', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'coordinator'], req, reply)) return;
    const query = (req.query ?? {}) as { class_id?: string; from?: string; to?: string };
    if (!query.class_id) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'class_id query parameter is required.', req.reqId);
    }
    const fromCheck = parseDateBoundaryIST(query.from, false);
    const toCheck = parseDateBoundaryIST(query.to, true);
    if (query.from && !fromCheck) return sendError(reply, 422, 'VALIDATION_ERROR', 'Invalid from date.', req.reqId);
    if (query.to && !toCheck) return sendError(reply, 422, 'VALIDATION_ERROR', 'Invalid to date.', req.reqId);
    if (fromCheck && toCheck && toCheck.getTime() <= fromCheck.getTime()) {
      return sendError(reply, 422, 'VALIDATION_ERROR', 'End date must be after start date.', req.reqId);
    }

    const report = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, query.class_id!, req.reqId, { allowCoordinator: true });
      if (!ok) return null;

      const isCoordinatorOnly = !hasRole(user, ['teacher']) && hasRole(user, ['coordinator']);
      const clsRes = await client.query(`SELECT id, name, display_id FROM class_group WHERE id = $1`, [query.class_id]);
      const assessments = await client.query(
        `SELECT id, display_id, title, kind, opens_at FROM assessment WHERE class_id = $1 AND status IN ('published', 'closed', 'released') ORDER BY opens_at ASC`,
        [query.class_id]
      );

      const snapshot = await computeAsOfIdeasComparison(client, query.class_id!, query.from, query.to);

      const conversations: Array<Record<string, unknown>> = [];
      let noEvidenceCount = 0;
      const convRes = await client.query(
        `SELECT e.id AS enrolment_id, u.full_name, e.roll_number,
                (SELECT count(*)::int FROM mastery_event me WHERE me.enrolment_id = e.id AND me.occurred_at <= $2::timestamptz) AS ev_cnt,
                (SELECT count(*)::int FROM practice_set ps WHERE ps.enrolment_id = e.id AND ps.status = 'active') AS unfinished_sets
         FROM enrolment e
         JOIN app_user u ON u.id = e.learner_id
         WHERE e.class_id = $1 AND e.status = 'active'
         ORDER BY e.roll_number ASC`,
        [query.class_id, snapshot.toUsed]
      );
      for (const r of convRes.rows) {
        const totalEv = Number(r.ev_cnt) + (snapshot.evidenceByEnrolment.get(r.enrolment_id) ?? 0);
        const openMisc = snapshot.openByEnrolment.get(r.enrolment_id) ?? 0;
        if (totalEv === 0) {
          noEvidenceCount += 1;
          if (!isCoordinatorOnly) {
            conversations.push({ enrolment_id: r.enrolment_id, name: r.full_name, roll_number: r.roll_number, status: 'no_evidence', reason: 'No evidence recorded yet (absent or pending diagnostic)' });
          }
        } else if (!isCoordinatorOnly && openMisc > 0) {
          conversations.push({ enrolment_id: r.enrolment_id, name: r.full_name, roll_number: r.roll_number, status: 'open', reason: 'Idea still open — recommend small-group check-in' });
        } else if (!isCoordinatorOnly && r.unfinished_sets > 0) {
          conversations.push({ enrolment_id: r.enrolment_id, name: r.full_name, roll_number: r.roll_number, status: 'in_progress', reason: `${r.unfinished_sets} practice set(s) started, not yet finished` });
        }
      }

      const computeMasteryAt = async (cutoffIso: string | null) => {
        const compsRes = await client.query(
          `SELECT id, code, title, order_index FROM competency WHERE unit = 'electricity' ORDER BY order_index ASC`
        );
        const enrsRes = await client.query(
          `SELECT id FROM enrolment WHERE class_id = $1 AND status = 'active'`,
          [query.class_id]
        );
        const enrIds = enrsRes.rows.map((r) => r.id as string);
        if (!cutoffIso || enrIds.length === 0) {
          return compsRes.rows.map((c) => ({
            code: c.code,
            title: c.title,
            mastered: 0,
            nearly_there: 0,
            developing: 0,
            not_started: enrIds.length
          }));
        }
        const evRes = await client.query(
          `SELECT enrolment_id, competency_id, source_event_id, source_kind, is_binary, is_correct, occurred_at
           FROM mastery_event
           WHERE enrolment_id = ANY($1::uuid[]) AND occurred_at <= $2::timestamptz
           ORDER BY occurred_at ASC, source_event_id ASC`,
          [enrIds, cutoffIso]
        );
        const byPair = new Map<string, typeof evRes.rows>();
        for (const ev of evRes.rows) {
          const k = `${ev.enrolment_id}:${ev.competency_id}`;
          const arr = byPair.get(k) ?? [];
          arr.push(ev);
          byPair.set(k, arr);
        }
        // Historical overrides recorded in audit_event (plus seeded override_at <= cutoff)
        const ovRes = await client.query(
          `SELECT object_id, after_state, occurred_at
           FROM audit_event
           WHERE action = 'mastery.override' AND occurred_at <= $1::timestamptz
           ORDER BY occurred_at ASC`,
          [cutoffIso]
        );
        const overrideMap = new Map<string, MasteryStatus>();
        for (const o of ovRes.rows) {
          const st = (o.after_state as { override_status?: string })?.override_status;
          if (o.object_id && st) overrideMap.set(o.object_id as string, st as MasteryStatus);
        }
        const seedOvRes = await client.query(
          `SELECT enrolment_id, competency_id, override_status
           FROM mastery_state
           WHERE enrolment_id = ANY($1::uuid[])
             AND override_status IS NOT NULL
             AND override_at IS NOT NULL
             AND override_at <= $2::timestamptz`,
          [enrIds, cutoffIso]
        );
        for (const so of seedOvRes.rows) {
          const k = `${so.enrolment_id}:${so.competency_id}`;
          if (!overrideMap.has(k)) overrideMap.set(k, so.override_status as MasteryStatus);
        }

        const cutoffDate = new Date(cutoffIso);
        return compsRes.rows.map((c) => {
          const counts = { mastered: 0, nearly_there: 0, developing: 0, not_started: 0 };
          for (const eid of enrIds) {
            const k = `${eid}:${c.id}`;
            let status: MasteryStatus = 'not_started';
            if (overrideMap.has(k)) {
              status = overrideMap.get(k)!;
            } else {
              const evs = byPair.get(k);
              if (evs && evs.length > 0) {
                const replayed = replayMasteryEvents(
                  evs.map((r) => ({
                    sourceEventId: r.source_event_id,
                    occurredAt: new Date(r.occurred_at).toISOString(),
                    activityKind: r.source_kind,
                    isBinary: r.is_binary,
                    isCorrect: r.is_correct === null ? undefined : Boolean(r.is_correct)
                  })),
                  DEFAULT_BKT_PARAMS,
                  DEFAULT_MASTERY_RULES,
                  cutoffDate
                );
                status = replayed.status;
              }
            }
            counts[status] += 1;
          }
          return { code: c.code, title: c.title, ...counts };
        });
      };

      const masteryBefore = await computeMasteryAt(snapshot.fromUsed);
      const masteryAfter = await computeMasteryAt(snapshot.toUsed);

      return {
        class: clsRes.rows[0],
        timezone: 'Asia/Kolkata',
        from: query.from ?? null,
        to: query.to ?? null,
        as_of_before: snapshot.fromUsed,
        as_of_after: snapshot.toUsed,
        no_evidence_learners: noEvidenceCount,
        coordinator_aggregate_only: isCoordinatorOnly,
        has_two_assessments: (assessments.rowCount ?? 0) >= 2,
        assessments: assessments.rows,
        ideas_comparison: snapshot.rows,
        mastery_before: masteryBefore,
        mastery_after: masteryAfter,
        mastery_summary: masteryAfter,
        conversations,
        caveat: 'This report describes recorded evidence. It does not prove that one activity alone caused the change.'
      };
    });

    if (!report) return sendError(reply, 404, 'NOT_FOUND', 'Class not found or not authorized.', req.reqId);
    return reply.send(report);
  });

  app.get('/api/v1/reports/class-progress/csv', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher', 'coordinator'], req, reply)) return;
    const query = (req.query ?? {}) as { class_id?: string; from?: string; to?: string };
    if (!query.class_id) return sendError(reply, 400, 'VALIDATION_ERROR', 'class_id required.', req.reqId);

    const csv = await withTenant(user.organizationId, async (client) => {
      const ok = await canAccessClass(client, user, query.class_id!, req.reqId, { allowCoordinator: true });
      if (!ok) return null;
      const snapshot = await computeAsOfIdeasComparison(client, query.class_id!, query.from, query.to);
      // Include historical mastery snapshot rows alongside ideas comparison so CSV and dashboard match!
      const compsRes = await client.query(`SELECT id, code, title FROM competency WHERE unit = 'electricity' ORDER BY order_index ASC`);
      const enrsRes = await client.query(`SELECT id FROM enrolment WHERE class_id = $1 AND status = 'active'`, [query.class_id]);
      const enrIds = enrsRes.rows.map((r) => r.id as string);
      const evRes = enrIds.length > 0
        ? await client.query(
            `SELECT enrolment_id, competency_id, source_event_id, source_kind, is_binary, is_correct, occurred_at
             FROM mastery_event WHERE enrolment_id = ANY($1::uuid[]) AND occurred_at <= $2::timestamptz
             ORDER BY occurred_at ASC, source_event_id ASC`,
            [enrIds, snapshot.toUsed]
          )
        : { rows: [] };
      const byPair = new Map<string, typeof evRes.rows>();
      for (const ev of evRes.rows) {
        const k = `${ev.enrolment_id}:${ev.competency_id}`;
        byPair.set(k, [...(byPair.get(k) ?? []), ev]);
      }
      const cutoffDate = new Date(snapshot.toUsed);
      const masteryRows = compsRes.rows.map((c) => {
        let mastered = 0, notStarted = 0;
        for (const eid of enrIds) {
          const evs = byPair.get(`${eid}:${c.id}`);
          if (!evs || evs.length === 0) { notStarted += 1; continue; }
          const st = replayMasteryEvents(
            evs.map((r) => ({
              sourceEventId: r.source_event_id,
              occurredAt: new Date(r.occurred_at).toISOString(),
              activityKind: r.source_kind,
              isBinary: r.is_binary,
              isCorrect: r.is_correct === null ? undefined : Boolean(r.is_correct)
            })),
            DEFAULT_BKT_PARAMS,
            DEFAULT_MASTERY_RULES,
            cutoffDate
          ).status;
          if (st === 'mastered') mastered += 1;
        }
        return {
          section: 'mastery_after',
          code: c.code,
          title: c.title,
          initial_cases: notStarted,
          remaining_cases: enrIds.length - mastered - notStarted,
          resolved_cases: mastered
        };
      });

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'report.exported_csv',
        objectType: 'class_group',
        objectId: query.class_id!,
        afterState: { from: query.from ?? null, to: query.to ?? null },
        requestId: req.reqId
      });
      return serializeCsv(
        ['section', 'code', 'title', 'initial_cases', 'remaining_cases', 'resolved_cases'],
        [
          ...snapshot.rows.map((r) => ({
            section: 'idea',
            code: r.code,
            title: r.title,
            initial_cases: r.before_count,
            remaining_cases: r.after_count,
            resolved_cases: r.resolved_count
          })),
          ...masteryRows
        ]
      );
    });
    if (!csv) return sendError(reply, 404, 'NOT_FOUND', 'Class not found.', req.reqId);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="class-electricity-report.csv"')
      .send(csv);
  });
}
