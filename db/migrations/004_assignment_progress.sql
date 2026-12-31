-- Migration 004: Per-learner assignment progress & target linkage (strictly additive, fail-closed RLS)
CREATE TABLE IF NOT EXISTS assignment_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  assignment_id uuid NOT NULL REFERENCES assignment(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  lab_run_id uuid REFERENCES lab_run(id) ON DELETE SET NULL,
  practice_set_id uuid REFERENCES practice_set(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed')),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, enrolment_id)
);

CREATE INDEX IF NOT EXISTS idx_assignment_progress_assignment ON assignment_progress (assignment_id);
CREATE INDEX IF NOT EXISTS idx_assignment_progress_enrolment ON assignment_progress (enrolment_id);
CREATE INDEX IF NOT EXISTS idx_assignment_progress_lab_run ON assignment_progress (lab_run_id) WHERE lab_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assignment_progress_practice_set ON assignment_progress (practice_set_id) WHERE practice_set_id IS NOT NULL;

ALTER TABLE assignment_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_progress FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_isolation_assignment_progress ON assignment_progress;
CREATE POLICY org_isolation_assignment_progress ON assignment_progress
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON assignment_progress TO ai_app;
  END IF;
END
$$;
