# MindMappa — Academic Intelligence (AIC-2027-P02)

**MindMappa** helps teachers see **which idea is causing trouble**, **what evidence supports that**, and **did the chosen intervention help?** — while keeping teachers in final control of marks and mastery, using reviewed content only, enforcing units and limits on every simulation, and protecting learner privacy.

- **Repository:** [github.com/harsh371-coder/MindMappa](https://github.com/harsh371-coder/MindMappa)
- **Author:** Harsh (`harsh371-coder`)
- **Final Verification Report:** [docs/FINAL_VERIFICATION.md](docs/FINAL_VERIFICATION.md)
- **Presentation Deck:** [PDF](presentation/Academic_Intelligence_AIC-2027-P02.pdf) · [PowerPoint (.pptx)](presentation/Academic_Intelligence_AIC-2027-P02.pptx)
- **Live Cloud URL:** Local Docker deployment (`http://localhost:3000`); no external cloud deployment has been published without owner approval.

> **Status notice:** All case-study names, schools, marks, and approvals in seed data are **illustrative synthetic demo fixtures** (`Saraswati Vidya Niketan, Nashik`). Do not claim board/government approval, legal compliance, or measured learning gains from synthetic data.

## Screenshots

| Teacher Class Workspace | Live TeachPilot Planner (Groq `openai/gpt-oss-120b`) |
|---|---|
| ![Teacher Class Workspace](presentation/screenshots/02-class-workspace.png) | ![TeachPilot Lesson Planner](presentation/screenshots/03-planner.png) |

| Historical Ideas & Mastery Report | Learner Map & Assignments |
|---|---|
| ![Historical Progress Report](presentation/screenshots/06-report.png) | ![Learner Learning Map](presentation/screenshots/07-learn-map.png) |

| LabVerse Virtual Laboratory | Trainer SkillProof Review |
|---|---|
| ![LabVerse Virtual Lab](presentation/screenshots/08-labverse.png) | ![Trainer SkillProof Review](presentation/screenshots/11-trainer-skillproof.png) |

## Quick Start (Docker Compose)

Prerequisites: Docker Desktop (running) and ~2 GB free RAM.

### One-command local bootstrap
```powershell
# Windows PowerShell
.\scripts\bootstrap.ps1
```
```bash
# macOS / Linux / Git Bash
bash scripts/bootstrap.sh
```

### Manual steps from a clean clone
```sh
cp .env.example .env
# Edit .env with strong random values for SESSION_SECRET, FIELD_ENCRYPTION_KEY, POSTGRES_PASSWORD, APP_DB_PASSWORD
# Optional for genuine live AI: set AI_MODE=live, LLM_BASE_URL, LLM_API_KEY, LLM_MODEL

docker compose up -d --build
docker compose --profile seed run --rm seed
docker compose --profile test run --rm test-runner
```

The application serves both the built React SPA and REST API from **`http://localhost:3000`**.
- Health checks: `GET /health/live` and `GET /health/ready`
- OpenAPI contract: `GET /api/v1/openapi.json`
- Demo credentials are generated locally into gitignored `.demo-credentials.local.txt` (never committed).

## Seed Scenarios

| Scenario | Command | Description |
|---|---|---|
| `fresh` | `docker compose --profile seed run --rm seed node apps/api/dist/db/seed.js --scenario=fresh` | Empty diagnostic ready to start; 38 learners, 48 items |
| `live` | `docker compose --profile seed run --rm seed node apps/api/dist/db/seed.js --scenario=live` | 37 submitted diagnostic attempts + Aarav ready to take live |
| `complete` | `docker compose --profile seed run --rm seed` | Full 7, 9, and 18 Dec 2026 case study (9 `MIS-01`, 6 `MIS-02`, 7 `GAP-04`, 16 none; Aarav `9.94 Ω` notebook & BKT `0.942`; 7/9 resolved; Meher oral-check override; 48 items) |
| Reset | `docker compose --profile seed run --rm seed node apps/api/dist/db/seed.js --reset --confirm=RESET_DEMO_ONLY` | Deletes **only** `is_demo = true` tenant rows |

## System Architecture

```mermaid
flowchart LR
  Teacher[Teacher Browser] --> Web[React + Vite SPA]
  Learner[Learner Browser] --> Web
  Web --> Sim[Shared @ai/domain Library]
  Web --> API[Fastify REST API]
  API --> Sim
  API --> PG[(PostgreSQL 16 + RLS)]
  API --> AI[Controlled AI Gateway]
  API --> FS[Private File Storage + Magic-Byte/ClamAV]
  PG --> Worker[Background Worker SKIP LOCKED]
```

## Role Matrix & Account Management

| Role | Demo Email | Main Screens | Boundaries |
|---|---|---|---|
| Teacher (10-B) | `kavya@svn-nashik.example` | `/classes`, `/planner`, `/assessments/new`, `/notebooks` | Assigned classes only (9-A returns `404` + audit) |
| Learner | `aarav@svn-nashik.example` | `/learn`, `/practice`, `/labs`, `/skills/submit`, `/explore` | Own work only; no marks editing or misconception labels |
| Content reviewer | `sameer@svn-nashik.example` | `/review` | Content only; never learner names or marks |
| Coordinator | `nilima@svn-nashik.example` | `/classes`, `/classes/:id/report` | Aggregate counts only; no counsellor notes |
| Vocational trainer | `prakash@svn-nashik.example` | `/skills/review` | Assigned programmes only; conflict declaration required |
| Counsellor | `anita@svn-nashik.example` | `/sessions` | Active consented learners only; AES-256-GCM notes |
| Administrator | `admin@svn-nashik.example` | `/admin` | Add teachers/students/staff, reset passwords, CSV imports, consent status, AI budget; no answers/notes |

- **Self-service password change:** Every signed-in user can click **Password** in the top navigation bar (or **Change password** in the mobile menu) to update their password (`POST /api/v1/auth/change-password`). Other active sessions are revoked automatically.
- **Adding new teachers, students, or staff / resetting passwords:** Admins use the **Add Teacher, Student, or Staff Account** form and **Reset password** action inside `/admin` (`POST /api/v1/admin/users`, `POST /api/v1/admin/users/:id/reset-password`).

## Key Formulas & Rules

- **BKT Mastery (`AC-M5`)**: `prior=0.30, learn=0.15, guess=0.20, slip=0.10`. `C, W, C, C` → `0.710, 0.349, 0.751, 0.942`. `mastered` requires `P >= 0.90`, `>= 4` evidence items, and `>= 2` activity kinds.
- **Misconception Rule (`AC-M1`)**: Ignore responses `< 3 s` (saved, excluded from evidence). Suspect when `chances >= 2` and `shown / chances >= 0.60`. Resolve when latest 3 eligible chances are correct.
- **Ohm's Law Fit (`AC-M2`)**: `R = Σ(V×I) / Σ(I×I)`. Reference fixture `V=[1..5]`, `I=[0.10, 0.21, 0.29, 0.41, 0.50]` → `R = 9.94 Ω` (`0.6%` deviation from `10 Ω`).
- **Blueprint (`AC-M4`)**: `ELE-01 [3,3,0]`, `ELE-02 [3,4,3]`, `ELE-03 [2,4,3]`, total `25`.
- **SkillProof (`AC-M6`)**: Weights `[30, 30, 25, 15]`, pass `>= 70` AND safety `>= 3`.
- **CareerPath (`AC-M7`)**: `Coverage = Σ(importance × evidence) / Σ(importance)` (`mastered/verified = 1`, `developing = 0.5`, `missing = 0`). Zero demographic fields.

## AI Controls & Live Verification

- Server-only gateway supporting `AI_MODE=fixed | slow | invalid_json | wrong_quote | down | live` (OpenAI-compatible `/chat/completions`, verified live with Groq `openai/gpt-oss-120b`).
- Approved source passages retrieved *before* every model call; missing source (`PHY10-ELE-06`, alone or combined) returns `422 NO_APPROVED_SOURCE` with **zero** model calls.
- Names, emails, and roll codes scrubbed from free-text payloads before every call and audited in `ai_call`.
- No silent fallback from `live` to `mock` when an API key or model fails — displays explicit manual fallback.
- Daily INR budget locks: warns at `80%`, pauses AI at `100%` without blocking manual planning or marking.

## Latest Verified Results

- **Docker production image:** multi-stage `prod-deps` (`npm ci --omit=dev`) — excludes all devDependencies (`vitest`, `tinypool`, `playwright`, `typescript`, `esbuild`, `vite`) from the final non-root runtime container.
- **Unit & Integration Tests:** `17 / 17` unit, `13 / 13` strict integration (`REQUIRE_INTEGRATION=true`, `0` skipped).
- **Official `T-24` Load Test:** `400` independent fictional learner accounts, `1` common exam → `400 / 400` persisted receipts, `0` failures, `0` duplicates, `1,798 ms`, `p95 = 170.1 ms` (`< 500 ms`).
- **Playwright E2E:** Verified across `390px`, `768px`, and `1440px` covering all 7 roles, all 12 screens, assignment resolver → LabVerse, and offline IndexedDB exam recovery.
- **Live Groq AI (`openai/gpt-oss-120b`):** Verified real 40-min & 30-min drafts citing `['S-14', 'S-22']`, `pii_leak: false`, and `ELE-06` zero-AI gate.
- **Clean Install:** Verified on fresh isolated Docker project (`localai_cleancheck`) with dedicated `seed` service + restart persistence.

See full measured outputs, commands, and honest open items in [docs/FINAL_VERIFICATION.md](docs/FINAL_VERIFICATION.md).

## Documentation & Deliverables

- [docs/FINAL_VERIFICATION.md](docs/FINAL_VERIFICATION.md) — Complete verified test, load, E2E, live AI & security matrix
- [docs/BUILD_SPEC.md](docs/BUILD_SPEC.md) — Preserved implementation brief
- [docs/TRACEABILITY.md](docs/TRACEABILITY.md) — `T-01`–`T-24` traceability table
- [docs/DEMO.md](docs/DEMO.md) — 5-minute demo script & Q&A prep
- [docs/DECISIONS.md](docs/DECISIONS.md) — Architecture decision log
- [docs/DEPLOY.md](docs/DEPLOY.md) — Cloud deployment, backup, restore & rollback runbook
- [docs/REPAIR_REPORT.md](docs/REPAIR_REPORT.md) — Independent audit repair log
- [presentation/generate_slides.py](presentation/generate_slides.py) — Reproducible 10-slide PPTX + PDF generator

## Known Limitations

- **Production dependency advisories (`npm audit --omit=dev`):** `0` critical, `3` high (`@fastify/static`, `react-router`, `zod`), `3` moderate (`glob`, `minimatch`). Remediating requires breaking major bumps (`@fastify/static@11`, `react-router-dom@7`, `zod@4`), intentionally deferred rather than blindly forcing breaking upgrades.
- **Malware scanning:** Uses ClamAV via TCP when enabled (`docker compose --profile scanner up -d`); local bootstrap defaults to `SCANNER_MODE=mock`.
- **Pilot readiness:** Not approved by any education board or government body; DPDP/legal review and external security audit are required before any pilot with real learners.
