import type { FastifyInstance } from 'fastify';
import {
  CreateLabRunSchema,
  RecordObservationSchema,
  ReviewLabRunSchema,
  SavePredictionSchema,
  SubmitLabRunSchema
} from '@ai/contracts';
import {
  OHM_LAW_V3_CONFIG,
  compareResultWithUnitHint,
  fitResistanceThroughOrigin,
  simulateOhmLaw,
  validateOhmBounds
} from '@ai/domain';
import { getNow } from '../config.js';
import { withTenant } from '../db/pool.js';
import { writeAuditEvent } from '../lib/audit.js';
import { canAccessClass, hasRole, requireAuth, requireRoles } from '../lib/auth.js';
import { recordMasteryEventAndRecompute } from '../lib/evidence.js';
import { checkIdempotency, sendError, storeIdempotency } from '../lib/http.js';

export async function labRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/experiments', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT e.id, e.code, e.subject, e.title, ev.id AS version_id, ev.version_label,
                ev.equation_id, ev.aim, ev.config, ev.safety_notice, ev.status
         FROM experiment e
         JOIN experiment_version ev ON ev.experiment_id = e.id
         WHERE ev.status = 'approved'
         ORDER BY e.subject DESC, e.title ASC`
      );
      return res.rows;
    });
    return reply.send({ experiments: rows });
  });

  app.get('/api/v1/lab-runs', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      if (hasRole(user, ['teacher'])) {
        const res = await client.query(
          `SELECT r.id, r.enrolment_id, u.full_name AS learner_name, e.roll_number,
                  ex.code AS experiment_code, ex.title, ev.version_label, r.review_status,
                  r.is_reference, r.result_value, r.result_unit, r.computed_slope,
                  r.deviation_pct, r.duplicate_flag, r.submitted_at, n.comment AS teacher_comment
           FROM lab_run r
           JOIN enrolment e ON e.id = r.enrolment_id
           JOIN app_user u ON u.id = e.learner_id
           JOIN teacher_assignment ta ON ta.class_id = e.class_id AND ta.teacher_id = $1
           JOIN experiment_version ev ON ev.id = r.experiment_version_id
           JOIN experiment ex ON ex.id = ev.experiment_id
           LEFT JOIN lab_notebook n ON n.run_id = r.id
           ORDER BY r.submitted_at DESC NULLS LAST, r.created_at DESC`,
          [user.id]
        );
        return res.rows;
      }
      const res = await client.query(
        `SELECT r.id, ex.code AS experiment_code, ex.title, ev.version_label, r.review_status,
                r.is_reference, r.result_value, r.result_unit, r.computed_slope,
                r.deviation_pct, r.submitted_at, n.comment AS teacher_comment
         FROM lab_run r
         JOIN enrolment e ON e.id = r.enrolment_id AND e.learner_id = $1
         JOIN experiment_version ev ON ev.id = r.experiment_version_id
         JOIN experiment ex ON ex.id = ev.experiment_id
         LEFT JOIN lab_notebook n ON n.run_id = r.id
         ORDER BY r.created_at DESC`,
        [user.id]
      );
      return res.rows;
    });
    return reply.send({ runs: rows });
  });

  app.post('/api/v1/lab-runs', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const parsed = CreateLabRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid lab run request.', req.reqId);
    }
    const body = parsed.data;

    const created = await withTenant(user.organizationId, async (client) => {
      const enrRes = await client.query(`SELECT id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
      if (!enrRes.rowCount) return null;
      const evRes = await client.query(
        `SELECT ev.id, ev.version_label, ev.config, ev.aim, ev.safety_notice, e.code, e.title
         FROM experiment_version ev
         JOIN experiment e ON e.id = ev.experiment_id
         WHERE e.code = $1 AND ev.status = 'approved'
         ORDER BY ev.created_at DESC LIMIT 1`,
        [body.experiment_code]
      );
      if (!evRes.rowCount) return null;
      const ev = evRes.rows[0]!;
      const seed = body.seed ?? Math.floor(Math.random() * 900000 + 100000);
      const ins = await client.query(
        `INSERT INTO lab_run (organization_id, enrolment_id, experiment_version_id, seed, is_reference, settings, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
         RETURNING id, seed, is_reference, settings, review_status, created_at`,
        [user.organizationId, enrRes.rows[0]!.id, ev.id, seed, body.is_reference, JSON.stringify({ resistor_ohm: body.resistor_ohm, temperature_c: 25 }), user.id]
      );
      await client.query(
        `INSERT INTO lab_notebook (organization_id, run_id, review_status, guiding_questions, created_by, updated_by)
         VALUES ($1,$2,'open',$3,$4,$4)`,
        [
          user.organizationId,
          ins.rows[0]!.id,
          JSON.stringify([
            'Compare meters A1 and A2: did the current decrease after passing through the resistor?',
            'Why might your calculated resistance differ slightly from the label value?'
          ]),
          user.id
        ]
      );
      return {
        ...ins.rows[0],
        experiment_code: ev.code,
        title: ev.title,
        version_label: ev.version_label,
        aim: ev.aim,
        safety_notice: ev.safety_notice,
        config: ev.config
      };
    });

    if (!created) return sendError(reply, 404, 'NOT_FOUND', 'Approved experiment or learner enrolment not found.', req.reqId);
    return reply.code(201).send(created);
  });

  app.get('/api/v1/lab-runs/:id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const data = await withTenant(user.organizationId, async (client) => {
      const rRes = await client.query(
        `SELECT r.*, e.learner_id, e.class_id, u.full_name AS learner_name, e.roll_number,
                ev.version_label, ev.equation_id, ev.aim, ev.config, ev.safety_notice,
                ex.code AS experiment_code, ex.subject, ex.title,
                n.comment AS teacher_comment, n.reviewed_at, n.guiding_questions,
                ru.full_name AS reviewer_name
         FROM lab_run r
         JOIN enrolment e ON e.id = r.enrolment_id
         JOIN app_user u ON u.id = e.learner_id
         JOIN experiment_version ev ON ev.id = r.experiment_version_id
         JOIN experiment ex ON ex.id = ev.experiment_id
         LEFT JOIN lab_notebook n ON n.run_id = r.id
         LEFT JOIN app_user ru ON ru.id = n.reviewer_id
         WHERE r.id = $1`,
        [id]
      );
      if (!rRes.rowCount) return null;
      const run = rRes.rows[0]!;
      const isOwn = run.learner_id === user.id;
      const isTeacher = hasRole(user, ['teacher']) && (await canAccessClass(client, user, run.class_id, req.reqId));
      if (!isOwn && !isTeacher) return null;

      const obsRes = await client.query(
        `SELECT id, seq, control_value, control_unit, result_value, result_unit, meter_a2_value, label_text, undone, created_at
         FROM lab_observation WHERE run_id = $1 AND NOT undone ORDER BY seq ASC`,
        [id]
      );

      const observations = obsRes.rows.map((o) => ({
        ...o,
        control_value: Number(o.control_value),
        result_value: Number(o.result_value),
        meter_a2_value: o.meter_a2_value !== null ? Number(o.meter_a2_value) : null
      }));

      let fit = null;
      if (run.experiment_code === 'ohm-law' && observations.length > 0) {
        try {
          fit = fitResistanceThroughOrigin(
            observations.map((o) => ({ v: o.control_value, i: o.result_value })),
            Number((run.settings as { resistor_ohm?: number })?.resistor_ohm ?? 10)
          );
        } catch {
          fit = null;
        }
      }

      return {
        ...run,
        seed: Number(run.seed),
        result_value: run.result_value !== null ? Number(run.result_value) : null,
        computed_slope: run.computed_slope !== null ? Number(run.computed_slope) : null,
        deviation_pct: run.deviation_pct !== null ? Number(run.deviation_pct) : null,
        observations,
        fit
      };
    });

    if (!data) return sendError(reply, 404, 'NOT_FOUND', 'Lab run not found.', req.reqId);
    return reply.send(data);
  });

  app.put('/api/v1/lab-runs/:id/prediction', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = SavePredictionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 422, 'PREDICTION_REQUIRED', 'Write a prediction of 10 to 500 characters before unlocking the controls.', req.reqId);
    }
    const upd = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `UPDATE lab_run r SET prediction = $1, version = r.version + 1, updated_at = now()
         FROM enrolment e
         WHERE r.id = $2 AND r.enrolment_id = e.id AND e.learner_id = $3 AND r.review_status IN ('open', 'returned')
         RETURNING r.id, r.prediction`,
        [parsed.data.prediction, id, user.id]
      );
      return res.rows[0] ?? null;
    });
    if (!upd) return sendError(reply, 404, 'NOT_FOUND', 'Editable lab run not found.', req.reqId);
    return reply.send(upd);
  });

  // Record one reading with server-side bounds (T-07) & recomputation check (T-08)
  app.post('/api/v1/lab-runs/:run_id/observations', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { run_id } = req.params as { run_id: string };
    const parsed = RecordObservationSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'control_value, control_unit, and client_result are required.', req.reqId);
    }
    const body = parsed.data;

    const outcome = await withTenant(user.organizationId, async (client) => {
      const rRes = await client.query(
        `SELECT r.*, e.learner_id, ex.code AS experiment_code
         FROM lab_run r
         JOIN enrolment e ON e.id = r.enrolment_id
         JOIN experiment_version ev ON ev.id = r.experiment_version_id
         JOIN experiment ex ON ex.id = ev.experiment_id
         WHERE r.id = $1`,
        [run_id]
      );
      if (!rRes.rowCount || rRes.rows[0]!.learner_id !== user.id) {
        return { err: [404, 'NOT_FOUND', 'Lab run not found.'] as const };
      }
      const run = rRes.rows[0]!;
      if (run.review_status !== 'open' && run.review_status !== 'returned') {
        return { err: [403, 'RUN_LOCKED', `This lab run is ${run.review_status} and cannot be edited.`] as const };
      }
      if (!run.prediction || run.prediction.trim().length < 10) {
        return { err: [422, 'PREDICTION_REQUIRED', 'Write your prediction before recording readings.'] as const };
      }

      const idem = await checkIdempotency(client, user.organizationId, user.id, `lab_obs:${run_id}`, req, body);
      if (idem.hit) return idem;

      const resistorOhm = Number((run.settings as { resistor_ohm?: number })?.resistor_ohm ?? 10);
      const bounds = validateOhmBounds(body.control_value, resistorOhm, OHM_LAW_V3_CONFIG);
      if (!bounds.valid) {
        return {
          err: [422, 'OUT_OF_RANGE', bounds.message ?? 'Value out of valid range.', [{ name: 'control_value', problem: `${body.control_value} is outside 0 to 6 V` }]] as const
        };
      }

      const recomputed = simulateOhmLaw(
        body.control_value,
        body.control_unit,
        resistorOhm,
        Number(run.seed),
        Boolean(run.is_reference),
        OHM_LAW_V3_CONFIG
      );

      // Tamper protection (T-08): client_result must match server recomputation!
      if (Math.abs(body.client_result - recomputed.currentA) > 0.011) {
        return {
          err: [
            409,
            'RESULT_MISMATCH',
            `Submitted reading (${body.client_result} A) does not match server calculation (${recomputed.currentA.toFixed(2)} A).`
          ] as const
        };
      }

      const seqRes = await client.query(`SELECT coalesce(max(seq), 0)::int + 1 AS next_seq FROM lab_observation WHERE run_id = $1`, [run_id]);
      const nextSeq = seqRes.rows[0]!.next_seq as number;
      const ins = await client.query(
        `INSERT INTO lab_observation (
           organization_id, run_id, seq, control_value, control_unit, result_value, result_unit, meter_a2_value, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,'V',$5,'A',$6,$7,$7)
         RETURNING id, seq, control_value, control_unit, result_value, result_unit, meter_a2_value`,
        [user.organizationId, run_id, nextSeq, recomputed.voltageV, recomputed.currentA, recomputed.meterA2A, user.id]
      );
      const row = {
        ...ins.rows[0],
        control_value: Number(ins.rows[0]!.control_value),
        result_value: Number(ins.rows[0]!.result_value),
        meter_a2_value: Number(ins.rows[0]!.meter_a2_value)
      };
      await storeIdempotency(client, user.organizationId, user.id, `lab_obs:${run_id}`, idem.idemKey, idem.requestHash, 201, row);
      return { statusCode: 201, body: row };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId, outcome.err[3]);
    }
    if ('conflict' in outcome && outcome.conflict) {
      return sendError(reply, 422, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different body.', req.reqId);
    }
    if ('hit' in outcome && outcome.hit) {
      return reply.code(outcome.statusCode).send(outcome.responseBody);
    }
    return reply.code(201).send((outcome as { body: unknown }).body);
  });

  app.post('/api/v1/lab-runs/:id/undo-last', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { id } = req.params as { id: string };

    const undone = await withTenant(user.organizationId, async (client) => {
      const own = await client.query(
        `SELECT r.id, r.review_status FROM lab_run r JOIN enrolment e ON e.id = r.enrolment_id WHERE r.id = $1 AND e.learner_id = $2`,
        [id, user.id]
      );
      if (!own.rowCount) return null;
      if (own.rows[0]!.review_status !== 'open' && own.rows[0]!.review_status !== 'returned') {
        return { err: [403, 'RUN_LOCKED', 'Cannot undo readings after submission or review.'] as const };
      }
      const last = await client.query(
        `SELECT id, seq FROM lab_observation WHERE run_id = $1 AND NOT undone ORDER BY seq DESC LIMIT 1`,
        [id]
      );
      if (!last.rowCount) return { undone: false };
      await client.query(`UPDATE lab_observation SET undone = true, updated_at = now() WHERE id = $1`, [last.rows[0]!.id]);
      return { undone: true, seq: last.rows[0]!.seq };
    });
    if (!undone) return sendError(reply, 404, 'NOT_FOUND', 'Lab run not found.', req.reqId);
    if ('err' in undone && undone.err) return sendError(reply, undone.err[0], undone.err[1], undone.err[2], req.reqId);
    return reply.send(undone);
  });

  app.post('/api/v1/lab-runs/:id/submit', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = SubmitLabRunSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 422, 'VALIDATION_ERROR', 'Provide result value, unit, and a conclusion between 20 and 1000 characters.', req.reqId);
    }
    const { result_value, result_unit, conclusion } = parsed.data;

    const outcome = await withTenant(user.organizationId, async (client) => {
      const rRes = await client.query(
        `SELECT r.*, e.learner_id FROM lab_run r JOIN enrolment e ON e.id = r.enrolment_id WHERE r.id = $1`,
        [id]
      );
      if (!rRes.rowCount || rRes.rows[0]!.learner_id !== user.id) {
        return { err: [404, 'NOT_FOUND', 'Lab run not found.'] as const };
      }
      const run = rRes.rows[0]!;
      if (run.review_status !== 'open' && run.review_status !== 'returned') {
        return { err: [409, 'ALREADY_SUBMITTED', `This lab run is already ${run.review_status}.`] as const };
      }
      const obsRes = await client.query(
        `SELECT seq, control_value, control_unit, result_value, result_unit, meter_a2_value
         FROM lab_observation WHERE run_id = $1 AND NOT undone ORDER BY seq ASC`,
        [id]
      );
      if (obsRes.rows.length < 5) {
        return { err: [422, 'VALIDATION_ERROR', 'Take at least 5 readings at different voltages before submitting.'] as const };
      }
      const distinctV = new Set(obsRes.rows.map((o) => Number(o.control_value)));
      if (distinctV.size < 4) {
        return { err: [422, 'VALIDATION_ERROR', 'Record readings at at least 4 different voltages so a line can be plotted.'] as const };
      }

      const nominalOhm = Number((run.settings as { resistor_ohm?: number })?.resistor_ohm ?? 10);
      // Revalidate every stored reading against pinned seed, bounds, units, and ascending sequence
      let prevSeq = 0;
      for (const obs of obsRes.rows) {
        const seqNum = Number(obs.seq);
        if (seqNum <= prevSeq) {
          return { err: [409, 'RESULT_MISMATCH', 'Stored lab observation sequence is invalid.'] as const };
        }
        prevSeq = seqNum;
        if (obs.control_unit !== 'V' || obs.result_unit !== 'A') {
          return { err: [409, 'RESULT_MISMATCH', 'Stored lab observation units do not match ohm-law v3 (V/A).'] as const };
        }
        const bounds = validateOhmBounds(Number(obs.control_value), nominalOhm, OHM_LAW_V3_CONFIG);
        if (!bounds.valid) {
          return { err: [422, 'OUT_OF_RANGE', bounds.message ?? 'Stored reading outside permitted range.'] as const };
        }
        const expected = simulateOhmLaw(
          Number(obs.control_value),
          'V',
          nominalOhm,
          Number(run.seed),
          Boolean(run.is_reference),
          OHM_LAW_V3_CONFIG
        );
        if (Math.abs(Number(obs.result_value) - expected.currentA) > 0.011 ||
            (obs.meter_a2_value !== null && Math.abs(Number(obs.meter_a2_value) - expected.meterA2A) > 0.011)) {
          return { err: [409, 'RESULT_MISMATCH', `Stored reading #${seqNum} failed server recomputation against pinned seed.`] as const };
        }
      }
      const fit = fitResistanceThroughOrigin(
        obsRes.rows.map((o) => ({ v: Number(o.control_value), i: Number(o.result_value) })),
        nominalOhm
      );
      const comparison = compareResultWithUnitHint({ value: result_value, unit: result_unit }, { value: fit.resistanceOhm, unit: 'Ω' }, 5);
      if (comparison.unitMismatchHint) {
        return { err: [422, 'VALIDATION_ERROR', comparison.unitMismatchHint] as const };
      }

      // Flag identical conclusion text across learners for teacher review only (never auto-punish)
      const dupRes = await client.query(
        `SELECT count(*)::int AS cnt FROM lab_run WHERE id <> $1 AND lower(trim(conclusion)) = lower(trim($2))`,
        [id, conclusion]
      );
      const duplicateFlag = (dupRes.rows[0]?.cnt ?? 0) > 0;

      await client.query(
        `UPDATE lab_run
         SET result_value = $1, result_unit = $2, conclusion = $3, computed_slope = $4,
             deviation_pct = $5, duplicate_flag = $6, review_status = 'submitted', submitted_at = now(),
             version = version + 1, updated_at = now()
         WHERE id = $7`,
        [result_value, result_unit, conclusion, fit.resistanceOhm, fit.deviationFromNominalPct, duplicateFlag, id]
      );
      await client.query(
        `UPDATE lab_notebook SET review_status = 'submitted', updated_at = now() WHERE run_id = $1`,
        [id]
      );
      // Automatically mark any linked teacher-to-student assignment as completed for this learner!
      const apUpd = await client.query(
        `UPDATE assignment_progress SET status = 'completed', completed_at = COALESCE(completed_at, now()), updated_at = now()
         WHERE lab_run_id = $1 RETURNING assignment_id`,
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

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'lab_run.submitted',
        objectType: 'lab_run',
        objectId: id,
        afterState: { slope: fit.resistanceOhm, submitted: `${result_value} ${result_unit}`, duplicate_flag: duplicateFlag },
        requestId: req.reqId
      });

      return {
        body: {
          id,
          review_status: 'submitted',
          fit,
          matches_own_fit: comparison.matches,
          percent_diff: Number(comparison.percentDiff.toFixed(2)),
          message: 'Submitted. Your teacher will review your notebook.'
        }
      };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  // Teacher reviews notebook (accept emits non-binary lab_notebook evidence kind into LearnMap!)
  app.post('/api/v1/lab-runs/:id/review', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['teacher'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = ReviewLabRunSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Provide decision (accepted or returned) and comment.', req.reqId);
    }
    const { decision, comment } = parsed.data;

    const res = await withTenant(user.organizationId, async (client) => {
      const rRes = await client.query(
        `SELECT r.id, r.enrolment_id, e.class_id, ex.competency_id
         FROM lab_run r
         JOIN enrolment e ON e.id = r.enrolment_id
         JOIN experiment_version ev ON ev.id = r.experiment_version_id
         JOIN experiment ex ON ex.id = ev.experiment_id
         WHERE r.id = $1`,
        [id]
      );
      if (!rRes.rowCount) return null;
      const run = rRes.rows[0]!;
      const ok = await canAccessClass(client, user, run.class_id, req.reqId);
      if (!ok) return null;

      await client.query(`UPDATE lab_run SET review_status = $1, version = version + 1, updated_at = now() WHERE id = $2`, [decision, id]);
      await client.query(
        `UPDATE lab_notebook SET review_status = $1, reviewer_id = $2, comment = $3, reviewed_at = now(), updated_at = now() WHERE run_id = $4`,
        [decision, user.id, comment, id]
      );

      if (decision === 'accepted' && run.competency_id) {
        await recordMasteryEventAndRecompute(client, {
          organizationId: user.organizationId,
          enrolmentId: run.enrolment_id,
          competencyId: run.competency_id,
          sourceEventId: `lab_notebook:${id}`,
          sourceKind: 'lab_notebook',
          isBinary: false,
          occurredAt: getNow().toISOString(),
          actorId: user.id
        });
      }

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: `lab_notebook.${decision}`,
        objectType: 'lab_run',
        objectId: id,
        afterState: { decision, comment },
        requestId: req.reqId
      });

      return { id, review_status: decision, comment };
    });

    if (!res) return sendError(reply, 404, 'NOT_FOUND', 'Lab run not found or not authorized.', req.reqId);
    return reply.send(res);
  });
}
