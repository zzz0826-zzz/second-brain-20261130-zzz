import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { chromium, type Browser, type Page } from 'playwright-core';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { tasks } from '../src/db/schema';
import { newId } from '../src/services/crypto';

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let app: Awaited<ReturnType<typeof buildApp>>;
let browser: Browser;
let baseUrl: string;
let cookieValue = '';
let userId = '';
let emptyCookie = '';

async function register(email: string): Promise<string> {
  const res = await request(app.server).post('/api/v1/auth/register')
    .send({ email, nickname: 'S6 实测', password: 'G5qcae478' });
  expect(res.status).toBe(201);
  return String(res.headers['set-cookie'] ?? '').match(/wb_session=([^;]+)/)?.[1] ?? '';
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test', PORT: '3008', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false',
    SESSION_SECRET: 'e2e-s6-secret-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:',
    GLOBAL_PER_MIN: '10000', // 本用例要跑多视图 + 60 条数据，避免全局限流误伤 UI 断言
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  cookieValue = await register(`e2e-s6-${Date.now()}@example.com`);
  const me = await request(app.server).get('/api/v1/auth/me').set('Cookie', `wb_session=${cookieValue}`);
  userId = me.body.user.id;
  emptyCookie = await register(`e2e-s6-empty-${Date.now()}@example.com`);

  // 60 条任务用来验证分片渲染
  const now = Date.now();
  db.transaction((tx) => {
    for (let i = 0; i < 60; i++) {
      const stamp = new Date(now - (60 - i) * 1000).toISOString();
      tx.insert(tasks).values({
        id: newId(), userId, title: `分片任务 ${i + 1}`, status: 'todo', priority: 'medium',
        dueDate: null, note: null, projectId: null, parentId: null, sortOrder: i, recurrence: null,
        completedAt: null, createdAt: stamp, updatedAt: stamp, deletedAt: null, rev: 1,
        clientOpId: `s6-chunk-${i}`,
      }).run();
    }
  });

  browser = await chromium.launch({
    executablePath: EDGE, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
});

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
});

async function openPage(cookie = cookieValue): Promise<{ ctx: Awaited<ReturnType<typeof browser.newContext>>; page: Page }> {
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: 'wb_session', value: cookie, url: baseUrl }]);
  const page = await ctx.newPage();
  await page.goto(baseUrl);
  await page.getByText('今日概览').waitFor({ timeout: 20_000 });
  return { ctx, page };
}

describe('S6 交付实测（真实 Edge）', () => {
  it('手机配对：本地二维码内容就是部署地址，生成失败可复制链接', async () => {
    const { ctx, page } = await openPage();
    try {
      await page.getByTestId('pair-open').click();
      await page.getByTestId('pair-panel').waitFor({ timeout: 10_000 });
      // 阶段 2 起配对面板双模式：默认一次性链接，纯地址需显式切换
      await page.getByTestId('pair-mode-plain').click();
      const canvas = page.getByTestId('pair-canvas');
      await canvas.waitFor({ timeout: 10_000 });
      const size = await canvas.evaluate((el: HTMLCanvasElement) => [el.width, el.height]);
      expect(size[0]).toBeGreaterThan(100);
      expect(size[1]).toBeGreaterThan(100);
      const link = (await page.getByTestId('pair-link').textContent())?.trim() ?? '';
      expect(link).toBe(`${baseUrl}/`);

      // Edge 支持 BarcodeDetector 时直接扫码交叉验证；不支持则检查画布确实有深浅模块
      const detected = await page.evaluate(async () => {
        const target = document.querySelector('[data-testid="pair-canvas"]') as HTMLCanvasElement | null;
        const ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (c: HTMLCanvasElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        if (!target || !ctor) return null;
        const detector = new ctor({ formats: ['qr_code'] });
        const found = await detector.detect(target);
        return found[0]?.rawValue ?? null;
      });
      if (detected !== null) expect(detected).toBe(link);
      else {
        const colors = await canvas.evaluate((el: HTMLCanvasElement) => {
          const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
          const set = new Set<number>();
          for (let i = 0; i < d.length; i += 4) set.add(d[i]);
          return set.size;
        });
        expect(colors).toBeGreaterThan(1);
      }

      await page.getByTestId('pair-copy').click();
      await expect.poll(() => page.getByTestId('pair-copy').textContent(), { timeout: 10_000 }).toContain('已复制');
    } finally {
      await ctx.close();
    }
  });

  it('PWA：manifest / 图标 / 版本化 SW 可访问且只缓存静态资源', async () => {
    const manifest = await request(app.server).get('/manifest.json');
    expect(manifest.status).toBe(200);
    expect(manifest.body.display).toBe('standalone');
    expect(manifest.body.icons).toHaveLength(2);
    const icon = await request(app.server).get('/icon-192.png');
    expect(icon.status).toBe(200);
    expect(icon.headers['content-type']).toContain('image/png');
    const sw = await request(app.server).get('/sw.js');
    expect(sw.status).toBe(200);
    expect(sw.text).toContain('wb-static-');
    expect(sw.text).not.toContain("const BUILD_ID = '__BUILD_ID__'");

    const { ctx, page } = await openPage();
    try {
      await expect.poll(async () => page.evaluate(async () =>
        Boolean(await navigator.serviceWorker.getRegistration())), { timeout: 10_000 }).toBe(true);
      const scope = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope ?? '');
      expect(scope).toContain(baseUrl);
      const meta = await page.locator('meta[name="theme-color"]').getAttribute('content');
      expect(meta).toMatch(/^#[0-9a-f]{6}$/i);
    } finally {
      await ctx.close();
    }
  });

  it('375px 窄屏：四个视图均无横向滚动，底部安全区有留白', async () => {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    await ctx.addCookies([{ name: 'wb_session', value: cookieValue, url: baseUrl }]);
    const page = await ctx.newPage();
    try {
      await page.goto(baseUrl);
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });
      for (const name of ['今日', '任务', '记忆', '复盘']) {
        await page.getByRole('button', { name, exact: true }).click();
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(width, `${name} 页出现横向滚动`).toBeLessThanOrEqual(375);
      }
      const pad = await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom));
      expect(pad).toBeGreaterThan(0); // env(safe-area-inset-bottom) 留白存在
    } finally {
      await ctx.close();
    }

    const guest = await browser.newContext({ viewport: { width: 375, height: 812 } });
    try {
      const p = await guest.newPage();
      await p.goto(baseUrl);
      await p.getByText('登录', { exact: true }).first().waitFor({ timeout: 20_000 });
      expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    } finally {
      await guest.close();
    }
  });

  it('长列表分片渲染：首屏 50 条，点加载更多补齐；空态可见', async () => {
    const { ctx, page } = await openPage();
    try {
      await page.getByRole('button', { name: '任务', exact: true }).click();
      await expect.poll(() => page.locator('.task-row').count(), { timeout: 10_000 }).toBe(50);
      expect(await page.getByText('加载更多（剩余 10 条）').count()).toBe(1);
      await page.getByText('加载更多（剩余 10 条）').click();
      await expect.poll(() => page.locator('.task-row').count(), { timeout: 10_000 }).toBe(60);
      expect(await page.getByTestId('state-empty').count()).toBe(0);
    } finally {
      await ctx.close();
    }

    const fresh = await openPage(emptyCookie);
    try {
      await fresh.page.getByRole('button', { name: '任务', exact: true }).click();
      await expect.poll(() => fresh.page.getByTestId('state-skeleton').count(), { timeout: 20_000 }).toBe(0);
      await expect.poll(() => fresh.page.getByTestId('state-empty').count(), { timeout: 20_000 }).toBe(1);
    } finally {
      await fresh.ctx.close();
    }
  });
});
