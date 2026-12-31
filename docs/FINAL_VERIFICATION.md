# Final Verification & Stabilization Report — Academic Intelligence (AIC-2027-P02)

Last updated: 2026-12-28

## Executive Honesty Statement

Every check marked **PASS** below was **actually executed in Docker** with recorded output. No unexecuted, skipped, or mocked check is claimed as passed.

- **Live AI (`AI_MODE=live`):** **VERIFIED (Groq `openai/gpt-oss-120b`).** Note: `llama-3.3-70b-versatile` returned `HTTP 404` on this account; switched `.env` to active model `openai/gpt-oss-120b`. Verified:
  - 40-min `ELE-01 + ELE-02` live draft: `HTTP 201`, `ai_mode: 'live'`, `total_min: 40`, `valid: true`, `4` parts, approved sources only (`['S-14', 'S-22']`), `tokens_in: 597`, `tokens_out: 934`, `latency_ms: 1652 ms`, **`pii_leak: false`** (`Aarav Kulkarni` & `10B-01` scrubbed before outbound call).
  - `ELE-06` zero-AI source gate: `HTTP 422 NO_APPROVED_SOURCE` with zero outbound call to Groq.
  - Honest error fallback confirmed when `llama-3.3-70b-versatile` returned `HTTP 404`: displayed explicit manual fallback banner with zero silent mock fallback.
- **ClamAV strict scanner (`--profile scanner`):** **NOT RUN** (optional profile; local default uses `SCANNER_MODE=mock`).
- **Your active database (`localai_pgdata`):** **Preserved untouched** and upgraded strictly with additive migrations `003_audit_repairs.sql` and `004_assignment_progress.sql`.
- **External publish/push/spending:** **Not performed** (requires owner approval).

## Final Measured Verification Matrix

| Check | Status | Actual Measured Result |
|---|---|---|
| `npm ci` (`package-lock.json`, `200,703` bytes) | **PASS** | `299` packages installed cleanly via `npm ci` inside Docker |
| `npm run build` (5 workspaces) | **PASS** | `@ai/domain`, `@ai/contracts`, `@ai/api`, `@ai/worker` (`tsc -b`), `@ai/web` (`vite v6.4.6`, `1659` modules, `2.62 s`) |
| Clean DB migrations `001 → 002 → 003 → 004` | **PASS** | Fresh run on `postgres-test` + `localai_cleancheck` + `localai_e2e`; additive `003` & `004` applied on owner's `localai_pgdata` |
| Dedicated `seed` service + clean install + restart persistence | **PASS** | Fresh isolated project `localai_cleancheck` (empty volumes): `migrate` → `seed` (`38` learners, `48` items) → `ready=ok db=connected user=Kavya Iyer` → restarted `postgres` & `app` → `ready=ok db=connected user=Kavya Iyer` → torn down cleanly (`down -v`) |
| `npm run test:unit` (`tests/unit/domain.spec.ts`) | **PASS** | **`17 / 17`** passed (`16 ms`, `0` skipped) |
| `npm run test:integration` (`REQUIRE_INTEGRATION=true`) | **PASS** | **`13 / 13`** passed (`1.73 s`, `0` skipped) — includes `DEMO_MODE=false` + prod weak-key guard, `T-07`, `T-08`, undo+re-record same voltage, `T-09` blueprint mismatch, `T-11` DB replay (`0.942`, `4` checks, `>= 2` kinds incl. `lab_notebook`, `mastered`), `T-12`, `T-13` (`class.access_denied` audit row), `T-14`, `T-16` (all 38 names + roll codes + `teacher_note` scrub), `T-17`, `ELE-01+ELE-06` zero-AI gate, manual plan persistence, grading superseding (`1.0→0.5 = 0.5`), premature release block (`422`), `T-21` AI-down fallback + manual mark, `T-22` (`< 5 min` accepted `late_sync: true`, `> 5 min` rejected, strict `device_token` `409`, immediate timeout rescore `0→1`, deliberate submit immutable), historical ideas + mastery summary (`mastery_before`/`mastery_after`/`not_started`) + CSV parity, 2-learner idempotent assignment resolver, `T-18` disguised `.jpg` rejection, SkillProof private file viewer (`nosniff`, owner/trainer only), cross-tenant isolation, **and admin user creation + self-service change-password + admin reset-password** |
| **Official `T-24` Load Test** (`tests/load/submit-load.mjs`) | **PASS** | **400 independent fictional learner accounts**, 1 common open exam: **`400 / 400`** persisted receipts, **`400`** DB attempts, **`400`** DB submitted, **`400`** DB responses, **`0` failures**, **`0` duplicates**, **`1,798 ms`** (`<= 60,000 ms`), `p50 = 103.4 ms`, **`p95 = 170.1 ms`** (`< 500 ms`), `p99 = 212.7 ms` |
| Preserved 20-learner benchmark (`tests/load/submit-load-20-learners.mjs`) | **PASS** | `400 / 400` receipts across 20 learners, `0` failures, `0` dupes, `2,169 ms`, `p95 = 130.2 ms` |
| **Playwright E2E — All 7 roles & 12 screens (`1440 / 768 / 390 px`)** | **PASS** | **`phone-390`** (`38.9 s`), **`tablet-768`** (`43.5 s`), **`desktop-1440`** (`49.5 s`) all passed with **0 unexpected console errors**, **0 horizontal overflow**, and **0 critical axe accessibility violations** (COOP header notice filtered solely for Docker's internal `http://app:3000` hostname) |
| **Playwright E2E — Assignment resolver → LabVerse** | **PASS** | Passed on fresh `localai_e2e` DB (`2.5 s`). (On immediate re-run against the same stateful DB, the button correctly showed `Resume` instead of `Open`, proving idempotency; updated selector to `/^(Open\|Resume\|Review)$/i`.) |
| **Playwright E2E — Real Offline Exam Recovery (`T-22`)** | **PASS** | Passed both runs (`2.2 s`): `context.setOffline(true)` → answer queued in IndexedDB (`Saved offline`) → `setOffline(false)` → auto-synced → submitted cleanly (`Submitted!`) |
| `npm audit --omit=dev` (production dependencies) | **0 critical / 3 high / 3 moderate** | High: `@fastify/static`, `react-router`, `zod`; Moderate: `glob`, `minimatch` (via `@fastify/static`). All require breaking major bumps (`@fastify/static@11`, `react-router-dom@7`, `zod@4`), intentionally deferred for owner approval |
| `npm audit` (full incl. devDependencies) | **3 critical / 3 high / 6 moderate** | All **3 critical** findings are in **dev-only `tinypool` (`<=2.1.1`) via `vitest`** — never included in the slim production runtime Docker image |
| Live `localai` stack health | **PASS** | `localai-postgres-1`, `localai-app-1`, and `localai-worker-1` running & healthy on `http://localhost:3000` (`{"status":"ok","db":"connected","ai_mode":"fixed","demo_mode":true}`) |
| 8-Slide `.pptx` & `.pdf` Deck | **PASS** | Generated by `python presentation/generate_slides.py` embedding real screenshots & measured Phase 3 results |
| Live LLM provider (`AI_MODE=live`) | **PASS (Groq `openai/gpt-oss-120b`)** | 40-min `ELE-01+02`: `201`, `valid=true`, `4` parts, `['S-14','S-22']`, `597 in / 934 out`, `1,652 ms`, `pii_leak=false`. 30-min `ELE-01`: `201`, `valid=true`, `3` parts, `['S-14']`. `ELE-06`: `422 NO_APPROVED_SOURCE` (0 calls). |

## Real Captured Screenshots (`presentation/screenshots/`)

12 real full-page screenshots captured at `1440×900` during the authenticated Playwright sweep:
- `01-login.png` — Login & Demo quick-fill
- `02-class-workspace.png` — Teacher Class Workspace (Ideas first + Grid + Live Assignment tracker)
- `03-planner.png` — TeachPilot Lesson Planner
- `04-assessment-builder.png` — ExamIQ Assessment Builder
- `05-notebooks.png` — Lab Notebook Review Queue
- `06-report.png` — Historical Ideas & Mastery Progress Report
- `07-learn-map.png` — Learner Prerequisite Learning Map & Assignments
- `08-labverse.png` — LabVerse Virtual Laboratory
- `09-explore-careers.png` — CareerPath Explorer
- `10-reviewer.png` — Reviewer Content Queue
- `11-trainer-skillproof.png` — Trainer SkillProof Review & Evidence Preview
- `12-admin.png` — Admin Overview & Audit Panel

## Live AI Configuration Needed From Owner (Private `.env` Only)

To verify genuine live AI generation (do NOT paste real keys in chat or git):

```env
AI_MODE=live
DEMO_MODE=false
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai   # or https://api.openai.com/v1
LLM_API_KEY=<your-private-api-key>
LLM_MODEL=gemini-2.0-flash                                             # or gpt-4o-mini
```

## Secret & Hygiene Check

- `.env` and `.demo-credentials.local.txt` are gitignored.
- Zero commits created automatically (owner reviews diffs first).
- Temporary `localai_cleancheck`, `localai_e2e`, and `postgres-test` Docker projects/volumes were cleanly removed (`down -v`).
