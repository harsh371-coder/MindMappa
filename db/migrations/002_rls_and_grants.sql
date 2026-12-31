-- Migration 002: Row-Level Security (fail-closed) & Least-Privilege App Role
-- Every tenant-scoped table forces RLS using transaction-local app.current_org_id.

-- Non-owner, non-bypass app role (password set by migrate runner if APP_DB_PASSWORD env provided)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_app') THEN
    CREATE ROLE ai_app LOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD 'local_dev_app_pw_change_me';
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO ai_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ai_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ai_app;

-- audit_event is APPEND-ONLY for ai_app (INSERT + scoped SELECT only)
REVOKE UPDATE, DELETE, TRUNCATE ON audit_event FROM ai_app;
GRANT SELECT, INSERT ON audit_event TO ai_app;

-- schema_migration is read-only for ai_app
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migration FROM ai_app;

-- SECURITY DEFINER login lookup (returns only minimal auth records across tenants by email)
CREATE OR REPLACE FUNCTION auth_lookup_users_by_email(p_email text)
RETURNS TABLE (
  id uuid,
  organization_id uuid,
  organization_name text,
  organization_slug text,
  email citext,
  full_name text,
  password_hash text,
  roles text[],
  status text,
  failed_login_attempts integer,
  locked_until timestamptz,
  preferred_language text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id, u.organization_id, o.name, o.slug, u.email, u.full_name, u.password_hash,
         u.roles, u.status, u.failed_login_attempts, u.locked_until, u.preferred_language
  FROM app_user u
  JOIN organization o ON o.id = u.organization_id
  WHERE lower(u.email::text) = lower(p_email)
    AND o.status = 'active';
$$;
REVOKE ALL ON FUNCTION auth_lookup_users_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_lookup_users_by_email(text) TO ai_app;

-- SECURITY DEFINER session lookup by token_hash (resolves org_id safely from opaque random cookie)
CREATE OR REPLACE FUNCTION auth_lookup_session(p_token_hash text)
RETURNS TABLE (
  session_id uuid,
  organization_id uuid,
  user_id uuid,
  csrf_token text,
  expires_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, organization_id, user_id, csrf_token, expires_at, revoked_at
  FROM user_session
  WHERE token_hash = p_token_hash
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION auth_lookup_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_lookup_session(text) TO ai_app;

-- SECURITY DEFINER share link lookup (public hashed token resolution only)
CREATE OR REPLACE FUNCTION lookup_share_link_by_hash(p_token_hash text)
RETURNS TABLE (
  id uuid,
  organization_id uuid,
  enrolment_id uuid,
  skill_ids jsonb,
  expires_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, organization_id, enrolment_id, skill_ids, expires_at, revoked_at
  FROM share_link
  WHERE token_hash = p_token_hash
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION lookup_share_link_by_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lookup_share_link_by_hash(text) TO ai_app;

-- SECURITY DEFINER job claim helper for background workers (returns org_id safely using SKIP LOCKED)
CREATE OR REPLACE FUNCTION claim_next_job(p_worker_id text, p_lease_seconds integer DEFAULT 120)
RETURNS TABLE (
  id uuid,
  organization_id uuid,
  kind text,
  payload jsonb,
  attempts integer,
  max_attempts integer,
  created_by uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH next_job AS (
    SELECT j.id
    FROM job j
    WHERE (j.status = 'queued' AND j.run_after <= now())
       OR (j.status = 'leased' AND j.leased_until < now())
    ORDER BY j.run_after ASC, j.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE job j
  SET status = 'leased',
      leased_by = p_worker_id,
      leased_until = now() + make_interval(secs => p_lease_seconds),
      attempts = j.attempts + 1,
      updated_at = now()
  FROM next_job
  WHERE j.id = next_job.id
  RETURNING j.id, j.organization_id, j.kind, j.payload, j.attempts, j.max_attempts, j.created_by;
END;
$$;
REVOKE ALL ON FUNCTION claim_next_job(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_next_job(text, integer) TO ai_app;

-- Force RLS on organization itself (tenant can only see its own org row)
ALTER TABLE organization ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON organization;
CREATE POLICY org_isolation ON organization
  USING (id = NULLIF(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- Force RLS on every tenant-scoped table (fail closed when app.current_org_id is unset)
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'app_user', 'user_session', 'class_group', 'enrolment', 'teacher_assignment',
    'programme', 'guardian_consent', 'competency', 'competency_edge', 'misconception',
    'content_source', 'item', 'item_option', 'review_decision', 'blueprint',
    'assessment', 'assessment_item', 'attempt', 'response', 'mark',
    'learner_misconception', 'decision_history', 'practice_set', 'practice_item',
    'assignment', 'mastery_state', 'mastery_event', 'experiment', 'experiment_version',
    'lab_run', 'lab_observation', 'lab_notebook', 'lesson_plan', 'lesson_plan_version',
    'lesson_plan_source', 'skill', 'rubric_version', 'skill_submission', 'evidence_file',
    'skill_score', 'share_link', 'career_path', 'path_skill', 'guidance_consent',
    'guidance_plan', 'counsellor_note', 'job', 'daily_budget', 'ai_call',
    'idempotency_key', 'audit_event'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (organization_id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END
$$;
