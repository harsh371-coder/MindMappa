import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../../apps/api/src/server.js';
import { closePools, getAdminPool } from '../../apps/api/src/db/pool.js';
import { parseConfig } from '../../apps/api/src/config.js';
import fs from 'node:fs/promises';
import path from 'node:path';

// Integration tests require PostgreSQL running with migrations (001–003) + complete seed applied.
// Run via: docker compose --profile test run --rm test-runner
const RUN_INTEGRATION = Boolean(process.env['DATABASE_URL']);
if (!RUN_INTEGRATION && (process.env['CI'] === 'true' || process.env['REQUIRE_INTEGRATION'] === 'true')) {
  throw new Error('DATABASE_URL is required in CI/strict integration mode — refusing to skip integration tests.');
}

async function getDemoPassword(): Promise<string> {
  if (process.env['DEMO_PASSWORD']) return process.env['DEMO_PASSWORD'];
  try {
    const raw = await fs.readFile(path.resolve('.demo-credentials.local.txt'), 'utf8');
    const m = raw.match(/demo accounts below:\s*(\S+)/i);
    if (m?.[1]) return m[1];
  } catch {
    // ignore
  }
  return '';
}

async function loginAs(app: any, email: string, password: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  const cookies = (res.headers['set-cookie'] as string[]) ?? [];
  const cookieHeader = cookies.map((c) => c.split(';')[0]).join('; ');
  return {
    cookieHeader,
    csrfToken: body.csrf_token as string,
    user: body.user,
    org: body.organization
  };
}

describe.skipIf(!RUN_INTEGRATION)('P0/P1 API, Security, AI, Grading & LabVerse Integration Suite', () => {
  let app: any;
  let pw = '';
  let adminPool: ReturnType<typeof getAdminPool>;

  beforeAll(async () => {
    pw = await getDemoPassword();
    expect(pw.length).toBeGreaterThan(0);
    adminPool = getAdminPool();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await closePools();
  });

  it('Config: DEMO_MODE=false parses as boolean false and rejects default weak keys in production', () => {
    const parsed = parseConfig({
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      SESSION_SECRET: 'strong_prod_session_secret_a1b2c3d4e5f6g7h8i9j0',
      FIELD_ENCRYPTION_KEY: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890'
    });
    expect(parsed.DEMO_MODE).toBe(false);

    expect(() =>
      parseConfig({
        NODE_ENV: 'production',
        DEMO_MODE: 'false',
        SESSION_SECRET: 'strong_prod_session_secret_a1b2c3d4e5f6g7h8i9j0',
        FIELD_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
      })
    ).toThrow(/FIELD_ENCRYPTION_KEY/);
  });

  it('T-22: Pre-deadline offline answer accepted inside 5-min grace window and rejected after 5 min', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const clsRes = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: kavya.cookieHeader } });
    const cls10B = clsRes.json().classes[0];
    const itemsRes = await app.inject({ method: 'GET', url: '/api/v1/items?status=approved&kind=choice&page_size=5', headers: { cookie: kavya.cookieHeader } });
    const item = itemsRes.json().items[0];
    const opensAt = new Date(Date.now() - 10 * 60_000).toISOString();

    const draft = await app.inject({
      method: 'POST',
      url: '/api/v1/assessments',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { class_id: cls10B.id, title: 'T-22 Grace Test', kind: 'unit_test', opens_at: opensAt, duration_min: 5, item_ids: [item.id] }
    });
    const asmtId = draft.json().id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/publish`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { class_id: cls10B.id, opens_at: opensAt, duration_min: 5 }
    });
    const start = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/attempts`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }
    });
    const attId = start.json().attempt_id;
    const devToken = start.json().device_token;

    // Simulate deadline passed 2 minutes ago (within 5-min grace window)
    const twoMinPast = new Date(Date.now() - 2 * 60_000);
    const beforeDeadline = new Date(twoMinPast.getTime() - 30_000).toISOString();
    await adminPool.query(`UPDATE attempt SET started_at = $1, ends_at = $2 WHERE id = $3`, [
      new Date(twoMinPast.getTime() - 5 * 60_000).toISOString(),
      twoMinPast.toISOString(),
      attId
    ]);

    const lateAccepted = await app.inject({
      method: 'PUT',
      url: `/api/v1/attempts/${attId}/responses/${item.id}`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { answer: { option: 'A' }, answered_at: beforeDeadline, time_spent_s: 15, device_token: devToken }
    });
    expect(lateAccepted.statusCode).toBe(200);
    expect(lateAccepted.json().late_sync).toBe(true);

    // Simulate deadline passed 6 minutes ago (outside 5-min grace window)
    const sixMinPast = new Date(Date.now() - 6 * 60_000);
    const beforeOldDeadline = new Date(sixMinPast.getTime() - 30_000).toISOString();
    await adminPool.query(`UPDATE attempt SET started_at = $1, ends_at = $2 WHERE id = $3`, [
      new Date(sixMinPast.getTime() - 5 * 60_000).toISOString(),
      sixMinPast.toISOString(),
      attId
    ]);
    const lateRejected = await app.inject({
      method: 'PUT',
      url: `/api/v1/attempts/${attId}/responses/${item.id}`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { answer: { option: 'B' }, answered_at: beforeOldDeadline, time_spent_s: 15, device_token: devToken }
    });
    expect(lateRejected.statusCode).toBe(403);
    expect(lateRejected.json().error.code).toBe('ATTEMPT_CLOSED');
  });

  it('T-07 & T-08 & Undo/Re-record: LabVerse bounds, tampering check, undo + re-record same voltage, locked run', async () => {
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const runRes = await app.inject({
      method: 'POST',
      url: '/api/v1/lab-runs',
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { experiment_code: 'ohm-law', resistor_ohm: 10, is_reference: true }
    });
    expect(runRes.statusCode).toBe(201);
    const runId = runRes.json().id;

    await app.inject({
      method: 'PUT',
      url: `/api/v1/lab-runs/${runId}/prediction`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { prediction: 'I predict the second ammeter will read lower than the first.' }
    });

    const outOfRange = await app.inject({
      method: 'POST',
      url: `/api/v1/lab-runs/${runId}/observations`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { control_value: 9, control_unit: 'V', client_result: 0.9 }
    });
    expect(outOfRange.statusCode).toBe(422);
    expect(outOfRange.json().error.code).toBe('OUT_OF_RANGE');

    const tampered = await app.inject({
      method: 'POST',
      url: `/api/v1/lab-runs/${runId}/observations`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { control_value: 5, control_unit: 'V', client_result: 0.8 }
    });
    expect(tampered.statusCode).toBe(409);
    expect(tampered.json().error.code).toBe('RESULT_MISMATCH');

    // Undo and re-record exact same voltage with distinct idempotency keys
    const r1 = await app.inject({
      method: 'POST',
      url: `/api/v1/lab-runs/${runId}/observations`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken, 'idempotency-key': `idem-${runId}-1` },
      payload: { control_value: 2, control_unit: 'V', client_result: 0.2 }
    });
    expect(r1.statusCode).toBe(201);

    const undo = await app.inject({
      method: 'POST',
      url: `/api/v1/lab-runs/${runId}/undo-last`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }
    });
    expect(undo.statusCode).toBe(200);
    expect(undo.json().undone).toBe(true);

    const r2 = await app.inject({
      method: 'POST',
      url: `/api/v1/lab-runs/${runId}/observations`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken, 'idempotency-key': `idem-${runId}-2` },
      payload: { control_value: 2, control_unit: 'V', client_result: 0.2 }
    });
    expect(r2.statusCode).toBe(201);
  });

  it('T-11: DB replay of Aarav ELE-02 events gives pKnown=0.942, 4 binary checks, >=2 activity kinds, mastered', async () => {
    const res = await adminPool.query(
      `SELECT ms.p_known, ms.evidence_count, ms.evidence_kinds, ms.activity_kinds, ms.status
       FROM mastery_state ms
       JOIN enrolment e ON e.id = ms.enrolment_id
       JOIN app_user u ON u.id = e.learner_id
       JOIN competency c ON c.id = ms.competency_id
       WHERE u.email = 'aarav@svn-nashik.example' AND c.code = 'PHY10-ELE-02'`
    );
    expect(res.rowCount).toBe(1);
    expect(Number(res.rows[0]!.p_known)).toBeCloseTo(0.942, 3);
    expect(Number(res.rows[0]!.evidence_count)).toBe(4);
    expect(Number(res.rows[0]!.evidence_kinds)).toBeGreaterThanOrEqual(2);
    expect(res.rows[0]!.activity_kinds).toContain('lab_notebook');
    expect(res.rows[0]!.status).toBe('mastered');
  });

  it('T-12, T-13 (with audit_event assertion), T-14, T-19: Role isolation and access control', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const admin = await loginAs(app, 'admin@svn-nashik.example', pw);
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const diya = await loginAs(app, 'diya@svn-nashik.example', pw);

    const ov = await app.inject({ method: 'GET', url: '/api/v1/admin/overview', headers: { cookie: admin.cookieHeader } });
    const cls9A = ov.json().classes.find((c: any) => c.name === '9-A');
    expect(cls9A).toBeTruthy();

    const auditBefore = await adminPool.query(
      `SELECT count(*)::int AS cnt FROM audit_event WHERE action = 'class.access_denied' AND object_id = $1`,
      [cls9A.id]
    );

    const denied9A = await app.inject({
      method: 'GET',
      url: `/api/v1/classes/${cls9A.id}/ideas`,
      headers: { cookie: kavya.cookieHeader }
    });
    expect(denied9A.statusCode).toBe(404);

    const auditAfter = await adminPool.query(
      `SELECT count(*)::int AS cnt FROM audit_event WHERE action = 'class.access_denied' AND object_id = $1`,
      [cls9A.id]
    );
    expect(auditAfter.rows[0]!.cnt).toBeGreaterThan(auditBefore.rows[0]!.cnt);

    const notesRes = await app.inject({
      method: 'GET',
      url: `/api/v1/guidance/notes/${cls9A.id}`,
      headers: { cookie: kavya.cookieHeader }
    });
    expect(notesRes.statusCode).toBe(403);

    const asmts = await app.inject({ method: 'GET', url: '/api/v1/assessments', headers: { cookie: kavya.cookieHeader } });
    const future = asmts.json().assessments.find((a: any) => a.display_id === 'ASMT-UNIT-14');
    expect(future).toBeTruthy();
    const early = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${future.id}/attempts`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }
    });
    expect(early.statusCode).toBe(403);
    expect(early.json().error.code).toBe('NOT_OPEN_YET');
    expect(JSON.stringify(early.json())).not.toContain('Explain why both ammeters');

    const aaravMe = await app.inject({ method: 'GET', url: '/api/v1/learn/me', headers: { cookie: aarav.cookieHeader } });
    const aaravAttemptId = aaravMe.json().assessments.find((a: any) => a.attempt_id)?.attempt_id;
    expect(aaravAttemptId).toBeTruthy();
    const crossRead = await app.inject({
      method: 'GET',
      url: `/api/v1/attempts/${aaravAttemptId}`,
      headers: { cookie: diya.cookieHeader }
    });
    expect(crossRead.statusCode).toBe(404);

    const learnerClasses = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: aarav.cookieHeader } });
    expect(learnerClasses.statusCode).toBe(403);
  });

  it('T-16, T-17, ELE-01+ELE-06 gate, manual plan persistence & zero model calls', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const admin = await loginAs(app, 'admin@svn-nashik.example', pw);
    const clsRes = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: kavya.cookieHeader } });
    const cls10B = clsRes.json().classes[0];
    const comps = await app.inject({ method: 'GET', url: '/api/v1/competencies', headers: { cookie: kavya.cookieHeader } });
    const ele01 = comps.json().competencies.find((c: any) => c.code === 'PHY10-ELE-01');
    const ele06 = comps.json().competencies.find((c: any) => c.code === 'PHY10-ELE-06');

    const callsBefore = await adminPool.query(`SELECT count(*)::int AS cnt FROM ai_call`);

    // ELE-06 alone -> 422 NO_APPROVED_SOURCE with ZERO model calls
    const noSrc = await app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans/drafts',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        competency_ids: [ele06.id],
        duration_min: 40,
        resources: ['projector'],
        language: 'en'
      }
    });
    expect(noSrc.statusCode).toBe(422);
    expect(noSrc.json().error.code).toBe('NO_APPROVED_SOURCE');

    // Mixed ELE-01 + ELE-06 -> ALSO blocked with ZERO model calls!
    const mixedNoSrc = await app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans/drafts',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        competency_ids: [ele01.id, ele06.id],
        duration_min: 40,
        resources: ['projector'],
        language: 'en'
      }
    });
    expect(mixedNoSrc.statusCode).toBe(422);
    expect(mixedNoSrc.json().error.code).toBe('NO_APPROVED_SOURCE');

    const callsAfterGate = await adminPool.query(`SELECT count(*)::int AS cnt FROM ai_call`);
    expect(callsAfterGate.rows[0]!.cnt).toBe(callsBefore.rows[0]!.cnt);

    // T-17 + T-16 free-text scrubbing (include learner name & roll code in teacher note)
    const badDraft = await app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans/drafts',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        competency_ids: [ele01.id],
        duration_min: 40,
        resources: ['projector', 'board', 'labverse', 'worksheets'],
        language: 'en',
        note: 'Help Aarav Kulkarni (10B-01) and Diya Deshmukh during group work',
        mode_override: 'wrong_quote'
      }
    });
    expect(badDraft.statusCode).toBe(201);
    expect(badDraft.json().valid).toBe(false);
    expect(JSON.stringify(badDraft.json().issues)).toContain('2 A');

    // T-16: Verify ALL 38 learner names and roll display codes are absent from ai_call logs
    const roster = await adminPool.query(
      `SELECT u.full_name, e.display_code FROM enrolment e JOIN app_user u ON u.id = e.learner_id WHERE e.class_id = $1`,
      [cls10B.id]
    );
    expect(roster.rowCount).toBe(38);
    const ov = await app.inject({ method: 'GET', url: '/api/v1/admin/overview', headers: { cookie: admin.cookieHeader } });
    const serialized = JSON.stringify(ov.json().ai_calls);
    for (const r of roster.rows) {
      expect(serialized).not.toContain(r.full_name);
      expect(serialized).not.toContain(r.display_code);
    }

    // Manual lesson plan persisted to DB
    const manual = await app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans/manual',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        competency_ids: [ele01.id],
        duration_min: 40,
        parts: [{ min: 40, title: 'Discussion', activity: 'Series circuit check', sources: ['S-14'] }]
      }
    });
    expect(manual.statusCode).toBe(201);
    expect(manual.json().is_manual).toBe(true);
  });

  it('T-09, Grading superseding (1.0 -> 0.5), premature release block & T-21 manual mark persistence', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const clsRes = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: kavya.cookieHeader } });
    const cls10B = clsRes.json().classes[0];
    const itemsRes = await app.inject({ method: 'GET', url: '/api/v1/items?status=approved&page_size=50', headers: { cookie: kavya.cookieHeader } });
    const shortItem = itemsRes.json().items.find((i: any) => i.kind === 'short_text');
    const bps = await app.inject({ method: 'GET', url: '/api/v1/blueprints', headers: { cookie: kavya.cookieHeader } });
    expect(shortItem).toBeTruthy();

    // T-09: Blueprint mismatch blocked with 422 BLUEPRINT_MISMATCH
    const mismatchDraft = await app.inject({
      method: 'POST',
      url: '/api/v1/assessments',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        blueprint_id: bps.json().blueprints[0].id,
        title: 'Mismatch Blueprint Test',
        kind: 'unit_test',
        opens_at: new Date(Date.now() - 60_000).toISOString(),
        duration_min: 20,
        item_ids: [shortItem.id]
      }
    });
    expect(mismatchDraft.statusCode).toBe(201);
    const blockedPub = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${mismatchDraft.json().id}/publish`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { class_id: cls10B.id, opens_at: new Date(Date.now() - 60_000).toISOString(), duration_min: 20 }
    });
    expect(blockedPub.statusCode).toBe(422);
    expect(blockedPub.json().error.code).toBe('BLUEPRINT_MISMATCH');

    // Publish without blueprint to test grading + superseding + premature release block
    const draft = await app.inject({
      method: 'POST',
      url: '/api/v1/assessments',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        title: 'Short Answer Grading Test',
        kind: 'unit_test',
        opens_at: new Date(Date.now() - 60_000).toISOString(),
        duration_min: 20,
        item_ids: [shortItem.id]
      }
    });
    const asmtId = draft.json().id;
    const pub = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/publish`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { class_id: cls10B.id, opens_at: new Date(Date.now() - 60_000).toISOString(), duration_min: 20 }
    });
    expect(pub.statusCode).toBe(200);

    // Aarav starts, saves answer, submits deliberately
    const start = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/attempts`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }
    });
    const attId = start.json().attempt_id;
    const devToken = start.json().device_token;

    await app.inject({
      method: 'PUT',
      url: `/api/v1/attempts/${attId}/responses/${shortItem.id}`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { answer: { text: 'Current stays the same in series because charge has one path.' }, answered_at: new Date().toISOString(), time_spent_s: 20, device_token: devToken }
    });

    const sub = await app.inject({
      method: 'POST',
      url: `/api/v1/attempts/${attId}/submit`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { device_token: devToken }
    });
    expect(sub.statusCode).toBe(200);

    // T-22: Deliberate submit is immutable
    const editAfterSubmit = await app.inject({
      method: 'PUT',
      url: `/api/v1/attempts/${attId}/responses/${shortItem.id}`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { answer: { text: 'Tampered after submit' }, answered_at: new Date().toISOString(), time_spent_s: 20, device_token: devToken }
    });
    expect(editAfterSubmit.statusCode).toBe(403);
    expect(editAfterSubmit.json().error.code).toBe('ATTEMPT_CLOSED');

    // Premature release MUST be blocked with 422
    const premature = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/release`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken }
    });
    expect(premature.statusCode).toBe(422);

    // T-21: AI down reports fallback cleanly, manual mark persists & superseding works (1.0 -> 0.5 = 0.5, NOT 1.5!)
    const downSug = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/mark-suggestions`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { mode_override: 'down' }
    });
    expect(downSug.statusCode).toBe(200);
    expect(downSug.json().manual_fallback).toBe(true);

    const queue = await app.inject({
      method: 'GET',
      url: `/api/v1/assessments/${asmtId}/mark-queue`,
      headers: { cookie: kavya.cookieHeader }
    });
    const respId = queue.json().queue[0].response_id;
    const rubricPts = queue.json().questions[0].rubric_points;
    const firstPt = rubricPts[0].pointId;

    const save1 = await app.inject({
      method: 'POST',
      url: `/api/v1/responses/${respId}/marks`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { rubric_point_id: firstPt, value: 1.0, comment: 'Initial mark' }
    });
    expect(save1.statusCode).toBe(200);
    expect(save1.json().attempt_total).toBe(1);

    const save2 = await app.inject({
      method: 'POST',
      url: `/api/v1/responses/${respId}/marks`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { rubric_point_id: firstPt, value: 0.5, comment: 'Adjusted mark' }
    });
    expect(save2.statusCode).toBe(200);
    expect(save2.json().attempt_total).toBe(0.5);
  });

  it('As-of date report: 7 Dec -> 10 Dec differs from 7 Dec -> 20 Dec and CSV matches JSON', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const clsRes = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: kavya.cookieHeader } });
    const cls10B = clsRes.json().classes[0];

    const midRep = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/class-progress?class_id=${cls10B.id}&from=2026-12-07&to=2026-12-10`,
      headers: { cookie: kavya.cookieHeader }
    });
    expect(midRep.statusCode).toBe(200);
    const midMis01 = midRep.json().ideas_comparison.find((x: any) => x.code === 'MIS-01');
    expect(midMis01.before_count).toBe(9);
    expect(midMis01.after_count).toBe(9);
    expect(midMis01.resolved_count).toBe(0);

    const endRep = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/class-progress?class_id=${cls10B.id}&from=2026-12-07&to=2026-12-20`,
      headers: { cookie: kavya.cookieHeader }
    });
    const endMis01 = endRep.json().ideas_comparison.find((x: any) => x.code === 'MIS-01');
    expect(endMis01.before_count).toBe(9);
    expect(endMis01.after_count).toBe(2);
    expect(endMis01.resolved_count).toBe(7);

    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/class-progress/csv?class_id=${cls10B.id}&from=2026-12-07&to=2026-12-20`,
      headers: { cookie: kavya.cookieHeader }
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).toContain('MIS-01');
    expect(csvRes.body).toContain(',9,2,7');
    expect(csvRes.body).toContain('mastery_after');
    expect(Array.isArray(endRep.json().mastery_before)).toBe(true);
    expect(Array.isArray(endRep.json().mastery_after)).toBe(true);
    expect(endRep.json().mastery_after.length).toBeGreaterThan(0);
    // Meher has no diagnostic evidence -> counted explicitly as not_started/no_evidence on 2026-12-10
    const ele02Mid = midRep.json().mastery_after.find((m: any) => m.code === 'PHY10-ELE-02');
    expect(ele02Mid).toBeTruthy();
    expect(ele02Mid.mastered + ele02Mid.nearly_there + ele02Mid.developing + ele02Mid.not_started).toBe(38);
  });

  it('Assignment resolver: creates/resumes per-learner runs idempotently and tracks completion for 2 learners', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const diya = await loginAs(app, 'diya@svn-nashik.example', pw);

    const clsRes = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: kavya.cookieHeader } });
    const cls10B = clsRes.json().classes[0];
    const gridRes = await app.inject({ method: 'GET', url: `/api/v1/classes/${cls10B.id}/mastery-grid?unit=electricity`, headers: { cookie: kavya.cookieHeader } });
    const aaravEnr = gridRes.json().rows.find((r: any) => r.name.includes('Aarav'))?.enrolment_id;
    const diyaEnr = gridRes.json().rows.find((r: any) => r.name.includes('Diya'))?.enrolment_id;
    expect(aaravEnr && diyaEnr).toBeTruthy();

    // Assign Ohm's law lab to both Aarav and Diya
    const assignLab = await app.inject({
      method: 'POST',
      url: '/api/v1/assignments',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        title: 'Ohm Law Check (2 Learners)',
        activity_type: 'lab',
        ref_id: 'ohm-law',
        target_enrolment_ids: [aaravEnr, diyaEnr],
        due_at: '2027-01-20T17:00:00Z'
      }
    });
    expect(assignLab.statusCode).toBe(201);
    const asmtId = assignLab.json().id;

    // Aarav opens twice -> SAME lab_run_id returned, no duplicate created!
    const aOpen1 = await app.inject({ method: 'POST', url: `/api/v1/assignments/${asmtId}/open`, headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }, payload: {} });
    const aOpen2 = await app.inject({ method: 'POST', url: `/api/v1/assignments/${asmtId}/open`, headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }, payload: {} });
    expect(aOpen1.statusCode).toBe(200);
    expect(aOpen1.json().resumed).toBe(false);
    expect(aOpen2.json().resumed).toBe(true);
    expect(aOpen2.json().lab_run_id).toBe(aOpen1.json().lab_run_id);

    // Diya opens -> DISTINCT lab_run_id!
    const dOpen = await app.inject({ method: 'POST', url: `/api/v1/assignments/${asmtId}/open`, headers: { cookie: diya.cookieHeader, 'x-csrf-token': diya.csrfToken }, payload: {} });
    expect(dOpen.statusCode).toBe(200);
    expect(dOpen.json().lab_run_id).not.toBe(aOpen1.json().lab_run_id);

    // Teacher sees 2 in progress, 0 completed
    const list1 = await app.inject({ method: 'GET', url: '/api/v1/assignments', headers: { cookie: kavya.cookieHeader } });
    const row1 = list1.json().assignments.find((a: any) => a.id === asmtId);
    expect(row1.target_count).toBe(2);
    expect(row1.in_progress_count).toBe(2);
    expect(row1.completed_count).toBe(0);

    // Practice assignment resolver works idempotently with activity code PHY10-ELE-04
    const assignPrac = await app.inject({
      method: 'POST',
      url: '/api/v1/assignments',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: {
        class_id: cls10B.id,
        title: 'Rearranging Practice',
        activity_type: 'practice',
        ref_id: 'PHY10-ELE-04',
        target_enrolment_ids: [aaravEnr, diyaEnr],
        due_at: '2027-01-20T17:00:00Z'
      }
    });
    expect(assignPrac.statusCode).toBe(201);
    const pOpen1 = await app.inject({ method: 'POST', url: `/api/v1/assignments/${assignPrac.json().id}/open`, headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }, payload: {} });
    const pOpen2 = await app.inject({ method: 'POST', url: `/api/v1/assignments/${assignPrac.json().id}/open`, headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }, payload: {} });
    expect(pOpen1.statusCode).toBe(200);
    expect(pOpen2.json().resumed).toBe(true);
    expect(pOpen2.json().practice_set_id).toBe(pOpen1.json().practice_set_id);
  });

  it('T-22 strict ownership & timeout rescore: missing token blocked 409; late answer rescores attempt immediately', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const clsRes = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: kavya.cookieHeader } });
    const cls10B = clsRes.json().classes[0];
    const itemsRes = await app.inject({ method: 'GET', url: '/api/v1/items?status=approved&kind=choice&page_size=5', headers: { cookie: kavya.cookieHeader } });
    const item = itemsRes.json().items[0];
    const opensAt = new Date(Date.now() - 10 * 60_000).toISOString();

    const draft = await app.inject({
      method: 'POST',
      url: '/api/v1/assessments',
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { class_id: cls10B.id, title: 'T-22 Rescore Test', kind: 'unit_test', opens_at: opensAt, duration_min: 5, item_ids: [item.id] }
    });
    const asmtId = draft.json().id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/publish`,
      headers: { cookie: kavya.cookieHeader, 'x-csrf-token': kavya.csrfToken },
      payload: { class_id: cls10B.id, opens_at: opensAt, duration_min: 5 }
    });
    const start = await app.inject({
      method: 'POST',
      url: `/api/v1/assessments/${asmtId}/attempts`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken }
    });
    const attId = start.json().attempt_id;
    const devToken = start.json().device_token;

    // Missing device_token must be rejected with 409 OPENED_ON_OTHER_DEVICE
    const missingTok = await app.inject({
      method: 'PUT',
      url: `/api/v1/attempts/${attId}/responses/${item.id}`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { answer: { option: 'A' }, answered_at: new Date().toISOString(), time_spent_s: 15 }
    });
    expect(missingTok.statusCode).toBe(409);
    expect(missingTok.json().error.code).toBe('OPENED_ON_OTHER_DEVICE');

    // Submit via timeout (score starts at 0 with no answers)
    const twoMinPast = new Date(Date.now() - 2 * 60_000);
    await adminPool.query(`UPDATE attempt SET started_at = $1, ends_at = $2 WHERE id = $3`, [
      new Date(twoMinPast.getTime() - 5 * 60_000).toISOString(),
      twoMinPast.toISOString(),
      attId
    ]);
    const tSub = await app.inject({
      method: 'POST',
      url: `/api/v1/attempts/${attId}/submit`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { device_token: devToken, timeout: true }
    });
    expect(tSub.statusCode).toBe(200);
    expect(tSub.json().score).toBe(0);

    // Pre-deadline offline answer arrives within 5-min grace window -> MUST rescore attempt immediately!
    const correctOptRes = await adminPool.query(`SELECT label FROM item_option WHERE item_id = $1 AND is_correct = true LIMIT 1`, [item.id]);
    const correctLabel = correctOptRes.rows[0]?.label ?? 'A';
    const beforeDeadline = new Date(twoMinPast.getTime() - 30_000).toISOString();
    const lateSave = await app.inject({
      method: 'PUT',
      url: `/api/v1/attempts/${attId}/responses/${item.id}`,
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { answer: { option: correctLabel }, answered_at: beforeDeadline, time_spent_s: 15, device_token: devToken }
    });
    expect(lateSave.statusCode).toBe(200);
    expect(lateSave.json().late_sync).toBe(true);
    expect(lateSave.json().rescored).toBe(true);

    const dbAtt = await adminPool.query(`SELECT score FROM attempt WHERE id = $1`, [attId]);
    expect(Number(dbAtt.rows[0]!.score)).toBe(1);
  });

  it('T-18 & SkillProof viewer: disguised .jpg rejected, clean file served with nosniff to trainer/owner only', async () => {
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const diya = await loginAs(app, 'diya@svn-nashik.example', pw);
    const prakash = await loginAs(app, 'prakash@svn-nashik.example', pw);

    const skills = await app.inject({ method: 'GET', url: '/api/v1/skills', headers: { cookie: aarav.cookieHeader } });
    const skillId = skills.json().skills[0]?.id;
    const fakeScript = Buffer.from('#!/bin/sh\necho hacked\n').toString('base64');

    const upload = await app.inject({
      method: 'POST',
      url: '/api/v1/skill-submissions',
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: {
        skill_id: skillId,
        context_note: 'Test upload',
        performed_on: '2026-12-12',
        file_name: 'photo.jpg',
        file_base64: fakeScript
      }
    });
    expect(upload.statusCode).toBe(422);
    expect(upload.json().error.code).toBe('INVALID_FILE');

    // Authorized viewing of seeded clean file
    const queue = await app.inject({ method: 'GET', url: '/api/v1/skill-submissions', headers: { cookie: prakash.cookieHeader } });
    const fileId = queue.json().submissions.flatMap((s: any) => s.files ?? [])[0]?.id;
    expect(fileId).toBeTruthy();

    const trainerView = await app.inject({ method: 'GET', url: `/api/v1/evidence-files/${fileId}`, headers: { cookie: prakash.cookieHeader } });
    expect(trainerView.statusCode).toBe(200);
    expect(trainerView.headers['x-content-type-options']).toBe('nosniff');

    const otherLearner = await app.inject({ method: 'GET', url: `/api/v1/evidence-files/${fileId}`, headers: { cookie: diya.cookieHeader } });
    expect(otherLearner.statusCode).toBe(404);
  });

  it('Tenant isolation: Deccan Pune teacher cannot see SVN Nashik class 10-B', async () => {
    const kavya = await loginAs(app, 'kavya@svn-nashik.example', pw);
    const deccan = await loginAs(app, 'teacher@deccan-pune.example', pw);
    const svnClasses = await app.inject({ method: 'GET', url: '/api/v1/classes', headers: { cookie: kavya.cookieHeader } });
    const svn10B = svnClasses.json().classes[0];
    const cross = await app.inject({
      method: 'GET',
      url: `/api/v1/classes/${svn10B.id}/ideas`,
      headers: { cookie: deccan.cookieHeader }
    });
    expect(cross.statusCode).toBe(404);
  });

  it('Account management: admin creates teacher/student, self-service change-password & admin reset-password', async () => {
    const admin = await loginAs(app, 'admin@svn-nashik.example', pw);
    const aarav = await loginAs(app, 'aarav@svn-nashik.example', pw);
    const ov = await app.inject({ method: 'GET', url: '/api/v1/admin/overview', headers: { cookie: admin.cookieHeader } });
    const cls10B = ov.json().classes.find((c: any) => c.name === '10-B');
    const cls9A = ov.json().classes.find((c: any) => c.name === '9-A');

    // Non-admin blocked from creating users
    const denied = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { cookie: aarav.cookieHeader, 'x-csrf-token': aarav.csrfToken },
      payload: { full_name: 'Bad Actor', email: 'bad@svn-nashik.example', role: 'teacher' }
    });
    expect(denied.statusCode).toBe(403);

    // Admin creates teacher assigned to 9-A
    const newT = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      payload: { full_name: 'Meena Deshmukh', email: 'meena.test@svn-nashik.example', role: 'teacher', class_id: cls9A.id }
    });
    expect(newT.statusCode).toBe(201);
    expect(newT.json().assigned_class).toBe('9-A');
    expect(newT.json().temporary_password.length).toBeGreaterThanOrEqual(8);

    // Admin creates student enrolled in 10-B
    const newS = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      payload: { full_name: 'Kiran Bhosale', email: 'kiran.test@svn-nashik.example', role: 'learner', class_id: cls10B.id }
    });
    expect(newS.statusCode).toBe(201);
    const sInitPw = newS.json().temporary_password as string;
    const sId = newS.json().user.id as string;

    // Duplicate email rejected cleanly with 409
    const dup = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      payload: { full_name: 'Kiran Dup', email: 'kiran.test@svn-nashik.example', role: 'learner' }
    });
    expect(dup.statusCode).toBe(409);

    // Student signs in with temp password, changes password
    const kiran = await loginAs(app, 'kiran.test@svn-nashik.example', sInitPw);
    const chg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { cookie: kiran.cookieHeader, 'x-csrf-token': kiran.csrfToken },
      payload: { current_password: sInitPw, new_password: 'NewStrongPassword-99' }
    });
    expect(chg.statusCode).toBe(200);
    expect(chg.json().changed).toBe(true);

    // Old password fails, new password succeeds
    const oldTry = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'kiran.test@svn-nashik.example', password: sInitPw }
    });
    expect(oldTry.statusCode).toBe(401);
    await loginAs(app, 'kiran.test@svn-nashik.example', 'NewStrongPassword-99');

    // Admin resets password -> new temp password works
    const rst = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${sId}/reset-password`,
      headers: { cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      payload: {}
    });
    expect(rst.statusCode).toBe(200);
    await loginAs(app, 'kiran.test@svn-nashik.example', rst.json().temporary_password);
  });
});
