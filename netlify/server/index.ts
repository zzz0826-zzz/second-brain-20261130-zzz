import type { Config as NetlifyConfig } from '@netlify/server';
import { onStart, onHealthCheck, onShutdown } from '@netlify/server';
import { sql } from 'drizzle-orm';
import path from 'node:path';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createDb } from '../../src/db/client';
import { applyMigrations } from '../../src/db/migrate';
import type { AppDb } from '../../src/db/client';
import { restoreDb, persistDb, getBlobStatus } from '../../src/services/blob-store';

/**
 * Netlify N2 全量部署入口（含 SQLite 持久化）。
 *
 * 与 N1.5 探活版的差异：buildApp 不传 probeOnly，完整注册所有业务路由、
 * 动态 manifest 与鉴权；数据库在实例启动时从站点级 Netlify Blob 恢复，
 * 写请求成功后与关停前镜像回 Blob，从而跨 5 分钟缩容保留会话与数据。
 *
 * 路由分工（Netlify 顺序：Edge → redirect/rewrite → 静态 CDN → Server）：
 *   - 静态资源（index.html / assets / sw.js / icon / manifest.json）由 web/dist 的 CDN 直接提供；
 *   - Server 仅接管 path 中声明的 /api/v1/*、/healthz、/manifest.webmanifest、/ws；
 *
 * 持久化机制：
 *   - onStart：先从 Blob 下载 app.db 覆盖 DATABASE_URL 指向的本地文件，再建库/迁移；
 *   - 写请求：app 的 onResponse hook 命中写方法且 2xx 时，WAL checkpoint + 上传（串行队列）；
 *   - onShutdown：await drained 后最终冲刷一次，再关闭 app 与 sqlite。
 *   - 认证自适应：显式 NETLIFY_SITE_ID+NETLIFY_BLOBS_TOKEN，或运行时 NETLIFY_BLOBS_CONTEXT。
 *   - 任一环节失败仅降级为实例本地库（等同改造前），不阻断业务。
 */

type DbHandle = ReturnType<typeof createDb>;

let appDb: AppDb | null = null;
let dbHandle: DbHandle | null = null;
let app: Awaited<ReturnType<typeof buildApp>> | null = null;
let localDbPath = '';
let sqliteRef: DbHandle['sqlite'] | null = null;

onStart(async () => {
  const config = loadConfig();
  localDbPath = path.resolve(config.DATABASE_URL);

  // 1) 冷启动先从 Blob 恢复数据库文件（失败则保持空库，不影响启动）
  await restoreDb(localDbPath);

  // 2) 打开本地库并执行迁移
  dbHandle = createDb(config.DATABASE_URL);
  sqliteRef = dbHandle.sqlite;
  applyMigrations(dbHandle.sqlite);
  appDb = dbHandle.db;

  // 3) 全量注册业务路由与动态 manifest（不传 probeOnly）
  app = await buildApp({ config, db: appDb, withStatic: false });

  // 4) 写请求成功后把整库镜像回 Blob，保证下次冷启动拿到最新数据
  app.addHook('onResponse', async (req, reply) => {
    if (!sqliteRef) return;
    const method = req.method.toUpperCase();
    const isWrite = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    if (isWrite && reply.statusCode >= 200 && reply.statusCode < 300) {
      await persistDb(sqliteRef, localDbPath);
    }
  });

  // 5) Fastify 自建 server：必须自己 listen，Netlify 通过 upgrade 事件接管 WS。
  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: '0.0.0.0' });
});

// 健康检查上报数据库连通性与 Blob 持久化状态，便于线上诊断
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
  const bs = getBlobStatus();
  return {
    utilization: { local_db: dbUtilization },
    namedMetrics: {
      app_version: 0,
      blob_ok: bs.mode === 'unavailable' || bs.lastError ? 1 : 0,
      blob_syncs: bs.syncCount,
    },
  };
});

onShutdown(async ({ drained }) => {
  // drained 覆盖进行中的请求、WS 连接与后台工作；等它结束再关闭资源。
  await drained;
  // 关停前最终冲刷一次，尽量不丢已落库的写操作。
  if (sqliteRef && localDbPath) {
    await persistDb(sqliteRef, localDbPath);
  }
  await app?.close();
  // better-sqlite3 为同步调用，close 后 WAL 已落盘。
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
