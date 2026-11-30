import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const email = `e2e-offline-${Date.now()}@example.com`;
const password = 'Offline123';

let app: Awaited<ReturnType<typeof buildApp>>;
let browser: Browser;
let baseUrl: string;
let cookieValue = '';

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '3001',
    PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false',
    TRUST_PROXY: 'false',
    GLOBAL_PER_MIN: '10000', // 测试环境避免多轮 UI 轮询触发生产级限流；生产默认不变
    SESSION_SECRET: 'e2e-offline-secret-with-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:',
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;

  const reg = await request(app.server)
    .post('/api/v1/auth/register')
    .send({ email, nickname: '离线实测', password });
  expect(reg.status).toBe(201);
  const matched = String(reg.headers['set-cookie'] ?? '').match(/wb_session=([^;]+)/);
  expect(matched).not.toBeNull();
  cookieValue = matched?.[1] ?? '';

  browser = await chromium.launch({
    executablePath: EDGE,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
});

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
});

async function openPage(): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: 'wb_session', value: cookieValue, url: baseUrl }]);
  const page = await ctx.newPage();
  await page.goto(baseUrl);
  await page.getByText('同步验证 · 任务').waitFor({ timeout: 20_000 });
  return { ctx, page };
}

async function addTask(page: Page, title: string): Promise<void> {
  const input = page.getByPlaceholder('输入任务标题，回车添加');
  await input.fill(title);
  await input.press('Enter');
}

function row(page: Page, title: string) {
  return page.locator('li').filter({ hasText: title }).first();
}

async function queued(page: Page): Promise<number> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('wb_offline_queue_v1');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.length : 0;
  });
}

async function serverTasks() {
  const res = await request(app.server).get('/api/v1/sync').set('Cookie', `wb_session=${cookieValue}`);
  expect(res.status).toBe(200);
  return (res.body.items as Array<Record<string, any>>).filter((i) => i.entity === 'task');
}

describe('前端离线补写（真实 Edge 浏览器）', () => {
  it('断网增删改 → 联网补写 → 服务端与两端界面均无重复、无丢失', async () => {
    const { ctx, page } = await openPage();
    try {
      // 在线基线
      await addTask(page, '基线任务');
      await row(page, '基线任务').waitFor();
      await expect.poll(async () => (await serverTasks()).some((t) => t.data.title === '基线任务')).toBe(true);

      // 断网
      await ctx.setOffline(true);
      await page.waitForFunction(() => navigator.onLine === false);
      await expect.poll(() => page.locator('.syncbar').innerText()).toContain('离线 · 写入先存本地');

      // 离线新增 2 条、完成 1 条、删除 1 条
      await addTask(page, '离线任务A');
      await addTask(page, '离线任务B');
      await row(page, '离线任务A').waitFor();
      await row(page, '离线任务B').waitFor();
      await row(page, '基线任务').getByRole('button', { name: '完成' }).click();
      await row(page, '离线任务B').getByRole('button', { name: '删除' }).click();

      // 离线期间：4 个操作进队列（2 新增 + 1 更新 + 1 删除）
      await expect.poll(() => queued(page), { timeout: 10_000 }).toBe(4);
      expect(await page.locator('.syncbar').innerText()).toContain('4 条待同步');
      expect((await serverTasks()).filter((t) => t.data.title === '离线任务A')).toHaveLength(0);

      // 恢复网络并手动同步
      await ctx.setOffline(false);
      await page.waitForFunction(() => navigator.onLine === true);
      await page.getByRole('button', { name: '手动同步' }).click();
      await expect.poll(() => queued(page), { timeout: 20_000 }).toBe(0);

      // 服务端：A 存在且仅 1 条，B 已软删，基线已完成
      const tasks = await serverTasks();
      expect(tasks.filter((t) => t.data.title === '离线任务A' && !t.deleted)).toHaveLength(1);
      expect(tasks.filter((t) => t.data.title === '离线任务B' && !t.deleted)).toHaveLength(0);
      expect(tasks.find((t) => t.data.title === '基线任务')?.data.status).toBe('done');

      // 界面：刷新后无重复、无残留 local- 草稿
      await page.reload();
      await page.getByText('同步验证 · 任务').waitFor();
      await expect.poll(() => row(page, '离线任务A').count()).toBe(1);
      expect(await row(page, '离线任务B').count()).toBe(0);
      expect(await page.locator('li').filter({ hasText: 'local-' }).count()).toBe(0);
      expect(await row(page, '基线任务').innerText()).toContain('取消完成');
    } finally {
      await ctx.close();
    }
  });
});
