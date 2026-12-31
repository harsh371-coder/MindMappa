// Pure misconception detection — Module AC-M1 MentorMind

export type MisconceptionStatus =
  | 'none'
  | 'watching'
  | 'suspected'
  | 'confirmed'
  | 'rejected'
  | 'deferred'
  | 'resolved';

export interface MisconceptionEvidenceInput {
  responseId: string;
  itemDisplayId: string;
  offeredTag: boolean; // Did this item offer the misconception tag as an option?
  choseTag: boolean; // Did the learner select the option carrying the tag?
  isCorrect: boolean;
  timeSpentS: number;
  answeredAt: string;
}

export interface MisconceptionEvaluation {
  chances: number;
  shown: number;
  ratio: number;
  status: MisconceptionStatus;
  suggestedAction: boolean;
  ignoredFastCount: number;
  latestThreeAllCorrect: boolean;
  patternUnknown: boolean;
  evidenceItems: string[];
}

export const MIN_EVIDENCE_SECONDS = 3;
export const MAX_RESPONSE_SECONDS = 3600;
export const SUSPECT_MIN_CHANCES = 2;
export const SUSPECT_RATIO_THRESHOLD = 0.6;
export const RESOLVE_CONSECUTIVE_CORRECT = 3;

export function validateResponseTimeSeconds(timeSpentS: number): { valid: boolean; countsAsEvidence: boolean; reason?: string } {
  if (!Number.isFinite(timeSpentS) || timeSpentS < 0 || timeSpentS > MAX_RESPONSE_SECONDS) {
    return { valid: false, countsAsEvidence: false, reason: `time_spent_s must be between 0 and ${MAX_RESPONSE_SECONDS}` };
  }
  if (timeSpentS < MIN_EVIDENCE_SECONDS) {
    return { valid: true, countsAsEvidence: false, reason: 'Answered in under 3 seconds; saved but excluded from evidence' };
  }
  return { valid: true, countsAsEvidence: true };
}

/**
 * Evaluates a learner's evidence history for a single misconception tag.
 * Rules (AC-M1):
 * - Responses < 3s are excluded from diagnosis and mastery (still saved & marked).
 * - chances >= 2 and shown / chances >= 0.60 => suspected.
 * - Single error (chances < 2) => no suggestion.
 * - Mixed evidence below threshold => watching (needs another check).
 * - Latest 3 eligible chances all correct => resolved (does not reopen from stale evidence).
 */
export function evaluateMisconception(
  history: MisconceptionEvidenceInput[],
  existingStatus: MisconceptionStatus = 'none',
  decidedAt?: string | null
): MisconceptionEvaluation {
  const sorted = [...history].sort((a, b) => {
    const dt = new Date(a.answeredAt).getTime() - new Date(b.answeredAt).getTime();
    return dt !== 0 ? dt : a.responseId.localeCompare(b.responseId);
  });

  let ignoredFastCount = 0;
  const eligible = sorted.filter((entry) => {
    if (!entry.offeredTag) return false;
    if (entry.timeSpentS < MIN_EVIDENCE_SECONDS) {
      ignoredFastCount += 1;
      return false;
    }
    return true;
  });

  const chances = eligible.length;
  const shownEntries = eligible.filter((e) => e.choseTag);
  const shown = shownEntries.length;
  const ratio = chances > 0 ? shown / chances : 0;

  const latestThree = eligible.slice(-RESOLVE_CONSECUTIVE_CORRECT);
  const latestThreeAllCorrect =
    latestThree.length >= RESOLVE_CONSECUTIVE_CORRECT && latestThree.every((e) => e.isCorrect);

  // If teacher already resolved/rejected, only reopen on NEW post-decision qualifying pattern
  if (existingStatus === 'resolved' || existingStatus === 'rejected') {
    if (decidedAt) {
      const postDecision = eligible.filter((e) => new Date(e.answeredAt).getTime() > new Date(decidedAt).getTime());
      const postShown = postDecision.filter((e) => e.choseTag).length;
      if (postDecision.length < SUSPECT_MIN_CHANCES || postShown / postDecision.length < SUSPECT_RATIO_THRESHOLD) {
        return {
          chances,
          shown,
          ratio,
          status: existingStatus,
          suggestedAction: false,
          ignoredFastCount,
          latestThreeAllCorrect,
          patternUnknown: false,
          evidenceItems: shownEntries.map((e) => e.itemDisplayId)
        };
      }
    } else if (latestThreeAllCorrect || ratio < SUSPECT_RATIO_THRESHOLD) {
      return {
        chances,
        shown,
        ratio,
        status: existingStatus,
        suggestedAction: false,
        ignoredFastCount,
        latestThreeAllCorrect,
        patternUnknown: false,
        evidenceItems: shownEntries.map((e) => e.itemDisplayId)
      };
    }
  }

  let status: MisconceptionStatus = existingStatus;
  if (latestThreeAllCorrect && (existingStatus === 'confirmed' || existingStatus === 'suspected' || existingStatus === 'watching')) {
    status = 'resolved';
  } else if (existingStatus === 'confirmed') {
    status = 'confirmed';
  } else if (existingStatus === 'deferred') {
    status = 'deferred';
  } else if (chances >= SUSPECT_MIN_CHANCES && ratio >= SUSPECT_RATIO_THRESHOLD) {
    status = 'suspected';
  } else if (chances >= 2 && shown >= 1) {
    status = 'watching';
  } else if (chances <= 1) {
    // One wrong answer is never enough to suggest a misconception
    status = 'none';
  } else {
    status = 'none';
  }

  return {
    chances,
    shown,
    ratio,
    status,
    suggestedAction: status === 'suspected',
    ignoredFastCount,
    latestThreeAllCorrect,
    patternUnknown: false,
    evidenceItems: shownEntries.map((e) => e.itemDisplayId)
  };
}
