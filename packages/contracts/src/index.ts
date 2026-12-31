import { z } from 'zod';

export const RoleSchema = z.enum([
  'learner',
  'teacher',
  'reviewer',
  'trainer',
  'counsellor',
  'coordinator',
  'admin'
]);
export type Role = z.infer<typeof RoleSchema>;

export const ErrorCodes = {
  INVALID_LOGIN: 'INVALID_LOGIN',
  LOGIN_LOCKED: 'LOGIN_LOCKED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  ALREADY_PUBLISHED: 'ALREADY_PUBLISHED',
  ALREADY_SUBMITTED: 'ALREADY_SUBMITTED',
  NOT_OPEN_YET: 'NOT_OPEN_YET',
  ATTEMPT_CLOSED: 'ATTEMPT_CLOSED',
  OPENED_ON_OTHER_DEVICE: 'OPENED_ON_OTHER_DEVICE',
  BLUEPRINT_MISMATCH: 'BLUEPRINT_MISMATCH',
  UNKNOWN_FILTER: 'UNKNOWN_FILTER',
  DAILY_LIMIT: 'DAILY_LIMIT',
  NO_ITEMS_LEFT: 'NO_ITEMS_LEFT',
  REASON_REQUIRED: 'REASON_REQUIRED',
  PREDICTION_REQUIRED: 'PREDICTION_REQUIRED',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  RESULT_MISMATCH: 'RESULT_MISMATCH',
  NO_APPROVED_SOURCE: 'NO_APPROVED_SOURCE',
  DAILY_AI_LIMIT: 'DAILY_AI_LIMIT',
  AI_UNAVAILABLE: 'AI_UNAVAILABLE',
  CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  CYCLE_DETECTED: 'CYCLE_DETECTED',
  INVALID_FILE: 'INVALID_FILE',
  RATE_LIMITED: 'RATE_LIMITED',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  VALIDATION_ERROR: 'VALIDATION_ERROR'
} as const;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.array(z.object({ name: z.string(), problem: z.string() })).optional(),
    request_id: z.string()
  })
});
export type ApiErrorBody = z.infer<typeof ApiErrorSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(255)
});

export const PublishAssessmentSchema = z.object({
  class_id: z.string().uuid(),
  opens_at: z.string().datetime({ offset: true }),
  duration_min: z.number().int().min(5).max(180),
  override_reason: z.string().trim().min(10).max(500).optional()
});

export const SaveResponseSchema = z.object({
  answer: z.union([
    z.object({ option: z.string().min(1) }),
    z.object({ option_id: z.string().uuid() }),
    z.object({ value: z.number().finite(), unit: z.string().min(1).max(16) }),
    z.object({ text: z.string().max(4000) })
  ]),
  answered_at: z.string().datetime({ offset: true }),
  time_spent_s: z.number().int().min(0).max(3600),
  flagged: z.boolean().optional(),
  device_token: z.string().max(128).optional()
});

export const SaveMarkSchema = z.object({
  rubric_point_id: z.string().min(1).max(64).default('total'),
  value: z.number().min(0).max(100),
  comment: z.string().max(500).optional(),
  action: z.enum(['accept', 'change', 'skip']).default('accept')
});

export const IdeaDecisionSchema = z.object({
  decision: z.enum(['confirm', 'reject', 'defer']),
  note: z.string().max(500).optional(),
  enrolment_ids: z.array(z.string().uuid()).optional()
});

export const CreateAssignmentSchema = z.object({
  class_id: z.string().uuid(),
  title: z.string().trim().min(3).max(200),
  activity_type: z.enum(['lab', 'practice', 'assessment', 'small_group']),
  ref_id: z.string().max(120).optional(),
  misconception_id: z.string().uuid().optional(),
  target_enrolment_ids: z.array(z.string().uuid()).min(1),
  due_at: z.string().datetime({ offset: true }),
  instructions: z.string().max(1000).optional()
});

export const CreatePracticeSetSchema = z.object({
  enrolment_id: z.string().uuid(),
  competency_id: z.string().uuid().optional(),
  size: z.number().int().min(1).max(5).default(3)
});

export const MasteryOverrideSchema = z.object({
  status: z.enum(['not_started', 'developing', 'nearly_there', 'mastered']),
  reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500)
});

export const CreateLabRunSchema = z.object({
  experiment_code: z.enum(['ohm-law', 'acid-base-titration', 'solution-dilution']).default('ohm-law'),
  resistor_ohm: z.number().min(5).max(100).default(10),
  is_reference: z.boolean().default(false),
  seed: z.number().int().min(1).max(2147483647).optional()
});

export const SavePredictionSchema = z.object({
  prediction: z.string().trim().min(10, 'Prediction must be 10–500 characters').max(500)
});

export const RecordObservationSchema = z.object({
  control_value: z.number().finite(),
  control_unit: z.string().min(1).max(16),
  client_result: z.number().finite(),
  client_unit: z.string().min(1).max(16).optional()
});

export const SubmitLabRunSchema = z.object({
  result_value: z.number().finite(),
  result_unit: z.string().min(1).max(16),
  conclusion: z.string().trim().min(20, 'Conclusion must be 20–1000 characters').max(1000)
});

export const ReviewLabRunSchema = z.object({
  decision: z.enum(['accepted', 'returned']),
  comment: z.string().trim().min(3).max(1000)
});

export const LessonPlanDraftRequestSchema = z.object({
  class_id: z.string().uuid(),
  competency_ids: z.array(z.string().uuid()).min(1).max(3),
  duration_min: z.number().int().min(20).max(120),
  resources: z.array(z.string().min(1).max(64)).min(1),
  language: z.enum(['en', 'hi', 'mr']).default('en'),
  note: z.string().trim().max(300).optional()
});

export const ContentDecisionSchema = z.object({
  object_type: z.enum(['item', 'content_source', 'experiment_version', 'lesson_plan', 'misconception']),
  decision: z.enum(['approved', 'returned', 'retired']),
  comment: z.string().trim().max(500).optional()
});

export const ScoreSkillSubmissionSchema = z.object({
  scores: z.array(z.object({
    criterion_id: z.string().min(1),
    level: z.number().int().min(0).max(4)
  })).min(1),
  feedback: z.string().trim().max(500).optional(),
  conflict_declared: z.boolean().refine((v) => v === true, {
    message: 'Assessor must confirm no self or family conflict of interest'
  }),
  action: z.enum(['score', 'request_evidence']).default('score')
});

export const GuidanceConsentSchema = z.object({
  enrolment_id: z.string().uuid().optional(),
  counsellor_id: z.string().uuid().optional(),
  scope: z.array(z.enum(['skills', 'interests', 'mastery_summary'])).min(1),
  given_by: z.enum(['learner', 'guardian', 'both']),
  valid_until: z.string().datetime({ offset: true }).optional(),
  action: z.enum(['grant', 'withdraw'])
});

export const ClassImportPreviewSchema = z.object({
  csv: z.string().min(1).max(200000),
  confirm: z.boolean().default(false)
});

export const LANG_CODES = ['en', 'hi', 'mr'] as const;
export type LangCode = (typeof LANG_CODES)[number];
