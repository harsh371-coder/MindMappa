// 42 distinct original Electricity items across PHY10-ELE-01..06
// Clearly labelled "Simulated demo approval" — obtain real teacher review before pilot.

export interface SeedItemSpec {
  displayId: string;
  competencyCode: string;
  kind: 'choice' | 'numeric' | 'short_text';
  difficulty: 'easy' | 'medium' | 'hard';
  maxMarks: number;
  stem: string;
  numericKey?: number;
  tolerance?: number;
  unit?: string;
  hints: string[];
  workedRationale: string;
  sourceRef: string;
  status?: 'approved' | 'in_review';
  options?: Array<{ label: string; body: string; isCorrect: boolean; misconceptionCode?: 'MIS-01' | 'MIS-02' | 'GAP-04' }>;
  rubricPoints?: Array<{ pointId: string; label: string; maxMarks: number }>;
  inDiagnostic?: boolean;
  diagnosticPos?: number;
}

export const ELECTRICITY_ITEM_BANK: SeedItemSpec[] = [
  // === 8 Diagnostic Items (15 min) ===
  {
    displayId: 'Q1',
    competencyCode: 'PHY10-ELE-01',
    kind: 'choice',
    difficulty: 'easy',
    maxMarks: 1,
    stem: 'Which condition is required for electric current to flow continuously in a simple torch circuit?',
    hints: ['Check whether charges can return to the cell.', 'A switch must be closed to finish the loop.', 'A complete closed conducting path is needed.'],
    workedRationale: 'Electric current flows continuously only around a complete closed conducting loop connected to a source of potential difference.',
    sourceRef: 'S-14',
    inDiagnostic: true,
    diagnosticPos: 1,
    options: [
      { label: 'A', body: 'A closed conducting loop including the cell', isCorrect: true },
      { label: 'B', body: 'An open switch connected to one terminal', isCorrect: false },
      { label: 'C', body: 'Only a wire connecting the positive end to the bulb', isCorrect: false },
      { label: 'D', body: 'A piece of rubber between the cell and bulb', isCorrect: false }
    ]
  },
  {
    displayId: 'Q2',
    competencyCode: 'PHY10-ELE-05',
    kind: 'numeric',
    difficulty: 'easy',
    maxMarks: 1,
    stem: 'An ammeter reads 500 mA. Enter this current in amperes (A).',
    numericKey: 0.5,
    tolerance: 0.01,
    unit: 'A',
    hints: ['1 A equals 1000 mA.', 'Divide the milliampere value by 1000.', 'Compute 500 ÷ 1000 with unit A.'],
    workedRationale: 'Since 1 A = 1000 mA, 500 mA = 500 ÷ 1000 = 0.50 A.',
    sourceRef: 'S-14',
    inDiagnostic: true,
    diagnosticPos: 2
  },
  {
    displayId: 'Q3',
    competencyCode: 'PHY10-ELE-01',
    kind: 'choice',
    difficulty: 'easy',
    maxMarks: 1,
    stem: 'Two identical bulbs are connected in series to a battery. Compare the electric current through the first bulb and the second bulb.',
    hints: ['How many paths exist for charge in a series circuit?', 'Charge cannot vanish inside a bulb.', 'In a single loop, the same amount of charge passes each point every second.'],
    workedRationale: 'In a series circuit there is only one path, so the current is identical in both bulbs. Energy is transferred, not current.',
    sourceRef: 'S-14',
    inDiagnostic: true,
    diagnosticPos: 3,
    options: [
      { label: 'A', body: 'Equal current flows through both bulbs', isCorrect: true },
      { label: 'B', body: 'Less current flows through the second bulb', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'C', body: 'Zero current reaches the second bulb', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: 'More current flows through the second bulb', isCorrect: false }
    ]
  },
  {
    displayId: 'Q4',
    competencyCode: 'PHY10-ELE-02',
    kind: 'choice',
    difficulty: 'medium',
    maxMarks: 1,
    stem: 'If the resistance of a wire stays constant and the voltage across it doubles, what happens to the current?',
    hints: ['Recall V = I × R at constant temperature.', 'With R unchanged, current is directly proportional to voltage.', 'Doubling V gives twice the ratio V ÷ R.'],
    workedRationale: 'By Ohm’s law (I = V ÷ R), when R is constant, doubling V doubles the current I.',
    sourceRef: 'S-22',
    inDiagnostic: true,
    diagnosticPos: 4,
    options: [
      { label: 'A', body: 'The current halves', isCorrect: false },
      { label: 'B', body: 'The current stays the same', isCorrect: false },
      { label: 'C', body: 'The current doubles', isCorrect: true },
      { label: 'D', body: 'The resistance doubles instead', isCorrect: false, misconceptionCode: 'MIS-02' }
    ]
  },
  {
    displayId: 'Q5',
    competencyCode: 'PHY10-ELE-02',
    kind: 'choice',
    difficulty: 'medium',
    maxMarks: 1,
    stem: 'A student increases the voltage across a metallic resistor kept at a constant 25 °C from 2 V to 4 V. What happens to its resistance?',
    hints: ['Resistance depends on the material, length, area, and temperature.', 'Check whether temperature changed.', 'At constant temperature, V/I remains constant.'],
    workedRationale: 'At constant temperature, the resistance of an ohmic resistor stays constant; increasing voltage increases current proportionally.',
    sourceRef: 'S-22',
    inDiagnostic: true,
    diagnosticPos: 5,
    options: [
      { label: 'A', body: 'The resistance doubles because voltage doubled', isCorrect: false, misconceptionCode: 'MIS-02' },
      { label: 'B', body: 'The resistance stays constant', isCorrect: true },
      { label: 'C', body: 'The resistance drops to zero', isCorrect: false },
      { label: 'D', body: 'The resistance halves', isCorrect: false }
    ]
  },
  {
    displayId: 'Q6',
    competencyCode: 'PHY10-ELE-01',
    kind: 'choice',
    difficulty: 'easy',
    maxMarks: 1,
    stem: 'An ammeter placed before a bulb reads 0.5 A. What will an identical ammeter placed immediately after the bulb read?',
    hints: ['Think about water flowing in a closed pipe.', 'Does the bulb remove charge from the circuit?', 'Current is conserved around a single series loop.'],
    workedRationale: 'Current is the rate of flow of charge. In a single loop, charge is not used up, so the second ammeter also reads 0.5 A.',
    sourceRef: 'S-14',
    inDiagnostic: true,
    diagnosticPos: 6,
    options: [
      { label: 'A', body: '0.8 A', isCorrect: false },
      { label: 'B', body: '0.5 A', isCorrect: true },
      { label: 'C', body: '0.3 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: '0 A', isCorrect: false, misconceptionCode: 'MIS-01' }
    ]
  },
  {
    displayId: 'Q7',
    competencyCode: 'PHY10-ELE-04',
    kind: 'choice',
    difficulty: 'medium',
    maxMarks: 1,
    stem: 'A circuit has V = 12 V and I = 3 A. Which calculation correctly rearranges V = I × R to find the resistance R?',
    hints: ['Start from V = I × R.', 'To isolate R, divide both sides by I.', 'Compare the units: V ÷ A gives Ω.'],
    workedRationale: 'Dividing both sides of V = I × R by I yields R = V ÷ I = 12 ÷ 3 = 4 Ω.',
    sourceRef: 'S-22',
    inDiagnostic: true,
    diagnosticPos: 7,
    options: [
      { label: 'A', body: 'R = 12 × 3 = 36 Ω', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'B', body: 'R = 3 ÷ 12 = 0.25 Ω', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'C', body: 'R = 12 ÷ 3 = 4 Ω', isCorrect: true },
      { label: 'D', body: 'R = 12 − 3 = 9 Ω', isCorrect: false, misconceptionCode: 'GAP-04' }
    ]
  },
  {
    displayId: 'Q8',
    competencyCode: 'PHY10-ELE-04',
    kind: 'choice',
    difficulty: 'medium',
    maxMarks: 1,
    stem: 'To find the current I when you know V = 6 V and R = 2 Ω, which rearranged formula gives I?',
    hints: ['Start with V = I × R.', 'Divide both sides by R to leave I alone.', 'Substitute V = 6 and R = 2 into V ÷ R.'],
    workedRationale: 'From V = I × R, dividing both sides by R gives I = V ÷ R = 6 ÷ 2 = 3 A.',
    sourceRef: 'S-22',
    inDiagnostic: true,
    diagnosticPos: 8,
    options: [
      { label: 'A', body: 'I = V × R = 12 A', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'B', body: 'I = R ÷ V = 0.33 A', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'C', body: 'I = V ÷ R = 3 A', isCorrect: true },
      { label: 'D', body: 'I = V − R = 4 A', isCorrect: false, misconceptionCode: 'GAP-04' }
    ]
  },

  // === Additional 34 Items across PHY10-ELE-01..06 (Total = 42) ===
  // ELE-01: Current and circuits
  {
    displayId: 'Q-101', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'easy', maxMarks: 1,
    stem: 'Three resistors are joined end to end in a single loop. If 0.4 A leaves the positive terminal, what current enters the negative terminal?',
    hints: ['Trace the single loop.', 'No charge branches off anywhere.', 'Current returning equals current leaving.'],
    workedRationale: 'Charge is conserved in a closed series loop, so 0.4 A enters the negative terminal.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: '0.4 A', isCorrect: true },
      { label: 'B', body: '0.1 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'C', body: '0.2 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: '1.2 A', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-102', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'easy', maxMarks: 2,
    stem: 'In a series circuit containing a cell, an ammeter, and a buzzer, where should the ammeter be placed to measure current through the buzzer?',
    hints: ['Does position matter in a single series loop?', 'Every point in a series loop carries the same current.', 'Before or after the buzzer gives the same reading.'],
    workedRationale: 'Because current is identical everywhere in a series circuit, the ammeter reads the same before or after the buzzer.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'Either before or after the buzzer in series', isCorrect: true },
      { label: 'B', body: 'Only before the buzzer, because current disappears afterwards', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'C', body: 'In parallel across the battery terminals', isCorrect: false },
      { label: 'D', body: 'Outside the closed loop', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-103', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'medium', maxMarks: 3,
    stem: 'A student connects a dimmer switch and a lamp in series. When the lamp glows dimly, which statement about current is correct?',
    hints: ['Compare current entering the lamp with current leaving the lamp.', 'What does the lamp actually convert?', 'Current stays equal on both sides of the lamp.'],
    workedRationale: 'The lamp converts electrical energy into light and heat, while the electric current entering and leaving the lamp stays equal.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'Current entering the lamp is smaller than current leaving the cell', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'B', body: 'Current is the same before and after the lamp', isCorrect: true },
      { label: 'C', body: 'Current is completely absorbed by the filament', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: 'Current only flows during the first second', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-104', competencyCode: 'PHY10-ELE-01', kind: 'short_text', difficulty: 'medium', maxMarks: 3,
    stem: 'Explain why both ammeters A1 (before a bulb) and A2 (after the bulb) read the same value in a series circuit.',
    hints: ['Mention the number of paths in a series circuit.', 'Explain what the bulb actually changes (energy, not charge).', 'State that current is equal everywhere in series.'],
    workedRationale: 'In a series circuit there is only one path, so charge is conserved and the current is the same everywhere. The bulb transfers energy to light and heat without using up charge.',
    sourceRef: 'S-14',
    rubricPoints: [
      { pointId: 'rp1', label: 'Same current everywhere in series', maxMarks: 1 },
      { pointId: 'rp2', label: 'Only one path for charge', maxMarks: 1 },
      { pointId: 'rp3', label: 'Energy changes, charge/current is not used up', maxMarks: 1 }
    ]
  },
  {
    displayId: 'Q-105', competencyCode: 'PHY10-ELE-01', kind: 'numeric', difficulty: 'easy', maxMarks: 1,
    stem: 'A total charge of 12 C passes a point in a wire in 4 s. Calculate the electric current in amperes (A).',
    numericKey: 3.0,
    tolerance: 0.05,
    unit: 'A',
    hints: ['Use I = Q ÷ t.', 'Divide charge in coulombs by time in seconds.', '12 ÷ 4 = ?'],
    workedRationale: 'Electric current I = Q ÷ t = 12 C ÷ 4 s = 3.0 A.',
    sourceRef: 'S-14'
  },
  {
    displayId: 'Q-106', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'medium', maxMarks: 2,
    stem: 'Which diagram reading shows a typical series circuit with two bulbs and a battery?',
    hints: ['Compare readings of A1 and A2 in each option.', 'Charge is conserved around a single loop.', 'Choose the option where both meters agree.'],
    workedRationale: 'In a series circuit both ammeters must show the same reading.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'A1 = 0.6 A, A2 = 0.3 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'B', body: 'A1 = 0.6 A, A2 = 0.6 A', isCorrect: true },
      { label: 'C', body: 'A1 = 0.6 A, A2 = 0.0 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: 'A1 = 0.2 A, A2 = 0.6 A', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-107', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'hard', maxMarks: 3,
    stem: 'Conventional current flows from which terminal to which terminal outside the cell?',
    hints: ['Remember the historical convention vs electron flow.', 'Conventional current points from higher to lower potential.', 'Outside the cell it goes from + to −.'],
    workedRationale: 'By convention, electric current direction outside the source is from the positive terminal to the negative terminal.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'Positive terminal to negative terminal', isCorrect: true },
      { label: 'B', body: 'Negative terminal to positive terminal', isCorrect: false },
      { label: 'C', body: 'Both directions stop inside the bulb', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: 'Only inside the battery', isCorrect: false }
    ]
  },

  // ELE-02: Ohm's law
  {
    displayId: 'Q-108', competencyCode: 'PHY10-ELE-02', kind: 'choice', difficulty: 'easy', maxMarks: 3,
    stem: 'For a resistor obeying Ohm’s law at constant temperature, the graph of voltage (V) against current (I) is:',
    hints: ['Recall V = R × I with constant R.', 'This matches y = m x.', 'It is a straight line through the origin.'],
    workedRationale: 'When R is constant, V is directly proportional to I, producing a straight line passing through (0, 0).',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: 'A straight line passing through the origin', isCorrect: true },
      { label: 'B', body: 'A horizontal line', isCorrect: false, misconceptionCode: 'MIS-02' },
      { label: 'C', body: 'A curve falling to zero', isCorrect: false },
      { label: 'D', body: 'A vertical line at 1 A', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-109', competencyCode: 'PHY10-ELE-02', kind: 'choice', difficulty: 'medium', maxMarks: 2,
    stem: 'A 10 Ω ohmic resistor is tested at 1 V and then at 5 V at 25 °C. What is its resistance at 5 V?',
    hints: ['Did the temperature change?', 'Ohm’s law says R stays constant.', 'It remains 10 Ω.'],
    workedRationale: 'At constant temperature, resistance does not depend on voltage, so R remains 10 Ω.',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: '50 Ω', isCorrect: false, misconceptionCode: 'MIS-02' },
      { label: 'B', body: '2 Ω', isCorrect: false },
      { label: 'C', body: '10 Ω', isCorrect: true },
      { label: 'D', body: '5 Ω', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-110', competencyCode: 'PHY10-ELE-02', kind: 'numeric', difficulty: 'medium', maxMarks: 2,
    stem: 'Find the resistance R (in Ω) when V = 6.0 V and I = 1.5 A.',
    numericKey: 4.0,
    tolerance: 0.05,
    unit: 'Ω',
    hints: ['Use R = V ÷ I.', 'Substitute 6.0 V and 1.5 A.', 'Compute 6.0 ÷ 1.5.'],
    workedRationale: 'R = V ÷ I = 6.0 ÷ 1.5 = 4.0 Ω.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-111', competencyCode: 'PHY10-ELE-02', kind: 'numeric', difficulty: 'easy', maxMarks: 2,
    stem: 'A 10 Ω resistor carries a current of 0.3 A. What is the potential difference across it in volts (V)?',
    numericKey: 3.0,
    tolerance: 0.05,
    unit: 'V',
    hints: ['Use V = I × R.', 'Multiply 0.3 by 10.', 'Give the unit V.'],
    workedRationale: 'V = I × R = 0.3 A × 10 Ω = 3.0 V.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-112', competencyCode: 'PHY10-ELE-02', kind: 'numeric', difficulty: 'hard', maxMarks: 3,
    stem: 'Two lab readings at constant temperature give Σ(V×I) = 5.53 and Σ(I×I) = 0.5563. Find the best-fit resistance R in ohms (Ω).',
    numericKey: 9.94,
    tolerance: 0.05,
    unit: 'Ω',
    hints: ['Use R = Σ(V×I) ÷ Σ(I×I).', 'Divide 5.53 by 0.5563.', 'Round to two decimal places with unit Ω.'],
    workedRationale: 'R = Σ(V×I) ÷ Σ(I×I) = 5.53 ÷ 0.5563 = 9.94 Ω.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-113', competencyCode: 'PHY10-ELE-02', kind: 'choice', difficulty: 'hard', maxMarks: 3,
    stem: 'Why does a filament bulb stop obeying Ohm’s law at high voltages?',
    hints: ['Ohm’s law requires constant temperature.', 'High current heats the filament strongly.', 'Higher temperature increases resistance of a metal filament.'],
    workedRationale: 'As current heats the filament, its temperature rises and its resistance increases, so V/I is no longer constant.',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: 'Its temperature rises, increasing resistance', isCorrect: true },
      { label: 'B', body: 'Voltage directly destroys electrons', isCorrect: false, misconceptionCode: 'MIS-02' },
      { label: 'C', body: 'The filament uses up current completely', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: 'Resistance always drops when metals heat up', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-114', competencyCode: 'PHY10-ELE-02', kind: 'choice', difficulty: 'medium', maxMarks: 2,
    stem: 'A student graphs V on the vertical axis and I on the horizontal axis for an ohmic resistor. What does the slope represent?',
    hints: ['Slope is rise divided by run.', 'Here rise is V and run is I.', 'V ÷ I equals resistance.'],
    workedRationale: 'The gradient ΔV ÷ ΔI equals the resistance R in ohms.',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: 'Resistance (R)', isCorrect: true },
      { label: 'B', body: 'Electric power (P)', isCorrect: false },
      { label: 'C', body: 'Charge (Q)', isCorrect: false },
      { label: 'D', body: 'Time (t)', isCorrect: false }
    ]
  },

  // ELE-03: Series and parallel
  {
    displayId: 'Q-115', competencyCode: 'PHY10-ELE-03', kind: 'numeric', difficulty: 'easy', maxMarks: 2,
    stem: 'Two resistors of 4 Ω and 6 Ω are connected in series. What is their combined resistance in ohms (Ω)?',
    numericKey: 10,
    tolerance: 0.05,
    unit: 'Ω',
    hints: ['In series, resistances add directly.', 'R_total = R1 + R2.', '4 + 6 = ?'],
    workedRationale: 'For resistors in series, R_total = 4 Ω + 6 Ω = 10 Ω.',
    sourceRef: 'S-14'
  },
  {
    displayId: 'Q-116', competencyCode: 'PHY10-ELE-03', kind: 'choice', difficulty: 'medium', maxMarks: 2,
    stem: 'When two identical resistors are connected in parallel instead of in series across the same cell, how does the total resistance change?',
    hints: ['Parallel gives charge an extra path.', 'More paths make it easier for current to flow.', 'Total resistance becomes smaller than either individual resistor.'],
    workedRationale: 'Adding a parallel branch creates an additional path for current, reducing the combined resistance.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'It decreases', isCorrect: true },
      { label: 'B', body: 'It doubles', isCorrect: false },
      { label: 'C', body: 'It stays the same', isCorrect: false },
      { label: 'D', body: 'It becomes infinite', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-117', competencyCode: 'PHY10-ELE-03', kind: 'numeric', difficulty: 'hard', maxMarks: 3,
    stem: 'Two resistors of 6 Ω and 3 Ω are connected in parallel across a 6 V supply. Find the total current drawn from the supply in amperes (A).',
    numericKey: 3.0,
    tolerance: 0.05,
    unit: 'A',
    hints: ['Find each branch current using I = V ÷ R.', 'I1 = 6 ÷ 6 = 1 A, I2 = 6 ÷ 3 = 2 A.', 'Add the two branch currents together.'],
    workedRationale: 'Branch currents are 6/6 = 1 A and 6/3 = 2 A, so total current I = 1 + 2 = 3.0 A (equivalently R_eq = 2 Ω, I = 6/2 = 3 A).',
    sourceRef: 'S-14'
  },
  {
    displayId: 'Q-118', competencyCode: 'PHY10-ELE-03', kind: 'numeric', difficulty: 'medium', maxMarks: 2,
    stem: 'A 10 Ω resistor and a 15 Ω resistor are connected in parallel. Find their equivalent resistance in ohms (Ω).',
    numericKey: 6.0,
    tolerance: 0.05,
    unit: 'Ω',
    hints: ['Use 1/R_eq = 1/R1 + 1/R2.', '1/10 + 1/15 = 3/30 + 2/30 = 5/30.', 'Invert 5/30 to find R_eq.'],
    workedRationale: '1/R_eq = 1/10 + 1/15 = 5/30 = 1/6, therefore R_eq = 6.0 Ω.',
    sourceRef: 'S-14'
  },
  {
    displayId: 'Q-119', competencyCode: 'PHY10-ELE-03', kind: 'choice', difficulty: 'easy', maxMarks: 2,
    stem: 'In a parallel circuit with two bulbs, one bulb fuses. What happens to the other bulb?',
    hints: ['Each bulb has its own loop to the cell.', 'Breaking one branch does not open the other branch.', 'The second bulb keeps glowing normally.'],
    workedRationale: 'Each parallel branch connects directly across the supply, so the remaining bulb continues to operate.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'It continues glowing with the same brightness', isCorrect: true },
      { label: 'B', body: 'It turns off because the loop is broken', isCorrect: false },
      { label: 'C', body: 'It receives zero current because the first bulb took it', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: 'Its resistance becomes zero', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-120', competencyCode: 'PHY10-ELE-03', kind: 'choice', difficulty: 'hard', maxMarks: 3,
    stem: 'Two resistors in series carry 0.5 A across a 12 V supply. If one resistor is 10 Ω, what is the resistance of the other?',
    hints: ['First find total resistance R_total = V ÷ I.', 'R_total = 12 ÷ 0.5 = 24 Ω.', 'Subtract the known 10 Ω resistor.'],
    workedRationale: 'R_total = 12 ÷ 0.5 = 24 Ω. Since R_total = R1 + R2, R2 = 24 − 10 = 14 Ω.',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: '14 Ω', isCorrect: true },
      { label: 'B', body: '24 Ω', isCorrect: false },
      { label: 'C', body: '6 Ω', isCorrect: false },
      { label: 'D', body: '2 Ω', isCorrect: false, misconceptionCode: 'GAP-04' }
    ]
  },

  // ELE-04: Rearranging V = IR
  {
    displayId: 'Q-121', competencyCode: 'PHY10-ELE-04', kind: 'numeric', difficulty: 'easy', maxMarks: 1,
    stem: 'A current of 2.0 A flows through a resistor of 5.0 Ω. Calculate the voltage V in volts (V).',
    numericKey: 10.0,
    tolerance: 0.05,
    unit: 'V',
    hints: ['Use V = I × R.', 'Multiply 2.0 by 5.0.', 'Include unit V.'],
    workedRationale: 'V = I × R = 2.0 × 5.0 = 10.0 V.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-122', competencyCode: 'PHY10-ELE-04', kind: 'numeric', difficulty: 'medium', maxMarks: 2,
    stem: 'Find the resistance R (in Ω) when V = 5.0 V and I = 2.5 A.',
    numericKey: 2.0,
    tolerance: 0.05,
    unit: 'Ω',
    hints: ['Rearrange V = I × R to isolate R.', 'Divide V by I.', '5.0 ÷ 2.5 = ?'],
    workedRationale: 'R = V ÷ I = 5.0 ÷ 2.5 = 2.0 Ω.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-123', competencyCode: 'PHY10-ELE-04', kind: 'numeric', difficulty: 'medium', maxMarks: 2,
    stem: 'A 9 V battery is connected across a 4.5 Ω resistor. What is the current I in amperes (A)?',
    numericKey: 2.0,
    tolerance: 0.05,
    unit: 'A',
    hints: ['Rearrange V = I × R for I.', 'I = V ÷ R.', '9 ÷ 4.5 = ?'],
    workedRationale: 'I = V ÷ R = 9 ÷ 4.5 = 2.0 A.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-124', competencyCode: 'PHY10-ELE-04', kind: 'choice', difficulty: 'easy', maxMarks: 1,
    stem: 'Which equation correctly expresses resistance R in terms of voltage V and current I?',
    hints: ['Start from V = I × R.', 'Undo multiplying by I.', 'Divide both sides by I.'],
    workedRationale: 'Dividing V = I × R by I gives R = V ÷ I.',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: 'R = V ÷ I', isCorrect: true },
      { label: 'B', body: 'R = I ÷ V', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'C', body: 'R = V × I', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'D', body: 'R = V + I', isCorrect: false, misconceptionCode: 'GAP-04' }
    ]
  },
  {
    displayId: 'Q-125', competencyCode: 'PHY10-ELE-04', kind: 'numeric', difficulty: 'hard', maxMarks: 2,
    stem: 'A resistor passes 0.25 A at 3.0 V. Find the resistance in ohms (Ω).',
    numericKey: 12.0,
    tolerance: 0.05,
    unit: 'Ω',
    hints: ['Use R = V ÷ I.', 'Dividing by 0.25 is the same as multiplying by 4.', '3.0 ÷ 0.25 = ?'],
    workedRationale: 'R = 3.0 ÷ 0.25 = 12.0 Ω.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-126', competencyCode: 'PHY10-ELE-04', kind: 'numeric', difficulty: 'medium', maxMarks: 2,
    stem: 'What voltage (in V) drives a current of 0.4 A through a 20 Ω resistor?',
    numericKey: 8.0,
    tolerance: 0.05,
    unit: 'V',
    hints: ['Use V = I × R.', 'Multiply 0.4 by 20.', 'Keep unit V.'],
    workedRationale: 'V = 0.4 × 20 = 8.0 V.',
    sourceRef: 'S-22'
  },

  // ELE-05: Measurements and units
  {
    displayId: 'Q-127', competencyCode: 'PHY10-ELE-05', kind: 'numeric', difficulty: 'easy', maxMarks: 1,
    stem: 'Convert 250 mA to amperes (A).',
    numericKey: 0.25,
    tolerance: 0.01,
    unit: 'A',
    hints: ['Divide milliamperes by 1000.', '250 ÷ 1000 = ?'],
    workedRationale: '250 mA ÷ 1000 = 0.25 A.',
    sourceRef: 'S-14'
  },
  {
    displayId: 'Q-128', competencyCode: 'PHY10-ELE-05', kind: 'numeric', difficulty: 'medium', maxMarks: 1,
    stem: 'Convert 9940 mΩ into ohms (Ω).',
    numericKey: 9.94,
    tolerance: 0.02,
    unit: 'Ω',
    hints: ['1 Ω = 1000 mΩ.', 'Divide by 1000.', '9940 ÷ 1000 = ?'],
    workedRationale: '9940 mΩ = 9940 ÷ 1000 = 9.94 Ω.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-129', competencyCode: 'PHY10-ELE-05', kind: 'choice', difficulty: 'easy', maxMarks: 1,
    stem: 'How is a voltmeter correctly connected to measure the potential difference across a resistor?',
    hints: ['A voltmeter compares two points across the component.', 'An ammeter goes in series; a voltmeter goes across.', 'Voltmeters are connected in parallel.'],
    workedRationale: 'A voltmeter is always connected in parallel across the component whose potential difference is measured.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'In parallel across the resistor', isCorrect: true },
      { label: 'B', body: 'In series with the battery only', isCorrect: false },
      { label: 'C', body: 'Replacing the resistor completely', isCorrect: false },
      { label: 'D', body: 'Not connected to the circuit', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-130', competencyCode: 'PHY10-ELE-05', kind: 'numeric', difficulty: 'hard', maxMarks: 2,
    stem: 'A resistor is 2.2 kΩ. What is its value in ohms (Ω)?',
    numericKey: 2200,
    tolerance: 5,
    unit: 'Ω',
    hints: ['1 kΩ = 1000 Ω.', 'Multiply 2.2 by 1000.'],
    workedRationale: '2.2 kΩ × 1000 = 2200 Ω.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-131', competencyCode: 'PHY10-ELE-05', kind: 'choice', difficulty: 'medium', maxMarks: 1,
    stem: 'Which expression is dimensionally invalid?',
    hints: ['Only quantities with the same unit dimension can be added.', 'Check whether volts and amperes can be added directly.'],
    workedRationale: 'You cannot add voltage (V) and current (A) because they measure different physical quantities.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: '5 V + 2 A', isCorrect: true },
      { label: 'B', body: '500 mA + 0.5 A', isCorrect: false },
      { label: 'C', body: '2 V + 3 V', isCorrect: false },
      { label: 'D', body: '4 Ω + 6 Ω', isCorrect: false }
    ]
  },

  // ELE-06: Electrical power (note: NO approved content_source linked to ELE-06 so TeachPilot tests NO_APPROVED_SOURCE!)
  {
    displayId: 'Q-132', competencyCode: 'PHY10-ELE-06', kind: 'numeric', difficulty: 'easy', maxMarks: 2,
    stem: 'A bulb operates at 6 V and draws 0.5 A. Calculate its electrical power in watts (W).',
    numericKey: 3.0,
    tolerance: 0.05,
    unit: 'W',
    hints: ['Use P = V × I.', 'Multiply 6 V by 0.5 A.'],
    workedRationale: 'P = V × I = 6 × 0.5 = 3.0 W.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-133', competencyCode: 'PHY10-ELE-06', kind: 'numeric', difficulty: 'medium', maxMarks: 2,
    stem: 'An appliance rated at 12 W runs on a 6 V supply. Find the current it draws in amperes (A).',
    numericKey: 2.0,
    tolerance: 0.05,
    unit: 'A',
    hints: ['Start from P = V × I.', 'Rearrange to I = P ÷ V.'],
    workedRationale: 'I = P ÷ V = 12 ÷ 6 = 2.0 A.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-134', competencyCode: 'PHY10-ELE-06', kind: 'numeric', difficulty: 'hard', maxMarks: 3,
    stem: 'A 4 Ω resistor carries 2 A of current. Calculate the power dissipated in watts (W).',
    numericKey: 16.0,
    tolerance: 0.1,
    unit: 'W',
    hints: ['Use P = I² × R.', 'Compute 2² × 4.'],
    workedRationale: 'P = I² × R = 4 × 4 = 16.0 W.',
    sourceRef: 'S-22'
  },
  {
    displayId: 'Q-135', competencyCode: 'PHY10-ELE-06', kind: 'choice', difficulty: 'easy', maxMarks: 1,
    stem: 'What is the SI unit of electrical power?',
    hints: ['Power is joules per second.', 'Named after James Watt.'],
    workedRationale: 'The SI unit of power is the watt (W).',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: 'Watt (W)', isCorrect: true },
      { label: 'B', body: 'Ohm (Ω)', isCorrect: false },
      { label: 'C', body: 'Volt (V)', isCorrect: false },
      { label: 'D', body: 'Ampere (A)', isCorrect: false }
    ]
  },

  // Extra item in review queue for Dr. Sameer Joshi (AC-S8)
  {
    displayId: 'Q-136', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'easy', maxMarks: 1,
    stem: 'Two bulbs in series glow equally brightly. If a meter after bulb 1 reads 0.4 A, what does a meter before bulb 1 read?',
    hints: ['Current is equal everywhere in a single loop.'],
    workedRationale: 'In series, current before and after bulb 1 is equal (0.4 A).',
    sourceRef: 'S-14',
    status: 'in_review',
    options: [
      { label: 'A', body: '0.4 A', isCorrect: true },
      { label: 'B', body: '0.8 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'C', body: '0.2 A', isCorrect: false },
      { label: 'D', body: '0.0 A', isCorrect: false }
    ]
  },
  // Extra numeric/choice items for rich non-repeating re-test & practice sets
  {
    displayId: 'Q-137', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'medium', maxMarks: 1,
    stem: 'In a re-test circuit, meter A1 before a resistor reads 0.7 A. What does meter A2 after the resistor read?',
    hints: ['Charge is conserved around the single loop.'],
    workedRationale: 'Current is the same before and after the resistor: 0.7 A.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: '0.7 A', isCorrect: true },
      { label: 'B', body: '0.5 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'C', body: '0.3 A', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'D', body: '0.0 A', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-138', competencyCode: 'PHY10-ELE-01', kind: 'choice', difficulty: 'medium', maxMarks: 1,
    stem: 'When current passes through a heating element in a single loop, which statement is true?',
    hints: ['Distinguish energy from electric current.'],
    workedRationale: 'Electrical energy is converted to thermal energy, while current stays the same on both sides.',
    sourceRef: 'S-14',
    options: [
      { label: 'A', body: 'Energy is converted to heat, current stays equal', isCorrect: true },
      { label: 'B', body: 'Current is used up to make heat', isCorrect: false, misconceptionCode: 'MIS-01' },
      { label: 'C', body: 'Voltage increases inside the heater', isCorrect: false },
      { label: 'D', body: 'Charge stops moving after the heater', isCorrect: false, misconceptionCode: 'MIS-01' }
    ]
  },
  {
    displayId: 'Q-139', competencyCode: 'PHY10-ELE-02', kind: 'choice', difficulty: 'easy', maxMarks: 1,
    stem: 'At fixed temperature, raising the voltage across a 10 Ω wire from 3 V to 6 V changes its resistance to:',
    hints: ['Does voltage change the physical resistance of an ohmic wire?'],
    workedRationale: 'At fixed temperature the resistance stays 10 Ω while the current doubles from 0.3 A to 0.6 A.',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: '10 Ω (unchanged)', isCorrect: true },
      { label: 'B', body: '20 Ω (doubled)', isCorrect: false, misconceptionCode: 'MIS-02' },
      { label: 'C', body: '5 Ω (halved)', isCorrect: false },
      { label: 'D', body: '6 Ω', isCorrect: false }
    ]
  },
  {
    displayId: 'Q-140', competencyCode: 'PHY10-ELE-04', kind: 'choice', difficulty: 'medium', maxMarks: 1,
    stem: 'Given V = 15 V and I = 3 A, calculate R.',
    hints: ['R = V ÷ I.'],
    workedRationale: 'R = 15 ÷ 3 = 5 Ω.',
    sourceRef: 'S-22',
    options: [
      { label: 'A', body: '5 Ω', isCorrect: true },
      { label: 'B', body: '45 Ω', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'C', body: '0.2 Ω', isCorrect: false, misconceptionCode: 'GAP-04' },
      { label: 'D', body: '12 Ω', isCorrect: false, misconceptionCode: 'GAP-04' }
    ]
  }
];
