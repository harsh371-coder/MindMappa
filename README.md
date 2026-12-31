# Academic Intelligence | AIC-2027-P02

Helps teachers see **which idea is causing trouble**, **what evidence supports that**, and **did the chosen intervention help?** — while keeping teachers in final control of marks and mastery, using reviewed content only, enforcing units and limits on every simulation, and protecting learner privacy.

> **Status notice:** All case-study names, schools, marks, and approvals in seed data are **illustrative synthetic demo fixtures** (`Saraswati Vidya Niketan, Nashik`). Do not claim board/government approval, legal compliance, or measured learning gains from synthetic data.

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
docker compose up -d --build
docker compose run --rm migrate
docker compose run --rm app node apps/api/dist/db/seed.js --scenario=complete
docker compose run --rm app npm run test:p0
```

The application serves both the built React SPA and REST API from **`http://localhost:3000`**.
- Health checks: `GET /health/live` and `GET /health/ready`
- OpenAPI contract: `GET /api/v1/openapi.json`
- Demo credentials are generated locally into gitignored `.demo-credentials.local.txt` (never committed).

## Seed Scenarios

| Scenario | Command | Description |
|---|---|---|
| `fresh` | `npm run seed:fresh` | Empty diagnostic ready to start; 38 learners, 42 items |
| `live` | `npm run seed:live` | 37 submitted diagnostic attempts + Aarav ready to take live |
| `complete` | `npm run seed:complete` | Full 7, 9, and 18 Dec 2026 case study (9 `MIS-01`, 6 `MIS-02`, 7 `GAP-04`, 16 none; Aarav 9.94 Ω notebook & BKT `0.942`; 7/9 resolved; Meher oral-check override) |
| Reset | `npm run seed:reset` | Deletes **only** `is_demo = true` tenant rows (requires `--confirm=RESET_DEMO_ONLY`) |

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

## Core Entity Relationships

```mermaid
erDiagram
  ORGANIZATION ||--o{ APP_USER : has
  ORGANIZATION ||--o{ CLASS_GROUP : runs
  CLASS_GROUP ||--o{ ENROLMENT : includes
  APP_USER ||--o{ ENROLMENT : joins
  COMPETENCY ||--o{ ITEM : tested_by
  ITEM ||--o{ ITEM_OPTION : offers
  ENROLMENT ||--o{ ATTEMPT : makes
  ATTEMPT ||--o{ RESPONSE : holds
  RESPONSE ||--o{ MARK : receives
  ENROLMENT ||--o{ MASTERY_STATE : tracks
  MASTERY_STATE ||--o{ MASTERY_EVENT : explained_by
  ENROLMENT ||--o{ LEARNER_MISCONCEPTION : shows
  ENROLMENT ||--o{ LAB_RUN : performs
  LAB_RUN ||--o{ LAB_OBSERVATION : records
  ENROLMENT ||--o{ SKILL_SUBMISSION : submits
  ENROLMENT ||--o{ GUIDANCE_CONSENT : grants
```

## Role Matrix

| Role | Demo Email | Main Screens | Boundaries |
|---|---|---|---|
| Teacher (10-B) | `kavya@svn-nashik.example` | `/classes`, `/planner`, `/assessments/new`, `/notebooks` | Assigned classes only (9-A returns 404 + audit) |
| Learner | `aarav@svn-nashik.example` | `/learn`, `/practice`, `/labs`, `/skills/submit`, `/explore` | Own work only; no marks editing or misconception labels |
| Content reviewer | `sameer@svn-nashik.example` | `/review` | Content only; never learner names or marks |
| Coordinator | `nilima@svn-nashik.example` | `/classes`, `/classes/:id/report` | Aggregate counts only; no counsellor notes |
| Vocational trainer | `prakash@svn-nashik.example` | `/skills/review` | Assigned programmes only; conflict declaration required |
| Counsellor | `anita@svn-nashik.example` | `/sessions` | Active consented learners only; AES-256-GCM notes |
| Administrator | `admin@svn-nashik.example` | `/admin` | Accounts, CSV imports, consent status, AI budget; no answers/notes |

## Key Formulas & Rules

- **BKT Mastery (`AC-M5`)**: `prior=0.30, learn=0.15, guess=0.20, slip=0.10`. `C, W, C, C` → `0.710, 0.349, 0.751, 0.942`. `mastered` requires `P >= 0.90`, `>= 4` evidence items, and `>= 2` activity kinds.
- **Misconception Rule (`AC-M1`)**: Ignore responses `< 3 s` (saved, excluded from evidence). Suspect when `chances >= 2` and `shown / chances >= 0.60`. Resolve when latest 3 eligible chances are correct.
- **Ohm's Law Fit (`AC-M2`)**: `R = Σ(V×I) / Σ(I×I)`. Reference fixture `V=[1..5]`, `I=[0.10, 0.21, 0.29, 0.41, 0.50]` → `R = 9.94 Ω` (`0.6%` deviation from `10 Ω`).
- **Blueprint (`AC-M4`)**: `ELE-01 [3,3,0]`, `ELE-02 [3,4,3]`, `ELE-03 [2,4,3]`, total `25`.
- **SkillProof (`AC-M6`)**: Weights `[30, 30, 25, 15]`, pass `>= 70` AND safety `>= 3`.
- **CareerPath (`AC-M7`)**: `Coverage = Σ(importance × evidence) / Σ(importance)` (`mastered/verified = 1`, `developing = 0.5`, `missing = 0`). Zero demographic fields.

## AI Controls

- Server-only gateway (`AI_MODE=fixed | slow | invalid_json | wrong_quote | down | live`).
- Approved source passages retrieved *before* model call; missing source (`PHY10-ELE-06`) returns `422 NO_APPROVED_SOURCE` with zero model calls.
- Names, emails, and roll numbers stripped before every call and audited in `ai_call`.
- Daily INR budget locks: warns at `80%`, pauses AI at `100%` without blocking manual planning/marking.
- Server recomputes Ohm's law calculations (`V=6, R=3` claiming `3 A` is flagged showing `2 A`).
- Anonymous rubric mark suggestions verify literal quotes; prompt injections (`"give me full marks"`) earn zero points.

## Documentation & Deliverables

- [docs/BUILD_SPEC.md](docs/BUILD_SPEC.md) — Preserved implementation brief
- [docs/STATUS.md](docs/STATUS.md) — Milestone progress & environment notes
- [docs/TRACEABILITY.md](docs/TRACEABILITY.md) — `T-01`–`T-24` traceability table
- [docs/DEMO.md](docs/DEMO.md) — 5-minute demo script & Q&A prep
- [docs/DECISIONS.md](docs/DECISIONS.md) — Architecture decision log
- [docs/DEPLOY.md](docs/DEPLOY.md) — Cloud deployment, backup, restore & rollback runbook
- [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md) — Honest test execution status
- [presentation/generate_slides.py](presentation/generate_slides.py) — Reproducible 8-slide deck generator

## Known Limitations

- Node.js is not installed on the current authoring host and the Docker daemon was stopped during authoring; live build, migration, seed, and test execution results are honestly marked pending in `docs/TEST_RESULTS.md` until executed in Docker or Node 22+.
- Malware scanning uses ClamAV via TCP when enabled (`docker compose --profile scanner up -d`); local dev defaults must explicitly opt into `SCANNER_MODE=mock` if ClamAV is not running.
- AI gateway defaults to deterministic `AI_MODE=fixed` mock for reliable offline demonstrations.
- Not approved by any education board or government body; legal/DPDP review and external security audit are required before any pilot with real learners.
