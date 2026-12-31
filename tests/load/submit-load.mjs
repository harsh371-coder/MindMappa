// Official T-24 Load Test: 400 INDEPENDENT fictional learner accounts submitting ONE common
// examination simultaneously in <= 60s inside an ISOLATED disposable test environment.
// NEVER run against production or an active school database!
//
// The previous 20-learner benchmark is preserved in tests/load/submit-load-20-learners.mjs.
//
// Required env (test-only disposable container):
//   ALLOW_LOAD_TEST_SEED=true
//   APP_ORIGIN=http://127.0.0.1:3001
//   DATABASE_ADMIN_URL=postgres://postgres:test_only_postgres_pw@postgres-test:5432/academic_intelligence_test
//   DEMO_PASSWORD=TestPassword-Local-Only

import pg from 'pg';
import { hash as argon2Hash } from '@node-rs/argon2';

const BASE = process.env.APP_ORIGIN || 'http://127.0.0.1:3001';
const ADMIN_DB = process.env.DATABASE_ADMIN_URL || '';
const DEMO_PW = process.env.DEMO_PASSWORD || '';
const TOTAL_LEARNERS = Number(process.env.LOAD_TOTAL || 400);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY || 25);
const MAX_P95_MS = 500;
const MAX_ELAPSED_MS = 60_000;

if (process.env.ALLOW_LOAD_TEST_SEED !== 'true') {
  console.error('REFUSING: Set ALLOW_LOAD_TEST_SEED=true to confirm this is a disposable isolated test database.');
  process.exit(1);
}
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(BASE)) {
  console.error(`REFUSING: APP_ORIGIN (${BASE}) must be localhost or 127.0.0.1.`);
  process.exit(1);
}
if (!ADMIN_DB || !DEMO_PW) {
  console.error('ERROR: DATABASE_ADMIN_URL and DEMO_PASSWORD are required.');
  process.exit(1);
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  if (!res.ok) throw new Error(`Login failed for ${email}: HTTP ${res.status}`);
  const body = await res.json();
  const cookie = res.headers.getSetCookie?.().map((c) => c.split(';')[0]).join('; ') || '';
  return { email, cookie, csrf: body.csrf_token };
}

async function main() {
  const ready = await fetch(`${BASE}/health/ready`);
  if (!ready.ok) throw new Error(`Target /health/ready returned HTTP ${ready.status}`);

  const pool = new pg.Pool({ connectionString: ADMIN_DB, max: 5 });
  const client = await pool.connect();

  let orgId;
  let loadClassId;
  const learnerEmails = [];
  try {
    await client.query('BEGIN');
    const orgRes = await client.query(`SELECT id FROM organization WHERE slug = 'svn-nashik' LIMIT 1`);
    orgId = orgRes.rows[0]?.id;
    const teacherRes = await client.query(`SELECT id FROM app_user WHERE email = 'kavya@svn-nashik.example' LIMIT 1`);
    const teacherId = teacherRes.rows[0]?.id;
    if (!orgId || !teacherId) throw new Error('Run complete seed before T-24 load test.');

    const clsRes = await client.query(
      `INSERT INTO class_group (organization_id, display_id, name, grade, section, created_by, updated_by)
       VALUES ($1, 'CLS-T24-LOAD', 'T24-Load-400', '10', 'L', $2, $2)
       ON CONFLICT (organization_id, display_id) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [orgId, teacherId]
    );
    loadClassId = clsRes.rows[0].id;
    await client.query(
      `INSERT INTO teacher_assignment (organization_id, class_id, teacher_id, subject, created_by, updated_by)
       VALUES ($1, $2, $3, 'Physics', $3, $3) ON CONFLICT DO NOTHING`,
      [orgId, loadClassId, teacherId]
    );

    // Hash password once for speed across 400 fictional disposable test learners (Argon2id via @node-rs/argon2)
    const pwHash = await argon2Hash(DEMO_PW, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    for (let i = 1; i <= TOTAL_LEARNERS; i++) {
      const email = `load.learner.${String(i).padStart(3, '0')}@svn-nashik.example`;
      learnerEmails.push(email);
      const uRes = await client.query(
        `INSERT INTO app_user (organization_id, email, full_name, password_hash, roles, status, is_demo)
         VALUES ($1,$2,$3,$4,ARRAY['learner']::text[],'active',true)
         ON CONFLICT (organization_id, email) DO UPDATE SET password_hash = EXCLUDED.password_hash
         RETURNING id`,
        [orgId, email, `Load Learner ${i}`, pwHash]
      );
      await client.query(
        `INSERT INTO enrolment (organization_id, class_id, learner_id, roll_number, display_code, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$6)
         ON CONFLICT (class_id, roll_number) DO UPDATE SET learner_id = EXCLUDED.learner_id`,
        [orgId, loadClassId, uRes.rows[0].id, i, `T24-${String(i).padStart(3, '0')}`, teacherId]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Teacher creates and publishes ONE common open examination for all 400 learners
  const teacher = await login('kavya@svn-nashik.example', DEMO_PW);
  const itemsRes = await fetch(`${BASE}/api/v1/items?status=approved&kind=choice&page_size=5`, {
    headers: { cookie: teacher.cookie }
  });
  const item = (await itemsRes.json()).items[0];
  if (!item) throw new Error('Missing approved choice item');

  const opensAt = new Date(Date.now() - 60_000).toISOString();
  const dRes = await fetch(`${BASE}/api/v1/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: teacher.cookie, 'x-csrf-token': teacher.csrf },
    body: JSON.stringify({
      class_id: loadClassId,
      title: `Official T-24 Common Exam (${TOTAL_LEARNERS} learners)`,
      kind: 'unit_test',
      opens_at: opensAt,
      duration_min: 15,
      item_ids: [item.id]
    })
  });
  if (!dRes.ok) throw new Error(`Create common exam failed: HTTP ${dRes.status}`);
  const exam = await dRes.json();

  const pRes = await fetch(`${BASE}/api/v1/assessments/${exam.id}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: teacher.cookie, 'x-csrf-token': teacher.csrf },
    body: JSON.stringify({ class_id: loadClassId, opens_at: opensAt, duration_min: 15 })
  });
  if (!pRes.ok) throw new Error(`Publish common exam failed: HTTP ${pRes.status}`);

  // Each of the 400 independent learners logs in, starts their own attempt & saves an answer
  const prepStart = Date.now();
  const readyAttempts = [];
  for (let i = 0; i < learnerEmails.length; i += CONCURRENCY) {
    const slice = learnerEmails.slice(i, i + CONCURRENCY);
    const batch = await Promise.all(
      slice.map(async (email) => {
        const learner = await login(email, DEMO_PW);
        const sRes = await fetch(`${BASE}/api/v1/assessments/${exam.id}/attempts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: learner.cookie, 'x-csrf-token': learner.csrf },
          body: '{}'
        });
        if (!sRes.ok) throw new Error(`Start attempt failed for ${email}: HTTP ${sRes.status}`);
        const started = await sRes.json();
        const rRes = await fetch(`${BASE}/api/v1/attempts/${started.attempt_id}/responses/${item.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', cookie: learner.cookie, 'x-csrf-token': learner.csrf },
          body: JSON.stringify({
            answer: { option: 'A' },
            answered_at: new Date().toISOString(),
            time_spent_s: 15,
            device_token: started.device_token
          })
        });
        if (!rRes.ok) throw new Error(`Save answer failed for ${email}: HTTP ${rRes.status}`);
        return { learner, attemptId: started.attempt_id, deviceToken: started.device_token };
      })
    );
    readyAttempts.push(...batch);
  }
  const prepMs = Date.now() - prepStart;

  // Execute the timed submit wave across all 400 independent learners!
  const latencies = [];
  const receiptIds = new Set();
  let failures = 0;
  let dupes = 0;
  let cursor = 0;
  const waveStart = Date.now();

  async function worker() {
    while (cursor < readyAttempts.length) {
      const idx = cursor++;
      if (idx >= readyAttempts.length) break;
      const target = readyAttempts[idx];
      const t0 = performance.now();
      try {
        const res = await fetch(`${BASE}/api/v1/attempts/${target.attemptId}/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: target.learner.cookie, 'x-csrf-token': target.learner.csrf },
          body: JSON.stringify({ device_token: target.deviceToken })
        });
        if (!res.ok) {
          failures++;
        } else {
          const body = await res.json();
          if (receiptIds.has(body.attempt_id)) dupes++;
          receiptIds.add(body.attempt_id);
        }
      } catch {
        failures++;
      } finally {
        latencies.push(performance.now() - t0);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const elapsedMs = Date.now() - waveStart;

  // Verify exact PostgreSQL persistence counts
  const dbCheck = await pool.query(
    `SELECT count(*)::int AS attempts,
            count(*) FILTER (WHERE status IN ('submitted', 'marked', 'released'))::int AS submitted,
            (SELECT count(*)::int FROM response r JOIN attempt a2 ON a2.id = r.attempt_id WHERE a2.assessment_id = $1) AS responses,
            (SELECT count(DISTINCT attempt_id)::int FROM response r JOIN attempt a3 ON a3.id = r.attempt_id WHERE a3.assessment_id = $1) AS distinct_resp_attempts
     FROM attempt WHERE assessment_id = $1`,
    [exam.id]
  );
  const dbStats = dbCheck.rows[0];
  await pool.end();

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  const p99 = latencies[Math.floor(latencies.length * 0.99)] ?? 0;

  const passed =
    failures === 0 &&
    dupes === 0 &&
    receiptIds.size === TOTAL_LEARNERS &&
    dbStats.submitted === TOTAL_LEARNERS &&
    dbStats.responses === TOTAL_LEARNERS &&
    p95 < MAX_P95_MS &&
    elapsedMs <= MAX_ELAPSED_MS;

  console.log(JSON.stringify({
    test: 'T-24',
    mode: 'official_400_independent_learners_common_exam',
    target: BASE,
    learners: TOTAL_LEARNERS,
    common_exam_id: exam.id,
    prep_ms: prepMs,
    total_submits: latencies.length,
    persisted_receipts: receiptIds.size,
    db_attempts: dbStats.attempts,
    db_submitted: dbStats.submitted,
    db_responses: dbStats.responses,
    failures,
    duplicates: dupes,
    elapsed_ms: elapsedMs,
    p50_ms: Number(p50.toFixed(1)),
    p95_ms: Number(p95.toFixed(1)),
    p99_ms: Number(p99.toFixed(1)),
    passed
  }, null, 2));

  if (!passed) process.exit(1);
}

main().catch((err) => {
  console.error('Official T-24 load test error:', err);
  process.exit(1);
});
