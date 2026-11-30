import type { Config as NetlifyConfig } from '@netlify/server';
import { onStart, onHealthCheck, onShutdown } from '@netlify/server';
import { sql } from 'drizzle-orm';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createDb } from '../../src/db/client';
import { applyMigrations } from '../../src/db/migrate';
import type { AppDb } from '../../src/db/client';

/**
 * Netlify N1.5 平台前提验证入口。
 *
 * 只验证三件事：
 *   1. Fastify 能否作为自建 HTTP server 被 Netlify 托管（监听 process.env.PORT）；
 *   2. /healthz 与 /api/v1/instance（只读接口）能否探到；
 *   3. /ws 握手不带 Cookie 是否返回 401（鉴权生效）。
 *
 * 明确不做的：不注册任何业务路由、不挂静态文件、不挂动态 manifest、不做 SQLite→Postgres 改造。
 * 本阶段数据库仍为 SQLite（实例本地），数据不持久——这是 N1.5 的已知边界，不是上线形态。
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
  app = await buildApp({ config, db: appDb, withStatic: false, probeOnly: true });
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
  // N1.5 只把探活与 WS 路径交给 Server；静态资源仍由 CDN 提供。
  path: ['/healthz', '/api/v1/instance', '/ws'],
  // Early Access 硬约束：min 必须为 0，Free/Personal 的 max 上限为 1。
  scale: { min: 0, max: 1 },
  region: 'cmh',
  size: 'small',
};

// 故意不导出 default handler：Fastify 自建 server 必须走「无 default export → 等待代码 listen」分支，
// 这样 Netlify 才会把请求与 WS upgrade 事件都转给 app.server。导出 handler 会走函数式分支，WS 将失效。
