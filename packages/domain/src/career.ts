// Pure career path coverage calculation — Module AC-M7 CareerPath
// Strictly accepts skill evidence states ONLY. No gender, caste, religion, income, disability, or peer marks.

export type SkillEvidenceLevel = 'mastered' | 'verified' | 'developing' | 'missing';

export interface PathSkillSpec {
  skillKey: string;
  skillLabel: string;
  importance: number; // integer 1..5
}

export interface CareerPathSpec {
  code: string;
  title: string;
  field: string;
  summary: string;
  skills: PathSkillSpec[];
  reviewedAt: string; // ISO date
  officialLink?: string | null;
  linkCheckedAt?: string | null;
}

export interface PathCoverageResult {
  code: string;
  title: string;
  field: string;
  numerator: number;
  denominator: number;
  coveragePct: number;
  demonstratedCount: number;
  totalSkills: number;
  shownSkills: string[];
  developingSkills: string[];
  nextToExplore: string[];
  displayCopy: string;
  isStale: boolean;
}

export function evidenceWeight(level: SkillEvidenceLevel): number {
  if (level === 'mastered' || level === 'verified') return 1.0;
  if (level === 'developing') return 0.5;
  return 0;
}

export function computePathCoverage(
  path: CareerPathSpec,
  learnerSkills: Record<string, SkillEvidenceLevel>,
  hiddenSkillKeys: string[] = [],
  now: Date = new Date()
): PathCoverageResult {
  const hiddenSet = new Set(hiddenSkillKeys);
  let numerator = 0;
  let denominator = 0;
  let demonstratedCount = 0;
  const shownSkills: string[] = [];
  const developingSkills: string[] = [];
  const nextToExplore: string[] = [];

  for (const s of path.skills) {
    denominator += s.importance;
    const rawLevel: SkillEvidenceLevel = hiddenSet.has(s.skillKey)
      ? 'missing'
      : (learnerSkills[s.skillKey] ?? 'missing');
    const w = evidenceWeight(rawLevel);
    numerator += s.importance * w;
    if (w === 1) {
      demonstratedCount += 1;
      shownSkills.push(s.skillLabel);
    } else if (w === 0.5) {
      developingSkills.push(s.skillLabel);
    } else {
      nextToExplore.push(s.skillLabel);
    }
  }

  const coveragePct = denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
  const ageDays = (now.getTime() - new Date(path.reviewedAt).getTime()) / (24 * 60 * 60 * 1000);
  const isStale = ageDays > 365;

  const displayCopy =
    nextToExplore.length > 0
      ? `You have shown ${demonstratedCount} of ${path.skills.length} skills. Next to explore: ${nextToExplore[0]}.`
      : `You have shown ${demonstratedCount} of ${path.skills.length} skills.`;

  return {
    code: path.code,
    title: path.title,
    field: path.field,
    numerator,
    denominator,
    coveragePct,
    demonstratedCount,
    totalSkills: path.skills.length,
    shownSkills,
    developingSkills,
    nextToExplore,
    displayCopy,
    isStale
  };
}

/**
 * Pure ranking/exploration across reviewed, non-stale paths.
 * Note: Intentionally accepts NO demographic attributes so output is invariant to user demographics (T-20).
 */
export function evaluateCareerPaths(
  paths: CareerPathSpec[],
  learnerSkills: Record<string, SkillEvidenceLevel>,
  hiddenSkillKeys: string[] = [],
  now: Date = new Date()
): PathCoverageResult[] {
  return paths
    .map((p) => computePathCoverage(p, learnerSkills, hiddenSkillKeys, now))
    .filter((p) => !p.isStale)
    .sort((a, b) => {
      if (b.coveragePct !== a.coveragePct) return b.coveragePct - a.coveragePct;
      return a.code.localeCompare(b.code);
    });
}
