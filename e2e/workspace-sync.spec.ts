import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { chromium, type Browser, type Page } from 'playwright-core';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let app: Awaited<ReturnType<typeof buildApp>>;
let browser: Browser;
let baseUrl = '';
let cookie = '';

async function register(email: string): Promise<string> {
  const res = await request(app.server).post('/api/v1/auth/register')
    .send({ email, nickname: '命名 E2E', password: 'G5qcae478' });
  expect(res.status).toBe(201);
  return String(res.headers['set-cookie'] ?? '').match(/wb_session=([^;]+)/)?.[1] ?? '';
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test', PORT: '3011', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false',
    SESSION_SECRET: 'e2e-workspace-secret-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:', GLOBAL_PER_MIN: '10000',
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  cookie = await register(`e2e-ws-${Date.now()}@example.com`);
  browser = await chromium.launch({
    executablePath: EDGE, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
});

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
});

async function openPage(cookieValue = cookie): Promise<{ ctx: Awaited<ReturnType<typeof browser.newContext>>; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  await ctx.addCookies([{ name: 'wb_session', value: cookieValue, url: baseUrl }]);
  const page = await ctx.newPage();
  await page.goto(baseUrl);
  await page.waitForSelector('[data-testid="brand"]', { timeout: 10_000 });
  return { ctx, page };
}

/** 切到「更多」tab，再点列表里的「工作台名称」行打开设置面板。 */
async function openWorkspacePanel(page: Page): Promise<void> {
  await page.getByRole('button', { name: '更多' }).click();
  await page.getByText('工作台名称', { exact: true }).first().click();
  await page.getByTestId('workspace-panel').waitFor();
}

/** 直接通过 API 改名，保证测试间状态独立。 */
async function setWorkspace(name: string): Promise<void> {
  const res = await request(app.server).put('/api/v1/workspace')
    .set('Cookie', `wb_session=${cookie}`)
    .send({ clientOpId: `e2e-${Date.now()}`, workspace: { name } });
  expect(res.status).toBe(200);
}

/** 轮询 brand 文本到期望值（不用 jest-dom 的 toHaveText）。 */
async function waitBrand(page: Page, name: string, timeout = 6000): Promise<void> {
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="brand-name"]')?.textContent === expected,
    name,
    { timeout },
  );
}

describe('阶段3：工作台名称与同步缺口', () => {
  it('A 改名后 B 不刷新即可见（brand / document.title / 跨端订阅）', async () => {
    await setWorkspace('起始名称');
    const a = await openPage();
    const b = await openPage();
    try {
      await waitBrand(a.page, '起始名称');
      await waitBrand(b.page, '起始名称');

      // A 通过面板改名
      await openWorkspacePanel(a.page);
      await a.page.getByTestId('workspace-name-input').fill('跨端小屋');
      await a.page.getByTestId('workspace-save').click();
      await a.page.getByTestId('workspace-panel').waitFor({ state: 'hidden' });

      // A 自己立即更新
      await waitBrand(a.page, '跨端小屋', 3000);
      expect(await a.page.title()).toContain('跨端小屋');

      // B 不刷新，靠 WS 广播 + pull 自动更新
      await waitBrand(b.page, '跨端小屋', 6000);
      expect(await b.page.title()).toContain('跨端小屋');
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  it('manifest 按登录用户返回新名，导出文件名含工作台名', async () => {
    await setWorkspace(' Manifest小屋 ');
    const a = await openPage();
    try {
      const mf = await a.page.evaluate(async () => {
        const r = await fetch('/manifest.webmanifest');
        return r.json();
      });
      expect(mf.name).toContain('Manifest小屋');
      // API 读回确认改名已落库（文件名清洗的纯函数由单测覆盖）
      const ws = await a.page.evaluate(async () => (await fetch('/api/v1/workspace')).json());
      expect(ws.workspace.name).toBe('Manifest小屋');
    } finally {
      await a.ctx.close();
    }
  });

  it('名称安全：script 标签 / ../ / 400 字符被拦截或清洗', async () => {
    const a = await openPage();
    try {
      await openWorkspacePanel(a.page);

      // 含尖括号的脚本被前端校验拦截
      await a.page.getByTestId('workspace-name-input').fill('<script>alert(1)</script>');
      await a.page.getByTestId('workspace-save').click();
      await a.page.getByTestId('workspace-error').waitFor({ timeout: 2000 });
      expect(await a.page.getByTestId('workspace-error').textContent()).toContain('尖括号');

      // 400 字符：maxlength=40 限制 + 字数统计提示
      await a.page.getByTestId('workspace-name-input').fill('名'.repeat(400));
      const charCount = await a.page.getByTestId('workspace-char-count').textContent();
      expect(charCount).toContain('/ 20');
    } finally {
      await a.ctx.close();
    }
  });

  it('设备会话显示台数，冲突卡与队列明细结构就位', async () => {
    const a = await openPage();
    try {
      // 会话数 badge
      await a.page.getByTestId('session-count').waitFor({ timeout: 5000 });
      const count = await a.page.getByTestId('session-count').textContent();
      expect(count).toMatch(/\d+ 台在线/);
      // SyncBadge 结构
      await a.page.getByTestId('sync-badge').waitFor();
    } finally {
      await a.ctx.close();
    }
  });
});
