import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import type { Config } from './config';
import type { AppDb } from './db/client';
import { authPlugin } from './plugins/auth';
import { installErrorHandler } from './plugins/error';
import { securityPlugin } from './plugins/security';
import { wsPlugin } from './plugins/ws';
import { authRoutes } from './routes/auth';
import { captureRoutes } from './routes/capture';
import { dashboardRoutes } from './routes/dashboard';
import { enhancedRoutes } from './routes/enhanced';
import { entityRoutes } from './routes/entities';
import { healthRoutes } from './routes/health';
import { layoutRoutes } from './routes/layout';
import { notificationRoutes } from './routes/notifications';
import { pairRoutes } from './routes/pair';
import { themeRoutes } from './routes/theme';
import { workspaceRoutes } from './routes/workspace';
import { manifestRoutes } from './routes/manifest';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, '../web/dist');

export interface BuildOptions {
  config: Config;
  db: AppDb;
  withStatic?: boolean;
  /**
   * Netlify N1.5 平台前提验证专用：只装配鉴权与探活所需插件，
   * 不注册业务路由、动态 manifest 与静态文件。默认 false，不改变现有行为。
   */
  probeOnly?: boolean;
}

export async function buildApp(opts: BuildOptions): Promise<FastifyInstance> {
  const cfg = opts.config;
  const app = Fastify({
    logger: {
      level: cfg.NODE_ENV === 'test' ? 'silent' : 'info',
      redact: ['req.headers.cookie', 'req.headers.authorization'],
    },
    genReqId: () => randomUUID(),
    trustProxy: cfg.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'"],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        upgradeInsecureRequests: cfg.NODE_ENV === 'production' ? [] : null,
      },
    },
    hsts: cfg.NODE_ENV === 'production',
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: cfg.GLOBAL_PER_MIN,
    timeWindow: '1 minute',
    errorResponseBuilder: () => ({
      code: 'RATE_LIMITED',
      message: '请求过于频繁，请稍后再试',
      details: null,
    }),
  });
  await app.register(securityPlugin, { config: cfg });

  installErrorHandler(app);
  await app.register(authPlugin, { db: opts.db, config: cfg });
  await app.register(wsPlugin, { db: opts.db, config: cfg });
  await app.register(healthRoutes, { config: cfg, db: opts.db });

  // N1.5 平台前提验证：到这里就返回，业务路由/静态/manifest 一律不注册。
  // /healthz 与 /api/v1/instance 已由 healthRoutes 提供，WS 401 由 wsPlugin 提供。
  if (opts.probeOnly) {
    app.setNotFoundHandler(async (req, reply) => reply.code(404).send({
      code: 'NOT_FOUND', message: 'N1.5 探活模式仅提供 /healthz、/api/v1/instance 与 /ws', details: null,
      requestId: String(req.id),
    }));
    return app;
  }

  await app.register(authRoutes, { prefix: '/api/v1', db: opts.db, config: cfg });
  await app.register(entityRoutes, { prefix: '/api/v1', db: opts.db, config: cfg });
  await app.register(captureRoutes, { prefix: '/api/v1', db: opts.db });
  await app.register(enhancedRoutes, { prefix: '/api/v1', db: opts.db });
  await app.register(dashboardRoutes, { prefix: '/api/v1', db: opts.db, config: cfg });
  await app.register(themeRoutes, { prefix: '/api/v1', db: opts.db });
  await app.register(layoutRoutes, { prefix: '/api/v1', db: opts.db });
  await app.register(notificationRoutes, { prefix: '/api/v1', db: opts.db });
  await app.register(pairRoutes, { prefix: '/api/v1', db: opts.db, config: cfg });
  await app.register(workspaceRoutes, { prefix: '/api/v1', db: opts.db });

  // 动态 manifest 必须在静态文件注册之前，否则会被 web/dist/manifest.json 抢先命中。
  await app.register(manifestRoutes, { db: opts.db });

  const notFound = async (req: FastifyRequest, reply: FastifyReply) =>
    reply.code(404).send({
      code: 'NOT_FOUND',
      message: '资源不存在',
      details: null,
      requestId: String(req.id),
    });

  if (opts.withStatic && fs.existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/')) return notFound(req, reply);
      return reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler(async (req, reply) => notFound(req, reply));
  }

  return app;
}
