import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../../');

// Load .env from repo root if present (never overrides explicit process.env values)
dotenv.config({ path: path.join(repoRoot, '.env') });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z
    .string()
    .default(
      'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4000,http://127.0.0.1:4000',
    ),
  DATABASE_URL: z.string().url().default('postgresql://krikbuzz:krikbuzz@127.0.0.1:5433/krikbuzz'),
  TEST_DATABASE_URL: z
    .string()
    .url()
    .default('postgresql://krikbuzz:krikbuzz@127.0.0.1:5433/krikbuzz_test'),
  REDIS_URL: z.string().url().default('redis://127.0.0.1:6379'),
  SIMULATOR_MATCH_ID: z.string().min(1).default('demo'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(500).max(10000).default(2400),
  SIMULATOR_HEARTBEAT_MS: z.coerce.number().int().min(1000).max(60000).default(5000),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(2592000).default(604800),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(20),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  ASK_QUOTA_MAX: z.coerce.number().int().min(1).max(10000).default(15),
  ASK_QUOTA_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  LLM_PROVIDER: z.enum(['none', 'gemini', 'groq', 'local_test']).default('none'),
  LLM_API_KEY: z.string().optional().default(''),
  LLM_MODEL: z.string().optional().default(''),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type ServerEnv = z.infer<typeof EnvSchema>;

export function loadEnv(overrides?: Partial<Record<string, string>>): ServerEnv {
  return EnvSchema.parse({
    ...process.env,
    ...overrides,
  });
}

export function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}
