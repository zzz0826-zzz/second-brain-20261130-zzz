import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { appVersion } from '../version';

export const healthRoutes: FastifyPluginAsync<{ config: Config; db: AppDb }> = async (app, opts) => {
  const version = appVersion();

  app.get('/healthz', async () => {
    let db: 'ok' | 'error' = 'ok';
    let detail = '';
    try {
      opts.db.get(sql`select 1`);
    } catch (err) {
      db = 'error';
      detail = err instanceof Error ? err.message : String(err);
    }
    return {
      status: db === 'ok' ? 'ok' : 'degraded',
      uptime: Math.round(process.uptime()),
      time: new Date().toISOString(),
      version,
      db,
      dbDetail: detail,
      lan: opts.config.LAN_MODE,
    };
  });

  // 前端据此显示局域网试用模式的常驻提示；不返回任何用户数据。
  app.get('/api/v1/instance', async () => ({
    mode: opts.config.LAN_MODE ? 'lan' : 'normal',
    lan: opts.config.LAN_MODE,
    version,
    origin: opts.config.PUBLIC_ORIGIN,
  }));
};
