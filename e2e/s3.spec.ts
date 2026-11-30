import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { chromium, type Browser } from 'playwright-core';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let app: Awaited<ReturnType<typeof buildApp>>;
let browser: Browser;
let baseUrl: string;
let cookieValue = '';

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test', PORT: '3002', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false',
    GLOBAL_PER_MIN: '10000', // 测试环境避免多轮 UI 轮询触发生产级限流；生产默认不变
    SESSION_SECRET: 'e2e-s3-secret-with-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:',
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  const email = `e2e-s3-${Date.now()}@example.com`;
  const reg = await request(app.server).post('/api/v1/auth/register')
    .send({ email, nickname: 'S3 实测', password: 'S3pass123' });
  expect(reg.status).toBe(201);
  cookieValue = String(reg.headers['set-cookie'] ?? '').match(/wb_session=([^;]+)/)?.[1] ?? '';
  browser = await chromium.launch({
    executablePath: EDGE, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
});

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
});

describe('S3 界面实测（真实 Edge）', () => {
  it('Capture 前缀写入任务与记忆，两个 Tab 都能看到', async () => {
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: 'wb_session', value: cookieValue, url: baseUrl }]);
    const page = await ctx.newPage();
    try {
      await page.goto(baseUrl);
      await page.getByText('同步验证 · 任务').waitFor({ timeout: 20_000 });
      const capture = page.getByPlaceholder(/记一下/);

      await page.getByRole('button', { name: '任务', exact: true }).click();
      await capture.fill('! 明天 交方案 #工作');
      await capture.press('Enter');
      // 不刷新页面直接断言：捕获响应式更新失效的问题
      await expect.poll(() => page.locator('.task-row').filter({ hasText: '交方案' }).count(), { timeout: 15_000 }).toBe(1);
      expect(await page.locator('.task-row').filter({ hasText: '交方案' }).innerText()).toContain('高 优先级');

      await page.getByRole('button', { name: '记忆', exact: true }).click();
      await capture.fill('记个想法：周末去爬山');
      await capture.press('Enter');
      await expect.poll(() => page.locator('.note').filter({ hasText: '周末去爬山' }).count(), { timeout: 15_000 }).toBe(1);
      expect(await page.locator('.note').filter({ hasText: '周末去爬山' }).innerText()).toContain('想法');
    } finally {
      await ctx.close();
    }
  });
});
