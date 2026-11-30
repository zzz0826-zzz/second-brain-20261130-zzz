import type { Config as NetlifyConfig } from '@netlify/server';
import { onStart, onHealthCheck, onShutdown } from '@netlify/server';
import { sql } from 'drizzle-orm';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createDb } from '../../src/db/client';
import { applyMigrations } from '../../src/db/migrate';
import type { AppDb } from '../../src/db/client';

/**
 * Netlify N2 全量部署入口。
 *
 * 与 N1.5 探活版的唯一差异：buildApp 不再传 probeOnly，完整注册所有业务路由、
 * 动态 manifest 与鉴权。数据库仍为实例本地 SQLite（见下方「已知边界」）。
 *
 * 路由分工（Netlify 顺序：Edge → redirect/rewrite → 静态 CDN → Server）：
 *   - 静态资源（index.html / assets / sw.js / icon / manifest.json）由 web/dist 的 CDN 直接提供；
 *   - Server 仅接管 path 中声明的 /api/v1/*、/healthz、/manifest.webmanifest、/ws；
 *   - 前端引用的是 /manifest.webmanifest（动态），CDN 无此静态文件，必然落到 Server。
 *
 * 已知边界（上线前必须知晓）：
 *   - Netlify Server 为单实例、5 分钟无请求即缩容；SQLite 文件在实例本地临时文件系统，
 *     缩容或重新部署后数据不保留。当前形态可用于功能验证与个人轻量试用，但不等于持久化数据库。
 *   - 如需数据跨缩容持久，须切换 Netlify Database/外部 Postgres 并改造 createDb —— 不在本次范围。
 */

type DbHandle = ReturnType<typeof createDb>;

let appDb: AppDb | null = null;
let dbHandle: DbHandle | null = null;
let app: Awaited<ReturnType<typeof buildApp>> | null = null;

onStart(async () => {
  const config = loadConfig();
  dbHandle = createDb(config.DATABASE_URL);
  applyMigrations(dbHandle.sqlite);
  appDb = dbHandle.db;
  // 不传 probeOnly → 全量注册业务路由与动态 manifest。
  app = await buildApp({ config, db: appDb, withStatic: false });
  // Fastify 属于「自建 server」：必须自己 listen，Netlify 通过 upgrade 事件接管 WS。
  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: '0.0.0.0' });
});

// 复用 /healthz 的 DB 连通性判定，不另造健康逻辑；仅上报连接池占用给平台。
onHealthCheck(() => {
  let dbUtilization = 1;
  try {
    if (appDb) {
      appDb.get(sql`select 1`);
      dbUtilization = 0;
    }
  } catch {
    dbUtilization = 1;
  }
  return {
    utilization: { local_db: dbUtilization },
    namedMetrics: { app_version: 0 },
  };
});

onShutdown(async ({ drained }) => {
  // drained 覆盖进行中的请求、WS 连接与后台工作；等它结束再释放资源，避免丢未落盘写操作。
  await drained;
  await app?.close();
  // better-sqlite3 为同步调用，close 后 WAL 已落盘；无异步连接池需要 await。
  dbHandle?.sqlite.close();
});

export const config: NetlifyConfig = {
  // 全量部署：Server 接管所有业务 API、动态 manifest、健康检查与 WS。
  // 静态资源由 web/dist 的 CDN 提供，不声明到这里，避免消耗 Server 计算。
  path: ['/api/v1/*', '/healthz', '/manifest.webmanifest', '/ws'],
  // Early Access 硬约束：min 必须为 0，Free/Personal 的 max 上限为 1。
  scale: { min: 0, max: 1 },
  region: 'cmh',
  size: 'small',
};

// 故意不导出 default handler：Fastify 自建 server 必须走「无 default export → 等待代码 listen」分支，
// 这样 Netlify 才会把请求与 WS upgrade 事件都转给 app.server。导出 handler 会走函数式分支，WS 将失效。
