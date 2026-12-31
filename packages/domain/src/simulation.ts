// Pure simulation engine — Module AC-M2 LabVerse
// Uses allowlisted equation IDs ONLY. Never uses eval() or model-generated science.

import { convertQuantity } from './units.js';

export type AllowlistedEquationId = 'ohm_law_v3' | 'titration_1to1_v1' | 'dilution_v1';

export interface OhmLawConfig {
  equationId: 'ohm_law_v3';
  minVoltageV: number;
  maxVoltageV: number;
  stepV: number;
  minResistorOhm: number;
  maxResistorOhm: number;
  defaultResistorOhm: number;
  temperatureC: number;
  noiseSdRatio: number; // 0.02 = 2%
  precisionA: number; // 0.01 A
  minReadings: number;
  minDistinctVoltages: number;
  assumption: string;
}

export const OHM_LAW_V3_CONFIG: OhmLawConfig = {
  equationId: 'ohm_law_v3',
  minVoltageV: 0,
  maxVoltageV: 6,
  stepV: 0.5,
  minResistorOhm: 5,
  maxResistorOhm: 100,
  defaultResistorOhm: 10,
  temperatureC: 25,
  noiseSdRatio: 0.02,
  precisionA: 0.01,
  minReadings: 5,
  minDistinctVoltages: 4,
  assumption: 'The resistor does not heat up in this model (constant 25 °C).'
};

// Documented deterministic reference fixture (PRD Section 6.2 D & T-06)
export const OHM_LAW_REFERENCE_READINGS: ReadonlyArray<{ v: number; i: number }> = [
  { v: 1, i: 0.1 },
  { v: 2, i: 0.21 },
  { v: 3, i: 0.29 },
  { v: 4, i: 0.41 },
  { v: 5, i: 0.5 }
];

// Deterministic seeded PRNG (Mulberry32)
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Reproducible standard normal via Box-Muller transform
export function seededNormal(seed: number, salt: number): number {
  const combinedSeed = (seed ^ Math.imul(salt + 1, 2654435761)) >>> 0;
  const rng = mulberry32(combinedSeed);
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

export interface OhmReadingResult {
  voltageV: number;
  resistanceOhm: number;
  idealCurrentA: number;
  currentA: number;
  meterA1A: number;
  meterA2A: number;
  unit: 'A';
  isReference: boolean;
}

export function validateOhmBounds(
  voltageV: number,
  resistorOhm: number,
  cfg: OhmLawConfig = OHM_LAW_V3_CONFIG
): { valid: boolean; field?: string; message?: string } {
  if (!Number.isFinite(voltageV) || voltageV < cfg.minVoltageV || voltageV > cfg.maxVoltageV) {
    return {
      valid: false,
      field: 'control_value',
      message: `This model is valid from ${cfg.minVoltageV} to ${cfg.maxVoltageV} V (${voltageV} is out of range).`
    };
  }
  if (!Number.isFinite(resistorOhm) || resistorOhm < cfg.minResistorOhm || resistorOhm > cfg.maxResistorOhm) {
    return {
      valid: false,
      field: 'resistor_ohm',
      message: `Resistor must be between ${cfg.minResistorOhm} and ${cfg.maxResistorOhm} Ω.`
    };
  }
  return { valid: true };
}

/**
 * Pure allowlisted Ohm's law calculation shared by browser and server.
 * When isReference is true and voltage matches [1,2,3,4,5] at 10 Ω, returns the exact PRD fixture.
 */
export function simulateOhmLaw(
  voltageInput: number,
  controlUnit: string,
  resistorOhm: number,
  seed: number,
  isReference = false,
  cfg: OhmLawConfig = OHM_LAW_V3_CONFIG
): OhmReadingResult {
  const voltageV = convertQuantity({ value: voltageInput, unit: controlUnit }, 'V').value;
  const bounds = validateOhmBounds(voltageV, resistorOhm, cfg);
  if (!bounds.valid) {
    throw new RangeError(bounds.message);
  }

  if (isReference && Math.abs(resistorOhm - 10) < 1e-6) {
    const match = OHM_LAW_REFERENCE_READINGS.find((r) => Math.abs(r.v - voltageV) < 1e-6);
    if (match) {
      return {
        voltageV: match.v,
        resistanceOhm: resistorOhm,
        idealCurrentA: match.v / resistorOhm,
        currentA: match.i,
        meterA1A: match.i,
        meterA2A: match.i,
        unit: 'A',
        isReference: true
      };
    }
  }

  const idealCurrentA = voltageV / resistorOhm;
  const z = voltageV === 0 ? 0 : seededNormal(seed, Math.round(voltageV * 100));
  const noisy = Math.max(0, idealCurrentA + z * cfg.noiseSdRatio * idealCurrentA);
  const rounded = Math.round(noisy / cfg.precisionA) * cfg.precisionA;
  const currentA = Number(rounded.toFixed(2));

  return {
    voltageV,
    resistanceOhm: resistorOhm,
    idealCurrentA,
    currentA,
    meterA1A: currentA,
    meterA2A: currentA,
    unit: 'A',
    isReference: false
  };
}

export interface SlopeFitResult {
  sumVI: number;
  sumII: number;
  resistanceOhm: number;
  deviationFromNominalPct: number;
}

/**
 * Best straight line through origin: R = sum(V * I) / sum(I * I)
 * Zero denominator guarded explicitly.
 */
export function fitResistanceThroughOrigin(
  readings: ReadonlyArray<{ v: number; i: number }>,
  nominalOhm = 10
): SlopeFitResult {
  if (readings.length === 0) {
    throw new Error('Cannot compute resistance without readings');
  }
  let sumVI = 0;
  let sumII = 0;
  for (const r of readings) {
    sumVI += r.v * r.i;
    sumII += r.i * r.i;
  }
  if (sumII <= 0) {
    throw new Error('Cannot fit resistance: sum(I * I) is zero (record non-zero voltage readings).');
  }
  const resistanceOhm = sumVI / sumII;
  const deviationFromNominalPct = (Math.abs(resistanceOhm - nominalOhm) / nominalOhm) * 100;
  return {
    sumVI: Number(sumVI.toFixed(4)),
    sumII: Number(sumII.toFixed(4)),
    resistanceOhm: Number(resistanceOhm.toFixed(2)),
    deviationFromNominalPct: Number(deviationFromNominalPct.toFixed(2))
  };
}

// --- P1 Chemistry Bounded Simulations ---

export interface TitrationResult {
  acidVolumeMl: number;
  baseMolarity: number;
  trialsMl: number[];
  meanVolumeMl: number;
  acidMolarity: number;
  indicatorLabel: string;
}

export const TITRATION_REFERENCE_TRIALS_ML = [24.4, 24.5, 24.6];

export function simulateTitration(
  acidVolumeMl: number,
  baseMolarity: number,
  addedBaseMl: number,
  trueAcidMolarity = 0.098
): { ph: number; indicatorLabel: string; atEndpoint: boolean } {
  if (acidVolumeMl < 10 || acidVolumeMl > 100) {
    throw new RangeError('Acid volume must be between 10 and 100 mL.');
  }
  if (baseMolarity < 0.05 || baseMolarity > 1.0) {
    throw new RangeError('Base molarity must be between 0.05 M and 1.0 M.');
  }
  if (addedBaseMl < 0 || addedBaseMl > 50) {
    throw new RangeError('Added base volume must be between 0 and 50 mL.');
  }
  const eqVolMl = (trueAcidMolarity * acidVolumeMl) / baseMolarity;
  const diff = addedBaseMl - eqVolMl;
  let ph: number;
  let indicatorLabel: string;
  if (diff < -0.5) {
    ph = Math.max(1.0, 2.0 + Math.max(0, (eqVolMl + diff) / eqVolMl) * 3.0);
    indicatorLabel = 'colourless (acidic)';
  } else if (diff <= 0.3) {
    ph = 8.4 + diff * 1.2;
    indicatorLabel = 'pink, faint (endpoint reached)';
  } else {
    ph = Math.min(13.0, 10.0 + diff * 0.4);
    indicatorLabel = 'pink, strong (excess base)';
  }
  return {
    ph: Number(ph.toFixed(2)),
    indicatorLabel,
    atEndpoint: Math.abs(diff) <= 0.3
  };
}

export function computeTitrationConcentration(
  acidVolumeMl: number,
  baseMolarity: number,
  trialsMl: number[]
): TitrationResult {
  if (trialsMl.length === 0) {
    throw new Error('At least one titration trial is required.');
  }
  const meanVolumeMl = trialsMl.reduce((s, v) => s + v, 0) / trialsMl.length;
  const acidMolarity = (baseMolarity * meanVolumeMl) / acidVolumeMl;
  return {
    acidVolumeMl,
    baseMolarity,
    trialsMl,
    meanVolumeMl: Number(meanVolumeMl.toFixed(2)),
    acidMolarity: Number(acidMolarity.toFixed(3)),
    indicatorLabel: 'pink, faint (endpoint)'
  };
}

export function simulateDilution(c1Molar: number, v1Ml: number, v2Ml: number): { c2Molar: number; intensityWord: string } {
  if (c1Molar <= 0 || c1Molar > 2.0) throw new RangeError('Initial concentration C1 must be in (0, 2.0] M.');
  if (v1Ml <= 0 || v1Ml > 200) throw new RangeError('Initial volume V1 must be in (0, 200] mL.');
  if (v2Ml < v1Ml || v2Ml > 1000) throw new RangeError('Final volume V2 must be between V1 and 1000 mL.');
  const c2Molar = (c1Molar * v1Ml) / v2Ml;
  const intensityWord = c2Molar >= 0.5 ? 'deep blue (concentrated)' : c2Molar >= 0.15 ? 'medium blue' : 'pale blue (dilute)';
  return { c2Molar: Number(c2Molar.toFixed(3)), intensityWord };
}
