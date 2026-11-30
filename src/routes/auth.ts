import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { COOKIE_NAME, requireAuth } from '../plugins/auth';
import { parse } from '../plugins/validate';
import * as service from '../services/auth';
import { mayRelaxCookieSecure } from '../services/network';

const SESSION_MAX_AGE = 30 * 24 * 3600;

const Email = z.string().trim().toLowerCase().email().max(254);
const Password = z
  .string()
  .min(8, '密码至少 8 位')
  .max(128)
  .regex(/[A-Za-z]/, '密码必须包含字母')
  .regex(/[0-9]/, '密码必须包含数字');

const RegisterBody = z
  .object({
    email: Email,
    nickname: z.string().trim().min(1).max(40),
    password: Password,
    inviteCode: z.string().trim().max(64).optional(),
  })
  .strict();

const LoginBody = z
  .object({
    email: Email,
    password: z.string().min(1).max(128),
  })
  .strict();

const PasswordBody = z
  .object({
    oldPassword: z.string().min(1).max(128),
    newPassword: Password,
  })
  .strict();

const DeleteAccountBody = z
  .object({
    confirmWord: z.string(),
  })
  .strict();

const IdParam = z.object({ id: z.string().min(1).max(128) }).strict();

function setSessionCookie(req: FastifyRequest, reply: FastifyReply, token: string, cfg: Config): void {
  const baselineSecure = cfg.NODE_ENV === 'production' || cfg.PUBLIC_ORIGIN.startsWith('https://');
  reply.setCookie(COOKIE_NAME, token, {
    httpOnly: true,
    // 仅 LAN 模式 + TCP 私网对端可去掉 Secure；公网对端与生产路径仍强制 Secure。
    secure: baselineSecure && !mayRelaxCookieSecure(req, cfg),
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  });
}

export const authRoutes: FastifyPluginAsync<{ db: AppDb; config: Config }> = async (app, opts) => {
  const { db, config } = opts;

  app.post(
    '/auth/register',
    { config: { rateLimit: { max: config.REGISTER_PER_MIN, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(RegisterBody, req.body);
      const user = await service.register(body, { db, config });
      const logged = await service.login(
        { email: body.email, password: body.password, ip: req.ip, userAgent: req.headers['user-agent'] },
        { db, config }
      );
      setSessionCookie(req, reply, logged.token, config);
      return reply.code(201).send({
        user: service.publicUser(user),
        ...service.inviteStatus(config),
      });
    }
  );

  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(LoginBody, req.body);
      const result = await service.login(
        { email: body.email, password: body.password, ip: req.ip, userAgent: req.headers['user-agent'] },
        { db, config }
      );
      setSessionCookie(req, reply, result.token, config);
      return reply.send({ user: service.publicUser(result.user), ...service.inviteStatus(config) });
    }
  );

  app.post('/auth/logout', async (req, reply) => {
    const auth = await requireAuth(req);
    service.revokeSession(db, auth.user.id, auth.session.id, req.ip);
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return reply.send({ ok: true });
  });

  app.get('/auth/me', async (req) => {
    const auth = await requireAuth(req);
    return {
      user: service.publicUser(auth.user),
      ...service.inviteStatus(config),
    };
  });

  app.get('/auth/sessions', async (req) => {
    const auth = await requireAuth(req);
    return { items: service.listSessions(db, auth.user.id) };
  });

  app.delete('/auth/sessions/others', async (req) => {
    const auth = await requireAuth(req);
    const count = service.revokeOtherSessions(db, auth.user.id, auth.session.id, req.ip);
    return { ok: true, revoked: count };
  });

  app.delete('/auth/sessions/:id', async (req) => {
    const auth = await requireAuth(req);
    const params = parse(IdParam, req.params);
    service.revokeSession(db, auth.user.id, params.id, req.ip);
    return { ok: true };
  });

  app.patch('/auth/password', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(PasswordBody, req.body);
    await service.changePassword(
      db,
      config,
      auth.user,
      auth.session.id,
      body.oldPassword,
      body.newPassword,
      req.ip
    );
    return { ok: true };
  });

  app.delete('/auth/account', async (req, reply) => {
    const auth = await requireAuth(req);
    const body = parse(DeleteAccountBody, req.body);
    service.requestAccountDeletion(db, auth.user, body.confirmWord, req.ip);
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return reply.send({ ok: true, message: '账号已注销申请已记录，数据将在冷静期后清除' });
  });

  app.get('/invites/status', async () => service.inviteStatus(config));
  app.get('/auth/provider', async () => service.inviteStatus(config));
};
