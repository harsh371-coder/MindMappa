// Pure validation of TeachPilot AI lesson drafts — Module AC-M3 TeachPilot

export interface CalculationCheckInput {
  kind: 'current' | 'voltage' | 'resistance' | 'power';
  volts?: number;
  ohms?: number;
  amperes?: number;
  watts?: number;
}

export interface LessonPart {
  min: number;
  title: string;
  activity: string;
  materials?: string[];
  sources: string[];
  calculation?: CalculationCheckInput;
  needsVerify?: boolean;
  mathFlag?: string | null;
}

export interface LessonValidationIssue {
  partIndex?: number;
  kind: 'unknown_source' | 'unsourced_claim' | 'math_mismatch' | 'unavailable_material' | 'minute_drift' | 'schema';
  message: string;
  expectedValue?: string;
}

export interface ValidatedLessonDraft {
  valid: boolean;
  parts: LessonPart[];
  totalMin: number;
  adjusted: boolean;
  adjustmentNote: string | null;
  requiresRedraft: boolean;
  issues: LessonValidationIssue[];
}

export function verifyCalculation(calc: CalculationCheckInput): { ok: boolean; expected?: string; message?: string } {
  const eps = 0.02;
  if (calc.kind === 'current' && calc.volts !== undefined && calc.ohms !== undefined && calc.ohms > 0 && calc.amperes !== undefined) {
    const expected = calc.volts / calc.ohms;
    if (Math.abs(calc.amperes - expected) > eps) {
      return {
        ok: false,
        expected: `${Number(expected.toFixed(2))} A`,
        message: `Worked example states ${calc.amperes} A for V=${calc.volts} V, R=${calc.ohms} Ω, but I = V/R = ${Number(expected.toFixed(2))} A.`
      };
    }
    return { ok: true };
  }
  if (calc.kind === 'voltage' && calc.amperes !== undefined && calc.ohms !== undefined && calc.volts !== undefined) {
    const expected = calc.amperes * calc.ohms;
    if (Math.abs(calc.volts - expected) > eps) {
      return {
        ok: false,
        expected: `${Number(expected.toFixed(2))} V`,
        message: `Worked example states ${calc.volts} V for I=${calc.amperes} A, R=${calc.ohms} Ω, but V = I×R = ${Number(expected.toFixed(2))} V.`
      };
    }
    return { ok: true };
  }
  if (calc.kind === 'resistance' && calc.volts !== undefined && calc.amperes !== undefined && calc.amperes > 0 && calc.ohms !== undefined) {
    const expected = calc.volts / calc.amperes;
    if (Math.abs(calc.ohms - expected) > eps) {
      return {
        ok: false,
        expected: `${Number(expected.toFixed(2))} Ω`,
        message: `Worked example states ${calc.ohms} Ω for V=${calc.volts} V, I=${calc.amperes} A, but R = V/I = ${Number(expected.toFixed(2))} Ω.`
      };
    }
    return { ok: true };
  }
  if (calc.kind === 'power' && calc.volts !== undefined && calc.amperes !== undefined && calc.watts !== undefined) {
    const expected = calc.volts * calc.amperes;
    if (Math.abs(calc.watts - expected) > eps) {
      return {
        ok: false,
        expected: `${Number(expected.toFixed(2))} W`,
        message: `Worked example states ${calc.watts} W for V=${calc.volts} V, I=${calc.amperes} A, but P = V×I = ${Number(expected.toFixed(2))} W.`
      };
    }
    return { ok: true };
  }
  return { ok: true };
}

/**
 * Validates and normalizes structured lesson plan JSON from TeachPilot AI gateway.
 * - Rejects unknown source IDs.
 * - Marks factual parts with no sources as "Teacher to verify".
 * - Flags disallowed materials.
 * - Recomputes Ohm's law calculations (T-17).
 * - If minute sum drifts by <= 5 min, adjusts the practice segment (disclosed) if it remains positive.
 */
export function validateLessonDraft(
  raw: unknown,
  targetDurationMin: number,
  approvedSourceCodes: string[],
  allowedResources: string[]
): ValidatedLessonDraft {
  const issues: LessonValidationIssue[] = [];
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as Record<string, unknown>)['parts'])) {
    return {
      valid: false,
      parts: [],
      totalMin: 0,
      adjusted: false,
      adjustmentNote: null,
      requiresRedraft: true,
      issues: [{ kind: 'schema', message: 'Missing top-level parts array.' }]
    };
  }

  const rawParts = (raw as { parts: unknown[] }).parts;
  const sourceSet = new Set(approvedSourceCodes.map((s) => s.trim()));
  const resourceSet = new Set(allowedResources.map((r) => r.trim().toLowerCase()));
  const parts: LessonPart[] = [];

  for (let i = 0; i < rawParts.length; i++) {
    const rp = rawParts[i];
    if (!rp || typeof rp !== 'object') {
      issues.push({ partIndex: i, kind: 'schema', message: `Part ${i + 1} is not an object.` });
      continue;
    }
    const obj = rp as Record<string, unknown>;
    const min = obj['min'];
    const title = typeof obj['title'] === 'string' ? obj['title'].trim() : '';
    const activity = typeof obj['activity'] === 'string' ? obj['activity'].trim() : '';
    if (typeof min !== 'number' || !Number.isInteger(min) || min <= 0 || !title || !activity) {
      issues.push({ partIndex: i, kind: 'schema', message: `Part ${i + 1} must have positive integer min, title, and activity.` });
      continue;
    }

    const rawSources = Array.isArray(obj['sources']) ? obj['sources'].filter((s): s is string => typeof s === 'string') : [];
    const validSources: string[] = [];
    for (const src of rawSources) {
      if (!sourceSet.has(src)) {
        issues.push({ partIndex: i, kind: 'unknown_source', message: `Unknown or unapproved source ID "${src}" in "${title}".` });
      } else {
        validSources.push(src);
      }
    }

    const materials = Array.isArray(obj['materials'])
      ? obj['materials'].filter((m): m is string => typeof m === 'string')
      : [];
    for (const mat of materials) {
      if (resourceSet.size > 0 && !resourceSet.has(mat.toLowerCase())) {
        issues.push({ partIndex: i, kind: 'unavailable_material', message: `Material "${mat}" in "${title}" is not in the class resource list.` });
      }
    }

    let mathFlag: string | null = null;
    const calc = obj['calculation'] as CalculationCheckInput | undefined;
    if (calc && typeof calc === 'object' && typeof calc.kind === 'string') {
      const check = verifyCalculation(calc);
      if (!check.ok) {
        mathFlag = check.message ?? 'Calculation mismatch — review required';
        issues.push({
          partIndex: i,
          kind: 'math_mismatch',
          message: mathFlag,
          expectedValue: check.expected
        });
      }
    }

    const needsVerify = validSources.length === 0 && /explain|example|concept|ohm|current|law|resistance/i.test(`${title} ${activity}`);
    if (needsVerify) {
      issues.push({ partIndex: i, kind: 'unsourced_claim', message: `Part "${title}" has no cited source — Teacher to verify.` });
    }

    parts.push({
      min,
      title,
      activity,
      materials,
      sources: validSources,
      calculation: calc,
      needsVerify,
      mathFlag
    });
  }

  let totalMin = parts.reduce((s, p) => s + p.min, 0);
  const drift = totalMin - targetDurationMin;
  let adjusted = false;
  let adjustmentNote: string | null = null;
  let requiresRedraft = false;

  if (drift !== 0) {
    if (Math.abs(drift) <= 5) {
      const practiceIdx = parts.findIndex((p) => /practice/i.test(p.title));
      const targetIdx = practiceIdx >= 0 ? practiceIdx : parts.length - 1;
      if (targetIdx >= 0 && parts[targetIdx] && parts[targetIdx].min - drift > 0) {
        const before = parts[targetIdx].min;
        parts[targetIdx].min = before - drift;
        totalMin = targetDurationMin;
        adjusted = true;
        const verb = drift > 0 ? `cut by ${drift}` : `extended by ${Math.abs(drift)}`;
        adjustmentNote = `The "${parts[targetIdx].title}" part was ${verb} minute${Math.abs(drift) === 1 ? '' : 's'} to match the ${targetDurationMin}-minute lesson.`;
      } else {
        requiresRedraft = true;
        issues.push({ kind: 'minute_drift', message: `Total ${totalMin} min differs from ${targetDurationMin} min and practice segment cannot absorb ${drift} min.` });
      }
    } else {
      requiresRedraft = true;
      issues.push({ kind: 'minute_drift', message: `Total ${totalMin} min drifts by more than 5 minutes from ${targetDurationMin} min.` });
    }
  }

  const hasBlocking = issues.some(
    (iss) => iss.kind === 'schema' || iss.kind === 'unknown_source' || iss.kind === 'math_mismatch' || iss.kind === 'minute_drift'
  );

  return {
    valid: !hasBlocking,
    parts,
    totalMin,
    adjusted,
    adjustmentNote,
    requiresRedraft,
    issues
  };
}
