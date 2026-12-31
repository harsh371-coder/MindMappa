# Architecture & Design Decisions

See individual half-page decision records in `docs/decisions/`.

- [DEC-001: P2 Comparison of BKT vs Weighted Average](decisions/001-p2-bkt-vs-weighted-avg.md)
- **Monolith + Worker**: Single Docker image running Fastify API + built SPA, plus a PostgreSQL `SKIP LOCKED` worker mode (`apps/worker/dist/index.js`). No separate vector DB or GPU needed.
- **Shared `@ai/domain`**: Zero-dependency pure TypeScript library imported by both browser (`apps/web`) and server (`apps/api`) so Ohm's law, units, BKT, blueprint validation, and rubric checks never drift.
- **Fail-Closed RLS**: Non-owner `ai_app` PostgreSQL role with `FORCE ROW LEVEL SECURITY` checking `NULLIF(current_setting('app.current_org_id', true), '')::uuid` on every tenant table.
