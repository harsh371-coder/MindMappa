import type pg from 'pg';
import {
  DEFAULT_BKT_PARAMS,
  DEFAULT_MASTERY_RULES,
  evaluateMisconception,
  replayMasteryEvents,
  type MisconceptionEvidenceInput,
  type MisconceptionStatus
} from '@ai/domain';
import { getNow } from '../config.js';

/**
 * Records a deduplicated mastery event and recomputes mastery_state deterministically
 * from all stored events for (enrolment_id, competency_id). (AC-M5, T-11)
 */
export async function recordMasteryEventAndRecompute(
  client: pg.PoolClient,
  input: {
    organizationId: string;
    enrolmentId: string;
    competencyId: string;
    sourceEventId: string;
    sourceKind: string;
    isBinary: boolean;
    isCorrect?: boolean;
    occurredAt: string;
    actorId?: string | null;
  }
): Promise<{ inserted: boolean; pKnown: number; status: string; evidenceCount: number; evidenceKinds: number }> {
  // Check dedupe first
  const exists = await client.query(
    `SELECT 1 FROM mastery_event WHERE organization_id = $1 AND source_event_id = $2`,
    [input.organizationId, input.sourceEventId]
  );

  let inserted = false;
  if (!exists.rowCount) {
    // Insert with placeholder p_before/p_after, then deterministically update from full replay
    await client.query(
      `INSERT INTO mastery_event (
         organization_id, source_event_id, enrolment_id, competency_id,
         source_kind, is_binary, is_correct, p_before, p_after, param_version,
         occurred_at, created_by, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,0.3,0.3,$8,$9,$10,$10)
       ON CONFLICT (organization_id, source_event_id) DO NOTHING`,
      [
        input.organizationId,
        input.sourceEventId,
        input.enrolmentId,
        input.competencyId,
        input.sourceKind,
        input.isBinary,
        input.isBinary ? Boolean(input.isCorrect) : null,
        DEFAULT_BKT_PARAMS.version,
        input.occurredAt,
        input.actorId ?? null
      ]
    );
    inserted = true;
  }

  // Deterministic replay across all events for this enrolment + competency
  const evRows = await client.query(
    `SELECT id, source_event_id, source_kind, is_binary, is_correct, occurred_at
     FROM mastery_event
     WHERE enrolment_id = $1 AND competency_id = $2
     ORDER BY occurred_at ASC, source_event_id ASC`,
    [input.enrolmentId, input.competencyId]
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
    getNow()
  );

  // Sync p_before/p_after on events so audit trail matches replay exactly
  for (const step of replayed.steps) {
    await client.query(
      `UPDATE mastery_event SET p_before = $1, p_after = $2
       WHERE organization_id = $3 AND source_event_id = $4`,
      [step.pBefore, step.pAfter, input.organizationId, step.sourceEventId]
    );
  }

  await client.query(
    `INSERT INTO mastery_state (
       organization_id, enrolment_id, competency_id, p_known, evidence_count,
       evidence_kinds, activity_kinds, status, last_evidence_at, created_by, updated_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
     ON CONFLICT (enrolment_id, competency_id) DO UPDATE SET
       p_known = EXCLUDED.p_known,
       evidence_count = EXCLUDED.evidence_count,
       evidence_kinds = EXCLUDED.evidence_kinds,
       activity_kinds = EXCLUDED.activity_kinds,
       status = EXCLUDED.status,
       last_evidence_at = EXCLUDED.last_evidence_at,
       version = mastery_state.version + 1,
       updated_at = now(),
       updated_by = EXCLUDED.updated_by`,
    [
      input.organizationId,
      input.enrolmentId,
      input.competencyId,
      replayed.pKnown,
      replayed.evidenceCount,
      replayed.evidenceKinds,
      JSON.stringify(replayed.activityKinds),
      replayed.status,
      replayed.lastEvidenceAt,
      input.actorId ?? null
    ]
  );

  return {
    inserted,
    pKnown: replayed.pKnown,
    status: replayed.status,
    evidenceCount: replayed.evidenceCount,
    evidenceKinds: replayed.evidenceKinds
  };
}

/**
 * Recomputes misconception status for a learner across all eligible responses
 * (both assessments and practice items) that offered a misconception tag.
 */
export async function recomputeMisconceptionsForEnrolment(
  client: pg.PoolClient,
  organizationId: string,
  enrolmentId: string,
  actorId?: string | null
): Promise<Array<{ code: string; status: MisconceptionStatus; shown: number; chances: number }>> {
  // Gather all eligible choice responses across BOTH assessments and practice items for this learner
  const respRes = await client.query(
    `SELECT 'response:' || r.id::text AS source_id, i.display_id, r.item_id, r.is_correct,
            r.time_spent_s, r.answered_at, r.chosen_misconception_id
     FROM response r
     JOIN attempt a ON a.id = r.attempt_id
     JOIN item i ON i.id = r.item_id
     WHERE a.enrolment_id = $1 AND i.kind = 'choice' AND r.answered_at IS NOT NULL`,
    [enrolmentId]
  );

  const pracRes = await client.query(
    `SELECT 'practice:' || pi.id::text AS source_id, i.display_id, pi.item_id, pi.is_correct,
            pi.time_spent_s, pi.answered_at,
            (SELECT o.misconception_id FROM item_option o
             WHERE o.item_id = pi.item_id
               AND ((pi.answer->>'option_id' IS NOT NULL AND o.id::text = pi.answer->>'option_id')
                    OR (pi.answer->>'option' IS NOT NULL AND o.label = pi.answer->>'option'))
             LIMIT 1) AS chosen_misconception_id
     FROM practice_item pi
     JOIN practice_set ps ON ps.id = pi.practice_set_id
     JOIN item i ON i.id = pi.item_id
     WHERE ps.enrolment_id = $1 AND i.kind = 'choice' AND pi.answered_at IS NOT NULL`,
    [enrolmentId]
  );

  const combinedRows = [...respRes.rows, ...pracRes.rows].sort((a, b) => {
    const dt = new Date(a.answered_at).getTime() - new Date(b.answered_at).getTime();
    if (dt !== 0) return dt;
    return String(a.source_id).localeCompare(String(b.source_id));
  });

  if (combinedRows.length === 0) return [];

  const itemIds = Array.from(new Set(combinedRows.map((r) => r.item_id as string)));
  const optRes = await client.query(
    `SELECT o.item_id, o.misconception_id, m.code
     FROM item_option o
     JOIN misconception m ON m.id = o.misconception_id
     WHERE o.item_id = ANY($1::uuid[]) AND o.misconception_id IS NOT NULL`,
    [itemIds]
  );

  const itemTags = new Map<string, Array<{ misconceptionId: string; code: string }>>();
  for (const row of optRes.rows) {
    const arr = itemTags.get(row.item_id) ?? [];
    if (!arr.some((x) => x.misconceptionId === row.misconception_id)) {
      arr.push({ misconceptionId: row.misconception_id, code: row.code });
    }
    itemTags.set(row.item_id, arr);
  }

  const byMisconception = new Map<string, { code: string; history: MisconceptionEvidenceInput[] }>();
  for (const r of combinedRows) {
    const tags = itemTags.get(r.item_id) ?? [];
    for (const tag of tags) {
      const bucket = byMisconception.get(tag.misconceptionId) ?? { code: tag.code, history: [] };
      bucket.history.push({
        responseId: r.source_id,
        itemDisplayId: r.display_id,
        offeredTag: true,
        choseTag: r.chosen_misconception_id === tag.misconceptionId,
        isCorrect: Boolean(r.is_correct),
        timeSpentS: Number(r.time_spent_s ?? 0),
        answeredAt: new Date(r.answered_at).toISOString()
      });
      byMisconception.set(tag.misconceptionId, bucket);
    }
  }

  const summary: Array<{ code: string; status: MisconceptionStatus; shown: number; chances: number }> = [];
  for (const [misconceptionId, bucket] of byMisconception.entries()) {
    const existingRes = await client.query(
      `SELECT status, decided_at FROM learner_misconception WHERE enrolment_id = $1 AND misconception_id = $2`,
      [enrolmentId, misconceptionId]
    );
    const existingStatus = (existingRes.rows[0]?.status ?? 'none') as MisconceptionStatus;
    const decidedAt = existingRes.rows[0]?.decided_at ? new Date(existingRes.rows[0].decided_at).toISOString() : null;

    const evalRes = evaluateMisconception(bucket.history, existingStatus, decidedAt);
    await client.query(
      `INSERT INTO learner_misconception (
         organization_id, enrolment_id, misconception_id, chances, shown,
         evidence_items, recent_outcomes, status, created_by, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
       ON CONFLICT (enrolment_id, misconception_id) DO UPDATE SET
         chances = EXCLUDED.chances,
         shown = EXCLUDED.shown,
         evidence_items = EXCLUDED.evidence_items,
         recent_outcomes = EXCLUDED.recent_outcomes,
         status = EXCLUDED.status,
         version = learner_misconception.version + 1,
         updated_at = now(),
         updated_by = EXCLUDED.updated_by`,
      [
        organizationId,
        enrolmentId,
        misconceptionId,
        evalRes.chances,
        evalRes.shown,
        JSON.stringify(evalRes.evidenceItems),
        JSON.stringify(bucket.history.slice(-5).map((h) => ({ item: h.itemDisplayId, choseTag: h.choseTag, correct: h.isCorrect }))),
        evalRes.status,
        actorId ?? null
      ]
    );
    summary.push({ code: bucket.code, status: evalRes.status, shown: evalRes.shown, chances: evalRes.chances });
  }

  return summary;
}
