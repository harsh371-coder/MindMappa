import crypto from 'node:crypto';
import 'dotenv/config';
import pg from 'pg';
import { DEFAULT_BKT_PARAMS, DEFAULT_MASTERY_RULES, replayMasteryEvents } from '@ai/domain';

const DATABASE_URL = process.env['DATABASE_URL'] || 'postgresql://ai_app:local_dev_app_pw_change_me@localhost:5432/academic_intelligence';
const WORKER_ID = `worker-${crypto.randomBytes(4).toString('hex')}`;
const POLL_MS = 2500;

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

interface ClaimedJob {
  id: string;
  organization_id: string;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  created_by: string | null;
}

async function processJob(job: ClaimedJob): Promise<Record<string, unknown>> {
  // Tenant-scoped execution under RLS
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_org_id', $1, true)`, [job.organization_id]);
    let result: Record<string, unknown>;

    if (job.kind === 'report_export') {
      const classId = typeof job.payload['class_id'] === 'string' ? job.payload['class_id'] : null;
      if (!classId) {
        throw new Error('report_export job requires payload.class_id');
      }
      const counts = await client.query(
        `SELECT m.code, m.title,
                count(*) FILTER (WHERE lm.status IN ('suspected', 'confirmed', 'resolved'))::int AS initial_cases,
                count(*) FILTER (WHERE lm.status IN ('suspected', 'confirmed'))::int AS remaining_cases,
                count(*) FILTER (WHERE lm.status = 'resolved')::int AS resolved_cases
         FROM misconception m
         LEFT JOIN learner_misconception lm ON lm.misconception_id = m.id
           AND lm.enrolment_id IN (SELECT id FROM enrolment WHERE class_id = $1 AND status = 'active')
         WHERE m.unit = 'electricity' AND m.status = 'approved'
         GROUP BY m.id
         ORDER BY m.code ASC`,
        [classId]
      );
      result = {
        generated_at: new Date().toISOString(),
        status: 'ready',
        class_id: classId,
        rows: counts.rows
      };
    } else if (job.kind === 'mastery_replay') {
      const enrolmentId = typeof job.payload['enrolment_id'] === 'string' ? job.payload['enrolment_id'] : null;
      const scopeRes = enrolmentId
        ? await client.query(`SELECT DISTINCT enrolment_id, competency_id FROM mastery_event WHERE enrolment_id = $1`, [enrolmentId])
        : await client.query(`SELECT DISTINCT enrolment_id, competency_id FROM mastery_event`);

      let replayedPairs = 0;
      for (const pair of scopeRes.rows) {
        const evRows = await client.query(
          `SELECT source_event_id, source_kind, is_binary, is_correct, occurred_at
           FROM mastery_event
           WHERE enrolment_id = $1 AND competency_id = $2
           ORDER BY occurred_at ASC, source_event_id ASC`,
          [pair.enrolment_id, pair.competency_id]
        );
        const replayed = replayMasteryEvents(
          evRows.rows.map((r) => ({
            sourceEventId: r.source_event_id,
            occurredAt: new Date(r.occurred_at).toISOString(),
            activityKind: r.source_kind,
            isBinary: r.is_binary,
            isCorrect: r.is_correct === null ? undefined : Boolean(r.is_correct)
          })),
          DEFAULT_BKT_PARAMS,
          DEFAULT_MASTERY_RULES,
          new Date()
        );
        for (const step of replayed.steps) {
          await client.query(
            `UPDATE mastery_event SET p_before = $1, p_after = $2 WHERE organization_id = $3 AND source_event_id = $4`,
            [step.pBefore, step.pAfter, job.organization_id, step.sourceEventId]
          );
        }
        await client.query(
          `UPDATE mastery_state
           SET p_known = $1, evidence_count = $2, evidence_kinds = $3, activity_kinds = $4,
               status = $5, last_evidence_at = $6, version = version + 1, updated_at = now()
           WHERE enrolment_id = $7 AND competency_id = $8`,
          [
            replayed.pKnown,
            replayed.evidenceCount,
            replayed.evidenceKinds,
            JSON.stringify(replayed.activityKinds),
            replayed.status,
            replayed.lastEvidenceAt,
            pair.enrolment_id,
            pair.competency_id
          ]
        );
        replayedPairs += 1;
      }
      result = { replayed_at: new Date().toISOString(), status: 'verified', pairs_replayed: replayedPairs };
    } else if (job.kind === 'lesson_draft_async') {
      const classId = typeof job.payload['class_id'] === 'string' ? job.payload['class_id'] : null;
      const compIds = Array.isArray(job.payload['competency_ids']) ? job.payload['competency_ids'] as string[] : [];
      if (!classId || compIds.length === 0) {
        throw new Error('lesson_draft_async job requires class_id and competency_ids');
      }
      const srcRes = await client.query(
        `SELECT DISTINCT competency_id, code FROM content_source WHERE competency_id = ANY($1::uuid[]) AND status = 'approved'`,
        [compIds]
      );
      const covered = new Set(srcRes.rows.map((r) => r.competency_id as string));
      const missing = compIds.filter((id) => !covered.has(id));
      if (missing.length > 0) {
        throw new Error(`NO_APPROVED_SOURCE: missing approved sources for ${missing.join(', ')}`);
      }
      result = {
        status: 'sources_verified',
        class_id: classId,
        approved_sources: srcRes.rows.map((r) => r.code),
        processed_at: new Date().toISOString()
      };
    } else {
      throw new Error(`Unknown job kind: ${job.kind}`);
    }

    await client.query(
      `UPDATE job SET status = 'completed', result = $1, leased_until = NULL, updated_at = now() WHERE id = $2`,
      [JSON.stringify(result), job.id]
    );
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function failOrRetryJob(job: ClaimedJob, errorMessage: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_org_id', $1, true)`, [job.organization_id]);
    if (job.attempts >= job.max_attempts) {
      await client.query(
        `UPDATE job SET status = 'failed', error_message = $1, leased_until = NULL, updated_at = now() WHERE id = $2`,
        [errorMessage.slice(0, 500), job.id]
      );
    } else {
      const backoffSec = job.attempts * 15;
      await client.query(
        `UPDATE job SET status = 'queued', error_message = $1, run_after = now() + make_interval(secs => $2), leased_until = NULL, updated_at = now() WHERE id = $3`,
        [errorMessage.slice(0, 500), backoffSec, job.id]
      );
    }
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

async function tick(): Promise<boolean> {
  const res = await pool.query('SELECT * FROM claim_next_job($1, 120)', [WORKER_ID]);
  if (!res.rowCount || res.rowCount === 0) return false;
  const job = res.rows[0] as ClaimedJob;
  console.log(`[worker] leased job ${job.id} (${job.kind}) attempt ${job.attempts}/${job.max_attempts}`);
  try {
    await processJob(job);
    console.log(`[worker] completed job ${job.id}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[worker] job ${job.id} failed:`, msg);
    await failOrRetryJob(job, msg);
  }
  return true;
}

async function main() {
  console.log(`[worker] ${WORKER_ID} started (polling PostgreSQL jobs table with SKIP LOCKED)`);
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  while (!stopping) {
    try {
      const didWork = await tick();
      if (!didWork) {
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    } catch (err) {
      console.error('[worker] poll error:', err instanceof Error ? err.message : err);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  await pool.end();
  console.log(`[worker] ${WORKER_ID} stopped.`);
}

main().catch((err) => {
  console.error('[worker] fatal:', err);
  process.exit(1);
});
