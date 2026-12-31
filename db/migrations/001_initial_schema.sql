-- Migration 001: Academic Intelligence Core Schema (AIC-2027-P02)
-- PostgreSQL 16+

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS schema_migration (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- Tenants
CREATE TABLE organization (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  settings jsonb NOT NULL DEFAULT '{"session_hours": 10, "ai_daily_limit_inr": 50, "mastery_threshold": 0.90, "min_evidence_count": 4, "min_evidence_kinds": 2, "stale_days": 120}'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
  is_demo boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Users
CREATE TABLE app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  email citext NOT NULL,
  full_name text NOT NULL,
  password_hash text NOT NULL,
  roles text[] NOT NULL CHECK (cardinality(roles) >= 1),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'disabled')),
  failed_login_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  preferred_language text NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'hi', 'mr')),
  is_demo boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, email)
);
CREATE INDEX idx_app_user_org_email ON app_user (organization_id, email);

-- Sessions
CREATE TABLE user_session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  csrf_token text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_session_user ON user_session (organization_id, user_id);

-- Classes & Enrolments
CREATE TABLE class_group (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  display_id text NOT NULL,
  name text NOT NULL,
  grade text NOT NULL,
  section text NOT NULL,
  academic_year text NOT NULL DEFAULT '2026-27',
  roster_refreshed_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, display_id)
);

CREATE TABLE enrolment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  class_id uuid NOT NULL REFERENCES class_group(id) ON DELETE CASCADE,
  learner_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  roll_number integer NOT NULL,
  display_code text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'transferred', 'archived')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (class_id, learner_id),
  UNIQUE (class_id, roll_number)
);
CREATE INDEX idx_enrolment_org_class ON enrolment (organization_id, class_id);

CREATE TABLE teacher_assignment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  class_id uuid NOT NULL REFERENCES class_group(id) ON DELETE CASCADE,
  teacher_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  subject text NOT NULL DEFAULT 'Physics',
  is_second_marker boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (class_id, teacher_id, subject)
);

CREATE TABLE programme (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  name text NOT NULL,
  trainer_id uuid NOT NULL REFERENCES app_user(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code)
);

CREATE TABLE guardian_consent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  learner_id uuid NOT NULL REFERENCES app_user(id),
  encrypted_contact text,
  status text NOT NULL CHECK (status IN ('pending', 'granted', 'withdrawn', 'expired')),
  granted_at timestamptz,
  valid_until timestamptz,
  withdrawn_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, learner_id)
);

-- Curriculum & Misconceptions
CREATE TABLE competency (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  unit text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  order_index integer NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code)
);

CREATE TABLE competency_edge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  from_competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  to_competency_id uuid NOT NULL REFERENCES competency(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (from_competency_id, to_competency_id),
  CHECK (from_competency_id <> to_competency_id)
);

CREATE TABLE misconception (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  unit text NOT NULL,
  competency_id uuid NOT NULL REFERENCES competency(id),
  title text NOT NULL,
  learner_prompt text NOT NULL,
  linked_activity_label text NOT NULL,
  linked_activity_kind text NOT NULL CHECK (linked_activity_kind IN ('lab', 'practice')),
  linked_activity_ref text NOT NULL,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('draft', 'in_review', 'approved', 'retired')),
  review_label text NOT NULL DEFAULT 'Simulated demo approval',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code)
);

-- Approved Source Library (TeachPilot grounding)
CREATE TABLE content_source (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  competency_id uuid NOT NULL REFERENCES competency(id),
  title text NOT NULL,
  page_ref text NOT NULL,
  passage text NOT NULL,
  origin_note text NOT NULL DEFAULT 'Original project note (not third-party textbook)',
  author_id uuid REFERENCES app_user(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'returned', 'retired')),
  review_comment text,
  retired_at timestamptz,
  reviewed_by uuid REFERENCES app_user(id),
  reviewed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code, version)
);

-- Question Bank
CREATE TABLE item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  display_id text NOT NULL,
  competency_id uuid NOT NULL REFERENCES competency(id),
  kind text NOT NULL CHECK (kind IN ('choice', 'numeric', 'short_text')),
  stem text NOT NULL,
  difficulty text NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  max_marks numeric(4,1) NOT NULL CHECK (max_marks > 0),
  numeric_key numeric(12,4),
  tolerance numeric(12,4),
  unit text,
  hints jsonb NOT NULL DEFAULT '[]'::jsonb,
  worked_rationale text NOT NULL,
  rubric_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_ref text NOT NULL DEFAULT 'S-14',
  author_id uuid REFERENCES app_user(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'returned', 'retired')),
  review_comment text,
  review_label text NOT NULL DEFAULT 'Simulated demo approval',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, display_id)
);
CREATE INDEX idx_item_lookup ON item (organization_id, competency_id, difficulty, status);

CREATE TABLE item_option (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  item_id uuid NOT NULL REFERENCES item(id) ON DELETE CASCADE,
  label text NOT NULL,
  body text NOT NULL,
  is_correct boolean NOT NULL DEFAULT false,
  misconception_id uuid REFERENCES misconception(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (item_id, label)
);

CREATE TABLE review_decision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  object_type text NOT NULL CHECK (object_type IN ('item', 'content_source', 'experiment_version', 'lesson_plan', 'misconception')),
  object_id uuid NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES app_user(id),
  decision text NOT NULL CHECK (decision IN ('approved', 'returned', 'retired')),
  comment text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

-- Blueprints & Assessments
CREATE TABLE blueprint (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  name text NOT NULL,
  unit text NOT NULL,
  cells jsonb NOT NULL,
  total_marks numeric(5,1) NOT NULL CHECK (total_marks > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code)
);

CREATE TABLE assessment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  display_id text NOT NULL,
  class_id uuid NOT NULL REFERENCES class_group(id),
  blueprint_id uuid REFERENCES blueprint(id),
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'unit_test' CHECK (kind IN ('diagnostic', 'unit_test', 'retest')),
  opens_at timestamptz NOT NULL,
  duration_min integer NOT NULL CHECK (duration_min BETWEEN 5 AND 180),
  negative_marks numeric(4,2) NOT NULL DEFAULT 0,
  partial_marks boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed', 'released')),
  override_reason text,
  published_at timestamptz,
  released_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, display_id)
);

CREATE TABLE assessment_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  assessment_id uuid NOT NULL REFERENCES assessment(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES item(id),
  position integer NOT NULL,
  marks numeric(4,1) NOT NULL CHECK (marks > 0),
  cancelled boolean NOT NULL DEFAULT false,
  cancel_reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (assessment_id, item_id),
  UNIQUE (assessment_id, position)
);

CREATE TABLE attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  assessment_id uuid NOT NULL REFERENCES assessment(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  extra_time_min integer NOT NULL DEFAULT 0,
  extra_time_reason text,
  device_version integer NOT NULL DEFAULT 1,
  device_token text,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'marked', 'released')),
  submitted_at timestamptz,
  score numeric(6,2) NOT NULL DEFAULT 0,
  max_score numeric(6,2) NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (assessment_id, enrolment_id),
  CHECK (ends_at > started_at)
);

CREATE TABLE response (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  attempt_id uuid NOT NULL REFERENCES attempt(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES item(id),
  answer jsonb NOT NULL DEFAULT '{}'::jsonb,
  answered_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz NOT NULL DEFAULT now(),
  late_sync boolean NOT NULL DEFAULT false,
  flagged boolean NOT NULL DEFAULT false,
  time_spent_s integer NOT NULL DEFAULT 0 CHECK (time_spent_s BETWEEN 0 AND 3600),
  counts_as_evidence boolean NOT NULL DEFAULT true,
  is_correct boolean,
  auto_marks numeric(5,2),
  chosen_misconception_id uuid REFERENCES misconception(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (attempt_id, item_id)
);
CREATE INDEX idx_response_attempt ON response (attempt_id);

CREATE TABLE mark (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  response_id uuid NOT NULL REFERENCES response(id) ON DELETE CASCADE,
  rubric_point_id text NOT NULL DEFAULT 'total',
  value numeric(5,2) NOT NULL CHECK (value >= 0),
  source text NOT NULL CHECK (source IN ('code', 'model', 'teacher')),
  met text CHECK (met IN ('yes', 'partly', 'no')),
  quote text,
  comment text,
  ai_suggested_value numeric(5,2),
  confirmed_by uuid REFERENCES app_user(id),
  confirmed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);
CREATE INDEX idx_mark_response ON mark (response_id);

-- Diagnosis, Practice & Assignments
CREATE TABLE learner_misconception (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  misconception_id uuid NOT NULL REFERENCES misconception(id),
  chances integer NOT NULL DEFAULT 0,
  shown integer NOT NULL DEFAULT 0,
  evidence_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  recent_outcomes jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'none' CHECK (status IN ('none', 'watching', 'suspected', 'confirmed', 'rejected', 'deferred', 'resolved')),
  decided_by uuid REFERENCES app_user(id),
  decided_at timestamptz,
  decision_note text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (enrolment_id, misconception_id)
);
CREATE INDEX idx_lm_status ON learner_misconception (organization_id, misconception_id, status);

CREATE TABLE decision_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  learner_misconception_id uuid NOT NULL REFERENCES learner_misconception(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES app_user(id),
  from_status text NOT NULL,
  to_status text NOT NULL,
  note text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

CREATE TABLE practice_set (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  competency_id uuid REFERENCES competency(id),
  reason text NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 5),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired')),
  expires_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

CREATE TABLE practice_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  practice_set_id uuid NOT NULL REFERENCES practice_set(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES item(id),
  position integer NOT NULL,
  answer jsonb,
  is_correct boolean,
  hints_used integer NOT NULL DEFAULT 0,
  time_spent_s integer,
  answered_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (practice_set_id, item_id),
  UNIQUE (practice_set_id, position)
);

CREATE TABLE assignment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  class_id uuid NOT NULL REFERENCES class_group(id) ON DELETE CASCADE,
  title text NOT NULL,
  activity_type text NOT NULL CHECK (activity_type IN ('lab', 'practice', 'assessment', 'small_group')),
  ref_id text,
  misconception_id uuid REFERENCES misconception(id),
  target_enrolment_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  due_at timestamptz NOT NULL,
  instructions text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

-- Mastery (LearnMap BKT)
CREATE TABLE mastery_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id),
  p_known numeric(10,6) NOT NULL DEFAULT 0.300000 CHECK (p_known BETWEEN 0 AND 1),
  evidence_count integer NOT NULL DEFAULT 0 CHECK (evidence_count >= 0),
  evidence_kinds integer NOT NULL DEFAULT 0 CHECK (evidence_kinds >= 0),
  activity_kinds jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'developing', 'nearly_there', 'mastered')),
  last_evidence_at timestamptz,
  override_status text CHECK (override_status IN ('not_started', 'developing', 'nearly_there', 'mastered')),
  override_reason text,
  override_by uuid REFERENCES app_user(id),
  override_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (enrolment_id, competency_id)
);
CREATE INDEX idx_mastery_state_group ON mastery_state (organization_id, competency_id, status);

CREATE TABLE mastery_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  source_event_id text NOT NULL,
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  competency_id uuid NOT NULL REFERENCES competency(id),
  source_kind text NOT NULL,
  is_binary boolean NOT NULL DEFAULT true,
  is_correct boolean,
  p_before numeric(10,6) NOT NULL,
  p_after numeric(10,6) NOT NULL,
  param_version text NOT NULL DEFAULT 'bkt-v1',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, source_event_id)
);
CREATE INDEX idx_mastery_event_replay ON mastery_event (enrolment_id, competency_id, occurred_at, id);

-- LabVerse
CREATE TABLE experiment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  subject text NOT NULL CHECK (subject IN ('physics', 'chemistry')),
  title text NOT NULL,
  competency_id uuid REFERENCES competency(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code)
);

CREATE TABLE experiment_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  experiment_id uuid NOT NULL REFERENCES experiment(id) ON DELETE CASCADE,
  version_label text NOT NULL,
  equation_id text NOT NULL,
  aim text NOT NULL,
  config jsonb NOT NULL,
  safety_notice text NOT NULL,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('draft', 'in_review', 'approved', 'returned', 'retired')),
  review_comment text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (experiment_id, version_label)
);

CREATE TABLE lab_run (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  experiment_version_id uuid NOT NULL REFERENCES experiment_version(id),
  seed bigint NOT NULL,
  is_reference boolean NOT NULL DEFAULT false,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  prediction text,
  conclusion text,
  result_value numeric(12,4),
  result_unit text,
  computed_slope numeric(12,4),
  deviation_pct numeric(8,3),
  duplicate_flag boolean NOT NULL DEFAULT false,
  review_status text NOT NULL DEFAULT 'open' CHECK (review_status IN ('open', 'submitted', 'returned', 'accepted')),
  submitted_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

CREATE TABLE lab_observation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  run_id uuid NOT NULL REFERENCES lab_run(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  control_value numeric(12,4) NOT NULL,
  control_unit text NOT NULL,
  result_value numeric(12,4) NOT NULL,
  result_unit text NOT NULL,
  meter_a2_value numeric(12,4),
  label_text text,
  undone boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (run_id, seq)
);

CREATE TABLE lab_notebook (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  run_id uuid NOT NULL UNIQUE REFERENCES lab_run(id) ON DELETE CASCADE,
  review_status text NOT NULL DEFAULT 'open' CHECK (review_status IN ('open', 'submitted', 'returned', 'accepted')),
  reviewer_id uuid REFERENCES app_user(id),
  comment text,
  reviewed_at timestamptz,
  guiding_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

-- TeachPilot Lesson Plans
CREATE TABLE lesson_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  class_id uuid NOT NULL REFERENCES class_group(id),
  title text NOT NULL,
  competency_ids jsonb NOT NULL,
  duration_min integer NOT NULL CHECK (duration_min BETWEEN 20 AND 120),
  resources jsonb NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'hi', 'mr')),
  teacher_note text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'shared_pending', 'shared')),
  uses_class_evidence boolean NOT NULL DEFAULT true,
  ai_mode text NOT NULL DEFAULT 'mock',
  approved_by uuid REFERENCES app_user(id),
  approved_at timestamptz,
  reflection text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

CREATE TABLE lesson_plan_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  lesson_plan_id uuid NOT NULL REFERENCES lesson_plan(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  parts jsonb NOT NULL,
  total_min integer NOT NULL,
  adjusted boolean NOT NULL DEFAULT false,
  adjustment_note text,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_prompt_version text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (lesson_plan_id, version_number)
);

CREATE TABLE lesson_plan_source (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  lesson_plan_id uuid NOT NULL REFERENCES lesson_plan(id) ON DELETE CASCADE,
  content_source_id uuid NOT NULL REFERENCES content_source(id),
  source_code text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (lesson_plan_id, content_source_id)
);

-- SkillProof (AC-M6)
CREATE TABLE skill (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  title text NOT NULL,
  programme_id uuid REFERENCES programme(id),
  requires_supervision boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code)
);

CREATE TABLE rubric_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  skill_id uuid NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
  version_label text NOT NULL,
  criteria jsonb NOT NULL,
  pass_threshold numeric(5,2) NOT NULL DEFAULT 70.00,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('draft', 'approved', 'retired')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (skill_id, version_label)
);

CREATE TABLE skill_submission (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES skill(id),
  rubric_version_id uuid NOT NULL REFERENCES rubric_version(id),
  context_note text NOT NULL,
  performed_on date NOT NULL,
  supervised_by uuid REFERENCES app_user(id),
  conflict_declared boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'evidence_requested', 'verified', 'not_yet')),
  total_score numeric(5,2),
  feedback text,
  assessor_id uuid REFERENCES app_user(id),
  assessor_name_snapshot text,
  assessed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

CREATE TABLE evidence_file (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  skill_submission_id uuid NOT NULL REFERENCES skill_submission(id) ON DELETE CASCADE,
  storage_key text NOT NULL,
  original_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256_hash text NOT NULL,
  duplicate_warning boolean NOT NULL DEFAULT false,
  scan_status text NOT NULL DEFAULT 'clean' CHECK (scan_status IN ('pending', 'clean', 'quarantined', 'rejected')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

CREATE TABLE skill_score (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  skill_submission_id uuid NOT NULL REFERENCES skill_submission(id) ON DELETE CASCADE,
  criterion_id text NOT NULL,
  level integer NOT NULL CHECK (level BETWEEN 0 AND 4),
  weight numeric(5,2) NOT NULL,
  points numeric(5,2) NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (skill_submission_id, criterion_id)
);

CREATE TABLE share_link (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  skill_ids jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

-- CareerPath (AC-M7) — zero demographic fields
CREATE TABLE career_path (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  code text NOT NULL,
  title text NOT NULL,
  field text NOT NULL,
  summary text NOT NULL,
  official_link text,
  link_checked_at date,
  reviewed_by uuid REFERENCES app_user(id),
  reviewed_at date NOT NULL,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('draft', 'approved', 'needs_review', 'retired')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, code)
);

CREATE TABLE path_skill (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  career_path_id uuid NOT NULL REFERENCES career_path(id) ON DELETE CASCADE,
  skill_key text NOT NULL,
  skill_label text NOT NULL,
  importance integer NOT NULL CHECK (importance BETWEEN 1 AND 5),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (career_path_id, skill_key)
);

CREATE TABLE guidance_consent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  counsellor_id uuid REFERENCES app_user(id),
  scope text[] NOT NULL DEFAULT ARRAY['skills', 'interests']::text[],
  given_by text NOT NULL CHECK (given_by IN ('learner', 'guardian', 'both')),
  valid_until timestamptz NOT NULL,
  withdrawn_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

CREATE TABLE guidance_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  counsellor_id uuid REFERENCES app_user(id),
  interests jsonb NOT NULL DEFAULT '[]'::jsonb,
  hidden_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  saved_path_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  next_steps text NOT NULL DEFAULT '',
  learner_agreed boolean NOT NULL DEFAULT false,
  counsellor_agreed boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'meeting_requested', 'active')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (enrolment_id)
);

CREATE TABLE counsellor_note (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  enrolment_id uuid NOT NULL REFERENCES enrolment(id) ON DELETE CASCADE,
  counsellor_id uuid NOT NULL REFERENCES app_user(id),
  encrypted_body text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid
);

-- Infrastructure: Jobs, AI Audit, Budget, Idempotency, Audit
CREATE TABLE job (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  kind text NOT NULL,
  payload jsonb NOT NULL,
  result jsonb,
  error_message text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'leased', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  run_after timestamptz NOT NULL DEFAULT now(),
  leased_until timestamptz,
  leased_by text,
  dedupe_key text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, dedupe_key)
);
CREATE INDEX idx_job_claim ON job (status, run_after);

CREATE TABLE daily_budget (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  budget_date date NOT NULL,
  limit_paise integer NOT NULL,
  reserved_paise integer NOT NULL DEFAULT 0,
  spent_paise integer NOT NULL DEFAULT 0,
  warned_80 boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, budget_date)
);

CREATE TABLE ai_call (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  actor_id uuid,
  task text NOT NULL,
  mode text NOT NULL,
  model text NOT NULL,
  prompt_version text NOT NULL,
  safe_payload jsonb NOT NULL,
  raw_output jsonb,
  validation_status text NOT NULL,
  validation_issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  tokens_in integer NOT NULL DEFAULT 0,
  tokens_out integer NOT NULL DEFAULT 0,
  cost_paise integer NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  human_decision text,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_ai_call_org ON ai_call (organization_id, created_at DESC);

CREATE TABLE idempotency_key (
  organization_id uuid NOT NULL REFERENCES organization(id),
  idem_key text NOT NULL,
  actor_id uuid NOT NULL,
  operation text NOT NULL,
  request_hash text NOT NULL,
  status_code integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  PRIMARY KEY (organization_id, idem_key, operation)
);

CREATE TABLE audit_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organization(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  action text NOT NULL,
  object_type text NOT NULL,
  object_id text,
  before_state jsonb,
  after_state jsonb,
  request_id text NOT NULL
);
CREATE INDEX idx_audit_org_time ON audit_event (organization_id, occurred_at DESC);
CREATE INDEX idx_audit_object ON audit_event (organization_id, object_type, object_id);
