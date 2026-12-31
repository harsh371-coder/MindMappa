// Pure unit conversion & dimensional checking — Module AC-M2 LabVerse & AC-M4 ExamIQ

export type Dimension = 'voltage' | 'current' | 'resistance' | 'power' | 'volume' | 'concentration';

export interface Quantity {
  value: number;
  unit: string;
}

interface UnitDef {
  dimension: Dimension;
  toBaseFactor: number; // Base SI (or M / L for chem)
  baseUnit: string;
  canonicalLabel: string;
}

const UNITS: Record<string, UnitDef> = {
  V: { dimension: 'voltage', toBaseFactor: 1, baseUnit: 'V', canonicalLabel: 'V' },
  v: { dimension: 'voltage', toBaseFactor: 1, baseUnit: 'V', canonicalLabel: 'V' },
  mV: { dimension: 'voltage', toBaseFactor: 1e-3, baseUnit: 'V', canonicalLabel: 'mV' },
  kV: { dimension: 'voltage', toBaseFactor: 1e3, baseUnit: 'V', canonicalLabel: 'kV' },

  A: { dimension: 'current', toBaseFactor: 1, baseUnit: 'A', canonicalLabel: 'A' },
  a: { dimension: 'current', toBaseFactor: 1, baseUnit: 'A', canonicalLabel: 'A' },
  mA: { dimension: 'current', toBaseFactor: 1e-3, baseUnit: 'A', canonicalLabel: 'mA' },
  uA: { dimension: 'current', toBaseFactor: 1e-6, baseUnit: 'A', canonicalLabel: 'µA' },

  'Ω': { dimension: 'resistance', toBaseFactor: 1, baseUnit: 'Ω', canonicalLabel: 'Ω' },
  ohm: { dimension: 'resistance', toBaseFactor: 1, baseUnit: 'Ω', canonicalLabel: 'Ω' },
  ohms: { dimension: 'resistance', toBaseFactor: 1, baseUnit: 'Ω', canonicalLabel: 'Ω' },
  mΩ: { dimension: 'resistance', toBaseFactor: 1e-3, baseUnit: 'Ω', canonicalLabel: 'mΩ' },
  mohm: { dimension: 'resistance', toBaseFactor: 1e-3, baseUnit: 'Ω', canonicalLabel: 'mΩ' },
  kΩ: { dimension: 'resistance', toBaseFactor: 1e3, baseUnit: 'Ω', canonicalLabel: 'kΩ' },
  kohm: { dimension: 'resistance', toBaseFactor: 1e3, baseUnit: 'Ω', canonicalLabel: 'kΩ' },

  W: { dimension: 'power', toBaseFactor: 1, baseUnit: 'W', canonicalLabel: 'W' },
  mW: { dimension: 'power', toBaseFactor: 1e-3, baseUnit: 'W', canonicalLabel: 'mW' },
  kW: { dimension: 'power', toBaseFactor: 1e3, baseUnit: 'W', canonicalLabel: 'kW' },

  L: { dimension: 'volume', toBaseFactor: 1, baseUnit: 'L', canonicalLabel: 'L' },
  mL: { dimension: 'volume', toBaseFactor: 1e-3, baseUnit: 'L', canonicalLabel: 'mL' },
  ml: { dimension: 'volume', toBaseFactor: 1e-3, baseUnit: 'L', canonicalLabel: 'mL' },

  M: { dimension: 'concentration', toBaseFactor: 1, baseUnit: 'M', canonicalLabel: 'M' },
  mM: { dimension: 'concentration', toBaseFactor: 1e-3, baseUnit: 'M', canonicalLabel: 'mM' }
};

export function getUnitDef(unit: string): UnitDef {
  const trimmed = unit.trim();
  const def = UNITS[trimmed];
  if (!def) {
    throw new Error(`Unknown unit "${unit}"`);
  }
  return def;
}

export function convertQuantity(qty: Quantity, targetUnit: string): Quantity {
  const from = getUnitDef(qty.unit);
  const to = getUnitDef(targetUnit);
  if (from.dimension !== to.dimension) {
    throw new Error(`Incompatible units: cannot convert ${qty.unit} (${from.dimension}) to ${targetUnit} (${to.dimension})`);
  }
  const baseValue = qty.value * from.toBaseFactor;
  return {
    value: baseValue / to.toBaseFactor,
    unit: to.canonicalLabel
  };
}

export function addQuantities(a: Quantity, b: Quantity): Quantity {
  const defA = getUnitDef(a.unit);
  const defB = getUnitDef(b.unit);
  if (defA.dimension !== defB.dimension) {
    throw new Error(`Incompatible dimensions: cannot add ${defA.dimension} (${a.unit}) and ${defB.dimension} (${b.unit})`);
  }
  const convertedB = convertQuantity(b, a.unit);
  return {
    value: a.value + convertedB.value,
    unit: defA.canonicalLabel
  };
}

/**
 * Checks whether a submitted numeric value + unit matches a target value after unit conversion,
 * and detects common 1000x unit slips (e.g., entering 9940 with unit Ω instead of mΩ).
 */
export function compareResultWithUnitHint(
  submitted: Quantity,
  expectedBase: Quantity,
  tolerancePct = 2
): {
  matches: boolean;
  percentDiff: number;
  unitMismatchHint: string | null;
} {
  const subDef = getUnitDef(submitted.unit);
  const expDef = getUnitDef(expectedBase.unit);
  if (subDef.dimension !== expDef.dimension) {
    return {
      matches: false,
      percentDiff: 100,
      unitMismatchHint: `Expected a ${expDef.dimension} unit (${expDef.canonicalLabel}), but received ${submitted.unit} (${subDef.dimension}).`
    };
  }
  const converted = convertQuantity(submitted, expectedBase.unit);
  const denom = Math.abs(expectedBase.value) || 1;
  const percentDiff = (Math.abs(converted.value - expectedBase.value) / denom) * 100;
  if (percentDiff <= tolerancePct) {
    return { matches: true, percentDiff, unitMismatchHint: null };
  }

  // Check 1000x milli-unit slip (e.g., 9940 Ω instead of 9.94 Ω = 9940 mΩ)
  const milliCheck = Math.abs(converted.value / 1000 - expectedBase.value) / denom * 100;
  if (milliCheck <= tolerancePct) {
    return {
      matches: false,
      percentDiff,
      unitMismatchHint: `Check your unit: ${submitted.value} matches ${expectedBase.value.toFixed(2)} ${expDef.canonicalLabel} if converted from milli-units (m${expDef.canonicalLabel}).`
    };
  }
  // Check 1000x kilo-unit slip
  const kiloCheck = Math.abs(converted.value * 1000 - expectedBase.value) / denom * 100;
  if (kiloCheck <= tolerancePct) {
    return {
      matches: false,
      percentDiff,
      unitMismatchHint: `Check your unit: ${submitted.value} matches ${expectedBase.value.toFixed(2)} ${expDef.canonicalLabel} if converted from kilo-units (k${expDef.canonicalLabel}).`
    };
  }

  return { matches: false, percentDiff, unitMismatchHint: null };
}
