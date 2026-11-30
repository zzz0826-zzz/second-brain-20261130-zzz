import 'dotenv/config';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  PUBLIC_ORIGIN: z.string().url(),
  FORCE_HTTPS: bool.default('false'),
  TRUST_PROXY: bool.default('false'),
  /** 显式开启的局域网试用模式；仅影响 Secure Cookie 的私网放宽与页面提示，不改变其他安全校验。 */
  LAN_MODE: bool.default('false'),
  SESSION_SECRET: z.string().min(32),
  DB_DRIVER: z.enum(['sqlite', 'postgres']).default('sqlite'),
  DATABASE_URL: z.string().min(1).default('./data/app.db'),
  PG_DATABASE_URL: z.string().optional(),
  ARGON2_MEMORY: z.coerce.number().int().min(8192).default(19456),
  ARGON2_TIME: z.coerce.number().int().min(1).default(2),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).max(8).default(1),
  INVITE_ONLY: bool.default('false'),
  INVITE_CODES: z.string().default(''),
  MAX_RECORDS: z.coerce.number().int().positive().default(5000),
  MAX_ATTACH_BYTES: z.coerce.number().int().positive().default(52428800),
  DAILY_API: z.coerce.number().int().positive().default(10000),
  GLOBAL_PER_MIN: z.coerce.number().int().positive().default(100),
  LOGIN_MAX_FAILS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
  REGISTER_PER_MIN: z.coerce.number().int().positive().default(3),
  // 本期只提供 console provider；SMTP 接入点见 src/services/email.ts
  EMAIL_PROVIDER: z.literal('console').default('console'),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`环境变量校验失败: ${detail}`);
  }
  const cfg = parsed.data;
  if (cfg.NODE_ENV === 'production') {
    if (!cfg.PUBLIC_ORIGIN.startsWith('https://')) {
      throw new Error('生产环境 PUBLIC_ORIGIN 必须是 https://');
    }
    if (cfg.SESSION_SECRET.includes('replace-me')) {
      throw new Error('生产环境必须替换 SESSION_SECRET');
    }
  }
  return cfg;
}
