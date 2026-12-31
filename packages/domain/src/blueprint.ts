// Pure blueprint validation — Module AC-M4 ExamIQ

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface BlueprintCellSpec {
  competencyCode: string;
  easy: number;
  medium: number;
  hard: number;
}

export interface PaperItemSummary {
  competencyCode: string;
  difficulty: Difficulty;
  marks: number;
}

export interface CellComparison {
  competencyCode: string;
  difficulty: Difficulty;
  needed: number;
  chosen: number;
  diff: number; // chosen - needed (negative means short)
}

export interface BlueprintValidationResult {
  valid: boolean;
  totalNeeded: number;
  totalChosen: number;
  columnTotalsNeeded: Record<Difficulty, number>;
  columnTotalsChosen: Record<Difficulty, number>;
  cells: CellComparison[];
  deficits: Array<{ name: string; problem: string; competencyCode: string; difficulty: Difficulty; missing: number }>;
  excesses: Array<{ name: string; problem: string; competencyCode: string; difficulty: Difficulty; extra: number }>;
}

// Default PRD 25-mark unit test blueprint
export const DEFAULT_ELECTRICITY_BLUEPRINT: BlueprintCellSpec[] = [
  { competencyCode: 'PHY10-ELE-01', easy: 3, medium: 3, hard: 0 },
  { competencyCode: 'PHY10-ELE-02', easy: 3, medium: 4, hard: 3 },
  { competencyCode: 'PHY10-ELE-03', easy: 2, medium: 4, hard: 3 }
];

export function validateBlueprint(
  specs: BlueprintCellSpec[],
  chosenItems: PaperItemSummary[]
): BlueprintValidationResult {
  const columnTotalsNeeded: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  const columnTotalsChosen: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  const chosenMap = new Map<string, number>();

  for (const item of chosenItems) {
    const key = `${item.competencyCode}::${item.difficulty}`;
    chosenMap.set(key, (chosenMap.get(key) ?? 0) + item.marks);
    columnTotalsChosen[item.difficulty] += item.marks;
  }

  const cells: CellComparison[] = [];
  const deficits: BlueprintValidationResult['deficits'] = [];
  const excesses: BlueprintValidationResult['excesses'] = [];
  let totalNeeded = 0;
  let totalChosen = 0;
  const specKeys = new Set<string>();

  for (const spec of specs) {
    for (const diff of ['easy', 'medium', 'hard'] as Difficulty[]) {
      const needed = spec[diff];
      const key = `${spec.competencyCode}::${diff}`;
      specKeys.add(key);
      const chosen = chosenMap.get(key) ?? 0;
      totalNeeded += needed;
      totalChosen += chosen;
      columnTotalsNeeded[diff] += needed;

      cells.push({
        competencyCode: spec.competencyCode,
        difficulty: diff,
        needed,
        chosen,
        diff: chosen - needed
      });

      if (chosen < needed) {
        const missing = needed - chosen;
        deficits.push({
          name: `${spec.competencyCode}.${diff}`,
          problem: `Add ${missing} mark${missing === 1 ? '' : 's'} for ${spec.competencyCode} (${diff})`,
          competencyCode: spec.competencyCode,
          difficulty: diff,
          missing
        });
      } else if (chosen > needed) {
        const extra = chosen - needed;
        excesses.push({
          name: `${spec.competencyCode}.${diff}`,
          problem: `Remove ${extra} mark${extra === 1 ? '' : 's'} from ${spec.competencyCode} (${diff})`,
          competencyCode: spec.competencyCode,
          difficulty: diff,
          extra
        });
      }
    }
  }

  // Flag any items placed in cells not in the blueprint
  for (const [key, marks] of chosenMap.entries()) {
    if (!specKeys.has(key) && marks > 0) {
      const [comp = '', diff = 'easy'] = key.split('::');
      totalChosen += marks;
      excesses.push({
        name: `${comp}.${diff}`,
        problem: `Unexpected ${marks} mark${marks === 1 ? '' : 's'} outside blueprint in ${comp} (${diff})`,
        competencyCode: comp,
        difficulty: diff as Difficulty,
        extra: marks
      });
    }
  }

  return {
    valid: deficits.length === 0 && excesses.length === 0 && totalChosen === totalNeeded,
    totalNeeded,
    totalChosen,
    columnTotalsNeeded,
    columnTotalsChosen,
    cells,
    deficits,
    excesses
  };
}
