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
    NODE_ENV: 'test', PORT: '3003', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false',
    GLOBAL_PER_MIN: '10000', // 测试环境避免多轮 UI 轮询触发生产级限流；生产默认不变
    SESSION_SECRET: 'e2e-s4-secret-with-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:',
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  const email = `e2e-s4-${Date.now()}@example.com`;
  const reg = await request(app.server).post('/api/v1/auth/register')
    .send({ email, nickname: 'S4 实测', password: 'S3pass123' });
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

describe('S4 界面实测（真实 Edge）', () => {
  it('今日页创建习惯并打卡，复盘页与命令面板可直接打开', async () => {
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: 'wb_session', value: cookieValue, url: baseUrl }]);
    const page = await ctx.newPage();
    try {
      await page.goto(baseUrl);
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });

      const input = page.getByPlaceholder(/新增习惯/);
      await input.fill('晨间冥想');
      await input.press('Enter');

      const habitRow = page.locator('.habit-row').filter({ hasText: '晨间冥想' });
      await expect.poll(() => habitRow.count(), { timeout: 15_000 }).toBe(1);
      await habitRow.getByRole('button', { name: '打卡', exact: true }).click();
      await expect.poll(async () => (await habitRow.innerText()).includes('已打卡'), { timeout: 15_000 }).toBe(true);

      const today = await request(app.server).get('/api/v1/today').set('Cookie', `wb_session=${cookieValue}`);
      expect(today.status).toBe(200);
      expect(today.body.habits.some((h: any) => h.name === '晨间冥想' && h.checked)).toBe(true);

      await page.getByRole('button', { name: '复盘', exact: true }).click();
      await page.getByText('复盘仪表盘').waitFor({ timeout: 10_000 });
      await expect.poll(() => page.getByText('晨间冥想').count(), { timeout: 10_000 }).toBeGreaterThan(0);

      await page.keyboard.press('Control+k');
      const palette = page.getByPlaceholder(/搜索任务、记忆、习惯或命令/);
      await palette.waitFor({ timeout: 10_000 });
      await palette.fill('快速捕获');
      await expect.poll(() => page.locator('.result').filter({ hasText: '快速捕获' }).count(), { timeout: 10_000 }).toBe(1);
    } finally {
      await ctx.close();
    }
  });
});
