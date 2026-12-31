# Test Results — Academic Intelligence (AIC-2027-P02)

Last updated: 2026-12-27

## Honest Execution Summary

**No unexecuted, mocked, or skipped test is reported as passed.** All unit, strict integration, migration, seed, `npm ci`, and `T-24` load results below were actually executed inside Docker against an isolated disposable `postgres-test` (tmpfs) container on 2026-12-27.

| Check | Status | Actual Measured Result |
|---|---|---|
| `npm ci` with clean `package-lock.json` | **PASS** | `200,703` byte lockfile exported & deduplicated; Docker `deps` stage installed `299` packages via `npm ci` cleanly |
| `npm run build` (all 5 workspaces) | **PASS** | `@ai/domain`, `@ai/contracts`, `@ai/api`, `@ai/worker` (`tsc -b`), `@ai/web` (`vite build v6.4.6` — `1659` modules, `2.81 s`) |
| Clean DB migrations `001 → 002 → 003` | **PASS** | Applied `001_initial_schema.sql`, `002_rls_and_grants.sql`, `003_audit_repairs.sql` cleanly on `postgres-test`; additive `003_audit_repairs.sql` applied cleanly on owner's existing `localai_pgdata` volume (data preserved) |
| `seed --scenario=complete` | **PASS** | `38` learners, `48` items, isolated tenant `Deccan Public School, Pune` |
| `npm run test:unit` | **PASS** | `17 / 17` passed (`tests/unit/domain.spec.ts`, `14 ms`, `0` skipped) |
| `npm run test:integration` (`REQUIRE_INTEGRATION=true`) | **PASS** | `10 / 10` passed (`tests/integration/api.spec.ts`, `1.09 s`, `0` skipped) — covers `DEMO_MODE=false` + prod secret guard, `T-07`, `T-08`, undo+re-record same voltage, `T-09` blueprint block, `T-11` DB replay (`0.942`, `4` binary checks, `>= 2` activity kinds incl. `lab_notebook`, `mastered`), `T-12`, `T-13` (asserts `class.access_denied` audit row), `T-14`, `T-16` (all 38 names + roll codes + `teacher_note` scrub), `T-17`, `ELE-01+ELE-06` zero-AI gate, manual plan persistence, grading superseding (`1.0 → 0.5 = 0.5`), premature release block (`422`), `T-21` AI-down fallback + manual mark persistence, `T-22` (`< 5 min` accepted `late_sync: true`, `> 5 min` rejected, deliberate submit immutable), as-of date report (`7→10 Dec: 9→9, 0` vs `7→20 Dec: 9→2, 7`) + CSV parity, `T-18` disguised `.jpg` rejected, SkillProof private file viewer (`nosniff`, trainer/owner only), cross-tenant isolation |
| `T-24` authenticated load test (`tests/load/submit-load.mjs`) | **PASS** | `400 / 400` persisted attempt submits across `20` seeded learners in `2,169 ms` (`<= 60,000 ms`), `0` failures, `0` duplicates, `p50 = 106.5 ms`, `p95 = 130.2 ms` (`< 500 ms`), `p99 = 148.4 ms` |
| Live container health (`app`, `worker`, `postgres`) | **PASS** | `GET http://localhost:3000/health/ready` → `{"status":"ok","db":"connected","ai_mode":"fixed","demo_mode":true}` |
| `npm audit --audit-level=critical` | **FAIL (flagged honestly)** | `12` vulnerabilities (`6` moderate, `3` high, `3` critical — `tinypool` devDep via `vitest`, `@fastify/static`, `react-router`, `zod`). Breaking major upgrades (`vitest@5`, `react-router-dom@7`, `zod@4`, `@fastify/static@11`) were **not** force-applied without owner approval |
| Live LLM provider (`AI_MODE=live`) | **UNVERIFIED** | No `LLM_BASE_URL` / `LLM_API_KEY` configured |
| ClamAV strict scanner (`--profile scanner`) | **NOT RUN** | Optional profile; default local bootstrap uses `SCANNER_MODE=mock` |
| Playwright E2E full authenticated sweep & PPTX regeneration | **NOT RUN** | Playwright Chromium binaries and `python-pptx` are not installed in this container/host; unauthenticated browser inspection performed separately |

## Bugs Caught & Fixed During Live Testing

1. **Duplicate `getNow` import** in `apps/api/src/routes/assessments.ts` (caught by `tsc -b` → fixed).
2. **`as-of` report incremental replay bug** in `apps/api/src/routes/classes.ts` (`statusAt` evaluated all events in one shot with `existingStatus='none'`, returning `'watching'` instead of `'resolved'` → fixed to replay chronologically by sitting batch + `decision_history`, giving exact `9→9, 0` on 10 Dec and `9→2, 7` on 20 Dec).
3. **`T-11` / `T-13` / `parseConfig` test mismatches** in `tests/integration/api.spec.ts` (exported `parseConfig`, asserted `class.access_denied` audit action, checked `evidence_kinds >= 2` with `lab_notebook`, used valid non-default prod encryption key + explicit weak-key rejection check).
4. **Concurrent `POST /api/v1/assessments` `display_id` collision** in `apps/api/src/routes/assessments.ts` (caught by `T-24` load test throwing HTTP `500` on same-millisecond inserts → fixed with `randomToken(4)` suffix).
5. **UTF-8 BOM / duplicate block in exported `package-lock.json`** (caught by JSON validator → deduplicated and verified clean `npm ci` build).
