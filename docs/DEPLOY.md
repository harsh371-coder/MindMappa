# Deployment Runbook — Academic Intelligence

## Target Architecture (Stage 1 Demo / Pilot)
- **Web + API container**: Multi-stage non-root image (`Dockerfile`), port `3000`, serves built SPA + `/api/v1/*`.
- **Worker container**: Same image, command `node apps/worker/dist/index.js`.
- **Database**: Managed PostgreSQL 16 (India region `ap-south-1` / Mumbai recommended for pilots).
- **Private Storage**: S3-compatible private bucket with separate public origin for signed downloads.
- **Secrets**: Managed via host secret store (`DATABASE_URL`, `DATABASE_ADMIN_URL`, `SESSION_SECRET`, `FIELD_ENCRYPTION_KEY`, `LLM_API_KEY`, `STORAGE_*`).

## Deploy Steps
1. Build and push container image from tagged commit.
2. Run migration job **before** rolling out app traffic: `node apps/api/dist/db/migrate.js`.
3. Confirm `/health/ready` returns `200 {"status":"ok","db":"connected"}`.
4. Start/roll `academic-intelligence-web` and `academic-intelligence-worker`.
5. Run smoke test: login, `GET /api/v1/classes`, `GET /api/v1/openapi.json`.

## Backups, Restore & Rollback
- Enable daily automated PostgreSQL snapshots + PITR (pilot target: RPO ≤ 1 hour, RTO ≤ 4 hours).
- Rehearse restore into an isolated database before onboarding real learners.
- Rollback: redeploy previous immutable container tag. Additive SQL migrations should preserve backward compatibility.

## Current Host Status
No external cloud hosting credentials or remote repository URLs were supplied. The local Docker Compose setup and `deploy/render.yaml` manifest are ready for deployment once credentials are authorized by the owner.
