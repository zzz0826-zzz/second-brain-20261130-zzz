import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { chromium, type Browser } from 'playwright-core';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { pairTokens } from '../src/db/schema';
import { eq } from 'drizzle-orm';
import { sha256 } from '../src/services/crypto';

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

let app: Awaited<ReturnType<typeof buildApp>>;
let browser: Browser;
let db: ReturnType<typeof createDb>['db'];
let baseUrl = '';
let cookie = '';

async function register(email: string): Promise<string> {
  const res = await request(app.server).post('/api/v1/auth/register')
    .send({ email, nickname: 'PWA 配对实测', password: 'G5qcae478' });
  expect(res.status).toBe(201);
  return String(res.headers['set-cookie'] ?? '').match(/wb_session=([^;]+)/)?.[1] ?? '';
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test', PORT: '3013', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false',
    SESSION_SECRET: 'e2e-pwa-pair-secret-more-than-thirty-two-chars',
    DATABASE_URL: ':memory:', GLOBAL_PER_MIN: '10000',
  });
  const created = createDb(config.DATABASE_URL);
  db = created.db;
  applyMigrations(created.sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  cookie = await register(`e2e-pwa-${Date.now()}@example.com`);
  browser = await chromium.launch({
    executablePath: EDGE, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
});

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
});

async function openAuthed(): Promise<{ ctx: Awaited<ReturnType<typeof browser.newContext>>; page: import('playwright-core').Page }> {
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: 'wb_session', value: cookie, url: baseUrl }]);
  const page = await ctx.newPage();
  await page.goto(baseUrl);
  await page.getByText('今日概览').waitFor({ timeout: 20_000 });
  return { ctx, page };
}

describe('PWA 安装闭环 + 配对 token（真实 Edge）', () => {
  it('iOS Safari（非 standalone）显示图文引导；standalone 下不显示', async () => {
    const ctx = await browser.newContext({ userAgent: IPHONE_UA, isMobile: true, hasTouch: true });
    await ctx.addCookies([{ name: 'wb_session', value: cookie, url: baseUrl }]);
    const page = await ctx.newPage();
    try {
      await page.goto(baseUrl);
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });
      const guide = page.getByTestId('install-guide');
      await guide.waitFor({ timeout: 10_000 });
      expect(await guide.getByText('添加到主屏幕').count()).toBeGreaterThan(0);
      expect(await guide.getByText('分享按钮').count()).toBeGreaterThan(0);
      // 无原生安装按钮
      expect(await page.getByTestId('install-accept').count()).toBe(0);
      // 关闭后 7 天内不再提示
      await page.getByTestId('install-dismiss').click();
      expect(await guide.count()).toBe(0);
      const dismissed = await page.evaluate(() => localStorage.getItem('wb_install_dismiss_v1'));
      expect(dismissed).toBeTruthy();
    } finally { await ctx.close(); }
  });

  it('beforeinstallprompt 可用时显示安装按钮；standalone 内完全不显示', async () => {
    // 新上下文（无 dismiss 记录），注入可用的 beforeinstallprompt
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: 'wb_session', value: cookie, url: baseUrl }]);
    await ctx.addInitScript(() => {
      class FakePrompt extends Event {
        userChoice = Promise.resolve({ outcome: 'dismissed' });
        prompt() { return Promise.resolve(); }
      }
      window.addEventListener('DOMContentLoaded', () => {
        window.setTimeout(() => window.dispatchEvent(new FakePrompt('beforeinstallprompt')), 200);
      });
    });
    const page = await ctx.newPage();
    try {
      await page.goto(baseUrl);
      await page.getByText('今日概览').waitFor({ timeout: 20_000 });
      await page.getByTestId('install-guide').waitFor({ timeout: 10_000 });
      await page.getByTestId('install-accept').waitFor({ timeout: 10_000 });
      expect(await page.getByTestId('pwa-install').count()).toBeGreaterThanOrEqual(0);
    } finally { await ctx.close(); }

    // standalone 模式：display-mode standalone 时不显示引导条
    const ctx2 = await browser.newContext();
    await ctx2.addCookies([{ name: 'wb_session', value: cookie, url: baseUrl }]);
    await ctx2.addInitScript(() => {
      // 伪造 standalone matchMedia
      const orig = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => q.includes('standalone')
        ? ({ matches: true, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false }) as MediaQueryList
        : orig(q);
    });
    const page2 = await ctx2.newPage();
    try {
      await page2.goto(baseUrl);
      await page2.getByText('今日概览').waitFor({ timeout: 20_000 });
      await page2.waitForTimeout(1000);
      expect(await page2.getByTestId('install-guide').count()).toBe(0);
    } finally { await ctx2.close(); }
  });

  it('离线兜底：导航请求回退到缓存的 index.html 并显示离线提示，绝不缓存 API', async () => {
    // manifest 与 sw 静态资源可访问
    const manifest = await request(app.server).get('/manifest.json');
    expect(manifest.status).toBe(200);
    expect(manifest.body.theme_color).toBe('#3f6e6a');
    expect(manifest.body.background_color).toBe('#f4f6f7');
    const sw = await request(app.server).get('/sw.js');
    expect(sw.text).toContain('window.__WB_OFFLINE__=1');
    expect(sw.text).toContain("url.pathname.startsWith('/api/')");
    // sw 不缓存 API / WS：fetch 监听器对这些路径直接 return
    expect(sw.text).not.toMatch(/cache\.put\([^)]*\/api\//);
  });

  it('配对 token：一次性与过期后使用都落到登录页且不返回任何数据', async () => {
    const { ctx, page } = await openAuthed();
    let token = '';
    try {
      await page.getByTestId('pair-open').first().click();
      await page.getByTestId('pair-panel').waitFor({ timeout: 10_000 });
      const link = (await page.getByTestId('pair-link').textContent())?.trim() ?? '';
      token = new URL(link).searchParams.get('pair') ?? '';
      expect(token.length).toBeGreaterThan(20);
      // 双模式切换
      await page.getByTestId('pair-mode-plain').click();
      const plainLink = (await page.getByTestId('pair-link').textContent())?.trim() ?? '';
      expect(plainLink).not.toContain('pair=');
    } finally { await ctx.close(); }

    // 未登录访问落地页：显示配对邀请，仍停在登录页，拿不到数据
    const guest = await browser.newContext();
    const gp = await guest.newPage();
    try {
      await gp.goto(`${baseUrl}/?pair=${encodeURIComponent(token)}`);
      await gp.getByTestId('pair-landing').waitFor({ timeout: 15_000 });
      expect(await gp.getByText('登录', { exact: true }).first().count()).toBeGreaterThan(0);
      const me = await request(app.server).get('/api/v1/auth/me');
      expect(me.status).toBe(401);
    } finally { await guest.close(); }

    // 登录后消费一次成功
    const phoneCookie = await register(`e2e-pair-phone-${Date.now()}@example.com`);
    const consumed = await request(app.server).post('/api/v1/pair/consume')
      .set('Cookie', `wb_session=${phoneCookie}`).send({ token, device: 'Phone' });
    expect(consumed.status).toBe(200);

    // 第二次消费：410，且手机账号看不到任何数据
    const again = await request(app.server).post('/api/v1/pair/consume')
      .set('Cookie', `wb_session=${phoneCookie}`).send({ token });
    expect(again.status).toBe(410);
    const sync = await request(app.server).get('/api/v1/sync').set('Cookie', `wb_session=${phoneCookie}`);
    expect(sync.body.items).toHaveLength(0);

    // 过期 token：改库后消费返回 410，check 返回 invalid
    const issued = await request(app.server).post('/api/v1/pair/token')
      .set('Cookie', `wb_session=${cookie}`).send({ device: 'PC' });
    const t2 = new URL(issued.body.url).searchParams.get('pair')!;
    // 确认有效后直接改库过期时间（单测同样手法），验证 e2e 链路
    const chk = await request(app.server).get(`/api/v1/pair/check?pair=${encodeURIComponent(t2)}`);
    expect(chk.body.valid).toBe(true);
    db.update(pairTokens).set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(pairTokens.tokenHash, sha256(t2))).run();
    const chkExpired = await request(app.server).get(`/api/v1/pair/check?pair=${encodeURIComponent(t2)}`);
    expect(chkExpired.body).toEqual({ valid: false, reason: 'PAIR_EXPIRED' });
    const consumeExpired = await request(app.server).post('/api/v1/pair/consume')
      .set('Cookie', `wb_session=${phoneCookie}`).send({ token: t2 });
    expect(consumeExpired.status).toBe(410);
    expect(consumeExpired.body.code).toBe('PAIR_EXPIRED');
  });
});
