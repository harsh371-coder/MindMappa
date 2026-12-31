import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { GuidanceConsentSchema, ScoreSkillSubmissionSchema } from '@ai/contracts';
import {
  evaluateCareerPaths,
  evaluateSkillSubmission,
  type CareerPathSpec,
  type SkillCriterion,
  type SkillEvidenceLevel
} from '@ai/domain';
import { getConfig, getNow } from '../config.js';
import { withAppClient, withTenant } from '../db/pool.js';
import { writeAuditEvent } from '../lib/audit.js';
import { hasRole, requireAuth, requireRoles } from '../lib/auth.js';
import {
  decryptField,
  detectAllowedFileType,
  encryptField,
  randomToken,
  scanBufferForMalware,
  sha256Hex
} from '../lib/crypto.js';
import { sendError } from '../lib/http.js';

export async function skillsAndGuidanceRoutes(app: FastifyInstance): Promise<void> {
  // Skills catalog with versioned rubric
  app.get('/api/v1/skills', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT s.id, s.code, s.title, s.requires_supervision, rv.id AS rubric_version_id,
                rv.version_label, rv.criteria, rv.pass_threshold
         FROM skill s
         JOIN rubric_version rv ON rv.skill_id = s.id AND rv.status = 'approved'
         WHERE s.status = 'active'
         ORDER BY s.code ASC`
      );
      return res.rows;
    });
    return reply.send({ skills: rows });
  });

  // Submissions queue (trainer sees assigned programme only; learner sees own)
  app.get('/api/v1/skill-submissions', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const rows = await withTenant(user.organizationId, async (client) => {
      if (hasRole(user, ['trainer'])) {
        const res = await client.query(
          `SELECT ss.*, u.full_name AS learner_name, e.roll_number, c.name AS class_name,
                  s.code AS skill_code, s.title AS skill_title, rv.version_label, rv.criteria, rv.pass_threshold,
                  (SELECT json_agg(json_build_object('id', ef.id, 'original_name', ef.original_name, 'mime_type', ef.mime_type, 'size_bytes', ef.size_bytes, 'duplicate_warning', ef.duplicate_warning, 'scan_status', ef.scan_status))
                   FROM evidence_file ef WHERE ef.skill_submission_id = ss.id) AS files
           FROM skill_submission ss
           JOIN enrolment e ON e.id = ss.enrolment_id
           JOIN app_user u ON u.id = e.learner_id
           JOIN class_group c ON c.id = e.class_id
           JOIN skill s ON s.id = ss.skill_id
           JOIN rubric_version rv ON rv.id = ss.rubric_version_id
           LEFT JOIN programme p ON p.id = s.programme_id
           WHERE p.trainer_id IS NULL OR p.trainer_id = $1
           ORDER BY CASE WHEN ss.status = 'submitted' THEN 0 ELSE 1 END, ss.created_at DESC`,
          [user.id]
        );
        return res.rows;
      }
      const res = await client.query(
        `SELECT ss.*, s.code AS skill_code, s.title AS skill_title, rv.version_label, rv.criteria,
                (SELECT json_agg(json_build_object('id', ef.id, 'original_name', ef.original_name, 'mime_type', ef.mime_type, 'size_bytes', ef.size_bytes))
                 FROM evidence_file ef WHERE ef.skill_submission_id = ss.id) AS files
         FROM skill_submission ss
         JOIN enrolment e ON e.id = ss.enrolment_id AND e.learner_id = $1
         JOIN skill s ON s.id = ss.skill_id
         JOIN rubric_version rv ON rv.id = ss.rubric_version_id
         ORDER BY ss.created_at DESC`,
        [user.id]
      );
      return res.rows;
    });
    return reply.send({ submissions: rows });
  });

  // Authorized private evidence file viewing (assigned trainer or owning learner; clean files only!)
  app.get('/api/v1/evidence-files/:id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const meta = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT ef.id, ef.storage_key, ef.original_name, ef.mime_type, ef.scan_status,
                e.learner_id, p.trainer_id
         FROM evidence_file ef
         JOIN skill_submission ss ON ss.id = ef.skill_submission_id
         JOIN enrolment e ON e.id = ss.enrolment_id
         JOIN skill s ON s.id = ss.skill_id
         LEFT JOIN programme p ON p.id = s.programme_id
         WHERE ef.id = $1`,
        [id]
      );
      if (!res.rowCount) return null;
      const row = res.rows[0]!;
      const isOwn = row.learner_id === user.id;
      const isAssignedTrainer = hasRole(user, ['trainer']) && (!row.trainer_id || row.trainer_id === user.id);
      if (!isOwn && !isAssignedTrainer) return null;
      return row;
    });

    if (!meta) return sendError(reply, 404, 'NOT_FOUND', 'Evidence file not found.', req.reqId);
    if (meta.scan_status !== 'clean') {
      return sendError(reply, 403, 'INVALID_FILE', 'This file is not available because it has not passed security scanning.', req.reqId);
    }

    const cfg = getConfig();
    const safeKey = path.basename(String(meta.storage_key));
    const filePath = path.resolve(cfg.UPLOAD_DIR, safeKey);
    const uploadsRoot = path.resolve(cfg.UPLOAD_DIR);
    if (!filePath.startsWith(uploadsRoot + path.sep) && filePath !== uploadsRoot) {
      return sendError(reply, 404, 'NOT_FOUND', 'Evidence file not found.', req.reqId);
    }
    try {
      const bytes = await fs.readFile(filePath);
      const safeName = String(meta.original_name || safeKey).replace(/["\r\n\\]/g, '_');
      return reply
        .header('Content-Type', String(meta.mime_type || 'application/octet-stream'))
        .header('Content-Disposition', `inline; filename="${safeName}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'private, max-age=300')
        .send(bytes);
    } catch {
      return sendError(reply, 404, 'NOT_FOUND', 'Evidence file missing from storage.', req.reqId);
    }
  });

  // Upload evidence file with magic-byte check (T-18) and malware scan
  app.post('/api/v1/skill-submissions', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;

    let skillId = '';
    let contextNote = '';
    let performedOn = '';
    let fileBuf: Buffer | null = null;
    let fileName = 'evidence.png';

    if (req.isMultipart()) {
      const parts = req.parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          fileBuf = await part.toBuffer();
          fileName = part.filename || fileName;
        } else {
          if (part.fieldname === 'skill_id') skillId = String(part.value);
          if (part.fieldname === 'context_note') contextNote = String(part.value);
          if (part.fieldname === 'performed_on') performedOn = String(part.value);
        }
      }
    } else {
      const body = (req.body ?? {}) as {
        skill_id?: string;
        context_note?: string;
        performed_on?: string;
        file_base64?: string;
        file_name?: string;
      };
      skillId = body.skill_id ?? '';
      contextNote = body.context_note ?? '';
      performedOn = body.performed_on ?? '';
      fileName = body.file_name ?? fileName;
      if (body.file_base64) {
        fileBuf = Buffer.from(body.file_base64, 'base64');
      }
    }

    if (!skillId || !contextNote || !performedOn || !fileBuf) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'skill_id, context_note, performed_on, and an evidence file are required.', req.reqId);
    }

    // Reject future dates
    if (new Date(performedOn).getTime() > getNow().getTime() + 86_400_000) {
      return sendError(reply, 422, 'VALIDATION_ERROR', 'Performed date cannot be in the future.', req.reqId);
    }

    // T-18: Strict magic-byte check (refuses scripts disguised as .jpg!)
    const typeCheck = detectAllowedFileType(fileBuf);
    if (!typeCheck.allowed || !typeCheck.mimeType || !typeCheck.ext) {
      return sendError(reply, 422, 'INVALID_FILE', typeCheck.reason ?? 'Disguised or unsupported file type.', req.reqId);
    }

    const scan = await scanBufferForMalware(fileBuf);
    if (!scan.clean) {
      return sendError(reply, 422, 'INVALID_FILE', `File rejected by security scanner: ${scan.detail}`, req.reqId);
    }

    const cfg = getConfig();
    const sha256 = sha256Hex(fileBuf);
    const storageKey = `${randomToken(18)}.${typeCheck.ext}`;
    await fs.mkdir(cfg.UPLOAD_DIR, { recursive: true });
    await fs.writeFile(path.join(cfg.UPLOAD_DIR, storageKey), fileBuf);

    const created = await withTenant(user.organizationId, async (client) => {
      const enr = await client.query(`SELECT id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
      if (!enr.rowCount) return null;
      const rv = await client.query(
        `SELECT id FROM rubric_version WHERE skill_id = $1 AND status = 'approved' ORDER BY created_at DESC LIMIT 1`,
        [skillId]
      );
      if (!rv.rowCount) return null;

      const dup = await client.query(`SELECT 1 FROM evidence_file WHERE sha256_hash = $1 LIMIT 1`, [sha256]);
      const duplicateWarning = (dup.rowCount ?? 0) > 0;

      const sub = await client.query(
        `INSERT INTO skill_submission (organization_id, enrolment_id, skill_id, rubric_version_id, context_note, performed_on, status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,'submitted',$7,$7)
         RETURNING id, status, performed_on`,
        [user.organizationId, enr.rows[0]!.id, skillId, rv.rows[0]!.id, contextNote, performedOn, user.id]
      );
      await client.query(
        `INSERT INTO evidence_file (organization_id, skill_submission_id, storage_key, original_name, mime_type, size_bytes, sha256_hash, duplicate_warning, scan_status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'clean',$9,$9)`,
        [user.organizationId, sub.rows[0]!.id, storageKey, fileName, typeCheck.mimeType, fileBuf!.length, sha256, duplicateWarning, user.id]
      );
      return { ...sub.rows[0], duplicate_warning: duplicateWarning };
    });

    if (!created) return sendError(reply, 404, 'NOT_FOUND', 'Skill or enrolment not found.', req.reqId);
    return reply.code(201).send(created);
  });

  // Trainer scores submission against rubric (T-23: safety < 3 => not_yet even with 85.0!)
  app.post('/api/v1/skill-submissions/:id/score', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['trainer'], req, reply)) return;
    const { id } = req.params as { id: string };
    const parsed = ScoreSkillSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid rubric scoring input.', req.reqId);
    }
    const body = parsed.data;

    const outcome = await withTenant(user.organizationId, async (client) => {
      const sRes = await client.query(
        `SELECT ss.*, e.learner_id, rv.criteria, rv.pass_threshold
         FROM skill_submission ss
         JOIN enrolment e ON e.id = ss.enrolment_id
         JOIN rubric_version rv ON rv.id = ss.rubric_version_id
         WHERE ss.id = $1`,
        [id]
      );
      if (!sRes.rowCount) return { err: [404, 'NOT_FOUND', 'Submission not found.'] as const };
      const sub = sRes.rows[0]!;
      if (sub.learner_id === user.id) {
        return { err: [403, 'FORBIDDEN', 'Assessors cannot verify their own evidence.'] as const };
      }

      if (body.action === 'request_evidence') {
        await client.query(
          `UPDATE skill_submission SET status = 'evidence_requested', feedback = $1, assessor_id = $2, assessor_name_snapshot = $3, updated_at = now() WHERE id = $4`,
          [body.feedback ?? 'Please upload a clearer photo of the training board.', user.id, user.fullName, id]
        );
        return { body: { id, status: 'evidence_requested' } };
      }

      const criteria = (Array.isArray(sub.criteria) ? sub.criteria : []) as SkillCriterion[];
      const evalRes = evaluateSkillSubmission(
        criteria,
        body.scores.map((s) => ({ criterionId: s.criterion_id, level: s.level })),
        body.feedback,
        Number(sub.pass_threshold ?? 70)
      );

      if (!evalRes.valid) {
        return { err: [422, 'VALIDATION_ERROR', evalRes.validationErrors.join(' ')] as const };
      }

      await client.query(`DELETE FROM skill_score WHERE skill_submission_id = $1`, [id]);
      for (const b of evalRes.breakdown) {
        await client.query(
          `INSERT INTO skill_score (organization_id, skill_submission_id, criterion_id, level, weight, points, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
          [user.organizationId, id, b.criterionId, b.level, b.weight, b.points, user.id]
        );
      }

      await client.query(
        `UPDATE skill_submission
         SET status = $1, total_score = $2, feedback = $3, conflict_declared = true,
             assessor_id = $4, assessor_name_snapshot = $5, assessed_at = now(), version = version + 1, updated_at = now()
         WHERE id = $6`,
        [evalRes.status, evalRes.totalScore, body.feedback ?? null, user.id, user.fullName, id]
      );

      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: `skill.${evalRes.status}`,
        objectType: 'skill_submission',
        objectId: id,
        afterState: { score: evalRes.totalScore, status: evalRes.status, failedMinimums: evalRes.failedMinimums },
        requestId: req.reqId
      });

      return { body: { id, ...evalRes } };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  // Create revocable hashed share link
  app.post('/api/v1/share-links', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['learner'], req, reply)) return;
    const body = (req.body ?? {}) as { skill_ids?: string[]; days_valid?: number };
    const rawToken = randomToken(24);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(getNow().getTime() + Math.min(90, Math.max(1, body.days_valid ?? 30)) * 86_400_000);

    await withTenant(user.organizationId, async (client) => {
      const enr = await client.query(`SELECT id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
      if (!enr.rowCount) return;
      await client.query(
        `INSERT INTO share_link (organization_id, enrolment_id, token_hash, skill_ids, expires_at, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$6)`,
        [user.organizationId, enr.rows[0]!.id, tokenHash, JSON.stringify(body.skill_ids ?? []), expiresAt.toISOString(), user.id]
      );
    });
    return reply.code(201).send({ share_token: rawToken, share_url: `/share/${rawToken}`, expires_at: expiresAt.toISOString() });
  });

  // Public share link verification (returns NO personal data after expiry!)
  app.get('/api/v1/public/share/:token', async (req, reply) => {
    const { token } = req.params as { token: string };
    const tokenHash = sha256Hex(token);
    const link = await withAppClient(async (client) => {
      const res = await client.query('SELECT * FROM lookup_share_link_by_hash($1)', [tokenHash]);
      return res.rows[0] ?? null;
    });

    if (!link || link.revoked_at || new Date(link.expires_at).getTime() <= getNow().getTime()) {
      return reply.code(410).send({ expired: true, message: 'This share link has expired or been revoked. No personal data is displayed.' });
    }

    const record = await withTenant(link.organization_id, async (client) => {
      const uRes = await client.query(
        `SELECT u.full_name, o.name AS org_name
         FROM enrolment e JOIN app_user u ON u.id = e.learner_id JOIN organization o ON o.id = e.organization_id
         WHERE e.id = $1`,
        [link.enrolment_id]
      );
      const sRes = await client.query(
        `SELECT s.code, s.title, ss.total_score, ss.assessed_at, ss.assessor_name_snapshot, rv.version_label
         FROM skill_submission ss
         JOIN skill s ON s.id = ss.skill_id
         JOIN rubric_version rv ON rv.id = ss.rubric_version_id
         WHERE ss.enrolment_id = $1 AND ss.status = 'verified'`,
        [link.enrolment_id]
      );
      return {
        expired: false,
        notice: 'Institution-only skill record (not a national certificate).',
        learner: uRes.rows[0]?.full_name,
        institution: uRes.rows[0]?.org_name,
        expires_at: link.expires_at,
        verified_skills: sRes.rows
      };
    });
    return reply.send(record);
  });

  // --- CareerPath (AC-M7) — zero demographic fields! ---
  app.get('/api/v1/career-paths', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const data = await withTenant(user.organizationId, async (client) => {
      const pathsRes = await client.query(
        `SELECT cp.*, (SELECT json_agg(json_build_object('skillKey', ps.skill_key, 'skillLabel', ps.skill_label, 'importance', ps.importance) ORDER BY ps.importance DESC)
                       FROM path_skill ps WHERE ps.career_path_id = cp.id) AS skills
         FROM career_path cp WHERE cp.status = 'approved' ORDER BY cp.field ASC, cp.code ASC`
      );
      const specs: CareerPathSpec[] = pathsRes.rows.map((p) => ({
        code: p.code,
        title: p.title,
        field: p.field,
        summary: p.summary,
        reviewedAt: String(p.reviewed_at).slice(0, 10),
        officialLink: p.official_link,
        linkCheckedAt: p.link_checked_at ? String(p.link_checked_at).slice(0, 10) : null,
        skills: Array.isArray(p.skills) ? p.skills : []
      }));

      // Build learner skill evidence map (strictly skill names & levels only — NO demographics or peer marks!)
      const learnerSkills: Record<string, SkillEvidenceLevel> = {};
      let hiddenSkills: string[] = [];
      let savedPaths: string[] = [];
      let interests: string[] = [];

      const enrRes = await client.query(`SELECT id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
      if (enrRes.rowCount) {
        const enrId = enrRes.rows[0]!.id;
        const plan = await client.query(`SELECT hidden_skills, saved_path_codes, interests FROM guidance_plan WHERE enrolment_id = $1`, [enrId]);
        if (plan.rows[0]) {
          hiddenSkills = Array.isArray(plan.rows[0].hidden_skills) ? plan.rows[0].hidden_skills : [];
          savedPaths = Array.isArray(plan.rows[0].saved_path_codes) ? plan.rows[0].saved_path_codes : [];
          interests = Array.isArray(plan.rows[0].interests) ? plan.rows[0].interests : [];
        }
        const ms = await client.query(
          `SELECT c.code, COALESCE(ms.override_status, ms.status) AS eff_status
           FROM mastery_state ms JOIN competency c ON c.id = ms.competency_id
           WHERE ms.enrolment_id = $1`,
          [enrId]
        );
        for (const r of ms.rows) {
          if (r.code === 'PHY10-ELE-01' || r.code === 'PHY10-ELE-02') {
            learnerSkills['basic_elec'] = r.eff_status === 'mastered' ? 'mastered' : r.eff_status === 'developing' || r.eff_status === 'nearly_there' ? 'developing' : 'missing';
          }
          if (r.code === 'PHY10-ELE-03') {
            learnerSkills['diagrams'] = r.eff_status === 'mastered' ? 'mastered' : r.eff_status !== 'not_started' ? 'developing' : 'missing';
          }
        }
        const sk = await client.query(
          `SELECT s.code, ss.status FROM skill_submission ss JOIN skill s ON s.id = ss.skill_id WHERE ss.enrolment_id = $1 AND ss.status = 'verified'`,
          [enrId]
        );
        for (const s of sk.rows) {
          if (s.code === 'ELEC-TWO-WAY') learnerSkills['wiring'] = 'verified';
        }
      }

      const evaluated = evaluateCareerPaths(specs, learnerSkills, hiddenSkills, getNow());
      return {
        paths: evaluated.map((ev) => ({
          ...ev,
          summary: specs.find((s) => s.code === ev.code)?.summary ?? '',
          official_link: specs.find((s) => s.code === ev.code)?.officialLink ?? null,
          link_checked_at: specs.find((s) => s.code === ev.code)?.linkCheckedAt ?? null,
          saved: savedPaths.includes(ev.code)
        })),
        learner_skills: learnerSkills,
        hidden_skills: hiddenSkills,
        saved_paths: savedPaths,
        interests,
        support_notice: 'If you are feeling overwhelmed or distressed, please speak directly with your school counsellor or a trusted adult. This tool never counsels automatically.'
      };
    });
    return reply.send(data);
  });

  app.put('/api/v1/guidance/plan', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as {
      interests?: string[];
      hidden_skills?: string[];
      saved_path_codes?: string[];
      request_meeting?: boolean;
      next_steps?: string;
    };
    const saved = await withTenant(user.organizationId, async (client) => {
      const enr = await client.query(`SELECT id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
      if (!enr.rowCount) return null;
      const enrId = enr.rows[0]!.id;
      const res = await client.query(
        `INSERT INTO guidance_plan (organization_id, enrolment_id, interests, hidden_skills, saved_path_codes, status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
         ON CONFLICT (enrolment_id) DO UPDATE SET
           interests = COALESCE($3, guidance_plan.interests),
           hidden_skills = COALESCE($4, guidance_plan.hidden_skills),
           saved_path_codes = COALESCE($5, guidance_plan.saved_path_codes),
           status = CASE WHEN $8::boolean THEN 'meeting_requested' ELSE guidance_plan.status END,
           updated_at = now(), updated_by = $7
         RETURNING *`,
        [
          user.organizationId,
          enrId,
          JSON.stringify(body.interests ?? []),
          JSON.stringify(body.hidden_skills ?? []),
          JSON.stringify(body.saved_path_codes ?? []),
          body.request_meeting ? 'meeting_requested' : 'draft',
          user.id,
          Boolean(body.request_meeting)
        ]
      );
      return res.rows[0];
    });
    if (!saved) return sendError(reply, 404, 'NOT_FOUND', 'Learner enrolment not found.', req.reqId);
    return reply.send(saved);
  });

  // Grant or withdraw consent for counsellor access
  app.post('/api/v1/guidance/consents', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    const parsed = GuidanceConsentSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Invalid consent payload.', req.reqId);
    }
    const body = parsed.data;

    const result = await withTenant(user.organizationId, async (client) => {
      let enrId = body.enrolment_id;
      if (!enrId) {
        const enr = await client.query(`SELECT id FROM enrolment WHERE learner_id = $1 AND status = 'active' LIMIT 1`, [user.id]);
        enrId = enr.rows[0]?.id;
      }
      if (!enrId) return null;

      if (body.action === 'withdraw') {
        await client.query(`UPDATE guidance_consent SET withdrawn_at = now(), updated_at = now() WHERE enrolment_id = $1 AND withdrawn_at IS NULL`, [enrId]);
        await writeAuditEvent(client, {
          organizationId: user.organizationId,
          actorId: user.id,
          action: 'guidance.consent_withdrawn',
          objectType: 'guidance_consent',
          objectId: enrId,
          requestId: req.reqId
        });
        return { status: 'withdrawn', enrolment_id: enrId };
      }

      const counsellorId = body.counsellor_id ?? (await client.query(`SELECT id FROM app_user WHERE 'counsellor' = ANY(roles) LIMIT 1`)).rows[0]?.id ?? null;
      const validUntil = body.valid_until ?? new Date(getNow().getTime() + 90 * 86_400_000).toISOString();
      const ins = await client.query(
        `INSERT INTO guidance_consent (organization_id, enrolment_id, counsellor_id, scope, given_by, valid_until, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
         RETURNING id, enrolment_id, scope, given_by, valid_until`,
        [user.organizationId, enrId, counsellorId, body.scope, body.given_by, validUntil, user.id]
      );
      await writeAuditEvent(client, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'guidance.consent_granted',
        objectType: 'guidance_consent',
        objectId: ins.rows[0]!.id,
        afterState: { scope: body.scope, valid_until: validUntil },
        requestId: req.reqId
      });
      return { status: 'active', consent: ins.rows[0] };
    });

    if (!result) return sendError(reply, 404, 'NOT_FOUND', 'Enrolment not found.', req.reqId);
    return reply.send(result);
  });

  // Counsellor sessions list (strictly consent-gated!)
  app.get('/api/v1/guidance/sessions', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['counsellor'], req, reply)) return;

    const sessions = await withTenant(user.organizationId, async (client) => {
      const res = await client.query(
        `SELECT e.id AS enrolment_id, u.full_name AS learner_name, c.name AS class_name,
                gc.scope, gc.valid_until, gc.withdrawn_at, gp.saved_path_codes, gp.interests, gp.status AS plan_status, gp.next_steps
         FROM enrolment e
         JOIN app_user u ON u.id = e.learner_id
         JOIN class_group c ON c.id = e.class_id
         JOIN guidance_consent gc ON gc.enrolment_id = e.id
         LEFT JOIN guidance_plan gp ON gp.enrolment_id = e.id
         WHERE gc.withdrawn_at IS NULL AND gc.valid_until > now()
         ORDER BY gc.valid_until ASC`
      );
      return res.rows;
    });
    return reply.send({ sessions });
  });

  // Private encrypted counsellor notes (T-19: teacher requesting notes gets 403!)
  app.get('/api/v1/guidance/notes/:enrolment_id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['counsellor'], req, reply)) return;
    const { enrolment_id } = req.params as { enrolment_id: string };

    const outcome = await withTenant(user.organizationId, async (client) => {
      const consent = await client.query(
        `SELECT 1 FROM guidance_consent WHERE enrolment_id = $1 AND withdrawn_at IS NULL AND valid_until > now() LIMIT 1`,
        [enrolment_id]
      );
      if (!consent.rowCount) {
        return { err: [403, 'CONSENT_REQUIRED', 'Active consent is required to open this learner profile.'] as const };
      }
      const notesRes = await client.query(
        `SELECT id, encrypted_body, created_at FROM counsellor_note WHERE enrolment_id = $1 AND counsellor_id = $2 ORDER BY created_at DESC`,
        [enrolment_id, user.id]
      );
      return {
        body: {
          notes: notesRes.rows.map((n) => ({
            id: n.id,
            body: decryptField(n.encrypted_body),
            created_at: n.created_at
          }))
        }
      };
    });

    if ('err' in outcome && outcome.err) {
      return sendError(reply, outcome.err[0], outcome.err[1], outcome.err[2], req.reqId);
    }
    return reply.send(outcome.body);
  });

  app.post('/api/v1/guidance/notes/:enrolment_id', async (req, reply) => {
    const user = await requireAuth(req, reply);
    if (!user) return;
    if (!requireRoles(user, ['counsellor'], req, reply)) return;
    const { enrolment_id } = req.params as { enrolment_id: string };
    const body = (req.body ?? {}) as { body?: string };
    if (!body.body || body.body.trim().length < 3) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'Note body is required.', req.reqId);
    }

    const encrypted = encryptField(body.body.trim());
    const saved = await withTenant(user.organizationId, async (client) => {
      const consent = await client.query(
        `SELECT 1 FROM guidance_consent WHERE enrolment_id = $1 AND withdrawn_at IS NULL AND valid_until > now() LIMIT 1`,
        [enrolment_id]
      );
      if (!consent.rowCount) return null;
      const ins = await client.query(
        `INSERT INTO counsellor_note (organization_id, enrolment_id, counsellor_id, encrypted_body, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$3,$3) RETURNING id, created_at`,
        [user.organizationId, enrolment_id, user.id, encrypted]
      );
      return { id: ins.rows[0]!.id, body: body.body!.trim(), created_at: ins.rows[0]!.created_at };
    });
    if (!saved) return sendError(reply, 403, 'CONSENT_REQUIRED', 'Active consent is required.', req.reqId);
    return reply.code(201).send(saved);
  });
}
