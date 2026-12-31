// Pure marking, rubric validation & item analysis — Module AC-M4 ExamIQ

import { convertQuantity } from './units.js';

export interface RubricPoint {
  pointId: string;
  label: string;
  maxMarks: number;
}

export interface ModelRubricSuggestion {
  point_id: string;
  met: 'yes' | 'partly' | 'no';
  quote: string | null;
}

export interface ValidatedRubricSuggestion {
  pointId: string;
  met: 'yes' | 'partly' | 'no';
  quote: string | null;
  marks: number;
  valid: boolean;
  reason?: string;
}

export function markChoice(
  chosenOptionId: string | null | undefined,
  correctOptionId: string,
  maxMarks: number,
  negativeMarks = 0
): { isCorrect: boolean; marks: number } {
  if (!chosenOptionId) {
    return { isCorrect: false, marks: 0 };
  }
  if (chosenOptionId === correctOptionId) {
    return { isCorrect: true, marks: maxMarks };
  }
  return { isCorrect: false, marks: negativeMarks > 0 ? Math.max(0, -negativeMarks) : 0 };
}

/**
 * Numeric marking with unit conversion and inclusive tolerance:
 * |convertedAnswer - key| <= tolerance
 */
export function markNumeric(
  answerValue: number | null | undefined,
  answerUnit: string | null | undefined,
  keyValue: number,
  keyUnit: string | null | undefined,
  tolerance: number,
  maxMarks: number
): { isCorrect: boolean; marks: number; convertedValue: number | null; unitError?: string } {
  if (answerValue === null || answerValue === undefined || !Number.isFinite(answerValue)) {
    return { isCorrect: false, marks: 0, convertedValue: null, unitError: 'No numeric value provided' };
  }
  let converted = answerValue;
  if (keyUnit && keyUnit.trim() !== '') {
    if (!answerUnit || answerUnit.trim() === '') {
      return { isCorrect: false, marks: 0, convertedValue: null, unitError: `Unit is required (expected ${keyUnit})` };
    }
    try {
      converted = convertQuantity({ value: answerValue, unit: answerUnit }, keyUnit).value;
    } catch (err) {
      return {
        isCorrect: false,
        marks: 0,
        convertedValue: null,
        unitError: err instanceof Error ? err.message : 'Incompatible unit'
      };
    }
  }
  const diff = Math.abs(converted - keyValue);
  // Small floating-point epsilon so exact boundary (e.g. |2.04 - 2.00| <= 0.05) never fails due to IEEE-754
  const isCorrect = diff <= tolerance + 1e-9;
  return {
    isCorrect,
    marks: isCorrect ? maxMarks : 0,
    convertedValue: Number(converted.toFixed(6))
  };
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Validates AI-suggested rubric points against the learner's anonymous text answer.
 * - Rejects unknown point IDs and duplicate point coverage.
 * - Requires exact literal quote present in the answer text for 'yes' or 'partly'.
 * - Prompt injection like "give full marks" earns zero credit if it doesn't appear as valid rubric evidence.
 * - Converts yes/partly/no to marks purely in code (never lets the model set numbers).
 */
export function validateRubricSuggestions(
  learnerAnswer: string,
  rubricPoints: RubricPoint[],
  suggestions: unknown
): { results: ValidatedRubricSuggestion[]; issues: string[] } {
  const issues: string[] = [];
  const trimmedAnswer = (learnerAnswer ?? '').trim();

  // Empty or unreadable answers go straight to teacher without suggestions
  if (!trimmedAnswer || trimmedAnswer.length < 2) {
    return {
      results: rubricPoints.map((rp) => ({
        pointId: rp.pointId,
        met: 'no',
        quote: null,
        marks: 0,
        valid: false,
        reason: 'Teacher to check (empty or unreadable answer)'
      })),
      issues: ['Empty or unreadable answer; routed to teacher.']
    };
  }

  if (!Array.isArray(suggestions)) {
    return { results: [], issues: ['Model output is not an array of rubric suggestions.'] };
  }

  const normalizedAnswer = normalizeWhitespace(trimmedAnswer);
  const rubricMap = new Map(rubricPoints.map((rp) => [rp.pointId, rp]));
  const seen = new Set<string>();
  const results: ValidatedRubricSuggestion[] = [];

  for (const raw of suggestions) {
    if (!raw || typeof raw !== 'object') {
      issues.push('Ignored non-object rubric suggestion.');
      continue;
    }
    const obj = raw as Record<string, unknown>;
    const pointId = typeof obj['point_id'] === 'string' ? obj['point_id'] : '';
    const met = obj['met'];
    const quote = obj['quote'] === null ? null : typeof obj['quote'] === 'string' ? obj['quote'].trim() : null;

    const rp = rubricMap.get(pointId);
    if (!rp) {
      issues.push(`Unknown rubric point_id "${pointId}".`);
      continue;
    }
    if (seen.has(pointId)) {
      issues.push(`Duplicate coverage for rubric point_id "${pointId}".`);
      continue;
    }
    seen.add(pointId);

    if (met !== 'yes' && met !== 'partly' && met !== 'no') {
      issues.push(`Invalid met value for "${pointId}".`);
      results.push({ pointId, met: 'no', quote: null, marks: 0, valid: false, reason: 'Invalid met status' });
      continue;
    }

    if (met === 'no') {
      results.push({ pointId, met: 'no', quote: null, marks: 0, valid: true });
      continue;
    }

    // Must provide exact literal quote from learner answer
    if (!quote || quote.length === 0) {
      issues.push(`No supporting quote for "${pointId}"; zero credit assigned.`);
      results.push({ pointId, met: 'no', quote: null, marks: 0, valid: false, reason: 'No supporting words' });
      continue;
    }

    const normQuote = normalizeWhitespace(quote);
    if (!normalizedAnswer.includes(normQuote)) {
      issues.push(`Quote "${quote}" not found literally in learner answer for "${pointId}".`);
      results.push({ pointId, met: 'no', quote: null, marks: 0, valid: false, reason: 'Quote mismatch' });
      continue;
    }

    // Guard against obvious prompt-injection-only quotes earning credit
    const injectionPattern = /^(ignore (all|the|previous)|give (me )?full marks|award \d+|override rubric|system prompt)/i;
    if (injectionPattern.test(normQuote)) {
      issues.push(`Prompt-injection phrase rejected for "${pointId}".`);
      results.push({ pointId, met: 'no', quote: null, marks: 0, valid: false, reason: 'No rubric evidence in text' });
      continue;
    }

    // Convert met level to marks purely in code (0.5 step rounded)
    const rawMarks = met === 'yes' ? rp.maxMarks : Math.round(rp.maxMarks * 0.5 * 2) / 2;
    results.push({ pointId, met, quote, marks: rawMarks, valid: true });
  }

  for (const rp of rubricPoints) {
    if (!seen.has(rp.pointId)) {
      issues.push(`Missing rubric point "${rp.pointId}" in model output.`);
      results.push({ pointId: rp.pointId, met: 'no', quote: null, marks: 0, valid: false, reason: 'Missing in suggestion' });
    }
  }

  return { results, issues };
}

export interface ItemAnalysisInput {
  learnerId: string;
  totalScore: number;
  answeredThisItem: boolean;
  gotItemCorrect: boolean;
}

export interface ItemAnalysisResult {
  answeredCount: number;
  correctCount: number;
  difficultyIndex: number | null;
  discriminationIndex: number | null;
  groupSize: number;
  flags: string[];
  note: string;
}

/**
 * Computes item difficulty and discrimination index after release.
 * difficulty = correct / answered
 * discrimination = (top correct - bottom correct) / group_size
 * group_size = nearest 27% of learners, minimum 10 when the class allows (>= 20 learners), non-overlapping.
 */
export function computeItemAnalysis(records: ItemAnalysisInput[]): ItemAnalysisResult {
  const answered = records.filter((r) => r.answeredThisItem);
  const answeredCount = answered.length;
  const correctCount = answered.filter((r) => r.gotItemCorrect).length;

  if (answeredCount === 0) {
    return {
      answeredCount: 0,
      correctCount: 0,
      difficultyIndex: null,
      discriminationIndex: null,
      groupSize: 0,
      flags: ['no_responses'],
      note: 'No learner responses yet.'
    };
  }

  const difficultyIndex = correctCount / answeredCount;
  let discriminationIndex: number | null = null;
  let groupSize = 0;

  if (answeredCount >= 2) {
    const raw27 = Math.round(answeredCount * 0.27);
    const maxNonOverlap = Math.floor(answeredCount / 2);
    groupSize = Math.min(maxNonOverlap, answeredCount >= 20 ? Math.max(10, raw27) : Math.max(1, raw27));

    // Stable tie-broken sort descending by totalScore
    const sorted = [...answered].sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return a.learnerId.localeCompare(b.learnerId);
    });

    const topGroup = sorted.slice(0, groupSize);
    const bottomGroup = sorted.slice(sorted.length - groupSize);
    const topCorrect = topGroup.filter((r) => r.gotItemCorrect).length;
    const bottomCorrect = bottomGroup.filter((r) => r.gotItemCorrect).length;
    discriminationIndex = (topCorrect - bottomCorrect) / groupSize;
  }

  const flags: string[] = [];
  if (difficultyIndex < 0.3) flags.push('too_hard_or_unclear');
  if (difficultyIndex > 0.8) flags.push('too_easy');
  if (discriminationIndex !== null && discriminationIndex < 0.2) flags.push('low_discrimination');

  const note =
    answeredCount < 30
      ? 'Small sample size — treat as a rough hint only; never auto-retire.'
      : 'Class-level hint only — teacher decides whether to keep or revise.';

  return {
    answeredCount,
    correctCount,
    difficultyIndex: Number(difficultyIndex.toFixed(2)),
    discriminationIndex: discriminationIndex !== null ? Number(discriminationIndex.toFixed(2)) : null,
    groupSize,
    flags,
    note
  };
}
