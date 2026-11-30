import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright-core';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let app: Awaited<ReturnType<typeof buildApp>>;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test', PORT: '3009', PUBLIC_ORIGIN: 'http://127.0.0.1',
    FORCE_HTTPS: 'false', TRUST_PROXY: 'false', LAN_MODE: 'true',
    GLOBAL_PER_MIN: '10000',
    SESSION_SECRET: 'e2e-lan-secret-with-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:',
  });
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  app = await buildApp({ config, db, withStatic: true });
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  browser = await chromium.launch({
    executablePath: EDGE, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
});

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
});

describe('局域网试用模式（真实 Edge）', () => {
  it('LAN 模式显示常驻非加密提示，普通模式不显示', async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(baseUrl);
    const banner = page.getByTestId('lan-banner');
    expect(await banner.isVisible()).toBe(true);
    const text = await banner.innerText();
    expect(text).toContain('局域网试用模式 · 非加密连接');
    expect(text).toContain('公共 WiFi');
    expect(text).toContain('PWA 安装');

    await page.route('**/api/v1/instance', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ mode: 'normal', lan: false, version: 'test' }),
    }));
    await page.reload();
    await page.getByText('登录').first().waitFor({ timeout: 20_000 }).catch(() => undefined);
    expect(await banner.count()).toBe(0);
    await ctx.close();
  });
});
