import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { requireAuth } from '../plugins/auth';
import { parse } from '../plugins/validate';
import * as pair from '../services/pair';

const Device = z.string().trim().min(1).max(120);
const PairQuery = z.object({ pair: Device }).strict();
const IssueBody = z.object({ device: Device.optional() }).strict();
const ConsumeBody = z.object({ token: Device, device: Device.optional() }).strict();
const IdParam = z.object({ id: z.string().min(1).max(128) }).strict();

/**
 * 手机配对路由。
 * 红线：配对 token 不等于登录态——check 接口不签发任何会话、不返回任何用户数据；
 * consume 必须在已登录（requireAuth）状态下调用，且只标记关系、不改变数据归属。
 */
export const pairRoutes: FastifyPluginAsync<{ db: AppDb; config: Config }> = async (app, opts) => {
  const { db, config } = opts;

  // PC 端：签发一次性链接（需登录）
  app.post('/pair/token', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(IssueBody, req.body ?? {});
    return pair.issuePair(db, auth.user.id, body.device ?? null, config);
  });

  // 手机扫码落地页：仅校验 token 形态与有效性，不返回任何用户数据、不签发会话。
  // 无效/已用/过期都返回统一的可失败结构，前端据此决定显示「请登录以完成配对」。
  app.get('/pair/check', async (req) => {
    const q = parse(PairQuery, req.query);
    try {
      pair.checkPairToken(db, q.pair);
      return { valid: true };
    } catch (err) {
      const code = (err as { code?: string }).code ?? 'PAIR_INVALID';
      return { valid: false, reason: code };
    }
  });

  // 手机端：登录后消费 token（需登录）。绝不免密进入他人账号。
  app.post('/pair/consume', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(ConsumeBody, req.body);
    return pair.consumePair(db, body.token, auth.user.id, body.device ?? null);
  });

  // PC 端：已配对设备列表与撤销（需登录，严格按签发者归属）
  app.get('/pair/devices', async (req) => {
    const auth = await requireAuth(req);
    return { items: pair.listDevices(db, auth.user.id) };
  });

  app.delete('/pair/devices/:id', async (req) => {
    const auth = await requireAuth(req);
    const params = parse(IdParam, req.params);
    pair.revokePair(db, auth.user.id, params.id);
    return { ok: true };
  });
};
