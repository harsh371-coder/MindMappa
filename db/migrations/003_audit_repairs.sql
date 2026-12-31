-- Migration 003: Additive Audit Repairs (reproducible, reversible, zero data loss)
-- 1. Preserve full mark history while guaranteeing exactly ONE effective confirmed mark per (response, rubric_point)
ALTER TABLE mark
  ADD COLUMN IF NOT EXISTS superseded_at timestamptz,
  ADD COLUMN IF NOT EXISTS superseded_by uuid REFERENCES app_user(id);

-- Backfill confirmed code mark rows for any auto-marked responses missing them
INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, confirmed_at, created_by, updated_by)
SELECT r.organization_id, r.id, 'total', COALESCE(r.auto_marks, 0), 'code', COALESCE(r.answered_at, now()), r.created_by, r.updated_by
FROM response r
JOIN attempt a ON a.id = r.attempt_id
WHERE r.auto_marks IS NOT NULL
  AND a.status IN ('submitted', 'marked', 'released')
  AND NOT EXISTS (
    SELECT 1 FROM mark m
    WHERE m.response_id = r.id AND m.rubric_point_id = 'total' AND m.confirmed_at IS NOT NULL
  );

-- Deduplicate any pre-existing multiple confirmed marks keeping the latest
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY response_id, rubric_point_id ORDER BY confirmed_at DESC, created_at DESC, id DESC) AS rn
  FROM mark
  WHERE confirmed_at IS NOT NULL AND superseded_at IS NULL
)
UPDATE mark m
SET superseded_at = now()
FROM ranked r
WHERE m.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mark_effective_unique
  ON mark (response_id, rubric_point_id)
  WHERE confirmed_at IS NOT NULL AND superseded_at IS NULL;

-- 2. Assignment tracking & target linkage
ALTER TABLE assignment
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed'));

-- 3. Track manual lesson plans persistently
ALTER TABLE lesson_plan
  ADD COLUMN IF NOT EXISTS is_manual boolean NOT NULL DEFAULT false;

-- 4. Attempt timeout tracking
ALTER TABLE attempt
  ADD COLUMN IF NOT EXISTS completed_by_timeout boolean NOT NULL DEFAULT false;
