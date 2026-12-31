// Pure rule-based practice selector — Module AC-M1 MentorMind

import type { Difficulty } from './blueprint.js';

export interface PracticeCandidateItem {
  id: string;
  displayId: string;
  competencyCode: string;
  difficulty: Difficulty;
  misconceptionCodes: string[];
  lastAnsweredAt: string | null; // ISO date if this learner answered it before
  status: string;
}

export interface PracticeSelectionInput {
  confirmedMisconceptionCode: string | null;
  confirmedMisconceptionCompetency: string | null;
  competencyMastery: Record<string, number>; // code -> P
  prerequisites: Record<string, string[]>; // code -> required prerequisite codes
  candidateItems: PracticeCandidateItem[];
  requestedCompetency?: string | null;
  size?: number; // default 3, allowed 1..5
  now?: Date;
  noRepeatDays?: number; // default 14
}

export interface PracticeSelectionOutput {
  items: PracticeCandidateItem[];
  targetCompetency: string | null;
  targetDifficulty: Difficulty;
  reason: string;
  insufficient: boolean;
  missingMessage: string | null;
}

export function difficultyForMastery(p: number): Difficulty {
  if (p < 0.4) return 'easy';
  if (p <= 0.75) return 'medium';
  return 'hard';
}

export function selectPracticeSet(input: PracticeSelectionInput): PracticeSelectionOutput {
  const size = Math.min(5, Math.max(1, input.size ?? 3));
  const now = input.now ?? new Date();
  const noRepeatMs = (input.noRepeatDays ?? 14) * 24 * 60 * 60 * 1000;

  const eligible = input.candidateItems.filter((item) => {
    if (item.status !== 'approved') return false;
    if (item.lastAnsweredAt) {
      const ageMs = now.getTime() - new Date(item.lastAnsweredAt).getTime();
      if (ageMs < noRepeatMs) return false;
    }
    return true;
  });

  // Rule 1: Confirmed misconception gets its linked competency/items first
  let targetCompetency: string | null = input.requestedCompetency ?? null;
  let reason = 'Targeted practice';

  if (!targetCompetency && input.confirmedMisconceptionCode && input.confirmedMisconceptionCompetency) {
    targetCompetency = input.confirmedMisconceptionCompetency;
    reason = `Confirmed idea ${input.confirmedMisconceptionCode}`;
  }

  // Rule 2: Weakest eligible competency whose prerequisites are strictly above 0.70
  if (!targetCompetency) {
    const entries = Object.entries(input.competencyMastery);
    const unlocked = entries.filter(([code]) => {
      const reqs = input.prerequisites[code] ?? [];
      return reqs.every((req) => (input.competencyMastery[req] ?? 0.3) > 0.7);
    });
    const pool = unlocked.length > 0 ? unlocked : entries;
    pool.sort((a, b) => a[1] - b[1]);
    targetCompetency = pool[0]?.[0] ?? null;
    reason = targetCompetency ? `Lowest unlocked competency (${targetCompetency})` : 'General practice';
  }

  const p = targetCompetency ? (input.competencyMastery[targetCompetency] ?? 0.3) : 0.3;
  const targetDifficulty = difficultyForMastery(p);

  const chosen: PracticeCandidateItem[] = [];
  const chosenIds = new Set<string>();

  const pick = (item: PracticeCandidateItem) => {
    if (chosenIds.has(item.id) || chosen.length >= size) return;
    chosenIds.add(item.id);
    chosen.push(item);
  };

  // Prioritize items tagged with confirmed misconception first
  if (input.confirmedMisconceptionCode) {
    for (const item of eligible) {
      if (item.misconceptionCodes.includes(input.confirmedMisconceptionCode)) {
        pick(item);
        if (chosen.length >= (size >= 3 ? size - 1 : size)) break;
      }
    }
  }

  // Fill with target competency + matching difficulty first
  if (targetCompetency) {
    const mainLimit = size >= 3 ? size - 1 : size; // reserve 1 slot for an older competency if available
    const sameComp = eligible.filter((i) => i.competencyCode === targetCompetency);
    for (const item of sameComp.filter((i) => i.difficulty === targetDifficulty)) {
      if (chosen.length >= mainLimit) break;
      pick(item);
    }
    for (const item of sameComp) {
      if (chosen.length >= mainLimit) break;
      pick(item);
    }
  }

  // Rule 5: Mix in one older/other competency when available (spaced retrieval)
  if (chosen.length < size && targetCompetency) {
    const older = eligible.filter((i) => i.competencyCode !== targetCompetency);
    const preferredOlder = older.sort((a, b) => {
      const pA = input.competencyMastery[a.competencyCode] ?? 0.5;
      const pB = input.competencyMastery[b.competencyCode] ?? 0.5;
      return pB - pA;
    });
    if (preferredOlder[0]) pick(preferredOlder[0]);
  }

  // Fill any remaining slots from target competency or eligible bank
  if (chosen.length < size) {
    for (const item of eligible) {
      if (targetCompetency && item.competencyCode === targetCompetency) pick(item);
      if (chosen.length >= size) break;
    }
  }
  if (chosen.length < size) {
    for (const item of eligible) {
      pick(item);
      if (chosen.length >= size) break;
    }
  }

  const insufficient = chosen.length < size;
  const missingMessage = insufficient
    ? `Only ${chosen.length} of ${size} non-repeating approved items are available for ${targetCompetency ?? 'this unit'}. Please add or approve more items (14-day repeat lock active).`
    : null;

  return {
    items: chosen,
    targetCompetency,
    targetDifficulty,
    reason,
    insufficient,
    missingMessage
  };
}
