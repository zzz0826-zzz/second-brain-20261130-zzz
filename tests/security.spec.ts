import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeApp, testConfig, validPassword } from './helpers';
import { users } from '../src/db/schema';
import { eq } from 'drizzle-orm';

const base = '/api/v1';
const root = path.resolve(process.cwd());

describe('安全基线 (S1)', () => {
  it('密码在库中只有 argon2id 哈希，不出现明文', async () => {
    const { agent, db } = await makeApp();
    await agent()
      .post(`${base}/auth/register`)
      .send({ email: 'hash@example.com', nickname: '哈希', password: validPassword })
      .expect(201);
    const row = db.select().from(users).where(eq(users.email, 'hash@example.com')).get();
    expect(row).toBeTruthy();
    expect(row?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row?.passwordHash).not.toContain(validPassword);
    expect(fs.readFileSync(path.join(root, 'migrations/sqlite/0000_init.sql'), 'utf8')).not.toContain(
      'password TEXT'
    );
  });

  it('密钥来自环境变量，源码中没有写死的会话密钥', () => {
    const secret = 'env-provided-secret-longer-than-32-characters';
    const cfg = testConfig({ SESSION_SECRET: secret });
    expect(cfg.SESSION_SECRET).toBe(secret);
    const configSource = fs.readFileSync(path.join(root, 'src/config.ts'), 'utf8');
    expect(configSource).toContain('SESSION_SECRET: z.string().min(32)');
    expect(configSource).toContain('process.env');
  });

  it('统一错误结构带 requestId，且响应具备安全头', async () => {
    const { agent } = await makeApp();
    const res = await agent().get(`${base}/auth/me`).expect(401);
    expect(res.body).toMatchObject({ code: 'UNAUTHORIZED', requestId: expect.any(String) });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeTruthy();
    expect(res.headers['referrer-policy']).toBeTruthy();
    expect(res.headers['x-frame-options']).toBeTruthy();
  });

  it('生产配置强制 https 来源与替换后的密钥', () => {
    expect(() => testConfig({ NODE_ENV: 'production', PUBLIC_ORIGIN: 'http://example.com' })).toThrow();
    expect(() =>
      testConfig({
        NODE_ENV: 'production',
        PUBLIC_ORIGIN: 'https://example.com',
        SESSION_SECRET: 'replace-me-with-a-random-string-of-at-least-32-chars',
      })
    ).toThrow();
    expect(() =>
      testConfig({
        NODE_ENV: 'production',
        PUBLIC_ORIGIN: 'https://example.com',
        SESSION_SECRET: 'a-production-secret-with-32-plus-chars',
      })
    ).not.toThrow();
  });

  it('SQLite 与 PostgreSQL 两套迁移均已交付', () => {
    expect(fs.existsSync(path.join(root, 'migrations/sqlite/0000_init.sql'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'migrations/postgres/0000_init.sql'))).toBe(true);
  });

  it('不存在未知字段绕过：注册传入 isAdmin 被 zod 拒绝', async () => {
    const { agent } = await makeApp();
    const res = await agent()
      .post(`${base}/auth/register`)
      .send({ email: 'admin@example.com', nickname: 'X', password: validPassword, isAdmin: true })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });
});
