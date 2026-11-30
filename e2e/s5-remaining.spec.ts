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
    NODE_ENV: 'test', PORT: '3006', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false',
    GLOBAL_PER_MIN: '10000', // 测试环境避免多轮 UI 轮询触发生产级限流；生产默认不变
    SESSION_SECRET: 'e2e-s5-remaining-secret-more-than-thirty-two-chars',
    DATABASE_URL: ':memory:',
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  const email = `e2e-s5-remaining-${Date.now()}@example.com`;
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

async function openPage() {
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: 'wb_session', value: cookieValue, url: baseUrl }]);
  const page = await ctx.newPage();
  await page.goto(baseUrl);
  await page.getByText('今日概览').waitFor({ timeout: 20_000 });
  return { ctx, page };
}

describe('S5 剩余界面实测（真实 Edge）', () => {
  it('布局编辑器：置顶模块、隐藏模块，保存后刷新仍保持', async () => {
    const { ctx, page } = await openPage();
    try {
      await page.getByTestId('layout-open').click();
      const panel = page.getByTestId('layout-panel');
      await panel.waitFor({ timeout: 10_000 });
      await expect.poll(() => panel.getAttribute('data-loaded'), { timeout: 10_000 }).toBe('true');

      // 把「数据工具」从末位连续上移到第一位
      for (let i = 0; i < 7; i++) {
        await page.getByRole('button', { name: '上移数据工具' }).click();
      }
      await expect.poll(async () => {
        const rows = await page.locator('[data-testid^="layout-row-"]').evaluateAll((els) =>
          els.map((e) => e.getAttribute('data-testid')));
        return rows[0];
      }, { timeout: 10_000 }).toBe('layout-row-data');

      // 隐藏「修改密码」
      await page.getByRole('checkbox', { name: '显示修改密码' }).uncheck();
      await page.getByTestId('layout-save').click();

      await expect.poll(async () => {
        const res = await request(app.server).get('/api/v1/layout').set('Cookie', `wb_session=${cookieValue}`);
        return res.body.layout.order[0];
      }, { timeout: 10_000 }).toBe('data');
      const saved = await request(app.server).get('/api/v1/layout').set('Cookie', `wb_session=${cookieValue}`);
      expect(saved.body.layout.hidden).toContain('security');

      // 刷新后首页模块顺序保持，隐藏模块不再渲染
      await page.reload();
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });
      const order = await page.locator('.card h1, .card h2').evaluateAll((els) =>
        els.map((e) => (e.textContent || '').trim()));
      expect(order[0]).toContain('备份与迁移');
      const securityVisible = await page.getByRole('heading', { name: '修改密码' }).count();
      expect(securityVisible).toBe(0);
    } finally {
      await ctx.close();
    }
  });

  it('语音输入：结果只进确认卡，点「存」才写库', async () => {
    const { ctx, page } = await openPage();
    try {
      // 注入确定性 Mock SpeechRecognition，不依赖真实麦克风权限
      await page.addInitScript(() => {
        class MockRecognition {
          lang = ''; continuous = false; interimResults = false;
          onresult: ((e: any) => void) | null = null;
          onerror: ((e: any) => void) | null = null;
          onend: (() => void) | null = null;
          start() {
            window.setTimeout(() => {
              this.onresult?.({
                resultIndex: 0,
                results: [{ 0: { transcript: '# 明天交周报 #工作' }, isFinal: true }],
              });
              this.onend?.();
            }, 50);
          }
          stop() { this.onend?.(); }
          abort() { this.onend?.(); }
        }
        (window as any).SpeechRecognition = MockRecognition;
      });
      await page.reload();
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });

      await page.getByTestId('voice-start').click();
      const confirm = page.getByTestId('voice-confirm');
      await confirm.waitFor({ timeout: 10_000 });
      await expect.poll(() => confirm.locator('.text').textContent(), { timeout: 10_000 })
        .toContain('# 明天交周报 #工作');

      // 确认卡出现时还没有写库
      const before = await request(app.server).get('/api/v1/tasks').set('Cookie', `wb_session=${cookieValue}`);
      const beforeCount = before.body.items?.length ?? 0;

      await page.getByTestId('voice-confirm-save').click();
      await expect.poll(async () => {
        const res = await request(app.server).get('/api/v1/tasks').set('Cookie', `wb_session=${cookieValue}`);
        return res.body.items?.some((t: any) => t.title.includes('交周报')) ?? false;
      }, { timeout: 10_000 }).toBe(true);
      const after = await request(app.server).get('/api/v1/tasks').set('Cookie', `wb_session=${cookieValue}`);
      expect(after.body.items.length).toBe(beforeCount + 1);
      await expect.poll(() => page.getByTestId('voice-confirm').count(), { timeout: 10_000 }).toBe(0);
    } finally {
      await ctx.close();
    }
  });

  it('语音降级：不支持 Recognition 时隐藏按钮，文字录入仍可用', async () => {
    const { ctx, page } = await openPage();
    try {
      await page.addInitScript(() => {
        delete (window as any).SpeechRecognition;
        delete (window as any).webkitSpeechRecognition;
      });
      await page.reload();
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });

      await expect.poll(() => page.getByTestId('voice-start').count(), { timeout: 10_000 }).toBe(0);
      const input = page.getByPlaceholder(/记一下/);
      await input.fill('# 手写任务');
      await input.press('Enter');
      await expect.poll(async () => {
        const res = await request(app.server).get('/api/v1/tasks').set('Cookie', `wb_session=${cookieValue}`);
        return res.body.items?.some((t: any) => t.title.includes('手写任务')) ?? false;
      }, { timeout: 10_000 }).toBe(true);
    } finally {
      await ctx.close();
    }
  });
});
