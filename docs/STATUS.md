# Implementation Status — Academic Intelligence (AIC-2027-P02)

Last updated: 2026-12-27

## Environment Notes

- Workspace: `c:\Users\hp\Desktop\Local AI` (`git init` completed; zero commits yet pending owner review).
- Authoring host has **Git**, **Python 3.12.5**, and **Docker CLI 29.9.2 / Compose v5.6.1**.
- During this repair turn, the Docker Desktop engine pipe (`dockerDesktopLinuxEngine`) was offline (`docker-desktop` WSL distro stopped), **Node.js / npm is NOT installed on PATH**, and **`python-pptx` is NOT installed**.
- Consequently, Docker Compose config validation passed (`EXIT=0`), while rebuilding images, applying additive migration `003`, running the isolated `test-runner`, Playwright E2E, real `T-24` load test, and PPTX generation remain **BLOCKED / PENDING DOCKER DESKTOP**.

## Milestone & Audit Repair Status

See full issue-by-issue details in [REPAIR_REPORT.md](file:///c:/Users/hp/Desktop/Local%20AI/docs/REPAIR_REPORT.md).

| Area | Status | Notes |
|---|---|---|
| M1–M7 initial monorepo build | Previously built & smoke-tested | `tsc`, `vite`, PostgreSQL 16, `complete` seed, `/health/ready`, login, and class ideas worked prior to restart |
| Audit Stage 1 (Migration `003`, `config.ts`, `Dockerfile`, `docker-compose.yml`) | Code complete (Compose syntax PASS) | `EnvBoolean`, prod secret enforcement, separate `test` target, isolated `postgres-test` (tmpfs) |
| Audit Stage 2 (`assessments.ts`, `seed.ts`) | Code complete (Pending DB run) | Effective mark superseding, release block, confirmed `code` marks, unresolved re-test evidence, password/override preservation on reseed |
| Audit Stage 3 (`TestAttemptPage.tsx`, `AssessmentBuilderPage.tsx`) | Code complete (Pending E2E) | Genuine UTC ISO timestamps, server-clock offset, `device_token` persistence, deadline auto-submit, `online` outbox flush, builder controls |
| Audit Stage 4 (`evidence.ts`, `classes.ts`, `labs.ts`, `LearnMapPage.tsx`, `PracticePage.tsx`, `LabVersePage.tsx`, `ReportPage.tsx`) | Code complete (Pending DB run) | Merged practice + assessment misconception history, `markNumeric` practice units, direct assignment links, day-scoped practice idempotency, genuine as-of IST reports/CSV, lab submit revalidation & UUID idempotency keys |
| Audit Stage 5 (`aiGateway.ts`, `planner.ts`, `PlannerPage.tsx`, `MarkingReviewPage.tsx`, `worker/src/index.ts`) | Code complete (Pending DB run; Live LLM unverified) | `DEMO_MODE`-gated overrides, no silent live→mock fallthrough, `prompts/*.md` loading, 1 repair retry, roster PII scrub, all-competency source gate, persistent manual plans, real worker handlers |
| Audit Stage 6 (`skillsAndGuidance.ts`, `SkillPages.tsx`, `tests/*`, `.github/workflows/ci.yml`, `bootstrap.*`) | Code complete (Pending Docker run) | Private authorized `/api/v1/evidence-files/:id` viewer with `nosniff`, strict non-skipping integration suite, expanded E2E (`390/768/1440 px`), real authenticated `T-24` load harness, `SCANNER_MODE=mock` default in bootstrap |

## Honest Verification Summary

- `docker compose --profile test config --quiet`: **PASS (`EXIT=0`)**
- Secret hygiene scan (`.env` gitignored, `git ls-files --cached` clean): **PASS**
- `test-runner` (migrate `001–003` + seed + `test:unit` + `test:integration`): **NOT RUN** (Docker daemon offline)
- Playwright E2E (`390/768/1440 px` + screenshots): **NOT RUN** (Docker daemon offline)
- Real `T-24` load test (`tests/load/submit-load.mjs`): **NOT RUN** (Docker daemon offline)
- Live LLM test: **UNVERIFIED** (no `LLM_API_KEY`/`LLM_BASE_URL` configured)
- Presentation `.pptx` regeneration: **NOT RUN** (`python-pptx` not installed)
