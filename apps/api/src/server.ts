import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { getConfig } from './config.js';
import { closePools, getAppPool } from './db/pool.js';
import { sendError } from './lib/http.js';
import { adminRoutes } from './routes/admin.js';
import { assessmentRoutes } from './routes/assessments.js';
import { authRoutes } from './routes/auth.js';
import { classRoutes } from './routes/classes.js';
import { labRoutes } from './routes/labs.js';
import { plannerAndReviewRoutes } from './routes/planner.js';
import { skillsAndGuidanceRoutes } from './routes/skillsAndGuidance.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, '../../web/dist');

export async function buildApp() {
  const cfg = getConfig();
  const app = Fastify({
    logger: cfg.NODE_ENV !== 'test',
    bodyLimit: 12 * 1024 * 1024,
    genReqId: () => `req_${crypto.randomBytes(6).toString('hex')}`
  });

  app.addHook('onRequest', async (req, reply) => {
    req.reqId = req.id;
    reply.header('X-Request-Id', req.reqId);
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: [cfg.APP_ORIGIN, 'http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true
  });
  await app.register(helmet, {
    contentSecurityPolicy: false // allows Vite dev / inline SVG rendering smoothly; tighten behind CDN TLS in prod
  });
  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024, files: 4 }
  });

  // Health endpoints
  app.get('/health/live', async () => ({ status: 'ok', service: 'academic-intelligence' }));
  app.get('/health/ready', async (_req, reply) => {
    try {
      await getAppPool().query('SELECT 1');
      return { status: 'ok', db: 'connected', ai_mode: cfg.AI_MODE, demo_mode: cfg.DEMO_MODE };
    } catch {
      return reply.code(503).send({ status: 'error', db: 'disconnected' });
    }
  });

  // OpenAPI 3.1 contract endpoint
  app.get('/api/v1/openapi.json', async () => ({
    openapi: '3.1.0',
    info: { title: 'Academic Intelligence API', version: '1.0.0', description: 'AIC-2027-P02 modular monolith REST API' },
    servers: [{ url: '/api/v1' }],
    paths: {
      '/auth/login': { post: { summary: 'Sign in with email and password' } },
      '/auth/logout': { post: { summary: 'Sign out and revoke session' } },
      '/me': { get: { summary: 'Current session profile and roles' } },
      '/classes': { get: { summary: 'Authorized classes' } },
      '/classes/{class_id}/ideas': { get: { summary: 'Ideas to address with counts' } },
      '/classes/{class_id}/mastery-grid': { get: { summary: 'Learner × competency BKT grid' } },
      '/ideas/{id}/decision': { post: { summary: 'Teacher confirms, rejects, or defers an idea' } },
      '/assignments': { post: { summary: 'Assign lab, practice, or small group' } },
      '/practice-sets': { post: { summary: 'Create targeted 3-item practice set' } },
      '/mastery/{enrolment_id}/{competency_id}/override': { post: { summary: 'Teacher mastery override with reason' } },
      '/assessments/{id}/publish': { post: { summary: 'Publish paper with blueprint validation' } },
      '/assessments/{id}/attempts': { post: { summary: 'Start or resume learner attempt' } },
      '/attempts/{attempt_id}/responses/{item_id}': { put: { summary: 'Save one response (with 5-min offline recovery)' } },
      '/attempts/{attempt_id}/submit': { post: { summary: 'Submit attempt for objective marking' } },
      '/assessments/{id}/mark-suggestions': { post: { summary: 'Generate anonymous rubric mark suggestions' } },
      '/responses/{id}/marks': { post: { summary: 'Confirm or change mark (manual always works)' } },
      '/assessments/{id}/release': { post: { summary: 'Release confirmed marks to learners' } },
      '/lab-runs': { post: { summary: 'Start Ohm law or chemistry simulation run' } },
      '/lab-runs/{run_id}/observations': { post: { summary: 'Record observation (server-recomputed)' } },
      '/lab-runs/{id}/submit': { post: { summary: 'Submit lab notebook' } },
      '/lab-runs/{id}/review': { post: { summary: 'Accept or return lab notebook' } },
      '/lesson-plans/drafts': { post: { summary: 'Draft source-grounded lesson plan via AI gateway' } },
      '/lesson-plans/{id}/approve': { post: { summary: 'Approve validated lesson plan' } },
      '/content/{id}/decision': { post: { summary: 'Reviewer approves, returns, or retires content' } },
      '/skill-submissions/{id}/score': { post: { summary: 'Trainer scores practical skill submission' } },
      '/guidance/consents': { post: { summary: 'Grant or withdraw counsellor access consent' } },
      '/reports/class-progress': { get: { summary: 'Before and after class progress report' } },
      '/admin/class-imports': { post: { summary: 'CSV roster preview and confirmed import' } }
    }
  }));

  // Register API route modules
  await app.register(authRoutes);
  await app.register(classRoutes);
  await app.register(assessmentRoutes);
  await app.register(labRoutes);
  await app.register(plannerAndReviewRoutes);
  await app.register(skillsAndGuidanceRoutes);
  await app.register(adminRoutes);

  // Serve built SPA static assets when present
  if (fs.existsSync(WEB_DIST_DIR)) {
    await app.register(fastifyStatic, {
      root: WEB_DIST_DIR,
      prefix: '/'
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/health/')) {
        return sendError(reply, 404, 'NOT_FOUND', `Route ${req.method} ${req.url} not found.`, req.reqId);
      }
      return reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((req, reply) => {
      return sendError(reply, 404, 'NOT_FOUND', `Route ${req.method} ${req.url} not found.`, req.reqId);
    });
  }

  app.setErrorHandler((err, req, reply) => {
    req.log.error(err);
    const status = typeof (err as { statusCode?: number }).statusCode === 'number' ? (err as { statusCode: number }).statusCode : 500;
    return sendError(
      reply,
      status >= 400 && status < 600 ? status : 500,
      status === 413 ? 'INVALID_FILE' : 'INTERNAL_ERROR',
      status === 500 ? 'An unexpected server error occurred.' : (err as Error).message,
      req.reqId
    );
  });

  return app;
}

const isEntry = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isEntry) {
  const cfg = getConfig();
  buildApp()
    .then(async (app) => {
      await app.listen({ port: cfg.PORT, host: '0.0.0.0' });
      console.log(`[api] Academic Intelligence listening on http://localhost:${cfg.PORT} (AI_MODE=${cfg.AI_MODE}, DEMO_MODE=${cfg.DEMO_MODE})`);
      const shutdown = async () => {
        await app.close();
        await closePools();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[api] failed to start:', err);
      process.exit(1);
    });
}
