import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ELECTRICITY_BLUEPRINT,
  ELECTRICITY_COMPETENCY_EDGES,
  OHM_LAW_REFERENCE_READINGS,
  OHM_LAW_V3_CONFIG,
  TWO_WAY_SWITCH_RUBRIC,
  fitResistanceThroughOrigin
} from '@ai/domain';
import { getConfig } from '../config.js';
import { hashPassword, randomToken } from '../lib/crypto.js';
import { recomputeMisconceptionsForEnrolment, recordMasteryEventAndRecompute } from '../lib/evidence.js';
import { ELECTRICITY_ITEM_BANK } from './itemBank.js';
import { closePools, getAdminPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');

const LEARNERS_10B = [
  'Aarav Kulkarni', 'Diya Deshmukh', 'Imran Shaikh', 'Meher Joshi', 'Rohan Patil',
  'Sana Khan', 'Kabir Nair', 'Ananya Kale', 'Vihaan Shinde', 'Ishita Jadhav',
  'Arjun Pawar', 'Tanvi More', 'Devansh Raut', 'Nisha Gaikwad', 'Siddharth Bhosale',
  'Priya Sonawane', 'Raghav Chavan', 'Kavita Wagh', 'Omkar Sawant', 'Snehal Mane',
  'Yash Gokhale', 'Aditi Salunkhe', 'Pranav Thorat', 'Riya Patwardhan', 'Nikhil Kadam',
  'Meera Chitale', 'Harshvardhan Tambe', 'Shruti Gadgil', 'Kunal Phadke', 'Pooja Bapat',
  'Atharva Kulkarni', 'Sakshi Mahajan', 'Tanmay Apte', 'Gauri Ranade', 'Sameer Inamdar',
  'Vaishnavi Naik', 'Mihir Paranjpe', 'Zoya Mirza'
];

// Minimal valid 1×1 PNG for seeded sample evidence file
const SAMPLE_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

type Scenario = 'fresh' | 'live' | 'complete';

function parseArgs(): { scenario: Scenario; reset: boolean; confirm: string } {
  const args = process.argv.slice(2);
  let scenario: Scenario = 'complete';
  let reset = false;
  let confirm = '';
  for (const a of args) {
    if (a.startsWith('--scenario=')) {
      const s = a.split('=')[1];
      if (s === 'fresh' || s === 'live' || s === 'complete') scenario = s;
    } else if (a === '--reset') {
      reset = true;
    } else if (a.startsWith('--confirm=')) {
      confirm = a.split('=')[1] ?? '';
    }
  }
  return { scenario, reset, confirm };
}

export async function runSeed(scenario: Scenario = 'complete', reset = false): Promise<void> {
  const cfg = getConfig();
  const pool = getAdminPool();
  const client = await pool.connect();

  // Generate local temporary demo password (kept OUT of git!)
  const tempPassword = process.env['DEMO_PASSWORD'] || `Demo-${randomToken(6)}`;
  const pwHash = await hashPassword(tempPassword);

  try {
    await client.query('BEGIN');

    if (reset) {
      // Never truncate non-demo records! Delete strictly rows belonging to demo organizations.
      const demoOrgs = await client.query(`SELECT id FROM organization WHERE is_demo = true`);
      const ids = demoOrgs.rows.map((r) => r.id as string);
      if (ids.length > 0) {
        const tenantTables = [
          'audit_event', 'idempotency_key', 'ai_call', 'daily_budget', 'job',
          'counsellor_note', 'guidance_plan', 'guidance_consent', 'path_skill', 'career_path',
          'share_link', 'skill_score', 'evidence_file', 'skill_submission', 'rubric_version', 'skill',
          'lesson_plan_source', 'lesson_plan_version', 'lesson_plan',
          'lab_notebook', 'lab_observation', 'lab_run', 'experiment_version', 'experiment',
          'mastery_event', 'mastery_state', 'assignment', 'practice_item', 'practice_set',
          'decision_history', 'learner_misconception', 'mark', 'response', 'attempt',
          'assessment_item', 'assessment', 'blueprint', 'review_decision', 'item_option',
          'item', 'content_source', 'misconception', 'competency_edge', 'competency',
          'guardian_consent', 'programme', 'teacher_assignment', 'enrolment', 'class_group',
          'user_session', 'app_user'
        ];
        for (const t of tenantTables) {
          await client.query(`DELETE FROM ${t} WHERE organization_id = ANY($1::uuid[])`, [ids]);
        }
        await client.query(`DELETE FROM organization WHERE id = ANY($1::uuid[])`, [ids]);
      }
      console.log('[seed] Reset demo organizations only.');
    }

    // 1. Primary Demo Org: Saraswati Vidya Niketan, Nashik
    const orgRes = await client.query(
      `INSERT INTO organization (slug, name, timezone, is_demo)
       VALUES ('svn-nashik', 'Saraswati Vidya Niketan, Nashik', 'Asia/Kolkata', true)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`
    );
    const orgId = orgRes.rows[0]!.id as string;

    // Check early if SVN is already seeded so ordinary re-runs NEVER rotate existing passwords or overwrite teacher work
    const existingEnr = await client.query(`SELECT count(*)::int AS cnt FROM enrolment WHERE organization_id = $1`, [orgId]);
    if (!reset && (existingEnr.rows[0]?.cnt ?? 0) >= 38) {
      await client.query('COMMIT');
      console.log(`[seed] SVN Nashik already seeded (${existingEnr.rows[0]!.cnt} learners). Existing passwords and overrides preserved. Use --reset --confirm=RESET_DEMO_ONLY to rebuild.`);
      return;
    }

    // 2. Second Isolated Demo Tenant (with overlapping display IDs!)
    const org2Res = await client.query(
      `INSERT INTO organization (slug, name, timezone, is_demo)
       VALUES ('deccan-pune', 'Deccan Public School, Pune', 'Asia/Kolkata', true)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`
    );
    const org2Id = org2Res.rows[0]!.id as string;

    // Helper to upsert user (only replaces password_hash when explicitly resetting or creating a new user)
    const upsertUser = async (oId: string, email: string, fullName: string, roles: string[]): Promise<string> => {
      const r = await client.query(
        reset
          ? `INSERT INTO app_user (organization_id, email, full_name, password_hash, roles, status, is_demo)
             VALUES ($1,$2,$3,$4,$5,'active',true)
             ON CONFLICT (organization_id, email) DO UPDATE SET full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash
             RETURNING id`
          : `INSERT INTO app_user (organization_id, email, full_name, password_hash, roles, status, is_demo)
             VALUES ($1,$2,$3,$4,$5,'active',true)
             ON CONFLICT (organization_id, email) DO UPDATE SET full_name = EXCLUDED.full_name
             RETURNING id`,
        [oId, email, fullName, pwHash, roles]
      );
      return r.rows[0]!.id as string;
    };

    // Staff for SVN Nashik
    const kavyaId = await upsertUser(orgId, 'kavya@svn-nashik.example', 'Kavya Iyer', ['teacher']);
    const sameerId = await upsertUser(orgId, 'sameer@svn-nashik.example', 'Dr. Sameer Joshi', ['reviewer']);
    const nilimaId = await upsertUser(orgId, 'nilima@svn-nashik.example', 'Nilima Pawar', ['coordinator']);
    const prakashId = await upsertUser(orgId, 'prakash@svn-nashik.example', 'Prakash More', ['trainer']);
    const anitaId = await upsertUser(orgId, 'anita@svn-nashik.example', 'Anita Desai', ['counsellor']);
    const adminId = await upsertUser(orgId, 'admin@svn-nashik.example', 'Rajesh Kulkarni', ['admin']);

    // Isolated tenant staff with overlapping display IDs
    await upsertUser(org2Id, 'teacher@deccan-pune.example', 'Sneha Joshi (Isolated Tenant)', ['teacher']);
    await client.query(
      `INSERT INTO class_group (organization_id, display_id, name, grade, section)
       VALUES ($1, 'CLS-10B', '10-B', '10', 'B') ON CONFLICT (organization_id, display_id) DO NOTHING`,
      [org2Id]
    );

    // Classes: 10-B (assigned to Kavya) and 9-A (UNASSIGNED — for T-13!)
    const cls10BRes = await client.query(
      `INSERT INTO class_group (organization_id, display_id, name, grade, section, created_by, updated_by)
       VALUES ($1, 'CLS-10B', '10-B', '10', 'B', $2, $2)
       ON CONFLICT (organization_id, display_id) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [orgId, adminId]
    );
    const cls10BId = cls10BRes.rows[0]!.id as string;

    await client.query(
      `INSERT INTO class_group (organization_id, display_id, name, grade, section, created_by, updated_by)
       VALUES ($1, 'CLS-9A', '9-A', '9', 'A', $2, $2)
       ON CONFLICT (organization_id, display_id) DO NOTHING`,
      [orgId, adminId]
    );

    await client.query(
      `INSERT INTO teacher_assignment (organization_id, class_id, teacher_id, subject, created_by, updated_by)
       VALUES ($1, $2, $3, 'Physics', $4, $4) ON CONFLICT DO NOTHING`,
      [orgId, cls10BId, kavyaId, adminId]
    );

    // 38 Learners in Class 10-B
    const enrolments: Array<{ id: string; learnerId: string; name: string; roll: number }> = [];
    for (let i = 0; i < LEARNERS_10B.length; i++) {
      const name = LEARNERS_10B[i]!;
      const roll = i + 1;
      const slug = name.split(' ')[0]!.toLowerCase();
      const email = i < 6 ? `${slug}@svn-nashik.example` : `${slug}.${roll}@svn-nashik.example`;
      const learnerId = await upsertUser(orgId, email, name, ['learner']);
      const enrRes = await client.query(
        `INSERT INTO enrolment (organization_id, class_id, learner_id, roll_number, display_code, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$6)
         ON CONFLICT (class_id, roll_number) DO UPDATE SET learner_id = EXCLUDED.learner_id
         RETURNING id`,
        [orgId, cls10BId, learnerId, roll, `10B-${String(roll).padStart(2, '0')}`, adminId]
      );
      enrolments.push({ id: enrRes.rows[0]!.id as string, learnerId, name, roll });
    }

    // 6 Electricity Competencies
    const compSpecs = [
      { code: 'PHY10-ELE-01', title: 'Current and circuits', desc: 'Charge flow, closed loops, and conservation of current in series circuits.', order: 1 },
      { code: 'PHY10-ELE-02', title: "Ohm's law", desc: 'Relationship between voltage, current, and resistance at constant temperature.', order: 2 },
      { code: 'PHY10-ELE-03', title: 'Series and parallel', desc: 'Equivalent resistance and current sharing in series and parallel networks.', order: 3 },
      { code: 'PHY10-ELE-04', title: 'Rearranging V = I × R', desc: 'Solving for voltage, current, or resistance cleanly with units.', order: 4 },
      { code: 'PHY10-ELE-05', title: 'Measurements and units', desc: 'Ammeter/voltmeter placement, unit conversions (mA/A, mΩ/Ω, kΩ/Ω).', order: 5 },
      { code: 'PHY10-ELE-06', title: 'Electrical power', desc: 'Computing electrical power from voltage, current, and resistance.', order: 6 }
    ];
    const compIds = new Map<string, string>();
    for (const c of compSpecs) {
      const r = await client.query(
        `INSERT INTO competency (organization_id, code, unit, title, description, order_index, created_by, updated_by)
         VALUES ($1,$2,'electricity',$3,$4,$5,$6,$6)
         ON CONFLICT (organization_id, code) DO UPDATE SET title = EXCLUDED.title
         RETURNING id`,
        [orgId, c.code, c.title, c.desc, c.order, nilimaId]
      );
      compIds.set(c.code, r.rows[0]!.id as string);
    }

    for (const edge of ELECTRICITY_COMPETENCY_EDGES) {
      await client.query(
        `INSERT INTO competency_edge (organization_id, from_competency_id, to_competency_id, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$4) ON CONFLICT DO NOTHING`,
        [orgId, compIds.get(edge.from), compIds.get(edge.to), nilimaId]
      );
    }

    // 3 Misconceptions / Gaps
    const miscSpecs = [
      {
        code: 'MIS-01',
        comp: 'PHY10-ELE-01',
        title: 'Current is used up as it passes through a bulb',
        prompt: "Let's look at current at two points in a circuit again.",
        label: "Ohm's law experiment, part B",
        kind: 'lab',
        ref: 'ohm-law'
      },
      {
        code: 'MIS-02',
        comp: 'PHY10-ELE-02',
        title: 'A bigger voltage changes the resistance of a wire',
        prompt: "Let's compare voltage and resistance at constant temperature.",
        label: "Ohm's law V-I graph check",
        kind: 'lab',
        ref: 'ohm-law'
      },
      {
        code: 'GAP-04',
        comp: 'PHY10-ELE-04',
        title: 'Cannot rearrange V = I × R',
        prompt: "Let's practise rearranging V = I × R step by step.",
        label: 'Practice set REARR-1',
        kind: 'practice',
        ref: 'PHY10-ELE-04'
      }
    ];
    const miscIds = new Map<string, string>();
    for (const m of miscSpecs) {
      const r = await client.query(
        `INSERT INTO misconception (organization_id, code, unit, competency_id, title, learner_prompt, linked_activity_label, linked_activity_kind, linked_activity_ref, status, created_by, updated_by)
         VALUES ($1,$2,'electricity',$3,$4,$5,$6,$7,$8,'approved',$9,$9)
         ON CONFLICT (organization_id, code) DO UPDATE SET title = EXCLUDED.title
         RETURNING id`,
        [orgId, m.code, compIds.get(m.comp), m.title, m.prompt, m.label, m.kind, m.ref, sameerId]
      );
      miscIds.set(m.code, r.rows[0]!.id as string);
    }

    // Approved Original Source Notes (S-14, S-22) + 1 retired note (S-09). Note: ELE-06 intentionally has NO approved source!
    await client.query(
      `INSERT INTO content_source (organization_id, code, competency_id, title, page_ref, passage, author_id, status, reviewed_by, reviewed_at, created_by, updated_by)
       VALUES
         ($1,'S-14',$2,'Current in Series Circuits','Source S-14, page 3','Electric current is the rate of flow of electric charge. In a single closed series loop, there is only one path for charge, so an ammeter placed before a bulb reads the exact same value as an ammeter placed after the bulb. The bulb converts electrical energy into light and heat; charge and current are conserved and never used up.',$4,'approved',$5,now(),$4,$4),
         ($1,'S-22',$3,'Ohm’s Law and Rearranging V = I × R','Source S-22, page 5','At constant temperature (25 °C), the current I through a metallic conductor is directly proportional to the potential difference V across its ends: V = I × R. Resistance R is a fixed property of the conductor and does not change simply because V increases. To solve for current use I = V ÷ R; to solve for resistance use R = V ÷ I. For example, if V = 6 V and R = 3 Ω, then I = 6 ÷ 3 = 2 A.',$4,'approved',$5,now(),$4,$4),
         ($1,'S-09',$2,'Legacy Bulb Brightness Note (Retired)','Source S-09, page 1','Historical teacher handout superseded by Source S-14 on 12 December 2026.',$4,'retired',$5,now(),$4,$4)
       ON CONFLICT (organization_id, code, version) DO NOTHING`,
      [orgId, compIds.get('PHY10-ELE-01'), compIds.get('PHY10-ELE-02'), kavyaId, sameerId]
    );

    // 42 Original Questions
    const itemIdsByDisplay = new Map<string, string>();
    const itemOptionsMap = new Map<string, Array<{ id: string; label: string; isCorrect: boolean; miscCode?: string }>>();

    for (const spec of ELECTRICITY_ITEM_BANK) {
      const status = spec.status ?? 'approved';
      const ir = await client.query(
        `INSERT INTO item (organization_id, display_id, competency_id, kind, stem, difficulty, max_marks, numeric_key, tolerance, unit, hints, worked_rationale, rubric_points, source_ref, author_id, status, review_label, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'Simulated demo approval',$15,$15)
         ON CONFLICT (organization_id, display_id) DO UPDATE SET stem = EXCLUDED.stem
         RETURNING id`,
        [
          orgId,
          spec.displayId,
          compIds.get(spec.competencyCode),
          spec.kind,
          spec.stem,
          spec.difficulty,
          spec.maxMarks,
          spec.numericKey ?? null,
          spec.tolerance ?? null,
          spec.unit ?? null,
          JSON.stringify(spec.hints),
          spec.workedRationale,
          JSON.stringify(spec.rubricPoints ?? []),
          spec.sourceRef,
          kavyaId,
          status
        ]
      );
      const itemId = ir.rows[0]!.id as string;
      itemIdsByDisplay.set(spec.displayId, itemId);

      if (spec.options) {
        const savedOpts: Array<{ id: string; label: string; isCorrect: boolean; miscCode?: string }> = [];
        for (const opt of spec.options) {
          const or = await client.query(
            `INSERT INTO item_option (organization_id, item_id, label, body, is_correct, misconception_id, created_by, updated_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
             ON CONFLICT (item_id, label) DO UPDATE SET body = EXCLUDED.body, is_correct = EXCLUDED.is_correct
             RETURNING id`,
            [orgId, itemId, opt.label, opt.body, opt.isCorrect, opt.misconceptionCode ? miscIds.get(opt.misconceptionCode) : null, kavyaId]
          );
          savedOpts.push({ id: or.rows[0]!.id as string, label: opt.label, isCorrect: opt.isCorrect, miscCode: opt.misconceptionCode });
        }
        itemOptionsMap.set(spec.displayId, savedOpts);
      }
    }

    // Blueprint (25 marks)
    const bpRes = await client.query(
      `INSERT INTO blueprint (organization_id, code, name, unit, cells, total_marks, status, created_by, updated_by)
       VALUES ($1, 'BP-ELE-25', 'Electricity Unit Test (25 marks)', 'electricity', $2, 25, 'active', $3, $3)
       ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [orgId, JSON.stringify(DEFAULT_ELECTRICITY_BLUEPRINT), nilimaId]
    );
    const bpId = bpRes.rows[0]!.id as string;

    // Experiments: Ohm's law v3 (P0) + Acid-base titration v1 (P1) + Dilution v1 (P1)
    const ohmExpRes = await client.query(
      `INSERT INTO experiment (organization_id, code, subject, title, competency_id, created_by, updated_by)
       VALUES ($1, 'ohm-law', 'physics', 'Ohm''s Law (two ammeters)', $2, $3, $3)
       ON CONFLICT (organization_id, code) DO UPDATE SET title = EXCLUDED.title
       RETURNING id`,
      [orgId, compIds.get('PHY10-ELE-02'), sameerId]
    );
    const ohmVerRes = await client.query(
      `INSERT INTO experiment_version (organization_id, experiment_id, version_label, equation_id, aim, config, safety_notice, status, created_by, updated_by)
       VALUES ($1,$2,'ohm-law v3','ohm_law_v3','Find how current depends on voltage for a resistor and verify current at two points in series.',$3,'Do real circuit work in the laboratory, with your teacher.','approved',$4,$4)
       ON CONFLICT (experiment_id, version_label) DO UPDATE SET aim = EXCLUDED.aim
       RETURNING id`,
      [orgId, ohmExpRes.rows[0]!.id, JSON.stringify(OHM_LAW_V3_CONFIG), sameerId]
    );
    const ohmVerId = ohmVerRes.rows[0]!.id as string;

    const titrExpRes = await client.query(
      `INSERT INTO experiment (organization_id, code, subject, title, created_by, updated_by)
       VALUES ($1, 'acid-base-titration', 'chemistry', 'Acid-Base Titration (P1)', $2, $2)
       ON CONFLICT (organization_id, code) DO UPDATE SET title = EXCLUDED.title RETURNING id`,
      [orgId, sameerId]
    );
    await client.query(
      `INSERT INTO experiment_version (organization_id, experiment_id, version_label, equation_id, aim, config, safety_notice, status, created_by, updated_by)
       VALUES ($1,$2,'titration v1','titration_1to1_v1','Determine the concentration of 25.0 mL HCl using 0.100 M NaOH (1:1 reaction).',$3,'Do chemical titrations only in the supervised laboratory, with your teacher.','approved',$4,$4)
       ON CONFLICT (experiment_id, version_label) DO NOTHING`,
      [orgId, titrExpRes.rows[0]!.id, JSON.stringify({ acidVolumeMl: 25.0, baseMolarity: 0.1, trialsRef: [24.4, 24.5, 24.6] }), sameerId]
    );

    const dilExpRes = await client.query(
      `INSERT INTO experiment (organization_id, code, subject, title, created_by, updated_by)
       VALUES ($1, 'solution-dilution', 'chemistry', 'Solution Dilution (P1)', $2, $2)
       ON CONFLICT (organization_id, code) DO UPDATE SET title = EXCLUDED.title RETURNING id`,
      [orgId, sameerId]
    );
    await client.query(
      `INSERT INTO experiment_version (organization_id, experiment_id, version_label, equation_id, aim, config, safety_notice, status, created_by, updated_by)
       VALUES ($1,$2,'dilution v1','dilution_v1','Explore C1 × V1 = C2 × V2 dilution with clear colour words.',$3,'Do chemical preparation only in the supervised laboratory, with your teacher.','approved',$4,$4)
       ON CONFLICT (experiment_id, version_label) DO NOTHING`,
      [orgId, dilExpRes.rows[0]!.id, JSON.stringify({ maxC1: 2.0, maxV2: 1000 }), sameerId]
    );

    // Assessments: Diagnostic (7 Dec 2026), Unit test (11 Jan 2027 draft with short-answer Q-104), Re-test (18 Dec 2026)
    const diagStatus = scenario === 'complete' ? 'released' : 'published';
    const diagRes = await client.query(
      `INSERT INTO assessment (organization_id, display_id, class_id, title, kind, opens_at, duration_min, status, published_at, released_at, created_by, updated_by)
       VALUES ($1,'ASMT-DIAG-01',$2,'Electricity Diagnostic (8 items)','diagnostic','2026-12-07T04:30:00Z',15,$4,'2026-12-07T04:00:00Z',$5,$3,$3)
       ON CONFLICT (organization_id, display_id) DO UPDATE SET title = EXCLUDED.title, status = EXCLUDED.status
       RETURNING id`,
      [orgId, cls10BId, kavyaId, diagStatus, scenario === 'complete' ? '2026-12-07T05:00:00Z' : null]
    );
    const diagId = diagRes.rows[0]!.id as string;
    const diagItems = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8'];
    for (let i = 0; i < diagItems.length; i++) {
      await client.query(
        `INSERT INTO assessment_item (organization_id, assessment_id, item_id, position, marks, created_by, updated_by)
         VALUES ($1,$2,$3,$4,1,$5,$5) ON CONFLICT DO NOTHING`,
        [orgId, diagId, itemIdsByDisplay.get(diagItems[i]!), i + 1, kavyaId]
      );
    }

    // Future paper for T-14 test + short-answer anonymous marking demo (AC-S5)
    const futureRes = await client.query(
      `INSERT INTO assessment (organization_id, display_id, class_id, blueprint_id, title, kind, opens_at, duration_min, status, created_by, updated_by)
       VALUES ($1,'ASMT-UNIT-14',$2,$3,'Unit test: Electricity (25 marks)','unit_test','2027-01-11T04:30:00Z',40,'draft',$4,$4)
       ON CONFLICT (organization_id, display_id) DO UPDATE SET title = EXCLUDED.title RETURNING id`,
      [orgId, cls10BId, bpId, kavyaId]
    );
    const futureId = futureRes.rows[0]!.id as string;
    await client.query(
      `INSERT INTO assessment_item (organization_id, assessment_id, item_id, position, marks, created_by, updated_by)
       VALUES ($1,$2,$3,1,3,$4,$4) ON CONFLICT DO NOTHING`,
      [orgId, futureId, itemIdsByDisplay.get('Q-104'), kavyaId]
    );

    const retestRes = await client.query(
      `INSERT INTO assessment (organization_id, display_id, class_id, title, kind, opens_at, duration_min, status, published_at, released_at, created_by, updated_by)
       VALUES ($1,'ASMT-RETEST-01',$2,'Electricity Re-test (18 Dec)','retest','2026-12-18T04:30:00Z',15,'released','2026-12-18T04:00:00Z','2026-12-18T05:00:00Z',$3,$3)
       ON CONFLICT (organization_id, display_id) DO UPDATE SET title = EXCLUDED.title RETURNING id`,
      [orgId, cls10BId, kavyaId]
    );
    const retestId = retestRes.rows[0]!.id as string;
    const retestItems = ['Q-137', 'Q-138', 'Q-101'];
    for (let i = 0; i < retestItems.length; i++) {
      await client.query(
        `INSERT INTO assessment_item (organization_id, assessment_id, item_id, position, marks, created_by, updated_by)
         VALUES ($1,$2,$3,$4,1,$5,$5) ON CONFLICT DO NOTHING`,
        [orgId, retestId, itemIdsByDisplay.get(retestItems[i]!), i + 1, kavyaId]
      );
    }

    // Vocational Programme, Skill, Rubric & CareerPaths (AC-M6 / AC-M7)
    const progRes = await client.query(
      `INSERT INTO programme (organization_id, code, name, trainer_id, created_by, updated_by)
       VALUES ($1, 'VOC-ELEC', 'Electrical Wiring Basics', $2, $3, $3)
       ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [orgId, prakashId, adminId]
    );
    const skillRes = await client.query(
      `INSERT INTO skill (organization_id, code, title, programme_id, requires_supervision, created_by, updated_by)
       VALUES ($1, 'ELEC-TWO-WAY', 'Wire a two-way switch for a staircase lamp', $2, true, $3, $3)
       ON CONFLICT (organization_id, code) DO UPDATE SET title = EXCLUDED.title RETURNING id`,
      [orgId, progRes.rows[0]!.id, prakashId]
    );
    const rvRes = await client.query(
      `INSERT INTO rubric_version (organization_id, skill_id, version_label, criteria, pass_threshold, status, created_by, updated_by)
       VALUES ($1, $2, 'v1', $3, 70, 'approved', $4, $4)
       ON CONFLICT (skill_id, version_label) DO UPDATE SET criteria = EXCLUDED.criteria RETURNING id`,
      [orgId, skillRes.rows[0]!.id, JSON.stringify(TWO_WAY_SWITCH_RUBRIC), sameerId]
    );

    // 6 Current Career Paths across 4 fields + 1 stale path (hidden automatically!)
    const careerData = [
      {
        code: 'elec-tech', title: 'Electrical technician', field: 'Electrical',
        summary: 'Install, inspect, and repair domestic and workshop electrical circuits safely.',
        link: 'https://www.skillindiadigital.gov.in/', reviewed: '2026-11-15',
        skills: [
          { key: 'basic_elec', label: 'Basic electricity', imp: 3 },
          { key: 'wiring', label: 'Domestic wiring', imp: 3 },
          { key: 'diagrams', label: 'Reading circuit diagrams', imp: 2 },
          { key: 'safety', label: 'Electrical safety', imp: 3 },
          { key: 'comms', label: 'Customer communication', imp: 1 }
        ]
      },
      {
        code: 'electronics-repair', title: 'Electronics service technician', field: 'Electronics',
        summary: 'Diagnose and repair household electronics, meters, and control boards.',
        link: 'https://www.skillindiadigital.gov.in/', reviewed: '2026-11-10',
        skills: [
          { key: 'basic_elec', label: 'Basic electricity', imp: 3 },
          { key: 'diagrams', label: 'Reading circuit diagrams', imp: 3 },
          { key: 'soldering', label: 'PCB assembly & soldering', imp: 2 },
          { key: 'safety', label: 'Electrical safety', imp: 2 }
        ]
      },
      {
        code: 'elec-eng', title: 'Electrical engineering diploma', field: 'Engineering',
        summary: 'Study machines, power systems, instrumentation, and industrial automation.',
        link: 'https://www.aicte-india.org/', reviewed: '2026-11-20',
        skills: [
          { key: 'basic_elec', label: 'Basic electricity', imp: 3 },
          { key: 'diagrams', label: 'Reading circuit diagrams', imp: 2 },
          { key: 'math_rearr', label: 'Formula rearranging', imp: 3 },
          { key: 'safety', label: 'Electrical safety', imp: 2 }
        ]
      },
      {
        code: 'solar-installer', title: 'Solar rooftop technician', field: 'Renewable Energy',
        summary: 'Set up and maintain photovoltaic panels, inverters, and DC wiring safely.',
        link: 'https://www.skillindiadigital.gov.in/', reviewed: '2026-11-01',
        skills: [
          { key: 'basic_elec', label: 'Basic electricity', imp: 3 },
          { key: 'wiring', label: 'Domestic wiring', imp: 2 },
          { key: 'safety', label: 'Electrical safety', imp: 3 },
          { key: 'teamwork', label: 'Site teamwork', imp: 1 }
        ]
      },
      {
        code: 'lab-assistant', title: 'Physics laboratory assistant', field: 'Engineering',
        summary: 'Prepare apparatus, calibrate meters, and support student experiments.',
        link: 'https://ncert.nic.in/', reviewed: '2026-10-20',
        skills: [
          { key: 'basic_elec', label: 'Basic electricity', imp: 2 },
          { key: 'measurements', label: 'Units & measurements', imp: 3 },
          { key: 'safety', label: 'Electrical safety', imp: 3 }
        ]
      },
      {
        code: 'stale-profile', title: 'Outdated profile (should stay hidden)', field: 'Electrical',
        summary: 'Older than 12 months — automatically hidden from learners.',
        link: null, reviewed: '2024-06-01',
        skills: [{ key: 'basic_elec', label: 'Basic electricity', imp: 2 }]
      }
    ];
    for (const cp of careerData) {
      const cpr = await client.query(
        `INSERT INTO career_path (organization_id, code, title, field, summary, official_link, link_checked_at, reviewed_by, reviewed_at, status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'approved',$8,$8)
         ON CONFLICT (organization_id, code) DO UPDATE SET title = EXCLUDED.title
         RETURNING id`,
        [orgId, cp.code, cp.title, cp.field, cp.summary, cp.link, cp.link ? cp.reviewed : null, sameerId, cp.reviewed]
      );
      for (const s of cp.skills) {
        await client.query(
          `INSERT INTO path_skill (organization_id, career_path_id, skill_key, skill_label, importance, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$6) ON CONFLICT DO NOTHING`,
          [orgId, cpr.rows[0]!.id, s.key, s.label, s.imp, sameerId]
        );
      }
    }

    // === Populate scenario data (live or complete) ===
    // 38 learners:
    //   indices 0, 4..11 (9 learners, incl. Aarav=0, Rohan=4, Sana=5): MIS-01 (Q3=B, Q6=C)
    //   indices 12..17 (6 learners): MIS-02 (Q4=D, Q5=A)
    //   indices 1, 18..23 (7 learners, incl. Diya=1): GAP-04 (Q7=A, Q8=A)
    //   index 2 (Imran): 8/8!
    //   index 3 (Meher): absent / low evidence with oral check override in complete mode!
    //   remaining 14 learners: 7/8 or 8/8 no issue -> total 16 with no issue!
    const mis01Indices = new Set([0, 4, 5, 6, 7, 8, 9, 10, 11]);
    const mis02Indices = new Set([12, 13, 14, 15, 16, 17]);
    const gap04Indices = new Set([1, 18, 19, 20, 21, 22, 23]);

    if (scenario !== 'fresh') {
      for (let idx = 0; idx < enrolments.length; idx++) {
        // In live scenario, leave Aarav (idx=0) ready to take diagnostic live!
        if (scenario === 'live' && idx === 0) continue;
        // Meher (idx=3) had illness during diagnostic (only answered Q1)
        const enr = enrolments[idx]!;
        const attRes = await client.query(
          `INSERT INTO attempt (organization_id, assessment_id, enrolment_id, started_at, ends_at, submitted_at, status, max_score, created_by, updated_by)
           VALUES ($1,$2,$3,'2026-12-07T04:30:00Z','2026-12-07T04:45:00Z','2026-12-07T04:42:00Z','released',8,$4,$4)
           ON CONFLICT (assessment_id, enrolment_id) DO NOTHING RETURNING id`,
          [orgId, diagId, enr.id, enr.learnerId]
        );
        if (!attRes.rowCount) continue;
        const attId = attRes.rows[0]!.id as string;

        let score = 0;
        const answers: Record<string, { opt?: string; val?: number; unit?: string }> = {
          Q1: { opt: 'A' },
          Q2: { val: 0.5, unit: 'A' },
          Q3: { opt: 'A' },
          Q4: { opt: 'C' },
          Q5: { opt: 'B' },
          Q6: { opt: 'B' },
          Q7: { opt: 'C' },
          Q8: { opt: 'C' }
        };

        if (mis01Indices.has(idx)) {
          // Aarav scores 4/8: Q3=B (MIS-01), Q6=C (MIS-01), Q5=A, Q7=A -> 4 right (Q1, Q2, Q4, Q8)
          answers.Q3 = { opt: 'B' };
          answers.Q6 = { opt: 'C' };
          if (idx === 0) {
            answers.Q5 = { opt: 'C' }; // untagged wrong so Aarav = 4/8 cleanly!
            answers.Q7 = { opt: 'B' };
          }
        } else if (mis02Indices.has(idx)) {
          answers.Q4 = { opt: 'D' };
          answers.Q5 = { opt: 'A' };
        } else if (gap04Indices.has(idx)) {
          // Diya scores 4/8: right idea in Q4, wrong rearrangement in Q7 & Q8
          answers.Q7 = { opt: 'A' };
          answers.Q8 = { opt: 'A' };
          if (idx === 1) {
            answers.Q1 = { opt: 'B' };
            answers.Q6 = { opt: 'A' };
          }
        } else if (idx === 3) {
          // Meher only answered Q1 before feeling unwell
          delete answers.Q2; delete answers.Q3; delete answers.Q4;
          delete answers.Q5; delete answers.Q6; delete answers.Q7; delete answers.Q8;
        }

        for (const qCode of diagItems) {
          const ans = answers[qCode];
          if (!ans) continue;
          const itemId = itemIdsByDisplay.get(qCode)!;
          const spec = ELECTRICITY_ITEM_BANK.find((x) => x.displayId === qCode)!;
          let isCorrect = false;
          let chosenMiscId: string | null = null;
          let jsonAns: Record<string, unknown> = {};

          if (spec.kind === 'choice') {
            const opts = itemOptionsMap.get(qCode) ?? [];
            const chosen = opts.find((o) => o.label === ans.opt);
            isCorrect = Boolean(chosen?.isCorrect);
            chosenMiscId = chosen?.miscCode ? (miscIds.get(chosen.miscCode) ?? null) : null;
            jsonAns = { option: ans.opt };
          } else {
            isCorrect = ans.val === 0.5;
            jsonAns = { value: ans.val, unit: ans.unit };
          }
          if (isCorrect) score += 1;

          const rRes = await client.query(
            `INSERT INTO response (organization_id, attempt_id, item_id, answer, answered_at, time_spent_s, counts_as_evidence, is_correct, auto_marks, chosen_misconception_id, created_by, updated_by)
             VALUES ($1,$2,$3,$4,'2026-12-07T04:35:00Z',28,true,$5,$6,$7,$8,$8)
             ON CONFLICT (attempt_id, item_id) DO NOTHING RETURNING id`,
            [orgId, attId, itemId, JSON.stringify(jsonAns), isCorrect, isCorrect ? 1 : 0, chosenMiscId, enr.learnerId]
          );
          if (rRes.rowCount) {
            const respId = rRes.rows[0]!.id as string;
            await client.query(
              `INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, confirmed_at, created_by, updated_by)
               VALUES ($1,$2,'total',$3,'code','2026-12-07T04:42:00Z',$4,$4)`,
              [orgId, respId, isCorrect ? 1 : 0, enr.learnerId]
            );
            await recordMasteryEventAndRecompute(client, {
              organizationId: orgId,
              enrolmentId: enr.id,
              competencyId: compIds.get(spec.competencyCode)!,
              sourceEventId: `response:${respId}`,
              sourceKind: 'diagnostic',
              isBinary: true,
              isCorrect,
              occurredAt: '2026-12-07T04:35:00Z',
              actorId: enr.learnerId
            });
          }
        }

        await client.query(`UPDATE attempt SET score = $1 WHERE id = $2`, [score, attId]);
        await recomputeMisconceptionsForEnrolment(client, orgId, enr.id, kavyaId);
      }
    }

    if (scenario === 'complete') {
      const aarav = enrolments[0]!;
      const meher = enrolments[3]!;
      const ele02Id = compIds.get('PHY10-ELE-02')!;

      // Aarav's exact worked BKT sequence on ELE-02: C, W, C, C -> 0.710, 0.349, 0.751, 0.942!
      await client.query(`DELETE FROM mastery_event WHERE enrolment_id = $1 AND competency_id = $2`, [aarav.id, ele02Id]);
      const seq = [
        { id: 'aarav-ele02-1', kind: 'diagnostic', ok: true, at: '2026-12-07T04:36:00Z' },
        { id: 'aarav-ele02-2', kind: 'practice', ok: false, at: '2026-12-08T05:00:00Z' },
        { id: 'aarav-ele02-3', kind: 'practice', ok: true, at: '2026-12-10T05:00:00Z' },
        { id: 'aarav-ele02-4', kind: 'retest', ok: true, at: '2026-12-18T04:36:00Z' }
      ];
      for (const s of seq) {
        await recordMasteryEventAndRecompute(client, {
          organizationId: orgId,
          enrolmentId: aarav.id,
          competencyId: ele02Id,
          sourceEventId: s.id,
          sourceKind: s.kind,
          isBinary: true,
          isCorrect: s.ok,
          occurredAt: s.at,
          actorId: aarav.learnerId
        });
      }

      // Aarav's reference Ohm's law notebook (9 Dec 2026, R = 9.94 Ω, 0.6% deviation!)
      const fit = fitResistanceThroughOrigin(OHM_LAW_REFERENCE_READINGS, 10);
      const runRes = await client.query(
        `INSERT INTO lab_run (organization_id, enrolment_id, experiment_version_id, seed, is_reference, settings, prediction, conclusion, result_value, result_unit, computed_slope, deviation_pct, review_status, submitted_at, created_by, updated_by)
         VALUES ($1,$2,$3,558210,true,'{"resistor_ohm":10,"temperature_c":25}'::jsonb,'I predict the second ammeter after the resistor will read less than the first.','The current is the same before and after the resistor at every voltage. My graph gives 9.94 Ω, only 0.6% from the 10 Ω label because of small meter errors.',9.94,'Ω',$4,$5,'accepted','2026-12-09T06:00:00Z',$6,$6)
         RETURNING id`,
        [orgId, aarav.id, ohmVerId, fit.resistanceOhm, fit.deviationFromNominalPct, aarav.learnerId]
      );
      const runId = runRes.rows[0]!.id as string;
      for (let i = 0; i < OHM_LAW_REFERENCE_READINGS.length; i++) {
        const pt = OHM_LAW_REFERENCE_READINGS[i]!;
        await client.query(
          `INSERT INTO lab_observation (organization_id, run_id, seq, control_value, control_unit, result_value, result_unit, meter_a2_value, created_by, updated_by)
           VALUES ($1,$2,$3,$4,'V',$5,'A',$5,$6,$6)`,
          [orgId, runId, i + 1, pt.v, pt.i, aarav.learnerId]
        );
      }
      await client.query(
        `INSERT INTO lab_notebook (organization_id, run_id, review_status, reviewer_id, comment, reviewed_at, created_by, updated_by)
         VALUES ($1,$2,'accepted',$3,'Clear comparison between your prediction and both ammeters. Well-justified 9.94 Ω slope.','2026-12-09T08:30:00Z',$4,$3)`,
        [orgId, runId, kavyaId, aarav.learnerId]
      );
      // Add non-binary lab_notebook evidence kind without inventing a 5th binary response!
      await recordMasteryEventAndRecompute(client, {
        organizationId: orgId,
        enrolmentId: aarav.id,
        competencyId: ele02Id,
        sourceEventId: `lab_notebook:${runId}`,
        sourceKind: 'lab_notebook',
        isBinary: false,
        occurredAt: '2026-12-09T08:30:00Z',
        actorId: kavyaId
      });

      // Also add 1 submitted notebook awaiting teacher review (Rohan) so AC-S10 queue is live
      const rohan = enrolments[4]!;
      const rRun = await client.query(
        `INSERT INTO lab_run (organization_id, enrolment_id, experiment_version_id, seed, is_reference, settings, prediction, conclusion, result_value, result_unit, computed_slope, deviation_pct, review_status, submitted_at, created_by, updated_by)
         VALUES ($1,$2,$3,712340,true,'{"resistor_ohm":10,"temperature_c":25}'::jsonb,'I think the current drops slightly after passing through the bulb.','Both ammeters showed equal values from 1 V to 5 V. The slope is 9.94 Ω, matching the 10 Ω resistor closely.',9.94,'Ω',9.94,0.6,'submitted','2026-12-10T06:00:00Z',$4,$4)
         RETURNING id`,
        [orgId, rohan.id, ohmVerId, rohan.learnerId]
      );
      for (let i = 0; i < OHM_LAW_REFERENCE_READINGS.length; i++) {
        const pt = OHM_LAW_REFERENCE_READINGS[i]!;
        await client.query(
          `INSERT INTO lab_observation (organization_id, run_id, seq, control_value, control_unit, result_value, result_unit, meter_a2_value, created_by, updated_by)
           VALUES ($1,$2,$3,$4,'V',$5,'A',$5,$6,$6)`,
          [orgId, rRun.rows[0]!.id, i + 1, pt.v, pt.i, rohan.learnerId]
        );
      }
      await client.query(
        `INSERT INTO lab_notebook (organization_id, run_id, review_status, created_by, updated_by) VALUES ($1,$2,'submitted',$3,$3)`,
        [orgId, rRun.rows[0]!.id, rohan.learnerId]
      );

      // 18 Dec Re-test: 7 of the 9 MIS-01 learners resolve (indices 0,6,7,8,9,10,11);
      // 2 remaining (Rohan=4, Sana=5) also attempted the re-test and still showed MIS-01 so status is backed by evidence!
      const resolvedIndices = [0, 6, 7, 8, 9, 10, 11];
      const unresolvedIndices = [4, 5];
      for (const idx of [...resolvedIndices, ...unresolvedIndices]) {
        const enr = enrolments[idx]!;
        const isResolved = resolvedIndices.includes(idx);
        const rtScore = isResolved ? 3 : 0;
        const rtAtt = await client.query(
          `INSERT INTO attempt (organization_id, assessment_id, enrolment_id, started_at, ends_at, submitted_at, status, score, max_score, created_by, updated_by)
           VALUES ($1,$2,$3,'2026-12-18T04:30:00Z','2026-12-18T04:45:00Z','2026-12-18T04:40:00Z','released',$4,3,$5,$5)
           ON CONFLICT (assessment_id, enrolment_id) DO NOTHING RETURNING id`,
          [orgId, retestId, enr.id, rtScore, enr.learnerId]
        );
        if (!rtAtt.rowCount) continue;
        for (const rc of retestItems) {
          const chosenLabel = isResolved ? 'A' : 'B';
          const miscId = !isResolved ? (miscIds.get('MIS-01') ?? null) : null;
          const rr = await client.query(
            `INSERT INTO response (organization_id, attempt_id, item_id, answer, answered_at, time_spent_s, counts_as_evidence, is_correct, auto_marks, chosen_misconception_id, created_by, updated_by)
             VALUES ($1,$2,$3,$4,'2026-12-18T04:38:00Z',22,true,$5,$6,$7,$8,$8)
             ON CONFLICT DO NOTHING RETURNING id`,
            [orgId, rtAtt.rows[0]!.id, itemIdsByDisplay.get(rc), JSON.stringify({ option: chosenLabel }), isResolved, isResolved ? 1 : 0, miscId, enr.learnerId]
          );
          if (rr.rowCount) {
            await client.query(
              `INSERT INTO mark (organization_id, response_id, rubric_point_id, value, source, confirmed_at, created_by, updated_by)
               VALUES ($1,$2,'total',$3,'code','2026-12-18T04:42:00Z',$4,$4)`,
              [orgId, rr.rows[0]!.id, isResolved ? 1 : 0, enr.learnerId]
            );
          }
        }
        await recomputeMisconceptionsForEnrolment(client, orgId, enr.id, kavyaId);
      }

      // Meher's teacher override (oral check after illness) — preserve any newer teacher override already recorded
      await client.query(
        `INSERT INTO mastery_state (organization_id, enrolment_id, competency_id, p_known, evidence_count, evidence_kinds, status, override_status, override_reason, override_by, override_at, created_by, updated_by)
         VALUES ($1,$2,$3,0.30,1,1,'developing','nearly_there','Absent due to illness during test. Correctly explained series current in a short oral check.',$4,now(),$4,$4)
         ON CONFLICT (enrolment_id, competency_id) DO UPDATE SET
           override_status = COALESCE(mastery_state.override_status, EXCLUDED.override_status),
           override_reason = COALESCE(mastery_state.override_reason, EXCLUDED.override_reason),
           override_by = COALESCE(mastery_state.override_by, EXCLUDED.override_by),
           override_at = COALESCE(mastery_state.override_at, now())`,
        [orgId, meher.id, compIds.get('PHY10-ELE-01'), kavyaId]
      );

      // Aarav's sample SkillProof submission (ready for Prakash More to review in AC-S6)
      await fs.mkdir(path.join(REPO_ROOT, cfg.UPLOAD_DIR), { recursive: true });
      const sampleFile = 'demo_two_way_switch.png';
      await fs.writeFile(path.join(REPO_ROOT, cfg.UPLOAD_DIR, sampleFile), SAMPLE_PNG_BYTES);
      const ssRes = await client.query(
        `INSERT INTO skill_submission (organization_id, enrolment_id, skill_id, rubric_version_id, context_note, performed_on, supervised_by, status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,'Workshop training board, supply isolated until trainer check','2026-12-12',$5,'submitted',$6,$6)
         RETURNING id`,
        [orgId, aarav.id, skillRes.rows[0]!.id, rvRes.rows[0]!.id, prakashId, aarav.learnerId]
      );
      await client.query(
        `INSERT INTO evidence_file (organization_id, skill_submission_id, storage_key, original_name, mime_type, size_bytes, sha256_hash, scan_status, created_by, updated_by)
         VALUES ($1,$2,$3,'two-way-switch-board.png','image/png',$4,'demo_sample_sha256','clean',$5,$5)`,
        [orgId, ssRes.rows[0]!.id, sampleFile, SAMPLE_PNG_BYTES.length, aarav.learnerId]
      );

      // Aarav's guidance consent for Anita Desai
      await client.query(
        `INSERT INTO guidance_consent (organization_id, enrolment_id, counsellor_id, scope, given_by, valid_until, created_by, updated_by)
         VALUES ($1,$2,$3,ARRAY['skills','interests']::text[],'both','2027-03-31T18:29:59Z',$4,$4)`,
        [orgId, aarav.id, anitaId, aarav.learnerId]
      );

      // Seed one sample approved lesson plan (40 min)
      const lpRes = await client.query(
        `INSERT INTO lesson_plan (organization_id, class_id, title, competency_ids, duration_min, resources, language, status, uses_class_evidence, ai_mode, approved_by, approved_at, created_by, updated_by)
         VALUES ($1,$2,'Series Current & Ohm''s Law (40 min)',$3,40,'["projector","labverse","board"]'::jsonb,'en','approved',true,'fixed',$4,now(),$4,$4)
         RETURNING id`,
        [orgId, cls10BId, JSON.stringify([compIds.get('PHY10-ELE-01'), compIds.get('PHY10-ELE-02')]), kavyaId]
      );
      const validFixture = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'fixtures/lesson_plan_valid.json'), 'utf8'));
      await client.query(
        `INSERT INTO lesson_plan_version (organization_id, lesson_plan_id, version_number, parts, total_min, adjusted, source_prompt_version, created_by, updated_by)
         VALUES ($1,$2,1,$3,40,false,'lesson-draft.v1',$4,$4)`,
        [orgId, lpRes.rows[0]!.id, JSON.stringify(validFixture.parts), kavyaId]
      );

      // Audit seed completion
      await client.query(
        `INSERT INTO audit_event (organization_id, actor_id, action, object_type, object_id, after_state, request_id)
         VALUES ($1,$2,'seed.completed','organization',$3,$4,'req_seed')`,
        [orgId, adminId, orgId, JSON.stringify({ scenario, learners: 38, items: ELECTRICITY_ITEM_BANK.length, label: 'Simulated demo data' })]
      );
    }

    await client.query('COMMIT');

    // Write temporary local credentials file (gitignored!)
    const credText = [
      '# Academic Intelligence — Temporary Local Demo Credentials (DO NOT COMMIT)',
      `# Scenario: ${scenario}`,
      `# Password for all fictional .example demo accounts below: ${tempPassword}`,
      '',
      'Teacher (10-B only):   kavya@svn-nashik.example',
      'Reviewer (content):    sameer@svn-nashik.example',
      'Coordinator (totals):  nilima@svn-nashik.example',
      'Trainer (skills):      prakash@svn-nashik.example',
      'Counsellor (guidance): anita@svn-nashik.example',
      'Admin (accounts/CSV):  admin@svn-nashik.example',
      'Learner (Aarav):       aarav@svn-nashik.example',
      'Learner (Diya):        diya@svn-nashik.example',
      'Learner (Imran):       imran@svn-nashik.example',
      'Learner (Meher):       meher@svn-nashik.example',
      'Isolated Tenant 2:     teacher@deccan-pune.example',
      ''
    ].join('\n');

    await fs.writeFile(path.join(REPO_ROOT, cfg.DEMO_CREDENTIALS_OUT), credText, 'utf8');
    console.log(`[seed] Completed scenario="${scenario}" for SVN Nashik (38 learners, ${ELECTRICITY_ITEM_BANK.length} items) + isolated tenant Deccan Pune.`);
    console.log(`[seed] Temporary demo password (local only): ${tempPassword}`);
    console.log(`[seed] Temporary demo credentials saved locally to ${cfg.DEMO_CREDENTIALS_OUT} (gitignored).`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { scenario, reset, confirm } = parseArgs();
  if (reset && confirm !== 'RESET_DEMO_ONLY') {
    console.error('[seed] Refusing reset without --confirm=RESET_DEMO_ONLY');
    process.exit(1);
  }
  runSeed(scenario, reset)
    .then(() => closePools())
    .catch(async (err) => {
      console.error('[seed] failed:', err);
      await closePools();
      process.exit(1);
    });
}
