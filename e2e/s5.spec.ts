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
    NODE_ENV: 'test', PORT: '3005', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false',
    GLOBAL_PER_MIN: '10000', // 测试环境避免多轮 UI 轮询触发生产级限流；生产默认不变
    SESSION_SECRET: 'e2e-s5-secret-with-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:',
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  const email = `e2e-s5-${Date.now()}@example.com`;
  const reg = await request(app.server).post('/api/v1/auth/register')
    .send({ email, nickname: 'S5 实测', password: 'G5qcae478' });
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

describe('S5 界面实测（真实 Edge）', () => {
  it('主题实验室切换预设并保存，刷新后保持；通知铃铛显示未读角标', async () => {
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: 'wb_session', value: cookieValue, url: baseUrl }]);
    const page = await ctx.newPage();
    try {
      await page.goto(baseUrl);
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });

      // 打开主题实验室
      await page.getByTestId('theme-open').click();
      await page.getByText('主题实验室', { exact: false }).first().waitFor({ timeout: 10_000 });

      // 选择「深蓝铜金」预设 → 立即预览为深色
      await page.locator('.preset[data-preset="royal"]').click();
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dark), { timeout: 10_000 }).toBe('1');
      const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
      expect(primary.toLowerCase()).toBe('#3b6fc4');

      // 应用并保存
      await page.getByRole('button', { name: '应用并保存' }).click();
      await expect.poll(async () => {
        const res = await request(app.server).get('/api/v1/theme').set('Cookie', `wb_session=${cookieValue}`);
        return res.body.theme.preset;
      }, { timeout: 10_000 }).toBe('royal');

      // 刷新后主题仍在（服务端拉取）
      await page.reload();
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dark), { timeout: 10_000 }).toBe('1');

      // 通知铃铛：首次访问通知中心补写欢迎通知，角标为 1
      await page.getByRole('button', { name: /通知，/ }).click();
      await page.getByText('通知中心', { exact: true }).waitFor({ timeout: 10_000 });
      await expect.poll(() => page.getByTestId('unread-badge').textContent(), { timeout: 10_000 }).toBe('1');
      await expect.poll(() => page.getByText(/欢迎回来/).count(), { timeout: 10_000 }).toBeGreaterThan(0);

      // 点击通知标记已读 → 角标消失
      await page.getByText(/欢迎回来/).first().click();
      await expect.poll(() => page.getByTestId('unread-badge').count(), { timeout: 10_000 }).toBe(0);
    } finally {
      await ctx.close();
    }
  });
});
