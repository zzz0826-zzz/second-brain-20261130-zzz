import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { makeApp, validPassword } from './helpers';
import { users } from '../src/db/schema';

const base = '/api/v1';

describe('认证流程 (S1)', () => {
  it('注册成功：返回用户信息、设置安全 Cookie、不返回密码哈希', async () => {
    const { agent, db } = await makeApp();
    const res = await agent()
      .post(`${base}/auth/register`)
      .send({ email: 'Alice@Example.com', nickname: '爱丽丝', password: validPassword })
      .expect(201);

    expect(res.body.user.email).toBe('alice@example.com');
    expect(res.body.user.nickname).toBe('爱丽丝');
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    expect(JSON.stringify(res.body)).not.toContain('password_hash');
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('wb_session=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).not.toContain('Secure');

    const row = db.select().from(users).where(sql`lower(${users.email}) = ${'alice@example.com'}`).get();
    expect(row?.passwordHash).not.toBe(validPassword);
    expect(row?.passwordHash.startsWith('$argon2id$')).toBe(true);
  });

  it('重复邮箱返回 409；弱密码返回 400', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await a
      .post(`${base}/auth/register`)
      .send({ email: 'dup@example.com', nickname: 'A', password: validPassword })
      .expect(201);
    await a
      .post(`${base}/auth/register`)
      .send({ email: 'DUP@example.com', nickname: 'B', password: validPassword })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('EMAIL_EXISTS'));
    await agent()
      .post(`${base}/auth/register`)
      .send({ email: 'weak@example.com', nickname: 'C', password: 'abcdefgh' })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('VALIDATION_ERROR'));
  });

  it('登录成功、登出生效；未登录访问业务接口返回 401', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await a
      .post(`${base}/auth/register`)
      .send({ email: 'login@example.com', nickname: '登录测试', password: validPassword })
      .expect(201);
    await a.get(`${base}/auth/me`).expect(200);
    await a.post(`${base}/auth/logout`).expect(200);
    await a.get(`${base}/auth/me`).expect(401);
    const fresh = agent();
    await fresh.get(`${base}/auth/me`).expect(401);
  });

  it('连续 5 次失败后锁定，第 6 次返回 423', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await a
      .post(`${base}/auth/register`)
      .send({ email: 'lock@example.com', nickname: '锁定', password: validPassword })
      .expect(201);
    await a.post(`${base}/auth/logout`).expect(200);
    for (let i = 0; i < 5; i++) {
      await a
        .post(`${base}/auth/login`)
        .send({ email: 'lock@example.com', password: 'Wrongpass1' })
        .expect(401)
        .expect((r) => expect(r.body.code).toBe('INVALID_CREDENTIALS'));
    }
    await a
      .post(`${base}/auth/login`)
      .send({ email: 'lock@example.com', password: validPassword })
      .expect(423)
      .expect((r) => expect(r.body.code).toBe('ACCOUNT_LOCKED'));
  });

  it('修改密码后其他设备会话被撤销', async () => {
    const { agent, db } = await makeApp();
    const a = agent();
    const b = agent();
    await a
      .post(`${base}/auth/register`)
      .send({ email: 'pw@example.com', nickname: '改密', password: validPassword })
      .expect(201);
    await b.post(`${base}/auth/login`).send({ email: 'pw@example.com', password: validPassword }).expect(200);

    await a
      .patch(`${base}/auth/password`)
      .send({ oldPassword: validPassword, newPassword: 'Newpass456' })
      .expect(200);
    await b.get(`${base}/auth/me`).expect(401);
    await a.get(`${base}/auth/me`).expect(200);

    const row = db.select().from(users).where(eq(users.email, 'pw@example.com')).get();
    expect(row?.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(row?.passwordHash).not.toBe('Newpass456');
  });

  it('注销必须输入确认词 DELETE，注销后无法登录', async () => {
    const { agent, db } = await makeApp();
    const a = agent();
    await a
      .post(`${base}/auth/register`)
      .send({ email: 'bye@example.com', nickname: '注销', password: validPassword })
      .expect(201);
    await a
      .delete(`${base}/auth/account`)
      .send({ confirmWord: 'WRONG' })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('CONFIRM_WORD_MISMATCH'));
    // 浏览器 window.confirm 在 node 环境不存在，此路由通过 api 调用不受影响
    await a.delete(`${base}/auth/account`).send({ confirmWord: 'DELETE' }).expect(200);
    const row = db.select().from(users).where(eq(users.email, 'bye@example.com')).get();
    expect(row?.status).toBe('deleting');
    expect(row?.deletedAt).toBeTruthy();
    await agent()
      .post(`${base}/auth/login`)
      .send({ email: 'bye@example.com', password: validPassword })
      .expect(401);
  });

  it('邀请码模式下开放注册被拒绝，正确邀请码通过', async () => {
    const { agent } = await makeApp({ INVITE_ONLY: 'true', INVITE_CODES: 'INV123' });
    await agent()
      .post(`${base}/auth/register`)
      .send({ email: 'inv@example.com', nickname: 'N', password: validPassword })
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('INVITE_REQUIRED'));
    await agent()
      .post(`${base}/auth/register`)
      .send({ email: 'inv@example.com', nickname: 'N', password: validPassword, inviteCode: 'BADCODE' })
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('INVITE_INVALID'));
    await agent()
      .post(`${base}/auth/register`)
      .send({ email: 'inv@example.com', nickname: 'N', password: validPassword, inviteCode: 'INV123' })
      .expect(201);
  });

  it('邮箱验证状态明确标记为未启用', async () => {
    const { agent } = await makeApp();
    const res = await agent().get(`${base}/invites/status`).expect(200);
    expect(res.body).toMatchObject({ inviteOnly: false, emailVerificationEnabled: false });
  });
});
