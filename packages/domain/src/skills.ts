// Pure vocational rubric scoring — Module AC-M6 SkillProof

export interface SkillCriterion {
  criterionId: string;
  label: string;
  weight: number; // percentage summing to 100
  minLevel?: number; // mandatory minimum level (e.g. 3 for safety)
  isSafety?: boolean;
}

export interface SkillRubricScoreInput {
  criterionId: string;
  level: number; // integer 0..4
}

export interface SkillEvaluationResult {
  valid: boolean;
  totalScore: number;
  status: 'verified' | 'not_yet';
  breakdown: Array<{ criterionId: string; label: string; weight: number; level: number; points: number; metMinimum: boolean }>;
  failedMinimums: string[];
  feedbackRequired: boolean;
  validationErrors: string[];
}

export const TWO_WAY_SWITCH_RUBRIC: SkillCriterion[] = [
  { criterionId: 'safety', label: 'Follows the safety checklist', weight: 30, minLevel: 3, isSafety: true },
  { criterionId: 'diagram', label: 'Connections match the diagram', weight: 30 },
  { criterionId: 'function', label: 'Lamp works from both switches', weight: 25 },
  { criterionId: 'neatness', label: 'Neat and labelled', weight: 15 }
];

export function evaluateSkillSubmission(
  criteria: SkillCriterion[],
  scores: SkillRubricScoreInput[],
  feedback: string | null | undefined,
  passThreshold = 70
): SkillEvaluationResult {
  const errors: string[] = [];
  const weightSum = criteria.reduce((s, c) => s + c.weight, 0);
  if (Math.abs(weightSum - 100) > 0.01) {
    errors.push(`Rubric weights must sum to 100 (got ${weightSum}).`);
  }

  const scoreMap = new Map(scores.map((s) => [s.criterionId, s.level]));
  let totalScore = 0;
  let feedbackRequired = false;
  const failedMinimums: string[] = [];
  const breakdown: SkillEvaluationResult['breakdown'] = [];

  for (const c of criteria) {
    const level = scoreMap.get(c.criterionId);
    if (level === undefined || !Number.isInteger(level) || level < 0 || level > 4) {
      errors.push(`Criterion "${c.label}" requires an integer level from 0 to 4.`);
      continue;
    }
    const points = Number(((level / 4) * c.weight).toFixed(2));
    totalScore += points;
    const metMinimum = c.minLevel === undefined || level >= c.minLevel;
    if (!metMinimum) {
      failedMinimums.push(`${c.label} must be at least level ${c.minLevel} (scored ${level})`);
    }
    if (level < 3) {
      feedbackRequired = true;
    }
    breakdown.push({
      criterionId: c.criterionId,
      label: c.label,
      weight: c.weight,
      level,
      points,
      metMinimum
    });
  }

  const trimmedFeedback = (feedback ?? '').trim();
  if (feedbackRequired && (trimmedFeedback.length < 10 || trimmedFeedback.length > 500)) {
    errors.push('Feedback between 10 and 500 characters is required when any criterion is below level 3.');
  }

  totalScore = Number(totalScore.toFixed(2));
  const passed = totalScore >= passThreshold && failedMinimums.length === 0;

  return {
    valid: errors.length === 0,
    totalScore,
    status: passed ? 'verified' : 'not_yet',
    breakdown,
    failedMinimums,
    feedbackRequired,
    validationErrors: errors
  };
}
