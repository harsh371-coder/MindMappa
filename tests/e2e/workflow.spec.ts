import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import pg from 'pg';

const PW = process.env['DEMO_PASSWORD'] || 'E2ETestPassword-Local-Only';
const ADMIN_DB = process.env['DATABASE_ADMIN_URL'] || '';
const SHOTS = 'presentation/screenshots';

async function signIn(page: any, email: string) {
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', PW);
  await page.click('button[type="submit"]');
  await expect(page).not.toHaveURL(/\/login/, { timeout: 10000 });
}

async function checkNoOverflow(page: any) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow, `Horizontal overflow at ${page.viewportSize()?.width}px on ${page.url()}`).toBe(false);
}

async function signOut(page: any) {
  const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
  if (await menuBtn.isVisible()) {
    await menuBtn.click();
  }
  await page.getByRole('button', { name: /Sign out/i }).click();
  await expect(page).toHaveURL(/\/login/);
}

test('All 7 roles & 12 screens render cleanly with zero console errors and zero overflow', async ({ page }) => {
  test.setTimeout(90_000);
  const consoleErrors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  const width = page.viewportSize()?.width;
  const saveShot = async (name: string) => {
    if (width === 1440) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
    }
  };

  // 1. Login
  await page.goto('/login');
  await expect(page.getByText('See what learners believe')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('01-login');

  // 2. Teacher
  await signIn(page, 'kavya@svn-nashik.example');
  await expect(page).toHaveURL(/\/classes/);
  await expect(page.getByText('Current is used up')).toBeVisible();
  await checkNoOverflow(page);
  const a11y = await new AxeBuilder({ page }).analyze();
  expect(a11y.violations.filter((v) => v.impact === 'critical')).toEqual([]);
  await saveShot('02-class-workspace');

  await page.goto('/planner');
  await expect(page.getByText('TeachPilot Lesson Planner')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('03-planner');

  await page.goto('/assessments/new');
  await expect(page.getByText('Assessment Builder')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('04-assessment-builder');

  await page.goto('/notebooks');
  await expect(page.locator('h1')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('05-notebooks');

  await page.goto('/classes');
  await page.getByRole('link', { name: /Report/i }).first().click();
  await expect(page).toHaveURL(/\/report/);
  await expect(page.getByText('Historical mastery summary')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('06-report');
  await signOut(page);

  // 3. Learner
  await signIn(page, 'aarav@svn-nashik.example');
  await expect(page).toHaveURL(/\/learn/);
  await expect(page.getByText('My Learning Map')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('07-learn-map');

  await page.goto('/labs');
  await expect(page.getByText('LabVerse Virtual Laboratory')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('08-labverse');

  await page.goto('/skills/submit');
  await expect(page.locator('h1')).toBeVisible();
  await checkNoOverflow(page);

  await page.goto('/explore');
  await expect(page.locator('h1')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('09-explore-careers');
  await signOut(page);

  // 4. Reviewer
  await signIn(page, 'sameer@svn-nashik.example');
  await expect(page).toHaveURL(/\/review/);
  await checkNoOverflow(page);
  await saveShot('10-reviewer');
  await signOut(page);

  // 5. Coordinator
  await signIn(page, 'nilima@svn-nashik.example');
  await expect(page).toHaveURL(/\/classes/);
  await expect(page.getByText('counts only')).toBeVisible();
  await checkNoOverflow(page);
  await signOut(page);

  // 6. Trainer
  await signIn(page, 'prakash@svn-nashik.example');
  await expect(page).toHaveURL(/\/skills\/review/);
  await expect(page.getByText('Skill Evidence Review')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('11-trainer-skillproof');
  await signOut(page);

  // 7. Counsellor
  await signIn(page, 'anita@svn-nashik.example');
  await expect(page).toHaveURL(/\/sessions/);
  await checkNoOverflow(page);
  await signOut(page);

  // 8. Admin
  await signIn(page, 'admin@svn-nashik.example');
  await expect(page).toHaveURL(/\/admin/);
  await checkNoOverflow(page);
  await saveShot('12-admin');

  const unexpected = consoleErrors.filter((e) => !/401|Failed to load resource|Cross-Origin-Opener-Policy/i.test(e));
  expect(unexpected).toEqual([]);
});

test('Complete journey: assign lab -> open exact run -> 5 readings -> graph -> calculate -> submit -> accept -> completion -> practice -> report', async ({ page }) => {
  test.setTimeout(90_000);
  if (page.viewportSize()?.width !== 1440) test.skip();

  // 1. Teacher confirms MIS-01 & explicitly assigns Ohm's law lab
  await signIn(page, 'kavya@svn-nashik.example');
  await expect(page.getByText('Current is used up')).toBeVisible();
  await page.locator('article', { hasText: 'Current is used up' }).getByRole('button', { name: /Assign activity/i }).click();
  await expect(page.getByText(/assigned to/i)).toBeVisible();
  await signOut(page);

  // 2. Learner Aarav opens the EXACT assigned Ohm's law lab run (must route to /labs/<uuid>, never generic/practice!)
  await signIn(page, 'aarav@svn-nashik.example');
  await expect(page.getByText('Tests & Assignments')).toBeVisible();
  const labRow = page.locator('li', { hasText: /Ohm's law/i }).first();
  await labRow.getByRole('button', { name: /^(Open|Resume)$/i }).click();
  await expect(page).toHaveURL(/\/labs\/[0-9a-f-]{36}/, { timeout: 10000 });
  const assignedRunId = page.url().split('/labs/')[1]!.split(/[?#]/)[0]!;

  // 3. Prediction unlocks voltage controls
  await page.fill('#pred-input', 'I predict the second ammeter will read less than the first ammeter in series.');
  await page.getByRole('button', { name: /Save prediction/i }).click();
  await expect(page.getByText(/controls unlocked/i)).toBeVisible();

  // 4. Record 5 distinct readings (1 V to 5 V)
  const vField = page.locator('#v-field');
  for (const v of ['1', '2', '3', '4', '5']) {
    await vField.fill(v);
    await page.getByRole('button', { name: /Record reading/i }).click();
    await expect(page.getByText(new RegExp(`Recorded: ${v} V`))).toBeVisible({ timeout: 5000 });
  }

  // 5. Verify V-I graph plotted 5 data points & calculated resistance fit is shown
  const plottedDots = await page.locator('svg[aria-label*="Voltage versus current plot"] circle').count();
  expect(plottedDots).toBe(5);
  const fitText = await page.getByText(/Best fit through zero:/i).textContent();
  expect(fitText).toBeTruthy();
  const slopeMatch = fitText!.match(/=\s*([0-9]+(?:\.[0-9]+)?)\s*Ω/);
  expect(slopeMatch, 'Displayed resistance slope must parse cleanly').toBeTruthy();
  const calculatedOhm = slopeMatch![1]!;

  // 6. Enter resistance, write conclusion, submit notebook (strict — zero catch suppression!)
  await page.fill('#res-val', calculatedOhm);
  await page.fill('#conc-input', `Both ammeters showed equal current from 1 V to 5 V. My straight-line V-I graph gives ${calculatedOhm} ohms.`);
  await page.getByRole('button', { name: /Submit notebook/i }).click();
  await expect(page.getByText(/Submitted\. Your teacher will review your notebook/i)).toBeVisible({ timeout: 10000 });

  // 7. Learner completes a personalized practice set
  await page.goto('/practice');
  await expect(page).toHaveURL(/\/practice\/[0-9a-f-]{36}/, { timeout: 10000 });
  for (let i = 0; i < 3; i++) {
    const choice = page.locator('input[name="practice-choice"]').first();
    const num = page.locator('#num-val');
    if (await choice.isVisible()) {
      await choice.check();
    } else if (await num.isVisible()) {
      await num.fill('1');
    } else {
      break;
    }
    await page.waitForTimeout(3100); // exceed 3s evidence floor cleanly
    await page.getByRole('button', { name: /^Check/i }).click();
    await expect(page.getByRole('status')).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: /^Next/i }).click();
  }
  await signOut(page);

  // 8. Teacher reviews & accepts Aarav's exact submitted notebook + checks mastery evidence + assignment completion + reassessment + report
  await signIn(page, 'kavya@svn-nashik.example');
  await page.goto(`/notebooks/${assignedRunId}`);
  await expect(page.getByRole('heading', { name: /Aarav Kulkarni/i })).toBeVisible();
  await page.fill('textarea', 'Clear comparison of both ammeters and accurate resistance fit verified.');
  await page.getByRole('button', { name: /Accept notebook/i }).click();
  await expect(page.getByText(/Notebook marked as accepted/i)).toBeVisible({ timeout: 10000 });

  // Verify mastery evidence recorded for this accepted lab notebook
  expect(ADMIN_DB.length, 'DATABASE_ADMIN_URL is required to verify mastery evidence').toBeGreaterThan(0);
  const evPool = new pg.Pool({ connectionString: ADMIN_DB });
  let reassessId = '';
  try {
    const labEv = (await evPool.query(
      `SELECT count(*)::int AS cnt FROM mastery_event WHERE source_kind = 'lab_notebook' AND source_event_id = $1`,
      [`lab_notebook:${assignedRunId}`]
    )).rows[0]!;
    expect(labEv.cnt, 'Accepted lab notebook must emit lab_notebook mastery evidence').toBeGreaterThanOrEqual(1);

    // Teacher creates and publishes a quick 1-item reassessment for Class 10-B
    const reassess = await page.evaluate(async () => {
      const me = await (await fetch('/api/v1/me')).json();
      const cls = (await (await fetch('/api/v1/classes')).json()).classes[0];
      const item = (await (await fetch('/api/v1/items?status=approved&kind=choice&page_size=5')).json()).items[0];
      const opensAt = new Date(Date.now() - 5 * 60_000).toISOString();
      const dRes = await fetch('/api/v1/assessments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': me.csrf_token },
        body: JSON.stringify({ class_id: cls.id, title: 'E2E Journey Reassessment', kind: 'retest', opens_at: opensAt, duration_min: 10, item_ids: [item.id] })
      });
      if (!dRes.ok) throw new Error(`Create reassessment failed: ${dRes.status}`);
      const d = await dRes.json();
      const pub = await fetch(`/api/v1/assessments/${d.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': me.csrf_token },
        body: JSON.stringify({ class_id: cls.id, opens_at: opensAt, duration_min: 10 })
      });
      if (!pub.ok) throw new Error(`Publish reassessment failed: ${pub.status}`);
      return { id: d.id as string, itemId: item.id as string };
    });
    reassessId = reassess.id;
    const correctLbl = (await evPool.query(`SELECT label FROM item_option WHERE item_id = $1 AND is_correct = true LIMIT 1`, [reassess.itemId])).rows[0]!.label as string;

    // Verify assignment completion updated on Teacher Class Workspace
    await page.goto('/classes');
    await expect(page.getByText(/Assigned activities/i)).toBeVisible();
    await expect(page.getByText(/1\/\d+ done/).first()).toBeVisible({ timeout: 10000 });
    await signOut(page);

    // Learner Aarav takes & submits the reassessment
    await signIn(page, 'aarav@svn-nashik.example');
    await page.goto(`/assessments/${reassessId}/attempt`);
    await expect(page.getByText('E2E Journey Reassessment')).toBeVisible();
    await page.waitForTimeout(3100);
    await page.locator('label').filter({ has: page.locator('span.font-mono', { hasText: new RegExp(`^${correctLbl}$`) }) }).locator('input[type="radio"]').check();
    await expect(page.getByText(/Saved just now/i)).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: /Submit test/i }).click();
    await expect(page.getByText('Submitted!')).toBeVisible({ timeout: 10000 });
    await signOut(page);

    // Teacher opens Historical Progress Report and confirms reassessment & MIS-01 data
    await signIn(page, 'kavya@svn-nashik.example');
    await page.goto('/classes');
    await page.getByRole('link', { name: /Report/i }).first().click();
    await expect(page).toHaveURL(/\/report/);
    await expect(page.getByText('Historical mastery summary')).toBeVisible();
    await expect(page.getByText(/MIS-01/)).toBeVisible();
  } finally {
    await evPool.end();
  }
});

test('Offline exam expiry: expires while offline, reconnects within 5-min grace, syncs, scores accurately, zero duplicate mastery events', async ({ page, context }) => {
  test.setTimeout(90_000);
  if (page.viewportSize()?.width !== 1440) test.skip();
  expect(ADMIN_DB.length, 'DATABASE_ADMIN_URL is required for offline expiry test').toBeGreaterThan(0);

  const pool = new pg.Pool({ connectionString: ADMIN_DB });
  try {
    // Teacher creates and publishes a 1-item open exam
    await signIn(page, 'kavya@svn-nashik.example');
    const exam = await page.evaluate(async () => {
      const me = await (await fetch('/api/v1/me')).json();
      const cls = (await (await fetch('/api/v1/classes')).json()).classes[0];
      const item = (await (await fetch('/api/v1/items?status=approved&kind=choice&page_size=5')).json()).items[0];
      const opensAt = new Date(Date.now() - 10 * 60_000).toISOString();
      const d = await (await fetch('/api/v1/assessments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': me.csrf_token },
        body: JSON.stringify({ class_id: cls.id, title: 'E2E Offline Expiry Test', kind: 'unit_test', opens_at: opensAt, duration_min: 10, item_ids: [item.id] })
      })).json();
      await fetch(`/api/v1/assessments/${d.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': me.csrf_token },
        body: JSON.stringify({ class_id: cls.id, opens_at: opensAt, duration_min: 10 })
      });
      return { assessmentId: d.id, itemId: item.id };
    });
    const correctLabel = (await pool.query(`SELECT label FROM item_option WHERE item_id = $1 AND is_correct = true LIMIT 1`, [exam.itemId])).rows[0]!.label as string;
    await signOut(page);

    // Learner opens attempt
    await signIn(page, 'aarav@svn-nashik.example');
    await page.goto(`/assessments/${exam.assessmentId}/attempt`);
    await expect(page.getByText('E2E Offline Expiry Test')).toBeVisible();

    const attRow = (await pool.query(
      `SELECT a.id FROM attempt a JOIN enrolment e ON e.id = a.enrolment_id JOIN app_user u ON u.id = e.learner_id
       WHERE a.assessment_id = $1 AND u.email = 'aarav@svn-nashik.example'`,
      [exam.assessmentId]
    )).rows[0]!;
    const attemptId = attRow.id as string;

    // Go offline, wait >3s so counts_as_evidence=true, select the CORRECT answer (queued in IndexedDB)
    await context.setOffline(true);
    await page.waitForTimeout(3200);
    await page.locator('label').filter({ has: page.locator('span.font-mono', { hasText: new RegExp(`^${correctLabel}$`) }) }).locator('input[type="radio"]').check();
    await expect(page.getByText(/Saved offline/i)).toBeVisible({ timeout: 5000 });

    // Expire exam deadline 1 minute ago (INSIDE the 5-minute late-sync recovery window!)
    // and ensure answered_at is BEFORE ends_at by shifting started_at/ends_at slightly after the click?
    // Set ends_at to 1 second in the future so the saved answer timestamp is strictly <= ends_at, then wait 2s so it EXPIRES while offline!
    const nearExpiry = new Date(Date.now() + 1500);
    await pool.query(`UPDATE attempt SET started_at = $1, ends_at = $2 WHERE id = $3`, [
      new Date(nearExpiry.getTime() - 10 * 60_000).toISOString(),
      nearExpiry.toISOString(),
      attemptId
    ]);
    await page.waitForTimeout(2500); // Now deadline has genuinely expired while browser is offline!

    // Reconnect within the 5-minute grace period -> IndexedDB outbox flushes automatically & submits!
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    // Either sync banner flashes briefly or server-updated ends_at triggers immediate auto-submission
    await expect(page.getByText(/All offline answers synced|Saved just now|Submitted!/i).first()).toBeVisible({ timeout: 12000 });

    // Submit / finalize attempt (idempotent if auto-submitted on server timeout)
    const submitBtn = page.getByRole('button', { name: /Submit test/i });
    if (await submitBtn.isVisible() && await submitBtn.isEnabled()) {
      await submitBtn.click();
    }
    await expect(page.getByText('Submitted!')).toBeVisible({ timeout: 12000 });

    // Verify exact DB finalization, score = 1, AND strictly 1 mastery_event row (zero duplicates!)
    const dbAtt = (await pool.query(`SELECT status, score, max_score FROM attempt WHERE id = $1`, [attemptId])).rows[0]!;
    expect(['submitted', 'marked', 'released']).toContain(dbAtt.status);
    expect(Number(dbAtt.score)).toBe(1);
    expect(Number(dbAtt.max_score)).toBe(1);

    const dbEv = (await pool.query(
      `SELECT count(*)::int AS cnt FROM mastery_event me
       JOIN response r ON ('response:' || r.id::text) = me.source_event_id
       WHERE r.attempt_id = $1`,
      [attemptId]
    )).rows[0]!;
    expect(dbEv.cnt).toBe(1);
  } finally {
    await pool.end();
  }
});
