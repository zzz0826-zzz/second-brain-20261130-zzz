import 'dotenv/config';
import { loadConfig } from '../src/config';
import { buildApp } from '../src/app';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { probeLocal } from '../src/services/probe';

/**
 * N1.5 本地验证：不依赖 Netlify CLI 与 Node 24，用当前环境直接起「探活精简模式」，
 * 验证 netlify/server/index.ts 复用的同一套 buildApp({ probeOnly: true }) 装配：
 *   - /healthz 返回 status=ok, db=ok
 *   - /api/v1/instance 只读接口 200
 *   - /ws 不带 Cookie 握手返回 401（鉴权生效）
 * 注意：这只是代码侧验证；真实平台前提（EA 资格、大陆可达）必须由用户在 Netlify 侧实测。
 */

const port = Number(process.env.NETLIFY_PROBE_PORT ?? 4319);
const config = loadConfig();
// 用内存库，避免验证过程污染 data/app.db；迁移在内存库上同样执行。
const { db, sqlite } = createDb(':memory:');
const applied = applyMigrations(sqlite);
if (applied.length) console.info(`[probe] 内存库已应用迁移: ${applied.join(', ')}`);

const app = await buildApp({ config, db, withStatic: false, probeOnly: true });
await app.listen({ port, host: '127.0.0.1' });
console.log(`[probe] 精简探活服务已监听 http://127.0.0.1:${port}`);

try {
  const report = await probeLocal(`http://127.0.0.1:${port}`);
  for (const item of report) {
    const symbol = item.ok ? '✅' : '❌';
    console.log(`${symbol} ${item.title}：${item.detail}`);
  }
  // 精简模式不挂静态资源与 manifest，只要求 healthz 与 ws 两项通过。
  const healthz = report.find((i) => i.id === 'healthz');
  const ws = report.find((i) => i.id === 'ws');
  const ok = Boolean(healthz?.ok && ws?.ok);
  console.log(ok
    ? '\nN1.5 代码侧验证通过：/healthz 与健康检查正常，/ws 不带 Cookie 返回 401。'
    : '\nN1.5 代码侧验证失败：healthz 或 ws 鉴权未达预期。');
  if (!ok) process.exitCode = 1;
} finally {
  await app.close();
  sqlite.close();
}
