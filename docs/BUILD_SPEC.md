# Academic Intelligence | AIC-2027-P02 — Build Specification

> Preserved copy of the implementation brief requirements (internal reference; do not include credentials, real student data, or third-party copyrighted content).

## Outcome & Priorities

A teacher should answer three questions in seconds:
1. Which idea is causing trouble?
2. What evidence supports that?
3. Did the chosen intervention help?

Non-negotiables: teacher's final say on marks and mastery, reviewed content only, units and limits on all experiments, and learner privacy. No homework chatbot, intelligence labels, disability diagnosis, student rankings, ERP, advertising, or automatic certification.

## Priority Tiers

- **P0 (release gate)**: Accounts, CSV roster, class permissions & tenant isolation (PostgreSQL RLS), six electricity competencies (`PHY10-ELE-01..06`), 40+ reviewed items, objective diagnostic (8 items, 15 min), class view by idea, BKT mastery & override, practice in threes, Ohm's law notebook & teacher review, source-grounded AI lesson planner with validation & fallback, re-test & progress report, minimum blueprint validation, anonymous rubric suggestion validation & manual marking, all 12 screens (`AC-S1..AC-S12`) states, and all P0 tests (`T-01..T-17`, `T-21`, `T-22`).
- **P1 (expansion)**: Full assessment builder & short answers, item analysis, SkillProof vocational verification, CareerPath guidance, progress cards, English/Hindi/Marathi UI, two reviewed chemistry labs (acid-base titration & solution dilution), `T-18`, `T-19`, `T-20`, `T-23`, `T-24`.
- **P2 (optional)**: Measured comparison of BKT vs weighted average on identical events, documented in `docs/decisions/`.

## Build Sequence (M1–M7)

- **M1**: Monorepo scaffold, PostgreSQL schema + RLS, auth + negative permission tests, idempotent seed, isolated second tenant.
- **M2**: Vertical slice — answer 4 questions on 1 competency, mark, update BKT mastery, detect repeated misconception, inspect as teacher, assign practice.
- **M3**: Full 38-learner class (10-B), timed 8-item diagnostic, answer recovery/outbox, release, group assignment, LearnMap, targeted practice.
- **M4**: LabVerse Ohm's law + chemistry labs, reviewed notebook, delayed re-test, comparison report, teacher follow-up.
- **M5**: TeachPilot AI planner, AI gateway mock/live modes, review queue, marking safeguards, failure modes, P0 suite.
- **M6**: P1 modules (SkillProof, CareerPath, i18n EN/HI/MR, item analysis, full builder), accessibility & load tests.
- **M7**: Clean setup scripts, Docker Compose, deploy manifest & runbook, reproducible 8-slide deck, final README & evidence index.

## Key Numerical Contracts

- **BKT (`AC-M5`)**: `prior=0.30, learn=0.15, guess=0.20, slip=0.10`. C, W, C, C → `0.710, 0.349, 0.751, 0.942`. `mastered` requires `P >= 0.90 && count >= 4 && kinds >= 2`. Older than 120 days → `check_again`.
- **Misconceptions (`AC-M1`)**: Ignore `< 3 s` for evidence (still saved & marked). `0..3600 s`. `suspected` when `chances >= 2 && shown/chances >= 0.60`. Resolved when latest 3 eligible chances are all correct.
- **LabVerse (`AC-M2`)**: Ohm's law `I = V/R`, `R=10 Ω`, `25 °C`, `0..6 V` step `0.5`, `5..100 Ω`, SD 2%, precision `0.01 A`. Reference `V=[1,2,3,4,5], I=[0.10,0.21,0.29,0.41,0.50]` → `Σ(VI)=5.53, Σ(I²)=0.5563, R=9.94 Ω` (~0.6% deviation). Titration `25.0 mL` acid, base `[24.4,24.5,24.6] mL` at `0.100 M` → mean `24.5 mL`, `0.098 M`.
- **TeachPilot (`AC-M3`)**: 20–120 min, 1–3 competencies, EN/HI/MR, optional note `<= 300` chars. No source → no model call. Drift `<= 5` adjusts practice segment. Recompute calculations (`V=6, R=3 → I=2 A`). Daily INR budget warn 80%, block 100%.
- **ExamIQ (`AC-M4`)**: Blueprint `ELE-01 [3,3,0], ELE-02 [3,4,3], ELE-03 [2,4,3]`, totals `8/11/6 = 25`. Numeric tolerance `|converted - key| <= tol`. Item analysis: `15/38 = 0.39`, `(8-1)/10 = 0.70`.
- **SkillProof (`AC-M6`)**: Weights `[30,30,25,15]`, score `>= 70` AND safety `>= 3`. `[4,3,4,2] → 85.0 verified`; `[2,4,4,4] → 85.0 not_yet`.
- **CareerPath (`AC-M7`)**: `>= 5` reviewed paths across `>= 3` fields. Weights `[3,3,2,3,1]`, evidence `[1,1,0.5,0,0]` → `7/12 = 58%`. Zero demographic fields.

## Required Screens

`AC-S1 /classes/:id`, `AC-S2 /practice/:id`, `AC-S3 /labs/:run`, `AC-S4 /assessments/new`, `AC-S5 /assessments/:id/mark`, `AC-S6 /skills/review`, `AC-S7 /classes/:id/report`, `AC-S8 /review` & `/admin`, `AC-S9 /planner`, `AC-S10 /notebooks/:id`, `AC-S11 /learn`, `AC-S12 /explore` & `/sessions`. Plus login/logout, test attempt, results, assignments, skill upload, audit view, share link view, 403/404.

## Acceptance Tests

`T-01`..`T-24` as specified in Section 17 of the PRD (see `docs/TRACEABILITY.md`).
