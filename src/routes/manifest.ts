import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { AppDb } from '../db/client';
import * as workspace from '../services/workspace';

const BASE = {
  description: '任务、记忆、习惯与复盘的一站式个人工作台',
  lang: 'zh-CN',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'portrait-primary',
  background_color: '#f4f6f7',
  theme_color: '#3f6e6a',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
  ],
};

/**
 * 动态 manifest：登录用户用自己的工作台名，未登录用默认名。
 * 局限：安装那一刻浏览器读取 manifest 并固化，装后再改名不会自动更新已装图标名，
 * 需要在引导里提示「移除旧图标重新添加」。theme_color 由前端按主题另行动态覆盖。
 */
export const manifestRoutes: FastifyPluginAsync<{ db: AppDb }> = async (app, opts) => {
  const { db } = opts;
  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    const cfg = req.auth?.user.id
      ? workspace.readWorkspace(db, req.auth.user.id)
      : workspace.DEFAULT_WORKSPACE;
    const name = cfg.name;
    const short = Array.from(name).length > 12 ? `${Array.from(name).slice(0, 12).join('')}…` : name;
    return reply
      .type('application/manifest+json')
      .send({ name: `${name} · 个人工作台`, short_name: short, ...BASE });
  };
  app.get('/manifest.webmanifest', handler);
  // 兼容现有 index.html 曾指向的静态路径：同一动态逻辑，避免安装读到写死的名字。
  app.get('/manifest.json', handler);
};
