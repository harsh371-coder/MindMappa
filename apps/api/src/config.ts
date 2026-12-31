import 'dotenv/config';
import { z } from 'zod';

const EnvBoolean = z.preprocess((v) => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const low = v.trim().toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return true;
    if (low === 'false' || low === '0' || low === 'no' || low === '') return false;
  }
  return v;
}, z.boolean());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_ORIGIN: z.string().url().default('http://localhost:3000'),
  DEMO_MODE: EnvBoolean.default(true),
  DEMO_CLOCK_ISO: z.string().optional().default(''),
  DEMO_CREDENTIALS_OUT: z.string().default('.demo-credentials.local.txt'),
  DATABASE_URL: z.string().min(1).default('postgresql://ai_app:local_dev_app_pw_change_me@localhost:5432/academic_intelligence'),
  DATABASE_ADMIN_URL: z.string().optional().default(''),
  APP_DB_PASSWORD: z.string().optional().default(''),
  SESSION_SECRET: z.string().min(16).default('dev_only_replace_via_bootstrap_64_hex_chars_00000000000000000000'),
  FIELD_ENCRYPTION_KEY: z.string().min(32).default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  SESSION_COOKIE_NAME: z.string().default('ai_session'),
  CSRF_COOKIE_NAME: z.string().default('ai_csrf'),
  AI_MODE: z.enum(['fixed', 'slow', 'invalid_json', 'wrong_quote', 'down', 'live']).default('fixed'),
  AI_MOCK_DELAY_MS: z.coerce.number().int().min(0).max(60000).default(250),
  AI_MOCK_COST_RUPEES: z.coerce.number().min(0).max(1000).default(0.12),
  AI_DAILY_LIMIT_INR: z.coerce.number().min(0).max(100000).default(50),
  LLM_BASE_URL: z.string().optional().default(''),
  LLM_API_KEY: z.string().optional().default(''),
  LLM_MODEL: z.string().default('mock-deterministic-v1'),
  STORAGE_ENDPOINT: z.string().optional().default('http://localhost:9000'),
  STORAGE_BUCKET: z.string().default('academic-evidence-private'),
  STORAGE_REGION: z.string().default('ap-south-1'),
  STORAGE_ACCESS_KEY: z.string().optional().default(''),
  STORAGE_SECRET_KEY: z.string().optional().default(''),
  UPLOAD_DIR: z.string().default('uploads'),
  SCANNER_HOST: z.string().optional().default(''),
  SCANNER_PORT: z.coerce.number().int().default(3310),
  SCANNER_MODE: z.enum(['strict', 'mock']).default('strict')
}).superRefine((val, ctx) => {
  if (val.NODE_ENV === 'production' && !val.DEMO_MODE) {
    if (val.SESSION_SECRET.startsWith('dev_only_replace')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SESSION_SECRET'], message: 'Production requires a strong SESSION_SECRET.' });
    }
    if (val.FIELD_ENCRYPTION_KEY.startsWith('0123456789abcdef')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['FIELD_ENCRYPTION_KEY'], message: 'Production requires a strong FIELD_ENCRYPTION_KEY.' });
    }
  }
});

export type AppConfig = z.infer<typeof EnvSchema>;

let cachedConfig: AppConfig | null = null;
export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  return EnvSchema.parse(env);
}

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseConfig(process.env);
  }
  return cachedConfig;
}

export function getNow(cfg = getConfig()): Date {
  if (cfg.DEMO_MODE && cfg.DEMO_CLOCK_ISO) {
    const d = new Date(cfg.DEMO_CLOCK_ISO);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}
