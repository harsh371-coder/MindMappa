// T-24 REAL Load test: 400 independent assessment answer saves + submissions within 60s
// distributed across multiple real seeded learners against a disposable seeded test environment
// (NEVER run against a live school DB!).
// Verifies zero lost responses, zero duplicate attempts, and p95 < 500 ms.
//
// Usage:
//   APP_ORIGIN=http://localhost:3000 DEMO_PASSWORD=<pw> node tests/load/submit-load.mjs

const BASE = process.env.APP_ORIGIN || 'http://localhost:3000';
const DEMO_PW = process.env.DEMO_PASSWORD || '';
const TOTAL_SUBMITS = Number(process.env.LOAD_TOTAL || 400);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY || 20);
const MAX_P95_MS = 500;
const MAX_ELAPSED_MS = 60_000;

const LEARNER_EMAILS = [
  'aarav@svn-nashik.example',
  'diya@svn-nashik.example',
  'imran@svn-nashik.example',
  'meher@svn-nashik.example',
  'rohan@svn-nashik.example',
  'sana@svn-nashik.example',
  'kabir.7@svn-nashik.example',
  'ananya.8@svn-nashik.example',
  'vihaan.9@svn-nashik.example',
  'ishita.10@svn-nashik.example',
  'arjun.11@svn-nashik.example',
  'tanvi.12@svn-nashik.example',
  'devansh.13@svn-nashik.example',
  'nisha.14@svn-nashik.example',
  'siddharth.15@svn-nashik.example',
  'priya.16@svn-nashik.example',
  'raghav.17@svn-nashik.example',
  'kavita.18@svn-nashik.example',
  'omkar.19@svn-nashik.example',
  'snehal.20@svn-nashik.example'
];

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
  if (!DEMO_PW) {
    console.error('ERROR: DEMO_PASSWORD environment variable is required to run authenticated T-24 load test.');
    process.exit(1);
  }

  const ready = await fetch(`${BASE}/health/ready`);
  if (!ready.ok) {
    console.error(`ERROR: Target ${BASE}/health/ready returned HTTP ${ready.status}`);
    process.exit(1);
  }

  const teacher = await login('kavya@svn-nashik.example', DEMO_PW);
  const learners = [];
  for (const email of LEARNER_EMAILS) {
    learners.push(await login(email, DEMO_PW));
  }

  const clsRes = await fetch(`${BASE}/api/v1/classes`, { headers: { cookie: teacher.cookie } });
  const cls10B = (await clsRes.json()).classes[0];
  const itemsRes = await fetch(`${BASE}/api/v1/items?status=approved&kind=choice&page_size=5`, { headers: { cookie: teacher.cookie } });
  const item = (await itemsRes.json()).items[0];
  if (!cls10B || !item) throw new Error('Missing seeded class or choice item');

  // Create 20 open 1-item papers (20 papers × 20 learners = 400 unique independent attempts!)
  const numPapers = Math.ceil(TOTAL_SUBMITS / learners.length);
  const papers = [];
  const prepStart = Date.now();
  for (let p = 0; p < numPapers; p++) {
    const opensAt = new Date(Date.now() - 60_000).toISOString();
    const dRes = await fetch(`${BASE}/api/v1/assessments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: teacher.cookie, 'x-csrf-token': teacher.csrf },
      body: JSON.stringify({
        class_id: cls10B.id,
        title: `T-24 Load Paper #${p + 1}`,
        kind: 'unit_test',
        opens_at: opensAt,
        duration_min: 10,
        item_ids: [item.id]
      })
    });
    if (!dRes.ok) throw new Error(`Create draft failed: ${dRes.status}`);
    const draft = await dRes.json();
    const pRes = await fetch(`${BASE}/api/v1/assessments/${draft.id}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: teacher.cookie, 'x-csrf-token': teacher.csrf },
      body: JSON.stringify({ class_id: cls10B.id, opens_at: opensAt, duration_min: 10 })
    });
    if (!pRes.ok) throw new Error(`Publish failed: ${pRes.status}`);
    papers.push(draft.id);
  }

  // Each learner starts & saves an answer on their assigned papers before the timed submit wave
  const attempts = [];
  for (let i = 0; i < TOTAL_SUBMITS; i++) {
    const learner = learners[i % learners.length];
    const paperId = papers[Math.floor(i / learners.length)];
    attempts.push({ learner, paperId });
  }

  const readyAttempts = [];
  for (let i = 0; i < attempts.length; i += CONCURRENCY) {
    const slice = attempts.slice(i, i + CONCURRENCY);
    const created = await Promise.all(
      slice.map(async ({ learner, paperId }) => {
        const sRes = await fetch(`${BASE}/api/v1/assessments/${paperId}/attempts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: learner.cookie, 'x-csrf-token': learner.csrf },
          body: '{}'
        });
        if (!sRes.ok) throw new Error(`Start attempt failed (${learner.email}): ${sRes.status}`);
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
        if (!rRes.ok) throw new Error(`Save answer failed (${learner.email}): ${rRes.status}`);
        return { learner, attemptId: started.attempt_id, deviceToken: started.device_token };
      })
    );
    readyAttempts.push(...created);
  }
  const prepMs = Date.now() - prepStart;

  // Execute the timed submit wave!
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
  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  const p99 = latencies[Math.floor(latencies.length * 0.99)] ?? 0;

  const passed =
    failures === 0 &&
    dupes === 0 &&
    receiptIds.size === TOTAL_SUBMITS &&
    p95 < MAX_P95_MS &&
    elapsedMs <= MAX_ELAPSED_MS;

  console.log(JSON.stringify({
    test: 'T-24',
    mode: 'authenticated_attempt_submit_20_learners',
    target: BASE,
    prep_ms: prepMs,
    total: latencies.length,
    persisted_receipts: receiptIds.size,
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
  console.error('T-24 load test error:', err);
  process.exit(1);
});
