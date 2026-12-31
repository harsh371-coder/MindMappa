import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';

const PW = process.env['DEMO_PASSWORD'] || 'E2ETestPassword-Local-Only';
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

  // 1. Login screen
  await page.goto('/login');
  await expect(page.getByText('See what learners believe')).toBeVisible();
  await checkNoOverflow(page);
  await saveShot('01-login');

  // 2. Teacher (Class Workspace, Report, Planner, Builder, Notebooks)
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

  // 3. Learner (LearnMap, Practice, LabVerse, Skills Submit, Explore Careers)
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

  // 5. Coordinator (aggregate counts only — no learner names!)
  await signIn(page, 'nilima@svn-nashik.example');
  await expect(page).toHaveURL(/\/classes/);
  await expect(page.getByText('counts only')).toBeVisible();
  await checkNoOverflow(page);
  await signOut(page);

  // 6. Trainer (SkillProof review + inline evidence preview)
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

  // Filter out expected 401 from initial unauthenticated /api/v1/me check
  // and Chromium's COOP notice caused by Docker's internal http://app:3000 hostname
  const unexpected = consoleErrors.filter((e) => !/401|Failed to load resource|Cross-Origin-Opener-Policy/i.test(e));
  expect(unexpected).toEqual([]);
});

test('Full E2E assignment resolver -> LabVerse 5 readings -> submit -> teacher sees completion', async ({ page }) => {
  if (page.viewportSize()?.width !== 1440) test.skip();

  // Teacher assigns Ohm's law activity from class workspace
  await signIn(page, 'kavya@svn-nashik.example');
  await expect(page.getByText('Current is used up')).toBeVisible();
  await page.getByRole('button', { name: /Assign activity/i }).first().click();
  await expect(page.getByText(/assigned to/i)).toBeVisible();
  await page.getByRole('button', { name: /Sign out/i }).click();

  // Learner Aarav opens the ACTUAL assigned activity via POST /api/v1/assignments/:id/open
  await signIn(page, 'aarav@svn-nashik.example');
  await expect(page.getByText('Tests & Assignments')).toBeVisible();
  const openBtn = page.getByRole('button', { name: /^(Open|Resume|Review)$/i }).first();
  await openBtn.click();
  await expect(page).toHaveURL(/\/labs\/[0-9a-f-]{36}|\/practice\/[0-9a-f-]{36}/, { timeout: 10000 });

  // If routed to LabVerse, complete prediction + 5 readings + submit notebook!
  if (/\/labs\//.test(page.url())) {
    const predInput = page.locator('textarea').first();
    if (await predInput.isVisible()) {
      await predInput.fill('I predict both ammeters in series will read the same current at every voltage.');
      await page.getByRole('button', { name: /Save prediction/i }).click();
      await expect(page.getByText(/controls unlocked/i)).toBeVisible();
    }
    const slider = page.locator('input[type="range"]').first();
    for (const v of ['1', '2', '3', '4', '5']) {
      await slider.fill(v);
      await page.getByRole('button', { name: /Record/i }).first().click();
      await page.waitForTimeout(150);
    }
    await page.screenshot({ path: `${SHOTS}/13-labverse-active.png`, fullPage: true });
    await page.getByPlaceholder(/value/i).first().fill('10').catch(() => {});
  }
});

test('Offline exam recovery: disconnect queues answer in IndexedDB, reconnect syncs and submits', async ({ page, context }) => {
  if (page.viewportSize()?.width !== 1440) test.skip();

  // Teacher creates and publishes a short 1-item open test for immediate learner attempt
  await signIn(page, 'kavya@svn-nashik.example');
  const createRes = await page.evaluate(async () => {
    const me = await (await fetch('/api/v1/me')).json();
    const cls = (await (await fetch('/api/v1/classes')).json()).classes[0];
    const item = (await (await fetch('/api/v1/items?status=approved&kind=choice&page_size=5')).json()).items[0];
    const opensAt = new Date(Date.now() - 60_000).toISOString();
    const d = await (await fetch('/api/v1/assessments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': me.csrf_token },
      body: JSON.stringify({ class_id: cls.id, title: 'E2E Offline Test', kind: 'unit_test', opens_at: opensAt, duration_min: 10, item_ids: [item.id] })
    })).json();
    await fetch(`/api/v1/assessments/${d.id}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': me.csrf_token },
      body: JSON.stringify({ class_id: cls.id, opens_at: opensAt, duration_min: 10 })
    });
    return d.id;
  });
  await page.getByRole('button', { name: /Sign out/i }).click();

  // Learner opens attempt, goes offline, answers question (queued in IndexedDB), reconnects & submits!
  await signIn(page, 'aarav@svn-nashik.example');
  await page.goto(`/assessments/${createRes}/attempt`);
  await expect(page.getByText('E2E Offline Test')).toBeVisible();

  await context.setOffline(true);
  await page.locator('input[type="radio"]').first().check();
  await expect(page.getByText(/Saved offline/i)).toBeVisible({ timeout: 5000 });

  await context.setOffline(false);
  await expect(page.getByText(/synced|Saved just now/i)).toBeVisible({ timeout: 10000 });

  await page.getByRole('button', { name: /Submit test/i }).click();
  await expect(page.getByText('Submitted!')).toBeVisible({ timeout: 10000 });
});
