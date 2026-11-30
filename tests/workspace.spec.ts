import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { makeApp, validPassword } from './helpers';
import { safeFileName } from '../src/services/workspace';

async function register(agent: ReturnType<ReturnType<typeof makeApp> extends Promise<infer A> ? () => A : never>['agent'] extends () => infer G ? G : never, email: string) {
  const res = await agent.post('/api/v1/auth/register').send({
    email, nickname: '命名测试', password: validPassword,
  });
  expect(res.status).toBe(201);
}

describe('workspace 名称配置', () => {
  it('默认名、写入、读取与去首尾空白', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await register(a, 'ws-default@example.com');

    const before = await a.get('/api/v1/workspace');
    expect(before.status).toBe(200);
    expect(before.body.workspace.name).toBe('我的工作台');

    const put = await a.put('/api/v1/workspace').send({
      clientOpId: 'op-ws-1',
      workspace: { name: '  拾光小屋  ', subtitle: '  记录生活  ', emoji: '📚' },
    });
    expect(put.status).toBe(200);
    expect(put.body.workspace.name).toBe('拾光小屋');
    expect(put.body.workspace.subtitle).toBe('记录生活');

    const after = await a.get('/api/v1/workspace');
    expect(after.body.workspace.name).toBe('拾光小屋');
  });

  it('zod strict 拒绝未知字段、超长、控制字符与换行', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await register(a, 'ws-strict@example.com');

    const unknown = await a.put('/api/v1/workspace').send({
      clientOpId: 'op1', workspace: { name: '正常', user_id: 'someone-else' },
    });
    expect(unknown.status).toBe(400);

    const tooLong = await a.put('/api/v1/workspace').send({
      clientOpId: 'op2', workspace: { name: '名'.repeat(40) },
    });
    expect(tooLong.status).toBe(400);

    const newline = await a.put('/api/v1/workspace').send({
      clientOpId: 'op3', workspace: { name: '第一行\n<script>alert(1)</script>' },
    });
    expect(newline.status).toBe(400);

    const control = await a.put('/api/v1/workspace').send({
      clientOpId: 'op4', workspace: { name: 'abc\u0000def' },
    });
    expect(control.status).toBe(400);

    const empty = await a.put('/api/v1/workspace').send({
      clientOpId: 'op5', workspace: { name: '   ' },
    });
    expect(empty.status).toBe(400);
  });

  it('跨用户隔离：A 改名不影响 B', async () => {
    const { agent } = await makeApp();
    const a = agent();
    const b = agent();
    await register(a, 'ws-a@example.com');
    await register(b, 'ws-b@example.com');

    await a.put('/api/v1/workspace').send({
      clientOpId: 'op-a', workspace: { name: 'A 的空间' },
    });

    const bData = await b.get('/api/v1/workspace');
    expect(bData.body.workspace.name).toBe('我的工作台');
  });

  it('reset 恢复默认名', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await register(a, 'ws-reset@example.com');
    await a.put('/api/v1/workspace').send({
      clientOpId: 'op1', workspace: { name: '临时名' },
    });
    const reset = await a.post('/api/v1/workspace/reset').send({ clientOpId: 'op2' });
    expect(reset.status).toBe(200);
    expect(reset.body.workspace.name).toBe('我的工作台');
  });

  it('动态 manifest：未登录用默认名，登录用自己的工作台名', async () => {
    const { app, agent } = await makeApp();
    const guest = request(app.server);
    const gm = await guest.get('/manifest.webmanifest');
    expect(gm.status).toBe(200);
    expect(gm.body.name).toBe('我的工作台 · 个人工作台');
    expect(gm.body.display).toBe('standalone');

    const a = agent();
    await register(a, 'ws-manifest@example.com');
    await a.put('/api/v1/workspace').send({
      clientOpId: 'op1', workspace: { name: '阿明的记忆库' },
    });
    const lm = await a.get('/manifest.webmanifest');
    expect(lm.body.name).toBe('阿明的记忆库 · 个人工作台');
    expect(lm.body.short_name).toBe('阿明的记忆库');
  });

  it('文件名清洗：去掉路径穿越与非法字符', () => {
    expect(safeFileName('../etc/passwd')).toBe('etcpasswd');
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('abcdefghij');
    expect(safeFileName('   ')).toBe('我的工作台');
    expect(safeFileName('名'.repeat(50)).length).toBeLessThanOrEqual(20);
  });
});
