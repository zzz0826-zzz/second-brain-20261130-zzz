import { describe, expect, it } from 'vitest';
import { makeApp, validPassword } from './helpers';

const base = '/api/v1';

async function register(agent: ReturnType<Awaited<ReturnType<typeof makeApp>>['agent']>, email: string) {
  await agent
    .post(`${base}/auth/register`)
    .send({ email, nickname: email.split('@')[0], password: validPassword })
    .expect(201);
}

describe('跨用户隔离红线 (S1)', () => {
  it('A 的登录态删除 B 的会话 id 返回 404，且 B 的会话仍然有效', async () => {
    const { agent } = await makeApp();
    const a = agent();
    const b = agent();
    await register(a, 'isolation-a@example.com');
    await register(b, 'isolation-b@example.com');

    const bSessions = await b.get(`${base}/auth/sessions`).expect(200);
    const bSessionId = bSessions.body.items[0].id as string;
    expect(bSessionId).toBeTruthy();

    await a
      .delete(`${base}/auth/sessions/${bSessionId}`)
      .expect(404)
      .expect((r) => {
        expect(r.body.code).toBe('NOT_FOUND');
        expect(r.status).not.toBe(403);
      });
    await b.get(`${base}/auth/me`).expect(200);
  });

  it('会话列表严格按 req.user.id 过滤，不返回其他用户会话', async () => {
    const { agent } = await makeApp();
    const a = agent();
    const b = agent();
    await register(a, 'list-a@example.com');
    await register(b, 'list-b@example.com');

    const aSessions = await a.get(`${base}/auth/sessions`).expect(200);
    const bSessions = await b.get(`${base}/auth/sessions`).expect(200);
    expect(aSessions.body.items).toHaveLength(1);
    expect(bSessions.body.items).toHaveLength(1);
    expect(aSessions.body.items[0].id).not.toBe(bSessions.body.items[0].id);
  });

  it('zod strict 拒绝请求体中的 user_id，不允许客户端指定归属', async () => {
    const { agent } = await makeApp();
    await agent()
      .post(`${base}/auth/register`)
      .send({
        email: 'inject@example.com',
        nickname: '注入',
        password: validPassword,
        user_id: 'someone-else-id',
      })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('VALIDATION_ERROR'));
  });

  it('批量逐条校验：不存在的 id 与他人的 id 一律 404，不影响本人会话', async () => {
    const { agent } = await makeApp();
    const a = agent();
    const b = agent();
    await register(a, 'batch-a@example.com');
    await register(b, 'batch-b@example.com');
    const bId = (await b.get(`${base}/auth/sessions`).expect(200)).body.items[0].id as string;

    await a.delete(`${base}/auth/sessions/${bId}`).expect(404);
    await a.delete(`${base}/auth/sessions/not-a-real-id`).expect(404);
    await a.get(`${base}/auth/me`).expect(200);
    await b.get(`${base}/auth/me`).expect(200);
  });
});
