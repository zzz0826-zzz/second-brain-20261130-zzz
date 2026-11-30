import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import request, { type Agent } from 'supertest';
import { makeApp, validPassword } from './helpers';
import { pairTokens } from '../src/db/schema';
import { sha256 } from '../src/services/crypto';

async function register(agent: Agent, email: string) {
  const res = await agent.post('/api/v1/auth/register').send({ email, nickname: '配对实测', password: validPassword });
  expect(res.status).toBe(201);
}

function tokenFromUrl(url: string): string {
  return new URL(url).searchParams.get('pair') ?? '';
}

describe('手机配对 token（一次性 / 短有效期 / 不等于登录态）', () => {
  it('签发只存哈希、url 带一次性 token；check 不返回任何用户数据也不签发会话', async () => {
    const { app, db, agent } = await makeApp();
    const a = agent();
    await register(a, 'pair-issue@example.com');
    const issued = await a.post('/api/v1/pair/token').send({ device: 'PC-Edge' });
    expect(issued.status).toBe(200);
    const token = tokenFromUrl(issued.body.url);
    expect(token.length).toBeGreaterThan(20);
    expect(issued.body.url).toMatch(/\/\?pair=/);
    expect(issued.body).not.toHaveProperty('tokenHash');

    // 库里只有 sha256 哈希，没有明文 token
    const rows = db.select().from(pairTokens).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(token);
    expect(rows[0]!.userId).toBeTruthy();

    // 未登录 check：只返回 valid，不返回用户数据、不下发 Cookie
    const check = await request(app.server).get(`/api/v1/pair/check?pair=${encodeURIComponent(token)}`);
    expect(check.status).toBe(200);
    expect(check.body).toEqual({ valid: true });
    expect(check.headers['set-cookie']).toBeUndefined();

    // 拿 token 直接访问业务接口：仍是 401，不获得任何数据
    const me = await request(app.server).get('/api/v1/auth/me').set('Cookie', `wb_session=${token}`);
    expect(me.status).toBe(401);
    await app.close();
  });

  it('用第二次、过期、已撤销的 token 都被拒绝，且绝不免密进入他人账号', async () => {
    const { app, db, agent } = await makeApp();
    const a = agent();
    await register(a, 'pair-owner@example.com');
    const issued = await a.post('/api/v1/pair/token').send({ device: 'PC' });
    const token = tokenFromUrl(issued.body.url);

    const b = agent();
    await register(b, 'pair-phone@example.com');

    // 首次消费成功，标记配对关系（手机账号可与签发者不同）
    const first = await b.post('/api/v1/pair/consume').send({ token, device: 'Phone-Edge' });
    expect(first.status).toBe(200);
    expect(first.body.pairedAt).toBeTruthy();

    // 第二次消费：410，且手机端没有任何跨账号数据可见性
    const second = await b.post('/api/v1/pair/consume').send({ token, device: 'Phone-2' });
    expect(second.status).toBe(410);
    expect(second.body.code).toBe('PAIR_USED');
    const sync = await b.get('/api/v1/sync');
    expect(sync.status).toBe(200);
    expect(sync.body.items).toHaveLength(0); // 手机账号看不到签发者任何数据

    // check 也已失效
    const check = await request(app.server).get(`/api/v1/pair/check?pair=${encodeURIComponent(token)}`);
    expect(check.body.valid).toBe(false);
    expect(check.body.reason).toBe('PAIR_USED');

    // 过期 token：直接改库里的 expires_at 到过去
    const issued2 = await a.post('/api/v1/pair/token').send({ device: 'PC' });
    const token2 = tokenFromUrl(issued2.body.url);
    db.update(pairTokens).set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(pairTokens.tokenHash, sha256(token2))).run();
    const expired = await b.post('/api/v1/pair/consume').send({ token: token2 });
    expect(expired.status).toBe(410);
    expect(expired.body.code).toBe('PAIR_EXPIRED');

    // 撤销 token：消费前撤销，check 显示已撤销
    const issued3 = await a.post('/api/v1/pair/token').send({ device: 'PC' });
    const token3 = tokenFromUrl(issued3.body.url);
    const row3 = db.select().from(pairTokens).where(eq(pairTokens.tokenHash, sha256(token3))).get()!;
    // 撤销本人 token（含未使用的待配对链接）应成功
    const revoked = await a.delete(`/api/v1/pair/devices/${row3.id}`);
    expect(revoked.status).toBe(200);
    const check3 = await request(app.server).get(`/api/v1/pair/check?pair=${encodeURIComponent(token3)}`);
    expect(check3.body).toEqual({ valid: false, reason: 'PAIR_REVOKED' });
    const consumed3 = await b.post('/api/v1/pair/consume').send({ token: token3 });
    expect(consumed3.status).toBe(404);
    await app.close();
  });

  it('设备列表严格按签发者归属，撤销他人 id 返回 404', async () => {
    const { app, agent } = await makeApp();
    const a = agent();
    await register(a, 'pair-list-a@example.com');
    const b = agent();
    await register(b, 'pair-list-b@example.com');

    const issued = await a.post('/api/v1/pair/token').send({ device: 'PC-A' });
    const token = tokenFromUrl(issued.body.url);
    await b.post('/api/v1/pair/consume').send({ token, device: 'Phone-B' });

    const listA = await a.get('/api/v1/pair/devices');
    expect(listA.status).toBe(200);
    expect(listA.body.items).toHaveLength(1);
    expect(listA.body.items[0].pairedDevice).toBe('Phone-B');
    const listB = await b.get('/api/v1/pair/devices');
    expect(listB.body.items).toHaveLength(0);

    const id = listA.body.items[0].id as string;
    const cross = await b.delete(`/api/v1/pair/devices/${id}`);
    expect(cross.status).toBe(404);
    const ok = await a.delete(`/api/v1/pair/devices/${id}`);
    expect(ok.status).toBe(200);
    expect((await a.get('/api/v1/pair/devices')).body.items).toHaveLength(0);
    await app.close();
  });

  it('zod strict：未知字段、缺 token、未登录签发/消费一律拒绝', async () => {
    const { agent, app } = await makeApp();
    const a = agent();
    await register(a, 'pair-strict@example.com');
    const badIssue = await a.post('/api/v1/pair/token').send({ device: 'PC', user_id: 'attacker' });
    expect(badIssue.status).toBe(400);
    const badConsume = await a.post('/api/v1/pair/consume').send({});
    expect(badConsume.status).toBe(400);
    const anonIssue = await request(app.server).post('/api/v1/pair/token').send({});
    expect(anonIssue.status).toBe(401);
    const anonConsume = await request(app.server).post('/api/v1/pair/consume').send({ token: 'x' });
    expect(anonConsume.status).toBe(401);
    await app.close();
  });
});
