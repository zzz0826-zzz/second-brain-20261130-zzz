import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { AppError } from './error';
import { resolveSession, type AuthContext } from '../services/auth';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

export const COOKIE_NAME = 'wb_session';

export const authPlugin = fp<{ db: AppDb; config: Config }>(async (app, opts) => {
  app.decorateRequest('auth', null);
  app.addHook('onRequest', async (req) => {
    req.auth = null;
    const token = req.cookies[COOKIE_NAME];
    if (!token) return;
    const ctx = resolveSession(opts.db, token);
    if (ctx) req.auth = ctx;
  });
}, { name: 'wb-auth' });

export async function requireAuth(req: FastifyRequest): Promise<AuthContext> {
  if (!req.auth) throw new AppError('UNAUTHORIZED', 401, '请先登录');
  return req.auth;
}
