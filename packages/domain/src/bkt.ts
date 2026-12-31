// Pure BKT (Bayesian Knowledge Tracing) functions — Module AC-M5 LearnMap

export interface BktParams {
  prior: number;
  learn: number;
  guess: number;
  slip: number;
  version: string;
}

export const DEFAULT_BKT_PARAMS: BktParams = {
  prior: 0.3,
  learn: 0.15,
  guess: 0.2,
  slip: 0.1,
  version: 'bkt-v1'
};

export type MasteryStatus = 'not_started' | 'developing' | 'nearly_there' | 'mastered';

export interface MasteryRuleConfig {
  masteryThreshold: number;
  nearlyThereThreshold: number;
  minEvidenceCount: number;
  minEvidenceKinds: number;
  staleDays: number;
}

export const DEFAULT_MASTERY_RULES: MasteryRuleConfig = {
  masteryThreshold: 0.9,
  nearlyThereThreshold: 0.7,
  minEvidenceCount: 4,
  minEvidenceKinds: 2,
  staleDays: 120
};

export function validateBktParams(params: BktParams): void {
  const fields: Array<[string, number]> = [
    ['prior', params.prior],
    ['learn', params.learn],
    ['guess', params.guess],
    ['slip', params.slip]
  ];
  for (const [name, value] of fields) {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(`Invalid BKT parameter ${name}: must be in [0, 1]`);
    }
  }
  if (params.guess + params.slip >= 1) {
    throw new Error('Invalid BKT parameters: guess + slip must be strictly less than 1');
  }
}

export interface BktStepResult {
  pBefore: number;
  qPosterior: number;
  pAfter: number;
}

/**
 * Single binary BKT update at full floating-point precision.
 * Rounded ONLY when displaying to humans.
 */
export function bktStep(pCurrent: number, correct: boolean, params: BktParams = DEFAULT_BKT_PARAMS): BktStepResult {
  validateBktParams(params);
  if (!Number.isFinite(pCurrent) || pCurrent < 0 || pCurrent > 1) {
    throw new Error(`Invalid current probability P: ${pCurrent}`);
  }
  const a = correct ? 1 - params.slip : params.slip;
  const b = correct ? params.guess : 1 - params.guess;
  const denom = pCurrent * a + (1 - pCurrent) * b;
  if (denom <= 0) {
    throw new Error('Impossible BKT evidence (zero denominator)');
  }
  const qPosterior = (pCurrent * a) / denom;
  const pAfter = qPosterior + (1 - qPosterior) * params.learn;
  return {
    pBefore: pCurrent,
    qPosterior,
    pAfter: Math.min(1, Math.max(0, pAfter))
  };
}

export function runBktSequence(outcomes: boolean[], params: BktParams = DEFAULT_BKT_PARAMS): BktStepResult[] {
  validateBktParams(params);
  let p = params.prior;
  const steps: BktStepResult[] = [];
  for (const correct of outcomes) {
    const step = bktStep(p, correct, params);
    steps.push(step);
    p = step.pAfter;
  }
  return steps;
}

export function roundDisplay(p: number, decimals = 3): string {
  return p.toFixed(decimals);
}

export interface MasteryEvidenceEvent {
  sourceEventId: string;
  occurredAt: string; // ISO timestamp
  activityKind: string; // e.g. 'diagnostic' | 'practice' | 'lab_notebook' | 'oral_check' | 'retest'
  isBinary: boolean;
  isCorrect?: boolean;
}

export interface ReplayedMasteryState {
  pKnown: number;
  evidenceCount: number;
  evidenceKinds: number;
  activityKinds: string[];
  status: MasteryStatus;
  checkAgain: boolean;
  lastEvidenceAt: string | null;
  steps: Array<MasteryEvidenceEvent & { pBefore: number; pAfter: number }>;
}

export function evaluateMasteryStatus(
  pKnown: number,
  evidenceCount: number,
  evidenceKinds: number,
  rules: MasteryRuleConfig = DEFAULT_MASTERY_RULES
): MasteryStatus {
  if (evidenceCount === 0) return 'not_started';
  if (
    pKnown >= rules.masteryThreshold &&
    evidenceCount >= rules.minEvidenceCount &&
    evidenceKinds >= rules.minEvidenceKinds
  ) {
    return 'mastered';
  }
  if (pKnown >= rules.nearlyThereThreshold) {
    return 'nearly_there';
  }
  return 'developing';
}

export function isEvidenceStale(
  lastEvidenceAt: string | null,
  now: Date = new Date(),
  staleDays = DEFAULT_MASTERY_RULES.staleDays
): boolean {
  if (!lastEvidenceAt) return false;
  const diffMs = now.getTime() - new Date(lastEvidenceAt).getTime();
  return diffMs > staleDays * 24 * 60 * 60 * 1000;
}

/**
 * Deterministic replay from ordered events with deduplication by sourceEventId.
 * Non-binary events (e.g., an accepted lab notebook without a binary score) count as
 * an activity kind without inventing a synthetic binary response.
 */
export function replayMasteryEvents(
  events: MasteryEvidenceEvent[],
  params: BktParams = DEFAULT_BKT_PARAMS,
  rules: MasteryRuleConfig = DEFAULT_MASTERY_RULES,
  now: Date = new Date()
): ReplayedMasteryState {
  validateBktParams(params);
  const seen = new Set<string>();
  const deduped = events
    .filter((ev) => {
      if (seen.has(ev.sourceEventId)) return false;
      seen.add(ev.sourceEventId);
      return true;
    })
    .sort((a, b) => {
      const tDiff = new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
      if (tDiff !== 0) return tDiff;
      return a.sourceEventId.localeCompare(b.sourceEventId);
    });

  let p = params.prior;
  let binaryCount = 0;
  const kinds = new Set<string>();
  let lastEvidenceAt: string | null = null;
  const steps: Array<MasteryEvidenceEvent & { pBefore: number; pAfter: number }> = [];

  for (const ev of deduped) {
    kinds.add(ev.activityKind);
    lastEvidenceAt = ev.occurredAt;
    if (ev.isBinary) {
      if (typeof ev.isCorrect !== 'boolean') {
        throw new Error(`Binary evidence event ${ev.sourceEventId} missing boolean isCorrect`);
      }
      const step = bktStep(p, ev.isCorrect, params);
      p = step.pAfter;
      binaryCount += 1;
      steps.push({ ...ev, pBefore: step.pBefore, pAfter: step.pAfter });
    } else {
      steps.push({ ...ev, pBefore: p, pAfter: p });
    }
  }

  const totalEvidenceCount = binaryCount;
  const status = evaluateMasteryStatus(p, totalEvidenceCount, kinds.size, rules);
  return {
    pKnown: p,
    evidenceCount: totalEvidenceCount,
    evidenceKinds: kinds.size,
    activityKinds: Array.from(kinds).sort(),
    status,
    checkAgain: isEvidenceStale(lastEvidenceAt, now, rules.staleDays),
    lastEvidenceAt,
    steps
  };
}

/**
 * Optional P2 helper: simple recency-weighted average for direct comparison against BKT
 * on identical event sequences (never replaces BKT silently).
 */
export function weightedAverageEstimate(outcomes: boolean[], decay = 0.7): number {
  if (outcomes.length === 0) return 0.3;
  let num = 0;
  let den = 0;
  for (let i = 0; i < outcomes.length; i++) {
    const w = Math.pow(decay, outcomes.length - 1 - i);
    num += w * (outcomes[i] ? 1 : 0);
    den += w;
  }
  return den === 0 ? 0.3 : num / den;
}

export const LEARNER_MASTERY_LABELS: Record<MasteryStatus, string> = {
  not_started: 'Next to learn',
  developing: 'Getting started',
  nearly_there: 'Almost there',
  mastered: 'You can do this'
};

export const TEACHER_MASTERY_LABELS: Record<MasteryStatus, string> = {
  not_started: 'Little evidence',
  developing: 'Developing',
  nearly_there: 'Almost',
  mastered: 'Can do'
};
